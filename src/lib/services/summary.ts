import type { AiSummary, AiSummaryOutput, OrderKind, OrderStatus, SummaryOutput, VerifEntry } from '@/lib/contracts';
import type { Session } from '@/lib/auth/types';
import { db, type Db } from '@/lib/db/client';
import { env } from '@/lib/env';
import { writeAudit } from '@/lib/audit';
import { assertCan } from '@/lib/rbac/guard';
import { buildStructuredSummary } from '@/lib/summary';
import { generateAiSummary as aiGenerate, summaryInputHash } from '@/lib/ai';
import { ageOf } from './_shared';
import { ensureChartAccess, pendingReview } from './records';
import { loadConfirmedRecords } from './clinical';

const AI_PER_USER_PER_HOUR = 10;

async function patientOrders(sql: Db, patientId: string) {
  const rows = await sql<{ id: string; kind: OrderKind; display: string; status: OrderStatus; due_at: Date | null; source_record_id: string }[]>`
    SELECT id, kind, display, status, due_at, source_record_id FROM orders WHERE patient_id = ${patientId} ORDER BY due_at NULLS LAST`;
  return rows.map((o) => ({ id: o.id, kind: o.kind, display: o.display, status: o.status, dueAt: o.due_at?.toISOString() ?? null, sourceRecordId: o.source_record_id }));
}

async function hasPhoto(sql: Db, patientId: string): Promise<boolean> {
  const [r] = await sql<{ x: boolean }[]>`SELECT EXISTS (SELECT 1 FROM patient_photos WHERE patient_id = ${patientId} AND retired_at IS NULL) AS x`;
  return r.x;
}

export async function getSummary(s: Session, patientId: string, opts?: { entry?: VerifEntry }): Promise<SummaryOutput> {
  const sql = db();
  const core = await ensureChartAccess(sql, s, patientId, opts?.entry);
  const p = core.patient;
  const now = new Date();
  const { records } = await loadConfirmedRecords(sql, patientId);
  const orders = await patientOrders(sql, patientId);
  const pend = await pendingReview(sql, patientId);
  const age = ageOf(p.dob, p.dob_precision, now);
  const structured = buildStructuredSummary({ id: p.id, ageYears: age.ageYears, sex: p.sex, hasPhoto: await hasPhoto(sql, patientId) }, records, orders, now);

  const e = env();
  const hash = summaryInputHash(e.claudeModel, records.map((r) => r.id));
  const cached = await sql<{ content: AiSummary; input_hash: Buffer }[]>`
    SELECT content, input_hash FROM summaries WHERE patient_id = ${patientId} ORDER BY created_at DESC LIMIT 1`;
  const latest = cached[0];
  const fresh = latest && Buffer.from(latest.input_hash).equals(hash);

  await sql.begin((tx) =>
    writeAudit(tx, {
      actor: { userId: s.userId, role: s.role, requestId: s.requestId },
      action: 'summary.view',
      entityType: 'patient',
      entityId: patientId,
      patientId,
      details: { records: records.length, entry: opts?.entry ?? null },
    }),
  );

  return {
    structured,
    ai: fresh ? latest.content : null,
    aiStale: !!latest && !fresh,
    aiAvailable: e.aiEnabled,
    pendingReviewCount: pend.length,
  };
}

export async function generateAiSummary(s: Session, patientId: string): Promise<AiSummaryOutput> {
  assertCan(s, 'summary.generate_ai');
  const sql = db();
  const core = await ensureChartAccess(sql, s, patientId, undefined);
  const e = env();
  if (!e.aiEnabled) return { fallback: true, reason: 'disabled' };
  const { records } = await loadConfirmedRecords(sql, patientId);
  const hash = summaryInputHash(e.claudeModel, records.map((r) => r.id));
  const [hit] = await sql<{ content: AiSummary }[]>`SELECT content FROM summaries WHERE patient_id = ${patientId} AND input_hash = ${hash}`;
  if (hit) return { ai: hit.content };
  const [{ n }] = await sql<{ n: number }[]>`
    SELECT count(*)::int AS n FROM audit_log WHERE actor_user_id = ${s.userId} AND action = 'summary.ai_generate' AND at > now() - interval '1 hour'`;
  if (n >= AI_PER_USER_PER_HOUR) return { fallback: true, reason: 'rate_limited' };

  const age = ageOf(core.patient.dob, core.patient.dob_precision);
  const res = await aiGenerate({ ageYears: age.ageYears, sex: core.patient.sex }, records, new Date());
  await sql.begin(async (tx) => {
    if (res.ok) {
      await tx`
        INSERT INTO summaries (patient_id, input_hash, model, content, created_by)
        VALUES (${patientId}, ${hash}, ${res.value.model}, ${tx.json(res.value as never)}, ${s.userId})
        ON CONFLICT (patient_id, input_hash) DO NOTHING`;
    }
    await writeAudit(tx, {
      actor: { userId: s.userId, role: s.role, requestId: s.requestId },
      action: 'summary.ai_generate',
      entityType: 'patient',
      entityId: patientId,
      patientId,
      details: { outcome: res.ok ? 'ok' : res.reason, records: records.length },
    });
  });
  return res.ok ? { ai: res.value } : { fallback: true, reason: res.reason };
}
