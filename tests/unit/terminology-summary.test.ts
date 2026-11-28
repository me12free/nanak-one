import { describe, expect, it } from 'vitest';
import { canonicalLab, LAB_TESTS } from '../../src/lib/terminology';
import { buildStructuredSummary, type ConfirmedRecord } from '../../src/lib/summary';

describe('canonicalLab', () => {
  it.each(['CBC', 'FBC', 'full blood count', 'Full Haemogram', 'haemogram', 'Hemogram', 'CBC w diff', 'Full blood picture'])(
    '%s -> FBC',
    (raw) => {
      const r = canonicalLab(raw);
      expect(r).toMatchObject({ code: 'FBC', loinc: '58410-2', mapped: true });
    },
  );
  it.each([
    ['U&E', 'UEC'],
    ['U/E/C', 'UEC'],
    ['HBA1C', 'HBA1C'],
    ['A1c', 'HBA1C'],
    ['BS for MPs', 'MALARIA_BS'],
    ['mRDT', 'MALARIA_RDT'],
    ['Hb', 'HB'],
    ['GeneXpert', 'GENEXPERT'],
  ])('%s -> %s', (raw, code) => {
    expect(canonicalLab(raw).code).toBe(code);
  });
  it('fixes typos with a fuzzy match', () => {
    expect(canonicalLab('haemogrm')).toMatchObject({ code: 'FBC', how: 'fuzzy' });
    expect(canonicalLab('urinalisis')).toMatchObject({ code: 'URINALYSIS', how: 'fuzzy' });
  });
  it('never guesses unknown names', () => {
    expect(canonicalLab('Serum zinc')).toEqual({ code: 'UNMAPPED', display: 'Serum zinc', loinc: null, mapped: false, how: 'none' });
  });
  it('synonyms are unique across tests', () => {
    const all = LAB_TESTS.flatMap((t) => t.synonyms.map((s) => s.toLowerCase()));
    expect(new Set(all).size).toBe(all.length);
  });
});

const rec = (over: Partial<ConfirmedRecord> & { id: string }): ConfirmedRecord => ({
  origin: 'ward',
  title: 'Ward note',
  recordedAt: '2026-11-20T08:00:00Z',
  observations: [],
  conditions: [],
  medications: [],
  notes: [],
  admission: null,
  ...over,
});

describe('buildStructuredSummary', () => {
  const records: ConfirmedRecord[] = [
    rec({
      id: 'r1',
      origin: 'ward',
      admission: { wardName: 'Medical Ward', bedLabel: '9', admittedAt: '2026-11-25T10:00:00Z', primaryDiagnosis: 'Type 2 diabetes, poor control' },
      conditions: [
        { category: 'diagnosis', code: 'E11.9', text: 'Type 2 diabetes mellitus', clinicalStatus: 'active', onset: '2019-01-01' },
        { category: 'allergy', code: 'PENICILLIN', text: 'Penicillin allergy', clinicalStatus: 'active', onset: null },
      ],
    }),
    rec({
      id: 'r2',
      origin: 'outpatient',
      title: 'Diabetes clinic visit',
      recordedAt: '2026-10-01T09:00:00Z',
      conditions: [{ category: 'problem', code: 'E11.9', text: 'Type 2 diabetes', clinicalStatus: 'active', onset: null }],
      medications: [
        { drug: 'Metformin', drugCode: 'METFORMIN', dose: '500 mg', route: 'oral', frequency: 'twice daily', status: 'active', startDate: '2019-02-01', endDate: null },
        { drug: 'Amoxicillin', drugCode: 'AMOXICILLIN', dose: '500 mg', route: 'oral', frequency: 'three times daily', status: 'active', startDate: null, endDate: null },
        { drug: 'Glibenclamide', drugCode: null, dose: '5 mg', route: 'oral', frequency: 'daily', status: 'stopped', startDate: null, endDate: '2025-01-01' },
      ],
    }),
    rec({
      id: 'r3',
      origin: 'lab',
      title: 'Lab report',
      observations: [
        { code: 'HBA1C', rawName: 'HBA1C', valueNum: 9.1, valueText: null, unit: '%', refLow: 4, refHigh: 6, flag: 'H', effectiveAt: '2026-11-20T08:00:00Z' },
        { code: 'FBC', rawName: 'Haemogram', valueNum: null, valueText: 'Normal indices', unit: null, refLow: null, refHigh: null, flag: 'N', effectiveAt: '2026-11-20T08:00:00Z' },
        { code: 'UNMAPPED', rawName: 'Serum zinc', valueNum: 12, valueText: null, unit: 'umol/L', refLow: null, refHigh: null, flag: null, effectiveAt: '2026-11-19T08:00:00Z' },
      ],
    }),
    rec({
      id: 'r4',
      origin: 'lab',
      observations: [
        { code: 'HBA1C', rawName: 'A1c', valueNum: 8.4, valueText: null, unit: '%', refLow: 4, refHigh: 6, flag: 'H', effectiveAt: '2026-08-02T08:00:00Z' },
      ],
    }),
  ];
  const s = buildStructuredSummary(
    { id: 'P1', ageYears: 68, sex: 'male', hasPhoto: true },
    records,
    [{ id: 'o1', kind: 'medication', display: 'Soluble insulin 6 units', status: 'active', dueAt: '2026-11-28T12:00:00Z', sourceRecordId: 'r5' }],
    new Date('2026-11-28T10:00:00Z'),
  );

  it('every item cites at least one source record', () => {
    const all = [...s.allergies, ...s.problems, ...s.medications, ...s.results, ...s.events, ...s.orders, ...s.contradictions];
    expect(all.length).toBeGreaterThan(0);
    for (const i of all) expect(i.sourceRecordIds.length).toBeGreaterThan(0);
  });
  it('merges duplicate problems across sources by ICD-10 code', () => {
    expect(s.problems).toHaveLength(1);
    expect(s.problems[0].sourceRecordIds).toEqual(['r1', 'r2']);
  });
  it('lists only active medications', () => {
    expect(s.medications.map((m) => m.text)).toEqual(['Amoxicillin 500 mg oral three times daily', 'Metformin 500 mg oral twice daily']);
    expect(s.medications.some((m) => m.text.startsWith('Glibenclamide'))).toBe(false);
  });
  it('shows the latest result with history, abnormal first, synonyms grouped', () => {
    expect(s.results[0]).toMatchObject({ code: 'HBA1C', testName: 'HbA1c', value: '9.1', text: 'HbA1c: 9.1 % (high)', sourceRecordIds: ['r3'] });
    expect(s.results[0].previous).toEqual([{ value: '8.4', at: '2026-08-02T08:00:00Z', sourceRecordId: 'r4' }]);
    expect(s.results.find((r) => r.code === 'FBC')?.testName).toBe('Full blood count');
    expect(s.results.find((r) => r.code === 'UNMAPPED')?.testName).toBe('Serum zinc');
  });
  it('lists events and orders', () => {
    expect(s.events.map((e) => e.text)).toEqual([
      'Admitted to Medical Ward, bed 9: Type 2 diabetes, poor control',
      'Diabetes clinic visit',
    ]);
    expect(s.orders[0]).toMatchObject({ id: 'o1', sourceRecordIds: ['r5'] });
  });
  it('notes contradictions between allergy and active medicine', () => {
    expect(s.contradictions).toEqual([
      { text: 'Allergy recorded (Penicillin allergy) but Amoxicillin is listed as active.', sourceRecordIds: ['r1', 'r2'], at: null },
    ]);
  });
  it('carries counts, ids and photo flag', () => {
    expect(s.recordCount).toBe(4);
    expect(s.sourceRecordIds).toEqual(['r1', 'r2', 'r3', 'r4']);
    expect(s.photo).toBe(true);
    expect(s.generatedAt).toBe('2026-11-28T10:00:00.000Z');
  });
  it('empty record set gives an empty summary', () => {
    const e = buildStructuredSummary({ id: 'P2', ageYears: null, sex: 'unknown', hasPhoto: false }, [], [], new Date('2026-11-28T10:00:00Z'));
    expect(e.problems).toEqual([]);
    expect(e.recordCount).toBe(0);
  });
});
