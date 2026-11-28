import { IdParams } from '@/lib/contracts';
import { guard } from '@/lib/rbac';
import { handle, json, parseParams } from '@/lib/http/route';
import { patientStay } from '@/lib/services/patientFlow';

export const GET = handle(async (_req, ctx: { params: Promise<{ id: string }> }) => {
  const s = await guard('summary.view');
  const { id } = await parseParams(ctx.params, IdParams);
  return json(await patientStay(s, id));
});
