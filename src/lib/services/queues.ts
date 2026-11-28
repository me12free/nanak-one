import type { CallNextOutput, CreateTicketInput, ServicePointList, DobPrecision, QueueTicket, QueueView, TicketStatus } from '@/lib/contracts';
import type { Session } from '@/lib/auth/types';
import { db, type Db } from '@/lib/db/client';
import { writeAudit } from '@/lib/audit';
import { assertCan } from '@/lib/rbac/guard';
import { HttpError } from '@/lib/http/errors';
import { nameSimilarity } from '@/lib/matching';
import { markAppointmentArrived } from './patientFlow';
import { displayName, fullName, getMatchContext, iso, isoReq, mrnTail, notFound } from './_shared';

export const SIMILAR_NAME_MIN = 0.8;

interface TicketRow {
  id: string;
  service_point: string;
  ticket_no: number;
  ticket_label: string;
  status: TicketStatus;
  created_at: Date;
  called_at: Date | null;
  closed_at: Date | null;
  patient_id: string;
  mrn: string;
  given_name: string;
  middle_names: string | null;
  family_name: string;
  dob: string | null;
  dob_precision: DobPrecision;
}

const SELECT = `
  SELECT t.id, t.service_point, t.ticket_no, t.ticket_label, t.status, t.created_at, t.called_at, t.closed_at,
         p.id AS patient_id, p.mrn, p.given_name, p.middle_names, p.family_name, p.dob::text AS dob, p.dob_precision
  FROM queue_tickets t JOIN patients p ON p.id = t.patient_id`;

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

const SERVICE_HISTORY_DAYS = 7;

/** Median minutes from call to close over the last week at this service point; null when there is no history yet. */
async function medianServiceMinutes(sql: Db, servicePoint: string): Promise<number | null> {
  const [r] = await sql<{ m: number | null }[]>`
    SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM closed_at - called_at) / 60) AS m
    FROM queue_tickets
    WHERE service_point = ${servicePoint} AND status = 'served' AND called_at IS NOT NULL AND closed_at > called_at
      AND service_day > current_date - ${SERVICE_HISTORY_DAYS}::int`;
  return r?.m === null || r?.m === undefined ? null : Math.round(Number(r.m) * 10) / 10;
}

async function roomOf(sql: Db, servicePoint: string): Promise<string | null> {
  const [r] = await sql<{ room: string | null }[]>`SELECT room FROM service_points WHERE code = ${servicePoint}`;
  return r?.room ?? null;
}

const nameOf = (r: TicketRow) => fullName(r.given_name, r.middle_names, r.family_name);

async function today(sql: Db, servicePoint: string): Promise<TicketRow[]> {
  return sql.unsafe<TicketRow[]>(`${SELECT} WHERE t.service_point = $1 AND t.service_day = current_date ORDER BY t.ticket_no`, [servicePoint]);
}

export async function getQueue(s: Session, servicePoint: string): Promise<QueueView> {
  assertCan(s, 'queue.call');
  const sql = db();
  const [rows, ctx, median, room] = await Promise.all([today(sql, servicePoint), getMatchContext(sql), medianServiceMinutes(sql, servicePoint), roomOf(sql, servicePoint)]);
  const waiting = rows.filter((r) => r.status === 'waiting');
  return {
    servicePoint,
    room,
    medianServiceMinutes: median,
    waiting: waiting.map((r, place) => ({
      ...toTicket(r, median === null ? null : Math.round(place * median)),
      similarNameWaiting: waiting.some((o) => o.id !== r.id && o.patient_id !== r.patient_id && nameSimilarity(nameOf(r), nameOf(o), ctx) >= SIMILAR_NAME_MIN),
    })),
    called: rows.filter((r) => r.status === 'called').map(toTicket),
  };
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
        AND status IN ('waiting','called')`;
    if (open) throw new HttpError(409, 'conflict', 'This patient already has a ticket at this service point.');
    const presetNo = preset ? Number(preset.ticketLabel.replace(/\D/g, '')) || null : null;
    const [{ next }] = await tx<{ next: number }[]>`
      SELECT COALESCE(max(ticket_no), 0) + 1 AS next FROM queue_tickets WHERE service_point = ${servicePoint} AND service_day = current_date`;
    const no = presetNo && presetNo >= next ? presetNo : next;
    const label = preset?.ticketLabel ?? `A${String(no).padStart(3, '0')}`;
    const [t] = await tx<{ id: string; ticket_no: number }[]>`
      INSERT INTO queue_tickets (service_point, ticket_no, ticket_label, patient_id, created_by)
      VALUES (${servicePoint}, ${no}, ${label}, ${input.patientId}, ${s.userId})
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
  const rows = await sql.unsafe<TicketRow[]>(`${SELECT} WHERE t.id = $1`, [id]);
  return toTicket(rows[0]);
}

/** Calls by full name plus birth year, and asks for a second identifier on arrival when a similar name is waiting. */
export async function callNext(s: Session, servicePoint: string): Promise<CallNextOutput> {
  assertCan(s, 'queue.call');
  const sql = db();
  const ctx = await getMatchContext(sql);
  return sql.begin(async (tx) => {
    const [next] = await tx.unsafe<TicketRow[]>(
      `${SELECT} WHERE t.service_point = $1 AND t.service_day = current_date AND t.status = 'waiting' ORDER BY t.ticket_no LIMIT 1 FOR UPDATE OF t SKIP LOCKED`,
      [servicePoint],
    );
    if (!next) return { ticket: null, callScript: null, announcement: null, similarWaiting: [], secondIdentifierRequired: false };
    await tx`UPDATE queue_tickets SET status = 'called', called_at = now(), called_by = ${s.userId} WHERE id = ${next.id}`;
    const others = await tx.unsafe<TicketRow[]>(
      `${SELECT} WHERE t.service_point = $1 AND t.service_day = current_date AND t.status IN ('waiting','called') AND t.id <> $2`,
      [servicePoint, next.id],
    );
    const similar = others
      .filter((o) => o.patient_id !== next.patient_id)
      .map((o) => ({ o, sim: nameSimilarity(nameOf(next), nameOf(o), ctx) }))
      .filter((x) => x.sim >= SIMILAR_NAME_MIN)
      .sort((a, b) => b.sim - a.sim);
    await writeAudit(tx, {
      actor: { userId: s.userId, role: s.role, requestId: s.requestId },
      action: 'queue.call',
      entityType: 'queue_ticket',
      entityId: next.id,
      patientId: next.patient_id,
      details: { servicePoint, ticketNo: next.ticket_no, ticketLabel: next.ticket_label, similarWaiting: similar.length },
    });
    const year = birthYear(next);
    const called = { ...next, status: 'called' as const, called_at: new Date() };
    const room = await roomOf(tx, servicePoint);
    return {
      ticket: toTicket(called),
      callScript: `Call: ${nameOf(next)}${year ? `, born ${year}` : ''}, ticket ${next.ticket_label}${room ? `, ${room}` : ''}`,
      announcement: `Ticket ${next.ticket_label}${room ? `, ${room}` : ''}`,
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
    const [t] = await tx<{ status: TicketStatus; patient_id: string; service_point: string; ticket_no: number }[]>`
      SELECT status, patient_id, service_point, ticket_no FROM queue_tickets WHERE id = ${ticketId} FOR UPDATE`;
    if (!t) notFound('Ticket not found.');
    const allowed = as === 'served' ? ['called'] : ['waiting', 'called'];
    if (!allowed.includes(t.status)) throw new HttpError(409, 'invalid_state', `This ticket is ${t.status}.`);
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
  const rows = await sql.unsafe<TicketRow[]>(`${SELECT} WHERE t.id = $1`, [ticketId]);
  return toTicket(rows[0]);
}

export async function listServicePoints(s: Session): Promise<ServicePointList> {
  assertCan(s, 'queue.call');
  return db()<{ code: string; name: string; waiting: number }[]>`
    SELECT sp.code, sp.name,
      (SELECT count(*)::int FROM queue_tickets t WHERE t.service_point = sp.code AND t.service_day = current_date AND t.status = 'waiting') AS waiting
    FROM service_points sp ORDER BY sp.code`;
}
