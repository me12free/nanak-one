import type { Session } from '@/lib/auth/types';
import { db } from '@/lib/db/client';
import { writeAudit } from '@/lib/audit';
import { assertCan } from '@/lib/rbac/guard';
import { HttpError } from '@/lib/http/errors';
import { aiConfig, reviewVerification, type VerificationFacts, type VerificationReview } from '@/lib/ai';
import type { IdMethod } from '@/lib/identity';
import { loadFlags } from './_shared';
import { loadPatientCore } from './patients';

const AGE: Record<string, VerificationFacts['ageBand']> = { neonate_lt_3m: 'newborn', child: 'child', adult: 'adult', elderly: 'elderly' };
const STEP: Record<string, VerificationFacts['steps'][number]['result']> = { pass: 'passed', fail: 'failed', skipped: 'skipped', unavailable: 'not_available' };
const PER_USER_PER_HOUR = 30;

export type VerificationReviewOutput = { available: false; reason: string } | ({ available: true } & VerificationReview);

/** Builds the facts of one verification event (no names, numbers, images or templates) and asks for an advisory second opinion. */
export async function reviewVerificationEvent(s: Session, patientId: string, verificationId: string): Promise<VerificationReviewOutput> {
  assertCan(s, 'identity.verify');
  if (!aiConfig().enabled) return { available: false, reason: 'disabled' };
  const sql = db();
  const [v] = await sql<{ id: string; user_id: string; context: string; plan: { ageBand?: string }; steps: { method: IdMethod; outcome: string }[]; required_passes: number; result: 'verified' | 'failed' | 'overridden'; created_at: Date }[]>`
    SELECT id, user_id, context, plan, steps, required_passes, result, created_at FROM verification_events
    WHERE id = ${verificationId} AND patient_id = ${patientId} AND user_id = ${s.userId}`;
  if (!v) throw new HttpError(404, 'not_found', 'Check not found.');
  const [n] = await sql<{ n: number }[]>`
    SELECT count(*)::int AS n FROM audit_log WHERE action = 'ai.verification_review' AND actor_user_id = ${s.userId} AND at > now() - interval '1 hour'`;
  if (n.n >= PER_USER_PER_HOUR) return { available: false, reason: 'rate_limited' };

  const core = await loadPatientCore(sql, patientId);
  const flags = await loadFlags(sql, patientId);
  const [face] = await sql<{ outcome: 'match' | 'no_match' | 'inconclusive' | 'unavailable'; score_bucket: string; advisory: boolean }[]>`
    SELECT outcome, score_bucket, advisory FROM face_checks
    WHERE patient_id = ${patientId} AND user_id = ${v.user_id} AND kind = 'live'
      AND created_at BETWEEN ${v.created_at}::timestamptz - interval '10 minutes' AND ${v.created_at}
    ORDER BY created_at DESC LIMIT 1`;
  const [confirm] = await sql<{ action: string }[]>`
    SELECT action FROM audit_log WHERE entity_type = 'verification_event' AND entity_id = ${v.id}
      AND action IN ('identity.patient_confirmed', 'identity.patient_denied') ORDER BY id DESC LIMIT 1`;
  const [moved] = await sql<{ n: number }[]>`
    SELECT count(*)::int AS n FROM audit_log WHERE patient_id = ${patientId} AND action = 'admission.transfer' AND at > now() - interval '24 hours'`;

  const facts: VerificationFacts = {
    ageBand: AGE[v.plan.ageBand ?? 'adult'] ?? 'adult',
    flags,
    context: v.context as VerificationFacts['context'],
    requiredPasses: v.required_passes,
    steps: v.steps.map((st) => ({ method: st.method, result: v.result === 'overridden' && st.outcome !== 'pass' ? 'overridden' : STEP[st.outcome] ?? 'skipped' })),
    result: v.result,
    face: face && face.outcome !== 'unavailable' ? { band: face.outcome, scoreBucket: face.score_bucket, advisory: face.advisory } : null,
    nameAlertGroup: core.nameAlert !== null,
    recentBedMove: moved.n > 0,
    patientConfirmed: confirm ? (confirm.action === 'identity.patient_confirmed' ? 'yes' : 'no') : 'not_asked',
  };
  const r = await reviewVerification(facts);
  await sql.begin((tx) =>
    writeAudit(tx, {
      actor: { userId: s.userId, role: s.role, requestId: s.requestId },
      action: 'ai.verification_review',
      entityType: 'verification_event',
      entityId: v.id,
      patientId,
      details: r.ok ? { outcome: 'ok', advice: r.value.advice, nextCheck: r.value.nextCheck, model: r.value.model, promptVersion: r.value.promptVersion } : { outcome: r.reason },
    }),
  );
  return r.ok ? { available: true, ...r.value } : { available: false, reason: r.reason };
}
