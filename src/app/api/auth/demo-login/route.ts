import { DemoLoginInput } from '@/lib/contracts';
import { handle, json, parseBody } from '@/lib/http/route';
import { requestMeta, setSessionCookie } from '@/lib/auth/session';
import { assertDemoLoginEnabled, demoLogin } from '@/lib/services/auth';

// Public by design: it creates a session for a seeded demo account, and the service returns 404 unless SEED_DEMO is on.
export const POST = handle(async (req) => {
  assertDemoLoginEnabled();
  const input = await parseBody(req, DemoLoginInput, 1024);
  const meta = await requestMeta();
  const { user, token, expiresAt } = await demoLogin(input, meta);
  await setSessionCookie(token, expiresAt);
  return json({ user });
}, { retryStaleTypes: true });
