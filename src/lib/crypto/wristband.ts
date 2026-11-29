import { createHmac, timingSafeEqual } from 'node:crypto';

export const WRISTBAND_PREFIX = 'NO1';
// Chosen by measurement (scripts/scan-accuracy.ts): at a fixed print size, larger modules beat a wider built-in margin
// or higher correction. The printed label must still leave light space around the code.
export const WRISTBAND_QR = { errorCorrectionLevel: 'M', margin: 1 } as const;
const MRN_RE = /^[A-Z0-9-]{3,32}$/;
const MAC_RE = /^[A-Za-z0-9_-]{43}$/;
export const WRISTBAND_PAYLOAD_RE = /^NO1\.[A-Z0-9-]{3,32}\.[A-Za-z0-9_-]{43}$/;

/** The MAC binds the MRN to one issued band (its server-held serial), so a reprint revokes the old code. */
export function wristbandMac(key: Buffer, mrn: string, serial: string): Buffer {
  return createHmac('sha256', key).update(`${WRISTBAND_PREFIX}.${mrn}.${serial}`).digest();
}

export function wristbandPayload(key: Buffer, mrn: string, serial: string): string {
  if (!MRN_RE.test(mrn)) throw new Error('MRN cannot be encoded on a wristband');
  return `${WRISTBAND_PREFIX}.${mrn}.${wristbandMac(key, mrn, serial).toString('base64url')}`;
}

export function parseWristbandPayload(raw: string): { mrn: string; mac: Buffer } | null {
  if (typeof raw !== 'string' || raw.length > 100) return null;
  const s = raw.trim();
  if (!WRISTBAND_PAYLOAD_RE.test(s)) return null;
  const [, mrn, mac] = s.split('.');
  if (!MRN_RE.test(mrn) || !MAC_RE.test(mac)) return null;
  const buf = Buffer.from(mac, 'base64url');
  // Only the canonical encoding counts: otherwise the unused trailing bits give several spellings of one code.
  if (buf.length !== 32 || buf.toString('base64url') !== mac) return null;
  return { mrn, mac: buf };
}

export function macMatches(expected: Buffer, given: Buffer): boolean {
  return expected.length === given.length && timingSafeEqual(expected, given);
}
