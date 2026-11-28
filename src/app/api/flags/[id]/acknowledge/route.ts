import { FlagAckInput, IdParams } from '@/lib/contracts';
import { guard } from '@/lib/rbac';
import { handle, json, parseBody, parseParams } from '@/lib/http/route';
import { acknowledgeFlag } from '@/lib/services/consistency';

export const POST = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const s = await guard('flag.view');
  const { id } = await parseParams(ctx.params, IdParams);
  const input = await parseBody(req, FlagAckInput);
  return json(await acknowledgeFlag(s, id, input));
});
