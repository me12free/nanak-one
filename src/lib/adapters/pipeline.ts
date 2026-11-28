import type { AdapterId, AdapterRow, ImportResult, SourceRecordInput } from '@/lib/contracts';
import { normalizeName, parseDob } from '@/lib/matching';
import { sealIdentifier } from '@/lib/crypto';
import { db, isUniqueViolation, type Tx } from '@/lib/db/client';
import { writeAudit, type AuditActor } from '@/lib/audit';
import { fullName, invalidateMatchContext } from '@/lib/services/_shared';
import { matchSourceRecords } from '@/lib/services/matching';
import { runBackgroundSweep } from '@/lib/services/sweep';
import { isRejected } from './types';

export const CHUNK_SIZE = 500;

export interface ImportOptions {
  adapter: AdapterId;
  actor: AuditActor | null;
  startedBy: string | null;
  runMatching?: boolean;
  runSweep?: boolean;
}

class RowError extends Error {}

export function splitName(raw: string): { given: string; middle: string | null; family: string } {
  const tokens = raw.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 1) return { given: tokens[0], middle: null, family: tokens[0] };
  return { given: tokens[0], middle: tokens.length > 2 ? tokens.slice(1, -1).join(' ') : null, family: tokens[tokens.length - 1] };
}

function dateOnly(v: string | undefined): string | null {
  if (!v) return null;
  return /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : null;
}

interface Counters {
  inserted: number;
  duplicates: number;
  rejected: { line: number; error: string }[];
  newRecordIds: string[];
  patientsChanged: boolean;
}

async function ensureWard(tx: Tx, code: string): Promise<string> {
  await tx`INSERT INTO wards (code, name) VALUES (${code}, ${code}) ON CONFLICT (code) DO NOTHING`;
  const [w] = await tx<{ id: string }[]>`SELECT id FROM wards WHERE code = ${code}`;
  return w.id;
}

async function upsertPatient(tx: Tx, rec: SourceRecordInput): Promise<{ id: string; created: boolean }> {
  const idn = rec.identity;
  const split = splitName(idn.rawName);
  const given = idn.givenName ?? split.given;
  const family = idn.familyName ?? split.family;
  const middle = idn.middleNames ?? (idn.givenName || idn.familyName ? null : split.middle);
  const norm = normalizeName(fullName(given, middle, family));
  const dob = parseDob(idn.rawDob);
  const phone = sealIdentifier('phone', idn.phone);
  const nid = sealIdentifier('national_id', idn.nationalId);
  const sha = sealIdentifier('sha_number', idn.shaNumber);
  const [existing] = await tx<{ id: string }[]>`SELECT id FROM patients WHERE mrn = ${idn.mrn!}`;
  if (existing) return { id: existing.id, created: false };
  try {
    const [p] = await tx<{ id: string }[]>`
      INSERT INTO patients (mrn, given_name, middle_names, family_name, other_names, name_search, name_phonetic, dob, dob_precision, sex,
                            phone_enc, phone_bidx, national_id_enc, national_id_bidx, sha_number_enc, sha_bidx, is_temporary)
      VALUES (${idn.mrn!}, ${given}, ${middle}, ${family}, ${tx.array(idn.otherNames ?? [])}, ${norm.nameSearch}, ${tx.array(norm.phonetic)},
              ${dob.date}::date, ${dob.precision}, ${idn.rawSex ?? 'unknown'},
              ${phone?.enc ?? null}, ${phone?.bidx ?? null}, ${nid?.enc ?? null}, ${nid?.bidx ?? null}, ${sha?.enc ?? null}, ${sha?.bidx ?? null},
              ${idn.isTemporary ?? false})
      RETURNING id`;
    return { id: p.id, created: true };
  } catch (err) {
    if (isUniqueViolation(err)) throw new RowError('identifier already registered to another patient');
    throw err;
  }
}

async function insertRecord(tx: Tx, rec: SourceRecordInput, batchId: string, opts: ImportOptions, line: number, c: Counters): Promise<void> {
  const idn = rec.identity;
  const norm = normalizeName(idn.rawName);
  const dob = parseDob(idn.rawDob);
  const phone = sealIdentifier('phone', idn.phone);
  const nid = sealIdentifier('national_id', idn.nationalId);
  const sha = sealIdentifier('sha_number', idn.shaNumber);
  const rows = await tx<{ id: string }[]>`
    INSERT INTO source_records (origin, origin_ref, import_batch_id, title, recorded_at, raw_name, raw_dob, parsed_dob, dob_precision, raw_sex, raw_mrn,
                                phone_enc, phone_bidx, national_id_enc, national_id_bidx, sha_number_enc, sha_bidx, name_search, name_phonetic)
    VALUES (${rec.origin}, ${rec.originRef}, ${batchId}, ${rec.title}, ${rec.recordedAt}::timestamptz, ${idn.rawName}, ${idn.rawDob ?? null},
            ${dob.date}::date, ${dob.precision}, ${idn.rawSex ?? 'unknown'}, ${idn.mrn ?? null},
            ${phone?.enc ?? null}, ${phone?.bidx ?? null}, ${nid?.enc ?? null}, ${nid?.bidx ?? null}, ${sha?.enc ?? null}, ${sha?.bidx ?? null},
            ${norm.nameSearch}, ${tx.array(norm.phonetic)})
    ON CONFLICT (origin, origin_ref) DO NOTHING
    RETURNING id`;
  if (rows.length === 0) {
    c.duplicates += 1;
    return;
  }
  const srId = rows[0].id;
  const cl = rec.clinical;
  for (const o of cl?.observations ?? []) {
    await tx`
      INSERT INTO observations (source_record_id, code, raw_name, value_num, value_text, unit, ref_low, ref_high, flag, effective_at)
      VALUES (${srId}, ${o.code}, ${o.rawName}, ${o.valueNum ?? null}, ${o.valueText ?? null}, ${o.unit ?? null},
              ${o.refLow ?? null}, ${o.refHigh ?? null}, ${o.flag ?? null}, ${o.effectiveAt}::timestamptz)`;
  }
  for (const k of cl?.conditions ?? []) {
    await tx`
      INSERT INTO conditions (source_record_id, category, code, text, clinical_status, onset)
      VALUES (${srId}, ${k.category}, ${k.code ?? null}, ${k.text}, ${k.clinicalStatus ?? 'active'}, ${dateOnly(k.onset)}::date)`;
  }
  for (const m of cl?.medications ?? []) {
    await tx`
      INSERT INTO medications (source_record_id, drug, drug_code, dose, route, frequency, status, start_date, end_date)
      VALUES (${srId}, ${m.drug}, ${m.drugCode ?? null}, ${m.dose ?? null}, ${m.route ?? null}, ${m.frequency ?? null},
              ${m.status ?? 'active'}, ${dateOnly(m.startDate)}::date, ${dateOnly(m.endDate)}::date)`;
  }
  for (const n of cl?.notes ?? []) {
    await tx`INSERT INTO notes (source_record_id, kind, text) VALUES (${srId}, ${n.kind}, ${n.text})`;
  }
  if (cl?.order) {
    const o = cl.order;
    await tx`
      INSERT INTO orders (source_record_id, patient_id, kind, code, display, dose, route, frequency, indication_text, ordered_by_name, ordered_at, due_at)
      VALUES (${srId}, NULL, ${o.kind}, ${o.code}, ${o.display}, ${o.dose ?? null}, ${o.route ?? null}, ${o.frequency ?? null},
              ${o.indicationText ?? null}, ${o.orderedByName ?? null}, ${o.orderedAt}::timestamptz, ${o.dueAt ?? null}::timestamptz)`;
  }

  let patientId: string | null = null;
  if (rec.origin === 'registration' && idn.mrn) {
    const p = await upsertPatient(tx, rec);
    patientId = p.id;
    if (p.created) c.patientsChanged = true;
    await tx`
      INSERT INTO record_links (source_record_id, patient_id, status, score, band, features, conflicts, engine_version, method, decided_by, decided_at)
      VALUES (${srId}, ${patientId}, 'confirmed', 100, 'strong', ${tx.json([])}, ${tx.array([] as string[])}, 'm1', 'origin', ${opts.startedBy}, now())`;
  } else {
    c.newRecordIds.push(srId);
  }

  if (rec.admission && patientId) {
    const a = rec.admission;
    const wardId = await ensureWard(tx, a.wardCode);
    if (a.dischargedAt) {
      await tx`
        INSERT INTO admissions (patient_id, ward_id, bed_label, admitted_at, discharged_at, attending, primary_diagnosis, source_record_id)
        VALUES (${patientId}, ${wardId}, ${a.bedLabel}, ${a.admittedAt}::timestamptz, ${a.dischargedAt}::timestamptz,
                ${a.attending ?? null}, ${a.primaryDiagnosis ?? null}, ${srId})`;
    } else {
      const [open] = await tx<{ id: string }[]>`SELECT id FROM admissions WHERE patient_id = ${patientId} AND discharged_at IS NULL`;
      if (!open) {
        const [bed] = await tx<{ id: string }[]>`
          SELECT id FROM admissions WHERE ward_id = ${wardId} AND bed_label = ${a.bedLabel} AND discharged_at IS NULL`;
        if (bed) c.rejected.push({ line, error: 'admission skipped: bed occupied' });
        else
          await tx`
            INSERT INTO admissions (patient_id, ward_id, bed_label, admitted_at, attending, primary_diagnosis, source_record_id)
            VALUES (${patientId}, ${wardId}, ${a.bedLabel}, ${a.admittedAt}::timestamptz, ${a.attending ?? null}, ${a.primaryDiagnosis ?? null}, ${srId})`;
      }
    }
  }
  c.inserted += 1;
}

async function processChunk(chunk: { rec: SourceRecordInput; line: number }[], batchId: string, opts: ImportOptions, c: Counters) {
  await db().begin(async (tx) => {
    for (const { rec, line } of chunk) {
      try {
        await tx.savepoint((sp) => insertRecord(sp, rec, batchId, opts, line, c));
      } catch (err) {
        if (err instanceof RowError) c.rejected.push({ line, error: err.message });
        else {
          const code = (err as { code?: string })?.code;
          c.rejected.push({ line, error: code ? `database rejected the record (${code})` : 'record could not be stored' });
        }
      }
    }
  });
}

/** One pipeline for the route, the CLI and the seed: validate, normalise, seal identifiers, upsert, then propose matches. */
export async function importRecords(rows: AsyncIterable<AdapterRow>, opts: ImportOptions): Promise<ImportResult> {
  const sql = db();
  const [batch] = await sql<{ id: string }[]>`
    INSERT INTO import_batches (adapter, received, inserted, duplicates, rejected, started_by)
    VALUES (${opts.adapter}, 0, 0, 0, 0, ${opts.startedBy}) RETURNING id`;
  const c: Counters = { inserted: 0, duplicates: 0, rejected: [], newRecordIds: [], patientsChanged: false };
  let received = 0;
  let chunk: { rec: SourceRecordInput; line: number }[] = [];
  for await (const row of rows) {
    received += 1;
    if (isRejected(row)) {
      c.rejected.push(row);
      continue;
    }
    chunk.push({ rec: row, line: received });
    if (chunk.length >= CHUNK_SIZE) {
      await processChunk(chunk, batch.id, opts, c);
      chunk = [];
    }
  }
  if (chunk.length) await processChunk(chunk, batch.id, opts, c);
  if (c.patientsChanged) invalidateMatchContext();

  let matchingCreated = 0;
  if (opts.runMatching !== false && c.newRecordIds.length > 0) {
    const r = await sql.begin((tx) => matchSourceRecords(tx, c.newRecordIds, opts.actor));
    matchingCreated = r.created;
  }

  await sql.begin(async (tx) => {
    await tx`
      UPDATE import_batches SET received = ${received}, inserted = ${c.inserted}, duplicates = ${c.duplicates},
        rejected = ${c.rejected.length}, finished_at = now() WHERE id = ${batch.id}`;
    await writeAudit(tx, {
      actor: opts.actor,
      action: 'import.run',
      entityType: 'import_batch',
      entityId: batch.id,
      details: { adapter: opts.adapter, received, inserted: c.inserted, duplicates: c.duplicates, rejected: c.rejected.length, matchingCreated },
    });
  });
  if (opts.runSweep !== false && c.inserted > 0) {
    await runBackgroundSweep().catch((err: unknown) =>
      console.error(JSON.stringify({ level: 'error', kind: 'sweep', stage: 'import', name: (err as { name?: string })?.name ?? 'Error' })),
    );
  }
  return { batchId: batch.id, received, inserted: c.inserted, duplicates: c.duplicates, rejected: c.rejected, matchingCreated };
}
