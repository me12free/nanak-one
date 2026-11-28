import { IdParams } from '@/lib/contracts';
import { guard } from '@/lib/rbac';
import { handle, json, parseBody, parseParams } from '@/lib/http/route';
import { DischargeInput, dischargeAdmission } from '@/lib/services/patientFlow';

export const POST = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const s = await guard('admission.discharge');
  const { id } = await parseParams(ctx.params, IdParams);
  const input = await parseBody(req, DischargeInput);
  return json(await dischargeAdmission(s, id, input));
});
