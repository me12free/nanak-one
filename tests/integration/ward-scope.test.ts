import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Session } from '@/lib/auth/types';
import { closeDb, db } from '@/lib/db/client';
import { getSummary } from '@/lib/services/summary';
import { breakGlass } from '@/lib/services/wardScope';

// Runs against a seeded database (npm run test:db): nurse2.demo is assigned to the Medical Ward only.
let nurse2: Session;
let doctor: Session;
let otherWardPatient: string;
let ownWardPatient: string;

async function sessionFor(username: string): Promise<Session> {
  const [u] = await db()<{ id: string; role: Session['role']; display_name: string }[]>`SELECT id, role, display_name FROM users WHERE username = ${username}`;
  return { sessionId: 'test', userId: u.id, username, displayName: u.display_name, role: u.role, mustChangePassword: false, expiresAt: new Date(Date.now() + 3600_000), requestId: 'it-scope', ip: null };
}

async function admittedOn(code: string): Promise<string> {
  const [p] = await db()<{ id: string }[]>`
    SELECT a.patient_id AS id FROM admissions a JOIN wards w ON w.id = a.ward_id WHERE w.code = ${code} AND a.discharged_at IS NULL ORDER BY a.bed_label LIMIT 1`;
  return p.id;
}

beforeAll(async () => {
  nurse2 = await sessionFor('nurse2.demo');
  doctor = await sessionFor('doctor.demo');
  otherWardPatient = await admittedOn('SUR');
  ownWardPatient = await admittedOn('MED');
  await db()`UPDATE break_glass_grants SET expires_at = created_at + interval '1 second' WHERE user_id = ${nurse2.userId} AND expires_at > now()`;
});

afterAll(async () => {
  await closeDb();
});

describe('ward scoping with break-the-glass', () => {
  it('a ward-assigned nurse is refused another ward\'s chart', async () => {
    await expect(getSummary(nurse2, otherWardPatient, { entry: 'search' })).rejects.toMatchObject({ status: 403, details: { reason: 'ward_scope' } });
  });

  it('her own ward is not ward-refused (the identity check still applies)', async () => {
    await expect(getSummary(nurse2, ownWardPatient, { entry: 'search' })).rejects.toMatchObject({ status: 428 });
  });

  it('other roles are not ward scoped', async () => {
    await expect(getSummary(doctor, otherWardPatient, { entry: 'search' })).rejects.toMatchObject({ status: 428 });
  });

  it('break-the-glass with a reason opens the gate for that patient only, and is audited', async () => {
    const g = await breakGlass(nurse2, otherWardPatient, { reason: 'Covering the surgical ward during a staff break' });
    await expect(getSummary(nurse2, otherWardPatient, { entry: 'search' })).rejects.toMatchObject({ status: 428 });
    const [a] = await db()<{ n: number }[]>`SELECT count(*)::int AS n FROM audit_log WHERE action = 'access.break_glass' AND details->>'grantId' = ${g.grantId}`;
    expect(a.n).toBe(1);
    const second = await admittedOn('PMW');
    await expect(getSummary(nurse2, second, { entry: 'search' })).rejects.toMatchObject({ status: 403 });
  });
});
