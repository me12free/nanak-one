import { createHmac, hkdfSync } from 'node:crypto';
import { macMatches } from './wristband';

export const VISIT_PASS_PREFIX = 'NO1V';
export const VISIT_PASS_RE = /^NO1V\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{16}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Its own key, derived from the wristband key, so a visit pass MAC can never be replayed as a wristband MAC or the reverse. */
export function visitPassKey(wristbandKey: Buffer): Buffer {
  return Buffer.from(hkdfSync('sha256', wristbandKey, Buffer.alloc(0), 'visit-pass-v1', 32));
}

const idToB64 = (uuid: string) => Buffer.from(uuid.replace(/-/g, ''), 'hex').toString('base64url');
function b64ToId(b64: string): string | null {
  const hex = Buffer.from(b64, 'base64url').toString('hex');
  if (hex.length !== 32) return null;
  const id = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  return UUID_RE.test(id) ? id : null;
}

/** 96-bit truncated HMAC: short enough to read out or type, far beyond guessing within the rate limits. */
function mac(key: Buffer, visitId: string): Buffer {
  return createHmac('sha256', key).update(`${VISIT_PASS_PREFIX}.${visitId}`).digest().subarray(0, 12);
}

export function visitPassCode(key: Buffer, visitId: string): string {
  if (!UUID_RE.test(visitId)) throw new Error('not a visit id');
  return `${VISIT_PASS_PREFIX}.${idToB64(visitId)}.${mac(key, visitId).toString('base64url')}`;
}

/** Returns the ticket id only when the signature is valid; scanned text is never trusted otherwise. */
export function verifyVisitPass(key: Buffer, raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 80) return null;
  const s = raw.trim();
  if (!VISIT_PASS_RE.test(s)) return null;
  const [, idPart, macPart] = s.split('.');
  const visitId = b64ToId(idPart);
  if (!visitId) return null;
  return macMatches(mac(key, visitId), Buffer.from(macPart, 'base64url')) ? visitId : null;
}
