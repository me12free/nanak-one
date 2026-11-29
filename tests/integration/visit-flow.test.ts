import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Session } from '@/lib/auth/types';
import { closeDb, db, ownerDb } from '@/lib/db/client';
import { callNext, createTicket, getDisplay, getQueue } from '@/lib/services/queues';
import {
  advanceVisit,
  cancelVisit,
  confirmArrival,
  flowStats,
  identityFailed,
  leftWithoutBeingSeen,
  listVisits,
  notHere,
  pausePoint,
  recallTicket,
  returnToQueue,
  setDisplayMode,
  setPriority,
  skipToTicket,
  startVisit,
  transferTicket,
} from '@/lib/services/visits';

// Runs against a seeded database (npm run test:db). Uses patients with no ticket today and removes every row it made.
const TEST_POINT = 'ZZ-FLOWTEST';
let clerk: Session;
let auditor: Session;
let nurse: Session;
let pool: { id: string; age: number | null; sex: string }[] = [];
const made = { visits: new Set<string>(), patients: new Set<string>(), checks: new Set<string>() };

async function sessionFor(username: string): Promise<Session> {
  const [u] = await db()<{ id: string; role: Session['role']; display_name: string }[]>`SELECT id, role, display_name FROM users WHERE username = ${username}`;
  return { sessionId: 'test', userId: u.id, username, displayName: u.display_name, role: u.role, mustChangePassword: false, expiresAt: new Date(Date.now() + 3600_000), requestId: 'it-visit-flow', ip: null };
}

function adult(): string {
  const i = pool.findIndex((p) => p.age !== null && p.age >= 18 && p.age < 65);
  const [p] = pool.splice(i, 1);
  made.patients.add(p.id);
  return p.id;
}

async function passedCheck(patientId: string): Promise<string> {
  const [v] = await db()<{ id: string }[]>`
    INSERT INTO verification_events (patient_id, user_id, context, entry, plan, steps, passes, required_passes, result, valid_until)
    VALUES (${patientId}, ${clerk.userId}, 'queue_call', 'queue', '{}'::jsonb, '[]'::jsonb, 2, 2, 'verified', now() + interval '10 minutes')
    RETURNING id`;
  made.checks.add(v.id);
  return v.id;
}

async function start(patientId: string, priority: Parameters<typeof startVisit>[1]['priority'] = null) {
  const out = await startVisit(clerk, { patientId, priority });
  made.visits.add(out.visitId);
  return out;
}

/** Calls this ticket (not the head of the shared queue), confirms identity, so it can be sent on. */
async function callAndConfirm(ticketId: string, patientId: string) {
  await skipToTicket(clerk, ticketId, 'Integration test call');
  return confirmArrival(clerk, ticketId, await passedCheck(patientId));
}

beforeAll(async () => {
  clerk = await sessionFor('clerk.demo');
  auditor = await sessionFor('auditor.demo');
  nurse = await sessionFor('nurse.demo');
  pool = await db()<{ id: string; age: number | null; sex: string }[]>`
    SELECT p.id, CASE WHEN p.dob_precision = 'unknown' THEN NULL ELSE date_part('year', age(p.dob))::int END AS age, p.sex::text AS sex
    FROM patients p
    WHERE NOT EXISTS (SELECT 1 FROM queue_tickets t WHERE t.patient_id = p.id AND t.service_day = current_date)
      AND NOT EXISTS (SELECT 1 FROM opd_visits v WHERE v.patient_id = p.id AND v.service_day >= current_date - 1)
      AND p.mrn NOT IN ('DEMO-000801','DEMO-000802','DEMO-000301','DEMO-000302','DEMO-001227','DEMO-001228','DEMO-000407','DEMO-000408')
    ORDER BY p.mrn DESC LIMIT 60`;
  await ownerDb()`INSERT INTO service_points (code, name, room) VALUES (${TEST_POINT}, 'Flow test point', 'Test room') ON CONFLICT (code) DO NOTHING`;
});

afterAll(async () => {
  const o = ownerDb();
  const visits = [...made.visits];
  const patients = [...made.patients];
  await o`UPDATE queue_tickets SET from_ticket_id = NULL WHERE visit_id = ANY(${visits}::uuid[]) OR service_point = ${TEST_POINT}`;
  await o`DELETE FROM queue_tickets WHERE visit_id = ANY(${visits}::uuid[]) OR service_point = ${TEST_POINT}`;
  await o`DELETE FROM opd_visits WHERE id = ANY(${visits}::uuid[])`;
  await o`DELETE FROM consistency_flags WHERE code = 'QUEUE_WRONG_PERSON' AND patient_id = ANY(${patients}::uuid[])`;
  await o`DELETE FROM verification_events WHERE id = ANY(${[...made.checks]}::uuid[])`;
  await o`DELETE FROM service_points WHERE code = ${TEST_POINT}`;
  await closeDb();
});

describe('visit start and duplicates', () => {
  it('opens one visit with a ticket at registration, and refuses a second active visit the same day', async () => {
    const pid = adult();
    const { ticket } = await start(pid);
    expect(ticket.servicePoint).toBe('REG');
    expect(ticket.stage).toBe('registration');
    expect(ticket.ticketLabel).toMatch(/^A\d{3,4}$/);
    expect(ticket.status).toBe('waiting');
    await expect(startVisit(clerk, { patientId: pid })).rejects.toMatchObject({ status: 409 });
  });
});

describe('full OPD path', () => {
  it('keeps the same ticket label from registration to pharmacy and records every stage', async () => {
    const pid = adult();
    const { visitId, ticket } = await start(pid);
    const label = ticket.ticketLabel;
    await callAndConfirm(ticket.id, pid);
    let t = (await advanceVisit(clerk, ticket.id, { to: 'triage' })).ticket;
    expect(t.servicePoint).toBe('TRIAGE');
    await callAndConfirm(t.id, pid);
    t = (await advanceVisit(clerk, t.id, { to: 'consultation', servicePoint: 'CONSULT-2' })).ticket;
    expect(t.servicePoint).toBe('CONSULT-2');
    await callAndConfirm(t.id, pid);
    t = (await advanceVisit(clerk, t.id, { to: 'lab' })).ticket;
    expect(t.servicePoint).toBe('LAB');
    await callAndConfirm(t.id, pid);
    t = (await advanceVisit(clerk, t.id, { to: 'consultation' })).ticket;
    expect(t.servicePoint).toBe('CONSULT-2');
    expect(t.fromStage).toBe('lab');
    expect(t.nextAction).toMatch(/Back from the lab/);
    await callAndConfirm(t.id, pid);
    t = (await advanceVisit(clerk, t.id, { to: 'pharmacy' })).ticket;
    expect(t.servicePoint).toBe('PHARMACY');
    await callAndConfirm(t.id, pid);
    const done = await advanceVisit(clerk, t.id, { to: 'done' });
    expect(done.message).toMatch(/complete/);

    const visits = await listVisits(clerk, {});
    const v = visits.visits.find((x) => x.id === visitId)!;
    expect(v.status).toBe('completed');
    expect(v.stage).toBe('done');
    expect(v.history.map((h) => h.stage)).toEqual(['registration', 'triage', 'consultation', 'lab', 'consultation', 'pharmacy']);
    expect(v.history.every((h) => h.status === 'served' && h.startedAt && h.closedAt)).toBe(true);
    const labels = await db()<{ ticket_label: string }[]>`SELECT DISTINCT ticket_label FROM queue_tickets WHERE visit_id = ${visitId}`;
    expect(labels.map((l) => l.ticket_label)).toEqual([label]);
    const audits = await db()<{ action: string }[]>`SELECT action FROM audit_log WHERE entity_id = ${visitId} ORDER BY id`;
    expect(audits.map((a) => a.action)).toEqual(['visit.start', 'visit.advance', 'visit.advance', 'visit.advance', 'visit.advance', 'visit.advance', 'visit.complete']);
  });

  it('refuses to send a patient on before the identity check', async () => {
    const pid = adult();
    const { ticket } = await start(pid);
    await skipToTicket(clerk, ticket.id, 'Integration test call');
    await expect(advanceVisit(clerk, ticket.id, { to: 'triage' })).rejects.toMatchObject({ status: 409 });
  });

  it('accepts only a passed check made after the call', async () => {
    const pid = adult();
    const { ticket } = await start(pid);
    const early = await passedCheck(pid);
    await db()`UPDATE verification_events SET created_at = now() - interval '1 hour' WHERE id = ${early}`;
    await skipToTicket(clerk, ticket.id, 'Integration test call');
    await expect(confirmArrival(clerk, ticket.id, early)).rejects.toMatchObject({ status: 428 });
  });

  it('allows a stage out of order only with a reason', async () => {
    const pid = adult();
    const { ticket } = await start(pid);
    await callAndConfirm(ticket.id, pid);
    await expect(advanceVisit(clerk, ticket.id, { to: 'pharmacy' })).rejects.toMatchObject({ status: 422 });
    const out = await advanceVisit(clerk, ticket.id, { to: 'pharmacy', reason: 'Repeat prescription only, seen last week' });
    expect(out.ticket.servicePoint).toBe('PHARMACY');
    expect(out.ticket.arrivalReason).toMatch(/Repeat prescription/);
  });
});

describe('edge cases at the desk', () => {
  it('"Not here" moves the ticket 3 places down, and the third time marks it missed; Return to queue brings it back', async () => {
    const tickets = [];
    for (let i = 0; i < 5; i++) tickets.push((await start(adult())).ticket);
    const target = tickets[0];
    await skipToTicket(clerk, target.id, 'Integration test call');
    const r = await recallTicket(clerk, target.id);
    expect(r.ticket.announceCount).toBe(2);
    expect(r.announcement).toMatch(new RegExp(`^Ticket ${target.ticketLabel}`));

    const first = await notHere(clerk, target.id);
    expect(first.ticket.status).toBe('waiting');
    expect(first.ticket.recallCount).toBe(1);
    const line = (await getQueue(clerk, 'REG')).waiting.map((w) => w.id);
    const idx = line.indexOf(target.id);
    expect(idx).toBe(Math.min(3, line.length - 1));

    await skipToTicket(clerk, target.id, 'Integration test call');
    expect((await notHere(clerk, target.id)).ticket.recallCount).toBe(2);
    await skipToTicket(clerk, target.id, 'Integration test call');
    const third = await notHere(clerk, target.id);
    expect(third.ticket.status).toBe('missed');
    expect(third.ticket.missedAt).not.toBeNull();
    expect((await getQueue(clerk, 'REG')).missed.map((m) => m.id)).toContain(target.id);

    const back = await returnToQueue(clerk, target.id);
    expect(back.ticket.status).toBe('waiting');
    expect(back.ticket.recallCount).toBe(0);
    await expect(returnToQueue(clerk, target.id)).rejects.toMatchObject({ status: 409 });
  });

  it('wrong person: identity fails, the ticket returns to Called, is re-announced and a flag is raised', async () => {
    const pid = adult();
    const { ticket } = await start(pid);
    await skipToTicket(clerk, ticket.id, 'Integration test call');
    const out = await identityFailed(clerk, ticket.id);
    expect(out.ticket.status).toBe('called');
    expect(out.ticket.identityFailCount).toBe(1);
    expect(out.announcement).toMatch(new RegExp(`^Ticket ${ticket.ticketLabel}, Registration desk$`));
    expect(out.flagId).toBeTruthy();
    const [f] = await db()<{ code: string; status: string; touchpoint: string }[]>`SELECT code, status, touchpoint FROM consistency_flags WHERE id = ${out.flagId!}`;
    expect(f).toMatchObject({ code: 'QUEUE_WRONG_PERSON', status: 'open', touchpoint: 'registration' });
    const ok = await confirmArrival(clerk, ticket.id, await passedCheck(pid));
    expect(ok.ticket.status).toBe('in_service');
  });

  it('priority jumps ahead of earlier normal tickets and must fit the age on file', async () => {
    const normal = (await start(adult())).ticket;
    const urgent = (await start(adult(), 'emergency')).ticket;
    const line = (await getQueue(clerk, 'REG')).waiting;
    const pos = (id: string) => line.findIndex((w) => w.id === id);
    expect(pos(urgent.id)).toBeLessThan(pos(normal.id));
    expect(line.find((w) => w.id === urgent.id)?.priority).toBe('emergency');
    await expect(startVisit(clerk, { patientId: adult(), priority: 'elderly' })).rejects.toMatchObject({ status: 422 });
    const set = await setPriority(clerk, normal.id, { priority: 'disability' });
    expect(set.ticket.priority).toBe('disability');
  });

  it('transfer to another room keeps the stage arrival time and needs a reason', async () => {
    const pid = adult();
    const { ticket } = await start(pid);
    await callAndConfirm(ticket.id, pid);
    const inConsult = (await advanceVisit(clerk, ticket.id, { to: 'triage' })).ticket;
    await callAndConfirm(inConsult.id, pid);
    const c1 = (await advanceVisit(clerk, inConsult.id, { to: 'consultation', servicePoint: 'CONSULT-1' })).ticket;
    const moved = await transferTicket(clerk, c1.id, { servicePoint: 'CONSULT-3', reason: 'Room 1 doctor called to theatre' });
    expect(moved.ticket.servicePoint).toBe('CONSULT-3');
    expect(moved.ticket.arrivedAt).toBe(c1.arrivedAt);
    const [old] = await db()<{ status: string }[]>`SELECT status FROM queue_tickets WHERE id = ${c1.id}`;
    expect(old.status).toBe('transferred');
  });

  it('records left without being seen with the time, and cancels a visit with a reason', async () => {
    const a = (await start(adult())).ticket;
    const left = await leftWithoutBeingSeen(clerk, a.id);
    expect(left.ticket.status).toBe('left');
    expect(left.ticket.closedAt).not.toBeNull();
    const [v] = await db()<{ status: string; ended_at: Date | null }[]>`SELECT status, ended_at FROM opd_visits WHERE id = ${a.visitId!}`;
    expect(v.status).toBe('left');
    expect(v.ended_at).not.toBeNull();

    const b = await start(adult());
    await cancelVisit(clerk, b.visitId, 'Registered in error, wrong clinic');
    const [t] = await db()<{ status: string }[]>`SELECT status FROM queue_tickets WHERE id = ${b.ticket.id}`;
    expect(t.status).toBe('cancelled');
    await expect(cancelVisit(clerk, b.visitId, 'Again')).rejects.toMatchObject({ status: 409 });
  });

  it('a visit from an earlier day cannot move on, and the patient can start a new visit today', async () => {
    const pid = adult();
    const { visitId, ticket } = await start(pid);
    await db()`UPDATE opd_visits SET service_day = current_date - 1 WHERE id = ${visitId}`;
    await expect(advanceVisit(clerk, ticket.id, { to: 'triage' })).rejects.toMatchObject({ status: 409 });
    await db()`UPDATE queue_tickets SET status = 'cancelled', closed_at = now() WHERE id = ${ticket.id}`;
    const again = await start(pid);
    expect(again.visitId).not.toBe(visitId);
  });
});

describe('service point controls and concurrency', () => {
  it('two staff pressing Call next together never get the same ticket', async () => {
    const a = adult();
    const b = adult();
    await createTicket(clerk, TEST_POINT, { patientId: a });
    await createTicket(clerk, TEST_POINT, { patientId: b });
    const [x, y] = await Promise.all([callNext(clerk, TEST_POINT), callNext(clerk, TEST_POINT)]);
    expect(x.ticket).not.toBeNull();
    expect(y.ticket).not.toBeNull();
    expect(x.ticket!.id).not.toBe(y.ticket!.id);
    const third = await callNext(clerk, TEST_POINT);
    expect(third.ticket).toBeNull();
  });

  it('a paused point refuses Call next until resumed', async () => {
    await createTicket(clerk, TEST_POINT, { patientId: adult() });
    await pausePoint(clerk, TEST_POINT, { paused: true, reason: 'Tea break' });
    expect((await getQueue(clerk, TEST_POINT)).paused?.reason).toBe('Tea break');
    await expect(callNext(clerk, TEST_POINT)).rejects.toMatchObject({ status: 409 });
    await pausePoint(clerk, TEST_POINT, { paused: false });
    expect((await callNext(clerk, TEST_POINT)).ticket).not.toBeNull();
  });
});

describe('time tracking', () => {
  it('reports per-stage waits, the live panel and hides names from the auditor', async () => {
    const q = await getQueue(clerk, 'REG');
    expect(q.panel.targetMin).toBeGreaterThan(0);
    expect(q.panel.waiting).toBe(q.waiting.length);
    const stats = await flowStats(clerk, { from: null, to: null });
    expect(stats.stages.map((s) => s.stage)).toEqual(['registration', 'triage', 'consultation', 'lab', 'pharmacy']);
    expect(stats.stages[0].medianWaitMin).not.toBeNull();
    expect(stats.visits).toBeGreaterThan(0);
    const audit = await listVisits(auditor, {});
    expect(audit.namesHidden).toBe(true);
    expect(audit.visits.every((v) => v.patient.displayName === 'Name hidden')).toBe(true);
  });
});

describe('public display mode', () => {
  it('shows first name and initial only when allowed, falls back to ticket only for similar names, and is clerk or admin only', async () => {
    await expect(setDisplayMode(nurse, TEST_POINT, 'ticket_first_name')).rejects.toMatchObject({ status: 403 });
    await setDisplayMode(clerk, TEST_POINT, 'ticket_first_name');
    const pid = adult();
    const t = await createTicket(clerk, TEST_POINT, { patientId: pid });
    let d = await getDisplay(clerk, TEST_POINT);
    const row = d.next.find((n) => n.label === t.ticketLabel)!;
    expect(row.text).toMatch(new RegExp(`^${t.ticketLabel}: [A-Z][a-z'-]+ [A-Z]\\.$`));
    const family = t.patient.displayName.split(',')[0];
    expect(row.text.toUpperCase()).not.toContain(family);

    const twins = await db()<{ id: string }[]>`SELECT id FROM patients WHERE mrn IN ('DEMO-000801','DEMO-000802')`;
    for (const tw of twins) await createTicket(clerk, TEST_POINT, { patientId: tw.id });
    d = await getDisplay(clerk, TEST_POINT);
    expect(d.namesHidden).toBe(true);
    expect(d.next.every((n) => n.text === n.label)).toBe(true);
    const q = await getQueue(clerk, TEST_POINT);
    expect(q.displayNamesHidden).toBe(true);
    const [a] = await db()<{ action: string }[]>`SELECT action FROM audit_log WHERE entity_id = ${TEST_POINT} AND action = 'queue.display_mode' ORDER BY id DESC LIMIT 1`;
    expect(a.action).toBe('queue.display_mode');
  });
});
