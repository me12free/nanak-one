import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Session } from '@/lib/auth/types';
import { closeDb, db } from '@/lib/db/client';
import { callNext, getQueue } from '@/lib/services/queues';
import { getImpact } from '@/lib/services/impact';

// Runs against a seeded database (npm run test:db). Adds served history on an earlier day for OPD-GENERAL.
let clerk: Session;
let admin: Session;

async function sessionFor(username: string): Promise<Session> {
  const [u] = await db()<{ id: string; role: Session['role']; display_name: string }[]>`SELECT id, role, display_name FROM users WHERE username = ${username}`;
  return { sessionId: 'test', userId: u.id, username, displayName: u.display_name, role: u.role, mustChangePassword: false, expiresAt: new Date(Date.now() + 3600_000), requestId: 'it-queue', ip: null };
}

beforeAll(async () => {
  clerk = await sessionFor('clerk.demo');
  admin = await sessionFor('admin.demo');
  const [p] = await db()<{ id: string }[]>`SELECT id FROM patients ORDER BY mrn LIMIT 1`;
  const day = new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10);
  for (let i = 0; i < 3; i++) {
    await db()`
      INSERT INTO queue_tickets (service_point, service_day, ticket_no, ticket_label, patient_id, status, called_at, closed_at)
      VALUES ('OPD-GENERAL', ${day}::date, ${900 + i}, ${`H${900 + i}`}, ${p.id}, 'served',
              ${day}::date + interval '9 hours', ${day}::date + interval '9 hours 10 minutes')
      ON CONFLICT (service_point, service_day, ticket_no) DO NOTHING`;
  }
});

afterAll(async () => {
  await closeDb();
});

describe('queue estimate and room', () => {
  it('estimates the wait from the median service time and names the room', async () => {
    const q = await getQueue(clerk, 'OPD-GENERAL');
    expect(q.room).toBe('Room 2');
    expect(q.medianServiceMinutes).toBe(10);
    if (q.waiting.length > 1) {
      expect(q.waiting[0].estimatedWaitMinutes).toBe(0);
      expect(q.waiting[1].estimatedWaitMinutes).toBe(10);
    }
  });

  it('announces ticket and room only, never the name', async () => {
    const out = await callNext(clerk, 'OPD-GENERAL');
    if (!out.ticket) return;
    expect(out.announcement).toBe(`Ticket ${out.ticket.ticketLabel}, Room 2`);
    const family = out.ticket.patient.displayName.split(',')[0];
    expect(out.announcement!.toUpperCase()).not.toContain(family.toUpperCase());
  });
});

describe('ward first-time check rate', () => {
  it('reports every ward with ward-level counts only', async () => {
    const out = await getImpact(admin, {} as Parameters<typeof getImpact>[1]);
    expect(out.wardChecksToday.length).toBeGreaterThanOrEqual(3);
    for (const w of out.wardChecksToday) {
      expect(Object.keys(w).sort()).toEqual(['checks', 'firstTime', 'firstTimeCheckRate', 'wardId', 'wardName']);
      expect(w.firstTime).toBeLessThanOrEqual(w.checks);
      if (w.firstTimeCheckRate !== null) expect(w.firstTimeCheckRate).toBeGreaterThanOrEqual(0);
    }
  });
});
