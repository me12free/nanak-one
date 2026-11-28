import { IdParams } from '@/lib/contracts';
import { guard } from '@/lib/rbac';
import { handle, json, parseParams } from '@/lib/http/route';
import { getDuplicate } from '@/lib/services/duplicates';

export const GET = handle(async (_req, ctx: { params: Promise<{ id: string }> }) => {
  const s = await guard('duplicate.decide');
  const { id } = await parseParams(ctx.params, IdParams);
  return json(await getDuplicate(s, id));
});
