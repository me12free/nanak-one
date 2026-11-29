import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes } from 'node:crypto';
import { env } from '@/lib/env';

const VERSION = 0x01;
export type FieldPurpose = 'phone' | 'national_id' | 'sha_number' | 'photo' | 'face' | 'sms' | 'birth_cert';
export type IdentifierKind = 'phone' | 'national_id' | 'sha_number';

let phoneCodeKeyCache: Buffer | undefined;
/** Separate HMAC key for one-time SMS codes, so a code hash can never be compared with any other stored value. */
export function phoneCodeKey(): Buffer {
  phoneCodeKeyCache ??= Buffer.from(hkdfSync('sha256', env().dataEncKey, Buffer.alloc(0), 'phone-code-v1', 32));
  return phoneCodeKeyCache;
}

let photoKeyCache: Buffer | undefined;
let faceKeyCache: Buffer | undefined;
function keyFor(purpose: FieldPurpose): Buffer {
  if (purpose === 'photo') {
    photoKeyCache ??= Buffer.from(hkdfSync('sha256', env().dataEncKey, Buffer.alloc(0), 'photo-v1', 32));
    return photoKeyCache;
  }
  if (purpose === 'face') {
    faceKeyCache ??= Buffer.from(hkdfSync('sha256', env().dataEncKey, Buffer.alloc(0), 'face-template-v1', 32));
    return faceKeyCache;
  }
  return env().dataEncKey;
}

/** 0x01 || iv(12) || tag(16) || ct. The purpose is bound as AAD so ciphertexts cannot be moved between columns. */
export function encrypt(plain: string | Buffer, purpose: FieldPurpose): Buffer {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', keyFor(purpose), iv);
  cipher.setAAD(Buffer.from(purpose));
  const ct = Buffer.concat([cipher.update(typeof plain === 'string' ? Buffer.from(plain, 'utf8') : plain), cipher.final()]);
  return Buffer.concat([Buffer.from([VERSION]), iv, cipher.getAuthTag(), ct]);
}

export function decrypt(blob: Buffer | Uint8Array, purpose: FieldPurpose): Buffer {
  const b = Buffer.from(blob);
  if (b.length < 29 || b[0] !== VERSION) throw new Error('unsupported ciphertext');
  const decipher = createDecipheriv('aes-256-gcm', keyFor(purpose), b.subarray(1, 13));
  decipher.setAAD(Buffer.from(purpose));
  decipher.setAuthTag(b.subarray(13, 29));
  return Buffer.concat([decipher.update(b.subarray(29)), decipher.final()]);
}

export const decryptText = (blob: Buffer | Uint8Array, purpose: FieldPurpose) => decrypt(blob, purpose).toString('utf8');

export function normalizePhone(raw: string): string {
  let d = raw.replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (/^0[17]\d{8}$/.test(d)) d = `254${d.slice(1)}`;
  else if (/^[17]\d{8}$/.test(d)) d = `254${d}`;
  return d;
}

export function normalizeId(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function normalizeIdentifier(kind: IdentifierKind, raw: string): string {
  return kind === 'phone' ? normalizePhone(raw) : normalizeId(raw);
}

/** Identity documents share one index space so a birth certificate typed at the bedside can match either column. */
export function blindIndex(kind: IdentifierKind, raw: string): Buffer | null {
  const norm = normalizeIdentifier(kind, raw);
  if (norm.length < 4) return null;
  const space = kind === 'phone' ? 'phone' : 'id';
  return createHmac('sha256', env().blindIndexKey).update(`${space}:${norm}`).digest();
}

export interface SealedIdentifier {
  enc: Buffer;
  bidx: Buffer;
}

export function sealIdentifier(kind: IdentifierKind, raw: string | null | undefined): SealedIdentifier | null {
  if (!raw || !raw.trim()) return null;
  const bidx = blindIndex(kind, raw);
  if (!bidx) return null;
  return { enc: encrypt(normalizeIdentifier(kind, raw), kind), bidx };
}

export function maskPhone(normalized: string | null): string | null {
  if (!normalized) return null;
  const local = normalized.startsWith('254') ? `0${normalized.slice(3)}` : normalized;
  return `${local.slice(0, 2)}** *** ${local.slice(-3)}`;
}

export function maskId(normalized: string | null): string | null {
  if (!normalized) return null;
  return `****${normalized.slice(-4)}`;
}

export function sha256(data: string | Buffer): Buffer {
  return createHash('sha256').update(data).digest();
}

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}
