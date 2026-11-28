import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Session } from '@/lib/auth/types';
import { closeDb, db } from '@/lib/db/client';
import { confirmLink, undoLink } from '@/lib/services/links';
import { patientAlert } from '@/lib/services/_shared';

// Runs against a seeded database (npm run test:db). Confirms one candidate and undoes it again.
let clerk: Session;
let link: { id: string; version: number; patient_id: string; mrn: string; dob: string };

beforeAll(async () => {
  const [u] = await db()<{ id: string; role: Session['role']; display_name: string }[]>`
    SELECT id, role, display_name FROM users WHERE username = 'clerk.demo'`;
  clerk = { sessionId: 'test', userId: u.id, username: 'clerk.demo', displayName: u.display_name, role: u.role, mustChangePassword: false, expiresAt: new Date(Date.now() + 3600_000), requestId: 'it-ids', ip: null };
  const candidates = await db()<{ id: string; version: number; patient_id: string; mrn: string; dob: string }[]>`
    SELECT l.id, l.version, l.patient_id, p.mrn, p.dob::text AS dob FROM record_links l JOIN patients p ON p.id = l.patient_id
    WHERE l.status = 'candidate' AND p.dob_precision = 'day'
      AND NOT EXISTS (SELECT 1 FROM record_links c WHERE c.source_record_id = l.source_record_id AND c.status = 'confirmed')`;
  for (const c of candidates) {
    if (await patientAlert(db(), c.patient_id)) {
      link = c;
      break;
    }
  }
  if (!link) throw new Error('seed has no candidate link for a name-alert patient');
});

afterAll(async () => {
  await closeDb();
});

describe('link confirm for a name-alert patient', () => {
  it('requires identifiers (428) and records nothing', async () => {
    await expect(confirmLink(clerk, link.id, { expectedVersion: link.version })).rejects.toMatchObject({ status: 428, code: 'identity_check_required' });
    const [l] = await db()<{ status: string }[]>`SELECT status FROM record_links WHERE id = ${link.id}`;
    expect(l.status).toBe('candidate');
  });

  it('refuses identifiers that do not match (422) and audits the refusal', async () => {
    await expect(
      confirmLink(clerk, link.id, { expectedVersion: link.version, identifiers: [{ kind: 'dob', value: '1900-01-01' }, { kind: 'mrn_last4', value: link.mrn.slice(-4) }] }),
    ).rejects.toMatchObject({ status: 422, code: 'verification_mismatch' });
    const [a] = await db()<{ n: number }[]>`
      SELECT count(*)::int AS n FROM audit_log WHERE action = 'link.confirm_refused' AND entity_id = ${link.id}`;
    expect(a.n).toBeGreaterThan(0);
    const [l] = await db()<{ status: string }[]>`SELECT status FROM record_links WHERE id = ${link.id}`;
    expect(l.status).toBe('candidate');
  });

  it('confirms with two matching identifiers, then undo puts it back', async () => {
    const done = await confirmLink(clerk, link.id, {
      expectedVersion: link.version,
      identifiers: [{ kind: 'dob', value: link.dob }, { kind: 'mrn_last4', value: link.mrn.slice(-4) }],
    });
    expect(done.status).toBe('confirmed');
    await undoLink(clerk, link.id, { expectedVersion: done.version, reason: 'Integration test cleanup' });
  });
});
