import { OrdersQuery } from '@/lib/contracts';
import { guard } from '@/lib/rbac';
import { handle, json, parseQuery } from '@/lib/http/route';
import { listOrders } from '@/lib/services/orders';

export const GET = handle(async (req) => {
  const s = await guard('order.view');
  return json(await listOrders(s, parseQuery(req, OrdersQuery)));
});
