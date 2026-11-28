import { IdParams, OrderCheckInput } from '@/lib/contracts';
import { guard } from '@/lib/rbac';
import { handle, json, parseBody, parseParams } from '@/lib/http/route';
import { checkOrder } from '@/lib/services/orders';

export const POST = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const s = await guard(['order.act.medication', 'order.act.lab', 'order.act.imaging']);
  const { id } = await parseParams(ctx.params, IdParams);
  const input = await parseBody(req, OrderCheckInput);
  return json(await checkOrder(s, id, input));
});
