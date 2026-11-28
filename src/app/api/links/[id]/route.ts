import { IdParams } from '@/lib/contracts';
import { guard } from '@/lib/rbac';
import { handle, json, parseParams } from '@/lib/http/route';
import { getLink } from '@/lib/services/links';

export const GET = handle(async (_req, ctx: { params: Promise<{ id: string }> }) => {
  const s = await guard('link.decide');
  const { id } = await parseParams(ctx.params, IdParams);
  return json(await getLink(s, id));
});
