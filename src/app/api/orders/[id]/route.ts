import { IdParams } from '@/lib/contracts';
import { guard } from '@/lib/rbac';
import { handle, json, parseParams } from '@/lib/http/route';
import { getOrder } from '@/lib/services/orders';

export const GET = handle(async (_req, ctx: { params: Promise<{ id: string }> }) => {
  const s = await guard('order.view');
  const { id } = await parseParams(ctx.params, IdParams);
  return json(await getOrder(s, id));
});
