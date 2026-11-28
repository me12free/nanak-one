import { FlagResolveInput, IdParams } from '@/lib/contracts';
import { guard } from '@/lib/rbac';
import { handle, json, parseBody, parseParams } from '@/lib/http/route';
import { resolveFlag } from '@/lib/services/consistency';

export const POST = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const s = await guard('flag.resolve');
  const { id } = await parseParams(ctx.params, IdParams);
  const input = await parseBody(req, FlagResolveInput);
  return json(await resolveFlag(s, id, input, 'false_alarm'));
});
