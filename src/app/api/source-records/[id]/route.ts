import { IdParams } from '@/lib/contracts';
import { guard } from '@/lib/rbac';
import { handle, json, parseParams } from '@/lib/http/route';
import { getSourceRecord } from '@/lib/services/records';

export const GET = handle(async (_req, ctx: { params: Promise<{ id: string }> }) => {
  const s = await guard(['summary.view', 'link.decide']);
  const { id } = await parseParams(ctx.params, IdParams);
  return json(await getSourceRecord(s, id));
});
