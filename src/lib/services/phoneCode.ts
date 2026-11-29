import { randomUUID } from 'node:crypto';
import type { Session } from '@/lib/auth/types';
import { db, type Db, type Tx } from '@/lib/db/client';
import { writeAudit } from '@/lib/audit';
import { assertCan } from '@/lib/rbac/guard';
import { HttpError } from '@/lib/http/errors';
import { decryptText } from '@/lib/crypto';
import { codesMatch, hashCode, maskLast4, newCode, smsText } from '@/lib/sms/code';
import { POLICY } from '@/lib/identity/policy';
import type { StepOutcome } from '@/lib/identity';
import { smsAdapter, SmsDeliveryError } from '@/lib/sms';
import { ageOf } from './_shared';
import { loadPatientCore } from './patients';
import { assertWardScope } from './wardScope';

const RULES = POLICY.smsCode;

interface Target {
  recipient: 'patient' | 'guardian';
  phoneEnc: Buffer;
  phoneBidx: Buffer;
}

/** Minors and dependents receive the code on a guardian's phone (primary guardian first), never on a number typed at the desk. */
export async function codeTarget(sql: Db, patientId: string): Promise<{ target: Target | null; shared: boolean }> {
  const core = await loadPatientCore(sql, patientId);
  const age = ageOf(core.patient.dob, core.patient.dob_precision);
  const [p] = await sql<{ phone_enc: Buffer | null; phone_bidx: Buffer | null; dependent: boolean }[]>`
    SELECT phone_enc, phone_bidx,
      EXISTS (SELECT 1 FROM patient_id_profiles WHERE patient_id = ${patientId} AND flags && ARRAY['cognitive_impairment','unconscious_or_emergency']::text[]) AS dependent
    FROM patients WHERE id = ${patientId}`;
  const minor = age.ageBand === 'neonate_lt_3m' || age.ageBand === 'child';
  let target: Target | null = null;
  if (minor || p.dependent) {
    const [g] = await sql<{ phone_enc: Buffer; phone_bidx: Buffer }[]>`
      SELECT phone_enc, phone_bidx FROM patient_guardians
      WHERE patient_id = ${patientId} AND phone_enc IS NOT NULL AND phone_bidx IS NOT NULL
      ORDER BY is_primary DESC, created_at ASC LIMIT 1`;
    if (g) target = { recipient: 'guardian', phoneEnc: g.phone_enc, phoneBidx: g.phone_bidx };
  } else if (p.phone_enc && p.phone_bidx) {
    target = { recipient: 'patient', phoneEnc: p.phone_enc, phoneBidx: p.phone_bidx };
  }
  if (!target) return { target: null, shared: false };
  // Families share phones: the same number on file for anyone else (as their own or a guardian's) weakens the code.
  const [{ n }] = await sql<{ n: number }[]>`
    SELECT (SELECT count(*) FROM patients WHERE phone_bidx = ${target.phoneBidx} AND id <> ${patientId})
         + (SELECT count(DISTINCT patient_id) FROM patient_guardians WHERE phone_bidx = ${target.phoneBidx} AND patient_id <> ${patientId}) AS n`;
  return { target, shared: Number(n) > 0 };
}

export interface PhoneCodeSent {
  sentTo: string;
  recipient: 'patient' | 'guardian';
  expiresAt: string;
  demoOutbox: boolean;
}

export async function sendPhoneCode(s: Session, patientId: string): Promise<PhoneCodeSent> {
  assertCan(s, 'identity.verify');
  const sql = db();
  const core = await loadPatientCore(sql, patientId);
  await assertWardScope(sql, s, patientId, core.admission?.wardId ?? null);
  const { target } = await codeTarget(sql, patientId);
  if (!target) throw new HttpError(409, 'invalid_state', 'There is no phone number on file to send a code to. Use another check.');
  const [counts] = await sql<{ patient: number; staff: number }[]>`
    SELECT
      (SELECT count(*)::int FROM phone_codes WHERE patient_id = ${patientId} AND created_at > now() - interval '10 minutes') AS patient,
      (SELECT count(*)::int FROM phone_codes WHERE sent_by = ${s.userId} AND created_at > now() - interval '10 minutes') AS staff`;
  if (counts.patient >= RULES.sendsPerPatientPer10Min || counts.staff >= RULES.sendsPerStaffPer10Min)
    throw new HttpError(429, 'rate_limited', 'Too many codes sent. Wait a few minutes, or use another check.');

  const to = decryptText(target.phoneEnc, 'phone');
  const sentTo = maskLast4(to);
  const code = newCode();
  const id = randomUUID();
  const adapter = smsAdapter();
  const expiresAt = new Date(Date.now() + RULES.expiresMinutes * 60_000);

  await sql.begin(async (tx) => {
    // Only the newest code for this patient and staff member can be used.
    await tx`UPDATE phone_codes SET locked_at = now() WHERE patient_id = ${patientId} AND sent_by = ${s.userId} AND consumed_at IS NULL AND locked_at IS NULL`;
    await tx`
      INSERT INTO phone_codes (id, patient_id, sent_by, recipient, phone_bidx, code_hash, expires_at)
      VALUES (${id}, ${patientId}, ${s.userId}, ${target.recipient}, ${target.phoneBidx}, ${hashCode(id, code)}, ${expiresAt})`;
    try {
      await adapter.send(tx, { to, toMasked: sentTo, body: smsText(code), sentBy: s.userId });
    } catch (err) {
      if (err instanceof SmsDeliveryError) throw new HttpError(502, 'delivery_failed', 'The SMS could not be sent. Use another check.');
      throw err;
    }
    await writeAudit(tx, {
      actor: { userId: s.userId, role: s.role, requestId: s.requestId },
      action: 'identity.phone_code_sent',
      entityType: 'patient',
      entityId: patientId,
      patientId,
      details: { recipient: target.recipient, to: sentTo, provider: adapter.name },
    });
  });
  return { sentTo, recipient: target.recipient, expiresAt: expiresAt.toISOString(), demoOutbox: adapter.showsMessages };
}

/**
 * Checks the code inside the verification transaction. Single use, expires, and locks after the maximum attempts.
 * No code sent, or an expired or locked code, is "unavailable" (not a mismatch); a wrong code is a fail.
 */
export async function consumePhoneCode(tx: Tx, s: Session, patientId: string, entered: string | undefined): Promise<StepOutcome> {
  const [row] = await tx<{ id: string; code_hash: Buffer; attempts: number; recipient: string }[]>`
    SELECT id, code_hash, attempts, recipient FROM phone_codes
    WHERE patient_id = ${patientId} AND sent_by = ${s.userId} AND consumed_at IS NULL AND locked_at IS NULL AND expires_at > now()
    ORDER BY created_at DESC LIMIT 1 FOR UPDATE`;
  if (!row) return 'unavailable';
  const ok = !!entered && codesMatch(row.code_hash, row.id, entered);
  if (ok) await tx`UPDATE phone_codes SET consumed_at = now() WHERE id = ${row.id}`;
  else
    await tx`UPDATE phone_codes SET attempts = attempts + 1, locked_at = CASE WHEN attempts + 1 >= ${RULES.maxAttempts} THEN now() END WHERE id = ${row.id}`;
  await writeAudit(tx, {
    actor: { userId: s.userId, role: s.role, requestId: s.requestId },
    action: ok ? 'identity.phone_code_verified' : 'identity.phone_code_failed',
    entityType: 'patient',
    entityId: patientId,
    patientId,
    details: { recipient: row.recipient, attempt: row.attempts + 1, ...(ok ? {} : { locked: row.attempts + 1 >= RULES.maxAttempts }) },
  });
  return ok ? 'pass' : 'fail';
}
