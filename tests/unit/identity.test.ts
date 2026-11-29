import { describe, expect, it } from 'vitest';
import {
  AGE_BANDS,
  ID_FLAGS,
  NullBiometricAdapter,
  VERIF_CONTEXTS,
  ageBandFor,
  checkStep,
  evaluateVerification,
  idPlan,
  parseStepValue,
  type AgeBand,
  type IdFlag,
  type IdMethod,
  type IdProfile,
  type IdentityFacts,
} from '../../src/lib/identity';

const fullHas = { photo: true, nationalId: true, phone: true, motherLinked: true, guardian: true, biometric: true };

function profile(ageBand: AgeBand, flags: IdFlag[] = [], over: Partial<IdProfile> = {}): IdProfile {
  const ageYears = { neonate_lt_3m: 0, child: 10, adult: 40, elderly: 81 }[ageBand];
  return { ageBand, ageYears, ageUnknown: false, flags, has: { ...fullHas }, inNameAlertGroup: false, ...over };
}

const methodsOf = (p: ReturnType<typeof idPlan>) => p.methods.map((m) => m.method);
const excludedOf = (p: ReturnType<typeof idPlan>) => p.excluded.map((m) => m.method);

describe('ageBandFor', () => {
  const now = new Date('2026-11-28T09:00:00Z');
  it.each([
    ['2026-11-25', 'day', 'neonate_lt_3m', 0],
    ['2026-11-01', 'day', 'neonate_lt_3m', 0],
    ['2026-10-31', 'day', 'child', 0],
    ['2026-08-29', 'day', 'child', 0],
    ['2019-08-14', 'day', 'child', 7],
    ['2008-11-29', 'day', 'child', 17],
    ['2008-11-28', 'day', 'adult', 18],
    ['1961-11-29', 'day', 'adult', 64],
    ['1961-11-28', 'day', 'elderly', 65],
    ['1945-01-01', 'year', 'elderly', 81],
  ] as const)('%s (%s) -> %s, %i y', (dob, prec, band, years) => {
    const a = ageBandFor(dob, prec, now);
    expect(a.ageBand).toBe(band);
    expect(a.ageYears).toBe(years);
    expect(a.ageUnknown).toBe(false);
  });
  it('unknown DOB defaults to adult and says so', () => {
    expect(ageBandFor(null, 'unknown', now)).toEqual({ ageBand: 'adult', ageYears: null, ageDays: null, ageUnknown: true });
    const p = idPlan(profile('adult', [], { ageUnknown: true, ageYears: null }), 'chart_open');
    expect(p.notes.join(' ')).toMatch(/Date of birth not recorded/);
  });
  it('newborn 3 days old has ageDays 3', () => {
    expect(ageBandFor('2026-11-25', 'day', now).ageDays).toBe(3);
  });
});

describe('idPlan invariants over every age band, flag and context', () => {
  const flagSets: IdFlag[][] = [[], ...ID_FLAGS.map((f) => [f]), ['no_fingerprint', 'visual_impairment'], ['unconscious_or_emergency', 'no_id']];
  const cases = AGE_BANDS.flatMap((band) => flagSets.flatMap((flags) => VERIF_CONTEXTS.map((ctx) => [band, flags, ctx] as const)));

  it.each(cases)('%s %j %s', (band, flags, ctx) => {
    const plan = idPlan(profile(band, [...flags]), ctx);
    const ms = methodsOf(plan);
    expect(plan.version).toBe('p1');
    expect(plan.overrideAllowed).toBe(true);
    expect(new Set(ms).size).toBe(ms.length);
    for (const m of ms) expect(excludedOf(plan)).not.toContain(m);
    expect(ms as string[]).not.toContain('wristband');
    const countable = ms.filter((m) => m !== 'biometric').length + (band !== 'neonate_lt_3m' && ms.includes('biometric') ? 1 : 0);
    expect(plan.enoughMethods).toBe(countable >= plan.requiredPasses && ms.some((m) => m !== 'biometric'));
    const expectedPasses = flags.includes('unconscious_or_emergency') || ctx !== 'chart_open' ? 2 : 1;
    expect(plan.requiredPasses).toBe(expectedPasses);
    if (flags.includes('prefers_no_photo')) {
      expect(ms).not.toContain('biometric');
      expect(ms).not.toContain('photo_compare');
    } else expect(ms).toContain('biometric');
    if (flags.includes('no_id')) expect(ms).not.toContain('id_document');
    if (flags.some((f) => ['non_verbal', 'hearing_impairment', 'cognitive_impairment', 'unconscious_or_emergency'].includes(f)))
      expect(ms).not.toContain('patient_states_name_dob');
    if (flags.includes('unconscious_or_emergency')) {
      expect(plan.overrideExpected).toBe(true);
      expect(ms).not.toContain('phone_stated');
    }
    if (band === 'neonate_lt_3m') {
      if (!flags.includes('prefers_no_photo')) expect(plan.methods.find((m) => m.method === 'biometric')?.why).toMatch(/advice only/);
      expect(ms).not.toContain('photo_compare');
      expect(ms).not.toContain('patient_states_name_dob');
    }
  });
});

describe('idPlan base orders', () => {
  it.each<[AgeBand, IdMethod[]]>([
    ['neonate_lt_3m', ['mother_mrn', 'guardian_confirms', 'phone_code', 'phone_stated', 'second_staff_attest', 'biometric']],
    ['child', ['guardian_confirms', 'phone_code', 'patient_states_name_dob', 'phone_stated', 'id_document', 'photo_compare', 'biometric']],
    ['adult', ['patient_states_name_dob', 'phone_code', 'phone_stated', 'id_document', 'photo_compare', 'biometric']],
    ['elderly', ['patient_states_name_dob', 'phone_code', 'guardian_confirms', 'phone_stated', 'id_document', 'photo_compare', 'biometric']],
  ])('%s', (band, expected) => {
    expect(methodsOf(idPlan(profile(band), 'chart_open'))).toEqual(expected);
  });

  it('child under 7 cannot state their own name', () => {
    const p = idPlan(profile('child', [], { ageYears: 4 }), 'med_admin');
    expect(methodsOf(p)).not.toContain('patient_states_name_dob');
    expect(p.excluded.find((e) => e.method === 'patient_states_name_dob')?.reason).toMatch(/under 7/);
  });
  it('neonate face check is offered as advice only and the photo comparison is excluded with a reason', () => {
    const p = idPlan(profile('neonate_lt_3m'), 'med_admin');
    expect(p.methods.find((m) => m.method === 'biometric')?.why).toMatch(/advice only.*mother's band/);
    expect(p.excluded.find((e) => e.method === 'photo_compare')?.reason).toMatch(/newborn/);
  });
  it('a newborn whose only other method is the advisory face check does not have enough methods', () => {
    const p = idPlan(profile('neonate_lt_3m', [], { has: { photo: true, nationalId: false, phone: false, motherLinked: false, guardian: false, biometric: true } }), 'med_admin');
    expect(methodsOf(p)).toEqual(['second_staff_attest', 'biometric']);
    expect(p.enoughMethods).toBe(false);
  });
});

describe('idPlan flag combinations', () => {
  it('elderly + no_fingerprint + visual_impairment: spoken first, face check kept (fingerprints do not affect it), photo kept', () => {
    const p = idPlan(profile('elderly', ['no_fingerprint', 'visual_impairment']), 'med_admin');
    expect(methodsOf(p)).toEqual(['patient_states_name_dob', 'phone_code', 'guardian_confirms', 'phone_stated', 'id_document', 'photo_compare', 'biometric']);
    expect(p.excluded.map((e) => e.method)).not.toContain('biometric');
    expect(p.notes.join(' ')).toMatch(/Never ask the patient to read or check the wristband/);
    expect(p.requiredPasses).toBe(2);
  });
  it('newborn without a linked mother falls back to guardian, phone and second staff', () => {
    const p = idPlan(profile('neonate_lt_3m', [], { has: { ...fullHas, motherLinked: false } }), 'med_admin');
    expect(methodsOf(p)).toEqual(['guardian_confirms', 'phone_code', 'phone_stated', 'second_staff_attest', 'biometric']);
    expect(p.excluded.find((e) => e.method === 'mother_mrn')?.reason).toMatch(/No mother linked/);
    expect(p.enoughMethods).toBe(true);
  });
  it('newborn with nothing on file but a second staff member is not enough for two checks', () => {
    const p = idPlan(
      profile('neonate_lt_3m', [], { has: { photo: false, nationalId: false, phone: false, motherLinked: false, guardian: false, biometric: false } }),
      'med_admin',
    );
    expect(methodsOf(p)).toEqual(['second_staff_attest']);
    expect(p.enoughMethods).toBe(false);
    expect(p.notes.join(' ')).toMatch(/override with a reason/);
  });
  it('unconscious adult with no ID: second staff first, then a face check if readable, photo, guardian; two passes, override expected', () => {
    const p = idPlan(profile('adult', ['unconscious_or_emergency', 'no_id']), 'chart_open');
    expect(methodsOf(p)).toEqual(['second_staff_attest', 'biometric', 'photo_compare', 'guardian_confirms', 'phone_code']);
    expect(p.phoneCodeTo).toBe('guardian');
    expect(p.methods[1].why).toMatch(/second staff member/);
    expect(p.requiredPasses).toBe(2);
    expect(p.overrideExpected).toBe(true);
  });
  it('unconscious adult with no photo and no relative: only second staff', () => {
    const p = idPlan(
      profile('adult', ['unconscious_or_emergency', 'no_id'], { has: { ...fullHas, photo: false, guardian: false, nationalId: false, biometric: false } }),
      'chart_open',
    );
    expect(methodsOf(p)).toEqual(['second_staff_attest']);
    expect(p.enoughMethods).toBe(false);
  });
  it('non-verbal adult with a guardian puts guardian first', () => {
    const p = idPlan(profile('adult', ['non_verbal']), 'med_admin');
    expect(methodsOf(p)[0]).toBe('guardian_confirms');
  });
  it('cognitive impairment without guardian has no guardian step', () => {
    const p = idPlan(profile('adult', ['cognitive_impairment'], { has: { ...fullHas, guardian: false } }), 'med_admin');
    expect(methodsOf(p)).toEqual(['phone_stated', 'id_document', 'photo_compare', 'biometric']);
    expect(p.excluded.find((e) => e.method === 'phone_code')?.reason).toMatch(/No phone number on file to send a code to/);
  });
  it('missing photo and phone are excluded with reasons; biometric is shown as not available, never counted', () => {
    const p = idPlan(profile('adult', [], { has: { ...fullHas, photo: false, phone: false, biometric: false } }), 'chart_open');
    expect(methodsOf(p)).toEqual(['patient_states_name_dob', 'id_document']);
    expect(excludedOf(p)).toEqual(expect.arrayContaining(['photo_compare', 'phone_stated']));
    expect(excludedOf(p)).not.toContain('biometric');
    expect(p.unavailable).toEqual([{ method: 'biometric', why: expect.stringMatching(/no usable photo on file/) }]);
  });
  it('children get the stricter face check and no ID card photo step', () => {
    const p = idPlan(profile('child', [], { ageYears: 9 }), 'med_admin');
    expect(p.methods.find((m) => m.method === 'biometric')?.why).toMatch(/stricter/);
    expect(p.methods.find((m) => m.method === 'id_document')?.why).toMatch(/no photo/);
  });
  it('adolescents state their own name and date of birth first, guardian second', () => {
    const p = idPlan(profile('child', [], { ageYears: 14 }), 'med_admin');
    expect(methodsOf(p).slice(0, 2)).toEqual(['patient_states_name_dob', 'guardian_confirms']);
  });
  it('children under 12 keep the guardian first', () => {
    expect(methodsOf(idPlan(profile('child', [], { ageYears: 9 }), 'med_admin'))[0]).toBe('guardian_confirms');
  });
  it('a minor is asked for a birth certificate or notification number, never a national ID', () => {
    const p = idPlan(profile('child', [], { ageYears: 8 }), 'med_admin');
    expect(p.methods.find((m) => m.method === 'id_document')?.why).toMatch(/birth certificate or birth notification number.*Only these two documents count for a child/);
    const none = idPlan(profile('child', [], { ageYears: 8, has: { ...fullHas, nationalId: false } }), 'med_admin');
    expect(none.excluded.find((e) => e.method === 'id_document')?.reason).toMatch(/No birth certificate or birth notification number/);
  });
  it('no Kenyan documents: id_document asks for the refugee, alien or passport number', () => {
    const p = idPlan(profile('adult', ['no_documents']), 'med_admin');
    expect(p.methods.find((m) => m.method === 'id_document')?.why).toMatch(/refugee, alien or UNHCR card or the passport/);
    expect(p.notes.join(' ')).toMatch(/Never ask for a Kenyan national ID/);
  });
  it('chart_open in a name alert group needs two checks', () => {
    const p = idPlan(profile('adult', [], { inNameAlertGroup: true }), 'chart_open');
    expect(p.requiredPasses).toBe(2);
    expect(p.notes[0]).toMatch(/similar name/);
  });
  it('chart_open outside an alert group needs one check', () => {
    expect(idPlan(profile('adult'), 'chart_open').requiredPasses).toBe(1);
  });
  it('is deterministic', () => {
    const a = JSON.stringify(idPlan(profile('elderly', ['visual_impairment']), 'lab_sample'));
    expect(JSON.stringify(idPlan(profile('elderly', ['visual_impairment']), 'lab_sample'))).toBe(a);
  });
});

describe('checkStep', () => {
  const facts: IdentityFacts = {
    names: ['Mohammed Ali'],
    dob: '1971-02-03',
    dobPrecision: 'day',
    idDocumentBidxs: ['bidx-id'],
    phoneBidxs: ['bidx-phone', 'bidx-guardian-phone'],
    motherMrn: null,
    guardians: [{ name: 'Amina Ali', relation: 'spouse' }],
  };
  it('name and DOB stated by the patient', () => {
    expect(checkStep({ method: 'patient_states_name_dob', statedName: 'Muhammad Ali', statedDob: '1971-02-03' }, facts)).toBe('pass');
    expect(checkStep({ method: 'patient_states_name_dob', statedName: 'Ali Mohamed', statedDob: '03/02/1971' }, facts)).toBe('pass');
    expect(checkStep({ method: 'patient_states_name_dob', statedName: 'Mohammed Ali', statedDob: '1958-10-11' }, facts)).toBe('fail');
    expect(checkStep({ method: 'patient_states_name_dob', statedName: 'Peter Otieno', statedDob: '1971-02-03' }, facts)).toBe('fail');
    expect(checkStep({ method: 'patient_states_name_dob', statedName: '', statedDob: '' }, facts)).toBe('fail');
  });
  it('year-only record DOB compares on year', () => {
    const f = { ...facts, dob: '1945-01-01', dobPrecision: 'year' as const };
    expect(checkStep({ method: 'patient_states_name_dob', statedName: 'Mohammed Ali', statedDob: '1945-06-30' }, f)).toBe('pass');
    expect(checkStep({ method: 'patient_states_name_dob', statedName: 'Mohammed Ali', statedDob: '1946-06-30' }, f)).toBe('fail');
  });
  it('unknown record DOB makes the spoken check unavailable', () => {
    expect(checkStep({ method: 'patient_states_name_dob', statedName: 'Mohammed Ali', statedDob: '1971-02-03' }, { ...facts, dob: null, dobPrecision: 'unknown' })).toBe('unavailable');
  });
  it('blind-index methods', () => {
    expect(checkStep({ method: 'id_document', valueBidx: 'bidx-id' }, facts)).toBe('pass');
    expect(checkStep({ method: 'id_document', valueBidx: 'other' }, facts)).toBe('fail');
    expect(checkStep({ method: 'id_document', valueBidx: 'x' }, { ...facts, idDocumentBidxs: [] })).toBe('unavailable');
    expect(checkStep({ method: 'phone_stated', valueBidx: 'bidx-guardian-phone' }, facts)).toBe('pass');
  });
  it('mother MRN', () => {
    const f = { ...facts, motherMrn: 'DEMO-000123' };
    expect(checkStep({ method: 'mother_mrn', value: 'demo 000123' }, f)).toBe('pass');
    expect(checkStep({ method: 'mother_mrn', value: 'DEMO-000124' }, f)).toBe('fail');
    expect(checkStep({ method: 'mother_mrn', value: 'DEMO-000123' }, facts)).toBe('unavailable');
  });
  it('guardian confirms', () => {
    expect(checkStep({ method: 'guardian_confirms', childName: 'Mohamed Ali', childDob: '1971-02-03', guardianName: 'Amina Ali' }, facts)).toBe('pass');
    expect(checkStep({ method: 'guardian_confirms', childName: 'Mohamed Ali', childDob: '1971-02-03', guardianName: 'Joseph Kamau' }, facts)).toBe('fail');
    expect(checkStep({ method: 'guardian_confirms', childName: 'x', childDob: 'y', guardianName: 'z' }, { ...facts, guardians: [] })).toBe('unavailable');
  });
  it('attestations and biometrics', () => {
    expect(checkStep({ method: 'photo_compare', attest: true }, facts)).toBe('pass');
    expect(checkStep({ method: 'photo_compare', attest: false }, facts)).toBe('fail');
    expect(checkStep({ method: 'second_staff_attest', attesterVerified: true, attesterIsSameUser: false }, facts)).toBe('pass');
    expect(checkStep({ method: 'second_staff_attest', attesterVerified: true, attesterIsSameUser: true }, facts)).toBe('fail');
    expect(checkStep({ method: 'biometric', outcome: 'unavailable' }, facts)).toBe('unavailable');
    expect(checkStep({ method: 'biometric', outcome: 'no_match' }, facts)).toBe('fail');
  });
});

describe('evaluateVerification', () => {
  const plan = idPlan(profile('adult'), 'med_admin');
  it('verified with two passes', () => {
    const r = evaluateVerification(plan, [
      { method: 'patient_states_name_dob', outcome: 'pass' },
      { method: 'id_document', outcome: 'pass' },
    ]);
    expect(r).toMatchObject({ result: 'verified', passes: 2, requiredPasses: 2 });
  });
  it('any failed step fails the check even with enough passes', () => {
    const r = evaluateVerification(plan, [
      { method: 'patient_states_name_dob', outcome: 'pass' },
      { method: 'id_document', outcome: 'pass' },
      { method: 'phone_stated', outcome: 'fail' },
    ]);
    expect(r.result).toBe('failed');
  });
  it('methods outside the plan and repeats do not count', () => {
    const r = evaluateVerification(plan, [
      { method: 'patient_states_name_dob', outcome: 'pass' },
      { method: 'patient_states_name_dob', outcome: 'pass' },
      { method: 'mother_mrn', outcome: 'pass' },
    ]);
    expect(r.passes).toBe(1);
    expect(r.result).toBe('failed');
    expect(r.steps.map((s) => s.outcome)).toEqual(['pass', 'skipped', 'skipped']);
  });
});

describe('parseStepValue', () => {
  it('parses JSON values', () => {
    expect(parseStepValue('patient_states_name_dob', JSON.stringify({ name: 'A B', dob: '1990-01-02' }))).toEqual({
      method: 'patient_states_name_dob',
      statedName: 'A B',
      statedDob: '1990-01-02',
    });
    expect(parseStepValue('guardian_confirms', JSON.stringify({ childName: 'C', childDob: '2020', guardianName: 'G' }))?.method).toBe('guardian_confirms');
    expect(parseStepValue('mother_mrn', ' DEMO-1 ')).toEqual({ method: 'mother_mrn', value: 'DEMO-1' });
  });
  it('rejects malformed values', () => {
    expect(parseStepValue('patient_states_name_dob', 'not json')).toBeNull();
    expect(parseStepValue('patient_states_name_dob', JSON.stringify({ name: 1 }))).toBeNull();
    expect(parseStepValue('photo_compare', 'x')).toBeNull();
    expect(parseStepValue('patient_states_name_dob', undefined)).toBeNull();
  });
});

describe('NullBiometricAdapter', () => {
  it('never claims a match', async () => {
    const a = new NullBiometricAdapter();
    expect(await a.available()).toBe(false);
    expect(await a.verify()).toEqual({ outcome: 'unavailable' });
  });
});
