import type { CallNextOutput, CreateTicketInput, ServicePointList, DobPrecision, QueueTicket, TicketStatus, FlowQueueView, FlowPoint, StaffTicket, OpdStage, OpdPriority } from '@/lib/contracts';
import type { Session } from '@/lib/auth/types';
import { db, type Db } from '@/lib/db/client';
import { writeAudit } from '@/lib/audit';
import { assertCan } from '@/lib/rbac/guard';
import { HttpError } from '@/lib/http/errors';
import { nameSimilarity, type MatchContext } from '@/lib/matching';
import { DEFAULT_WAIT_TARGET_MIN, STAGE_LABEL, publicTicketText, type DisplayMode, ageInYears, minutesBetween, nextActionFor, stagePanel, type TicketState } from '@/lib/flow/opd';
import { markAppointmentArrived } from './patientFlow';
import { displayName, fullName, getMatchContext, iso, isoReq, mrnTail, notFound } from './_shared';

export const SIMILAR_NAME_MIN = 0.8;

export interface TicketRow {
  id: string;
  service_point: string;
  ticket_no: number;
  ticket_label: string;
  status: TicketStatus;
  created_at: Date;
  called_at: Date | null;
  closed_at: Date | null;
  visit_id: string | null;
  stage: OpdStage | null;
  pos: number;
  stage_arrived_at: Date | null;
  last_called_at: Date | null;
  announce_count: number;
  recall_count: number;
  identity_fail_count: number;
  started_at: Date | null;
  missed_at: Date | null;
  priority: OpdPriority | null;
  skip_reason: string | null;
  arrival_reason: string | null;
  from_stage: OpdStage | null;
  room: string | null;
  last_check: string | null;
  patient_id: string;
  mrn: string;
  given_name: string;
  middle_names: string | null;
  family_name: string;
  dob: string | null;
  dob_precision: DobPrecision;
  sex: string;
  has_photo: boolean;
}

export const TICKET_SELECT = `
  SELECT t.id, t.service_point, t.ticket_no, t.ticket_label, t.status, t.created_at, t.called_at, t.closed_at,
         t.visit_id, t.stage, COALESCE(t.queue_pos, t.ticket_no)::float8 AS pos, t.stage_arrived_at, t.last_called_at,
         t.announce_count, t.recall_count, t.identity_fail_count, t.started_at, t.missed_at, t.priority,
         t.skip_reason, t.arrival_reason,
         (SELECT f.stage FROM queue_tickets f WHERE f.id = t.from_ticket_id) AS from_stage,
         (SELECT sp.room FROM service_points sp WHERE sp.code = t.service_point) AS room,
         (SELECT v.result::text FROM verification_events v
           WHERE v.patient_id = t.patient_id AND t.called_at IS NOT NULL AND v.created_at >= COALESCE(t.last_called_at, t.called_at)
           ORDER BY v.created_at DESC LIMIT 1) AS last_check,
         p.id AS patient_id, p.mrn, p.given_name, p.middle_names, p.family_name, p.dob::text AS dob, p.dob_precision, p.sex,
         EXISTS (SELECT 1 FROM patient_photos ph WHERE ph.patient_id = p.id AND ph.retired_at IS NULL) AS has_photo
  FROM queue_tickets t JOIN patients p ON p.id = t.patient_id`;

export const LINE_ORDER = 'ORDER BY COALESCE(t.queue_pos, t.ticket_no), t.ticket_no';

function birthYear(r: TicketRow): number | null {
  return r.dob && r.dob_precision !== 'unknown' ? Number(r.dob.slice(0, 4)) : null;
}

function toTicket(r: TicketRow, estimatedWaitMinutes: number | null = null): QueueTicket {
  return {
    id: r.id,
    servicePoint: r.service_point,
    ticketNo: r.ticket_no,
    ticketLabel: r.ticket_label,
    status: r.status,
    patient: { id: r.patient_id, displayName: displayName(r.given_name, r.middle_names, r.family_name), birthYear: birthYear(r), mrnTail: mrnTail(r.mrn) },
    createdAt: isoReq(r.created_at),
    calledAt: iso(r.called_at),
    closedAt: iso(r.closed_at),
    estimatedWaitMinutes,
  };
}

export const nameOf = (r: Pick<TicketRow, 'given_name' | 'middle_names' | 'family_name'>) => fullName(r.given_name, r.middle_names, r.family_name);

export interface ActiveName {
  patientId: string;
  ticketLabel: string;
  name: string;
  displayName: string;
  where: string;
}

export function toStaffTicket(r: TicketRow, now: Date, active: ActiveName[] = [], ctx?: MatchContext, estimatedWaitMinutes: number | null = null): StaffTicket {
  const arrived = r.stage_arrived_at ?? r.created_at;
  const me = nameOf(r);
  const similarActive = ctx
    ? active
        .filter((a) => a.patientId !== r.patient_id && nameSimilarity(me, a.name, ctx) >= SIMILAR_NAME_MIN)
        .map((a) => ({ ticketLabel: a.ticketLabel, displayName: a.displayName, where: a.where }))
    : [];
  return {
    ...toTicket(r, estimatedWaitMinutes),
    visitId: r.visit_id,
    stage: r.stage,
    room: r.room,
    priority: r.priority,
    recallCount: r.recall_count,
    announceCount: r.announce_count,
    identityFailCount: r.identity_fail_count,
    lastCalledAt: iso(r.last_called_at),
    startedAt: iso(r.started_at),
    missedAt: iso(r.missed_at),
    arrivedAt: isoReq(arrived),
    waitedMinutes: Math.round(minutesBetween(arrived, r.called_at ?? now) ?? 0),
    sex: r.sex,
    ageYears: ageInYears(r.dob, r.dob_precision, now),
    hasPhoto: r.has_photo,
    nextAction: r.stage ? nextActionFor(r.stage, r.stage === 'consultation' && r.from_stage === 'lab') : null,
    fromStage: r.from_stage,
    skipReason: r.skip_reason,
    arrivalReason: r.arrival_reason,
    lastCheckFailed: r.status === 'called' && r.last_check === 'failed',
    similarActive,
  };
}

const SERVICE_HISTORY_DAYS = 7;

/** Median minutes from call to close over the last week at this service point; null when there is no history yet. */
async function medianServiceMinutes(sql: Db, servicePoint: string): Promise<number | null> {
  const [r] = await sql<{ m: number | null }[]>`
    SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM closed_at - COALESCE(started_at, called_at)) / 60) AS m
    FROM queue_tickets
    WHERE service_point = ${servicePoint} AND status IN ('served','transferred') AND called_at IS NOT NULL AND closed_at > called_at
      AND service_day > current_date - ${SERVICE_HISTORY_DAYS}::int`;
  return r?.m === null || r?.m === undefined ? null : Math.round(Number(r.m) * 10) / 10;
}

interface PointRow {
  code: string;
  name: string;
  room: string | null;
  stage: OpdStage | null;
  wait_target_min: number;
  paused_at: Date | null;
  pause_reason: string | null;
  display_mode: DisplayMode;
}

export async function pointOf(sql: Db, servicePoint: string): Promise<PointRow | null> {
  const [r] = await sql<PointRow[]>`
    SELECT code, name, room, stage, wait_target_min, paused_at, pause_reason, display_mode FROM service_points WHERE code = ${servicePoint}`;
  return r ?? null;
}

async function roomOf(sql: Db, servicePoint: string): Promise<string | null> {
  return (await pointOf(sql, servicePoint))?.room ?? null;
}

export async function flowPoints(sql: Db): Promise<FlowPoint[]> {
  return sql<FlowPoint[]>`
    SELECT sp.code, sp.name, sp.room, sp.stage, (sp.paused_at IS NOT NULL) AS paused,
      (SELECT count(*)::int FROM queue_tickets t WHERE t.service_point = sp.code AND t.service_day = current_date AND t.status = 'waiting') AS waiting
    FROM service_points sp ORDER BY sp.sort_order, sp.code`;
}

/** Patients with an open OPD ticket today, for similar-name warnings across all stages. */
export async function activeNames(sql: Db): Promise<ActiveName[]> {
  const rows = await sql<{ patient_id: string; ticket_label: string; given_name: string; middle_names: string | null; family_name: string; point: string }[]>`
    SELECT t.patient_id, t.ticket_label, p.given_name, p.middle_names, p.family_name, COALESCE(sp.room, sp.name, t.service_point) AS point
    FROM queue_tickets t JOIN patients p ON p.id = t.patient_id LEFT JOIN service_points sp ON sp.code = t.service_point
    WHERE t.service_day = current_date AND t.status IN ('waiting','called','in_service')`;
  return rows.map((r) => ({
    patientId: r.patient_id,
    ticketLabel: r.ticket_label,
    name: nameOf(r),
    displayName: displayName(r.given_name, r.middle_names, r.family_name),
    where: r.point,
  }));
}

async function today(sql: Db, servicePoint: string): Promise<TicketRow[]> {
  return sql.unsafe<TicketRow[]>(`${TICKET_SELECT} WHERE t.service_point = $1 AND t.service_day = current_date ${LINE_ORDER}`, [servicePoint]);
}

export async function getQueue(s: Session, servicePoint: string): Promise<FlowQueueView> {
  assertCan(s, 'queue.call');
  const sql = db();
  const [rows, ctx, median, point, points, active] = await Promise.all([
    today(sql, servicePoint),
    getMatchContext(sql),
    medianServiceMinutes(sql, servicePoint),
    pointOf(sql, servicePoint),
    flowPoints(sql),
    activeNames(sql),
  ]);
  const now = new Date();
  const waiting = rows.filter((r) => r.status === 'waiting');
  const staff = (r: TicketRow) => toStaffTicket(r, now, active, ctx);
  const target = point?.wait_target_min ?? DEFAULT_WAIT_TARGET_MIN;
  return {
    servicePoint,
    name: point?.name ?? servicePoint,
    room: point?.room ?? null,
    stage: point?.stage ?? null,
    paused: point?.paused_at ? { at: isoReq(point.paused_at), reason: point.pause_reason } : null,
    medianServiceMinutes: median,
    panel: stagePanel(
      rows.map((r) => ({ status: r.status as TicketState, arrivedAt: r.stage_arrived_at ?? r.created_at, calledAt: r.called_at, startedAt: r.started_at, closedAt: r.closed_at })),
      now,
      target,
    ),
    waiting: waiting.map((r, place) => ({
      ...toStaffTicket(r, now, active, ctx, median === null ? null : Math.round(place * median)),
      similarNameWaiting: waiting.some((o) => o.id !== r.id && o.patient_id !== r.patient_id && nameSimilarity(nameOf(r), nameOf(o), ctx) >= SIMILAR_NAME_MIN),
    })),
    called: rows.filter((r) => r.status === 'called').map(staff),
    inService: rows.filter((r) => r.status === 'in_service').map(staff),
    missed: rows.filter((r) => r.status === 'missed').map(staff),
    points,
    displayMode: point?.display_mode ?? 'ticket_only',
    displayNamesHidden: similarNamesShown(rows, ctx),
  };
}

export async function nextTicketNo(tx: Db, servicePoint: string): Promise<number> {
  const [{ next }] = await tx<{ next: number }[]>`
    SELECT COALESCE(max(ticket_no), 0) + 1 AS next FROM queue_tickets WHERE service_point = ${servicePoint} AND service_day = current_date`;
  return next;
}

export async function createTicket(
  s: Session,
  servicePoint: string,
  input: CreateTicketInput,
  preset?: { ticketLabel: string },
): Promise<QueueTicket> {
  assertCan(s, 'queue.call');
  const sql = db();
  const [p] = await sql<{ id: string }[]>`SELECT id FROM patients WHERE id = ${input.patientId}`;
  if (!p) notFound('Patient not found.');
  const id = await sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtext(${`queue:${servicePoint}`}))`;
    const [open] = await tx<{ id: string }[]>`
      SELECT id FROM queue_tickets WHERE service_point = ${servicePoint} AND service_day = current_date AND patient_id = ${input.patientId}
        AND status IN ('waiting','called','in_service','missed')`;
    if (open) throw new HttpError(409, 'conflict', 'This patient already has a ticket at this service point.');
    const presetNo = preset ? Number(preset.ticketLabel.replace(/\D/g, '')) || null : null;
    const next = await nextTicketNo(tx, servicePoint);
    const no = presetNo && presetNo >= next ? presetNo : next;
    const label = preset?.ticketLabel ?? `A${String(no).padStart(3, '0')}`;
    const [t] = await tx<{ id: string; ticket_no: number }[]>`
      INSERT INTO queue_tickets (service_point, ticket_no, ticket_label, patient_id, created_by, queue_pos, stage_arrived_at)
      VALUES (${servicePoint}, ${no}, ${label}, ${input.patientId}, ${s.userId}, ${no}, now())
      RETURNING id, ticket_no`;
    await writeAudit(tx, {
      actor: { userId: s.userId, role: s.role, requestId: s.requestId },
      action: 'queue.ticket_create',
      entityType: 'queue_ticket',
      entityId: t.id,
      patientId: input.patientId,
      details: { servicePoint, ticketNo: t.ticket_no },
    });
    await markAppointmentArrived(tx, s, input.patientId, servicePoint, t.id);
    return t.id;
  });
  const rows = await sql.unsafe<TicketRow[]>(`${TICKET_SELECT} WHERE t.id = $1`, [id]);
  return toTicket(rows[0]);
}

export function announcementFor(label: string, room: string | null): string {
  return `Ticket ${label}${room ? `, ${room}` : ''}`;
}

function similarFor(next: TicketRow, others: TicketRow[], ctx: MatchContext) {
  return others
    .filter((o) => o.patient_id !== next.patient_id)
    .map((o) => ({ o, sim: nameSimilarity(nameOf(next), nameOf(o), ctx) }))
    .filter((x) => x.sim >= SIMILAR_NAME_MIN)
    .sort((a, b) => b.sim - a.sim);
}

export function assertNotPaused(point: PointRow | null, verb = 'call patients'): void {
  if (point?.paused_at) throw new HttpError(409, 'invalid_state', `This service point is paused. Resume it to ${verb}.`);
}

/**
 * Calls by full name plus birth year, and asks for a second identifier on arrival when a similar name is waiting.
 * SKIP LOCKED means two staff pressing "Call next" together always get different tickets.
 */
export async function callNext(s: Session, servicePoint: string, opts: { ticketId?: string; reason?: string } = {}): Promise<CallNextOutput & { ticket: StaffTicket | null }> {
  assertCan(s, 'queue.call');
  const sql = db();
  const ctx = await getMatchContext(sql);
  const point = await pointOf(sql, servicePoint);
  assertNotPaused(point);
  return sql.begin(async (tx) => {
    const [next] = opts.ticketId
      ? await tx.unsafe<TicketRow[]>(`${TICKET_SELECT} WHERE t.id = $1 AND t.service_point = $2 FOR UPDATE OF t`, [opts.ticketId, servicePoint])
      : await tx.unsafe<TicketRow[]>(
          `${TICKET_SELECT} WHERE t.service_point = $1 AND t.service_day = current_date AND t.status = 'waiting' ${LINE_ORDER} LIMIT 1 FOR UPDATE OF t SKIP LOCKED`,
          [servicePoint],
        );
    if (opts.ticketId && !next) notFound('Ticket not found.');
    if (!next) return { ticket: null, callScript: null, announcement: null, similarWaiting: [], secondIdentifierRequired: false };
    if (next.status !== 'waiting') throw new HttpError(409, 'invalid_state', `This ticket is ${next.status.replace('_', ' ')}.`);
    const [u] = await tx<{ called_at: Date; last_called_at: Date }[]>`
      UPDATE queue_tickets SET status = 'called', called_at = COALESCE(called_at, now()), last_called_at = now(),
        announce_count = announce_count + 1, called_by = ${s.userId}, skip_reason = COALESCE(${opts.reason ?? null}, skip_reason)
      WHERE id = ${next.id} RETURNING called_at, last_called_at`;
    const others = await tx.unsafe<TicketRow[]>(
      `${TICKET_SELECT} WHERE t.service_point = $1 AND t.service_day = current_date AND t.status IN ('waiting','called','in_service') AND t.id <> $2`,
      [servicePoint, next.id],
    );
    const similar = similarFor(next, others, ctx);
    await writeAudit(tx, {
      actor: { userId: s.userId, role: s.role, requestId: s.requestId },
      action: opts.reason ? 'queue.skip' : 'queue.call',
      entityType: 'queue_ticket',
      entityId: next.id,
      patientId: next.patient_id,
      details: {
        servicePoint,
        ticketNo: next.ticket_no,
        ticketLabel: next.ticket_label,
        similarWaiting: similar.length,
        ...(opts.reason ? { reason: opts.reason } : {}),
      },
    });
    const year = birthYear(next);
    const called: TicketRow = { ...next, status: 'called', called_at: u.called_at, last_called_at: u.last_called_at, announce_count: next.announce_count + 1, last_check: null };
    const room = point?.room ?? (await roomOf(tx, servicePoint));
    return {
      ticket: toStaffTicket(called, new Date(), await activeNames(tx), ctx),
      callScript: `Call: ${nameOf(next)}${year ? `, born ${year}` : ''}, ticket ${next.ticket_label}${room ? `, ${room}` : ''}`,
      announcement: announcementFor(next.ticket_label, room),
      similarWaiting: similar.map((x) => ({
        ticketId: x.o.id,
        ticketNo: x.o.ticket_no,
        ticketLabel: x.o.ticket_label,
        displayName: displayName(x.o.given_name, x.o.middle_names, x.o.family_name),
        similarity: Math.round(x.sim * 100) / 100,
      })),
      secondIdentifierRequired: similar.length > 0,
    };
  });
}

export async function closeTicket(s: Session, ticketId: string, as: 'served' | 'no_show'): Promise<QueueTicket> {
  assertCan(s, 'queue.call');
  const sql = db();
  await sql.begin(async (tx) => {
    const [t] = await tx<{ status: TicketStatus; patient_id: string; service_point: string; ticket_no: number; visit_id: string | null }[]>`
      SELECT status, patient_id, service_point, ticket_no, visit_id FROM queue_tickets WHERE id = ${ticketId} FOR UPDATE`;
    if (!t) notFound('Ticket not found.');
    if (t.visit_id) throw new HttpError(409, 'invalid_state', 'This ticket is part of an outpatient visit. Send it to the next stage or close the visit instead.');
    const allowed = as === 'served' ? ['called', 'in_service'] : ['waiting', 'called', 'missed'];
    if (!allowed.includes(t.status)) throw new HttpError(409, 'invalid_state', `This ticket is ${t.status.replace('_', ' ')}.`);
    await tx`UPDATE queue_tickets SET status = ${as}, closed_at = now(), closed_by = ${s.userId} WHERE id = ${ticketId}`;
    await writeAudit(tx, {
      actor: { userId: s.userId, role: s.role, requestId: s.requestId },
      action: as === 'served' ? 'queue.served' : 'queue.no_show',
      entityType: 'queue_ticket',
      entityId: ticketId,
      patientId: t.patient_id,
      details: { servicePoint: t.service_point, ticketNo: t.ticket_no },
    });
  });
  const rows = await sql.unsafe<TicketRow[]>(`${TICKET_SELECT} WHERE t.id = $1`, [ticketId]);
  return toTicket(rows[0]);
}

export async function listServicePoints(s: Session): Promise<ServicePointList> {
  assertCan(s, 'queue.call');
  return db()<{ code: string; name: string; waiting: number }[]>`
    SELECT sp.code, sp.name,
      (SELECT count(*)::int FROM queue_tickets t WHERE t.service_point = sp.code AND t.service_day = current_date AND t.status = 'waiting') AS waiting
    FROM service_points sp ORDER BY sp.sort_order, sp.code`;
}


/** True when any two different patients waiting or called here have similar names. */
function similarNamesShown(rows: TicketRow[], ctx: MatchContext): boolean {
  const shown = rows.filter((r) => r.status === 'waiting' || r.status === 'called' || r.status === 'in_service');
  for (let i = 0; i < shown.length; i++) {
    for (let j = i + 1; j < shown.length; j++) {
      if (shown[i].patient_id !== shown[j].patient_id && nameSimilarity(nameOf(shown[i]), nameOf(shown[j]), ctx) >= SIMILAR_NAME_MIN) return true;
    }
  }
  return false;
}

export interface DisplayCall {
  key: string;
  label: string;
  text: string;
  room: string | null;
}

export interface DisplayView {
  title: string;
  combined: boolean;
  paused: boolean;
  namesHidden: boolean;
  nowCalling: DisplayCall[];
  next: { label: string; text: string; room: string | null }[];
}

/**
 * Public waiting-room data only: ticket labels, rooms and, when the point allows it and no similar names are present,
 * first name plus surname initial. "OPD" combines every stage point for one shared waiting area.
 */
export async function getDisplay(s: Session, code: string): Promise<DisplayView> {
  assertCan(s, 'queue.call');
  const sql = db();
  const combined = code === 'OPD';
  const points = combined
    ? await sql<PointRow[]>`SELECT code, name, room, stage, wait_target_min, paused_at, pause_reason, display_mode FROM service_points WHERE stage IS NOT NULL`
    : [await pointOf(sql, code)].filter((p): p is PointRow => !!p);
  if (points.length === 0) notFound('Service point not found.');
  const codes = points.map((p) => p.code);
  const rows = await sql.unsafe<TicketRow[]>(
    `${TICKET_SELECT} WHERE t.service_point = ANY($1::text[]) AND t.service_day = current_date AND t.status IN ('waiting','called','in_service') ${LINE_ORDER}`,
    [codes],
  );
  const ctx = await getMatchContext(sql);
  const hidden = new Map(points.map((p) => [p.code, similarNamesShown(rows.filter((r) => r.service_point === p.code), ctx)]));
  const modeOf = new Map(points.map((p) => [p.code, p.display_mode]));
  const text = (r: TicketRow) =>
    publicTicketText(r.ticket_label, r.given_name, r.family_name, modeOf.get(r.service_point) ?? 'ticket_only', hidden.get(r.service_point) ?? true);
  const called = rows
    .filter((r) => r.status === 'called')
    .sort((a, b) => (b.last_called_at?.getTime() ?? 0) - (a.last_called_at?.getTime() ?? 0));
  const single = points[0];
  return {
    title: combined ? 'Outpatients' : (single.room ?? single.name),
    combined,
    paused: !combined && single.paused_at !== null,
    namesHidden: [...hidden.values()].some(Boolean),
    nowCalling: called.map((r) => ({ key: `${r.id}:${r.last_called_at?.getTime() ?? 0}`, label: r.ticket_label, text: text(r), room: r.room })),
    next: rows
      .filter((r) => r.status === 'waiting')
      .slice(0, combined ? 12 : 8)
      .map((r) => ({ label: r.ticket_label, text: text(r), room: combined ? (r.stage ? STAGE_LABEL[r.stage] : r.room) : null })),
  };
}
