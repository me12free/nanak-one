import { ServicePointParams } from '@/lib/contracts';
import { guard } from '@/lib/rbac';
import { handle, json, parseParams } from '@/lib/http/route';
import { expectedToday } from '@/lib/services/patientFlow';

export const GET = handle(async (_req, ctx: { params: Promise<{ servicePoint: string }> }) => {
  const s = await guard('queue.call');
  const { servicePoint } = await parseParams(ctx.params, ServicePointParams);
  return json(await expectedToday(s, servicePoint));
});
