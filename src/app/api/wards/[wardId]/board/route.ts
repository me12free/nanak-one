import { WardParams } from '@/lib/contracts';
import { guard } from '@/lib/rbac';
import { handle, json, parseParams } from '@/lib/http/route';
import { getWardBoard } from '@/lib/services/wards';

export const GET = handle(async (_req, ctx: { params: Promise<{ wardId: string }> }) => {
  const s = await guard('ward.view');
  const { wardId } = await parseParams(ctx.params, WardParams);
  return json(await getWardBoard(s, wardId));
});
