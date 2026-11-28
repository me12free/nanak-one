import { db } from '@/lib/db/client';
import { handle, json } from '@/lib/http/route';

// Public liveness probe for the container healthcheck; reveals nothing beyond ok.
export const GET = handle(async () => {
  try {
    await db()`SELECT 1`;
    return json({ ok: true });
  } catch {
    return json({ ok: false }, 503);
  }
});
