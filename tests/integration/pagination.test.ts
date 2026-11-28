import { afterAll, describe, expect, it } from 'vitest';
import type { Session } from '@/lib/auth/types';
import { closeDb, db } from '@/lib/db/client';
import { listLinkQueue } from '@/lib/services/links';

// Seeded rows share timestamps to the microsecond; paging must still return every open candidate exactly once.
afterAll(async () => {
  await closeDb();
});

describe('review queue paging', () => {
  it('walks every open candidate once', async () => {
    const [u] = await db()<{ id: string; role: Session['role']; display_name: string }[]>`SELECT id, role, display_name FROM users WHERE username = 'clerk.demo'`;
    const clerk: Session = { sessionId: 'test', userId: u.id, username: 'clerk.demo', displayName: u.display_name, role: u.role, mustChangePassword: false, expiresAt: new Date(Date.now() + 3600_000), requestId: 'it-page', ip: null };
    const [{ n }] = await db()<{ n: number }[]>`
      SELECT count(*)::int AS n FROM record_links l WHERE l.status = 'candidate'
        AND NOT EXISTS (SELECT 1 FROM record_links c WHERE c.source_record_id = l.source_record_id AND c.status = 'confirmed')`;
    const seen: string[] = [];
    let cursor: string | undefined;
    for (let i = 0; i < 100; i++) {
      const page = await listLinkQueue(clerk, { cursor } as Parameters<typeof listLinkQueue>[1]);
      seen.push(...page.items.map((x) => x.id));
      if (!page.nextCursor) break;
      cursor = page.nextCursor;
    }
    expect(new Set(seen).size).toBe(seen.length);
    expect(seen.length).toBe(n);
  });
});
