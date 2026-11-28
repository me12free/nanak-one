import type postgres from 'postgres';
import { createHash } from 'node:crypto';
import type { AuditAction, AuditDetails, Role } from '@/lib/contracts';
import type { Db, Tx } from '@/lib/db/client';

export interface AuditActor {
  userId: string;
  role: Role;
  requestId?: string | null;
}

export interface AuditInput {
  actor: AuditActor | null;
  action: AuditAction;
  entityType: string;
  entityId?: string | null;
  patientId?: string | null;
  details?: AuditDetails;
  requestId?: string | null;
}

export interface AuditRowForHash {
  at: Date;
  actorUserId: string | null;
  actorRole: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  patientId: string | null;
  details: unknown;
  requestId: string | null;
}

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const obj = value as Record<string, unknown>;
  return `{${Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`)
    .join(',')}}`;
}

export function auditHash(prev: Buffer | null, row: AuditRowForHash): Buffer {
  const payload = canonicalJson([
    prev ? prev.toString('hex') : null,
    row.at.toISOString(),
    row.actorUserId,
    row.actorRole,
    row.action,
    row.entityType,
    row.entityId,
    row.patientId,
    row.details ?? {},
    row.requestId,
  ]);
  return createHash('sha256').update(payload).digest();
}

/** Must run inside the transaction that makes the audited change. Chained under one advisory lock. */
export async function writeAudit(tx: Tx, input: AuditInput): Promise<string> {
  await tx`SELECT pg_advisory_xact_lock(42)`;
  const [last] = await tx<{ hash: Buffer }[]>`SELECT hash FROM audit_log ORDER BY id DESC LIMIT 1`;
  const prev = last ? Buffer.from(last.hash) : null;
  const at = new Date();
  const row: AuditRowForHash = {
    at,
    actorUserId: input.actor?.userId ?? null,
    actorRole: input.actor?.role ?? null,
    action: input.action,
    entityType: input.entityType,
    entityId: input.entityId ?? null,
    patientId: input.patientId ?? null,
    details: input.details ?? {},
    requestId: input.requestId ?? input.actor?.requestId ?? null,
  };
  const hash = auditHash(prev, row);
  const [ins] = await tx<{ id: bigint }[]>`
    INSERT INTO audit_log (at, actor_user_id, actor_role, action, entity_type, entity_id, patient_id, details, request_id, prev_hash, hash)
    VALUES (${at}, ${row.actorUserId}, ${row.actorRole}, ${row.action}, ${row.entityType}, ${row.entityId}, ${row.patientId},
            ${tx.json(row.details as postgres.JSONValue)}, ${row.requestId}, ${prev}, ${hash})
    RETURNING id`;
  return String(ins.id);
}

/** For audit rows that have no other change to ride with (views, denials). */
export async function writeAuditStandalone(sql: Db, input: AuditInput): Promise<void> {
  if ('begin' in sql) await sql.begin((tx) => writeAudit(tx, input));
  else await writeAudit(sql as Tx, input);
}

export interface VerifyResult {
  ok: boolean;
  checked: number;
  firstBrokenId: string | null;
}

export async function verifyChain(sql: Db, batch = 2000): Promise<VerifyResult> {
  let prev: Buffer | null = null;
  let checked = 0;
  let cursor = BigInt(0);
  for (;;) {
    const rows = await sql<
      {
        id: bigint;
        at: Date;
        actor_user_id: string | null;
        actor_role: string | null;
        action: string;
        entity_type: string;
        entity_id: string | null;
        patient_id: string | null;
        details: unknown;
        request_id: string | null;
        prev_hash: Buffer | null;
        hash: Buffer;
      }[]
    >`SELECT id, at, actor_user_id, actor_role, action, entity_type, entity_id, patient_id, details, request_id, prev_hash, hash
      FROM audit_log WHERE id > ${cursor.toString()} ORDER BY id LIMIT ${batch}`;
    if (rows.length === 0) return { ok: true, checked, firstBrokenId: null };
    for (const r of rows) {
      const expectedPrev = prev;
      const storedPrev = r.prev_hash ? Buffer.from(r.prev_hash) : null;
      const recomputed = auditHash(expectedPrev, {
        at: r.at,
        actorUserId: r.actor_user_id,
        actorRole: r.actor_role,
        action: r.action,
        entityType: r.entity_type,
        entityId: r.entity_id,
        patientId: r.patient_id,
        details: r.details,
        requestId: r.request_id,
      });
      const prevOk = expectedPrev === null ? storedPrev === null : storedPrev !== null && storedPrev.equals(expectedPrev);
      if (!prevOk || !recomputed.equals(Buffer.from(r.hash))) return { ok: false, checked, firstBrokenId: String(r.id) };
      prev = Buffer.from(r.hash);
      checked += 1;
      cursor = r.id;
    }
  }
}

