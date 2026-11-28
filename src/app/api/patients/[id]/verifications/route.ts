import { IdParams, VerificationInput } from '@/lib/contracts';
import { guard } from '@/lib/rbac';
import { handle, json, parseBody, parseParams } from '@/lib/http/route';
import { submitVerification } from '@/lib/services/identity';

export const POST = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const s = await guard('identity.verify');
  const { id } = await parseParams(ctx.params, IdParams);
  const input = await parseBody(req, VerificationInput);
  return json(await submitVerification(s, id, input), 201);
});
