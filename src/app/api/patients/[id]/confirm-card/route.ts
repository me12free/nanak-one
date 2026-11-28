import { IdParams } from '@/lib/contracts';
import { guard } from '@/lib/rbac';
import { handle, json, parseParams } from '@/lib/http/route';
import { getConfirmCard } from '@/lib/services/patientConfirm';

export const GET = handle(async (_req, ctx: { params: Promise<{ id: string }> }) => {
  const s = await guard('identity.verify');
  const { id } = await parseParams(ctx.params, IdParams);
  return json(await getConfirmCard(s, id));
});
