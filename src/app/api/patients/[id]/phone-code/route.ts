import { IdParams } from '@/lib/contracts';
import { guard } from '@/lib/rbac';
import { assertMutationOrigin, handle, json, parseParams } from '@/lib/http/route';
import { sendPhoneCode } from '@/lib/services/phoneCode';

export const POST = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const s = await guard('identity.verify');
  assertMutationOrigin(req);
  const { id } = await parseParams(ctx.params, IdParams);
  return json(await sendPhoneCode(s, id), 201);
});
