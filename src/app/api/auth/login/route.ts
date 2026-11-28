import { LoginInput } from '@/lib/contracts';
import { handle, json, parseBody } from '@/lib/http/route';
import { requestMeta, setSessionCookie } from '@/lib/auth/session';
import { login } from '@/lib/services/auth';

// Public by design: this is where a session is created.
export const POST = handle(async (req) => {
  const input = await parseBody(req, LoginInput, 4096);
  const meta = await requestMeta();
  const { user, token, expiresAt } = await login(input, meta);
  await setSessionCookie(token, expiresAt);
  return json({ user });
}, { retryStaleTypes: true });
