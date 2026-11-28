import type { AuditDetails, AuditEntry, AuditListOutput, AuditQuery, AuditVerifyOutput, Role } from '@/lib/contracts';
import type { Session } from '@/lib/auth/types';
import { db } from '@/lib/db/client';
import { verifyChain } from '@/lib/audit';
import { assertCan } from '@/lib/rbac';
import { isoReq } from './_shared';

const PAGE = 50;

export async function listAudit(s: Session, q: AuditQuery): Promise<AuditListOutput> {
  assertCan(s, 'audit.view');
  const sql = db();
  const rows = await sql<
    {
      id: bigint;
      at: Date;
      actor_user_id: string | null;
      actor_name: string | null;
      actor_role: Role | null;
      action: string;
      entity_type: string;
      entity_id: string | null;
      patient_id: string | null;
      details: AuditDetails | null;
      request_id: string | null;
    }[]
  >`
    SELECT a.id, a.at, a.actor_user_id, u.display_name AS actor_name, a.actor_role, a.action, a.entity_type,
           a.entity_id, a.patient_id, a.details, a.request_id
    FROM audit_log a LEFT JOIN users u ON u.id = a.actor_user_id
    WHERE true
      ${q.patientId ? sql`AND a.patient_id = ${q.patientId}` : sql``}
      ${q.actorId ? sql`AND a.actor_user_id = ${q.actorId}` : sql``}
      ${q.action ? sql`AND a.action = ${q.action}` : sql``}
      ${q.from ? sql`AND a.at >= ${new Date(q.from)}` : sql``}
      ${q.to ? sql`AND a.at <= ${new Date(q.to)}` : sql``}
      ${q.cursor ? sql`AND a.id < ${q.cursor}` : sql``}
    ORDER BY a.id DESC
    LIMIT ${PAGE + 1}`;
  const page = rows.slice(0, PAGE);
  const items: AuditEntry[] = page.map((r) => ({
    id: String(r.id),
    at: isoReq(r.at),
    actor:
      r.actor_user_id && r.actor_role
        ? { id: r.actor_user_id, displayName: r.actor_name ?? '', role: r.actor_role }
        : null,
    action: r.action,
    entityType: r.entity_type,
    entityId: r.entity_id,
    patientId: r.patient_id,
    details: r.details ?? {},
    requestId: r.request_id,
  }));
  return { items, nextCursor: rows.length > PAGE ? String(page[page.length - 1].id) : null };
}

export async function verifyAuditChain(s: Session): Promise<AuditVerifyOutput> {
  assertCan(s, 'audit.view');
  return verifyChain(db());
}
