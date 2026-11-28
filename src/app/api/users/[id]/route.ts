import { IdParams, UpdateUserInput } from '@/lib/contracts';
import { guard } from '@/lib/rbac';
import { handle, json, parseBody, parseParams } from '@/lib/http/route';
import { updateUser } from '@/lib/services/users';

export const PATCH = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const s = await guard('users.manage');
  const { id } = await parseParams(ctx.params, IdParams);
  const input = await parseBody(req, UpdateUserInput);
  return json(await updateUser(s, id, input));
});
