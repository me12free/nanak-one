import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Session } from '@/lib/auth/types';
import { closeDb, db } from '@/lib/db/client';
import { getConfirmCard, recordPatientConfirm } from '@/lib/services/patientConfirm';
import { findActiveVerification } from '@/lib/rbac/guard';

// Runs against a seeded database (npm run test:db). Inserts its own verification events for a seeded patient.
let nurse: Session;
let patientId: string;

async function passedCheck(): Promise<string> {
  const [v] = await db()<{ id: string }[]>`
    INSERT INTO verification_events (patient_id, user_id, context, entry, plan, steps, passes, required_passes, result, valid_until)
    VALUES (${patientId}, ${nurse.userId}, 'chart_open', 'search', '{}'::jsonb, '[]'::jsonb, 2, 2, 'verified', now() + interval '10 minutes')
    RETURNING id`;
  return v.id;
}

beforeAll(async () => {
  const [u] = await db()<{ id: string; role: Session['role']; display_name: string }[]>`SELECT id, role, display_name FROM users WHERE username = 'nurse2.demo'`;
  nurse = { sessionId: 'test', userId: u.id, username: 'nurse2.demo', displayName: u.display_name, role: u.role, mustChangePassword: false, expiresAt: new Date(Date.now() + 3600_000), requestId: 'it-confirm', ip: null };
  const [p] = await db()<{ id: string }[]>`SELECT id FROM patients WHERE dob_precision = 'day' AND NOT is_temporary ORDER BY mrn LIMIT 1`;
  patientId = p.id;
});

afterAll(async () => {
  await closeDb();
});

describe('patient confirm card', () => {
  it('is refused (428) without a passed check', async () => {
    await db()`UPDATE verification_events SET valid_until = now() WHERE patient_id = ${patientId} AND user_id = ${nurse.userId} AND valid_until > now()`;
    await expect(getConfirmCard(nurse, patientId)).rejects.toMatchObject({ status: 428 });
  });

  it('returns the first name and birth year after a passed check, and audits the view', async () => {
    const vid = await passedCheck();
    const card = await getConfirmCard(nurse, patientId);
    expect(card.firstName.length).toBeGreaterThan(0);
    expect(card.birthYear).toMatch(/^\d{4}$/);
    const [a] = await db()<{ n: number }[]>`SELECT count(*)::int AS n FROM audit_log WHERE action = 'identity.confirm_card_view' AND entity_id = ${vid}`;
    expect(a.n).toBe(1);
  });

  it('a "yes" keeps the check valid and is recorded on the verification', async () => {
    const vid = await passedCheck();
    const out = await recordPatientConfirm(nurse, patientId, vid, { answer: 'yes' });
    expect(out.verificationValid).toBe(true);
    const [v] = await db()<{ steps: { method: string; outcome: string }[] }[]>`SELECT steps FROM verification_events WHERE id = ${vid}`;
    expect(v.steps.at(-1)).toMatchObject({ method: 'patient_confirms', outcome: 'pass' });
  });

  it('a "no" fails the check at once, raises a high flag and cannot be recorded twice', async () => {
    await db()`UPDATE verification_events SET valid_until = now() WHERE patient_id = ${patientId} AND user_id = ${nurse.userId} AND valid_until > now()`;
    const vid = await passedCheck();
    const out = await recordPatientConfirm(nurse, patientId, vid, { answer: 'no' });
    expect(out.verificationValid).toBe(false);
    expect(out.flagId).toBeTruthy();
    const [v] = await db()<{ result: string }[]>`SELECT result FROM verification_events WHERE id = ${vid}`;
    expect(v.result).toBe('failed');
    expect(await findActiveVerification(db(), nurse.userId, patientId)).toBeNull();
    const [f] = await db()<{ code: string; severity: string; status: string }[]>`SELECT code, severity, status FROM consistency_flags WHERE id = ${out.flagId!}`;
    expect(f).toMatchObject({ code: 'PATIENT_DENIED', severity: 'high', status: 'open' });
    await expect(recordPatientConfirm(nurse, patientId, vid, { answer: 'yes' })).rejects.toMatchObject({ status: 428 });
    await expect(getConfirmCard(nurse, patientId)).rejects.toMatchObject({ status: 428 });
  });
});
