import { z } from 'zod';
import { AgeBand, FlagSeverity, IdMethod, ObsFlag, OrderKind, OrderStatus, RuleCode, VerifContext, ConditionCategory } from './enums';
import type * as M from '../matching/types';
import { FEATURE_KEYS } from '../matching/types';
import type * as I from '../identity/types';
import type * as W from '../watchdog/types';
import type * as S from '../summary/types';
import type * as A from '../ai/types';

/*
 * The pure engines (lib/matching, lib/identity, lib/watchdog, lib/summary, lib/ai) own their
 * TypeScript types. Contracts re-export them and add the Zod schemas for the shapes that cross
 * the wire. The Exact<> checks at the bottom fail typecheck if the two ever drift apart.
 */

export type {
  IdentityInput,
  MatchResult,
  MatchContext,
  MatchConflict,
  NormalizedName,
  ParsedDob,
  NameAlertPerson,
  NameAlert as EngineNameAlert,
} from '../matching/types';
export type {
  IdProfile,
  PlanMethod,
  ExcludedMethod,
  BiometricAdapter,
  BiometricOutcome,
  IdentityFacts,
  StepEvidence,
  StepResult,
  VerificationOutcome,
} from '../identity/types';
export type { PatientContext, WatchdogOrder, WatchdogInput, WatchdogResult, KbEntry } from '../watchdog/types';
export type { ConfirmedRecord, SummaryOrderInput, SummaryPatientInput } from '../summary/types';
export type { AiResult, CaseReview } from '../ai/types';
export type { ConsistencyContext, ConsistencyRecord, ConsistencyFlag as EngineConsistencyFlag, ConsistencyResult } from '../consistency/types';
export type { PatientIdentity, DuplicateCandidate } from '../matching/types';

export const FeatureKey = z.enum(FEATURE_KEYS);
export const FeatureOutcome = z.enum(['match', 'partial', 'mismatch', 'missing']);
export const FeatureResult = z.object({ key: FeatureKey, outcome: FeatureOutcome, points: z.number(), detail: z.string() });
export type FeatureResult = z.infer<typeof FeatureResult>;

export const IdPlan = z.object({
  version: z.literal('p1'),
  ageBand: AgeBand,
  context: VerifContext,
  requiredPasses: z.union([z.literal(1), z.literal(2)]),
  methods: z.array(z.object({ method: IdMethod, why: z.string() })),
  unavailable: z.array(z.object({ method: IdMethod, why: z.string() })),
  excluded: z.array(z.object({ method: IdMethod, reason: z.string() })),
  enoughMethods: z.boolean(),
  overrideExpected: z.boolean(),
  overrideAllowed: z.literal(true),
  notes: z.array(z.string()),
  risk: z.object({ level: z.enum(['low', 'high']), reasons: z.array(z.string()) }),
  supportOnly: z.array(IdMethod),
  phoneCodeTo: z.enum(['patient', 'guardian']).nullable().optional(),
});
export type IdPlan = z.infer<typeof IdPlan>;

export const FlagEvidence = z.object({
  sourceRecordIds: z.array(z.string()),
  otherPatientId: z.string().optional(),
  otherDisplayName: z.string().optional(),
  otherBedLabel: z.string().nullable().optional(),
  otherMrnTail: z.string().nullable().optional(),
  fitSelf: z.number().optional(),
  fitOther: z.number().optional(),
  nameSimilarity: z.number().optional(),
  matchedFacts: z.array(z.string()).optional(),
});
export type FlagEvidence = z.infer<typeof FlagEvidence>;

export const WatchdogFlagResult = z.object({ ruleCode: RuleCode, severity: FlagSeverity, message: z.string(), evidence: FlagEvidence });
export type WatchdogFlagResult = z.infer<typeof WatchdogFlagResult>;

/* Clinical rows as served by GET /api/source-records/:id */

export const Observation = z.object({
  id: z.string(),
  code: z.string(),
  rawName: z.string(),
  valueNum: z.number().nullable(),
  valueText: z.string().nullable(),
  unit: z.string().nullable(),
  refLow: z.number().nullable(),
  refHigh: z.number().nullable(),
  flag: ObsFlag.nullable(),
  effectiveAt: z.string(),
});
export type Observation = z.infer<typeof Observation>;

export const Condition = z.object({
  id: z.string(),
  category: ConditionCategory,
  code: z.string().nullable(),
  text: z.string(),
  clinicalStatus: z.string(),
  onset: z.string().nullable(),
});
export type Condition = z.infer<typeof Condition>;

export const Medication = z.object({
  id: z.string(),
  drug: z.string(),
  drugCode: z.string().nullable(),
  dose: z.string().nullable(),
  route: z.string().nullable(),
  frequency: z.string().nullable(),
  status: z.string(),
  startDate: z.string().nullable(),
  endDate: z.string().nullable(),
});
export type Medication = z.infer<typeof Medication>;

export const Note = z.object({ id: z.string(), kind: z.string(), text: z.string() });
export type Note = z.infer<typeof Note>;

/* Structured summary (D9: every item cites its source records) */

export const SummaryItem = z.object({ text: z.string(), sourceRecordIds: z.array(z.string()), at: z.string().nullable() });
export type SummaryItem = z.infer<typeof SummaryItem>;

export const SummaryResultItem = SummaryItem.extend({
  code: z.string(),
  testName: z.string(),
  value: z.string(),
  unit: z.string().nullable(),
  flag: ObsFlag.nullable(),
  previous: z.array(z.object({ value: z.string(), at: z.string(), sourceRecordId: z.string() })),
});
export type SummaryResultItem = z.infer<typeof SummaryResultItem>;

export const SummaryOrderItem = SummaryItem.extend({
  id: z.string(),
  kind: OrderKind,
  display: z.string(),
  status: OrderStatus,
  dueAt: z.string().nullable(),
});
export type SummaryOrderItem = z.infer<typeof SummaryOrderItem>;

export const StructuredSummary = z.object({
  patientId: z.string(),
  generatedAt: z.string(),
  photo: z.boolean(),
  allergies: z.array(SummaryItem),
  problems: z.array(SummaryItem),
  medications: z.array(SummaryItem),
  results: z.array(SummaryResultItem),
  events: z.array(SummaryItem),
  orders: z.array(SummaryOrderItem),
  contradictions: z.array(SummaryItem),
  recordCount: z.number().int(),
  sourceRecordIds: z.array(z.string()),
});
export type StructuredSummary = z.infer<typeof StructuredSummary>;

/* AI (opt-in). Citations are source record uuids after alias mapping. */

export const SummarySection = z.enum(['problems', 'medicines', 'results', 'events', 'allergies', 'contradictions']);
export const AiSummary = z.object({
  sentences: z.array(z.object({ section: SummarySection, text: z.string(), sourceRecordIds: z.array(z.string()) })),
  model: z.string(),
  promptVersion: z.string(),
  generatedAt: z.string(),
  droppedSentences: z.number().int(),
});
export type AiSummary = z.infer<typeof AiSummary>;

export const AiExplanation = z.object({
  text: z.string(),
  sourceRecordIds: z.array(z.string()),
  model: z.string(),
  promptVersion: z.string(),
  generatedAt: z.string(),
});
export type AiExplanation = z.infer<typeof AiExplanation>;

type Exact<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const drift: [
  Exact<FeatureResult, M.FeatureResult>,
  Exact<Omit<IdPlan, 'context'>, Omit<I.IdPlan, 'context'>>,
  Exact<FlagEvidence, W.FlagEvidence>,
  Exact<WatchdogFlagResult, W.WatchdogFlag>,
  Exact<StructuredSummary, S.StructuredSummary>,
  Exact<AiSummary, A.AiSummary>,
  Exact<AiExplanation, A.AiExplanation>,
] = [true, true, true, true, true, true, true];
void drift;
