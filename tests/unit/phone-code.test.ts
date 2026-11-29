import { randomBytes } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { evaluateVerification, idPlan, riskFor, phoneCodeTarget, type AgeBand, type IdFlag, type IdProfile } from '../../src/lib/identity';
import { EnvError, parseEnv } from '@/lib/env';

const fullHas = { photo: true, nationalId: true, phone: true, motherLinked: true, guardian: true, biometric: true };
function profile(ageBand: AgeBand, flags: IdFlag[] = [], over: Partial<IdProfile> = {}, has: Partial<IdProfile['has']> = {}): IdProfile {
  const ageYears = { neonate_lt_3m: 0, child: 10, adult: 40, elderly: 81 }[ageBand];
  return { ageBand, ageYears, ageUnknown: false, flags, has: { ...fullHas, ...has }, inNameAlertGroup: false, ...over };
}
const methods = (p: ReturnType<typeof idPlan>) => p.methods.map((m) => m.method);

type Code = typeof import('@/lib/sms/code');
type Sms = typeof import('@/lib/sms');
let code: Code;
let sms: Sms;

beforeAll(async () => {
  process.env.POSTGRES_PASSWORD = randomBytes(16).toString('hex');
  process.env.APP_DB_PASSWORD = randomBytes(16).toString('hex');
  process.env.DATA_ENC_KEY = randomBytes(32).toString('base64');
  process.env.BLIND_INDEX_KEY = randomBytes(32).toString('base64');
  code = await import('@/lib/sms/code');
  sms = await import('@/lib/sms');
});

describe('SMS code plan rules', () => {
  it('the SMS code is the second quick check for adults and the elderly, after name and date of birth', () => {
    expect(methods(idPlan(profile('adult'), 'chart_open')).slice(0, 2)).toEqual(['patient_states_name_dob', 'phone_code']);
    expect(methods(idPlan(profile('elderly'), 'chart_open')).slice(0, 2)).toEqual(['patient_states_name_dob', 'phone_code']);
  });
  it('is not offered without a phone on file', () => {
    const p = idPlan(profile('adult', [], {}, { phone: false, phoneCode: null }), 'chart_open');
    expect(methods(p)).not.toContain('phone_code');
    expect(p.excluded.find((e) => e.method === 'phone_code')?.reason).toMatch(/No phone number on file/);
  });
  it('goes to the guardian for a child, and is not offered when no guardian phone exists', () => {
    expect(phoneCodeTarget(profile('child'))).toBe('guardian');
    expect(idPlan(profile('child'), 'chart_open').methods.find((m) => m.method === 'phone_code')?.why).toMatch(/guardian's phone on file/);
    const none = idPlan(profile('child', [], {}, { phoneCode: null }), 'chart_open');
    expect(none.excluded.find((e) => e.method === 'phone_code')?.reason).toMatch(/guardian phone/);
  });
  it('a shared phone makes the code support-only: never the only passing check, even on a low-risk chart open', () => {
    const p = idPlan(profile('adult', [], {}, { phoneShared: true }), 'chart_open');
    expect(p.supportOnly).toContain('phone_code');
    expect(p.methods.find((m) => m.method === 'phone_code')?.why).toMatch(/shared with other patients/);
    expect(evaluateVerification(p, [{ method: 'phone_code', outcome: 'pass' }]).result).toBe('failed');
    expect(evaluateVerification(p, [{ method: 'phone_code', outcome: 'pass' }, { method: 'patient_states_name_dob', outcome: 'pass' }]).result).toBe('verified');
  });
  it('a shared-phone code plus a face match is not enough for a name-alert patient', () => {
    const p = idPlan(profile('adult', [], { inNameAlertGroup: true }, { phoneShared: true }), 'chart_open');
    expect(evaluateVerification(p, [{ method: 'phone_code', outcome: 'pass' }, { method: 'biometric', outcome: 'pass' }]).result).toBe('failed');
  });
  it('an unshared code counts as one identifier on its own for a low-risk chart open', () => {
    const p = idPlan(profile('adult'), 'chart_open');
    expect(p.supportOnly).toEqual(['biometric']);
    expect(evaluateVerification(p, [{ method: 'phone_code', outcome: 'pass' }]).result).toBe('verified');
  });
  it('goes to the next of kin for an unconscious patient, and is excluded when there is none', () => {
    const p = idPlan(profile('adult', ['unconscious_or_emergency']), 'chart_open');
    expect(p.phoneCodeTo).toBe('guardian');
    expect(p.methods.find((m) => m.method === 'phone_code')?.why).toMatch(/next of kin's phone on file/);
    const alone = idPlan(profile('adult', ['unconscious_or_emergency'], {}, { guardian: false }), 'chart_open');
    expect(methods(alone)).not.toContain('phone_code');
  });
  it('a cognitively impaired adult gets the code on the guardian phone', () => {
    expect(idPlan(profile('adult', ['cognitive_impairment']), 'chart_open').phoneCodeTo).toBe('guardian');
  });
  it('prefers no photo: never a photo comparison or face check, with the same-sex note', () => {
    const p = idPlan(profile('adult', ['prefers_no_photo']), 'chart_open');
    expect(methods(p)).not.toContain('photo_compare');
    expect(methods(p)).not.toContain('biometric');
    expect(p.unavailable).toEqual([]);
    expect(p.excluded.find((e) => e.method === 'photo_compare')?.reason).toBe('The patient prefers no photo.');
    expect(p.notes.join(' ')).toMatch(/staff member of the same sex/);
  });
});

describe('fast path and risk', () => {
  it('routine chart open with no similar name is a quick, one-check, low-risk plan', () => {
    const p = idPlan(profile('adult'), 'chart_open');
    expect(p.requiredPasses).toBe(1);
    expect(p.risk).toEqual({ level: 'low', reasons: [] });
  });
  it.each([
    ['med_admin', 'medication'],
    ['transfusion', 'transfusion'],
    ['lab_sample', 'lab sample'],
    ['discharge', 'discharge'],
    ['bed_move', 'bed move'],
  ] as const)('%s needs two checks (high risk: %s)', (ctx, reason) => {
    const p = idPlan(profile('adult'), ctx);
    expect(p.requiredPasses).toBe(2);
    expect(p.risk).toEqual({ level: 'high', reasons: [reason] });
  });
  it('a name alert makes a chart open high risk, with the reason', () => {
    expect(riskFor(profile('adult', [], { inNameAlertGroup: true }), 'chart_open')).toEqual({ level: 'high', reasons: ['similar name nearby'] });
  });
  it('the quickest method for each group comes first', () => {
    expect(methods(idPlan(profile('child', [], { ageYears: 5 }), 'chart_open'))[0]).toBe('guardian_confirms');
    expect(methods(idPlan(profile('neonate_lt_3m'), 'chart_open'))[0]).toBe('mother_mrn');
  });
  it('the ID document, then the photo, then the face check come last, never ahead of quicker checks', () => {
    for (const band of ['adult', 'elderly', 'child'] as const) expect(methods(idPlan(profile(band), 'chart_open')).slice(-3)).toEqual(['id_document', 'photo_compare', 'biometric']);
    expect(idPlan(profile('adult'), 'chart_open').methods.find((m) => m.method === 'photo_compare')?.why).toMatch(/similar name is nearby or the quicker checks are not possible/);
  });
});

describe('SMS code hashing', () => {
  it('matches only the exact code for that code id, in constant time', () => {
    const h = code.hashCode('id-1', '482913');
    expect(code.codesMatch(h, 'id-1', '482913')).toBe(true);
    expect(code.codesMatch(h, 'id-1', '48 29 13')).toBe(true);
    expect(code.codesMatch(h, 'id-1', '482914')).toBe(false);
    expect(code.codesMatch(h, 'id-2', '482913')).toBe(false);
    expect(code.codesMatch(h, 'id-1', '')).toBe(false);
  });
  it('generates 6-digit codes and the agreed message', () => {
    for (let i = 0; i < 50; i++) expect(code.newCode()).toMatch(/^\d{6}$/);
    expect(code.smsText('482913')).toBe('Nanak One: your Guru Nanak Hospital check code is 482913. It expires in 5 minutes. Do not share it.');
    expect(code.maskLast4('254700000030')).toBe('****0030');
  });
});

describe('Africa\'s Talking adapter', () => {
  it('posts the message with the key in the header only and accepts a queued status', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fake = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ SMSMessageData: { Recipients: [{ statusCode: 101 }] } }), { status: 201 });
    }) as unknown as typeof fetch;
    const a = new sms.AfricasTalkingAdapter('sandbox', 'k'.repeat(40), '', fake);
    await a.send(null as never, { to: '254700000030', toMasked: '****0030', body: 'hello', sentBy: 'u' });
    expect(calls[0].url).toBe('https://api.sandbox.africastalking.com/version1/messaging');
    expect((calls[0].init.headers as Record<string, string>).apiKey).toBe('k'.repeat(40));
    expect(String(calls[0].init.body)).not.toContain('k'.repeat(40));
    expect(String(calls[0].init.body)).toContain('to=%2B254700000030');
  });
  it('treats a rejected recipient as a delivery failure', async () => {
    const fake = (async () => new Response(JSON.stringify({ SMSMessageData: { Recipients: [{ statusCode: 403 }] } }), { status: 201 })) as unknown as typeof fetch;
    const a = new sms.AfricasTalkingAdapter('prod', 'k'.repeat(40), '', fake);
    await expect(a.send(null as never, { to: '1', toMasked: '****', body: 'x', sentBy: 'u' })).rejects.toBeInstanceOf(sms.SmsDeliveryError);
  });
});

describe('SMS environment', () => {
  const base = () => ({
    POSTGRES_PASSWORD: randomBytes(16).toString('hex'),
    APP_DB_PASSWORD: randomBytes(16).toString('hex'),
    DATA_ENC_KEY: randomBytes(32).toString('base64'),
    BLIND_INDEX_KEY: randomBytes(32).toString('base64'),
  });
  const fails = (src: Record<string, string>) => {
    try {
      parseEnv(src);
    } catch (e) {
      if (e instanceof EnvError) return e.vars;
    }
    return [];
  };
  it('defaults to the demo outbox in development, and the example placeholders do not block it', () => {
    expect(parseEnv({ ...base(), AT_API_KEY: 'REPLACE_ME_africastalking_api_key_not_a_real_key' }).sms.provider).toBe('dev_outbox');
  });
  it('refuses to start with Africa\'s Talking enabled but no real key or username', () => {
    expect(fails({ ...base(), SMS_PROVIDER: 'africastalking' })).toEqual(expect.arrayContaining(['AT_API_KEY', 'AT_USERNAME']));
    expect(fails({ ...base(), SMS_PROVIDER: 'africastalking', AT_USERNAME: 'hospital', AT_API_KEY: 'REPLACE_ME_africastalking_api_key_not_a_real_key' })).toContain('AT_API_KEY');
    expect(parseEnv({ ...base(), SMS_PROVIDER: 'africastalking', AT_USERNAME: 'hospital', AT_API_KEY: 'a'.repeat(40) }).sms.provider).toBe('africastalking');
  });
  it('refuses the on-screen outbox in production unless it is a demo', () => {
    expect(fails({ ...base(), NODE_ENV: 'production', APP_BASE_URL: 'https://x.test', WRISTBAND_KEY: randomBytes(32).toString('base64') })).toContain('SMS_PROVIDER');
  });
});
