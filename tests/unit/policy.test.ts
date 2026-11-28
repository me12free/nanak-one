import { describe, expect, it } from 'vitest';
import {
  ID_METHODS, IDENTIFIERS, POLICY, POLICY_GROUPS, TOUCHPOINTS, ageBandFor, identifierPolicyViolations, idPlan, nextBestIdentifier, policyGroup,
  type Identifier, type IdProfile,
} from '../../src/lib/identity';

const Y = 365.25;

describe('identifier policy data', () => {
  it('every group lists only known identifiers, and planMethods only known methods', () => {
    for (const g of POLICY_GROUPS) {
      for (const i of POLICY.groups[g].strongest) expect(IDENTIFIERS).toContain(i);
      for (const a of POLICY.groups[g].avoid) expect(IDENTIFIERS).toContain(a.identifier);
    }
    for (const list of Object.values(POLICY.planMethods)) for (const m of list) expect(ID_METHODS).toContain(m);
    for (const i of IDENTIFIERS) expect(POLICY.identifiers[i].label.length).toBeGreaterThan(3);
  });
  it('every touchpoint needs at least two identifiers and bed or queue numbers never count', () => {
    for (const t of TOUCHPOINTS) expect(POLICY.minimumPerTouchpoint[t]).toBeGreaterThanOrEqual(2);
    const never = POLICY.neverCounts.map((n) => n.identifier);
    expect(never).toEqual(expect.arrayContaining(['bed_number', 'queue_number', 'wristband_scan']));
    for (const g of POLICY_GROUPS) for (const n of never) expect(POLICY.groups[g].strongest as string[]).not.toContain(n);
  });
  it('carries the validation note', () => {
    expect(POLICY.status).toMatch(/validated by the hospital's clinical and data protection leads/);
  });
});

describe('policyGroup', () => {
  it.each([
    [3, [], 'newborn'],
    [27, [], 'newborn'],
    [28, [], 'infant_child'],
    [Math.floor(11 * Y) + 10, [], 'infant_child'],
    [Math.floor(12 * Y) + 1, [], 'adolescent'],
    [Math.floor(17 * Y) + 300, [], 'adolescent'],
    [Math.floor(18 * Y) + 1, [], 'adult'],
    [Math.floor(70 * Y), [], 'elderly'],
    [Math.floor(30 * Y), ['no_kenyan_documents'], 'no_documents'],
    [Math.floor(30 * Y), ['unconscious_or_emergency'], 'unidentified'],
    [null, ['unconscious_or_emergency'], 'unidentified'],
    [null, [], 'adult'],
  ] as const)('%s days %j -> %s', (ageDays, flags, group) => {
    expect(policyGroup({ ageDays, flags: [...flags] })).toBe(group);
  });
});

describe('INVARIANT: a minor is never asked for a national ID', () => {
  const now = new Date('2026-11-29T08:00:00Z');
  for (let d = 0; d < 18 * 365; d += 30) {
    it(`age ${d} days`, () => {
      const group = policyGroup({ ageDays: d });
      expect(POLICY.groups[group].strongest).not.toContain('national_id');
      const used: Identifier[] = [];
      for (let k = 0; k < 8; k++) {
        const next = nextBestIdentifier(group, used);
        if (!next) break;
        expect(next.identifier).not.toBe('national_id');
        used.push(next.identifier);
      }
      const dob = new Date(now.getTime() - d * 86_400_000).toISOString().slice(0, 10);
      const a = ageBandFor(dob, 'day', now);
      const profile: IdProfile = {
        ageBand: a.ageBand, ageYears: a.ageYears, ageUnknown: false, flags: [], inNameAlertGroup: false,
        has: { photo: true, nationalId: true, phone: true, motherLinked: true, guardian: true, biometric: true },
      };
      for (const m of idPlan(profile, 'med_admin').methods) expect(m.why).not.toMatch(/national id/i);
    });
  }
});

describe('nextBestIdentifier', () => {
  it('skips what was used and what is not available', () => {
    expect(nextBestIdentifier('adult')?.identifier).toBe('name_and_dob_stated');
    expect(nextBestIdentifier('adult', ['name_and_dob_stated'])?.identifier).toBe('national_id');
    expect(nextBestIdentifier('adult', ['name_and_dob_stated'], ['phone', 'photo'])?.identifier).toBe('phone');
    expect(nextBestIdentifier('newborn')?.label).toBe("Mother's hospital number");
    expect(nextBestIdentifier('no_documents', ['name_and_dob_stated'])?.identifier).toBe('refugee_or_alien_id');
    expect(nextBestIdentifier('adult', [...IDENTIFIERS])).toBeNull();
  });
});

describe('POLICY_VIOLATION', () => {
  it('a minor holding a national ID raises a violation', () => {
    expect(identifierPolicyViolations({ ageDays: 9 * 365, hasNationalId: true })).toEqual([
      expect.objectContaining({ ruleCode: 'POLICY_VIOLATION', severity: 'medium' }),
    ]);
    expect(identifierPolicyViolations({ ageDays: 30 * 365, hasNationalId: true })).toEqual([]);
    expect(identifierPolicyViolations({ ageDays: 9 * 365, hasNationalId: false })).toEqual([]);
    expect(identifierPolicyViolations({ ageDays: null, hasNationalId: true })).toEqual([]);
  });
});
