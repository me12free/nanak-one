import type { BreakGlassInput, BreakGlassOutput } from '@/lib/contracts';
import type { Session } from '@/lib/auth/types';
import { db, type Db } from '@/lib/db/client';
import { writeAudit } from '@/lib/audit';
import { assertCan } from '@/lib/rbac/guard';
import { HttpError } from '@/lib/http/errors';
import { notFound } from './_shared';

export const BREAK_GLASS_MINUTES = 30;

/**
 * Nurses with ward assignments open charts on their own wards only. Anyone else's chart needs a live break-the-glass
 * grant. Nurses without assignments (float staff) and other roles are not ward scoped.
 */
export async function assertWardScope(sql: Db, s: Session, patientId: string, wardId: string | null): Promise<void> {
  if (s.role !== 'nurse') return;
  const wards = await sql<{ ward_id: string }[]>`SELECT ward_id FROM user_wards WHERE user_id = ${s.userId}`;
  if (wards.length === 0) return;
  if (wardId && wards.some((w) => w.ward_id === wardId)) return;
  const [g] = await sql<{ id: string }[]>`
    SELECT id FROM break_glass_grants WHERE user_id = ${s.userId} AND patient_id = ${patientId} AND expires_at > now() LIMIT 1`;
  if (g) return;
  throw new HttpError(403, 'forbidden', 'This patient is not on your ward. Give a reason to open the chart.', { reason: 'ward_scope', patientId });
}

export async function breakGlass(s: Session, patientId: string, input: BreakGlassInput): Promise<BreakGlassOutput> {
  assertCan(s, 'summary.view');
  return db().begin(async (tx) => {
    const [p] = await tx<{ id: string }[]>`SELECT id FROM patients WHERE id = ${patientId}`;
    if (!p) notFound('Patient not found.');
    const [g] = await tx<{ id: string; expires_at: Date }[]>`
      INSERT INTO break_glass_grants (user_id, patient_id, reason, expires_at)
      VALUES (${s.userId}, ${patientId}, ${input.reason}, now() + ${`${BREAK_GLASS_MINUTES} minutes`}::interval)
      RETURNING id, expires_at`;
    await writeAudit(tx, {
      actor: { userId: s.userId, role: s.role, requestId: s.requestId },
      action: 'access.break_glass',
      entityType: 'patient',
      entityId: patientId,
      patientId,
      details: { grantId: g.id, reason: input.reason, minutes: BREAK_GLASS_MINUTES },
    });
    return { grantId: g.id, expiresAt: g.expires_at.toISOString() };
  });
}
