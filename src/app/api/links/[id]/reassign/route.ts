import { IdParams, ReassignLinkInput } from '@/lib/contracts';
import { guard } from '@/lib/rbac';
import { handle, json, parseBody, parseParams } from '@/lib/http/route';
import { reassignLink } from '@/lib/services/links';

export const POST = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const s = await guard('link.undo');
  const { id } = await parseParams(ctx.params, IdParams);
  const input = await parseBody(req, ReassignLinkInput);
  return json(await reassignLink(s, id, input));
});
