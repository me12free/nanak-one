import { guard } from '@/lib/rbac';
import { assertMutationOrigin, handle, noContent } from '@/lib/http/route';
import { clearSessionCookie } from '@/lib/auth/session';
import { logout } from '@/lib/services/auth';

export const POST = handle(async (req) => {
  assertMutationOrigin(req);
  const s = await guard('session');
  await logout(s);
  await clearSessionCookie();
  return noContent();
});
