import { IdParams, IdProfileInput } from '@/lib/contracts';
import { guard } from '@/lib/rbac';
import { handle, json, parseBody, parseParams } from '@/lib/http/route';
import { updateIdProfile } from '@/lib/services/identity';

export const PUT = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const s = await guard('identity.profile.edit');
  const { id } = await parseParams(ctx.params, IdParams);
  const input = await parseBody(req, IdProfileInput);
  return json(await updateIdProfile(s, id, input));
});
