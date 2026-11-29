import { OptionalReasonInput, IdParams } from '@/lib/contracts';
import { guard } from '@/lib/rbac';
import { handle, json, parseBody, parseParams } from '@/lib/http/route';
import { leftWithoutBeingSeen } from '@/lib/services/visits';

export const POST = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const s = await guard('queue.call');
  const { id } = await parseParams(ctx.params, IdParams);
  const input = await parseBody(req, OptionalReasonInput);
  return json(await leftWithoutBeingSeen(s, id, input.reason));
});
