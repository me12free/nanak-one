import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { reviewVerification, type ParseClient, type VerificationFacts } from '../../src/lib/ai';

const config = { enabled: true, apiKey: 'test-key-not-real', model: 'claude-haiku-5-5' };

function fakeClient(reply: unknown) {
  const calls: { system: string; messages: { content: string }[] }[] = [];
  const client = {
    messages: {
      parse: vi.fn(async (body: { system: string; messages: { content: string }[] }) => {
        calls.push(body);
        return { stop_reason: 'end_turn', parsed_output: reply, usage: { input_tokens: 10, output_tokens: 5 } };
      }),
    },
  } as unknown as ParseClient;
  return { client, calls };
}

const base: VerificationFacts = {
  ageBand: 'adult',
  flags: [],
  context: 'med_admin',
  requiredPasses: 2,
  steps: [
    { method: 'patient_states_name_dob', result: 'passed' },
    { method: 'biometric', result: 'passed' },
  ],
  result: 'verified',
  face: { band: 'match', scoreBucket: '0.7-0.8', advisory: false },
  nameAlertGroup: true,
  recentBedMove: false,
  patientConfirmed: 'not_asked',
};

describe('reviewVerification', () => {
  it('falls back without calling anyone when AI is off', async () => {
    const { client, calls } = fakeClient({});
    const r = await reviewVerification(base, { config: { ...config, enabled: false }, client, log: () => {} });
    expect(r).toEqual({ ok: false, fallback: true, reason: 'disabled' });
    expect(calls).toHaveLength(0);
  });

  it('sends only enum and band facts, and returns the advice', async () => {
    const { client, calls } = fakeClient({ advice: 'one_more_check', reasons: ['A patient with a similar name is nearby.'], nextCheck: 'id_document' });
    const r = await reviewVerification(base, { config, client, log: () => {} });
    expect(r.ok && r.value.advice).toBe('one_more_check');
    expect(r.ok && r.value.nextCheck).toBe('id_document');
    const sent = calls[0].messages[0].content;
    expect(JSON.parse(sent)).toEqual({ check: base });
    expect(sent).not.toMatch(/DEMO-|embedding|base64|image/i);
  });

  it('rejects extra fields so a name or picture cannot be passed in', async () => {
    const { client, calls } = fakeClient({ advice: 'sufficient', reasons: ['ok'], nextCheck: null });
    const r = await reviewVerification({ ...base, name: 'Mohammed Ahmed' } as unknown as VerificationFacts, { config, client, log: () => {} });
    expect(r.ok).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it('never shows "sufficient" for a check with a face no-match', async () => {
    const { client } = fakeClient({ advice: 'sufficient', reasons: ['Fine.'], nextCheck: null });
    const r = await reviewVerification({ ...base, face: { band: 'no_match', scoreBucket: '0.1-0.2', advisory: false } }, { config, client, log: () => {} });
    expect(r).toEqual({ ok: false, fallback: true, reason: 'validation_failed' });
  });

  it('drops a reply that echoes identifiers', async () => {
    const { client } = fakeClient({ advice: 'one_more_check', reasons: ['Check DEMO-000233 again.'], nextCheck: null });
    const r = await reviewVerification(base, { config, client, log: () => {} });
    expect(r.ok).toBe(false);
  });

  it('retries once on an unparseable reply, then falls back', async () => {
    const { client, calls } = fakeClient(null);
    const r = await reviewVerification(base, { config, client, log: () => {} });
    expect(r).toEqual({ ok: false, fallback: true, reason: 'validation_failed' });
    expect(calls).toHaveLength(2);
  });
});
