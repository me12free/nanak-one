import { randomBytes } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';

type Crypto = typeof import('@/lib/crypto');
let c: Crypto;

beforeAll(async () => {
  process.env.POSTGRES_PASSWORD = randomBytes(16).toString('hex');
  process.env.APP_DB_PASSWORD = randomBytes(16).toString('hex');
  process.env.DATA_ENC_KEY = randomBytes(32).toString('base64');
  process.env.BLIND_INDEX_KEY = randomBytes(32).toString('base64');
  c = await import('@/lib/crypto');
});

describe('field encryption', () => {
  it('round trips', () => {
    const blob = c.encrypt('254712345678', 'phone');
    expect(blob[0]).toBe(1);
    expect(c.decryptText(blob, 'phone')).toBe('254712345678');
  });

  it('uses a fresh IV each time', () => {
    expect(c.encrypt('x', 'phone').equals(c.encrypt('x', 'phone'))).toBe(false);
  });

  it('rejects tampered ciphertext', () => {
    const blob = c.encrypt('DEMO12345', 'national_id');
    blob[blob.length - 1] ^= 0x01;
    expect(() => c.decrypt(blob, 'national_id')).toThrow();
  });

  it('rejects a ciphertext moved to another column', () => {
    const blob = c.encrypt('DEMO12345', 'national_id');
    expect(() => c.decrypt(blob, 'sha_number')).toThrow();
  });

  it('photo key differs from the field key', () => {
    const blob = c.encrypt(Buffer.from([1, 2, 3]), 'photo');
    expect([...c.decrypt(blob, 'photo')]).toEqual([1, 2, 3]);
    const asField = Buffer.from(blob);
    expect(() => c.decrypt(asField, 'phone')).toThrow();
  });
});

describe('blind index and normalization', () => {
  it('normalizes Kenyan phone formats', () => {
    for (const p of ['0712345678', '+254712345678', '254 712 345 678', '712345678', '00254712345678']) {
      expect(c.normalizePhone(p)).toBe('254712345678');
    }
    expect(c.normalizePhone('0112345678')).toBe('254112345678');
  });

  it('is deterministic across formats', () => {
    const a = c.blindIndex('phone', '0712345678');
    const b = c.blindIndex('phone', '+254712345678');
    expect(a && b && a.equals(b)).toBe(true);
  });

  it('normalizes IDs to uppercase alphanumerics', () => {
    expect(c.normalizeId(' demo-1234 5678 ')).toBe('DEMO12345678');
    expect(c.blindIndex('national_id', 'demo-1234')!.equals(c.blindIndex('national_id', 'DEMO1234')!)).toBe(true);
  });

  it('keeps phones and IDs in separate index spaces', () => {
    expect(c.blindIndex('phone', '12345678')!.equals(c.blindIndex('national_id', '12345678')!)).toBe(false);
  });

  it('returns null for too-short values', () => {
    expect(c.blindIndex('national_id', '12')).toBeNull();
    expect(c.sealIdentifier('phone', '  ')).toBeNull();
  });
});

describe('masking', () => {
  it('masks phone and ID', () => {
    expect(c.maskPhone('254712345678')).toBe('07** *** 678');
    expect(c.maskId('DEMO12345678')).toBe('****5678');
    expect(c.maskPhone(null)).toBeNull();
  });
});
