import type {
  FlagEvidence,
  FlagSeverity,
  OrderActionInput,
  OrderActionKind,
  OrderActionOutput,
  OrderCheckInput,
  OrderCheckOutput,
  OrderDetail,
  OrderKind,
  OrderListItem,
  OrderStatus,
  OrdersQuery,
  RuleCode,
  Sex,
  DobPrecision,
  VerifContext,
  WatchdogFlag,
  WatchdogRun,
  WatchdogVerdict,
  AiExplanation,
} from '@/lib/contracts';
import { can, orderActPermission } from '@/lib/contracts';
import type { PatientContext } from '@/lib/watchdog';
import { evaluateOrder } from '@/lib/watchdog';
import { nameSimilarity } from '@/lib/matching';
import type { Session } from '@/lib/auth/types';
import { db, type Db, type Tx } from '@/lib/db/client';
import { writeAudit } from '@/lib/audit';
import { assertCan } from '@/lib/rbac/guard';
import { HttpError } from '@/lib/http/errors';
import { sha256 } from '@/lib/crypto';
import { ageOf, displayName, fullName, getMatchContext, iso, isoReq, mrnTail, notFound, wardAlerts } from './_shared';
import { loadClinical, loadConfirmedHeaders } from './clinical';

export const RUN_TTL_MS = 10 * 60_000;
const MAX_NEIGHBOURS = 20;
const NEIGHBOUR_MIN_SIM = 0.8;

const CONTEXT_FOR_KIND: Record<OrderKind, VerifContext> = { medication: 'med_admin', lab: 'lab_sample', imaging: 'imaging' };
const ACTIONS_FOR_KIND: Record<OrderKind, OrderActionKind[]> = {
  medication: ['med_given', 'med_withheld', 'not_done'],
  lab: ['sample_collected', 'not_done'],
  imaging: ['imaging_done', 'not_done'],
};
const PERFORMING: OrderActionKind[] = ['med_given', 'sample_collected', 'imaging_done'];

interface OrderRow {
  id: string;
  source_record_id: string;
  patient_id: string | null;
  kind: OrderKind;
  code: string;
  display: string;
  dose: string | null;
  route: string | null;
  frequency: string | null;
  indication_text: string | null;
  ordered_by_name: string | null;
  ordered_at: Date;
  due_at: Date | null;
  status: OrderStatus;
  raw_name: string;
  p_given: string | null;
  p_middle: string | null;
  p_family: string | null;
  p_mrn: string | null;
  bed_label: string | null;
}

const ORDER_SELECT = `
  SELECT o.id, o.source_record_id, o.patient_id, o.kind, o.code, o.display, o.dose, o.route, o.frequency, o.indication_text,
         o.ordered_by_name, o.ordered_at, o.due_at, o.status, sr.raw_name,
         p.given_name AS p_given, p.middle_names AS p_middle, p.family_name AS p_family, p.mrn AS p_mrn, a.bed_label
  FROM orders o
  JOIN source_records sr ON sr.id = o.source_record_id
  LEFT JOIN patients p ON p.id = o.patient_id
  LEFT JOIN admissions a ON a.patient_id = o.patient_id AND a.discharged_at IS NULL`;

function toListItem(o: OrderRow): OrderListItem {
  return {
    id: o.id,
    kind: o.kind,
    code: o.code,
    display: o.display,
    dose: o.dose,
    route: o.route,
    frequency: o.frequency,
    orderedAt: isoReq(o.ordered_at),
    dueAt: iso(o.due_at),
    status: o.status,
    patient:
      o.patient_id && o.p_given && o.p_family && o.p_mrn
        ? { id: o.patient_id, displayName: displayName(o.p_given, o.p_middle, o.p_family), bedLabel: o.bed_label, mrnTail: mrnTail(o.p_mrn) }
        : null,
    identityUnresolved: o.patient_id === null,
  };
}

async function loadOrder(sql: Db, orderId: string): Promise<OrderRow> {
  const rows = await sql.unsafe<OrderRow[]>(`${ORDER_SELECT} WHERE o.id = $1`, [orderId]);
  if (!rows[0]) notFound('Order not found.');
  return rows[0];
}

export async function listOrders(s: Session, q: OrdersQuery): Promise<OrderListItem[]> {
  assertCan(s, 'order.view');
  const where: string[] = [];
  const params: string[] = [];
  if (q.patientId) {
    params.push(q.patientId);
    where.push(`o.patient_id = $${params.length}`);
  }
  if (q.wardId) {
    params.push(q.wardId);
    where.push(`a.ward_id = $${params.length}`);
  }
  if (q.status === 'due') where.push(`o.status = 'active' AND (o.due_at IS NULL OR o.due_at <= now() + interval '4 hours')`);
  else if (q.status === 'active') where.push(`o.status = 'active'`);
  const rows = await db().unsafe<OrderRow[]>(
    `${ORDER_SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY o.due_at NULLS LAST, o.ordered_at LIMIT 200`,
    params,
  );
  return rows.map(toListItem);
}

interface RunRow {
  id: string;
  order_id: string;
  present_patient_id: string;
  verification_event_id: string;
  verdict: WatchdogVerdict;
  context_hash: Buffer;
  created_by: string;
  created_at: Date;
  acknowledged_by: string | null;
  overridden_by: string | null;
  overridden_by_name: string | null;
  override_reason: string | null;
  overridden_at: Date | null;
}

async function loadFlags(sql: Db, runIds: string[]): Promise<Map<string, WatchdogFlag[]>> {
  const m = new Map<string, WatchdogFlag[]>();
  if (runIds.length === 0) return m;
  const rows = await sql<{ id: string; run_id: string; rule_code: RuleCode; severity: FlagSeverity; message: string; evidence: FlagEvidence; ai_explanation: AiExplanation | null }[]>`
    SELECT id, run_id, rule_code, severity, message, evidence, ai_explanation FROM watchdog_flags
    WHERE run_id = ANY(${runIds}::uuid[]) ORDER BY created_at, id`;
  for (const r of rows) {
    const list = m.get(r.run_id) ?? [];
    list.push({ id: r.id, ruleCode: r.rule_code, severity: r.severity, message: r.message, evidence: r.evidence, aiExplanation: r.ai_explanation });
    m.set(r.run_id, list);
  }
  return m;
}

function toRun(r: RunRow, flags: WatchdogFlag[]): WatchdogRun {
  return {
    runId: r.id,
    verdict: r.verdict,
    flags,
    presentPatientId: r.present_patient_id,
    verificationEventId: r.verification_event_id,
    createdAt: isoReq(r.created_at),
    expiresAt: new Date(r.created_at.getTime() + RUN_TTL_MS).toISOString(),
    acknowledged: r.acknowledged_by !== null,
    overridden: r.overridden_by ? { by: r.overridden_by_name ?? '', reason: r.override_reason ?? '', at: isoReq(r.overridden_at!) } : null,
  };
}

export async function getOrder(s: Session, orderId: string): Promise<OrderDetail> {
  assertCan(s, 'order.view');
  const sql = db();
  const o = await loadOrder(sql, orderId);
  const runs = await sql<RunRow[]>`
    SELECT r.*, u.display_name AS overridden_by_name FROM watchdog_runs r LEFT JOIN users u ON u.id = r.overridden_by
    WHERE r.order_id = ${orderId} ORDER BY r.created_at DESC LIMIT 1`;
  const flags = await loadFlags(sql, runs.map((r) => r.id));
  const actions = await sql<{ id: string; action: OrderActionKind; notes: string | null; performed_by: string; performed_at: Date; watchdog_run_id: string }[]>`
    SELECT oa.id, oa.action, oa.notes, u.display_name AS performed_by, oa.performed_at, oa.watchdog_run_id
    FROM order_actions oa JOIN users u ON u.id = oa.performed_by WHERE oa.order_id = ${orderId} ORDER BY oa.performed_at DESC`;
  return {
    ...toListItem(o),
    indicationText: o.indication_text,
    orderedByName: o.ordered_by_name,
    sourceRecordId: o.source_record_id,
    lastRun: runs[0] ? toRun(runs[0], flags.get(runs[0].id) ?? []) : null,
    actions: actions.map((a) => ({
      id: a.id,
      action: a.action,
      notes: a.notes,
      performedBy: a.performed_by,
      performedAt: isoReq(a.performed_at),
      watchdogRunId: a.watchdog_run_id,
    })),
  };
}

interface CtxPatient {
  id: string;
  mrn: string;
  given_name: string;
  middle_names: string | null;
  family_name: string;
  dob: string | null;
  dob_precision: DobPrecision;
  sex: Sex;
  bed_label: string | null;
}

/** Watchdog contexts from confirmed records only, built in batched queries. */
export async function buildContexts(sql: Db, patientIds: string[], now: Date): Promise<{ contexts: Map<string, PatientContext>; recordIds: string[] }> {
  const ids = [...new Set(patientIds)];
  const patients = await sql<CtxPatient[]>`
    SELECT p.id, p.mrn, p.given_name, p.middle_names, p.family_name, p.dob::text AS dob, p.dob_precision, p.sex, a.bed_label
    FROM patients p LEFT JOIN admissions a ON a.patient_id = p.id AND a.discharged_at IS NULL
    WHERE p.id = ANY(${ids}::uuid[])`;
  const headers = await loadConfirmedHeaders(sql, ids);
  const clinical = await loadClinical(sql, headers.map((h) => h.id));
  const actions = await sql<{ patient_id: string; code: string; at: Date }[]>`
    SELECT oa.patient_id, o.code, oa.performed_at AS at FROM order_actions oa JOIN orders o ON o.id = oa.order_id
    WHERE oa.patient_id = ANY(${ids}::uuid[]) AND oa.action IN ('med_given','sample_collected','imaging_done')
    ORDER BY oa.performed_at DESC`;

  const contexts = new Map<string, PatientContext>();
  for (const p of patients) {
    const mine = headers.filter((h) => h.patient_id === p.id);
    const ctx: PatientContext = {
      patientId: p.id,
      displayName: displayName(p.given_name, p.middle_names, p.family_name),
      bedLabel: p.bed_label,
      mrnTail: mrnTail(p.mrn),
      ageDays: ageOf(p.dob, p.dob_precision, now).ageDays,
      sex: p.sex,
      conditions: [],
      allergies: [],
      activeDrugs: [],
      recentLabs: [],
      lastActions: actions.filter((a) => a.patient_id === p.id).map((a) => ({ orderCode: a.code, at: isoReq(a.at) })),
    };
    for (const h of mine) {
      for (const c of clinical.conditions.get(h.id) ?? []) {
        if (['resolved', 'inactive', 'refuted', 'entered-in-error'].includes(c.clinicalStatus.toLowerCase())) continue;
        if (c.category === 'allergy') {
          if (c.code) ctx.allergies.push({ classCode: c.code.toUpperCase(), text: c.text, sourceRecordId: h.id });
        } else ctx.conditions.push({ code: c.code, text: c.text, sourceRecordId: h.id });
      }
      for (const m of clinical.medications.get(h.id) ?? []) {
        if (m.drugCode && m.status.toLowerCase() === 'active') ctx.activeDrugs.push({ drugCode: m.drugCode.toUpperCase(), sourceRecordId: h.id });
      }
      for (const o of clinical.observations.get(h.id) ?? []) ctx.recentLabs.push({ code: o.code, flag: o.flag, at: o.effectiveAt, sourceRecordId: h.id });
    }
    ctx.recentLabs.sort((a, b) => (a.at < b.at ? 1 : -1));
    contexts.set(p.id, ctx);
  }
  return { contexts, recordIds: headers.map((h) => `${h.patient_id}:${h.id}`).sort() };
}

async function neighbourIds(sql: Db, presentId: string, orderPatientId: string | null, rawOrderedName: string): Promise<string[]> {
  const ctx = await getMatchContext(sql);
  const admitted = await sql<{ id: string; ward_id: string; given_name: string; middle_names: string | null; family_name: string }[]>`
    SELECT p.id, a.ward_id, p.given_name, p.middle_names, p.family_name
    FROM admissions a JOIN patients p ON p.id = a.patient_id WHERE a.discharged_at IS NULL`;
  const present = admitted.find((a) => a.id === presentId);
  const [presentRow] = present
    ? [present]
    : await sql<{ id: string; ward_id: string; given_name: string; middle_names: string | null; family_name: string }[]>`
        SELECT id, NULL AS ward_id, given_name, middle_names, family_name FROM patients WHERE id = ${presentId}`;
  const presentName = presentRow ? fullName(presentRow.given_name, presentRow.middle_names, presentRow.family_name) : '';
  const scored = new Map<string, number>();
  if (present) {
    const { alerts } = await wardAlerts(sql, present.ward_id);
    for (const o of alerts.get(presentId)?.others ?? []) scored.set(o.patientId, 2);
  }
  for (const a of admitted) {
    if (a.id === presentId) continue;
    const name = fullName(a.given_name, a.middle_names, a.family_name);
    const sim = Math.max(nameSimilarity(presentName, name, ctx), nameSimilarity(rawOrderedName, name, ctx));
    if (sim >= NEIGHBOUR_MIN_SIM) scored.set(a.id, Math.max(scored.get(a.id) ?? 0, sim));
  }
  scored.delete(presentId);
  if (orderPatientId) scored.delete(orderPatientId);
  return [...scored.entries()].sort((x, y) => y[1] - x[1]).slice(0, MAX_NEIGHBOURS).map(([id]) => id);
}

function contextHash(orderId: string, presentId: string, recordKeys: string[]): Buffer {
  return sha256(['w1', orderId, presentId, ...recordKeys].join('|'));
}

async function computeContextHash(sql: Db, o: OrderRow, presentId: string, neighbours: string[], now: Date): Promise<Buffer> {
  const ids = [presentId, ...(o.patient_id ? [o.patient_id] : []), ...neighbours];
  const { recordIds } = await buildContexts(sql, ids, now);
  return contextHash(o.id, presentId, recordIds);
}

async function requireOrderVerification(sql: Db, s: Session, verificationEventId: string, presentPatientId: string, kind: OrderKind): Promise<void> {
  const [v] = await sql<{ id: string }[]>`
    SELECT id FROM verification_events
    WHERE id = ${verificationEventId} AND patient_id = ${presentPatientId} AND user_id = ${s.userId}
      AND result IN ('verified','overridden') AND valid_until > now() AND context = ${CONTEXT_FOR_KIND[kind]}`;
  if (!v) throw new HttpError(428, 'identity_check_required', undefined, { patientId: presentPatientId, contexts: [CONTEXT_FOR_KIND[kind]] });
}

export async function checkOrder(s: Session, orderId: string, input: OrderCheckInput): Promise<OrderCheckOutput> {
  const sql = db();
  const o = await loadOrder(sql, orderId);
  assertCan(s, orderActPermission(o.kind));
  await requireOrderVerification(sql, s, input.verificationEventId, input.presentPatientId, o.kind);
  if (o.status !== 'active') throw new HttpError(409, 'invalid_state', 'This order is no longer active.');

  const now = new Date();
  const neighbours = await neighbourIds(sql, input.presentPatientId, o.patient_id, o.raw_name);
  const ids = [input.presentPatientId, ...(o.patient_id ? [o.patient_id] : []), ...neighbours];
  const { contexts, recordIds } = await buildContexts(sql, ids, now);
  const present = contexts.get(input.presentPatientId);
  if (!present) notFound('Patient not found.');
  const ctx = await getMatchContext(sql);
  const result = evaluateOrder({
    order: { id: o.id, kind: o.kind, code: o.code, display: o.display, rawOrderedName: o.raw_name, patientId: o.patient_id, sourceRecordId: o.source_record_id },
    presentPatient: present,
    orderPatient: o.patient_id ? (contexts.get(o.patient_id) ?? null) : null,
    neighbours: neighbours.map((n) => contexts.get(n)).filter((x): x is PatientContext => !!x),
    now,
    nameSim: (a, b) => nameSimilarity(a, b, ctx),
  });
  const hash = contextHash(o.id, input.presentPatientId, recordIds);

  return sql.begin(async (tx) => {
    const [run] = await tx<{ id: string; created_at: Date }[]>`
      INSERT INTO watchdog_runs (order_id, present_patient_id, verification_event_id, verdict, kb_version, engine_version, context_hash, created_by)
      VALUES (${o.id}, ${input.presentPatientId}, ${input.verificationEventId}, ${result.verdict}, ${result.kbVersion}, ${result.engineVersion},
              ${hash}, ${s.userId})
      RETURNING id, created_at`;
    const flags: WatchdogFlag[] = [];
    for (const f of result.flags) {
      const [row] = await tx<{ id: string }[]>`
        INSERT INTO watchdog_flags (run_id, rule_code, severity, message, evidence)
        VALUES (${run.id}, ${f.ruleCode}, ${f.severity}, ${f.message}, ${tx.json(f.evidence as never)}) RETURNING id`;
      flags.push({ id: row.id, ruleCode: f.ruleCode, severity: f.severity, message: f.message, evidence: f.evidence, aiExplanation: null });
    }
    await writeAudit(tx, {
      actor: { userId: s.userId, role: s.role, requestId: s.requestId },
      action: 'order.check',
      entityType: 'watchdog_run',
      entityId: run.id,
      patientId: input.presentPatientId,
      details: { orderId: o.id, verdict: result.verdict, rules: result.flags.map((f) => f.ruleCode), neighbours: neighbours.length },
    });
    return { runId: run.id, verdict: result.verdict, flags, expiresAt: new Date(run.created_at.getTime() + RUN_TTL_MS).toISOString() };
  });
}

export async function recordOrderAction(s: Session, orderId: string, input: OrderActionInput): Promise<OrderActionOutput> {
  const sql = db();
  const o = await loadOrder(sql, orderId);
  assertCan(s, orderActPermission(o.kind));
  if (!ACTIONS_FOR_KIND[o.kind].includes(input.action)) throw new HttpError(400, 'validation_error', 'This action does not fit the order.');
  const performing = PERFORMING.includes(input.action);

  return sql.begin(async (tx: Tx) => {
    const [run] = await tx<RunRow[]>`
      SELECT r.*, NULL::text AS overridden_by_name FROM watchdog_runs r WHERE r.id = ${input.watchdogRunId} FOR UPDATE`;
    if (!run || run.order_id !== orderId) notFound('Check not found.');
    if (run.created_by !== s.userId || run.verification_event_id !== input.verificationEventId) throw new HttpError(409, 'run_stale', 'Run the check again.');
    if (Date.now() - run.created_at.getTime() > RUN_TTL_MS) throw new HttpError(409, 'run_stale', 'The check is more than 10 minutes old. Run it again.');
    if (run.verdict === 'hard_stop') throw new HttpError(409, 'hard_stop', 'This order cannot be carried out for this patient.');
    await requireOrderVerification(tx, s, input.verificationEventId, run.present_patient_id, o.kind);

    const [cur] = await tx<{ patient_id: string | null; status: OrderStatus }[]>`SELECT patient_id, status FROM orders WHERE id = ${orderId} FOR UPDATE`;
    if (cur.status !== 'active') throw new HttpError(409, 'invalid_state', 'This order is no longer active.');
    if (cur.patient_id === null) throw new HttpError(409, 'hard_stop', 'The patient for this order is not confirmed.');
    if (cur.patient_id !== run.present_patient_id) throw new HttpError(409, 'hard_stop', 'This order belongs to a different patient.');
    const neighbours = await neighbourIds(tx, run.present_patient_id, cur.patient_id, o.raw_name);
    const nowHash = await computeContextHash(tx, { ...o, patient_id: cur.patient_id }, run.present_patient_id, neighbours, new Date());
    if (!nowHash.equals(Buffer.from(run.context_hash))) throw new HttpError(409, 'run_stale', 'The chart changed since the check. Run it again.');

    const actor = { userId: s.userId, role: s.role, requestId: s.requestId };
    if (performing && run.verdict === 'warn') {
      if (!input.acknowledgeWarn) throw new HttpError(422, 'ack_required', 'Confirm you have read the warning.');
      await tx`UPDATE watchdog_runs SET acknowledged_by = ${s.userId}, acknowledged_at = now() WHERE id = ${run.id}`;
      await writeAudit(tx, { actor, action: 'watchdog.ack', entityType: 'watchdog_run', entityId: run.id, patientId: run.present_patient_id, details: { orderId } });
    }
    if (performing && run.verdict === 'block') {
      if (!input.override) throw new HttpError(422, 'override_reason_required', 'Give a reason of at least 10 characters to continue.');
      if (!can(s.role, 'watchdog.override')) throw new HttpError(403, 'forbidden');
      await tx`
        UPDATE watchdog_runs SET overridden_by = ${s.userId}, override_reason = ${input.override.reason}, overridden_at = now() WHERE id = ${run.id}`;
      const rules = await tx<{ rule_code: string }[]>`SELECT rule_code FROM watchdog_flags WHERE run_id = ${run.id}`;
      await writeAudit(tx, {
        actor,
        action: 'watchdog.override',
        entityType: 'watchdog_run',
        entityId: run.id,
        patientId: run.present_patient_id,
        details: { orderId, rules: rules.map((r) => r.rule_code), reason: input.override.reason },
      });
    }

    const [a] = await tx<{ id: string }[]>`
      INSERT INTO order_actions (order_id, patient_id, verification_event_id, watchdog_run_id, action, notes, performed_by)
      VALUES (${orderId}, ${run.present_patient_id}, ${input.verificationEventId}, ${run.id}, ${input.action}, ${input.notes ?? null}, ${s.userId})
      RETURNING id`;
    if (o.kind !== 'medication' && performing) await tx`UPDATE orders SET status = 'completed' WHERE id = ${orderId}`;
    await writeAudit(tx, {
      actor,
      action: 'order.action',
      entityType: 'order_action',
      entityId: a.id,
      patientId: run.present_patient_id,
      details: { orderId, runId: run.id, action: input.action, verdict: run.verdict },
    });
    return { actionId: a.id };
  });
}
