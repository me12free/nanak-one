import { CreateUserInput } from '@/lib/contracts';
import { guard } from '@/lib/rbac';
import { handle, json, parseBody } from '@/lib/http/route';
import { createUser, listUsers } from '@/lib/services/users';

export const GET = handle(async () => {
  const s = await guard('users.manage');
  return json(await listUsers(s));
});

export const POST = handle(async (req) => {
  const s = await guard('users.manage');
  const input = await parseBody(req, CreateUserInput);
  return json(await createUser(s, input), 201);
});
