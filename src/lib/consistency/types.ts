import type { Sex } from '../matching/types';
import type { ConfirmedRecord } from '../summary/types';
import type { OrderKind } from '../watchdog/types';
import type { Identifier, PolicyFlag, Touchpoint } from '../identity/policy';

export const CONSISTENCY_VERSION = 'c2' as const;

export const CONSISTENCY_RULES = [
  'SEX_CONFLICT',
  'AGE_CONFLICT',
  'DX_RX_MISMATCH',
  'LAB_WITHOUT_ORDER',
  'ORDER_WITHOUT_RESULT',
  'BLOODGROUP_CONFLICT',
  'ALLERGY_DISPENSED',
  'TRIAGE_DX_CONFLICT',
  'POLICY_VIOLATION',
  'TIMELINE',
  'DOSE_AGE',
  'NOTE_SEX',
  'RX_NOT_ORDERED',
] as const;
export type ConsistencyRule = (typeof CONSISTENCY_RULES)[number];

export const CONSISTENCY_SEVERITIES = ['low', 'medium', 'high'] as const;
export type ConsistencySeverity = (typeof CONSISTENCY_SEVERITIES)[number];

/** A confirmed record plus the sex it was recorded with at that stage. Triage complaints are notes of kind 'triage'. */
export interface ConsistencyRecord extends ConfirmedRecord {
  recordedSex: Sex;
}

export interface ConsistencyOrder {
  id: string;
  kind: OrderKind;
  code: string;
  display: string;
  orderedAt: string;
  status: 'active' | 'completed' | 'cancelled';
  sourceRecordId: string;
}

export interface ConsistencyPatient {
  id: string;
  displayName: string;
  sex: Sex;
  /** Whole days, null when DOB is unknown. */
  ageDays: number | null;
  /** A national ID number is on file for this patient (POLICY_VIOLATION for minors). */
  hasNationalId?: boolean;
  flags?: PolicyFlag[];
}

export const RECOMMENDED_ACTIONS = ['allow', 'warn', 'hold', 'ask_identifier', 'review'] as const;
export type RecommendedAction = (typeof RECOMMENDED_ACTIONS)[number];

export interface ConsistencyContext {
  patient: ConsistencyPatient;
  /** Confirmed records only. */
  records: ConsistencyRecord[];
  orders: ConsistencyOrder[];
  /** Order actions recorded at the bedside, used for the TIMELINE rule. */
  events?: { kind: 'sample_collected' | 'med_given' | 'imaging_done'; code: string; at: string }[];
  /** Same-name or similar-name patients (already filtered by the caller), with their confirmed records. */
  neighbours: { patient: ConsistencyPatient; records: ConsistencyRecord[]; bedLabel?: string | null; mrnTail?: string | null }[];
  now: Date;
  nameSim: (a: string, b: string) => number;
  options?: {
    /** Flag lab results with no matching order. Off by default: many HMIS feeds do not send lab orders. */
    labOrderRequired?: boolean;
    /** Hours after which an unresulted lab or imaging order is flagged. Default 24. */
    orderResultHours?: number;
    /** Flag recent dispensing with no medication order. Off by default: many pharmacy feeds do not carry orders. */
    rxOrderRequired?: boolean;
  };
}

export interface ConsistencyFlag {
  ruleCode: ConsistencyRule;
  severity: ConsistencySeverity;
  message: string;
  evidence: {
    sourceRecordIds: string[];
    otherPatientId?: string;
    otherDisplayName?: string;
  };
  /** Another patient the questioned record more likely belongs to, when one fits better. */
  likelyBelongsTo: { patientId: string; displayName: string } | null;
  relatedPatientIds: string[];
  /** Where the questioned record came from. */
  touchpoint: Touchpoint;
  recommendedAction: RecommendedAction;
  /** The next identifier to ask for, from the identifier policy for this patient's group. */
  askForIdentifier: { identifier: Identifier; label: string } | null;
  /** Stable key so a sweep does not raise the same flag twice: rule plus sorted record ids. */
  dedupeKey: string;
}

export interface ConsistencyResult {
  flags: ConsistencyFlag[];
  version: typeof CONSISTENCY_VERSION;
}
