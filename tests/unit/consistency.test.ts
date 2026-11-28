import { describe, expect, it } from 'vitest';
import { checkPatientConsistency, parseBloodGroup, type ConsistencyContext, type ConsistencyRecord } from '../../src/lib/consistency';
import { nameSimilarity } from '../../src/lib/matching';

const Y = 365;
const now = new Date('2026-11-29T08:00:00Z');

const rec = (id: string, over: Partial<ConsistencyRecord> = {}): ConsistencyRecord => ({
  id,
  origin: 'ward',
  title: 't',
  recordedAt: '2026-11-28T08:00:00Z',
  recordedSex: 'female',
  observations: [],
  conditions: [],
  medications: [],
  notes: [],
  ...over,
});
const obs = (code: string, over: Partial<ConsistencyRecord['observations'][number]> = {}) => ({
  code, rawName: code, valueNum: null, valueText: null, unit: null, refLow: null, refHigh: null, flag: null, effectiveAt: '2026-11-28T08:00:00Z', ...over,
});
const cond = (code: string | null, text: string, category: 'problem' | 'diagnosis' | 'allergy' = 'diagnosis') => ({ category, code, text, clinicalStatus: 'active', onset: null });
const med = (drugCode: string, drug: string) => ({ drug, drugCode, dose: null, route: null, frequency: null, status: 'active', startDate: null, endDate: null });

function ctx(over: Partial<ConsistencyContext> & { records: ConsistencyRecord[] }): ConsistencyContext {
  return {
    patient: { id: 'P71', displayName: 'KAUR, Gurpreet', sex: 'female', ageDays: 71 * Y },
    orders: [],
    neighbours: [],
    now,
    nameSim: (a, b) => nameSimilarity(a, b),
    ...over,
  };
}
const codes = (c: ConsistencyContext) => checkPatientConsistency(c).flags.map((f) => f.ruleCode);

const gurpreet34 = {
  patient: { id: 'P34', displayName: 'KAUR, Gurpreet', sex: 'female' as const, ageDays: 34 * Y },
  records: [rec('n1', { conditions: [cond('E10.1', 'Type 1 diabetes with ketoacidosis')] })],
};

describe('checkPatientConsistency', () => {
  it('clean record set gives no flags', () => {
    expect(codes(ctx({ records: [rec('a', { conditions: [cond('I50.9', 'Heart failure')], medications: [med('FUROSEMIDE', 'Furosemide')] })] }))).toEqual([]);
  });

  it('DX_RX_MISMATCH: insulin dispensed to the 71-year-old Gurpreet Kaur, while the 34-year-old has DKA', () => {
    const r = checkPatientConsistency(
      ctx({
        records: [rec('a', { conditions: [cond('I50.9', 'Heart failure')] }), rec('ph', { origin: 'pharmacy', medications: [med('INSULIN_SOLUBLE', 'Soluble insulin')] })],
        neighbours: [gurpreet34],
      }),
    );
    expect(r.flags).toHaveLength(1);
    expect(r.flags[0]).toMatchObject({ ruleCode: 'DX_RX_MISMATCH', severity: 'high', evidence: { sourceRecordIds: ['ph'], otherPatientId: 'P34' } });
    expect(r.flags[0].message).toMatch(/KAUR, Gurpreet, a patient with a similar name, has a supporting record/);
    expect(r.version).toBe('c2');
  });

  it('DX_RX_MISMATCH without a neighbour is medium', () => {
    const r = checkPatientConsistency(ctx({ records: [rec('ph', { origin: 'pharmacy', medications: [med('METFORMIN', 'Metformin')] })] }));
    expect(r.flags[0]).toMatchObject({ ruleCode: 'DX_RX_MISMATCH', severity: 'medium' });
  });

  it('SEX_CONFLICT: records disagree on sex', () => {
    const r = checkPatientConsistency(ctx({ records: [rec('reg', { origin: 'registration' }), rec('lab', { origin: 'lab', recordedSex: 'male' })] }));
    expect(r.flags[0]).toMatchObject({ ruleCode: 'SEX_CONFLICT', severity: 'high', evidence: { sourceRecordIds: ['lab'] } });
  });

  it('SEX_CONFLICT: positive pregnancy test and pregnancy diagnosis on a male', () => {
    const c = ctx({
      patient: { id: 'M', displayName: 'KARANJA, David Mwangi', sex: 'male', ageDays: 40 * Y },
      records: [rec('l', { recordedSex: 'male', observations: [obs('HCG', { flag: 'POS', valueText: 'Positive' })] }), rec('w', { recordedSex: 'male', conditions: [cond('O36.8', 'Pregnancy 32 weeks')] })],
    });
    expect(codes(c).filter((x) => x === 'SEX_CONFLICT')).toHaveLength(2);
  });

  it('SEX_CONFLICT: PSA result on a female points at a same-name male', () => {
    const r = checkPatientConsistency(
      ctx({
        patient: { id: 'F', displayName: 'SINGH, Harjit', sex: 'female', ageDays: 60 * Y },
        records: [rec('psa', { observations: [obs('PSA', { valueNum: 6.8, flag: 'H' })] })],
        neighbours: [{ patient: { id: 'M', displayName: 'SINGH, Harjit', sex: 'male', ageDays: 62 * Y }, records: [] }],
      }),
    );
    expect(r.flags[0]).toMatchObject({ ruleCode: 'SEX_CONFLICT', evidence: { otherPatientId: 'M' } });
  });

  it('AGE_CONFLICT: positive hCG at 71, doxycycline at 7, HbA1c in a newborn', () => {
    expect(codes(ctx({ records: [rec('l', { observations: [obs('HCG', { flag: 'POS' })] })] }))).toEqual(['AGE_CONFLICT']);
    expect(codes(ctx({ patient: { id: 'K', displayName: 'OMONDI, Kelvin', sex: 'male', ageDays: 7 * Y }, records: [rec('p', { recordedSex: 'male', origin: 'pharmacy', conditions: [cond('J18.9', 'Pneumonia')], medications: [med('DOXYCYCLINE', 'Doxycycline')] })] }))).toEqual(['AGE_CONFLICT']);
    expect(codes(ctx({ patient: { id: 'B', displayName: 'KAMAU, Baby', sex: 'female', ageDays: 3 }, records: [rec('l', { observations: [obs('HBA1C', { valueNum: 9.1, flag: 'H' })] })] }))).toEqual(['AGE_CONFLICT']);
  });

  it('ALLERGY_DISPENSED: amoxicillin dispensed with a penicillin allergy on file', () => {
    const r = checkPatientConsistency(
      ctx({
        patient: { id: 'W', displayName: 'WAFULA, Joseph', sex: 'male', ageDays: 46 * Y },
        records: [
          rec('w', { recordedSex: 'male', conditions: [cond('J18.9', 'Pneumonia'), cond('PENICILLIN', 'Penicillin allergy', 'allergy')] }),
          rec('ph', { recordedSex: 'male', origin: 'pharmacy', medications: [med('AMOXICILLIN', 'Amoxicillin')] }),
        ],
      }),
    );
    expect(r.flags.map((f) => f.ruleCode)).toEqual(['ALLERGY_DISPENSED']);
    expect(r.flags[0].evidence.sourceRecordIds).toEqual(['ph', 'w']);
    expect(r.flags[0].message).toMatch(/dispensed/);
  });

  it('BLOODGROUP_CONFLICT', () => {
    const r = checkPatientConsistency(
      ctx({ records: [rec('a', { observations: [obs('BLOOD_GROUP', { valueText: 'O Rh positive' })] }), rec('b', { observations: [obs('BLOOD_GROUP', { valueText: 'A+' })] }), rec('c', { observations: [obs('BLOOD_GROUP', { valueText: 'O+' })] })] }),
    );
    expect(r.flags[0]).toMatchObject({ ruleCode: 'BLOODGROUP_CONFLICT', severity: 'high', evidence: { sourceRecordIds: ['a', 'b', 'c'] } });
    expect(codes(ctx({ records: [rec('a', { observations: [obs('BLOOD_GROUP', { valueText: 'O positive' })] }), rec('b', { observations: [obs('BLOOD_GROUP', { valueText: 'O+' })] })] }))).toEqual([]);
  });

  it.each([
    ['O+', 'O+'],
    ['O Rh positive', 'O+'],
    ['A Negative', 'A-'],
    ['AB+', 'AB+'],
    ['Group B Rh D negative', 'B-'],
    ['not done', null],
  ])('parseBloodGroup %s', (t, g) => {
    expect(parseBloodGroup(t)).toBe(g);
  });

  it('ORDER_WITHOUT_RESULT after 24 hours, and not when resulted', () => {
    const order = { id: 'o', kind: 'lab' as const, code: 'FBC', display: 'Full blood count', orderedAt: '2026-11-27T06:00:00Z', status: 'active' as const, sourceRecordId: 'ord' };
    expect(codes(ctx({ records: [], orders: [order] }))).toEqual(['ORDER_WITHOUT_RESULT']);
    expect(codes(ctx({ records: [rec('l', { observations: [obs('FBC', { effectiveAt: '2026-11-27T10:00:00Z' })] })], orders: [order] }))).toEqual([]);
    expect(codes(ctx({ records: [], orders: [{ ...order, orderedAt: '2026-11-29T01:00:00Z' }] }))).toEqual([]);
  });

  it('LAB_WITHOUT_ORDER only when the hospital requires lab orders', () => {
    const records = [rec('l', { observations: [obs('PSA', { valueNum: 1 })] })];
    const male = { id: 'M', displayName: 'X', sex: 'male' as const, ageDays: 60 * Y };
    expect(codes(ctx({ patient: male, records: records.map((r) => ({ ...r, recordedSex: 'male' as const })) }))).toEqual([]);
    expect(codes(ctx({ patient: male, records: records.map((r) => ({ ...r, recordedSex: 'male' as const })), options: { labOrderRequired: true } }))).toEqual(['LAB_WITHOUT_ORDER']);
  });

  it('TRIAGE_DX_CONFLICT: chest pain at triage, fractured femur diagnosis', () => {
    const r = checkPatientConsistency(
      ctx({
        patient: { id: 'S', displayName: 'SINGH, Harjit', sex: 'male', ageDays: 19 * Y },
        records: [rec('t', { recordedSex: 'male', origin: 'registration', notes: [{ kind: 'triage', text: 'Central chest pain for 2 hours' }] }), rec('w', { recordedSex: 'male', conditions: [cond('S72.3', 'Fracture of femur')] })],
      }),
    );
    expect(r.flags.map((f) => f.ruleCode)).toEqual(['TRIAGE_DX_CONFLICT']);
    expect(
      codes(
        ctx({
          patient: { id: 'S', displayName: 'X', sex: 'male', ageDays: 19 * Y },
          records: [rec('t', { recordedSex: 'male', notes: [{ kind: 'triage', text: 'Fell off a motorbike, leg pain' }] }), rec('w', { recordedSex: 'male', conditions: [cond('S72.3', 'Fracture of femur')] })],
        }),
      ),
    ).toEqual([]);
  });

  it('flags are deduplicated, sorted by severity and deterministic', () => {
    const c = ctx({
      records: [
        rec('a', { observations: [obs('HCG', { flag: 'POS' })] }),
        rec('ph', { origin: 'pharmacy', medications: [med('METFORMIN', 'Metformin')] }),
      ],
      orders: [{ id: 'o', kind: 'imaging', code: 'XR_CHEST', display: 'Chest X-ray', orderedAt: '2026-11-25T06:00:00Z', status: 'active', sourceRecordId: 'ord' }],
    });
    const r = checkPatientConsistency(c);
    expect(r.flags.map((f) => f.severity)).toEqual(['high', 'medium', 'low']);
    expect(JSON.stringify(checkPatientConsistency(c))).toBe(JSON.stringify(r));
    expect(new Set(r.flags.map((f) => f.dedupeKey)).size).toBe(r.flags.length);
  });
});

describe('G5 rules and G7 fields', () => {
  it('POLICY_VIOLATION: a 9-year-old with a national ID on file', () => {
    const r = checkPatientConsistency(
      ctx({ patient: { id: 'C', displayName: 'WAMBUI, Faith', sex: 'female', ageDays: 9 * Y, hasNationalId: true }, records: [rec('reg', { origin: 'registration' })] }),
    );
    expect(r.flags[0]).toMatchObject({
      ruleCode: 'POLICY_VIOLATION', recommendedAction: 'ask_identifier', touchpoint: 'registration',
      askForIdentifier: { identifier: 'guardian_confirms' },
    });
  });

  it('TIMELINE: a record dated before birth points at an older same-name patient', () => {
    const r = checkPatientConsistency(
      ctx({
        patient: { id: 'B', displayName: 'KAMAU, Mary Wanjiku', sex: 'female', ageDays: 3 },
        records: [rec('old', { origin: 'lab', recordedAt: '2025-01-10T08:00:00Z', title: 'Full blood count' })],
        neighbours: [{ patient: { id: 'M', displayName: 'KAMAU, Mary Wanjiku', sex: 'female', ageDays: 36 * Y }, records: [] }],
      }),
    );
    expect(r.flags[0]).toMatchObject({ ruleCode: 'TIMELINE', severity: 'high', likelyBelongsTo: { patientId: 'M' }, recommendedAction: 'hold', touchpoint: 'lab' });
  });

  it('TIMELINE: result before the sample was collected, and future-dated results', () => {
    const records = [rec('l', { origin: 'lab', observations: [obs('FBC', { effectiveAt: '2026-11-28T06:00:00Z' })] })];
    expect(codes(ctx({ records, events: [{ kind: 'sample_collected', code: 'FBC', at: '2026-11-28T09:00:00Z' }] }))).toEqual(['TIMELINE']);
    expect(codes(ctx({ records, events: [{ kind: 'sample_collected', code: 'FBC', at: '2026-11-28T05:00:00Z' }] }))).toEqual([]);
    expect(codes(ctx({ records: [rec('f', { observations: [obs('CRP', { effectiveAt: '2026-12-05T06:00:00Z' })] })] }))).toEqual(['TIMELINE']);
  });

  it('DOSE_AGE: child dose for an adult and adult dose for a child', () => {
    const adult = checkPatientConsistency(
      ctx({
        patient: { id: 'A', displayName: 'OMONDI, Kevin', sex: 'male', ageDays: 40 * Y },
        records: [rec('p', { recordedSex: 'male', medications: [{ ...med('PARACETAMOL', 'Paracetamol'), dose: '120 mg' }] })],
        neighbours: [{ patient: { id: 'K', displayName: 'OMONDI, Kevin', sex: 'male', ageDays: 7 * Y }, records: [] }],
      }),
    );
    expect(adult.flags[0]).toMatchObject({ ruleCode: 'DOSE_AGE', likelyBelongsTo: { patientId: 'K' }, recommendedAction: 'ask_identifier' });
    expect(codes(ctx({ patient: { id: 'K', displayName: 'X', sex: 'male', ageDays: 7 * Y }, records: [rec('p', { recordedSex: 'male', origin: 'pharmacy', medications: [{ ...med('PARACETAMOL', 'Paracetamol'), dose: '1 g' }] })] }))).toEqual(['DOSE_AGE']);
    expect(codes(ctx({ patient: { id: 'K', displayName: 'X', sex: 'male', ageDays: 7 * Y }, records: [rec('p', { recordedSex: 'male', medications: [{ ...med('PARACETAMOL', 'Paracetamol'), dose: '15 mg/kg' }] })] }))).toEqual([]);
  });

  it('NOTE_SEX: free-text pregnancy mention on a male', () => {
    const r = checkPatientConsistency(
      ctx({ patient: { id: 'M', displayName: 'KARANJA, David', sex: 'male', ageDays: 40 * Y }, records: [rec('n', { recordedSex: 'male', notes: [{ kind: 'nursing', text: 'G2P1, 32 weeks pregnant, fundal height 31 cm' }] })] }),
    );
    expect(r.flags.map((f) => f.ruleCode)).toEqual(['NOTE_SEX']);
  });

  it('RX_NOT_ORDERED only when the hospital sends medication orders', () => {
    const records = [rec('ph', { origin: 'pharmacy', recordedAt: '2026-11-29T06:00:00Z', conditions: [cond('E11.9', 'Type 2 diabetes')], medications: [med('METFORMIN', 'Metformin')] })];
    expect(codes(ctx({ records }))).toEqual([]);
    expect(codes(ctx({ records, options: { rxOrderRequired: true } }))).toEqual(['RX_NOT_ORDERED']);
    const order = { id: 'o', kind: 'medication' as const, code: 'METFORMIN', display: 'Metformin', orderedAt: '2026-11-28T06:00:00Z', status: 'active' as const, sourceRecordId: 'ord' };
    expect(codes(ctx({ records, orders: [order], options: { rxOrderRequired: true } }))).toEqual([]);
  });

  it('every flag carries the G7 fields', () => {
    const r = checkPatientConsistency(
      ctx({
        records: [rec('a', { observations: [obs('HCG', { flag: 'POS' })] }), rec('ph', { origin: 'pharmacy', medications: [med('METFORMIN', 'Metformin')] })],
      }),
    );
    for (const f of r.flags) {
      expect(['allow', 'warn', 'hold', 'ask_identifier', 'review']).toContain(f.recommendedAction);
      expect(f.touchpoint).toBeTruthy();
      expect(Array.isArray(f.relatedPatientIds)).toBe(true);
      expect(f).toHaveProperty('likelyBelongsTo');
      expect(f).toHaveProperty('askForIdentifier');
    }
    expect(r.flags.find((f) => f.ruleCode === 'DX_RX_MISMATCH')).toMatchObject({ touchpoint: 'pharmacy', recommendedAction: 'review', askForIdentifier: null });
  });
});
