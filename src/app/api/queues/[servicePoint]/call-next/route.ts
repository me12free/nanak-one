import { EmptyInput, ServicePointParams } from '@/lib/contracts';
import { guard } from '@/lib/rbac';
import { handle, json, parseBody, parseParams } from '@/lib/http/route';
import { callNext } from '@/lib/services/queues';

export const POST = handle(async (req, ctx: { params: Promise<{ servicePoint: string }> }) => {
  const s = await guard('queue.call');
  const { servicePoint } = await parseParams(ctx.params, ServicePointParams);
  await parseBody(req, EmptyInput);
  return json(await callNext(s, servicePoint));
});
