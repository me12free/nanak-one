import type { AiExplanation, ExplainOutput, FlagEvidence, FlagSeverity, OrderKind, OverrideItem, OverridesOutput, OverridesQuery, RuleCode, VerifContext, WatchdogVerdict } from '@/lib/contracts';
import type { Session } from '@/lib/auth/types';
import { db } from '@/lib/db/client';
import { env } from '@/lib/env';
import { writeAudit } from '@/lib/audit';
import { assertCan } from '@/lib/rbac/guard';
import { HttpError } from '@/lib/http/errors';
import { explainFlag as aiExplain } from '@/lib/ai';
import { ageOf, isoReq, mrnTail, notFound } from './_shared';
import { loadConfirmedRecords } from './clinical';
import { loadPatient } from './patients';

const AI_PER_USER_PER_HOUR = 30;

export async function explainFlag(s: Session, flagId: string): Promise<ExplainOutput> {
  assertCan(s, 'ai.explain');
  const sql = db();
  const [f] = await sql<{
    id: string;
    rule_code: RuleCode;
    severity: FlagSeverity;
    evidence: FlagEvidence;
    ai_explanation: AiExplanation | null;
    present_patient_id: string;
    created_by: string;
    display: string;
  }[]>`
    SELECT f.id, f.rule_code, f.severity, f.evidence, f.ai_explanation, r.present_patient_id, r.created_by, o.display
    FROM watchdog_flags f JOIN watchdog_runs r ON r.id = f.run_id JOIN orders o ON o.id = r.order_id
    WHERE f.id = ${flagId}`;
  if (!f) notFound('Flag not found.');
  if (f.created_by !== s.userId) throw new HttpError(403, 'forbidden', 'Only the person who ran this check can ask for an explanation.');
  if (f.ai_explanation) return { explanation: f.ai_explanation };
  if (!env().aiEnabled) return { fallback: true, reason: 'disabled' };
  const [{ n }] = await sql<{ n: number }[]>`
    SELECT count(*)::int AS n FROM audit_log WHERE actor_user_id = ${s.userId} AND action = 'watchdog.ai_explain' AND at > now() - interval '1 hour'`;
  if (n >= AI_PER_USER_PER_HOUR) return { fallback: true, reason: 'rate_limited' };

  const evidenceIds = new Set(f.evidence.sourceRecordIds);
  const side = async (patientId: string) => {
    const p = await loadPatient(sql, patientId);
    const { records } = await loadConfirmedRecords(sql, patientId);
    return { ageYears: ageOf(p.dob, p.dob_precision).ageYears, sex: p.sex, records: records.filter((r) => evidenceIds.has(r.id)) };
  };
  const present = await side(f.present_patient_id);
  const other = f.evidence.otherPatientId ? await side(f.evidence.otherPatientId) : null;
  const res = await aiExplain(
    f.id,
    {
      flag: { ruleCode: f.rule_code, severity: f.severity, orderDisplay: f.display, fitSelf: f.evidence.fitSelf, fitOther: f.evidence.fitOther, matchedFacts: f.evidence.matchedFacts },
      present,
      other,
    },
    new Date(),
  );
  await sql.begin(async (tx) => {
    if (res.ok) await tx`UPDATE watchdog_flags SET ai_explanation = ${tx.json(res.value as never)} WHERE id = ${f.id} AND ai_explanation IS NULL`;
    await writeAudit(tx, {
      actor: { userId: s.userId, role: s.role, requestId: s.requestId },
      action: 'watchdog.ai_explain',
      entityType: 'watchdog_flag',
      entityId: f.id,
      patientId: f.present_patient_id,
      details: { ruleCode: f.rule_code, outcome: res.ok ? 'ok' : res.reason },
    });
  });
  return res.ok ? { explanation: res.value } : { fallback: true, reason: res.reason };
}

const PAGE = 50;

export async function listOverrides(s: Session, q: OverridesQuery): Promise<OverridesOutput> {
  assertCan(s, 'watchdog.review');
  const sql = db();
  const before = q.cursor && !Number.isNaN(Date.parse(q.cursor)) ? new Date(q.cursor) : null;
  const from = q.from ? new Date(q.from) : null;
  const to = q.to ? new Date(q.to) : null;
  const runs = await sql<{
    id: string;
    order_id: string;
    kind: OrderKind;
    display: string;
    patient_id: string;
    mrn: string;
    verdict: WatchdogVerdict;
    by_id: string;
    by_name: string;
    reason: string;
    at: Date;
  }[]>`
    SELECT r.id, o.id AS order_id, o.kind, o.display, r.present_patient_id AS patient_id, p.mrn, r.verdict,
           r.overridden_by AS by_id, u.display_name AS by_name, r.override_reason AS reason, r.overridden_at AS at
    FROM watchdog_runs r JOIN orders o ON o.id = r.order_id JOIN patients p ON p.id = r.present_patient_id JOIN users u ON u.id = r.overridden_by
    WHERE r.overridden_at IS NOT NULL
      AND (${before}::timestamptz IS NULL OR r.overridden_at < ${before})
      AND (${from}::timestamptz IS NULL OR r.overridden_at >= ${from})
      AND (${to}::timestamptz IS NULL OR r.overridden_at <= ${to})
    ORDER BY r.overridden_at DESC LIMIT ${PAGE + 1}`;
  const ids = (await sql<{
    id: string;
    patient_id: string;
    mrn: string;
    context: VerifContext;
    passes: number;
    required_passes: number;
    by_id: string;
    by_name: string;
    reason: string;
    at: Date;
  }[]>`
    SELECT v.id, v.patient_id, p.mrn, v.context, v.passes, v.required_passes, v.user_id AS by_id, u.display_name AS by_name,
           v.override_reason AS reason, v.created_at AS at
    FROM verification_events v JOIN patients p ON p.id = v.patient_id JOIN users u ON u.id = v.user_id
    WHERE v.result = 'overridden'
      AND (${before}::timestamptz IS NULL OR v.created_at < ${before})
      AND (${from}::timestamptz IS NULL OR v.created_at >= ${from})
      AND (${to}::timestamptz IS NULL OR v.created_at <= ${to})
    ORDER BY v.created_at DESC LIMIT ${PAGE + 1}`);
  const flags = runs.length
    ? await sql<{ run_id: string; rule_code: RuleCode; severity: FlagSeverity; message: string }[]>`
        SELECT run_id, rule_code, severity, message FROM watchdog_flags WHERE run_id = ANY(${runs.map((r) => r.id)}::uuid[])`
    : [];

  const items: (OverrideItem & { _at: Date })[] = [
    ...runs.map((r) => ({
      _at: r.at,
      type: 'watchdog' as const,
      runId: r.id,
      order: { id: r.order_id, kind: r.kind, display: r.display },
      patientId: r.patient_id,
      patientMrnTail: mrnTail(r.mrn),
      verdict: r.verdict,
      flags: flags.filter((f) => f.run_id === r.id).map((f) => ({ ruleCode: f.rule_code, severity: f.severity, message: f.message })),
      overriddenBy: { id: r.by_id, displayName: r.by_name },
      reason: r.reason,
      at: isoReq(r.at),
    })),
    ...ids.map((v) => ({
      _at: v.at,
      type: 'identity' as const,
      verificationEventId: v.id,
      patientId: v.patient_id,
      patientMrnTail: mrnTail(v.mrn),
      context: v.context,
      passes: v.passes,
      requiredPasses: v.required_passes,
      overriddenBy: { id: v.by_id, displayName: v.by_name },
      reason: v.reason,
      at: isoReq(v.at),
    })),
  ].sort((a, b) => b._at.getTime() - a._at.getTime());
  const page = items.slice(0, PAGE);
  const more = items.length > PAGE;
  return {
    items: page.map(({ _at, ...rest }) => (void _at, rest as OverrideItem)),
    nextCursor: more && page.length ? page[page.length - 1].at : null,
  };
}
