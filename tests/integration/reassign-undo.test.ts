import { afterAll, describe, expect, it } from 'vitest';
import type { Session } from '@/lib/auth/types';
import { closeDb, db } from '@/lib/db/client';
import { listFlags } from '@/lib/services/consistency';
import { reassignLink } from '@/lib/services/links';

// Runs against a seeded database (npm run test:db). Moves one record to the better-fit patient and back again.
afterAll(async () => {
  await closeDb();
});

describe('undo after reassign', () => {
  it('moving the record back reopens the flag the move had resolved, and audits it', async () => {
    const [u] = await db()<{ id: string; role: Session['role']; display_name: string }[]>`SELECT id, role, display_name FROM users WHERE username = 'clerk.demo'`;
    const clerk: Session = { sessionId: 'test', userId: u.id, username: 'clerk.demo', displayName: u.display_name, role: u.role, mustChangePassword: false, expiresAt: new Date(Date.now() + 3600_000), requestId: 'it-reassign', ip: null };
    const flags: Awaited<ReturnType<typeof listFlags>>['items'] = [];
    let cursor: string | undefined;
    for (let i = 0; i < 20; i++) {
      const page = await listFlags(clerk, { status: 'open', cursor });
      flags.push(...page.items);
      if (!page.nextCursor) break;
      cursor = page.nextCursor;
    }
    const flag = flags.find((f) => f.reassign);
    expect(flag, 'seed has an open flag with a better-fit patient').toBeTruthy();
    const r = flag!.reassign!;

    const moved = await reassignLink(clerk, r.linkId, { toPatientId: r.toPatientId, reason: 'Integration test move', expectedVersion: r.linkVersion });
    const [after] = await db()<{ status: string }[]>`SELECT status FROM consistency_flags WHERE id = ${flag!.id}`;
    expect(after.status).toBe('resolved');

    const [back] = await db()<{ version: number }[]>`SELECT version FROM record_links WHERE id = ${moved.confirmedLinkId}`;
    await reassignLink(clerk, moved.confirmedLinkId, { toPatientId: moved.fromPatientId, reason: 'Undone straight after reassigning', expectedVersion: back.version });
    const [reopened] = await db()<{ status: string; resolved_at: Date | null }[]>`SELECT status, resolved_at FROM consistency_flags WHERE id = ${flag!.id}`;
    expect(reopened).toMatchObject({ status: 'open', resolved_at: null });
    const [a] = await db()<{ n: number }[]>`SELECT count(*)::int AS n FROM audit_log WHERE action = 'flag.reopen' AND entity_id = ${flag!.id}`;
    expect(a.n).toBe(1);
  });
});
