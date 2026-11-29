import { randomBytes, randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { VISIT_PASS_RE, verifyVisitPass, visitPassCode, visitPassKey } from '@/lib/crypto/visitPass';
import { wristbandMac } from '@/lib/crypto/wristband';
import { visitPassFrom } from '@/components/scan/WristbandScanner';

const wk = randomBytes(32);
const key = visitPassKey(wk);

describe('visit pass code', () => {
  it('round trips a visit id and is short enough to read or type', () => {
    const id = randomUUID();
    const code = visitPassCode(key, id);
    expect(code).toMatch(VISIT_PASS_RE);
    expect(code.length).toBeLessThanOrEqual(44);
    expect(verifyVisitPass(key, code)).toBe(id);
    expect(verifyVisitPass(key, `  ${code}\n`)).toBe(id);
  });
  it('rejects a changed visit id, a changed MAC, another key, and junk', () => {
    const code = visitPassCode(key, randomUUID());
    const [p, id, mac] = code.split('.');
    const otherId = visitPassCode(key, randomUUID()).split('.')[1];
    expect(verifyVisitPass(key, `${p}.${otherId}.${mac}`)).toBeNull();
    expect(verifyVisitPass(key, `${p}.${id}.${mac.slice(0, -1)}${mac.endsWith('A') ? 'B' : 'A'}`)).toBeNull();
    expect(verifyVisitPass(visitPassKey(randomBytes(32)), code)).toBeNull();
    for (const junk of ['', 'NO1V..', '<script>', `NO1.${id}.${mac}`, 42, null, 'x'.repeat(500)]) expect(verifyVisitPass(key, junk)).toBeNull();
  });
  it('uses its own derived key, never the wristband key itself', () => {
    expect(key.equals(wk)).toBe(false);
    const id = randomUUID();
    const wristbandStyle = wristbandMac(wk, id, '').subarray(0, 12).toString('base64url');
    expect(visitPassCode(key, id).endsWith(wristbandStyle)).toBe(false);
  });
  it('the desk scanner recognises a pass from the QR or the SMS link', () => {
    const code = visitPassCode(key, randomUUID());
    expect(visitPassFrom(code)).toBe(code);
    expect(visitPassFrom(`https://hospital.example/p/${code}`)).toBe(code);
    expect(visitPassFrom('NO1.DEMO-000401.abc')).toBeNull();
  });
});
