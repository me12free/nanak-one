import { guard } from '@/lib/rbac';
import { handle, json } from '@/lib/http/route';
import { HttpError } from '@/lib/http/errors';
import { db } from '@/lib/db/client';
import { readOutbox, smsAdapter } from '@/lib/sms';

/** Demo only: the sending staff member's own recent messages, when SMS delivery is the on-screen outbox. */
export const GET = handle(async () => {
  const s = await guard('identity.verify');
  if (!smsAdapter().showsMessages) throw new HttpError(404, 'not_found');
  return json({ messages: await readOutbox(db(), s.userId) });
});
