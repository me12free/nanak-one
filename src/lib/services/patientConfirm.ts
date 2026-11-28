import type { ConfirmCardOutput, PatientConfirmInput, PatientConfirmOutput } from '@/lib/contracts';
import type { Session } from '@/lib/auth/types';
import { db } from '@/lib/db/client';
import { writeAudit } from '@/lib/audit';
import { assertCan, findActiveVerification } from '@/lib/rbac/guard';
import { HttpError } from '@/lib/http/errors';
import { sha256 } from '@/lib/crypto';
import { ageOf } from './_shared';

const MINOR_UNDER_YEARS = 12;
const actorOf = (s: Session) => ({ userId: s.userId, role: s.role, requestId: s.requestId });

/** The patient-facing card. Only after this user passed a check for this patient; an override does not count. */
export async function getConfirmCard(s: Session, patientId: string): Promise<ConfirmCardOutput> {
  assertCan(s, 'identity.verify');
  const sql = db();
  const v = await findActiveVerification(sql, s.userId, patientId);
  if (!v || v.result !== 'verified') throw new HttpError(428, 'identity_check_required', undefined, { patientId });
  const [p] = await sql<{ given_name: string; dob: string | null; dob_precision: 'day' | 'month' | 'year' | 'unknown'; has_photo: boolean }[]>`
    SELECT p.given_name, p.dob::text AS dob, p.dob_precision,
           EXISTS (SELECT 1 FROM patient_photos ph WHERE ph.patient_id = p.id AND ph.retired_at IS NULL) AS has_photo
    FROM patients p WHERE p.id = ${patientId}`;
  if (!p) throw new HttpError(404, 'not_found');
  await sql.begin((tx) =>
    writeAudit(tx, {
      actor: actorOf(s),
      action: 'identity.confirm_card_view',
      entityType: 'verification_event',
      entityId: v.id,
      patientId,
    }),
  );
  const age = ageOf(p.dob, p.dob_precision, new Date());
  return {
    firstName: p.given_name,
    birthYear: p.dob && p.dob_precision !== 'unknown' ? p.dob.slice(0, 4) : null,
    photoUrl: p.has_photo ? `/api/patients/${patientId}/photo` : null,
    isMinor: age.ageYears !== null && age.ageYears < MINOR_UNDER_YEARS,
  };
}

/**
 * Records the patient's own yes/no on the confirm card against the verification it follows.
 * "No" ends that verification at once and raises a high flag for the records office.
 */
export async function recordPatientConfirm(s: Session, patientId: string, verificationId: string, input: PatientConfirmInput): Promise<PatientConfirmOutput> {
  assertCan(s, 'identity.verify');
  return db().begin(async (tx) => {
    const [v] = await tx<{ id: string; context: string; result: string; valid_until: Date }[]>`
      SELECT id, context, result, valid_until FROM verification_events
      WHERE id = ${verificationId} AND patient_id = ${patientId} AND user_id = ${s.userId} FOR UPDATE`;
    if (!v || v.result !== 'verified' || v.valid_until.getTime() <= Date.now()) {
      throw new HttpError(428, 'identity_check_required', undefined, { patientId });
    }
    const step = { method: 'patient_confirms', outcome: input.answer === 'yes' ? 'pass' : 'fail', at: new Date().toISOString() };
    if (input.answer === 'yes') {
      await tx`UPDATE verification_events SET steps = steps || ${tx.json([step])}::jsonb WHERE id = ${v.id}`;
      await writeAudit(tx, { actor: actorOf(s), action: 'identity.patient_confirmed', entityType: 'verification_event', entityId: v.id, patientId });
      return { verificationId: v.id, answer: 'yes', verificationValid: true, flagId: null };
    }
    await tx`
      UPDATE verification_events SET steps = steps || ${tx.json([step])}::jsonb, result = 'failed', valid_until = now()
      WHERE id = ${v.id}`;
    const evidence = { sourceRecordIds: [] as string[], verificationId: v.id };
    const [f] = await tx<{ id: string }[]>`
      INSERT INTO consistency_flags (patient_id, code, severity, message, evidence, evidence_hash, engine_version, touchpoint, recommended_action, details)
      VALUES (${patientId}, 'PATIENT_DENIED', 'high',
              'The patient said the name and photo on the confirm card are not theirs, after a passed identity check. Check identity again before any care.',
              ${tx.json(evidence)}, ${sha256(`PATIENT_DENIED:${v.id}`)}, 'e1', 'ward', 'review', ${tx.json({ context: v.context })})
      ON CONFLICT (patient_id, code, evidence_hash) WHERE status IN ('open','acknowledged') DO NOTHING
      RETURNING id`;
    await writeAudit(tx, {
      actor: actorOf(s),
      action: 'identity.patient_denied',
      entityType: 'verification_event',
      entityId: v.id,
      patientId,
      details: { flagId: f?.id ?? null },
    });
    return { verificationId: v.id, answer: 'no', verificationValid: false, flagId: f?.id ?? null };
  });
}
