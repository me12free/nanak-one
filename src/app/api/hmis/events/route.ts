import { HmisEventInput } from '@/lib/contracts';
import { HttpError } from '@/lib/http/errors';
import { handle, json } from '@/lib/http/route';
import { guardHmisHook, handleHmisEvent } from '@/lib/services/hmis';

const MAX_BYTES = 256 * 1024;

// Service to service: no user session or browser Origin; the HMAC signature over the raw body is the credential.
export const POST = handle(async (req) => {
  const raw = await req.text();
  if (Buffer.byteLength(raw) > MAX_BYTES) throw new HttpError(413, 'payload_too_large');
  guardHmisHook(req, raw);
  if (!(req.headers.get('content-type') ?? '').toLowerCase().startsWith('application/json')) throw new HttpError(415, 'unsupported_media_type');
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    throw new HttpError(400, 'validation_error', 'Body is not valid JSON.');
  }
  const parsed = HmisEventInput.safeParse(body);
  if (!parsed.success)
    throw new HttpError(400, 'validation_error', 'Some fields are missing or invalid.', {
      fields: parsed.error.issues.map((i) => ({ path: i.path.join('.'), code: i.code })),
    });
  return json(await handleHmisEvent(parsed.data));
});
