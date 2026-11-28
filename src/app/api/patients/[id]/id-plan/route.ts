import { IdParams, IdPlanQuery } from '@/lib/contracts';
import { guard } from '@/lib/rbac';
import { handle, json, parseParams, parseQuery } from '@/lib/http/route';
import { getIdPlan } from '@/lib/services/identity';

export const GET = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const s = await guard('identity.verify');
  const { id } = await parseParams(ctx.params, IdParams);
  const { context } = parseQuery(req, IdPlanQuery);
  return json(await getIdPlan(s, id, context));
});
