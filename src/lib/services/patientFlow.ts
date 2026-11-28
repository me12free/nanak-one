import { z } from 'zod';
import type { Session } from '@/lib/auth/types';
import type { Sex, DobPrecision } from '@/lib/contracts';
import { db, isUniqueViolation, type Db, type Tx } from '@/lib/db/client';
import { writeAudit } from '@/lib/audit';
import { assertCan, requireVerified } from '@/lib/rbac/guard';
import { HttpError } from '@/lib/http/errors';
import { nameAlertGroups } from '@/lib/matching';
import { handoverNote, dischargeSummary, structuredHandover, type HandoverFact, type HandoverNote, type DischargeDraft } from '@/lib/ai/handover';
import { ensureChartAccess } from './records';
import { assertWardScope } from './wardScope';
import { ageOf, displayName, fullName, getMatchContext, isoReq, notFound } from './_shared';

const BedLabel = z.string().trim().min(1).max(20).regex(/^[A-Za-z0-9 -]+$/);
export const TransferInput = z.object({
  toWardId: z.string().uuid(),
  toBedLabel: BedLabel,
  reason: z.string().trim().min(3).max(500),
  aiHandover: z.boolean().optional(),
});
export type TransferInput = z.infer<typeof TransferInput>;

const IsoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const DischargeInput = z.object({
  followUp: z
    .object({ date: IsoDay, servicePoint: z.string().trim().min(1).max(40).regex(/^[A-Z0-9-]+$/), reason: z.string().trim().min(1).max(500) })
    .optional(),
  aiSummary: z.boolean().optional(),
});
export type DischargeInput = z.infer<typeof DischargeInput>;

export interface FreeBeds {
  ward: { id: string; code: string; name: string };
  freeBeds: string[];
}

export interface TransferWarning {
  kind: 'name_alert';
  message: string;
  bed: string | null;
}

/** Fixed, name-free wording per consistency rule. The stored flag message can name other patients or quote free text. */
const FLAG_SENTENCE: Record<string, string> = {
  AGE_CONFLICT: 'A record disagrees with the age on file.',
  ALLERGY_DISPENSED: 'A medicine was dispensed that conflicts with a recorded allergy.',
  BLOOD_GROUP: 'Blood group results disagree between records.',
  BLOODGROUP_CONFLICT: 'Blood group results disagree between records.',
  DOSE_AGE: 'A dose looks unusual for the age on file.',
  DX_RX_MISMATCH: 'A medicine does not match the recorded diagnoses.',
  LAB_WITHOUT_ORDER: 'A lab result has no matching order.',
  LIPIDS: 'Lipid results disagree between records.',
  NOTE_SEX: 'A note disagrees with the sex on file.',
  ORDER_WITHOUT_RESULT: 'An order has no result yet.',
  POLICY_VIOLATION: 'A record breaks a hospital record policy.',
  RX_NOT_ORDERED: 'A medicine was dispensed without a matching order.',
  SEX_CONFLICT: 'A record disagrees with the sex on file.',
  TIMELINE: 'Record dates are out of order.',
  TRIAGE_DX_CONFLICT: 'The triage complaint and the diagnosis disagree.',
};

export interface RecentMove {
  fromWard: string;
  fromBed: string;
  toWard: string;
  toBed: string;
  movedAt: string;
  reason: string;
  handover: HandoverNote | null;
}

const MOVE_BADGE_HOURS = 24;

function eatToday(): string {
  return new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10);
}

function bedSort(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
}

async function loadAdmission(sql: Db, admissionId: string) {
  const [a] = await sql<
    { id: string; patient_id: string; ward_id: string; ward_name: string; bed_label: string; discharged_at: Date | null; primary_diagnosis: string | null; admitted_at: Date }[]
  >`SELECT a.id, a.patient_id, a.ward_id, w.name AS ward_name, a.bed_label, a.discharged_at, a.primary_diagnosis, a.admitted_at
    FROM admissions a JOIN wards w ON w.id = a.ward_id WHERE a.id = ${admissionId}`;
  if (!a) notFound('Admission not found.');
  return a;
}

export async function listFreeBeds(s: Session): Promise<FreeBeds[]> {
  assertCan(s, 'admission.transfer');
  const sql = db();
  const wards = await sql<{ id: string; code: string; name: string; bed_count: number }[]>`SELECT id, code, name, bed_count FROM wards ORDER BY name`;
  const taken = await sql<{ ward_id: string; bed_label: string }[]>`SELECT ward_id, bed_label FROM admissions WHERE discharged_at IS NULL`;
  return wards.map((w) => {
    const used = new Set(taken.filter((t) => t.ward_id === w.id).map((t) => t.bed_label));
    const all = Array.from({ length: w.bed_count }, (_, i) => String(i + 1));
    return { ward: { id: w.id, code: w.code, name: w.name }, freeBeds: all.filter((b) => !used.has(b)).sort(bedSort) };
  });
}

/** Name alerts the patient would raise among the destination ward's current occupants. */
export async function destinationWarnings(sql: Db, patientId: string, toWardId: string): Promise<TransferWarning[]> {
  const people = await sql<{ id: string; given: string; middle: string | null; family: string; dob: string | null; sex: Sex; bed: string | null; ward: string }[]>`
    SELECT p.id, p.given_name AS given, p.middle_names AS middle, p.family_name AS family, p.dob::text AS dob, p.sex, a.bed_label AS bed, w.name AS ward
    FROM patients p
    LEFT JOIN admissions a ON a.patient_id = p.id AND a.discharged_at IS NULL AND a.ward_id = ${toWardId}
    LEFT JOIN wards w ON w.id = ${toWardId}
    WHERE p.id = ${patientId} OR p.id IN (SELECT patient_id FROM admissions WHERE ward_id = ${toWardId} AND discharged_at IS NULL)`;
  const ctx = await getMatchContext(sql);
  const groups = nameAlertGroups(
    people.map((p) => ({ id: p.id, name: fullName(p.given, p.middle, p.family), dob: p.dob, sex: p.sex })),
    ctx,
  );
  const mine = groups.get(patientId);
  if (!mine) return [];
  const byId = new Map(people.map((p) => [p.id, p]));
  return mine.others
    .map((oid) => byId.get(oid))
    .filter((o): o is NonNullable<typeof o> => !!o && o.id !== patientId)
    .map((o) => ({
      kind: 'name_alert' as const,
      message: `${o.ward} already has ${displayName(o.given, o.middle, o.family)} in bed ${o.bed}. Name alert will be raised.`,
      bed: o.bed,
    }));
}

export async function previewTransfer(s: Session, admissionId: string, toWardId: string): Promise<{ warnings: TransferWarning[] }> {
  assertCan(s, 'admission.transfer');
  const sql = db();
  const a = await loadAdmission(sql, admissionId);
  await assertWardScope(sql, s, a.patient_id, a.ward_id);
  await requireVerified(s, a.patient_id, undefined, sql);
  return { warnings: await destinationWarnings(sql, a.patient_id, toWardId) };
}

/** Names of this patient and every current inpatient, so a Claude payload containing any of them is refused. */
async function blockedNames(sql: Db, patientId: string): Promise<string[]> {
  const rows = await sql<{ given_name: string; middle_names: string | null; family_name: string; other_names: string[] }[]>`
    SELECT given_name, middle_names, family_name, other_names FROM patients
    WHERE id = ${patientId} OR id IN (SELECT patient_id FROM admissions WHERE discharged_at IS NULL)`;
  return rows.flatMap((r) => [r.given_name, r.middle_names ?? '', r.family_name, ...r.other_names]);
}

async function handoverFacts(sql: Db, patientId: string, admission: { primary_diagnosis: string | null; admitted_at: Date }, extra: HandoverFact[]): Promise<HandoverFact[]> {
  const [p] = await sql<{ dob: string | null; dob_precision: DobPrecision; sex: Sex }[]>`SELECT dob::text AS dob, dob_precision, sex FROM patients WHERE id = ${patientId}`;
  const facts: HandoverFact[] = [];
  const age = p ? ageOf(p.dob, p.dob_precision) : { ageYears: null };
  facts.push({ id: 'F1', section: 'who', text: `${age.ageYears ?? 'Unknown'} years, ${p?.sex ?? 'unknown'}.` });
  facts.push({ id: 'F2', section: 'why', text: `Admitted ${isoReq(admission.admitted_at).slice(0, 10)} for ${admission.primary_diagnosis ?? 'reason not recorded'}.` });
  const orders = await sql<{ kind: string; display: string; dose: string | null; frequency: string | null; due_at: Date | null }[]>`
    SELECT kind::text AS kind, display, dose, frequency, due_at FROM orders WHERE patient_id = ${patientId} AND status = 'active' ORDER BY due_at NULLS LAST LIMIT 12`;
  for (const o of orders) {
    const due = o.due_at ? `, due ${isoReq(o.due_at).slice(11, 16)} UTC` : '';
    facts.push({
      id: `F${facts.length + 1}`,
      section: o.kind === 'medication' ? 'medicines' : 'pending',
      text: o.kind === 'medication' ? `${o.display}${o.dose ? ` ${o.dose}` : ''}${o.frequency ? ` ${o.frequency}` : ''}${due}.` : `Pending ${o.kind}: ${o.display}${due}.`,
    });
  }
  const flags = await sql<{ code: string; severity: string }[]>`
    SELECT code, severity FROM consistency_flags WHERE patient_id = ${patientId} AND status IN ('open','acknowledged') LIMIT 6`;
  for (const f of flags) {
    facts.push({ id: `F${facts.length + 1}`, section: 'flags', text: `Open ${f.severity} flag: ${FLAG_SENTENCE[f.code] ?? 'A record needs review.'}` });
  }
  for (const e of extra) facts.push({ ...e, id: `F${facts.length + 1}` });
  return facts;
}

export async function transferAdmission(
  s: Session,
  admissionId: string,
  input: TransferInput,
): Promise<{ admissionId: string; warnings: TransferWarning[]; handover: HandoverNote }> {
  assertCan(s, 'admission.transfer');
  const sql = db();
  const a = await loadAdmission(sql, admissionId);
  if (a.discharged_at) throw new HttpError(409, 'conflict', 'This admission is already closed.');
  await assertWardScope(sql, s, a.patient_id, a.ward_id);
  await requireVerified(s, a.patient_id, undefined, sql);
  const [to] = await sql<{ id: string; name: string; bed_count: number }[]>`SELECT id, name, bed_count FROM wards WHERE id = ${input.toWardId}`;
  if (!to) notFound('Ward not found.');
  if (to.id === a.ward_id && input.toBedLabel === a.bed_label) throw new HttpError(409, 'conflict', 'The patient is already in this bed.');
  const n = Number(input.toBedLabel);
  if (!Number.isInteger(n) || n < 1 || n > to.bed_count) throw new HttpError(400, 'validation_error', 'That bed does not exist on this ward.');

  const warnings = to.id === a.ward_id ? [] : await destinationWarnings(sql, a.patient_id, to.id);
  let moveId: string;
  try {
    moveId = await sql.begin(async (tx: Tx) => {
      const [locked] = await tx<{ discharged_at: Date | null; ward_id: string; bed_label: string }[]>`
        SELECT discharged_at, ward_id, bed_label FROM admissions WHERE id = ${admissionId} FOR UPDATE`;
      if (locked.discharged_at || locked.ward_id !== a.ward_id || locked.bed_label !== a.bed_label) {
        throw new HttpError(409, 'conflict', 'This patient was moved or discharged by someone else. Reload and try again.');
      }
      const [busy] = await tx<{ id: string }[]>`
        SELECT id FROM admissions WHERE ward_id = ${to.id} AND bed_label = ${input.toBedLabel} AND discharged_at IS NULL`;
      if (busy) throw new HttpError(409, 'conflict', 'That bed is occupied.');
      await tx`UPDATE admissions SET ward_id = ${to.id}, bed_label = ${input.toBedLabel} WHERE id = ${admissionId}`;
      const [m] = await tx<{ id: string }[]>`
        INSERT INTO admission_moves (admission_id, patient_id, from_ward_id, from_bed, to_ward_id, to_bed, reason, moved_by)
        VALUES (${admissionId}, ${a.patient_id}, ${a.ward_id}, ${a.bed_label}, ${to.id}, ${input.toBedLabel}, ${input.reason}, ${s.userId})
        RETURNING id`;
      await writeAudit(tx, {
        actor: { userId: s.userId, role: s.role, requestId: s.requestId },
        action: 'admission.transfer',
        entityType: 'admission',
        entityId: admissionId,
        patientId: a.patient_id,
        details: { fromWardId: a.ward_id, fromBed: a.bed_label, toWardId: to.id, toBed: input.toBedLabel, nameAlertRaised: warnings.length > 0 },
      });
      return m.id;
    });
  } catch (err) {
    if (isUniqueViolation(err, 'one_bed_occupant')) throw new HttpError(409, 'conflict', 'That bed is occupied.');
    throw err;
  }

  const cautions: HandoverFact[] = [
    { id: '', section: 'identity', text: `Moved from bed ${a.bed_label} (${a.ward_name}) to bed ${input.toBedLabel} (${to.name}). Check two identifiers, not the bed number.` },
    ...warnings.map((w) => ({
      id: '',
      section: 'identity' as const,
      text: `The destination ward already has a patient with a similar name${w.bed ? ` in bed ${w.bed}` : ''}. A name alert will be raised.`,
    })),
  ];
  const facts = await handoverFacts(sql, a.patient_id, a, cautions);
  const note = input.aiHandover ? await handoverNote(facts, a.ward_name, new Date(), {}, await blockedNames(sql, a.patient_id)) : structuredHandover(facts, a.ward_name, new Date());
  await sql.begin(async (tx: Tx) => {
    await tx`UPDATE admission_moves SET handover = ${tx.json(JSON.parse(JSON.stringify(note)))} WHERE id = ${moveId}`;
    if (note.source === 'ai') {
      await writeAudit(tx, {
        actor: { userId: s.userId, role: s.role, requestId: s.requestId },
        action: 'ai.handover',
        entityType: 'admission_move',
        entityId: moveId,
        patientId: a.patient_id,
        details: { lines: note.lines.length },
      });
    }
  });
  return { admissionId, warnings, handover: note };
}

export async function recentMove(sql: Db, patientId: string): Promise<RecentMove | null> {
  const [m] = await sql<{ from_ward: string; from_bed: string; to_ward: string; to_bed: string; moved_at: Date; reason: string; handover: HandoverNote | null }[]>`
    SELECT fw.name AS from_ward, m.from_bed, tw.name AS to_ward, m.to_bed, m.moved_at, m.reason, m.handover
    FROM admission_moves m JOIN wards fw ON fw.id = m.from_ward_id JOIN wards tw ON tw.id = m.to_ward_id
    JOIN admissions a ON a.id = m.admission_id AND a.discharged_at IS NULL
    WHERE m.patient_id = ${patientId} AND m.moved_at > now() - make_interval(hours => ${MOVE_BADGE_HOURS})
    ORDER BY m.moved_at DESC LIMIT 1`;
  if (!m) return null;
  return { fromWard: m.from_ward, fromBed: m.from_bed, toWard: m.to_ward, toBed: m.to_bed, movedAt: isoReq(m.moved_at), reason: m.reason, handover: m.handover };
}

export async function recentMovesForWard(sql: Db, wardId: string): Promise<Map<string, RecentMove>> {
  const rows = await sql<{ patient_id: string }[]>`
    SELECT DISTINCT m.patient_id FROM admission_moves m JOIN admissions a ON a.id = m.admission_id AND a.discharged_at IS NULL
    WHERE a.ward_id = ${wardId} AND m.moved_at > now() - make_interval(hours => ${MOVE_BADGE_HOURS})`;
  const out = new Map<string, RecentMove>();
  for (const r of rows) {
    const m = await recentMove(sql, r.patient_id);
    if (m) out.set(r.patient_id, m);
  }
  return out;
}

export async function openAdmissionFor(s: Session, patientId: string): Promise<{ admissionId: string; wardId: string; wardName: string; bedLabel: string } | null> {
  assertCan(s, 'ward.view');
  const [a] = await db()<{ id: string; ward_id: string; name: string; bed_label: string }[]>`
    SELECT a.id, a.ward_id, w.name, a.bed_label FROM admissions a JOIN wards w ON w.id = a.ward_id
    WHERE a.patient_id = ${patientId} AND a.discharged_at IS NULL`;
  return a ? { admissionId: a.id, wardId: a.ward_id, wardName: a.name, bedLabel: a.bed_label } : null;
}

export async function dischargeAdmission(
  s: Session,
  admissionId: string,
  input: DischargeInput,
): Promise<{ admissionId: string; appointmentId: string | null; summary: DischargeDraft }> {
  assertCan(s, 'admission.discharge');
  const sql = db();
  const a = await loadAdmission(sql, admissionId);
  if (a.discharged_at) throw new HttpError(409, 'conflict', 'This admission is already closed.');
  await assertWardScope(sql, s, a.patient_id, a.ward_id);
  await requireVerified(s, a.patient_id, undefined, sql);
  if (input.followUp) {
    const [sp] = await sql<{ code: string }[]>`SELECT code FROM service_points WHERE code = ${input.followUp.servicePoint}`;
    if (!sp) throw new HttpError(400, 'validation_error', 'Unknown service point.');
    if (input.followUp.date < eatToday()) throw new HttpError(400, 'validation_error', 'The follow-up date is in the past.');
  }
  const facts = await handoverFacts(sql, a.patient_id, a, input.followUp
    ? [{ id: '', section: 'followup', text: `Follow-up booked for ${input.followUp.date} at ${input.followUp.servicePoint}: ${input.followUp.reason}.` }]
    : []);
  const summary = await dischargeSummary(facts, input.aiSummary === true, new Date(), {}, input.aiSummary ? await blockedNames(sql, a.patient_id) : []);

  const apptId = await sql.begin(async (tx: Tx) => {
    const [locked] = await tx<{ discharged_at: Date | null }[]>`SELECT discharged_at FROM admissions WHERE id = ${admissionId} FOR UPDATE`;
    if (locked.discharged_at) throw new HttpError(409, 'conflict', 'This admission is already closed.');
    await tx`UPDATE admissions SET discharged_at = now() WHERE id = ${admissionId}`;
    let id: string | null = null;
    if (input.followUp) {
      const [ap] = await tx<{ id: string }[]>`
        INSERT INTO appointments (patient_id, admission_id, appt_date, service_point, reason, created_by)
        VALUES (${a.patient_id}, ${admissionId}, ${input.followUp.date}, ${input.followUp.servicePoint}, ${input.followUp.reason}, ${s.userId})
        RETURNING id`;
      id = ap.id;
      await writeAudit(tx, {
        actor: { userId: s.userId, role: s.role, requestId: s.requestId },
        action: 'appointment.book',
        entityType: 'appointment',
        entityId: id,
        patientId: a.patient_id,
        details: { date: input.followUp.date, servicePoint: input.followUp.servicePoint },
      });
    }
    await tx`INSERT INTO discharge_summaries (admission_id, patient_id, body, created_by)
      VALUES (${admissionId}, ${a.patient_id}, ${tx.json(JSON.parse(JSON.stringify(summary)))}, ${s.userId})`;
    await writeAudit(tx, {
      actor: { userId: s.userId, role: s.role, requestId: s.requestId },
      action: 'admission.discharge',
      entityType: 'admission',
      entityId: admissionId,
      patientId: a.patient_id,
      details: { wardId: a.ward_id, bed: a.bed_label, followUp: !!input.followUp, aiSummary: summary.source === 'ai' },
    });
    return id;
  });
  return { admissionId, appointmentId: apptId, summary };
}

export interface ExpectedPatient {
  appointmentId: string;
  patientId: string;
  displayName: string;
  reason: string;
  status: 'booked' | 'arrived' | 'missed';
}

export async function expectedToday(s: Session, servicePoint: string): Promise<ExpectedPatient[]> {
  assertCan(s, 'queue.call');
  const rows = await db()<{ id: string; patient_id: string; given_name: string; middle_names: string | null; family_name: string; reason: string; status: ExpectedPatient['status'] }[]>`
    SELECT ap.id, ap.patient_id, p.given_name, p.middle_names, p.family_name, ap.reason, ap.status
    FROM appointments ap JOIN patients p ON p.id = ap.patient_id
    WHERE ap.service_point = ${servicePoint} AND ap.appt_date = ${eatToday()}::date
    ORDER BY ap.status, p.family_name`;
  return rows.map((r) => ({
    appointmentId: r.id,
    patientId: r.patient_id,
    displayName: displayName(r.given_name, r.middle_names, r.family_name),
    reason: r.reason,
    status: r.status,
  }));
}

/** Links today's booked follow-up to the ticket issued at arrival, so the same patient record is used. */
export async function markAppointmentArrived(tx: Tx, s: Session, patientId: string, servicePoint: string, ticketId: string): Promise<void> {
  const rows = await tx<{ id: string }[]>`
    UPDATE appointments SET status = 'arrived', arrived_at = now(), ticket_id = ${ticketId}
    WHERE patient_id = ${patientId} AND service_point = ${servicePoint} AND appt_date = ${eatToday()}::date AND status = 'booked'
    RETURNING id`;
  for (const r of rows) {
    await writeAudit(tx, {
      actor: { userId: s.userId, role: s.role, requestId: s.requestId },
      action: 'appointment.arrived',
      entityType: 'appointment',
      entityId: r.id,
      patientId,
      details: { servicePoint },
    });
  }
}

export interface StayEvent {
  at: string;
  kind: 'arrival' | 'admission' | 'move' | 'order' | 'result' | 'discharge' | 'followup_booked' | 'attended';
  title: string;
  detail: string | null;
}

export async function patientStay(s: Session, patientId: string): Promise<{ events: StayEvent[]; latestSummary: DischargeDraft | null }> {
  assertCan(s, 'summary.view');
  const sql = db();
  await ensureChartAccess(sql, s, patientId, undefined);
  const ev: StayEvent[] = [];
  const tickets = await sql<{ created_at: Date; service_point: string; ticket_label: string }[]>`
    SELECT created_at, service_point, ticket_label FROM queue_tickets WHERE patient_id = ${patientId} ORDER BY created_at`;
  const appts = await sql<{ created_at: Date; appt_date: string; service_point: string; reason: string; status: string; arrived_at: Date | null; ticket_id: string | null }[]>`
    SELECT created_at, appt_date::text AS appt_date, service_point, reason, status, arrived_at, ticket_id FROM appointments WHERE patient_id = ${patientId}`;
  const attendedTickets = new Set(appts.map((a) => a.ticket_id).filter(Boolean));
  for (const t of tickets) ev.push({ at: isoReq(t.created_at), kind: 'arrival', title: `Arrived at ${t.service_point}`, detail: `Ticket ${t.ticket_label}` });
  const adms = await sql<{ id: string; admitted_at: Date; discharged_at: Date | null; ward: string; primary_diagnosis: string | null }[]>`
    SELECT a.id, a.admitted_at, a.discharged_at, w.name AS ward, a.primary_diagnosis FROM admissions a JOIN wards w ON w.id = a.ward_id WHERE a.patient_id = ${patientId}`;
  const moves = await sql<{ admission_id: string; moved_at: Date; from_ward: string; from_bed: string; to_ward: string; to_bed: string; reason: string }[]>`
    SELECT m.admission_id, m.moved_at, fw.name AS from_ward, m.from_bed, tw.name AS to_ward, m.to_bed, m.reason
    FROM admission_moves m JOIN wards fw ON fw.id = m.from_ward_id JOIN wards tw ON tw.id = m.to_ward_id WHERE m.patient_id = ${patientId} ORDER BY m.moved_at`;
  for (const a of adms) {
    const first = moves.find((m) => m.admission_id === a.id);
    ev.push({ at: isoReq(a.admitted_at), kind: 'admission', title: `Admitted to ${first?.from_ward ?? a.ward}`, detail: a.primary_diagnosis });
    if (a.discharged_at) ev.push({ at: isoReq(a.discharged_at), kind: 'discharge', title: `Discharged from ${a.ward}`, detail: null });
  }
  for (const m of moves) ev.push({ at: isoReq(m.moved_at), kind: 'move', title: `Moved from bed ${m.from_bed} (${m.from_ward}) to bed ${m.to_bed} (${m.to_ward})`, detail: m.reason });
  const orders = await sql<{ ordered_at: Date; kind: string; display: string; status: string }[]>`
    SELECT ordered_at, kind::text AS kind, display, status FROM orders WHERE patient_id = ${patientId} ORDER BY ordered_at`;
  for (const o of orders) ev.push({ at: isoReq(o.ordered_at), kind: o.status === 'completed' && o.kind !== 'medication' ? 'result' : 'order', title: `${o.kind === 'medication' ? 'Medicine' : o.kind === 'lab' ? 'Lab test' : 'Imaging'}: ${o.display}`, detail: o.status });
  for (const ap of appts) {
    ev.push({ at: isoReq(ap.created_at), kind: 'followup_booked', title: `Follow-up booked for ${ap.appt_date} at ${ap.service_point}`, detail: ap.reason });
    if (ap.arrived_at) ev.push({ at: isoReq(ap.arrived_at), kind: 'attended', title: `Attended follow-up at ${ap.service_point}`, detail: attendedTickets.size ? 'Same patient record, identity checked at arrival' : null });
  }
  ev.sort((x, y) => x.at.localeCompare(y.at));
  const [sum] = await sql<{ body: DischargeDraft }[]>`SELECT body FROM discharge_summaries WHERE patient_id = ${patientId} ORDER BY created_at DESC LIMIT 1`;
  return { events: ev, latestSummary: sum?.body ?? null };
}

export interface PatientFlowView {
  admission: { admissionId: string; wardId: string; wardName: string; bedLabel: string } | null;
  move: RecentMove | null;
  servicePoints: { code: string; name: string }[];
}

export async function getPatientFlow(s: Session, patientId: string): Promise<PatientFlowView> {
  assertCan(s, 'ward.view');
  const sql = db();
  const admission = await openAdmissionFor(s, patientId);
  const move = admission ? await recentMove(sql, patientId) : null;
  const servicePoints = await sql<{ code: string; name: string }[]>`SELECT code, name FROM service_points ORDER BY name`;
  return { admission, move, servicePoints: [...servicePoints] };
}
