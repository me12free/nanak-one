import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import Anthropic from '@anthropic-ai/sdk';
import { explainFlag, generateAiSummary, pseudonymiseForFlag, pseudonymiseForSummary, type ParseClient } from '../../src/lib/ai';
import type { AiLogEntry } from '../../src/lib/ai/client';
import { numbersIn, validateExplanation, validateSummary } from '../../src/lib/ai/validate';
import type { ConfirmedRecord } from '../../src/lib/summary';

const now = new Date('2026-11-28T10:00:00Z');
const config = { enabled: true, apiKey: 'test-key-not-real', model: 'claude-haiku-5-5' };

const records: ConfirmedRecord[] = [
  {
    id: '11111111-1111-1111-1111-111111111111',
    origin: 'lab',
    title: 'HbA1c for ALI Muhammad MRN DEMO-000417',
    recordedAt: '2026-11-25T08:00:00Z',
    observations: [{ code: 'HBA1C', rawName: 'HBA1C', valueNum: 9.1, valueText: null, unit: '%', refLow: 4, refHigh: 6, flag: 'H', effectiveAt: '2026-11-25T08:00:00Z' }],
    conditions: [],
    medications: [],
    notes: [{ kind: 'nursing', text: 'Patient Muhammad Ali, phone 0700000417, bed 9' }],
    admission: { wardName: 'Medical Ward', bedLabel: '9', admittedAt: '2026-11-24T08:00:00Z', primaryDiagnosis: 'T2DM' },
  },
  {
    id: '22222222-2222-2222-2222-222222222222',
    origin: 'outpatient',
    title: 'Diabetes clinic',
    recordedAt: '2026-10-01T08:00:00Z',
    observations: [],
    conditions: [{ category: 'diagnosis', code: 'E11.9', text: 'Type 2 diabetes mellitus', clinicalStatus: 'active', onset: '2019-03-01' }],
    medications: [{ drug: 'Metformin', drugCode: 'METFORMIN', dose: '500 mg', route: 'oral', frequency: 'twice daily', status: 'active', startDate: null, endDate: null }],
    notes: [],
  },
];

function fakeClient(impl: () => unknown): { client: ParseClient; calls: unknown[] } {
  const calls: unknown[] = [];
  const client = {
    messages: {
      parse: vi.fn(async (body: unknown) => {
        calls.push(body);
        return impl();
      }),
    },
  } as unknown as ParseClient;
  return { client, calls };
}

const ok = (parsed: unknown) => ({ stop_reason: 'end_turn', parsed_output: parsed, usage: { input_tokens: 10, output_tokens: 5 }, _request_id: 'req_1' });

describe('pseudonymise', () => {
  it('removes names, MRN, phone, bed, ward, notes, titles and exact dates', () => {
    const { payload, aliasMap } = pseudonymiseForSummary({ ageYears: 68, sex: 'male' }, records, now);
    const json = JSON.stringify(payload);
    for (const leak of ['Muhammad', 'ALI', 'DEMO-000417', '0700000417', 'Medical Ward', 'nursing', '2026-11-25', '2019-03-01', 'Diabetes clinic'])
      expect(json).not.toContain(leak);
    expect(payload.records.map((r) => r.alias)).toEqual(['R1', 'R2']);
    expect(aliasMap.get('R1')).toBe('22222222-2222-2222-2222-222222222222');
    expect(payload.records[1].day).toBe(-3);
    expect(payload.records[1].observations[0]).toMatchObject({ test: 'HbA1c', value: 9.1, flag: 'H' });
    expect(payload.patients).toEqual([{ label: 'Patient', ageYears: 68, sex: 'male' }]);
  });
  it('labels two patients A and B for a flag explanation', () => {
    const { payload } = pseudonymiseForFlag({ ageYears: 55, sex: 'male', records: [] }, { ageYears: 68, sex: 'male', records }, now);
    expect(payload.patients.map((p) => p.label)).toEqual(['Patient A', 'Patient B']);
    expect(payload.records.every((r) => r.patient === 'Patient B')).toBe(true);
  });
});

describe('validate', () => {
  const { payload, aliasMap } = pseudonymiseForSummary({ ageYears: 68, sex: 'male' }, records, now);
  it('extracts numbers but not those inside words', () => {
    expect(numbersIn('HbA1c was 9.1 % in R2, 3 days ago')).toEqual(['9.1', '3']);
  });
  it('accepts cited sentences whose numbers are in the cited records', () => {
    const v = validateSummary(
      [
        { section: 'results', text: 'HbA1c was 9.1%, above the range of 4 to 6, 3 days ago.', citations: ['R2'] },
        { section: 'problems', text: 'Known type 2 diabetes.', citations: ['R1'] },
      ],
      aliasMap,
      payload.records,
    );
    expect(v).toEqual({
      ok: true,
      dropped: 0,
      sentences: [
        { section: 'results', text: 'HbA1c was 9.1%, above the range of 4 to 6, 3 days ago.', sourceRecordIds: ['11111111-1111-1111-1111-111111111111'] },
        { section: 'problems', text: 'Known type 2 diabetes.', sourceRecordIds: ['22222222-2222-2222-2222-222222222222'] },
      ],
    });
  });
  it('rejects everything when one alias is unknown', () => {
    expect(validateSummary([{ section: 'results', text: 'ok', citations: ['R9'] }], aliasMap, payload.records)).toEqual({ ok: false, rejection: 'unknown_alias' });
  });
  it('drops a sentence with a wrong number and rejects when over 25% are dropped', () => {
    const v = validateSummary(
      [
        { section: 'results', text: 'HbA1c was 11.2%.', citations: ['R2'] },
        { section: 'problems', text: 'Known type 2 diabetes.', citations: ['R1'] },
      ],
      aliasMap,
      payload.records,
    );
    expect(v).toEqual({ ok: false, rejection: 'too_many_dropped' });
    const five = [
      { section: 'results' as const, text: 'HbA1c was 11.2%.', citations: ['R2'] },
      ...Array.from({ length: 4 }, () => ({ section: 'problems' as const, text: 'Known type 2 diabetes.', citations: ['R1'] })),
    ];
    const v2 = validateSummary(five, aliasMap, payload.records);
    expect(v2.ok && v2.dropped).toBe(1);
  });
  it('rejects explanations that tell staff to override or ignore', () => {
    expect(validateExplanation({ text: 'This is a false alarm, safe to override.', citations: [] }, aliasMap, payload.records)).toEqual({ ok: false, rejection: 'decision_language' });
    expect(validateExplanation({ text: 'Patient B has type 2 diabetes and an HbA1c of 9.1.', citations: ['R1', 'R2'] }, aliasMap, payload.records).ok).toBe(true);
    expect(validateExplanation({ text: 'Patient B has an HbA1c of 12.', citations: ['R2'] }, aliasMap, payload.records)).toEqual({ ok: false, rejection: 'unsupported_number' });
  });
});

describe('generateAiSummary', () => {
  it('returns disabled without any network call when AI is off', async () => {
    const { client, calls } = fakeClient(() => ok({ sentences: [] }));
    const r = await generateAiSummary({ ageYears: 68, sex: 'male' }, records, now, { config: { ...config, enabled: false }, client });
    expect(r).toEqual({ ok: false, fallback: true, reason: 'disabled' });
    expect(calls).toHaveLength(0);
  });

  it('valid output maps aliases to record ids and sends only pseudonymised data', async () => {
    const logs: AiLogEntry[] = [];
    const { client, calls } = fakeClient(() =>
      ok({ sentences: [{ section: 'results', text: 'HbA1c was 9.1% 3 days ago.', citations: ['R2'] }] }),
    );
    const r = await generateAiSummary({ ageYears: 68, sex: 'male' }, records, now, { config, client, log: (e) => logs.push(e) });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.sentences[0].sourceRecordIds).toEqual(['11111111-1111-1111-1111-111111111111']);
      expect(r.value.model).toBe('claude-haiku-5-5');
      expect(r.value.promptVersion).toBe('s2');
    }
    const body = calls[0] as { model: string; max_tokens: number; output_config: { effort: string }; messages: { content: string }[] };
    expect(body.model).toBe('claude-haiku-5-5');
    expect(body.max_tokens).toBe(4000);
    expect(body.output_config.effort).toBe('low');
    expect(body.messages[0].content).not.toContain('Muhammad');
    expect(body.messages[0].content).not.toContain('DEMO-');
    expect(logs).toEqual([{ requestId: 'req_1', kind: 'summary', outcome: 'ok', model: 'claude-haiku-5-5', latencyMs: expect.any(Number), inputTokens: 10, outputTokens: 5 }]);
    expect(JSON.stringify(logs)).not.toContain('HbA1c');
  });

  it('unknown alias gives validation_failed', async () => {
    const { client } = fakeClient(() => ok({ sentences: [{ section: 'results', text: 'Something.', citations: ['R7'] }] }));
    expect(await generateAiSummary({ ageYears: 68, sex: 'male' }, records, now, { config, client, log: () => {} })).toEqual({ ok: false, fallback: true, reason: 'validation_failed' });
  });

  it('wrong number gives validation_failed when it is the only sentence', async () => {
    const { client } = fakeClient(() => ok({ sentences: [{ section: 'results', text: 'HbA1c was 19.1%.', citations: ['R2'] }] }));
    expect(await generateAiSummary({ ageYears: 68, sex: 'male' }, records, now, { config, client, log: () => {} })).toMatchObject({ ok: false, reason: 'validation_failed' });
  });

  it('refusal gives refused', async () => {
    const { client } = fakeClient(() => ({ stop_reason: 'refusal', parsed_output: null, usage: { input_tokens: 1, output_tokens: 0 } }));
    expect(await generateAiSummary({ ageYears: 68, sex: 'male' }, records, now, { config, client, log: () => {} })).toEqual({ ok: false, fallback: true, reason: 'refused' });
  });

  it('max_tokens cut-off gives validation_failed', async () => {
    const { client } = fakeClient(() => ({ stop_reason: 'max_tokens', parsed_output: null, usage: { input_tokens: 1, output_tokens: 4000 } }));
    expect(await generateAiSummary({ ageYears: 68, sex: 'male' }, records, now, { config, client, log: () => {} })).toMatchObject({ reason: 'validation_failed' });
  });

  it('timeout gives timeout', async () => {
    const { client } = fakeClient(() => {
      throw new Anthropic.APIConnectionTimeoutError();
    });
    expect(await generateAiSummary({ ageYears: 68, sex: 'male' }, records, now, { config, client, log: () => {} })).toEqual({ ok: false, fallback: true, reason: 'timeout' });
  });

  it('rate limit and other API errors give fallbacks', async () => {
    const { client } = fakeClient(() => {
      throw new Anthropic.RateLimitError(429, undefined, 'rate limited', new Headers());
    });
    expect(await generateAiSummary({ ageYears: 68, sex: 'male' }, records, now, { config, client, log: () => {} })).toMatchObject({ reason: 'rate_limited' });
  });

  it('deduplicates concurrent identical requests', async () => {
    const { client, calls } = fakeClient(() => ok({ sentences: [{ section: 'problems', text: 'Known type 2 diabetes.', citations: ['R1'] }] }));
    const [a, b] = await Promise.all([
      generateAiSummary({ ageYears: 68, sex: 'male' }, records, now, { config, client, log: () => {} }),
      generateAiSummary({ ageYears: 68, sex: 'male' }, records, now, { config, client, log: () => {} }),
    ]);
    expect(calls).toHaveLength(1);
    expect(a).toEqual(b);
  });
});

describe('explainFlag', () => {
  const input = {
    flag: { ruleCode: 'BETTER_FIT_OTHER' as const, severity: 'block' as const, orderDisplay: 'Soluble insulin', fitSelf: 0, fitOther: 6, matchedFacts: ['Type 2 diabetes mellitus', 'high HbA1c'] },
    present: { ageYears: 55, sex: 'male', records: [] },
    other: { ageYears: 68, sex: 'male', records },
  };
  it('valid explanation cites records and never sends names', async () => {
    const { client, calls } = fakeClient(() =>
      ok({ text: 'Patient B has type 2 diabetes and an HbA1c of 9.1, giving a fit score of 6 against 0 for Patient A.', citations: ['R1', 'R2'] }),
    );
    const r = await explainFlag('flag-1', input, now, { config, client, log: () => {} });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value.sourceRecordIds).toHaveLength(2);
    const content = (calls[0] as { messages: { content: string }[] }).messages[0].content;
    expect(content).not.toMatch(/Muhammad|Mohammed|Bed 9|0417/);
  });
  it('an explanation that recommends overriding is rejected', async () => {
    const { client } = fakeClient(() => ok({ text: 'Probably a false alarm; you can override.', citations: [] }));
    expect(await explainFlag('flag-2', input, now, { config, client, log: () => {} })).toMatchObject({ ok: false, reason: 'validation_failed' });
  });
  it('disabled returns a fallback', async () => {
    expect(await explainFlag('flag-3', input, now, { config: { ...config, enabled: false } })).toEqual({ ok: false, fallback: true, reason: 'disabled' });
  });
});

describe('reviewCase', () => {
  const dup = {
    kind: 'duplicate' as const,
    a: { ageYears: 68, sex: 'male', records: [records[0]] },
    b: { ageYears: 68, sex: 'male', records: [records[1]] },
    features: [{ key: 'name' as const, outcome: 'match' as const, points: 28, detail: 'Names agree (100%)' }],
    score: 72,
  };
  it('returns a validated recommendation with record ids and desk questions', async () => {
    const { client, calls } = fakeClient(() =>
      ok({
        recommendation: 'same_person',
        confidence: 'medium',
        reasons: [{ text: 'Both sides record type 2 diabetes and a high HbA1c of 9.1.', citations: ['R1', 'R2'] }],
        askPatient: ["Ask for the mother's name.", 'Ask which clinic they attend.'],
      }),
    );
    const { reviewCase } = await import('../../src/lib/ai');
    const r = await reviewCase('case-1', dup, now, { config, client, log: () => {} });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.recommendation).toBe('same_person');
      expect(r.value.reasons[0].sourceRecordIds).toHaveLength(2);
      expect(r.value.askPatient).toHaveLength(2);
    }
    expect((calls[0] as { messages: { content: string }[] }).messages[0].content).not.toMatch(/Muhammad|DEMO-/);
  });
  it('rejects unknown aliases and any suggestion to merge', async () => {
    const { reviewCase } = await import('../../src/lib/ai');
    const bad = fakeClient(() => ok({ recommendation: 'same_person', confidence: 'high', reasons: [{ text: 'Same.', citations: ['R9'] }], askPatient: [] }));
    expect(await reviewCase('case-2', dup, now, { config, client: bad.client, log: () => {} })).toMatchObject({ ok: false, reason: 'validation_failed' });
    const merge = fakeClient(() => ok({ recommendation: 'same_person', confidence: 'high', reasons: [{ text: 'Merge these records.', citations: ['R1'] }], askPatient: [] }));
    expect(await reviewCase('case-3', dup, now, { config, client: merge.client, log: () => {} })).toMatchObject({ ok: false, reason: 'validation_failed' });
  });
  it('disabled returns a fallback without a call', async () => {
    const { reviewCase } = await import('../../src/lib/ai');
    expect(await reviewCase('case-4', dup, now, { config: { ...config, enabled: false } })).toEqual({ ok: false, fallback: true, reason: 'disabled' });
  });
});

describe('retry on invalid JSON', () => {
  it('retries once when the reply does not parse, then succeeds', async () => {
    let n = 0;
    const { client, calls } = fakeClient(() => {
      n++;
      if (n === 1) throw new SyntaxError('Unexpected token in JSON');
      return ok({ sentences: [{ section: 'problems', text: 'Known type 2 diabetes.', citations: ['R1'] }] });
    });
    const r = await generateAiSummary({ ageYears: 60, sex: 'male' }, records, now, { config, client, log: () => {} });
    expect(r.ok).toBe(true);
    expect(calls).toHaveLength(2);
  });
  it('falls back after the second invalid reply', async () => {
    const { client, calls } = fakeClient(() => ({ stop_reason: 'end_turn', parsed_output: null, usage: { input_tokens: 1, output_tokens: 1 } }));
    const r = await generateAiSummary({ ageYears: 61, sex: 'male' }, records, now, { config, client, log: () => {} });
    expect(r).toEqual({ ok: false, fallback: true, reason: 'validation_failed' });
    expect(calls).toHaveLength(2);
  });
  it('does not retry a timeout or refusal', async () => {
    const t = fakeClient(() => {
      throw new Anthropic.APIConnectionTimeoutError();
    });
    await generateAiSummary({ ageYears: 62, sex: 'male' }, records, now, { config, client: t.client, log: () => {} });
    expect(t.calls).toHaveLength(1);
  });
});

describe('adviseRegistration', () => {
  it('validates the suggested identifier against the policy and maps the label', async () => {
    const { registrationCheck } = await import('../../src/lib/matching');
    const { adviseRegistration } = await import('../../src/lib/ai');
    const check = registrationCheck(
      { identity: { name: 'Mohammed Ahmed', sex: 'male' }, ageDays: null, identifiersProvided: ['name_and_dob_stated'] },
      [
        { id: 'p1', mrn: 'DEMO-000233', name: 'Mohammed Ahmed', dob: '1971-02-03', dobPrecision: 'day', sex: 'male' },
        { id: 'p2', mrn: 'DEMO-000417', name: 'Mohamed Ahmed', dob: '1958-10-11', dobPrecision: 'day', sex: 'male' },
      ],
    );
    const good = fakeClient(() => ok({ verdict: 'possibly_existing', confidence: 'low', likelyCandidate: null, reasons: ['Two candidates share the name and neither has a date of birth to compare.'], askNext: 'national_id' }));
    const r = await adviseRegistration(check, { ageYears: null, sex: 'male', identifiersProvided: ['name_and_dob_stated'] }, [{ ageYears: 55, sex: 'male' }, { ageYears: 68, sex: 'male' }], now, { config, client: good.client, log: () => {} });
    expect(r).toMatchObject({ ok: true, value: { verdict: 'possibly_existing', askNext: { identifier: 'national_id', label: 'National ID number' } } });
    const sent = (good.calls[0] as { messages: { content: string }[] }).messages[0].content;
    expect(sent).not.toMatch(/Mohammed|Ahmed|DEMO-/);
    const bad = fakeClient(() => ok({ verdict: 'new', confidence: 'high', likelyCandidate: 7, reasons: [], askNext: null }));
    expect(await adviseRegistration(check, { ageYears: null, sex: 'male', identifiersProvided: [] }, [], now, { config, client: bad.client, log: () => {} })).toMatchObject({ ok: false });
    const taken = fakeClient(() => ok({ verdict: 'new', confidence: 'high', likelyCandidate: null, reasons: [], askNext: 'name_and_dob_stated' }));
    expect(await adviseRegistration(check, { ageYears: null, sex: 'male', identifiersProvided: ['name_and_dob_stated'] }, [], now, { config, client: taken.client, log: () => {} })).toMatchObject({ ok: false, reason: 'validation_failed' });
  });
});
