import type { Band, DobPrecision, OrderKind, OrderStatus, Origin, PatientRecordsOutput, Sex, SourceRecordDetail, VerifEntry } from '@/lib/contracts';
import { can } from '@/lib/contracts';
import type { Session } from '@/lib/auth/types';
import { db, type Db } from '@/lib/db/client';
import { assertCan, requireVerified } from '@/lib/rbac/guard';
import { HttpError } from '@/lib/http/errors';
import { chartNeedsVerification, loadPatientCore, type PatientCore } from './patients';
import { iso, isoReq, maskedNationalId, maskedPhone, maskedSha, notFound } from './_shared';
import { loadClinical, loadConfirmedRecords } from './clinical';
import { assertWardScope } from './wardScope';

/** Chart access: summary.view, plus a current identity check unless the ward-board rule exempts it. */
export async function ensureChartAccess(sql: Db, s: Session, patientId: string, entry: VerifEntry | undefined): Promise<PatientCore> {
  assertCan(s, 'summary.view');
  const core = await loadPatientCore(sql, patientId);
  await assertWardScope(sql, s, patientId, core.admission?.wardId ?? null);
  if (chartNeedsVerification(core, entry)) await requireVerified(s, patientId, undefined, sql);
  return core;
}

export async function pendingReview(sql: Db, patientId: string) {
  return sql<{ link_id: string; sr_id: string; origin: Origin; title: string; recorded_at: Date; band: Band; score: number }[]>`
    SELECT l.id AS link_id, sr.id AS sr_id, sr.origin, sr.title, sr.recorded_at, l.band, l.score
    FROM record_links l JOIN source_records sr ON sr.id = l.source_record_id
    WHERE l.patient_id = ${patientId} AND l.status = 'candidate'
      AND NOT EXISTS (SELECT 1 FROM record_links c WHERE c.source_record_id = l.source_record_id AND c.status = 'confirmed')
    ORDER BY l.score DESC, sr.recorded_at DESC`;
}

export async function getPatientRecords(s: Session, patientId: string, opts?: { entry?: VerifEntry }): Promise<PatientRecordsOutput> {
  const sql = db();
  await ensureChartAccess(sql, s, patientId, opts?.entry);
  const { headers, clinical } = await loadConfirmedRecords(sql, patientId);
  const pend = await pendingReview(sql, patientId);
  return {
    confirmed: headers.map((h) => {
      const obs = clinical.observations.get(h.id) ?? [];
      const conds = clinical.conditions.get(h.id) ?? [];
      const meds = clinical.medications.get(h.id) ?? [];
      const notes = clinical.notes.get(h.id) ?? [];
      const highlights = [
        ...conds.map((c) => (c.category === 'allergy' ? `Allergy: ${c.text}` : c.text)),
        ...meds.map((m) => [m.drug, m.dose].filter(Boolean).join(' ')),
        ...obs.map((o) => `${o.rawName} ${o.valueNum ?? o.valueText ?? ''}${o.unit ? ` ${o.unit}` : ''}${o.flag && o.flag !== 'N' ? ` (${o.flag})` : ''}`.trim()),
      ].slice(0, 3);
      return {
        id: h.id,
        origin: h.origin,
        title: h.title,
        recordedAt: isoReq(h.recorded_at),
        linkId: h.link_id,
        linkMethod: h.link_method,
        confirmedAt: iso(h.decided_at),
        confirmedBy: h.decided_by_name,
        counts: { observations: obs.length, conditions: conds.length, medications: meds.length, notes: notes.length },
        highlights,
      };
    }),
    pendingReview: pend.map((p) => ({
      linkId: p.link_id,
      sourceRecordId: p.sr_id,
      origin: p.origin,
      title: p.title,
      recordedAt: isoReq(p.recorded_at),
      band: p.band,
      score: p.score,
    })),
  };
}

export async function getSourceRecord(s: Session, sourceRecordId: string): Promise<SourceRecordDetail> {
  assertCan(s, 'summary.view', 'link.decide');
  const sql = db();
  const [r] = await sql<
    {
      id: string;
      origin: Origin;
      origin_ref: string;
      title: string;
      recorded_at: Date;
      received_at: Date;
      raw_name: string;
      raw_dob: string | null;
      parsed_dob: string | null;
      dob_precision: DobPrecision;
      raw_sex: Sex;
      phone_enc: Buffer | null;
      national_id_enc: Buffer | null;
      sha_number_enc: Buffer | null;
      confirmed_patient_id: string | null;
    }[]
  >`
    SELECT sr.id, sr.origin, sr.origin_ref, sr.title, sr.recorded_at, sr.received_at, sr.raw_name, sr.raw_dob, sr.parsed_dob::text AS parsed_dob,
           sr.dob_precision, sr.raw_sex, sr.phone_enc, sr.national_id_enc, sr.sha_number_enc,
           (SELECT patient_id FROM record_links WHERE source_record_id = sr.id AND status = 'confirmed') AS confirmed_patient_id
    FROM source_records sr WHERE sr.id = ${sourceRecordId}`;
  if (!r) notFound('Record not found.');

  if (!can(s.role, 'link.decide')) {
    if (!r.confirmed_patient_id) notFound('Record not found.');
    const core = await loadPatientCore(sql, r.confirmed_patient_id);
    await assertWardScope(sql, s, r.confirmed_patient_id, core.admission?.wardId ?? null);
    if (chartNeedsVerification(core, 'ward_board')) await requireVerified(s, r.confirmed_patient_id, undefined, sql);
  }

  let clinical: SourceRecordDetail['clinical'] = null;
  if (r.confirmed_patient_id) {
    const c = await loadClinical(sql, [r.id]);
    const [o] = await sql<{ id: string; kind: OrderKind; code: string; display: string; dose: string | null; route: string | null; frequency: string | null; ordered_at: Date; due_at: Date | null; status: OrderStatus }[]>`
      SELECT id, kind, code, display, dose, route, frequency, ordered_at, due_at, status FROM orders WHERE source_record_id = ${r.id}`;
    clinical = {
      observations: c.observations.get(r.id) ?? [],
      conditions: c.conditions.get(r.id) ?? [],
      medications: c.medications.get(r.id) ?? [],
      notes: c.notes.get(r.id) ?? [],
      order: o
        ? { id: o.id, kind: o.kind, code: o.code, display: o.display, dose: o.dose, route: o.route, frequency: o.frequency, orderedAt: isoReq(o.ordered_at), dueAt: iso(o.due_at), status: o.status }
        : null,
    };
  } else if (!can(s.role, 'link.decide')) {
    throw new HttpError(404, 'not_found');
  }

  return {
    id: r.id,
    origin: r.origin,
    originRef: r.origin_ref,
    title: r.title,
    recordedAt: isoReq(r.recorded_at),
    receivedAt: isoReq(r.received_at),
    identity: {
      rawName: r.raw_name,
      rawDob: r.raw_dob,
      parsedDob: r.parsed_dob,
      dobPrecision: r.dob_precision,
      sex: r.raw_sex,
      phoneMasked: maskedPhone(r.phone_enc),
      nationalIdMasked: maskedNationalId(r.national_id_enc),
      shaMasked: maskedSha(r.sha_number_enc),
    },
    confirmedPatientId: r.confirmed_patient_id,
    clinical,
  };
}
