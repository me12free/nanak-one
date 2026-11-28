import { BreakGlassInput, IdParams } from '@/lib/contracts';
import { guard } from '@/lib/rbac';
import { handle, json, parseBody, parseParams } from '@/lib/http/route';
import { breakGlass } from '@/lib/services/wardScope';

export const POST = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const s = await guard('summary.view');
  const { id } = await parseParams(ctx.params, IdParams);
  const input = await parseBody(req, BreakGlassInput, 2048);
  return json(await breakGlass(s, id, input), 201);
});
