import { guard } from '@/lib/rbac';
import { handle, json } from '@/lib/http/route';
import { me } from '@/lib/services/auth';

export const GET = handle(async () => {
  const s = await guard('session');
  return json(await me(s));
});
