import { ImpactQuery } from '@/lib/contracts';
import { guard } from '@/lib/rbac';
import { handle, json, parseQuery } from '@/lib/http/route';
import { getImpact } from '@/lib/services/impact';

export const GET = handle(async (req) => {
  const s = await guard('impact.view');
  return json(await getImpact(s, parseQuery(req, ImpactQuery)));
});
