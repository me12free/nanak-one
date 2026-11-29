import raw from './policy.json';
import type { AgeBand, IdFlag, IdMethod } from './types';

export const POLICY_GROUPS = ['newborn', 'infant_child', 'adolescent', 'adult', 'elderly', 'no_documents', 'unidentified'] as const;
export type PolicyGroup = (typeof POLICY_GROUPS)[number];

export const IDENTIFIERS = [
  'name_and_dob_stated', 'national_id', 'birth_certificate', 'sha_number', 'refugee_or_alien_id', 'passport', 'phone',
  'guardian_phone', 'sms_code', 'mother_mrn', 'guardian_confirms', 'photo', 'second_staff', 'temporary_alias', 'biometric',
] as const;
export type Identifier = (typeof IDENTIFIERS)[number];

export const TOUCHPOINTS = ['registration', 'queue_call', 'triage', 'consultation', 'lab', 'pharmacy', 'ward', 'imaging'] as const;
export type Touchpoint = (typeof TOUCHPOINTS)[number];

export interface GroupPolicy {
  label: string;
  match: { minAgeDays?: number; maxAgeDays?: number; minAgeYears?: number; maxAgeYears?: number; flag?: string };
  strongest: Identifier[];
  avoid: { identifier: Identifier; reason: string }[];
}

export interface IdentifierPolicy {
  version: string;
  status: string;
  neverCounts: { identifier: string; reason: string }[];
  minimumPerTouchpoint: Record<Touchpoint, number>;
  identifiers: Record<Identifier, { label: string; method: IdMethod | null }>;
  groups: Record<PolicyGroup, GroupPolicy>;
  planMethods: Record<AgeBand, IdMethod[]>;
  riskRules: { lowRisk: string; highRiskContexts: Record<string, string>; nameAlert: string; emergency: string };
  smsCode: { digits: number; expiresMinutes: number; maxAttempts: number; sendsPerPatientPer10Min: number; sendsPerStaffPer10Min: number; sharedPhone: string };
}

/** The identifier policy is data (policy.json) so the hospital can review and change it without code changes. */
export const POLICY = raw as IdentifierPolicy;

/** Extra flag, besides the identity profile flags, for patients with no Kenyan documents. */
export type PolicyFlag = IdFlag | 'no_kenyan_documents';

export function policyGroup(p: { ageDays: number | null; flags?: readonly PolicyFlag[] }): PolicyGroup {
  const flags = p.flags ?? [];
  if (flags.includes('unconscious_or_emergency')) return 'unidentified';
  const noDocs = flags.includes('no_kenyan_documents') || flags.includes('no_documents');
  if (p.ageDays === null) return noDocs ? 'no_documents' : 'adult';
  const years = Math.floor(p.ageDays / 365.25);
  if (p.ageDays < 28) return 'newborn';
  if (years < 12) return 'infant_child';
  if (years < 18) return 'adolescent';
  if (noDocs) return 'no_documents';
  return years >= 65 ? 'elderly' : 'adult';
}

export function identifierLabel(id: Identifier): string {
  return POLICY.identifiers[id].label;
}

/** Strongest identifier for this group that staff have not used yet and that is available for this patient. */
export function nextBestIdentifier(
  group: PolicyGroup,
  alreadyUsed: readonly Identifier[] = [],
  available?: readonly Identifier[],
): { identifier: Identifier; label: string } | null {
  const avoid = new Set(POLICY.groups[group].avoid.map((a) => a.identifier));
  const next = POLICY.groups[group].strongest.find(
    (i) => !avoid.has(i) && !alreadyUsed.includes(i) && (!available || available.includes(i)),
  );
  return next ? { identifier: next, label: identifierLabel(next) } : null;
}

export function isMinor(ageDays: number | null): boolean {
  return ageDays !== null && ageDays < 18 * 365.25;
}

export interface PolicyViolation {
  ruleCode: 'POLICY_VIOLATION';
  severity: 'medium';
  message: string;
}

/** A minor with a national ID on file almost always has the guardian's ID recorded by mistake. */
export function identifierPolicyViolations(p: { ageDays: number | null; hasNationalId: boolean }): PolicyViolation[] {
  if (!p.hasNationalId || !isMinor(p.ageDays)) return [];
  return [
    {
      ruleCode: 'POLICY_VIOLATION',
      severity: 'medium',
      message:
        "A national ID is recorded for a patient under 18. It is probably the parent's or guardian's ID. Record the birth certificate number instead and keep the guardian's ID on the guardian.",
    },
  ];
}
