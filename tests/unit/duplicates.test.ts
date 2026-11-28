import { describe, expect, it } from 'vitest';
import { duplicateCandidates, mrnRelation, scorePatientPair, scorePair, type PatientIdentity } from '../../src/lib/matching';

const pat = (id: string, mrn: string, over: Partial<PatientIdentity> & { name: string }): PatientIdentity => ({ id, mrn, dobPrecision: 'day', sex: 'unknown', ...over });

describe('mrnRelation', () => {
  it.each([
    ['GNR-000123', 'GNR-000132', 'transposition'],
    ['DEMO-000123', 'DEMO-000124', 'edit1'],
    ['DEMO-000123', 'DEMO-00123', 'edit1'],
    ['DEMO-000123', 'demo 000123', 'equal'],
    ['DEMO-000123', 'DEMO-000321', 'different'],
    ['DEMO-000123', 'DEMO-000999', 'different'],
  ] as const)('%s vs %s -> %s', (a, b, rel) => {
    expect(mrnRelation(a, b)).toBe(rel);
  });
});

describe('scorePatientPair', () => {
  it('golden: transposed MRN with the same name and DOB is a strong duplicate', () => {
    const r = scorePatientPair(
      pat('a', 'DEMO-000123', { name: 'Peter Mwangi Kamau', dob: '1984-02-11', sex: 'male' }),
      pat('b', 'DEMO-000132', { name: 'Peter Mwangi Kamau', dob: '1984-02-11', sex: 'male' }),
    )!;
    expect(r.band).toBe('strong');
    expect(r.features.find((f) => f.key === 'mrn')).toMatchObject({ outcome: 'partial', points: 15 });
  });
  it('golden: a look-alike MRN alone earns nothing', () => {
    const r = scorePatientPair(
      pat('a', 'DEMO-000123', { name: 'Peter Kamau', dob: '1984-02-11', sex: 'male' }),
      pat('b', 'DEMO-000132', { name: 'Achieng Atieno', dob: '1999-07-01', sex: 'female' }),
    );
    expect(r).toBeNull();
  });
  it('golden: name order swap with same DOB and phone', () => {
    const r = scorePatientPair(
      pat('a', 'DEMO-000700', { name: 'Odhiambo Moses', dob: '1990-03-03', phoneBidx: 'p', sex: 'male' }),
      pat('b', 'DEMO-000845', { name: 'Moses Odhiambo', dob: '1990-03-03', phoneBidx: 'p', sex: 'male' }),
    )!;
    expect(r.band).toBe('strong');
    expect(r.features.find((f) => f.key === 'mrn')?.points).toBe(0);
  });
  it('golden: newborn registered as baby of the mother, then under her own name', () => {
    const r = scorePatientPair(
      pat('a', 'DEMO-000710', { name: 'Baby of Achieng Odhiambo', dob: '2026-09-02', phoneBidx: 'm', sex: 'female' }),
      pat('b', 'DEMO-000910', { name: 'Imani Akinyi Odhiambo', dob: '2026-09-02', phoneBidx: 'm', sex: 'female' }),
    )!;
    expect(r.band).toBe('possible');
    expect(r.features.find((f) => f.key === 'name')?.outcome).toBe('missing');
  });
  it('mother and her baby-of registration are not duplicates', () => {
    expect(
      scorePatientPair(
        pat('a', 'DEMO-000710', { name: 'Baby of Achieng Odhiambo', dob: '2026-09-02', phoneBidx: 'm', sex: 'female' }),
        pat('b', 'DEMO-000711', { name: 'Achieng Odhiambo', dob: '1996-01-20', phoneBidx: 'm', sex: 'female' }),
      ),
    ).toBeNull();
  });
  it('two different Gurpreet Kaur and twins are not duplicates', () => {
    expect(scorePatientPair(pat('a', 'DEMO-000301', { name: 'Gurpreet Kaur', dob: '1992-06-01', sex: 'female' }), pat('b', 'DEMO-000302', { name: 'Gurpreet Kaur', dob: '1955-02-17', sex: 'female' }))).toBeNull();
    const twins = scorePatientPair(
      pat('a', 'DEMO-000407', { name: 'Kevin Omondi', dob: '2019-08-14', phoneBidx: 't', sex: 'male' }),
      pat('b', 'DEMO-000408', { name: 'Kelvin Omondi', dob: '2019-08-14', phoneBidx: 't', sex: 'male' }),
    );
    expect(twins === null || twins.band === 'possible').toBe(true);
  });
  it('orders the pair by id regardless of argument order', () => {
    const a = pat('z', 'DEMO-1', { name: 'Peter Kamau', dob: '1984-02-11', phoneBidx: 'x' });
    const b = pat('a', 'DEMO-2', { name: 'Peter Kamau', dob: '1984-02-11', phoneBidx: 'x' });
    expect(scorePatientPair(a, b)).toEqual(scorePatientPair(b, a));
    expect(scorePatientPair(a, b)?.patientIdA).toBe('a');
  });
  it('baby-of record still links to the named child record by DOB and phone', () => {
    const r = scorePair(
      { id: 'r', name: 'Baby of Amina Yusuf', dob: '2022-06-30', dobPrecision: 'day', phoneBidx: 'y', sex: 'female' },
      { id: 'p', name: 'Zainab Yusuf', dob: '2022-06-30', dobPrecision: 'day', phoneBidx: 'y', sex: 'female' },
    );
    expect(r?.band).toBe('possible');
  });
});

describe('duplicateCandidates', () => {
  const index: PatientIdentity[] = [
    pat('p1', 'DEMO-000123', { name: 'Peter Mwangi Kamau', dob: '1984-02-11', sex: 'male' }),
    pat('p2', 'DEMO-000132', { name: 'Peter Mwangi Kamau', dob: '1984-02-11', sex: 'male' }),
    pat('p3', 'DEMO-000700', { name: 'Odhiambo Moses', dob: '1990-03-03', phoneBidx: 'p', sex: 'male' }),
    pat('p4', 'DEMO-000845', { name: 'Moses Odhiambo', dob: '1990-03-03', phoneBidx: 'p', sex: 'male' }),
    pat('p5', 'DEMO-000301', { name: 'Gurpreet Kaur', dob: '1992-06-01', sex: 'female' }),
    pat('p6', 'DEMO-000302', { name: 'Gurpreet Kaur', dob: '1955-02-17', sex: 'female' }),
    pat('p7', 'DEMO-000555', { name: 'Lydia Moraa', dob: '1977-08-18', sex: 'female' }),
  ];
  it('finds exactly the double registrations, strongest first', () => {
    const r = duplicateCandidates(index);
    expect(r.map((c) => [c.patientIdA, c.patientIdB])).toEqual([
      ['p1', 'p2'],
      ['p3', 'p4'],
    ]);
  });
  it('is deterministic under input order', () => {
    expect(duplicateCandidates([...index].reverse())).toEqual(duplicateCandidates(index));
  });
});

describe('temporary aliases', () => {
  it('two emergency aliases are never proposed as the same person', () => {
    const a = { id: 'a', mrn: 'DEMO-TMP-0003', name: 'Unknown male ED-03', sex: 'male' as const, isTemporary: true };
    const b = { id: 'b', mrn: 'DEMO-TMP-0009', name: 'Unknown male ED-09', sex: 'male' as const, isTemporary: true };
    expect(scorePatientPair(a, b)).toBeNull();
  });
});
