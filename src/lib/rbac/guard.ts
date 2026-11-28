import type { Action, VerifContext } from '@/lib/contracts';
import { can } from '@/lib/contracts';
import { db } from '@/lib/db/client';
import type { Db } from '@/lib/db/client';
import { writeAuditStandalone } from '@/lib/audit';
import { HttpError } from '@/lib/http/errors';
import { getSession, requestMeta } from '@/lib/auth/session';
import type { Session } from '@/lib/auth/types';

export { MATRIX, can } from '@/lib/contracts';

/** The only authorization entry point for routes. Fails closed. */
export async function guard(action: Action | readonly Action[] | 'session'): Promise<Session> {
  const s = await getSession();
  if (!s) throw new HttpError(401, 'unauthenticated');
  const anyOf: readonly Action[] = action === 'session' ? [] : typeof action === 'string' ? [action] : action;
  if (action !== 'session' && !anyOf.some((a) => can(s.role, a))) {
    const meta = await requestMeta();
    await writeAuditStandalone(db(), {
      actor: { userId: s.userId, role: s.role, requestId: meta.requestId },
      action: 'access.denied',
      entityType: 'action',
      entityId: anyOf.join('|'),
      details: { attempted: [...anyOf] },
    });
    throw new HttpError(403, 'forbidden');
  }
  return s;
}

/** Service-level re-check (defense in depth), no DB access. */
export function assertCan(s: Session, ...anyOf: Action[]): void {
  if (!anyOf.some((a) => can(s.role, a))) throw new HttpError(403, 'forbidden');
}

export const ORDER_CONTEXTS: VerifContext[] = ['med_admin', 'lab_sample', 'imaging'];
export const ANY_CONTEXT: VerifContext[] = ['chart_open', 'med_admin', 'lab_sample', 'imaging', 'registration'];

export interface ActiveVerificationRow {
  id: string;
  context: VerifContext;
  result: 'verified' | 'overridden';
  validUntil: Date;
  orderId: string | null;
}

export async function findActiveVerification(
  sql: Db,
  userId: string,
  patientId: string,
  contexts: VerifContext[] = ANY_CONTEXT,
): Promise<ActiveVerificationRow | null> {
  const rows = await sql<{ id: string; context: VerifContext; result: 'verified' | 'overridden'; valid_until: Date; order_id: string | null }[]>`
    SELECT id, context, result, valid_until, order_id FROM verification_events
    WHERE patient_id = ${patientId} AND user_id = ${userId} AND result IN ('verified','overridden')
      AND valid_until > now() AND context = ANY(${contexts}::verif_context_t[])
    ORDER BY created_at DESC LIMIT 1`;
  const r = rows[0];
  return r ? { id: r.id, context: r.context, result: r.result, validUntil: r.valid_until, orderId: r.order_id } : null;
}

/** Throws 428 identity_check_required unless this user has an unexpired verification of this patient. */
export async function requireVerified(
  s: Session,
  patientId: string,
  contexts: VerifContext[] = ANY_CONTEXT,
  sql: Db = db(),
): Promise<ActiveVerificationRow> {
  const v = await findActiveVerification(sql, s.userId, patientId, contexts);
  if (!v) throw new HttpError(428, 'identity_check_required', undefined, { patientId, contexts });
  return v;
}
