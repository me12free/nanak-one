export const PLAN_VERSION = 'p1' as const;

export const AGE_BANDS = ['neonate_lt_3m', 'child', 'adult', 'elderly'] as const;
export type AgeBand = (typeof AGE_BANDS)[number];

export const ID_FLAGS = [
  'no_fingerprint',
  'visual_impairment',
  'unconscious_or_emergency',
  'no_id',
  'non_verbal',
  'hearing_impairment',
  'cognitive_impairment',
  'no_documents',
  'prefers_no_photo',
] as const;
export type IdFlag = (typeof ID_FLAGS)[number];

export const ID_METHODS = [
  'patient_states_name_dob',
  'id_document',
  'phone_stated',
  'phone_code',
  'mother_mrn',
  'guardian_confirms',
  'photo_compare',
  'second_staff_attest',
  'biometric',
] as const;
export type IdMethod = (typeof ID_METHODS)[number];

export const VERIF_CONTEXTS = ['chart_open', 'med_admin', 'lab_sample', 'imaging', 'registration', 'transfusion', 'discharge', 'bed_move'] as const;
export type VerifContext = (typeof VERIF_CONTEXTS)[number];

export const STEP_OUTCOMES = ['pass', 'fail', 'unavailable', 'skipped'] as const;
export type StepOutcome = (typeof STEP_OUTCOMES)[number];

export interface IdProfile {
  ageBand: AgeBand;
  /** Whole years, or null when DOB is unknown. Children 7 and over can state their own name. */
  ageYears: number | null;
  /** True when the age band was defaulted because DOB is unknown. */
  ageUnknown: boolean;
  flags: IdFlag[];
  has: {
    photo: boolean;
    nationalId: boolean;
    /** Patient phone or a guardian phone on file. */
    phone: boolean;
    motherLinked: boolean;
    guardian: boolean;
    biometric: boolean;
    /** Whose phone an SMS code goes to; null when no suitable phone is on file. Defaults from `phone` and the age band. */
    phoneCode?: 'patient' | 'guardian' | null;
    /** The phone that would receive the code is on file for other patients too (families share phones). */
    phoneShared?: boolean;
  };
  inNameAlertGroup: boolean;
}

export interface PlanMethod {
  method: IdMethod;
  why: string;
}

export interface ExcludedMethod {
  method: IdMethod;
  reason: string;
}

export interface IdPlan {
  version: typeof PLAN_VERSION;
  ageBand: AgeBand;
  context: VerifContext;
  requiredPasses: 1 | 2;
  /** Ordered, first is preferred. Never contains the wristband. */
  methods: PlanMethod[];
  excluded: ExcludedMethod[];
  /** Steps the policy would use but this system cannot offer yet (no certified biometric engine); shown, never counted. */
  unavailable: PlanMethod[];
  /** False when fewer usable methods exist than required passes; staff must override with a reason. */
  enoughMethods: boolean;
  /** True for unconscious or emergency patients, where an override is the expected path. */
  overrideExpected: boolean;
  overrideAllowed: true;
  /** Plain sentences shown to staff above the steps. */
  notes: string[];
  /** Low risk needs one check; high risk needs two, with the reasons shown to staff. */
  risk: { level: 'low' | 'high'; reasons: string[] };
  /** Methods that count as a check but can never be the only passing check (face, or an SMS code to a shared phone). */
  supportOnly: IdMethod[];
  /** Whose phone the SMS code goes to, when the code is offered. */
  phoneCodeTo?: 'patient' | 'guardian' | null;
}

export type BiometricKind = 'fingerprint' | 'face' | 'iris';
export type BiometricOutcome = 'match' | 'no_match' | 'inconclusive' | 'unavailable';

export interface BiometricAdapter {
  kind: BiometricKind;
  available(): Promise<boolean>;
  verify(patientId: string, sample: Uint8Array): Promise<{ outcome: BiometricOutcome; vendorRef?: string }>;
}

/** What the server knows about the patient, used to check each step. Never sent to the client. */
export interface IdentityFacts {
  /** Every full name the patient is known by. */
  names: string[];
  dob: string | null;
  dobPrecision: 'day' | 'month' | 'year' | 'unknown';
  /** Blind index hex of national ID, birth certificate or SHA number on file. */
  idDocumentBidxs: string[];
  /** Blind index hex of the patient phone and every guardian phone. */
  phoneBidxs: string[];
  /** MRN of the linked mother, when one is linked. */
  motherMrn: string | null;
  guardians: { name: string; relation: string }[];
}

/**
 * Evidence for one step after the server has pre-processed the request.
 * Identifier values arrive as blind indexes: plaintext never reaches this module.
 */
export type StepEvidence =
  | { method: 'patient_states_name_dob'; statedName: string; statedDob: string }
  | { method: 'id_document'; valueBidx: string; statedDob?: string }
  | { method: 'phone_stated'; valueBidx: string }
  | { method: 'phone_code'; outcome: StepOutcome }
  | { method: 'mother_mrn'; value: string }
  | { method: 'guardian_confirms'; childName: string; childDob: string; guardianName: string }
  | { method: 'photo_compare'; attest: boolean }
  | { method: 'second_staff_attest'; attesterVerified: boolean; attesterIsSameUser: boolean }
  | { method: 'biometric'; outcome: BiometricOutcome };

export interface StepResult {
  method: IdMethod;
  outcome: StepOutcome;
}

export interface VerificationOutcome {
  result: 'verified' | 'failed';
  passes: number;
  requiredPasses: 1 | 2;
  steps: StepResult[];
}
