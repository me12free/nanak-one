import { randomBytes } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { parseWristbandPayload, wristbandPayload } from '@/lib/crypto/wristband';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/db/client', () => ({ db: () => { throw new Error('not used'); }, isStaleTypeCacheError: () => false, resetDbPools: async () => undefined }));

const { matchWristband } = await import('@/lib/services/wristbands');

const key = randomBytes(32);
const otherKey = randomBytes(32);
const band = (over: Partial<{ id: string; patient_id: string; mrn: string; token: string; revoked_at: Date | null }> = {}) => ({
  id: 'w1',
  patient_id: 'p1',
  mrn: 'DEMO-000233',
  token: 'serial-current-0001',
  revoked_at: null,
  ...over,
});

describe('signed wristband payloads', () => {
  it('has the NO1.<mrn>.<hmac> shape', () => {
    expect(wristbandPayload(key, 'DEMO-000233', 's')).toMatch(/^NO1\.DEMO-000233\.[A-Za-z0-9_-]{43}$/);
  });

  it('accepts a valid payload for the active band', () => {
    const p = wristbandPayload(key, 'DEMO-000233', 'serial-current-0001');
    expect(matchWristband(key, p, [band()])).toEqual({ kind: 'active', wristbandId: 'w1', patientId: 'p1' });
  });

  it('reports a replaced band as revoked, not as the current one', () => {
    const old = wristbandPayload(key, 'DEMO-000233', 'serial-old-0001');
    const bands = [band(), band({ id: 'w0', token: 'serial-old-0001', revoked_at: new Date() })];
    expect(matchWristband(key, old, bands)).toEqual({ kind: 'revoked', wristbandId: 'w0', patientId: 'p1' });
  });

  it('rejects a tampered MRN, MAC or prefix', () => {
    const p = wristbandPayload(key, 'DEMO-000233', 'serial-current-0001');
    const [, , mac] = p.split('.');
    const flipped = `${mac.slice(0, -1)}${mac.endsWith('A') ? 'B' : 'A'}`;
    expect(matchWristband(key, `NO1.DEMO-000234.${mac}`, [band({ mrn: 'DEMO-000234' })]).kind).toBe('unknown');
    expect(matchWristband(key, `NO1.DEMO-000233.${flipped}`, [band()]).kind).toBe('unknown');
    expect(matchWristband(key, `NO2.DEMO-000233.${mac}`, [band()]).kind).toBe('unknown');
  });

  it('rejects a payload signed with a foreign key', () => {
    const foreign = wristbandPayload(otherKey, 'DEMO-000233', 'serial-current-0001');
    expect(matchWristband(key, foreign, [band()]).kind).toBe('unknown');
  });

  it('rejects garbage, old URL codes and injection attempts without throwing', () => {
    for (const raw of [
      '',
      'hello',
      'http://localhost:3000/w/abcdefghijklmnopqrstuv',
      'abcdefghijklmnopqrstuv',
      '<script>alert(1)</script>',
      "NO1.DEMO-000233.' OR 1=1 --",
      `NO1.demo-000233.${'A'.repeat(43)}`,
      `NO1.DEMO-000233.${'A'.repeat(42)}`,
      `NO1.DEMO-000233.${'A'.repeat(43)}.extra`,
      'NO1..' + 'A'.repeat(43),
      'x'.repeat(10_000),
    ]) {
      expect(parseWristbandPayload(raw)).toBeNull();
      expect(matchWristband(key, raw, [band()]).kind).toBe('unknown');
    }
  });

  it('never matches when there is no band for that MRN', () => {
    const p = wristbandPayload(key, 'DEMO-000233', 'serial-current-0001');
    expect(matchWristband(key, p, []).kind).toBe('unknown');
  });
});
