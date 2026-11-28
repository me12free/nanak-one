import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import type { ParseClient } from '../../src/lib/ai';
import { dischargeSummary, factsAreNameFree, handoverNote, structuredHandover, type HandoverFact } from '../../src/lib/ai/handover';

const now = new Date('2026-11-29T00:00:00Z');
const config = { enabled: true, apiKey: 'test-key-not-real', model: 'test-model' };
const facts: HandoverFact[] = [
  { id: 'F1', section: 'who', text: '41 years, female.' },
  { id: 'F2', section: 'why', text: 'Admitted 2026-11-26 for acute appendicitis.' },
  { id: 'F3', section: 'medicines', text: 'Paracetamol 1 g 8 hourly.' },
  { id: 'F4', section: 'identity', text: 'Moved from bed 1 (Surgical Ward) to bed 21 (Medical Ward). Check two identifiers, not the bed number.' },
];

function client(parsed: unknown): ParseClient {
  return {
    messages: { parse: vi.fn(async () => ({ stop_reason: 'end_turn', parsed_output: parsed, usage: { input_tokens: 1, output_tokens: 1 }, _request_id: 'r' })) },
  } as unknown as ParseClient;
}
const log = () => undefined;

describe('handover note', () => {
  it('structured note cites one fact per line and keeps identity cautions', () => {
    const n = structuredHandover(facts, 'Surgical Ward', now);
    expect(n.source).toBe('structured');
    expect(n.lines.map((l) => l.cites)).toEqual([['F1'], ['F2'], ['F3'], ['F4']]);
  });

  it('falls back when AI is off', async () => {
    const n = await handoverNote(facts, 'Surgical Ward', now, { config: { ...config, enabled: false } });
    expect(n.source).toBe('structured');
  });

  it('accepts a cited AI note that keeps the identity caution', async () => {
    const lines = [
      { section: 'who', text: '41-year-old woman.', cites: ['F1'] },
      { section: 'identity', text: 'Recently moved from bed 1 to bed 21: check two identifiers.', cites: ['F4'] },
    ];
    const n = await handoverNote(facts, 'Surgical Ward', now, { config, client: client({ lines }), log });
    expect(n.source).toBe('ai');
    expect(n.lines).toHaveLength(2);
  });

  it('rejects unknown citations, invented numbers and dropped identity cautions', async () => {
    const unknown = { lines: [{ section: 'who', text: 'Adult.', cites: ['F9'] }, { section: 'identity', text: 'Moved.', cites: ['F4'] }] };
    const invented = { lines: [{ section: 'medicines', text: 'Paracetamol 2 g.', cites: ['F3'] }, { section: 'identity', text: 'Moved.', cites: ['F4'] }] };
    const dropped = { lines: [{ section: 'who', text: 'Adult woman.', cites: ['F1'] }] };
    for (const out of [unknown, invented, dropped]) {
      const n = await handoverNote(facts, 'Surgical Ward', now, { config, client: client(out), log });
      expect(n.source).toBe('structured');
    }
  });

  it('discharge draft always needs review and leaves out bed cautions', async () => {
    const d = await dischargeSummary(facts, false, now, { config });
    expect(d.needsReview).toBe(true);
    expect(d.clinician.some((l) => l.section === 'identity')).toBe(false);
  });

  it('never sends a payload that contains a name from the patient index or an identifier', async () => {
    const blocked = ['Gurpreet', 'Kaur', 'Fatuma', 'Hassan'];
    const named = [...facts, { id: 'F5', section: 'flags' as const, text: 'It may belong to KAUR, Gurpreet, a patient with a similar name.' }];
    const mrn = [...facts, { id: 'F5', section: 'flags' as const, text: 'Record DEMO-000123 may belong to someone else.' }];
    const phone = [...facts, { id: 'F5', section: 'flags' as const, text: 'Call +254700000012.' }];
    expect(factsAreNameFree(facts, blocked)).toBe(true);
    for (const f of [named, mrn, phone]) {
      expect(factsAreNameFree(f, blocked)).toBe(false);
      const c = client({ lines: [] });
      const n = await handoverNote(f, 'Surgical Ward', now, { config, client: c, log }, blocked);
      expect(n.source).toBe('structured');
      expect(c.messages.parse).not.toHaveBeenCalled();
      const d = await dischargeSummary(f, true, now, { config, client: c, log }, blocked);
      expect(d.source).toBe('structured');
      expect(c.messages.parse).not.toHaveBeenCalled();
    }
  });

  it('the payload that does reach Claude carries only the name-free facts', async () => {
    const c = client({ lines: [{ section: 'identity', text: 'Moved, check two identifiers.', cites: ['F4'] }] });
    await handoverNote(facts, 'Surgical Ward', now, { config, client: c, log }, ['Gurpreet', 'Kaur']);
    const body = JSON.stringify((c.messages.parse as unknown as { mock: { calls: unknown[][] } }).mock.calls[0][0]);
    expect(body).not.toMatch(/Gurpreet|Kaur|DEMO-/i);
  });
});
