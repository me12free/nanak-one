import { PatientConfirmInput, VerificationParams } from '@/lib/contracts';
import { guard } from '@/lib/rbac';
import { handle, json, parseBody, parseParams } from '@/lib/http/route';
import { recordPatientConfirm } from '@/lib/services/patientConfirm';

export const POST = handle(async (req, ctx: { params: Promise<{ id: string; vid: string }> }) => {
  const s = await guard('identity.verify');
  const { id, vid } = await parseParams(ctx.params, VerificationParams);
  const input = await parseBody(req, PatientConfirmInput, 1024);
  return json(await recordPatientConfirm(s, id, vid, input), 201);
});
