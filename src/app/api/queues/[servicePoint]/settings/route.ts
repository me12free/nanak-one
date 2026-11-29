import { QueueSettingsInput, ServicePointParams } from '@/lib/contracts';
import { guard } from '@/lib/rbac';
import { handle, json, parseBody, parseParams } from '@/lib/http/route';
import { setWaitTarget } from '@/lib/services/visits';

export const POST = handle(async (req, ctx: { params: Promise<{ servicePoint: string }> }) => {
  const s = await guard('queue.call');
  const { servicePoint } = await parseParams(ctx.params, ServicePointParams);
  const input = await parseBody(req, QueueSettingsInput);
  return json(await setWaitTarget(s, servicePoint, input.waitTargetMinutes));
});
