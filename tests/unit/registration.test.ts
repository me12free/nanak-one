import { describe, expect, it } from 'vitest';
import { registrationCheck, type PatientIdentity } from '../../src/lib/matching';

const Y = 365;
const index: PatientIdentity[] = [
  { id: 'p1', mrn: 'DEMO-000233', name: 'Mohammed Ahmed', dob: '1971-02-03', dobPrecision: 'day', sex: 'male', phoneBidx: 'ph1' },
  { id: 'p2', mrn: 'DEMO-000417', name: 'Mohamed Ahmed', dob: '1958-10-11', dobPrecision: 'day', sex: 'male', phoneBidx: 'ph2' },
  { id: 'p3', mrn: 'DEMO-000301', name: 'Gurpreet Kaur', dob: '1992-06-01', dobPrecision: 'day', sex: 'female' },
];

describe('registrationCheck', () => {
  it('likely existing when one strong candidate stands out', () => {
    const r = registrationCheck(
      { identity: { name: 'Muhammad Ahmed', dob: '1971-02-03', dobPrecision: 'day', sex: 'male', phoneBidx: 'ph1' }, ageDays: 55 * Y, identifiersProvided: ['name_and_dob_stated', 'phone'] },
      index,
    );
    expect(r.verdict).toBe('likely_existing');
    expect(r.candidates[0]).toMatchObject({ patientId: 'p1', band: 'strong' });
    expect(r.askNext).toBeNull();
  });
  it('possibly existing on name alone, and asks for the next identifier', () => {
    const r = registrationCheck({ identity: { name: 'Mohammed Ahmed', sex: 'male' }, ageDays: null, identifiersProvided: ['name_and_dob_stated'] }, index);
    expect(r.verdict).toBe('possibly_existing');
    expect(r.candidates.map((c) => c.patientId)).toEqual(['p1', 'p2']);
    expect(r.askNext).toEqual({ identifier: 'national_id', label: 'National ID number' });
  });
  it('new person', () => {
    const r = registrationCheck({ identity: { name: 'Wilson Kiprono Langat', dob: '1961-01-01', dobPrecision: 'year', sex: 'male' }, ageDays: 66 * Y, identifiersProvided: [] }, index);
    expect(r).toMatchObject({ verdict: 'new', candidates: [], group: 'elderly', askNext: { identifier: 'photo' } });
  });
  it('a child is never asked for a national ID, and a national ID on a minor is a policy violation', () => {
    const r = registrationCheck({ identity: { name: 'Faith Wambui', dob: '2017-02-19', sex: 'female', nationalIdBidx: 'guardian-id' }, ageDays: 9 * Y, identifiersProvided: ['guardian_confirms'] }, index);
    expect(r.group).toBe('infant_child');
    expect(r.askNext?.identifier).toBe('birth_certificate');
    expect(r.policyViolations).toHaveLength(1);
  });
});
