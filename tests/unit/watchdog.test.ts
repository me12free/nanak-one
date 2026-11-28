import { describe, expect, it } from 'vitest';
import { nameSimilarity } from '../../src/lib/matching';
import { KB, evaluateOrder, fitScore, kbEntry, type PatientContext, type WatchdogInput } from '../../src/lib/watchdog';

const now = new Date('2026-11-28T10:00:00Z');
const Y = 365;

function ctx(over: Partial<PatientContext> & { patientId: string; displayName: string }): PatientContext {
  return {
    bedLabel: null,
    mrnTail: null,
    ageDays: 40 * Y,
    sex: 'male',
    conditions: [],
    allergies: [],
    activeDrugs: [],
    recentLabs: [],
    lastActions: [],
    ...over,
  };
}

const mohammed = ctx({
  patientId: 'P-MOH',
  displayName: 'ALI, Mohammed',
  bedLabel: '3',
  mrnTail: '0233',
  ageDays: 55 * Y,
  conditions: [{ code: 'B54', text: 'Malaria', sourceRecordId: 'SR-M1' }],
  activeDrugs: [{ drugCode: 'ARTEMETHER_LUMEFANTRINE', sourceRecordId: 'SR-M2' }],
  recentLabs: [{ code: 'MALARIA_RDT', flag: 'POS', at: '2026-11-27T08:00:00Z', sourceRecordId: 'SR-M3' }],
});

const muhammad = ctx({
  patientId: 'P-MUH',
  displayName: 'ALI, Muhammad',
  bedLabel: '9',
  mrnTail: '0417',
  ageDays: 68 * Y,
  conditions: [{ code: 'E11.9', text: 'Type 2 diabetes mellitus', sourceRecordId: 'SR-U1' }],
  recentLabs: [{ code: 'HBA1C', flag: 'H', at: '2026-11-20T08:00:00Z', sourceRecordId: 'SR-U2' }],
  activeDrugs: [{ drugCode: 'INSULIN_SOLUBLE', sourceRecordId: 'SR-U3' }],
});

const bystander = ctx({ patientId: 'P-OTH', displayName: 'OTIENO, Brian', bedLabel: '5', mrnTail: '0555' });

function input(over: Partial<WatchdogInput> & { code: string }): WatchdogInput {
  const { code, ...rest } = over;
  const entry = kbEntry(code);
  return {
    order: {
      id: 'O1',
      kind: entry?.kind ?? 'medication',
      code,
      display: entry?.display ?? code,
      rawOrderedName: null,
      patientId: rest.presentPatient?.patientId ?? mohammed.patientId,
      sourceRecordId: 'SR-ORDER',
    },
    presentPatient: mohammed,
    orderPatient: rest.presentPatient ?? mohammed,
    neighbours: [],
    now,
    nameSim: (a, b) => nameSimilarity(a, b),
    ...rest,
  };
}

describe('kb', () => {
  it('has about 30 entries with unique codes', () => {
    expect(KB.length).toBeGreaterThanOrEqual(28);
    expect(new Set(KB.map((e) => e.code)).size).toBe(KB.length);
  });
  it('covers the demo set', () => {
    for (const c of ['INSULIN_SOLUBLE', 'METFORMIN', 'ARTEMETHER_LUMEFANTRINE', 'AMOXICILLIN', 'CEFTRIAXONE', 'FUROSEMIDE', 'WARFARIN', 'ENOXAPARIN', 'RHZE', 'PARACETAMOL', 'OXYTOCIN', 'DOXYCYCLINE', 'ASPIRIN', 'SALBUTAMOL', 'IRON_SUCROSE', 'HBA1C', 'MALARIA_RDT', 'FBC', 'UEC', 'INR', 'PSA', 'HCG', 'GENEXPERT', 'XR_CHEST', 'US_OBSTETRIC', 'CT_HEAD', 'MAMMOGRAM'])
      expect(kbEntry(c), c).toBeDefined();
  });
});

describe('fitScore', () => {
  it('scores indications, lab triggers and continuation', () => {
    const f = fitScore(kbEntry('INSULIN_SOLUBLE')!, muhammad);
    expect(f.score).toBe(3 + 2 + 1);
    expect(f.sourceRecordIds).toEqual(['SR-U1', 'SR-U2', 'SR-U3']);
    expect(fitScore(kbEntry('INSULIN_SOLUBLE')!, mohammed).score).toBe(0);
    expect(fitScore(kbEntry('ARTEMETHER_LUMEFANTRINE')!, mohammed).score).toBe(3 + 2 + 1);
  });
  it('penalises allergy, sex and age violations', () => {
    const allergic = ctx({ patientId: 'A', displayName: 'A', allergies: [{ classCode: 'PENICILLIN', text: 'Penicillin allergy (rash)', sourceRecordId: 'SR-A' }] });
    expect(fitScore(kbEntry('AMOXICILLIN')!, allergic).score).toBe(-5);
    expect(fitScore(kbEntry('PSA')!, ctx({ patientId: 'F', displayName: 'F', sex: 'female' })).score).toBe(-5);
  });
});

describe('evaluateOrder', () => {
  it('FLAGSHIP: insulin on Mohammed Ali (malaria) while Muhammad Ali has type 2 diabetes gives BETTER_FIT_OTHER', () => {
    const r = evaluateOrder(input({ code: 'INSULIN_SOLUBLE', neighbours: [muhammad, bystander] }));
    expect(r.verdict).toBe('block');
    const f = r.flags.find((x) => x.ruleCode === 'BETTER_FIT_OTHER')!;
    expect(f.severity).toBe('block');
    expect(f.evidence).toMatchObject({ otherPatientId: 'P-MUH', otherBedLabel: '9', otherMrnTail: '0417', fitSelf: 0, fitOther: 6 });
    expect(f.evidence.sourceRecordIds).toEqual(['SR-U1', 'SR-U2', 'SR-U3']);
    expect(f.message).toBe(
      'This soluble insulin order fits ALI, Muhammad (Bed 9, MRN ..0417, confirmed Type 2 diabetes mellitus, high HbA1c, already on soluble insulin) better than this patient (no diabetes record). Possible wrong patient.',
    );
    expect(r.flags.map((x) => x.ruleCode)).toContain('NO_INDICATION');
    expect(r.fitSelf).toBe(0);
    expect(r.engineVersion).toBe('w1');
    expect(r.kbVersion).toBe('kb1');
  });

  it('the same insulin order on Muhammad Ali passes', () => {
    const r = evaluateOrder(input({ code: 'INSULIN_SOLUBLE', presentPatient: muhammad, neighbours: [mohammed] }));
    expect(r.verdict).toBe('pass');
    expect(r.flags).toEqual([]);
  });

  it('PATIENT_MISMATCH: order for Muhammad (Bed 9) but Mohammed (Bed 3) was verified is a hard stop', () => {
    const base = input({ code: 'INSULIN_SOLUBLE', presentPatient: mohammed, orderPatient: muhammad });
    const r = evaluateOrder({ ...base, order: { ...base.order, patientId: 'P-MUH' } });
    expect(r.verdict).toBe('hard_stop');
    expect(r.flags).toHaveLength(1);
    expect(r.flags[0].ruleCode).toBe('PATIENT_MISMATCH');
    expect(r.flags[0].message).toBe(
      'This order is for ALI, Muhammad (Bed 9, MRN ..0417). The patient you verified is ALI, Mohammed (Bed 3, MRN ..0233). Do not continue with this patient.',
    );
    expect(r.flags[0].evidence.nameSimilarity).toBe(1);
  });

  it('IDENTITY_UNRESOLVED: an order with no confirmed patient is a hard stop', () => {
    const base = input({ code: 'PARACETAMOL' });
    const r = evaluateOrder({ ...base, order: { ...base.order, patientId: null }, orderPatient: null });
    expect(r.verdict).toBe('hard_stop');
    expect(r.flags[0].ruleCode).toBe('IDENTITY_UNRESOLVED');
  });

  it('ALLERGY: amoxicillin for a confirmed penicillin allergy blocks', () => {
    const p = ctx({
      patientId: 'P-PEN', displayName: 'WAFULA, Joseph',
      conditions: [{ code: 'J18.9', text: 'Pneumonia', sourceRecordId: 'SR-P1' }],
      allergies: [{ classCode: 'PENICILLIN', text: 'Penicillin allergy (anaphylaxis 2019)', sourceRecordId: 'SR-P2' }],
    });
    const r = evaluateOrder(input({ code: 'AMOXICILLIN', presentPatient: p }));
    expect(r.verdict).toBe('block');
    expect(r.flags.map((f) => f.ruleCode)).toEqual(['ALLERGY']);
    expect(r.flags[0].evidence.sourceRecordIds).toEqual(['SR-P2']);
    expect(r.flags[0].message).toMatch(/Penicillin allergy/);
  });

  it('AGE: doxycycline in a 6-year-old blocks', () => {
    const child = ctx({ patientId: 'P-KID', displayName: 'OMONDI, Kevin', ageDays: 6 * Y + 100, conditions: [{ code: 'J18.9', text: 'Pneumonia', sourceRecordId: 'SR-K' }] });
    const r = evaluateOrder(input({ code: 'DOXYCYCLINE', presentPatient: child }));
    expect(r.verdict).toBe('block');
    expect(r.flags.map((f) => f.ruleCode)).toEqual(['AGE']);
    expect(r.flags[0].message).toBe('Doxycycline is not used for patients under 8 years. This patient is 6 years old.');
  });

  it('AGE: aspirin in a 3-day-old and adult limits on a neonate', () => {
    const baby = ctx({ patientId: 'P-NB', displayName: 'Baby', ageDays: 3, sex: 'female' });
    const r = evaluateOrder(input({ code: 'ASPIRIN', presentPatient: baby }));
    expect(r.flags.map((f) => f.ruleCode)).toContain('AGE');
    expect(r.flags.find((f) => f.ruleCode === 'AGE')!.message).toMatch(/3 days old/);
  });

  it('SEX: PSA on a female patient blocks', () => {
    const f = ctx({ patientId: 'P-F', displayName: 'KAUR, Gurpreet', sex: 'female' });
    const r = evaluateOrder(input({ code: 'PSA', presentPatient: f }));
    expect(r.verdict).toBe('block');
    expect(r.flags.map((x) => x.ruleCode)).toContain('SEX');
    expect(r.flags.find((x) => x.ruleCode === 'SEX')!.message).toBe(
      'PSA (prostate specific antigen) is only for male patients. This patient is recorded as female.',
    );
  });

  it('SEX: obstetric ultrasound on a male patient blocks', () => {
    const r = evaluateOrder(input({ code: 'US_OBSTETRIC', presentPatient: bystander }));
    expect(r.flags.map((x) => x.ruleCode)).toContain('SEX');
  });

  it('SEX: unknown sex does not flag', () => {
    const u = ctx({ patientId: 'P-U', displayName: 'Unknown male ED-03', sex: 'unknown' });
    expect(evaluateOrder(input({ code: 'HCG', presentPatient: u })).flags.map((x) => x.ruleCode)).not.toContain('SEX');
  });

  it('DUPLICATE: paracetamol given 2 hours ago blocks; 5 hours ago passes', () => {
    const recent = { ...mohammed, lastActions: [{ orderCode: 'PARACETAMOL', at: '2026-11-28T08:00:00Z' }] };
    const r = evaluateOrder(input({ code: 'PARACETAMOL', presentPatient: recent }));
    expect(r.verdict).toBe('block');
    expect(r.flags[0].ruleCode).toBe('DUPLICATE');
    expect(r.flags[0].message).toBe('Paracetamol was already given 2 hours ago. The minimum interval is 4 hours.');
    const old = { ...mohammed, lastActions: [{ orderCode: 'PARACETAMOL', at: '2026-11-28T05:00:00Z' }] };
    expect(evaluateOrder(input({ code: 'PARACETAMOL', presentPatient: old })).verdict).toBe('pass');
  });

  it('NO_INDICATION alone is a warning', () => {
    const r = evaluateOrder(input({ code: 'FUROSEMIDE', presentPatient: bystander }));
    expect(r.verdict).toBe('warn');
    expect(r.flags[0].ruleCode).toBe('NO_INDICATION');
  });

  it('screening orders with no indication list do not warn', () => {
    expect(evaluateOrder(input({ code: 'FBC', presentPatient: bystander })).verdict).toBe('pass');
    expect(evaluateOrder(input({ code: 'XR_CHEST', presentPatient: bystander })).verdict).toBe('pass');
  });

  it('BETTER_FIT_OTHER via the ordered name when fit is only slightly better', () => {
    const selfLow = ctx({ patientId: 'P-S', displayName: 'KAMAU, Grace Wanjiku', sex: 'female', conditions: [] });
    const other = ctx({
      patientId: 'P-O', displayName: 'KAMAU, Grace Wanjiru', sex: 'female', bedLabel: '12', mrnTail: '0912',
      conditions: [],
      recentLabs: [{ code: 'HB', flag: 'L', at: '2026-11-27T00:00:00Z', sourceRecordId: 'SR-HB' }],
    });
    const base = input({ code: 'IRON_SUCROSE', presentPatient: selfLow, neighbours: [other] });
    const noName = evaluateOrder(base);
    expect(noName.flags.map((f) => f.ruleCode)).not.toContain('BETTER_FIT_OTHER');
    const withName = evaluateOrder({ ...base, order: { ...base.order, rawOrderedName: 'Grace Wanjiru Kamau' } });
    expect(withName.flags.map((f) => f.ruleCode)).toContain('BETTER_FIT_OTHER');
  });

  it('an order code outside the rule set only runs identity rules', () => {
    expect(evaluateOrder(input({ code: 'UNKNOWN_DRUG' })).verdict).toBe('pass');
  });

  it('flags are sorted by severity and the verdict is the maximum', () => {
    const p = ctx({
      patientId: 'P-X', displayName: 'X', ageDays: 5 * Y,
      allergies: [{ classCode: 'TETRACYCLINE', text: 'Tetracycline allergy', sourceRecordId: 'SR-X' }],
    });
    const r = evaluateOrder(input({ code: 'DOXYCYCLINE', presentPatient: p }));
    expect(r.verdict).toBe('block');
    expect(r.flags.map((f) => f.severity)).toEqual(['block', 'block', 'warn']);
  });

  it('is deterministic', () => {
    const a = JSON.stringify(evaluateOrder(input({ code: 'INSULIN_SOLUBLE', neighbours: [bystander, muhammad] })));
    const b = JSON.stringify(evaluateOrder(input({ code: 'INSULIN_SOLUBLE', neighbours: [muhammad, bystander] })));
    expect(a).toBe(b);
  });
});
