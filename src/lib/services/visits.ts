import type {
  AdvanceInput,
  FlowStats,
  OpdPriority,
  OpdStage,
  OpdTarget,
  PauseInput,
  PriorityInput,
  StartVisitInput,
  StaffTicket,
  TicketActionOutput,
  TransferInput,
  VisitRow,
  VisitsOutput,
  VisitsQuery,
  VisitStatus,
} from '@/lib/contracts';
import { can } from '@/lib/contracts';
import type { Session } from '@/lib/auth/types';
import { db, isUniqueViolation, type Db, type Tx } from '@/lib/db/client';
import { writeAudit } from '@/lib/audit';
import { assertCan } from '@/lib/rbac/guard';
import { HttpError } from '@/lib/http/errors';
import { sha256 } from '@/lib/crypto';
import {
  RECALL_PLACES,
  STAGES,
  STAGE_LABEL,
  afterNotHere,
  ageInYears,
  bottleneck,
  canDo,
  endPosition,
  isUsualStep,
  minutesBetween,
  positionAfter,
  priorityPosition,
  priorityProblem,
  quantile,
  stateWord,
  timesOf,
  type Placed,
  type TicketAction,
  type TicketState,
} from '@/lib/flow/opd';
import { LINE_ORDER, TICKET_SELECT, activeNames, announcementFor, callNext, nextTicketNo, pointOf, toStaffTicket, type TicketRow } from './queues';
import { markAppointmentArrived } from './patientFlow';
import { displayName, getMatchContext, iso, isoReq, mrnTail, notFound } from './_shared';

const actorOf = (s: Session) => ({ userId: s.userId, role: s.role, requestId: s.requestId });

export const STAGE_ENTRY_POINT: Record<Exclude<OpdStage, 'consultation'>, string> = {
  registration: 'REG',
  triage: 'TRIAGE',
  lab: 'LAB',
  pharmacy: 'PHARMACY',
};

interface VisitLock {
  id: string;
  patient_id: string;
  service_day: string;
  today: boolean;
  ticket_label: string;
  ticket_no: number;
  stage: OpdTarget;
  status: VisitStatus;
  priority: OpdPriority | null;
  consult_point: string | null;
}

async function lockVisit(tx: Tx, visitId: string): Promise<VisitLock> {
  const [v] = await tx<VisitLock[]>`
    SELECT id, patient_id, service_day::text AS service_day, (service_day = current_date) AS today, ticket_label, ticket_no, stage, status,
           priority, consult_point
    FROM opd_visits WHERE id = ${visitId} FOR UPDATE`;
  if (!v) notFound('Visit not found.');
  return v;
}

/** Locks the visit first, then the ticket, in that order everywhere, so concurrent actions cannot deadlock. */
async function lockTicket(tx: Tx, ticketId: string): Promise<{ t: TicketRow; v: VisitLock | null }> {
  const [peek] = await tx<{ visit_id: string | null }[]>`SELECT visit_id FROM queue_tickets WHERE id = ${ticketId}`;
  if (!peek) notFound('Ticket not found.');
  const v = peek.visit_id ? await lockVisit(tx, peek.visit_id) : null;
  const [t] = await tx.unsafe<TicketRow[]>(`${TICKET_SELECT} WHERE t.id = $1 FOR UPDATE OF t`, [ticketId]);
  return { t, v };
}

function assertState(action: TicketAction, t: TicketRow): void {
  if (!canDo(action, t.status as TicketState)) throw new HttpError(409, 'invalid_state', `This ticket is ${stateWord(t.status as TicketState)}.`);
}

function assertToday(v: VisitLock | null): void {
  if (v && !v.today) throw new HttpError(409, 'invalid_state', 'This visit was opened on an earlier day. Close it and start a new visit for today.');
  if (v && v.status !== 'active') throw new HttpError(409, 'invalid_state', `This visit is ${v.status}.`);
}

async function lineOf(tx: Db, servicePoint: string, exceptId: string | null): Promise<Placed[]> {
  return tx.unsafe<Placed[]>(
    `SELECT COALESCE(t.queue_pos, t.ticket_no)::float8 AS pos, (t.priority IS NOT NULL) AS priority
     FROM queue_tickets t WHERE t.service_point = $1 AND t.service_day = current_date AND t.status = 'waiting' AND t.id <> COALESCE($2::uuid, '00000000-0000-0000-0000-000000000000'::uuid)
     ${LINE_ORDER}`,
    [servicePoint, exceptId],
  );
}

async function reload(tx: Db, ticketId: string): Promise<StaffTicket> {
  const [r] = await tx.unsafe<TicketRow[]>(`${TICKET_SELECT} WHERE t.id = $1`, [ticketId]);
  const [ctx, active] = await Promise.all([getMatchContext(tx), activeNames(tx)]);
  return toStaffTicket(r, new Date(), active, ctx);
}

async function lockPoint(tx: Tx, servicePoint: string): Promise<void> {
  await tx`SELECT pg_advisory_xact_lock(hashtext(${`queue:${servicePoint}`}))`;
}

/** Inserts the visit's ticket at a stage point, priority tickets ahead of the others. */
async function placeTicket(
  tx: Tx,
  s: Session,
  v: { id: string; patient_id: string; ticket_label: string; priority: OpdPriority | null },
  servicePoint: string,
  stage: OpdStage,
  extra: { fromTicketId?: string | null; arrivalReason?: string | null; stageArrivedAt?: Date | null },
): Promise<string> {
  await lockPoint(tx, servicePoint);
  const no = await nextTicketNo(tx, servicePoint);
  const line = await lineOf(tx, servicePoint, null);
  const pos = v.priority ? priorityPosition(line, no) : endPosition(line, no);
  const [t] = await tx<{ id: string }[]>`
    INSERT INTO queue_tickets (service_point, ticket_no, ticket_label, patient_id, created_by, visit_id, stage, queue_pos, stage_arrived_at,
                               priority, from_ticket_id, arrival_reason)
    VALUES (${servicePoint}, ${no}, ${v.ticket_label}, ${v.patient_id}, ${s.userId}, ${v.id}, ${stage}, ${pos},
            COALESCE(${extra.stageArrivedAt ?? null}::timestamptz, now()), ${v.priority}, ${extra.fromTicketId ?? null}, ${extra.arrivalReason ?? null})
    RETURNING id`;
  return t.id;
}

async function targetPoint(tx: Db, stage: OpdStage, requested: string | undefined, v: VisitLock): Promise<string> {
  if (requested) {
    const p = await pointOf(tx, requested);
    if (!p) notFound('Service point not found.');
    if (p.stage !== stage) throw new HttpError(422, 'validation_error', `${p.name} is not a ${STAGE_LABEL[stage].toLowerCase()} point.`);
    return p.code;
  }
  if (stage !== 'consultation') return STAGE_ENTRY_POINT[stage];
  if (v.consult_point) return v.consult_point;
  const [best] = await tx<{ code: string }[]>`
    SELECT sp.code FROM service_points sp
    WHERE sp.stage = 'consultation'
    ORDER BY (sp.paused_at IS NOT NULL),
      (SELECT count(*) FROM queue_tickets t WHERE t.service_point = sp.code AND t.service_day = current_date AND t.status IN ('waiting','called')),
      sp.sort_order
    LIMIT 1`;
  if (!best) throw new HttpError(409, 'conflict', 'No consultation room is set up.');
  return best.code;
}

async function nextVisitLabel(tx: Tx): Promise<{ no: number; label: string }> {
  await tx`SELECT pg_advisory_xact_lock(hashtext('opd:visit-label'))`;
  const [{ n }] = await tx<{ n: number }[]>`
    SELECT COALESCE(max(x.n), 0)::int AS n FROM (
      SELECT ticket_no AS n FROM opd_visits WHERE service_day = current_date
      UNION ALL
      SELECT substring(ticket_label FROM 2)::int FROM queue_tickets WHERE service_day = current_date AND ticket_label ~ '^A[0-9]{1,4}$'
    ) x`;
  const no = n + 1;
  return { no, label: `A${String(no).padStart(3, '0')}` };
}

export async function startVisit(s: Session, input: StartVisitInput): Promise<{ visitId: string; ticket: StaffTicket }> {
  assertCan(s, 'queue.call');
  const sql = db();
  const [p] = await sql<{ id: string; dob: string | null; dob_precision: string; sex: string }[]>`
    SELECT id, dob::text AS dob, dob_precision, sex FROM patients WHERE id = ${input.patientId}`;
  if (!p) notFound('Patient not found.');
  const priority = input.priority ?? null;
  if (priority) {
    const problem = priorityProblem(priority, ageInYears(p.dob, p.dob_precision, new Date()), p.sex);
    if (problem) throw new HttpError(422, 'validation_error', problem);
  }
  const point = await pointOf(sql, 'REG');
  if (!point) throw new HttpError(409, 'conflict', 'The registration desk is not set up.');
  try {
    const { visitId, ticketId } = await sql.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(hashtext(${`opd:patient:${input.patientId}`}))`;
      const [open] = await tx<{ ticket_label: string; stage: string }[]>`
        SELECT ticket_label, stage FROM opd_visits WHERE patient_id = ${input.patientId} AND service_day = current_date AND status = 'active'`;
      if (open) {
        throw new HttpError(409, 'conflict', `This patient already has a visit today: ticket ${open.ticket_label}, now at ${STAGE_LABEL[open.stage as OpdStage] ?? open.stage}.`);
      }
      const { no, label } = await nextVisitLabel(tx);
      const [v] = await tx<{ id: string }[]>`
        INSERT INTO opd_visits (patient_id, ticket_no, ticket_label, stage, priority, priority_note, created_by)
        VALUES (${input.patientId}, ${no}, ${label}, 'registration', ${priority}, ${input.priorityNote || null}, ${s.userId})
        RETURNING id`;
      const ticketId = await placeTicket(tx, s, { id: v.id, patient_id: input.patientId, ticket_label: label, priority }, 'REG', 'registration', {});
      await writeAudit(tx, {
        actor: actorOf(s),
        action: 'visit.start',
        entityType: 'opd_visit',
        entityId: v.id,
        patientId: input.patientId,
        details: { ticketLabel: label, servicePoint: 'REG', ...(priority ? { priority } : {}) },
      });
      await markAppointmentArrived(tx, s, input.patientId, 'REG', ticketId);
      return { visitId: v.id, ticketId };
    });
    return { visitId, ticket: await reload(sql, ticketId) };
  } catch (err) {
    if (isUniqueViolation(err, 'opd_visits_one_active')) throw new HttpError(409, 'conflict', 'This patient already has a visit today.');
    throw err;
  }
}

export async function recallTicket(s: Session, ticketId: string): Promise<TicketActionOutput> {
  assertCan(s, 'queue.call');
  const sql = db();
  return sql.begin(async (tx) => {
    const { t } = await lockTicket(tx, ticketId);
    assertState('recall', t);
    await tx`UPDATE queue_tickets SET announce_count = announce_count + 1, last_called_at = now() WHERE id = ${ticketId}`;
    await writeAudit(tx, {
      actor: actorOf(s),
      action: 'queue.recall',
      entityType: 'queue_ticket',
      entityId: ticketId,
      patientId: t.patient_id,
      details: { servicePoint: t.service_point, ticketLabel: t.ticket_label, announceCount: t.announce_count + 1 },
    });
    return { ticket: await reload(tx, ticketId), announcement: announcementFor(t.ticket_label, t.room), message: `Ticket ${t.ticket_label} announced again.` };
  });
}

export async function notHere(s: Session, ticketId: string): Promise<TicketActionOutput> {
  assertCan(s, 'queue.call');
  const sql = db();
  return sql.begin(async (tx) => {
    const { t } = await lockTicket(tx, ticketId);
    assertState('not_here', t);
    await lockPoint(tx, t.service_point);
    const next = afterNotHere(t.recall_count);
    if (next.status === 'missed') {
      await tx`UPDATE queue_tickets SET status = 'missed', missed_at = now(), recall_count = ${next.recallCount} WHERE id = ${ticketId}`;
    } else {
      const pos = positionAfter(await lineOf(tx, t.service_point, t.id), RECALL_PLACES, t.pos);
      await tx`UPDATE queue_tickets SET status = 'waiting', recall_count = ${next.recallCount}, queue_pos = ${pos} WHERE id = ${ticketId}`;
    }
    await writeAudit(tx, {
      actor: actorOf(s),
      action: next.status === 'missed' ? 'queue.missed' : 'queue.not_here',
      entityType: 'queue_ticket',
      entityId: ticketId,
      patientId: t.patient_id,
      details: { servicePoint: t.service_point, ticketLabel: t.ticket_label, recallCount: next.recallCount },
    });
    return {
      ticket: await reload(tx, ticketId),
      announcement: null,
      message:
        next.status === 'missed'
          ? `Ticket ${t.ticket_label} is now missed after ${next.recallCount} calls. Use Return to queue when the patient comes back.`
          : `Ticket ${t.ticket_label} is back in the queue, ${RECALL_PLACES} places down (call ${next.recallCount} of 3).`,
    };
  });
}

export async function returnToQueue(s: Session, ticketId: string): Promise<TicketActionOutput> {
  assertCan(s, 'queue.call');
  const sql = db();
  return sql.begin(async (tx) => {
    const { t, v } = await lockTicket(tx, ticketId);
    assertState('return', t);
    assertToday(v);
    await lockPoint(tx, t.service_point);
    const line = await lineOf(tx, t.service_point, t.id);
    const pos = t.priority ? priorityPosition(line, t.pos) : positionAfter(line, RECALL_PLACES, t.pos);
    await tx`UPDATE queue_tickets SET status = 'waiting', missed_at = NULL, recall_count = 0, queue_pos = ${pos} WHERE id = ${ticketId}`;
    await writeAudit(tx, {
      actor: actorOf(s),
      action: 'queue.return',
      entityType: 'queue_ticket',
      entityId: ticketId,
      patientId: t.patient_id,
      details: { servicePoint: t.service_point, ticketLabel: t.ticket_label, previousRecalls: t.recall_count },
    });
    return { ticket: await reload(tx, ticketId), announcement: null, message: `Ticket ${t.ticket_label} is back in the queue.` };
  });
}

/** Service starts only after an identity check for this patient that passed after the ticket was last called. */
export async function confirmArrival(s: Session, ticketId: string, verificationEventId: string): Promise<TicketActionOutput> {
  assertCan(s, 'queue.call');
  const sql = db();
  return sql.begin(async (tx) => {
    const { t, v } = await lockTicket(tx, ticketId);
    assertState('arrived', t);
    assertToday(v);
    const [ev] = await tx<{ id: string; result: string; valid: boolean; after_call: boolean }[]>`
      SELECT id, result::text AS result, valid_until > now() AS valid,
             created_at >= ${t.called_at ?? new Date(0)}::timestamptz AS after_call
      FROM verification_events WHERE id = ${verificationEventId} AND patient_id = ${t.patient_id}`;
    if (!ev || ev.result === 'failed' || !ev.valid || !ev.after_call) {
      throw new HttpError(428, 'identity_check_required', 'Check identity at the desk before starting.', { patientId: t.patient_id });
    }
    await tx`UPDATE queue_tickets SET status = 'in_service', started_at = now(), started_verification_id = ${ev.id} WHERE id = ${ticketId}`;
    await writeAudit(tx, {
      actor: actorOf(s),
      action: 'queue.arrived',
      entityType: 'queue_ticket',
      entityId: ticketId,
      patientId: t.patient_id,
      details: { servicePoint: t.service_point, ticketLabel: t.ticket_label, verificationResult: ev.result },
    });
    return { ticket: await reload(tx, ticketId), announcement: null, message: `Identity confirmed. Ticket ${t.ticket_label} is being seen.` };
  });
}

const TOUCHPOINT: Record<OpdStage, string> = {
  registration: 'registration',
  triage: 'triage',
  consultation: 'consultation',
  lab: 'lab',
  pharmacy: 'pharmacy',
};

/** The person who came forward is not the patient on the ticket: back to Called, announce again, raise a flag. */
export async function identityFailed(s: Session, ticketId: string, reason?: string): Promise<TicketActionOutput> {
  assertCan(s, 'queue.call');
  const sql = db();
  return sql.begin(async (tx) => {
    const { t } = await lockTicket(tx, ticketId);
    assertState('identity_failed', t);
    const attempt = t.identity_fail_count + 1;
    await tx`
      UPDATE queue_tickets SET status = 'called', started_at = NULL, started_verification_id = NULL,
        identity_fail_count = ${attempt}, announce_count = announce_count + 1, last_called_at = now()
      WHERE id = ${ticketId}`;
    const where = t.stage ? STAGE_LABEL[t.stage] : 'the queue';
    const evidence = { sourceRecordIds: [] as string[], ticketId, attempt };
    const [f] = await tx<{ id: string }[]>`
      INSERT INTO consistency_flags (patient_id, code, severity, message, evidence, evidence_hash, engine_version, touchpoint, recommended_action, details)
      VALUES (${t.patient_id}, 'QUEUE_WRONG_PERSON', 'medium',
              ${`At ${where}, the person who answered ticket ${t.ticket_label} did not pass the identity check. Confirm identity before any care.`},
              ${tx.json(evidence)}, ${sha256(`QUEUE_WRONG_PERSON:${ticketId}:${attempt}`)}, 'opd1',
              ${t.stage ? TOUCHPOINT[t.stage] : 'queue'}, 'ask_identifier', ${tx.json({ servicePoint: t.service_point, ticketLabel: t.ticket_label })})
      ON CONFLICT (patient_id, code, evidence_hash) WHERE status IN ('open','acknowledged') DO NOTHING
      RETURNING id`;
    await writeAudit(tx, {
      actor: actorOf(s),
      action: 'queue.identity_failed',
      entityType: 'queue_ticket',
      entityId: ticketId,
      patientId: t.patient_id,
      details: { servicePoint: t.service_point, ticketLabel: t.ticket_label, attempt, flagId: f?.id ?? null, ...(reason ? { reason } : {}) },
    });
    return {
      ticket: await reload(tx, ticketId),
      announcement: announcementFor(t.ticket_label, t.room),
      message: `Identity did not match. Ticket ${t.ticket_label} is called again; a flag was raised.`,
      flagId: f?.id ?? null,
    };
  });
}

async function moveVisit(
  tx: Tx,
  s: Session,
  t: TicketRow,
  v: VisitLock,
  to: OpdTarget,
  servicePoint: string | undefined,
  opts: { closeAs: 'served' | 'transferred'; reason: string | null; carryArrival: boolean },
): Promise<{ newTicketId: string | null; label: string }> {
  await tx`
    UPDATE queue_tickets SET status = ${opts.closeAs}, closed_at = now(), closed_by = ${s.userId}, close_reason = ${opts.reason}
    WHERE id = ${t.id}`;
  if (to === 'done') {
    await tx`UPDATE opd_visits SET stage = 'done', status = 'completed', ended_at = now(), ended_by = ${s.userId} WHERE id = ${v.id}`;
    return { newTicketId: null, label: 'Visit complete' };
  }
  const code = await targetPoint(tx, to, servicePoint, v);
  const newTicketId = await placeTicket(tx, s, v, code, to, {
    fromTicketId: t.id,
    arrivalReason: opts.reason,
    stageArrivedAt: opts.carryArrival && t.stage === to ? (t.stage_arrived_at ?? t.created_at) : null,
  });
  await tx`
    UPDATE opd_visits SET stage = ${to}, consult_point = CASE WHEN ${to} = 'consultation' THEN ${code} ELSE consult_point END
    WHERE id = ${v.id}`;
  const p = await pointOf(tx, code);
  return { newTicketId, label: p?.room ?? p?.name ?? code };
}

/** "Done: send to <next stage>". The usual OPD path needs no reason; any other step does. */
export async function advanceVisit(s: Session, ticketId: string, input: AdvanceInput): Promise<TicketActionOutput> {
  assertCan(s, 'queue.call');
  const sql = db();
  return sql.begin(async (tx) => {
    const { t, v } = await lockTicket(tx, ticketId);
    if (!v || !t.stage) throw new HttpError(409, 'invalid_state', 'This ticket is not part of an outpatient visit. Mark it served instead.');
    assertToday(v);
    assertState('advance', t);
    if (input.to === t.stage && !input.servicePoint) throw new HttpError(422, 'validation_error', 'Choose a different stage, or use Transfer to change room.');
    const usual = isUsualStep(t.stage, input.to);
    if (!usual && !input.reason) {
      throw new HttpError(422, 'override_reason_required', `Going from ${STAGE_LABEL[t.stage]} to ${input.to === 'done' ? 'the end of the visit' : STAGE_LABEL[input.to]} is not the usual order. Give a reason.`);
    }
    const reason = usual ? null : (input.reason ?? null);
    const out = await moveVisit(tx, s, t, v, input.to, input.servicePoint, { closeAs: 'served', reason, carryArrival: false });
    await writeAudit(tx, {
      actor: actorOf(s),
      action: input.to === 'done' ? 'visit.complete' : 'visit.advance',
      entityType: 'opd_visit',
      entityId: v.id,
      patientId: t.patient_id,
      details: {
        ticketLabel: t.ticket_label,
        from: t.stage,
        to: input.to,
        fromPoint: t.service_point,
        ...(out.newTicketId ? { toTicketId: out.newTicketId } : {}),
        outOfOrder: !usual,
        ...(reason ? { reason } : {}),
      },
    });
    const ticket = await reload(tx, out.newTicketId ?? ticketId);
    return {
      ticket,
      announcement: null,
      message: input.to === 'done' ? `Visit ${t.ticket_label} complete.` : `Ticket ${t.ticket_label} sent to ${out.label}.`,
    };
  });
}

export async function transferTicket(s: Session, ticketId: string, input: TransferInput): Promise<TicketActionOutput> {
  assertCan(s, 'queue.call');
  const sql = db();
  return sql.begin(async (tx) => {
    const { t, v } = await lockTicket(tx, ticketId);
    if (!v || !t.stage) throw new HttpError(409, 'invalid_state', 'Only outpatient visit tickets can be transferred.');
    assertToday(v);
    assertState('transfer', t);
    if (input.servicePoint === t.service_point) throw new HttpError(422, 'validation_error', 'The ticket is already here.');
    const p = await pointOf(tx, input.servicePoint);
    if (!p?.stage) notFound('Service point not found.');
    const out = await moveVisit(tx, s, t, v, p.stage, p.code, { closeAs: 'transferred', reason: input.reason, carryArrival: true });
    await writeAudit(tx, {
      actor: actorOf(s),
      action: 'visit.transfer',
      entityType: 'opd_visit',
      entityId: v.id,
      patientId: t.patient_id,
      details: { ticketLabel: t.ticket_label, from: t.stage, to: p.stage, fromPoint: t.service_point, toPoint: p.code, reason: input.reason },
    });
    return { ticket: await reload(tx, out.newTicketId!), announcement: null, message: `Ticket ${t.ticket_label} transferred to ${out.label}.` };
  });
}

export async function leftWithoutBeingSeen(s: Session, ticketId: string, reason?: string): Promise<TicketActionOutput> {
  assertCan(s, 'queue.call');
  const sql = db();
  return sql.begin(async (tx) => {
    const { t, v } = await lockTicket(tx, ticketId);
    assertState('left', t);
    await tx`
      UPDATE queue_tickets SET status = 'left', closed_at = now(), closed_by = ${s.userId}, close_reason = ${reason ?? null}
      WHERE id = ${ticketId}`;
    if (v && v.status === 'active') {
      await tx`
        UPDATE opd_visits SET status = 'left', ended_at = now(), ended_by = ${s.userId},
          end_reason = ${reason ?? `Left without being seen at ${t.stage ? STAGE_LABEL[t.stage] : t.service_point}`}
        WHERE id = ${v.id}`;
    }
    await writeAudit(tx, {
      actor: actorOf(s),
      action: 'visit.left',
      entityType: v ? 'opd_visit' : 'queue_ticket',
      entityId: v?.id ?? ticketId,
      patientId: t.patient_id,
      details: { ticketLabel: t.ticket_label, servicePoint: t.service_point, stage: t.stage, ...(reason ? { reason } : {}) },
    });
    return { ticket: await reload(tx, ticketId), announcement: null, message: `Ticket ${t.ticket_label} recorded as left without being seen.` };
  });
}

export async function cancelVisit(s: Session, visitId: string, reason: string): Promise<{ visitId: string; message: string }> {
  assertCan(s, 'queue.call');
  const sql = db();
  return sql.begin(async (tx) => {
    const v = await lockVisit(tx, visitId);
    if (v.status !== 'active') throw new HttpError(409, 'invalid_state', `This visit is ${v.status}.`);
    const open = await tx<{ id: string }[]>`
      UPDATE queue_tickets SET status = 'cancelled', closed_at = now(), closed_by = ${s.userId}, close_reason = ${reason}
      WHERE visit_id = ${visitId} AND status IN ('waiting','called','in_service','missed') RETURNING id`;
    await tx`UPDATE opd_visits SET status = 'cancelled', ended_at = now(), ended_by = ${s.userId}, end_reason = ${reason} WHERE id = ${visitId}`;
    await writeAudit(tx, {
      actor: actorOf(s),
      action: 'visit.cancel',
      entityType: 'opd_visit',
      entityId: visitId,
      patientId: v.patient_id,
      details: { ticketLabel: v.ticket_label, stage: v.stage, reason, ticketsClosed: open.length },
    });
    return { visitId, message: `Visit ${v.ticket_label} cancelled.` };
  });
}

export async function setPriority(s: Session, ticketId: string, input: PriorityInput): Promise<TicketActionOutput> {
  assertCan(s, 'queue.call');
  const sql = db();
  return sql.begin(async (tx) => {
    const { t, v } = await lockTicket(tx, ticketId);
    assertState('priority', t);
    assertToday(v);
    if (input.priority) {
      const problem = priorityProblem(input.priority, ageInYears(t.dob, t.dob_precision, new Date()), t.sex);
      if (problem) throw new HttpError(422, 'validation_error', problem);
    }
    let pos = t.pos;
    if (t.status === 'waiting') {
      await lockPoint(tx, t.service_point);
      const line = await lineOf(tx, t.service_point, t.id);
      if (input.priority && !t.priority) pos = priorityPosition(line, t.pos);
    }
    await tx`UPDATE queue_tickets SET priority = ${input.priority}, queue_pos = ${pos} WHERE id = ${ticketId}`;
    if (v) await tx`UPDATE opd_visits SET priority = ${input.priority}, priority_note = ${input.note || null} WHERE id = ${v.id}`;
    await writeAudit(tx, {
      actor: actorOf(s),
      action: 'visit.priority',
      entityType: 'queue_ticket',
      entityId: ticketId,
      patientId: t.patient_id,
      details: { ticketLabel: t.ticket_label, priority: input.priority ?? 'none', previous: t.priority ?? 'none' },
    });
    return {
      ticket: await reload(tx, ticketId),
      announcement: null,
      message: input.priority ? `Ticket ${t.ticket_label} has priority.` : `Priority removed from ticket ${t.ticket_label}.`,
    };
  });
}

/** Calls a specific waiting ticket ahead of its turn, for a recorded clinical reason. */
export async function skipToTicket(s: Session, ticketId: string, reason: string) {
  assertCan(s, 'queue.call');
  const [t] = await db()<{ service_point: string; status: string }[]>`SELECT service_point, status FROM queue_tickets WHERE id = ${ticketId}`;
  if (!t) notFound('Ticket not found.');
  return callNext(s, t.service_point, { ticketId, reason });
}

export async function pausePoint(s: Session, servicePoint: string, input: PauseInput): Promise<{ paused: boolean }> {
  assertCan(s, 'queue.call');
  const sql = db();
  return sql.begin(async (tx) => {
    const [p] = await tx<{ paused_at: Date | null }[]>`SELECT paused_at FROM service_points WHERE code = ${servicePoint} FOR UPDATE`;
    if (!p) notFound('Service point not found.');
    if (input.paused === (p.paused_at !== null)) return { paused: input.paused };
    if (input.paused) {
      await tx`UPDATE service_points SET paused_at = now(), paused_by = ${s.userId}, pause_reason = ${input.reason ?? null} WHERE code = ${servicePoint}`;
    } else {
      await tx`UPDATE service_points SET paused_at = NULL, paused_by = NULL, pause_reason = NULL WHERE code = ${servicePoint}`;
    }
    await writeAudit(tx, {
      actor: actorOf(s),
      action: input.paused ? 'queue.pause' : 'queue.resume',
      entityType: 'service_point',
      entityId: servicePoint,
      details: { servicePoint, ...(input.reason ? { reason: input.reason } : {}) },
    });
    return { paused: input.paused };
  });
}

export async function setWaitTarget(s: Session, servicePoint: string, minutes: number): Promise<{ waitTargetMinutes: number }> {
  assertCan(s, 'queue.call');
  const sql = db();
  return sql.begin(async (tx) => {
    const [p] = await tx<{ wait_target_min: number }[]>`SELECT wait_target_min FROM service_points WHERE code = ${servicePoint} FOR UPDATE`;
    if (!p) notFound('Service point not found.');
    await tx`UPDATE service_points SET wait_target_min = ${minutes} WHERE code = ${servicePoint}`;
    await writeAudit(tx, {
      actor: actorOf(s),
      action: 'queue.settings',
      entityType: 'service_point',
      entityId: servicePoint,
      details: { servicePoint, waitTargetMinutes: minutes, previous: p.wait_target_min },
    });
    return { waitTargetMinutes: minutes };
  });
}

/* Visit tracker and flow figures */

interface HistRow {
  id: string;
  visit_id: string;
  stage: OpdStage;
  service_point: string;
  room: string | null;
  status: string;
  arrived: Date;
  called_at: Date | null;
  started_at: Date | null;
  closed_at: Date | null;
  recall_count: number;
  reason: string | null;
}

function historyEntry(h: HistRow, now: Date) {
  const tm = timesOf({ arrivedAt: h.arrived, calledAt: h.called_at, startedAt: h.started_at, closedAt: h.closed_at }, now);
  return {
    ticketId: h.id,
    stage: h.stage,
    servicePoint: h.service_point,
    room: h.room,
    status: h.status,
    arrivedAt: isoReq(h.arrived),
    calledAt: iso(h.called_at),
    startedAt: iso(h.started_at),
    closedAt: iso(h.closed_at),
    waitMin: tm.waitMin,
    serviceMin: tm.serviceMin,
    stageMin: tm.stageMin,
    recallCount: h.recall_count,
    reason: h.reason,
  };
}

export async function listVisits(s: Session, q: VisitsQuery): Promise<VisitsOutput> {
  assertCan(s, 'visit.view');
  const sql = db();
  const namesHidden = !can(s.role, 'patient.search');
  const visits = await sql<
    {
      id: string;
      ticket_label: string;
      stage: OpdTarget;
      status: VisitStatus;
      priority: OpdPriority | null;
      created_at: Date;
      ended_at: Date | null;
      end_reason: string | null;
      patient_id: string;
      mrn: string;
      given_name: string;
      middle_names: string | null;
      family_name: string;
    }[]
  >`
    SELECT v.id, v.ticket_label, v.stage, v.status, v.priority, v.created_at, v.ended_at, v.end_reason,
           p.id AS patient_id, p.mrn, p.given_name, p.middle_names, p.family_name
    FROM opd_visits v JOIN patients p ON p.id = v.patient_id
    WHERE v.service_day = current_date
      AND (${q.stage ?? null}::text IS NULL OR v.stage = ${q.stage ?? null})
      AND (${q.status ?? null}::text IS NULL OR v.status = ${q.status ?? null})
      AND (${q.priority ?? null}::text IS NULL OR v.priority IS NOT NULL)
    ORDER BY v.ticket_no`;
  const ids = visits.map((v) => v.id);
  const hist = ids.length
    ? await sql<HistRow[]>`
        SELECT t.id, t.visit_id, t.stage, t.service_point, sp.room, t.status, COALESCE(t.stage_arrived_at, t.created_at) AS arrived,
               t.called_at, t.started_at, t.closed_at, t.recall_count, COALESCE(t.arrival_reason, t.close_reason, t.skip_reason) AS reason
        FROM queue_tickets t LEFT JOIN service_points sp ON sp.code = t.service_point
        WHERE t.visit_id = ANY(${ids}::uuid[]) ORDER BY t.created_at`
    : [];
  const byVisit = new Map<string, HistRow[]>();
  for (const h of hist) byVisit.set(h.visit_id, [...(byVisit.get(h.visit_id) ?? []), h]);
  const now = new Date();
  const needle = q.q?.toLowerCase() ?? '';
  const rows: VisitRow[] = visits
    .map((v) => {
      const hs = byVisit.get(v.id) ?? [];
      const last = hs[hs.length - 1];
      const name = displayName(v.given_name, v.middle_names, v.family_name);
      return {
        id: v.id,
        ticketLabel: v.ticket_label,
        patient: { id: v.patient_id, displayName: namesHidden ? 'Name hidden' : name, mrnTail: mrnTail(v.mrn) },
        stage: v.stage,
        status: v.status,
        priority: v.priority,
        room: last?.room ?? null,
        ticketStatus: last?.status ?? null,
        startedAt: isoReq(v.created_at),
        endedAt: iso(v.ended_at),
        endReason: v.end_reason,
        timeInStageMin: Math.round(minutesBetween(last?.arrived ?? v.created_at, v.ended_at ?? now) ?? 0),
        totalMin: Math.round(minutesBetween(v.created_at, v.ended_at ?? now) ?? 0),
        recallCount: hs.reduce((n, h) => n + h.recall_count, 0),
        history: hs.map((h) => historyEntry(h, now)),
      };
    })
    .filter((r, i) => !needle || `${visits[i].ticket_label} ${namesHidden ? '' : r.patient.displayName} ${visits[i].mrn}`.toLowerCase().includes(needle));
  const stats = await flowStats(s, { from: null, to: null });
  return { visits: rows, stats, namesHidden };
}

/** Waiting times per stage, turnaround, bottleneck and hourly load over a date range (default: today). */
export async function flowStats(s: Session, range: { from: string | null; to: string | null }): Promise<FlowStats> {
  if (!can(s.role, 'monitoring.view')) assertCan(s, 'visit.view');
  const sql = db();
  const [{ from, to }] = await sql<{ from: string; to: string }[]>`
    SELECT COALESCE(${range.from}::date, current_date)::text AS from, COALESCE(${range.to}::date, current_date)::text AS to`;
  const tickets = await sql<
    { stage: OpdStage; status: string; arrived: Date; called_at: Date | null; started_at: Date | null; closed_at: Date | null; hour: number }[]
  >`
    SELECT t.stage, t.status, COALESCE(t.stage_arrived_at, t.created_at) AS arrived, t.called_at, t.started_at, t.closed_at,
           extract(hour FROM t.created_at)::int AS hour
    FROM queue_tickets t
    WHERE t.stage IS NOT NULL AND t.service_day BETWEEN ${from}::date AND ${to}::date`;
  const visits = await sql<{ status: VisitStatus; created_at: Date; ended_at: Date | null }[]>`
    SELECT status, created_at, ended_at FROM opd_visits WHERE service_day BETWEEN ${from}::date AND ${to}::date`;
  const targets = await sql<{ stage: OpdStage; t: number }[]>`
    SELECT stage, min(wait_target_min)::int AS t FROM service_points WHERE stage IS NOT NULL GROUP BY stage`;
  const stages = STAGES.map((stage) => {
    const ts = tickets.filter((t) => t.stage === stage);
    const waits = ts.filter((t) => t.called_at).map((t) => minutesBetween(t.arrived, t.called_at) ?? 0);
    const service = ts
      .filter((t) => t.closed_at && t.status === 'served')
      .map((t) => minutesBetween(t.started_at ?? t.called_at, t.closed_at))
      .filter((x): x is number => x !== null);
    return {
      stage,
      label: STAGE_LABEL[stage],
      tickets: ts.length,
      medianWaitMin: quantile(waits, 0.5),
      p90WaitMin: quantile(waits, 0.9),
      medianServiceMin: quantile(service, 0.5),
      missed: ts.filter((t) => t.status === 'missed').length,
      left: ts.filter((t) => t.status === 'left').length,
      waitingNow: ts.filter((t) => t.status === 'waiting').length,
      targetMin: targets.find((x) => x.stage === stage)?.t ?? 30,
    };
  });
  const turnaround = visits.filter((v) => v.status === 'completed' && v.ended_at).map((v) => minutesBetween(v.created_at, v.ended_at) ?? 0);
  const b = bottleneck(stages);
  const byHour = Array.from({ length: 24 }, (_, hour) => ({ hour, arrivals: tickets.filter((t) => t.hour === hour).length })).filter(
    (h) => h.hour >= 6 && h.hour <= 21,
  );
  return {
    from,
    to,
    visits: visits.length,
    completed: visits.filter((v) => v.status === 'completed').length,
    left: visits.filter((v) => v.status === 'left').length,
    cancelled: visits.filter((v) => v.status === 'cancelled').length,
    active: visits.filter((v) => v.status === 'active').length,
    medianTurnaroundMin: quantile(turnaround, 0.5),
    p90TurnaroundMin: quantile(turnaround, 0.9),
    stages,
    bottleneck: b && b.medianWaitMin !== null ? { stage: b.stage, label: b.label, medianWaitMin: b.medianWaitMin } : null,
    byHour,
  };
}

/** Records clerks and administrators choose what the public display shows for a point. */
export async function setDisplayMode(s: Session, servicePoint: string, mode: 'ticket_only' | 'ticket_first_name'): Promise<{ displayMode: string }> {
  if (s.role !== 'records_clerk' && s.role !== 'admin') throw new HttpError(403, 'forbidden', 'Only records clerks and administrators can change the display.');
  const sql = db();
  return sql.begin(async (tx) => {
    const [p] = await tx<{ display_mode: string }[]>`SELECT display_mode FROM service_points WHERE code = ${servicePoint} FOR UPDATE`;
    if (!p) notFound('Service point not found.');
    await tx`UPDATE service_points SET display_mode = ${mode} WHERE code = ${servicePoint}`;
    await writeAudit(tx, {
      actor: actorOf(s),
      action: 'queue.display_mode',
      entityType: 'service_point',
      entityId: servicePoint,
      details: { servicePoint, mode, previous: p.display_mode },
    });
    return { displayMode: mode };
  });
}
