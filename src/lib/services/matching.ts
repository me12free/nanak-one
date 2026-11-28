import type { DobPrecision, Sex } from '@/lib/contracts';
import { scorePair } from '@/lib/matching';
import type { IdentityInput } from '@/lib/matching';
import type { Tx } from '@/lib/db/client';
import { writeAudit, type AuditActor } from '@/lib/audit';
import { fullName, getMatchContext, hex } from './_shared';

export const MAX_CANDIDATES = 50;

interface RecordRow {
  id: string;
  raw_name: string;
  name_search: string;
  name_phonetic: string[];
  dob: string | null;
  dob_precision: DobPrecision;
  raw_sex: Sex;
  national_id_bidx: Buffer | null;
  sha_bidx: Buffer | null;
  phone_bidx: Buffer | null;
}

interface PatientRow {
  id: string;
  given_name: string;
  middle_names: string | null;
  family_name: string;
  other_names: string[];
  dob: string | null;
  dob_precision: DobPrecision;
  sex: Sex;
  national_id_bidx: Buffer | null;
  sha_bidx: Buffer | null;
  phone_bidx: Buffer | null;
}

export function recordIdentity(r: RecordRow): IdentityInput {
  return {
    id: r.id,
    name: r.raw_name,
    dob: r.dob,
    dobPrecision: r.dob_precision,
    sex: r.raw_sex,
    nationalIdBidx: hex(r.national_id_bidx),
    shaBidx: hex(r.sha_bidx),
    phoneBidx: hex(r.phone_bidx),
  };
}

export function patientIdentity(p: PatientRow): IdentityInput {
  return {
    id: p.id,
    name: fullName(p.given_name, p.middle_names, p.family_name),
    otherNames: p.other_names,
    dob: p.dob,
    dobPrecision: p.dob_precision,
    sex: p.sex,
    nationalIdBidx: hex(p.national_id_bidx),
    shaBidx: hex(p.sha_bidx),
    phoneBidx: hex(p.phone_bidx),
  };
}

const RECORD_COLS = 'id, raw_name, name_search, name_phonetic, parsed_dob::text AS dob, dob_precision, raw_sex, national_id_bidx, sha_bidx, phone_bidx';
const PATIENT_COLS =
  'p.id, p.given_name, p.middle_names, p.family_name, p.other_names, p.dob::text AS dob, p.dob_precision, p.sex, p.national_id_bidx, p.sha_bidx, p.phone_bidx';

export async function loadRecordsForMatching(tx: Tx, ids: string[] | 'all_unlinked'): Promise<RecordRow[]> {
  if (ids === 'all_unlinked') {
    return tx.unsafe<RecordRow[]>(
      `SELECT ${RECORD_COLS} FROM source_records sr
       WHERE NOT EXISTS (SELECT 1 FROM record_links l WHERE l.source_record_id = sr.id AND l.status = 'confirmed')
       ORDER BY received_at`,
    );
  }
  if (ids.length === 0) return [];
  return tx.unsafe<RecordRow[]>(
    `SELECT ${RECORD_COLS} FROM source_records sr
     WHERE sr.id = ANY($1::uuid[])
       AND NOT EXISTS (SELECT 1 FROM record_links l WHERE l.source_record_id = sr.id AND l.status = 'confirmed')`,
    [ids],
  );
}

export async function blockCandidates(tx: Tx, r: RecordRow): Promise<PatientRow[]> {
  return tx.unsafe<PatientRow[]>(
    `SELECT ${PATIENT_COLS} FROM patients p WHERE p.id IN (
       SELECT id FROM patients WHERE ($1::bytea IS NOT NULL AND national_id_bidx = $1)
                                 OR ($2::bytea IS NOT NULL AND sha_bidx = $2)
                                 OR ($3::bytea IS NOT NULL AND phone_bidx = $3)
       UNION
       SELECT id FROM patients WHERE name_phonetic && $4::text[]
         AND (dob IS NULL OR $5::date IS NULL OR abs(extract(year FROM dob) - extract(year FROM $5::date)) <= 2)
       UNION
       SELECT id FROM patients WHERE name_search % $6
     ) LIMIT ${MAX_CANDIDATES}`,
    [r.national_id_bidx, r.sha_bidx, r.phone_bidx, r.name_phonetic, r.dob, r.name_search],
  );
}

/** Creates candidate links only. Nothing is ever confirmed here (I1). */
export async function matchSourceRecords(
  tx: Tx,
  sourceRecordIds: string[] | 'all_unlinked',
  actor: AuditActor | null,
): Promise<{ scanned: number; created: number }> {
  await tx`SET LOCAL pg_trgm.similarity_threshold = 0.35`;
  const records = await loadRecordsForMatching(tx, sourceRecordIds);
  const ctx = await getMatchContext(tx);
  let created = 0;
  for (const r of records) {
    const candidates = await blockCandidates(tx, r);
    if (candidates.length === 0) continue;
    const existing = await tx<{ patient_id: string; status: string; engine_version: string }[]>`
      SELECT patient_id, status, engine_version FROM record_links WHERE source_record_id = ${r.id}`;
    const rec = recordIdentity(r);
    for (const p of candidates) {
      const result = scorePair(rec, patientIdentity(p), ctx);
      if (!result) continue;
      const blocked = existing.some(
        (e) =>
          e.patient_id === p.id &&
          (e.status === 'candidate' || e.status === 'confirmed' || (e.status === 'rejected' && e.engine_version === result.engineVersion)),
      );
      if (blocked) continue;
      const ins = await tx`
        INSERT INTO record_links (source_record_id, patient_id, status, score, band, features, conflicts, engine_version, method, suggested_by)
        VALUES (${r.id}, ${p.id}, 'candidate', ${result.score}, ${result.band}, ${tx.json(result.features as unknown as Parameters<typeof tx.json>[0])},
                ${tx.array(result.conflicts as string[])}, ${result.engineVersion}, 'engine', ${actor?.userId ?? null})
        ON CONFLICT DO NOTHING RETURNING id`;
      created += ins.length;
    }
  }
  await writeAudit(tx, {
    actor,
    action: 'matching.run',
    entityType: 'source_record',
    entityId: null,
    details: { scanned: records.length, created },
  });
  return { scanned: records.length, created };
}

/** Orders follow the confirmed link of their source record, and only that. */
export async function attachOrderPatient(tx: Tx, sourceRecordId: string): Promise<void> {
  await tx`
    UPDATE orders SET patient_id = (
      SELECT patient_id FROM record_links WHERE source_record_id = ${sourceRecordId} AND status = 'confirmed'
    ) WHERE source_record_id = ${sourceRecordId}`;
}
