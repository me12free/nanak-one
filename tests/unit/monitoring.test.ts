import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import {
  classify,
  describeFilters,
  eatParts,
  handoffForDuplicate,
  handoffForFlag,
  handoffForLink,
  handoffForVerification,
  handoffForWatchdog,
  MonitoringFilters,
  shiftOf,
  type Issue,
  type PatientFacts,
  type RawEvent,
  type Visit,
} from '../../src/lib/monitoring/model';
import { aggregate, boxStats, filterIssues, per100 } from '../../src/lib/monitoring/aggregate';
import { csvCell, toCsv } from '../../src/lib/monitoring/csv';
import { DEFINITIONS } from '../../src/lib/monitoring/definitions';
import { renderReport } from '../../src/lib/monitoring/pdf';
import { handoffForTouch, nameKind, resolveRange } from '../../src/lib/services/monitoring';
import { generateInsights, validateInsights, type InsightMetric } from '../../src/lib/ai/insights';

const out: PatientFacts = { patientId: 'p1', ageGroup: 'adult', source: 'new', inpatient: false, ward: null, servicePoint: 'General outpatient clinic' };
const inp: PatientFacts = { ...out, patientId: 'p2', inpatient: true, ward: 'Medical Ward', source: 'returning' };
const at = (iso: string) => new Date(iso);

describe('handoff mapping', () => {
  it('maps consistency flags by touchpoint and rule', () => {
    expect(handoffForFlag('registration', 'POLICY_VIOLATION', false, 'child')).toBe('H1');
    expect(handoffForFlag('registration', 'POLICY_VIOLATION', false, 'newborn')).toBe('H12');
    expect(handoffForFlag('queue', 'X', false, 'adult')).toBe('H3');
    expect(handoffForFlag('triage', 'TRIAGE_DX_CONFLICT', false, 'adult')).toBe('H4');
    expect(handoffForFlag('lab', 'SEX_CONFLICT', false, 'adult')).toBe('H6');
    expect(handoffForFlag('lab', 'ORDER_WITHOUT_RESULT', false, 'adult')).toBe('H5');
    expect(handoffForFlag('pharmacy', 'ALLERGY_DISPENSED', true, 'adult')).toBe('H7');
    expect(handoffForFlag('ward', 'DX_RX_MISMATCH', true, 'adult')).toBe('H10');
    expect(handoffForFlag('ward', 'FACE_NO_MATCH', true, 'adult')).toBe('H9');
  });

  it('maps guard runs, identity checks, links and duplicates', () => {
    expect(handoffForWatchdog('lab', true)).toBe('H5');
    expect(handoffForWatchdog('imaging', false)).toBe('H5');
    expect(handoffForWatchdog('medication', true)).toBe('H10');
    expect(handoffForWatchdog('medication', false)).toBe('H7');
    expect(handoffForVerification('registration', false, false)).toBe('H2');
    expect(handoffForVerification('queue_call', false, false)).toBe('H3');
    expect(handoffForVerification('chart_open', false, false)).toBe('H4');
    expect(handoffForVerification('chart_open', true, false)).toBe('H9');
    expect(handoffForVerification('chart_open', true, true)).toBe('H11');
    expect(handoffForVerification('med_admin', true, false)).toBe('H10');
    expect(handoffForVerification('lab_sample', false, false)).toBe('H5');
    expect(handoffForLink('lab', false)).toBe('H6');
    expect(handoffForLink('pharmacy', true)).toBe('H7');
    expect(handoffForDuplicate({ newborn: true, admittedSoon: true, afterFollowUp: true })).toBe('H12');
    expect(handoffForDuplicate({ newborn: false, admittedSoon: false, afterFollowUp: true })).toBe('H13');
    expect(handoffForDuplicate({ newborn: false, admittedSoon: true, afterFollowUp: false })).toBe('H8');
    expect(handoffForDuplicate({ newborn: false, admittedSoon: false, afterFollowUp: false })).toBe('H1');
  });

  it('maps journey touches', () => {
    expect(handoffForTouch('ticket', false, false)).toBe('H2');
    expect(handoffForTouch('called', false, false)).toBe('H3');
    expect(handoffForTouch('v:chart_open', true, false)).toBe('H9');
    expect(handoffForTouch('rec:lab', false, false)).toBe('H6');
    expect(handoffForTouch('act:med_given', true, false)).toBe('H10');
    expect(handoffForTouch('v:registration', false, true)).toBe('H12');
    expect(handoffForTouch('discharge', true, false)).toBe('H13');
    expect(handoffForTouch('unknown', false, false)).toBeNull();
  });
});

describe('classify', () => {
  it('turns a resolved lab flag into a confirmed H6 error held before harm', () => {
    const e: RawEvent = { kind: 'flag', id: 'f1', at: at('2026-11-20T08:00:00Z'), code: 'SEX_CONFLICT', severity: 'high', touchpoint: 'lab', status: 'resolved', resolvedAt: at('2026-11-20T09:30:00Z'), recommendedAction: 'hold', otherPatient: true, caseReviewed: false, ...out };
    const i = classify(e)!;
    expect(i).toMatchObject({ handoff: 'H6', outcome: 'confirmed', beforeHarm: true, minutesToResolve: 90, issueType: 'wrong_record', department: 'Laboratory', method: 'consistency' });
  });

  it('counts an overridden guard block as a false alarm and ignores warnings', () => {
    const base = { kind: 'watchdog' as const, id: 'w1', at: at('2026-11-20T23:30:00Z'), orderKind: 'medication' as const, rules: ['BETTER_FIT_OTHER'], ...inp };
    expect(classify({ ...base, verdict: 'block', overriddenAt: at('2026-11-20T23:34:00Z') })).toMatchObject({ handoff: 'H10', outcome: 'false_positive', department: 'Medical Ward' });
    expect(classify({ ...base, verdict: 'block', overriddenAt: null })).toMatchObject({ outcome: 'confirmed', issueType: 'wrong_record' });
    expect(classify({ ...base, verdict: 'warn', overriddenAt: null })).toBeNull();
  });

  it('classifies duplicates by the field that differed and decision', () => {
    const d = { kind: 'duplicate' as const, id: 'd1', at: at('2026-11-20T08:00:00Z'), decidedAt: null, newborn: false, admittedSoon: false, afterFollowUp: false, caseReviewed: true, ...out };
    expect(classify({ ...d, status: 'same_person', differing: [] })).toMatchObject({ issueType: 'exact_duplicate', outcome: 'confirmed', differing: 'none (exact copy)', method: 'claude_review' });
    expect(classify({ ...d, status: 'same_person', differing: ['name'] })).toMatchObject({ issueType: 'near_duplicate', cause: 'Spelling or name-order variant', differing: 'name' });
    expect(classify({ ...d, status: 'different_people', differing: ['dob'] })).toMatchObject({ issueType: 'same_name_different_person', outcome: 'false_positive' });
    expect(classify({ ...d, status: 'undone', differing: [] })).toBeNull();
  });

  it('marks a link undone later as found after the fact', () => {
    const i = classify({ kind: 'link_undone', id: 'l1', at: at('2026-11-20T08:00:00Z'), foundAt: at('2026-11-20T20:00:00Z'), origin: 'lab', ...out })!;
    expect(i).toMatchObject({ handoff: 'H6', beforeHarm: false, method: 'staff_review', minutesToResolve: 720 });
  });
});

const issue = (o: Partial<Issue>): Issue => ({
  id: Math.random().toString(),
  at: at('2026-11-20T00:30:00Z'),
  handoff: 'H5',
  setting: 'outpatient',
  department: 'Laboratory',
  ageGroup: 'adult',
  source: 'new',
  issueType: 'wrong_record',
  cause: 'Sample about to be labelled for the wrong patient',
  method: 'guard',
  outcome: 'confirmed',
  severity: 'high',
  beforeHarm: true,
  minutesToResolve: 0,
  differing: null,
  patientId: 'p',
  ...o,
});
const visit = (o: Partial<Visit>): Visit => ({ at: at('2026-11-20T06:00:00Z'), setting: 'outpatient', department: 'General outpatient clinic', ageGroup: 'adult', source: 'new', patientId: 'v', ...o });

describe('aggregate', () => {
  const visits = [...Array.from({ length: 200 }, () => visit({})), ...Array.from({ length: 20 }, () => visit({ setting: 'inpatient', department: 'Medical Ward', ageGroup: 'elderly' }))];
  const issues = [
    ...Array.from({ length: 6 }, () => issue({})),
    issue({ outcome: 'false_positive' }),
    ...Array.from({ length: 4 }, () => issue({ handoff: 'H3', severity: 'medium', cause: 'Similar name answered the queue call', at: at('2026-11-20T07:00:00Z') })),
    ...Array.from({ length: 2 }, () => issue({ handoff: 'H10', setting: 'inpatient', department: 'Medical Ward', ageGroup: 'elderly', beforeHarm: false })),
    issue({ handoff: 'H1', severity: 'low', outcome: 'pending', issueType: 'near_duplicate', differing: 'name' }),
  ];
  const a = aggregate(issues, visits);

  it('computes headline numbers and rates per 100 with the right denominators', () => {
    const m = Object.fromEntries(a.metrics.map((x) => [x.id, x.value]));
    expect(m['A.visits']).toBe(200);
    expect(m['A.admissions']).toBe(20);
    expect(m['A.confirmed']).toBe(12);
    expect(m['A.pending']).toBe(1);
    expect(m['A.rate']).toBe(per100(12, 220));
    expect(m['B.handoff.H3.per100']).toBe(2);
    expect(m['B.handoff.H10.per100']).toBe(10);
    expect(m['A.before_harm']).toBe(83.3);
    expect(a.byAge.find((r) => r.key === 'elderly')).toMatchObject({ issues: 2, visits: 20, per100: 10 });
    expect(a.caughtVsFound.find((r) => r.handoff === 'H10')).toMatchObject({ foundLater: 2 });
  });

  it('ranks where to act by risk-weighted confirmed errors with shift evidence and an improvement', () => {
    expect(a.actions.map((x) => x.handoff)).toEqual(['H5', 'H3', 'H10']);
    expect(a.actions[0].evidence).toContain('6 confirmed');
    expect(a.actions[0].evidence).toContain('100% on the night shift');
    expect(a.actions[0].improvement).toMatch(/bedside/);
    expect(a.actions[0].metricIds).toContain('B.handoff.H5');
  });

  it('builds the heatmaps from confirmed errors in East Africa Time', () => {
    const h5 = a.handoffIssue.rows.indexOf('H5');
    expect(a.handoffIssue.cells[h5][a.handoffIssue.cols.indexOf('wrong_record')]).toBe(6);
    expect(a.dowHour[4][3]).toBe(8);
    expect(eatParts(at('2026-11-20T21:30:00Z'))).toEqual({ hour: 0, dow: 5, ymd: '2026-11-21' });
    expect(shiftOf(23)).toBe('night');
    expect(shiftOf(7)).toBe('day');
    expect(shiftOf(15)).toBe('evening');
  });

  it('filters by setting, handoff and issue type', () => {
    const range = { start: at('2026-11-01T00:00:00Z'), end: at('2026-12-01T00:00:00Z') };
    expect(filterIssues(issues, { setting: 'inpatient' }, range)).toHaveLength(2);
    expect(filterIssues(issues, { handoff: 'H3' }, range)).toHaveLength(4);
    expect(filterIssues(issues, { issue: 'near_duplicate' }, range)).toHaveLength(1);
    expect(filterIssues(issues, {}, { start: at('2026-11-21T00:00:00Z'), end: range.end })).toHaveLength(0);
  });

  it('computes box plot quartiles', () => {
    expect(boxStats([1, 2, 3, 4, 5], 'high')).toMatchObject({ min: 1, q1: 2, median: 3, q3: 4, max: 5, n: 5 });
    expect(boxStats([], 'low')).toBeNull();
  });

  it('never includes patient ids in the CSV and neutralises formulas', () => {
    const csv = toCsv({ ...a, range: { from: '2026-11-01', to: '2026-11-30' }, filtersText: 'x', generatedAt: 'now', syntheticHistory: true, namePairs: [], beforeAfter: null, benchmarks: { record: [], face: [], plantedByHandoff: [] } });
    expect(csv).toContain('B.handoff.H5');
    expect(csv).not.toContain('"p"');
    expect(csvCell('=HYPERLINK("x")')).toBe('"\'=HYPERLINK(""x"")"');
    expect(csv).not.toMatch(/\u2014/);
  });
});

describe('filters and range', () => {
  it('parses URL filters and ignores "all"', () => {
    expect(MonitoringFilters.parse({ setting: 'all', handoff: 'H5', age: '' })).toEqual({ handoff: 'H5' });
    expect(MonitoringFilters.safeParse({ handoff: 'H99' }).success).toBe(false);
    expect(describeFilters({ handoff: 'H5' }, { from: 'a', to: 'b' })).toBe('a to b, H5 Lab sample');
  });

  it('defaults to the last 30 days in East Africa Time', () => {
    const r = resolveRange({}, at('2026-11-28T22:00:00Z'));
    expect(r.to).toBe('2026-11-29');
    expect(r.from).toBe('2026-10-31');
    expect(r.start.toISOString()).toBe('2026-10-30T21:00:00.000Z');
  });

  it('describes name similarity without names', () => {
    expect(nameKind({ name_search: 'ahmed mohamed', family_name: 'Ahmed' }, { name_search: 'ahmed mohamed', family_name: 'Mohamed' })).toBe('Same names (any order)');
    expect(nameKind({ name_search: 'ahmed mohamed', family_name: 'Ahmed' }, { name_search: 'ahmed mohammed', family_name: 'Ahmed' })).toBe('One name spelt differently');
  });

  it('definitions contain no em dashes', () => {
    expect(JSON.stringify(DEFINITIONS)).not.toMatch(/\u2014/);
  });
});

describe('insights', () => {
  const metrics: InsightMetric[] = [
    { id: 'B.handoff.H5', label: 'H5 Lab sample: confirmed errors', value: 56, unit: 'count' },
    { id: 'A.rate', label: 'Confirmed errors per 100 visits', value: 10.7, unit: 'per100' },
  ];

  it('keeps cited lines with known numbers and drops invented ones', () => {
    const v = validateInsights(
      {
        headline: 'Lab labelling leads with 56 confirmed errors.',
        findings: [
          { text: 'H5 has 56 confirmed errors.', citations: ['B.handoff.H5'] },
          { text: 'Errors fell by 37%.', citations: ['A.rate'] },
          { text: 'Uncited claim.', citations: [] },
          { text: 'Unknown metric.', citations: ['Z.nope'] },
        ],
        actions: [{ text: 'Print labels at the bedside.', citations: ['B.handoff.H5'] }],
      },
      metrics,
    );
    expect(v.ok).toBe(true);
    expect(v.value.findings).toHaveLength(1);
    expect(v.value.dropped).toBe(3);
    expect(v.value.actions).toHaveLength(1);
  });

  it('falls back when AI is off and sends only aggregated numbers when on', async () => {
    expect(await generateInsights(metrics, new Date(), { config: { enabled: false, apiKey: '', model: 'm' } })).toMatchObject({ ok: false, reason: 'disabled' });
    let sent = '';
    const client = {
      messages: {
        parse: vi.fn(async (req: { messages: { content: string }[] }) => {
          sent = req.messages[0].content;
          return { stop_reason: 'end_turn', parsed_output: { headline: 'H5 leads.', findings: [{ text: 'H5 has 56.', citations: ['B.handoff.H5'] }], actions: [] }, usage: {} };
        }),
      },
    };
    const r = await generateInsights(metrics, new Date('2026-11-29T00:00:00Z'), { config: { enabled: true, apiKey: 'k', model: 'm' }, client: client as never, log: () => {} });
    expect(r.ok).toBe(true);
    expect(JSON.parse(sent)).toEqual({ metrics });
  });
});

describe('pdf report', () => {
  it('renders a multi-page A4 report', async () => {
    const issues = Array.from({ length: 30 }, (_, i) => issue({ handoff: i % 2 ? 'H5' : 'H3' }));
    const a = aggregate(issues, Array.from({ length: 300 }, () => visit({})));
    const buf = await renderReport({
      ...a,
      range: { from: '2026-10-31', to: '2026-11-29' },
      filtersText: '2026-10-31 to 2026-11-29',
      generatedAt: '2026-11-29T00:00:00Z',
      syntheticHistory: true,
      namePairs: [{ kind: 'Same names (any order)', count: 3 }],
      beforeAfter: null,
      benchmarks: { record: [], face: [], plantedByHandoff: [] },
      hospital: 'Test hospital',
      product: 'Test',
      generatedByRole: 'Doctor',
      demoMode: true,
      journey: { windowFrom: '', windowTo: '', rows: [], total: 0 },
      insights: { headline: 'H5 leads.', findings: [{ text: 'H5 has 15.', citations: ['B.handoff.H5'] }], actions: [], generatedAt: '2026-11-29T00:00:00Z' },
    });
    expect(buf.subarray(0, 5).toString()).toBe('%PDF-');
    const pages = (buf.toString('latin1').match(/\/Type \/Page\b/g) ?? []).length;
    expect(pages).toBeGreaterThanOrEqual(5);
    expect(pages).toBeLessThanOrEqual(20);
  }, 30_000);
});
