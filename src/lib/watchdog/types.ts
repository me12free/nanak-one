import type { Sex } from '../matching/types';

export const WATCHDOG_ENGINE_VERSION = 'w1' as const;
export const KB_VERSION = 'kb1' as const;

export const ORDER_KINDS = ['medication', 'lab', 'imaging'] as const;
export type OrderKind = (typeof ORDER_KINDS)[number];

export const VERDICTS = ['pass', 'warn', 'block', 'hard_stop'] as const;
export type Verdict = (typeof VERDICTS)[number];
export type FlagSeverity = Exclude<Verdict, 'pass'>;

export const RULE_CODES = [
  'IDENTITY_UNRESOLVED',
  'PATIENT_MISMATCH',
  'ALLERGY',
  'SEX',
  'AGE',
  'DUPLICATE',
  'NO_INDICATION',
  'BETTER_FIT_OTHER',
] as const;
export type RuleCode = (typeof RULE_CODES)[number];

export const LAB_FLAGS = ['L', 'H', 'N', 'A', 'POS', 'NEG'] as const;
export type LabFlag = (typeof LAB_FLAGS)[number];

/** Built only from confirmed source records. */
export interface PatientContext {
  patientId: string;
  displayName: string;
  bedLabel: string | null;
  mrnTail: string | null;
  ageDays: number | null;
  sex: Sex;
  /** Problems and diagnoses; code is ICD-10 where known. */
  conditions: { code: string | null; text: string; sourceRecordId: string }[];
  /** classCode matches kb drugClasses, e.g. 'PENICILLIN'. */
  allergies: { classCode: string; text: string; sourceRecordId: string }[];
  /** drugCode matches kb codes, e.g. 'METFORMIN'. */
  activeDrugs: { drugCode: string; sourceRecordId: string }[];
  /** code is the canonical terminology code, e.g. 'HBA1C', 'MALARIA_RDT'. */
  recentLabs: { code: string; flag: LabFlag | null; at: string; sourceRecordId: string }[];
  /** Order actions already performed (given, collected, done), newest first. */
  lastActions: { orderCode: string; at: string }[];
}

export interface WatchdogOrder {
  id: string;
  kind: OrderKind;
  code: string;
  display: string;
  /** Patient name as written on the order, when the HMIS sends it. */
  rawOrderedName: string | null;
  /** Confirmed order patient, null when the order's source record is unresolved. */
  patientId: string | null;
  sourceRecordId: string;
}

export interface WatchdogInput {
  order: WatchdogOrder;
  presentPatient: PatientContext;
  orderPatient: PatientContext | null;
  neighbours: PatientContext[];
  now: Date;
  nameSim: (a: string, b: string) => number;
}

export interface FlagEvidence {
  sourceRecordIds: string[];
  otherPatientId?: string;
  otherDisplayName?: string;
  otherBedLabel?: string | null;
  otherMrnTail?: string | null;
  fitSelf?: number;
  fitOther?: number;
  nameSimilarity?: number;
  matchedFacts?: string[];
}

export interface WatchdogFlag {
  ruleCode: RuleCode;
  severity: FlagSeverity;
  message: string;
  evidence: FlagEvidence;
}

export interface WatchdogResult {
  verdict: Verdict;
  flags: WatchdogFlag[];
  fitSelf: number;
  engineVersion: typeof WATCHDOG_ENGINE_VERSION;
  kbVersion: typeof KB_VERSION;
}

export interface KbIndication {
  /** ICD-10 code prefix, e.g. 'E11'. */
  icd10Prefix?: string;
  /** Lowercase words that also count when a condition has no code, e.g. 'diabetes'. */
  textMatch?: string[];
  label: string;
}

export interface KbLabTrigger {
  code: string;
  flags: LabFlag[];
  label: string;
}

export interface KbEntry {
  code: string;
  kind: OrderKind;
  display: string;
  drugClasses: string[];
  indications: KbIndication[];
  labTriggers: KbLabTrigger[];
  sex?: 'female' | 'male';
  minAgeDays?: number;
  maxAgeDays?: number;
  minIntervalHours?: number;
}
