import { ServicePointParams } from '@/lib/contracts';
import { guard } from '@/lib/rbac';
import { handle, json, parseParams } from '@/lib/http/route';
import { getQueue } from '@/lib/services/queues';

export const GET = handle(async (_req, ctx: { params: Promise<{ servicePoint: string }> }) => {
  const s = await guard('queue.call');
  const { servicePoint } = await parseParams(ctx.params, ServicePointParams);
  return json(await getQueue(s, servicePoint));
});
