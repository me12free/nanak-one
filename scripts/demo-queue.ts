import { checkEnvOrExit } from '../src/lib/env';
import { closeDb, db } from '../src/lib/db/client';
import { hashPassword } from '../src/lib/auth/password';
import type { Session } from '../src/lib/auth/types';
import type { OpdPriority, OpdStage } from '../src/lib/contracts';
import { callNext } from '../src/lib/services/queues';
import {
  advanceVisit,
  cancelVisit,
  confirmArrival,
  leftWithoutBeingSeen,
  notHere,
  startVisit,
} from '../src/lib/services/visits';

/*
 * Today's outpatient activity across every stage, made through the visit services (so audit, positions and rules are real),
 * then spread over the last few hours so waiting times look like a working morning. Idempotent: patients who already
 * have a visit today are skipped, and a second run adds nothing.
 */

type Leg = { stage: OpdStage; point?: string };
type End = 'waiting' | 'called' | 'in_service' | 'recalled' | 'missed' | 'left' | 'cancelled' | 'done';
interface Plan {
  mrn?: string;
  path: Leg[];
  end: End;
  priority?: OpdPriority;
  /** Minutes the patient has been waiting at the last stage (for open tickets). */
  wait: number;
}

const FULL: Leg[] = [
  { stage: 'registration' },
  { stage: 'triage' },
  { stage: 'consultation', point: 'CONSULT-2' },
  { stage: 'lab' },
  { stage: 'consultation' },
  { stage: 'pharmacy' },
];
const to = (...legs: Leg[]): Leg[] => [{ stage: 'registration' }, ...legs];

const PLANS: Plan[] = [
  { path: FULL, end: 'done', wait: 0 },
  { path: to({ stage: 'triage' }, { stage: 'consultation', point: 'CONSULT-1' }, { stage: 'pharmacy' }), end: 'done', wait: 0 },
  { path: to({ stage: 'triage' }, { stage: 'consultation', point: 'CONSULT-3' }, { stage: 'pharmacy' }), end: 'done', wait: 0 },
  { mrn: 'DEMO-001227', path: to({ stage: 'triage' }, { stage: 'consultation', point: 'CONSULT-1' }, { stage: 'lab' }), end: 'waiting', wait: 14 },
  { mrn: 'DEMO-001228', path: to({ stage: 'triage' }, { stage: 'consultation', point: 'CONSULT-2' }, { stage: 'pharmacy' }), end: 'waiting', wait: 9 },
  { path: to({ stage: 'triage' }, { stage: 'consultation', point: 'CONSULT-2' }, { stage: 'lab' }), end: 'in_service', wait: 22 },
  { path: to({ stage: 'triage' }, { stage: 'consultation', point: 'CONSULT-2' }, { stage: 'lab' }, { stage: 'consultation' }), end: 'waiting', wait: 6 },
  { mrn: 'DEMO-000802', path: to({ stage: 'triage' }, { stage: 'consultation', point: 'CONSULT-2' }), end: 'waiting', wait: 27 },
  { path: to({ stage: 'triage' }, { stage: 'consultation', point: 'CONSULT-1' }), end: 'called', wait: 31 },
  { mrn: 'DEMO-000408', path: to({ stage: 'triage' }, { stage: 'consultation', point: 'CONSULT-1' }), end: 'waiting', wait: 18 },
  { path: to({ stage: 'triage' }, { stage: 'consultation', point: 'CONSULT-3' }), end: 'left', wait: 48 },
  { path: to({ stage: 'triage' }, { stage: 'consultation', point: 'CONSULT-3' }), end: 'waiting', wait: 12 },
  { mrn: 'DEMO-000801', path: to({ stage: 'triage' }), end: 'waiting', wait: 38 },
  { mrn: 'DEMO-000407', path: to({ stage: 'triage' }), end: 'waiting', wait: 24 },
  { path: to({ stage: 'triage' }), end: 'recalled', wait: 20 },
  { path: to({ stage: 'triage' }), end: 'missed', wait: 41 },
  { path: to({ stage: 'triage' }), end: 'waiting', priority: 'elderly', wait: 4 },
  { path: to({ stage: 'triage' }), end: 'in_service', wait: 16 },
  { mrn: 'DEMO-001223', path: to(), end: 'waiting', wait: 11 },
  { mrn: 'DEMO-001224', path: to(), end: 'waiting', wait: 7 },
  { path: to(), end: 'waiting', priority: 'disability', wait: 3 },
  { path: to(), end: 'called', wait: 13 },
  { path: to(), end: 'cancelled', wait: 0 },
];

async function session(username: string): Promise<Session> {
  const [u] = await db()<{ id: string; role: Session['role']; display_name: string }[]>`
    SELECT id, role, display_name FROM users WHERE username = ${username}`;
  if (!u) throw new Error(`Demo user ${username} is missing; run the seed first.`);
  return { sessionId: 'demo', userId: u.id, username, displayName: u.display_name, role: u.role, mustChangePassword: false, expiresAt: new Date(Date.now() + 600_000), requestId: 'demo-queue', ip: null };
}

async function ensurePharmacist(password: string): Promise<void> {
  const [exists] = await db()<{ id: string }[]>`SELECT id FROM users WHERE username = 'pharmacist.demo'`;
  if (exists) return;
  const hash = await hashPassword(password);
  await db()`
    INSERT INTO users (username, display_name, role, password_hash)
    VALUES ('pharmacist.demo', 'Pharmacist Demo', 'pharmacist', ${hash}) ON CONFLICT (username) DO NOTHING`;
  console.info('Created pharmacist.demo.');
}

/** Stands in for the desk identity check (name and date of birth, photo on file) before a stage starts. */
async function deskCheck(s: Session, patientId: string): Promise<string> {
  const [v] = await db()<{ id: string }[]>`
    INSERT INTO verification_events (patient_id, user_id, context, entry, plan, steps, passes, required_passes, result, valid_until)
    VALUES (${patientId}, ${s.userId}, 'queue_call', 'queue', ${db().json({ source: 'demo-queue' })},
            ${db().json([{ method: 'name_dob', ok: true }, { method: 'photo', ok: true }])}, 2, 2, 'verified', now() + interval '10 minutes')
    RETURNING id`;
  return v.id;
}

const STAFF: Record<OpdStage, string> = {
  registration: 'clerk.demo',
  triage: 'nurse.demo',
  consultation: 'doctor.demo',
  lab: 'lab.demo',
  pharmacy: 'pharmacist.demo',
};

async function pickPatients(n: number): Promise<string[]> {
  const named = PLANS.flatMap((p) => (p.mrn ? [p.mrn] : []));
  const rows = await db()<{ mrn: string }[]>`
    SELECT p.mrn FROM patients p
    WHERE p.dob_precision = 'day' AND NOT p.is_temporary AND p.mrn <> ALL(${named}::text[])
      AND date_part('year', age(p.dob)) BETWEEN 18 AND 64
      AND NOT EXISTS (SELECT 1 FROM admissions a WHERE a.patient_id = p.id AND a.discharged_at IS NULL)
      AND NOT EXISTS (SELECT 1 FROM queue_tickets t WHERE t.patient_id = p.id AND t.service_day = current_date)
    ORDER BY p.mrn LIMIT ${n + 20}`;
  const elderly = await db()<{ mrn: string }[]>`
    SELECT p.mrn FROM patients p
    WHERE p.dob_precision = 'day' AND date_part('year', age(p.dob)) >= 65 AND p.mrn <> ALL(${named}::text[])
      AND NOT EXISTS (SELECT 1 FROM admissions a WHERE a.patient_id = p.id AND a.discharged_at IS NULL)
      AND NOT EXISTS (SELECT 1 FROM queue_tickets t WHERE t.patient_id = p.id AND t.service_day = current_date)
    ORDER BY p.mrn LIMIT 1`;
  return [...elderly.map((r) => r.mrn), ...rows.map((r) => r.mrn)];
}

interface Made {
  visitId: string;
  plan: Plan;
}

async function run(plan: Plan, patientId: string, s: Record<string, Session>): Promise<Made | null> {
  const clerk = s['clerk.demo'];
  const started = await startVisit(clerk, { patientId, priority: plan.priority ?? null }).catch((e: { status?: number }) => {
    if (e.status === 409) return null;
    throw e;
  });
  if (!started) return null;
  let ticket = started.ticket;
  for (let i = 0; i < plan.path.length; i++) {
    const leg = plan.path[i];
    const last = i === plan.path.length - 1;
    const who = s[STAFF[leg.stage]];
    if (last && plan.end === 'waiting') break;
    if (last && plan.end === 'cancelled') {
      await cancelVisit(clerk, started.visitId, 'Patient registered for the wrong clinic, rebooked');
      break;
    }
    if (last && plan.end === 'left') {
      await leftWithoutBeingSeen(who, ticket.id, 'Left the waiting area after a long wait');
      break;
    }
    await callNext(who, ticket.servicePoint, { ticketId: ticket.id });
    if (last && plan.end === 'called') break;
    if (last && (plan.end === 'recalled' || plan.end === 'missed')) {
      const times = plan.end === 'missed' ? 3 : 1;
      for (let k = 0; k < times; k++) {
        await notHere(who, ticket.id);
        if (k < times - 1) await callNext(who, ticket.servicePoint, { ticketId: ticket.id });
      }
      break;
    }
    await confirmArrival(who, ticket.id, await deskCheck(who, patientId));
    if (last && plan.end === 'in_service') break;
    const next = plan.path[i + 1];
    const out = await advanceVisit(who, ticket.id, next ? { to: next.stage, ...(next.point ? { servicePoint: next.point } : {}) } : { to: 'done' });
    ticket = out.ticket;
  }
  return { visitId: started.visitId, plan };
}

/** Moves the made-up timeline back from now: each stage gets a wait and a service time; the open stage keeps the planned wait. */
async function backdate(m: Made, index: number): Promise<void> {
  const sql = db();
  const tickets = await sql<{ id: string; status: string; called_at: Date | null; started_at: Date | null; closed_at: Date | null; missed_at: Date | null }[]>`
    SELECT id, status, called_at, started_at, closed_at, missed_at FROM queue_tickets WHERE visit_id = ${m.visitId} ORDER BY created_at, ticket_no`;
  const dur = (k: number, lo: number, hi: number) => lo + ((index * 7 + k * 13) % (hi - lo + 1));
  type Times = { arrived: number; called: number | null; started: number | null; closed: number | null; missed: number | null };
  const plan: Times[] = [];
  let t = 0;
  tickets.forEach((tk, k) => {
    const open = tk.status === 'waiting' || tk.status === 'called' || tk.status === 'in_service' || tk.status === 'missed';
    const wait = open || tk.status === 'left' ? m.plan.wait : dur(k, 3, 26);
    const arrived = t;
    const called = tk.called_at ? arrived + Math.min(wait, open ? Math.max(1, wait - 3) : wait) : null;
    const started = tk.started_at && called !== null ? called + 1 : null;
    const service = dur(k, 4, 14);
    const closed = tk.closed_at ? (started ?? called ?? arrived + wait) + (tk.status === 'served' ? service : 0) : null;
    const missed = tk.missed_at && called !== null ? called + 6 : null;
    plan.push({ arrived, called, started, closed, missed });
    t = closed ?? t;
  });
  const lastEvent = Math.max(...plan.map((p) => Math.max(p.arrived, p.called ?? 0, p.started ?? 0, p.closed ?? 0, p.missed ?? 0)));
  const lastTicket = tickets[tickets.length - 1];
  const lastOpen = !!lastTicket && ['waiting', 'called', 'in_service', 'missed'].includes(lastTicket.status);
  const span = lastOpen ? plan[plan.length - 1].arrived + m.plan.wait : lastEvent;
  const anchorMs = Date.now() - (2 + (index % 5) * 2) * 60_000;
  const midnight = new Date();
  midnight.setHours(0, 5, 0, 0);
  const origin = Math.max(midnight.getTime(), anchorMs - Math.max(span, 0) * 60_000);
  const at = (min: number | null) => (min === null ? null : new Date(Math.min(origin + min * 60_000, Date.now() - 60_000)));
  for (let k = 0; k < tickets.length; k++) {
    const p = plan[k];
    await sql`
      UPDATE queue_tickets SET created_at = ${at(p.arrived)}, stage_arrived_at = ${at(p.arrived)}, called_at = ${at(p.called)},
        last_called_at = ${at(p.called)}, started_at = ${at(p.started)}, closed_at = ${at(p.closed)}, missed_at = ${at(p.missed)}
      WHERE id = ${tickets[k].id}`;
  }
  const end = plan.length ? at(plan[plan.length - 1].closed) : null;
  await sql`
    UPDATE opd_visits SET created_at = ${at(0)}, ended_at = CASE WHEN status = 'active' THEN NULL ELSE COALESCE(${end}::timestamptz, ended_at) END
    WHERE id = ${m.visitId}`;
}

async function main() {
  const env = checkEnvOrExit();
  const sql = db();
  const [{ n: points }] = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM service_points WHERE stage IS NOT NULL`;
  if (points < 7) throw new Error('The outpatient stage points are missing; run npm run db:migrate first.');
  await ensurePharmacist(env.seedUserPassword);
  const sessions: Record<string, Session> = {};
  for (const u of Object.values(STAFF)) sessions[u] = await session(u);

  const [{ n: today }] = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM opd_visits WHERE service_day = current_date`;
  if (today >= PLANS.length) {
    console.info(JSON.stringify({ created: 0, skipped: PLANS.length, note: 'Today already has outpatient activity.' }));
    return;
  }
  const spare = await pickPatients(PLANS.length);
  const made: Made[] = [];
  let skipped = 0;
  for (const plan of PLANS) {
    const mrn = plan.mrn ?? (plan.priority === 'elderly' ? spare.shift() : spare.splice(1, 1)[0]);
    if (!mrn) continue;
    const [p] = await sql<{ id: string }[]>`SELECT id FROM patients WHERE mrn = ${mrn}`;
    if (!p) continue;
    const [already] = await sql<{ id: string }[]>`SELECT id FROM opd_visits WHERE patient_id = ${p.id} AND service_day = current_date`;
    if (already) {
      skipped += 1;
      continue;
    }
    const m = await run(plan, p.id, sessions);
    if (m) made.push(m);
    else skipped += 1;
  }
  for (let i = 0; i < made.length; i++) await backdate(made[i], i);
  const byStage = await sql<{ stage: string; status: string; n: number }[]>`
    SELECT stage, status, count(*)::int AS n FROM opd_visits WHERE service_day = current_date GROUP BY 1, 2 ORDER BY 1, 2`;
  console.info(JSON.stringify({ created: made.length, skipped, today: byStage }));
}

main()
  .then(() => closeDb())
  .catch(async (err: unknown) => {
    const e = err as { name?: string; message?: string; status?: number };
    console.error(`demo:queue failed: ${e?.name ?? 'Error'} ${e?.status ?? ''} ${e?.message ?? ''}`);
    await closeDb();
    process.exit(1);
  });
