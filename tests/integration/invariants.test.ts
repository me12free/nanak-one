import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { SourceRecordInput } from '@/lib/contracts';
import type { Session } from '@/lib/auth/types';
import { closeDb, db } from '@/lib/db/client';
import { importRecords } from '@/lib/adapters';
import { confirmLink, undoLink } from '@/lib/services/links';
import { submitVerification } from '@/lib/services/identity';
import { checkOrder, recordOrderAction } from '@/lib/services/orders';

// Runs against a migrated database only (npm run test:db). Creates its own uniquely named synthetic rows.
const run = Math.random().toString(36).slice(2, 8).toUpperCase();
const now = new Date().toISOString();
const dobA = '1980-05-17';

async function* rows(list: SourceRecordInput[]) {
  for (const r of list) yield r;
}

async function sessionFor(username: string): Promise<Session> {
  const [u] = await db()<{ id: string; role: Session['role']; display_name: string }[]>`
    SELECT id, role, display_name FROM users WHERE username = ${username}`;
  if (!u) throw new Error(`seed user ${username} missing: run npm run db:seed first`);
  return { sessionId: 'test', userId: u.id, username, displayName: u.display_name, role: u.role, mustChangePassword: false, expiresAt: new Date(Date.now() + 3600_000), requestId: `it-${run}`, ip: null };
}

let clerk: Session;
let nurse: Session;
let patientA: string;
let patientB: string;
let labRecord: string;
let orderId: string;

const reg = (mrn: string, name: string, dob: string, sex: 'male' | 'female'): SourceRecordInput => ({
  origin: 'registration',
  originRef: `IT-REG-${run}-${mrn}`,
  title: 'Registration',
  recordedAt: now,
  identity: { rawName: name, rawDob: dob, rawSex: sex, mrn: `DEMO-IT${run}${mrn}` },
});

beforeAll(async () => {
  clerk = await sessionFor('clerk.demo');
  nurse = await sessionFor('nurse.demo');
  await importRecords(
    rows([
      reg('1', `Testa Zawadi Kilonzo${run}`, dobA, 'female'),
      reg('2', `Testa Zawadi Kilonzi${run}`, '1981-05-17', 'female'),
      {
        origin: 'lab',
        originRef: `IT-LAB-${run}`,
        title: 'Full blood count',
        recordedAt: now,
        identity: { rawName: `Zawadi Testa Kilonzo${run}`, rawDob: dobA, rawSex: 'female' },
        clinical: { observations: [{ code: 'HB', rawName: 'Haemoglobin', valueNum: 12.1, unit: 'g/dL', flag: 'N', effectiveAt: now }] },
      },
      {
        origin: 'order_entry',
        originRef: `IT-ORD-${run}`,
        title: 'Medication order',
        recordedAt: now,
        identity: { rawName: `Testa Zawadi Kilonzo${run}`, rawDob: dobA, rawSex: 'female' },
        clinical: { order: { kind: 'medication', code: 'PARACETAMOL', display: 'Paracetamol 1 g', dose: '1 g', route: 'PO', orderedAt: now } },
      },
    ]),
    { adapter: 'json', actor: null, startedBy: clerk.userId, runSweep: false },
  );
  const sql = db();
  [{ id: patientA }] = await sql<{ id: string }[]>`SELECT id FROM patients WHERE mrn = ${`DEMO-IT${run}1`}`;
  [{ id: patientB }] = await sql<{ id: string }[]>`SELECT id FROM patients WHERE mrn = ${`DEMO-IT${run}2`}`;
  [{ id: labRecord }] = await sql<{ id: string }[]>`SELECT id FROM source_records WHERE origin_ref = ${`IT-LAB-${run}`}`;
  [{ id: orderId }] = await sql<{ id: string }[]>`
    SELECT o.id FROM orders o JOIN source_records sr ON sr.id = o.source_record_id WHERE sr.origin_ref = ${`IT-ORD-${run}`}`;
});

afterAll(async () => {
  await closeDb();
});

describe('safety invariants (database)', () => {
  it('I1: import and matching only propose; nothing is confirmed automatically', async () => {
    const links = await db()<{ status: string; method: string }[]>`SELECT status, method FROM record_links WHERE source_record_id = ${labRecord}`;
    expect(links.length).toBeGreaterThan(0);
    expect(links.every((l) => l.status === 'candidate')).toBe(true);
    const [o] = await db()<{ patient_id: string | null }[]>`SELECT patient_id FROM orders WHERE id = ${orderId}`;
    expect(o.patient_id).toBeNull();
  });

  it('I2: a record has at most one confirmed patient', async () => {
    const sql = db();
    const cands = await sql<{ id: string; patient_id: string; version: number }[]>`
      SELECT id, patient_id, version FROM record_links WHERE source_record_id = ${labRecord} AND status = 'candidate'`;
    const toA = cands.find((c) => c.patient_id === patientA)!;
    await confirmLink(clerk, toA.id, { expectedVersion: toA.version });
    let other = cands.find((c) => c.patient_id === patientB);
    if (!other) {
      [other] = await sql<{ id: string; patient_id: string; version: number }[]>`
        INSERT INTO record_links (source_record_id, patient_id, score, band, features, engine_version, method)
        VALUES (${labRecord}, ${patientB}, 40, 'possible', '[]'::jsonb, 'm1', 'manual') RETURNING id, patient_id, version`;
    }
    await expect(confirmLink(clerk, other.id, { expectedVersion: other.version })).rejects.toMatchObject({ status: 409, code: 'already_confirmed' });
    await expect(
      sql`UPDATE record_links SET status = 'confirmed', decided_by = ${clerk.userId}, decided_at = now() WHERE id = ${other.id}`,
    ).rejects.toMatchObject({ code: '23505' });
  });

  it('stale version is refused and undo returns the record to the queue', async () => {
    const sql = db();
    const [l] = await sql<{ id: string; version: number }[]>`
      SELECT id, version FROM record_links WHERE source_record_id = ${labRecord} AND status = 'confirmed'`;
    await expect(undoLink(clerk, l.id, { expectedVersion: l.version - 1, reason: 'wrong person' })).rejects.toMatchObject({ code: 'version_conflict' });
    const r = await undoLink(clerk, l.id, { expectedVersion: l.version, reason: 'wrong person' });
    expect(r.undone.status).toBe('undone');
    expect(r.requeued.status).toBe('candidate');
    await confirmLink(clerk, r.requeued.id, { expectedVersion: r.requeued.version });
  });

  it('I3: an order is acted on only after a verification of its own patient', async () => {
    const sql = db();
    const ord = await sql<{ id: string; version: number }[]>`
      SELECT l.id, l.version FROM record_links l JOIN orders o ON o.source_record_id = l.source_record_id
      WHERE o.id = ${orderId} AND l.patient_id = ${patientA} AND l.status = 'candidate'`;
    await confirmLink(clerk, ord[0].id, { expectedVersion: ord[0].version });

    await expect(checkOrder(nurse, orderId, { presentPatientId: patientA, verificationEventId: randomUUID() })).rejects.toMatchObject({ status: 428 });

    const steps = (name: string, dob: string) => [
      { method: 'patient_states_name_dob' as const, name, dob },
      { method: 'id_document' as const, value: 'nothing-on-file' },
    ];
    await expect(
      submitVerification(nurse, patientA, { context: 'med_admin', orderId, entry: 'order_list', steps: steps(`Testa Zawadi Kilonzo${run}`, '1999-01-01') }),
    ).rejects.toMatchObject({ status: 422, code: 'verification_failed' });

    const vB = await submitVerification(nurse, patientB, {
      context: 'med_admin',
      orderId,
      entry: 'order_list',
      steps: [{ method: 'patient_states_name_dob', name: `Testa Zawadi Kilonzi${run}`, dob: '1981-05-17' }],
      override: { reason: 'Integration test override path' },
    });
    const runB = await checkOrder(nurse, orderId, { presentPatientId: patientB, verificationEventId: vB.verificationEventId });
    expect(runB.verdict).toBe('hard_stop');
    expect(runB.flags.map((f) => f.ruleCode)).toContain('PATIENT_MISMATCH');
    await expect(
      recordOrderAction(nurse, orderId, { watchdogRunId: runB.runId, verificationEventId: vB.verificationEventId, action: 'med_given', override: { reason: 'trying to force it' } }),
    ).rejects.toMatchObject({ code: 'hard_stop' });
    await expect(
      sql`INSERT INTO order_actions (order_id, patient_id, verification_event_id, watchdog_run_id, action, performed_by)
          VALUES (${orderId}, ${patientB}, ${vB.verificationEventId}, ${runB.runId}, 'med_given', ${nurse.userId})`,
    ).rejects.toBeTruthy();

    const vA = await submitVerification(nurse, patientA, {
      context: 'med_admin',
      orderId,
      entry: 'order_list',
      steps: [{ method: 'patient_states_name_dob', name: `Testa Zawadi Kilonzo${run}`, dob: dobA }],
      override: { reason: 'Integration test, one identifier on file' },
    });
    const runA = await checkOrder(nurse, orderId, { presentPatientId: patientA, verificationEventId: vA.verificationEventId });
    expect(runA.verdict).not.toBe('hard_stop');
    const act = await recordOrderAction(nurse, orderId, {
      watchdogRunId: runA.runId,
      verificationEventId: vA.verificationEventId,
      action: 'med_given',
      ...(runA.verdict === 'warn' ? { acknowledgeWarn: true as const } : {}),
      ...(runA.verdict === 'block' ? { override: { reason: 'Integration test acknowledges block' } } : {}),
    });
    expect(act.actionId).toBeTruthy();
  });

  it('audit log is append-only for the application role', async () => {
    await expect(db()`UPDATE audit_log SET action = 'x' WHERE id = (SELECT max(id) FROM audit_log)`).rejects.toMatchObject({ code: '42501' });
    await expect(db()`DELETE FROM audit_log WHERE id = (SELECT max(id) FROM audit_log)`).rejects.toMatchObject({ code: '42501' });
  });
});
