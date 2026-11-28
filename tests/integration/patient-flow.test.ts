import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Session } from '@/lib/auth/types';
import { closeDb, db, ownerDb } from '@/lib/db/client';
import { getWardBoard } from '@/lib/services/wards';
import { closeTicket, createTicket } from '@/lib/services/queues';
import { dischargeAdmission, expectedToday, listFreeBeds, patientStay, previewTransfer, transferAdmission } from '@/lib/services/patientFlow';

// Runs against a seeded database (npm run test:db). DEMO-001230 is a Fatuma Hassan who is not admitted;
// the Medical Ward already has a Fatuma Hassan, so a move there must raise a name alert.
const MRN = 'DEMO-001230';
let nurse: Session;
let doctor: Session;
let clerk: Session;
let patientId: string;
let admissionId: string;
let sur: string;
let med: string;
let medFree: string;
let medOccupied: string;

async function sessionFor(username: string): Promise<Session> {
  const [u] = await db()<{ id: string; role: Session['role']; display_name: string }[]>`SELECT id, role, display_name FROM users WHERE username = ${username}`;
  return { sessionId: 'test', userId: u.id, username, displayName: u.display_name, role: u.role, mustChangePassword: false, expiresAt: new Date(Date.now() + 3600_000), requestId: 'it-flow', ip: null };
}

async function verify(s: Session) {
  await db()`
    INSERT INTO verification_events (patient_id, user_id, context, entry, plan, steps, passes, required_passes, result, valid_until)
    VALUES (${patientId}, ${s.userId}, 'chart_open', 'search', ${db().json({ source: 'test' })}, ${db().json([])}, 2, 2, 'verified', now() + interval '5 minutes')`;
}

beforeAll(async () => {
  [nurse, doctor, clerk] = await Promise.all([sessionFor('nurse.demo'), sessionFor('doctor.demo'), sessionFor('clerk.demo')]);
  const sql = db();
  [{ id: patientId }] = await sql<{ id: string }[]>`SELECT id FROM patients WHERE mrn = ${MRN}`;
  await sql`UPDATE admissions SET discharged_at = now() WHERE patient_id = ${patientId} AND discharged_at IS NULL`;
  await sql`UPDATE verification_events SET valid_until = now() WHERE patient_id = ${patientId} AND valid_until > now()`;
  await sql`UPDATE queue_tickets SET status = 'served', closed_at = now() WHERE patient_id = ${patientId} AND status IN ('waiting','called')`;
  await sql`UPDATE appointments SET status = 'missed' WHERE patient_id = ${patientId} AND status = 'booked'`;
  const beds = await listFreeBeds(nurse);
  const s = beds.find((b) => b.ward.code === 'SUR')!;
  const m = beds.find((b) => b.ward.code === 'MED')!;
  sur = s.ward.id;
  med = m.ward.id;
  medFree = m.freeBeds[0];
  [{ bed_label: medOccupied }] = await sql<{ bed_label: string }[]>`SELECT bed_label FROM admissions WHERE ward_id = ${med} AND discharged_at IS NULL LIMIT 1`;
  [{ id: admissionId }] = await sql<{ id: string }[]>`
    INSERT INTO admissions (patient_id, ward_id, bed_label, admitted_at, primary_diagnosis)
    VALUES (${patientId}, ${sur}, ${s.freeBeds[s.freeBeds.length - 1]}, now() - interval '1 day', 'Test admission') RETURNING id`;
});

afterAll(async () => {
  await db()`UPDATE admissions SET discharged_at = now() WHERE patient_id = ${patientId} AND discharged_at IS NULL`;
  await closeDb();
});

describe('transfers', () => {
  it('requires a fresh identity check of the patient', async () => {
    await expect(transferAdmission(nurse, admissionId, { toWardId: med, toBedLabel: medFree, reason: 'Medical review' })).rejects.toMatchObject({ status: 428 });
  });

  it('refuses an occupied bed', async () => {
    await verify(nurse);
    await expect(transferAdmission(nurse, admissionId, { toWardId: med, toBedLabel: medOccupied, reason: 'Medical review' })).rejects.toMatchObject({ status: 409 });
  });

  it('refuses a role without the permission', async () => {
    await expect(transferAdmission({ ...nurse, role: 'lab' }, admissionId, { toWardId: med, toBedLabel: medFree, reason: 'x y z' })).rejects.toMatchObject({ status: 403 });
  });

  it('a ward-scoped nurse cannot move or preview a patient on another ward', async () => {
    const [{ id: wardId }] = await db()<{ id: string }[]>`SELECT id FROM wards WHERE code = 'PMW'`;
    await ownerDb()`INSERT INTO user_wards (user_id, ward_id) VALUES (${nurse.userId}, ${wardId}) ON CONFLICT DO NOTHING`;
    try {
      await expect(previewTransfer(nurse, admissionId, med)).rejects.toMatchObject({ status: 403 });
      await expect(transferAdmission(nurse, admissionId, { toWardId: med, toBedLabel: medFree, reason: 'Medical review' })).rejects.toMatchObject({ status: 403 });
    } finally {
      await ownerDb()`DELETE FROM user_wards WHERE user_id = ${nurse.userId} AND ward_id = ${wardId}`;
    }
  });

  it('warns before the move when the destination has a similar name', async () => {
    const { warnings } = await previewTransfer(nurse, admissionId, med);
    expect(warnings.length).toBeGreaterThan(0);
    expect(warnings[0].message).toMatch(/Medical Ward already has .*Name alert will be raised/);
  });

  it('moves the patient, frees the old bed, updates both boards and writes history and audit', async () => {
    const r = await transferAdmission(nurse, admissionId, { toWardId: med, toBedLabel: medFree, reason: 'Medical review' });
    expect(r.handover.lines.some((l) => l.section === 'identity')).toBe(true);
    expect(r.handover.lines.every((l) => l.cites.length > 0)).toBe(true);
    const others = await db()<{ given_name: string; family_name: string }[]>`
      SELECT p.given_name, p.family_name FROM admissions a JOIN patients p ON p.id = a.patient_id WHERE a.ward_id = ${med} AND a.discharged_at IS NULL`;
    const payload = JSON.stringify({ facts: r.handover.facts });
    for (const o of others) expect(payload).not.toContain(o.family_name);
    expect(payload).not.toMatch(/DEMO-\d/);
    expect(r.warnings[0].message).toMatch(/already has .* in bed/);
    const surBoard = await getWardBoard(nurse, sur);
    expect(surBoard.beds.some((b) => b.patient.id === patientId)).toBe(false);
    const medBoard = await getWardBoard(nurse, med);
    const bed = medBoard.beds.find((b) => b.patient.id === patientId)!;
    expect(bed.bedLabel).toBe(medFree);
    expect(bed.nameAlert).not.toBeNull();
    expect(bed.recentMove?.fromWard).toBe('Surgical Ward');
    const [a] = await db()<{ n: number }[]>`SELECT count(*)::int AS n FROM audit_log WHERE action = 'admission.transfer' AND entity_id = ${admissionId}`;
    expect(a.n).toBe(1);
  });
});

describe('discharge and follow-up', () => {
  it('discharges, books a follow-up that is expected today, and links the arrival to the same patient', async () => {
    await verify(doctor);
    const today = new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10);
    const r = await dischargeAdmission(doctor, admissionId, { followUp: { date: today, servicePoint: 'OPD-GENERAL', reason: 'Review' } });
    expect(r.appointmentId).toBeTruthy();
    expect(r.summary.needsReview).toBe(true);
    const exp = await expectedToday(clerk, 'OPD-GENERAL');
    expect(exp.find((e) => e.appointmentId === r.appointmentId)?.status).toBe('booked');
    const t = await createTicket(clerk, 'OPD-GENERAL', { patientId });
    const exp2 = await expectedToday(clerk, 'OPD-GENERAL');
    expect(exp2.find((e) => e.appointmentId === r.appointmentId)?.status).toBe('arrived');
    await closeTicket(clerk, t.id, 'no_show');
    await verify(doctor);
    const stay = await patientStay(doctor, patientId);
    const kinds = new Set(stay.events.map((e) => e.kind));
    for (const k of ['admission', 'move', 'discharge', 'followup_booked', 'attended', 'arrival'] as const) expect(kinds.has(k)).toBe(true);
  });
});
