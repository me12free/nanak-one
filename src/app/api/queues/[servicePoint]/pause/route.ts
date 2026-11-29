import { PauseInput, ServicePointParams } from '@/lib/contracts';
import { guard } from '@/lib/rbac';
import { handle, json, parseBody, parseParams } from '@/lib/http/route';
import { pausePoint } from '@/lib/services/visits';

export const POST = handle(async (req, ctx: { params: Promise<{ servicePoint: string }> }) => {
  const s = await guard('queue.call');
  const { servicePoint } = await parseParams(ctx.params, ServicePointParams);
  const input = await parseBody(req, PauseInput);
  return json(await pausePoint(s, servicePoint, input));
});
