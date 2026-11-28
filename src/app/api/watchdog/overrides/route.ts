import { OverridesQuery } from '@/lib/contracts';
import { guard } from '@/lib/rbac';
import { handle, json, parseQuery } from '@/lib/http/route';
import { listOverrides } from '@/lib/services/watchdog';

export const GET = handle(async (req) => {
  const s = await guard('watchdog.review');
  return json(await listOverrides(s, parseQuery(req, OverridesQuery)));
});
