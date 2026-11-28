import { IdParams, ConfirmLinkInput } from '@/lib/contracts';
import { guard } from '@/lib/rbac';
import { handle, json, parseBody, parseParams } from '@/lib/http/route';
import { confirmLink } from '@/lib/services/links';

export const POST = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const s = await guard('link.decide');
  const { id } = await parseParams(ctx.params, IdParams);
  const input = await parseBody(req, ConfirmLinkInput);
  return json(await confirmLink(s, id, input));
});
