import {
  identifierPolicyViolations,
  nextBestIdentifier,
  policyGroup,
  type Identifier,
  type PolicyFlag,
  type PolicyGroup,
  type PolicyViolation,
} from '../identity/policy';
import { explainPair } from './score';
import type { FeatureResult, IdentityInput, MatchBand, MatchConflict, MatchContext, PatientIdentity } from './types';

export const REGISTRATION_VERDICTS = ['likely_existing', 'possibly_existing', 'new'] as const;
export type RegistrationVerdict = (typeof REGISTRATION_VERDICTS)[number];

export interface RegistrationInput {
  identity: Omit<IdentityInput, 'id'>;
  ageDays: number | null;
  flags?: PolicyFlag[];
  /** Identifiers the clerk has already taken from the person at the desk. */
  identifiersProvided: Identifier[];
}

export interface RegistrationCandidate {
  patientId: string;
  mrn: string;
  score: number;
  band: MatchBand;
  features: FeatureResult[];
  conflicts: MatchConflict[];
}

export interface RegistrationCheck {
  verdict: RegistrationVerdict;
  candidates: RegistrationCandidate[];
  group: PolicyGroup;
  askNext: { identifier: Identifier; label: string } | null;
  policyViolations: PolicyViolation[];
}

const MAX_CANDIDATES = 5;
const POSSIBLE = 35;
const STRONG = 60;

/**
 * Search before create: scores the person at the desk against the index and says whether
 * they are probably already registered, and which identifier to ask for next. Never registers or links.
 */
export function registrationCheck(input: RegistrationInput, index: PatientIdentity[], ctx?: MatchContext): RegistrationCheck {
  const rec: IdentityInput = { ...input.identity, id: 'new' };
  const candidates: RegistrationCandidate[] = index
    .map((p) => ({ p, e: explainPair(rec, p, ctx) }))
    .filter(({ e }) => e.score >= POSSIBLE && !e.conflicts.includes('same_id_different_name'))
    .sort((a, b) => b.e.score - a.e.score || a.p.id.localeCompare(b.p.id))
    .slice(0, MAX_CANDIDATES)
    .map(({ p, e }) => ({ patientId: p.id, mrn: p.mrn, score: e.score, band: e.score >= STRONG ? 'strong' : 'possible', features: e.features, conflicts: e.conflicts }));

  const top = candidates[0];
  const verdict: RegistrationVerdict = !top ? 'new' : top.band === 'strong' && (candidates[1]?.score ?? 0) < STRONG ? 'likely_existing' : 'possibly_existing';
  const group = policyGroup({ ageDays: input.ageDays, flags: input.flags });
  const askNext = verdict === 'likely_existing' && input.identifiersProvided.length >= 2 ? null : nextBestIdentifier(group, input.identifiersProvided);
  const policyViolations = identifierPolicyViolations({ ageDays: input.ageDays, hasNationalId: !!input.identity.nationalIdBidx });
  return { verdict, candidates, group, askNext, policyViolations };
}
