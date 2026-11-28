export const MATCH_ENGINE_VERSION = 'm1' as const;

export const SEXES = ['female', 'male', 'other', 'unknown'] as const;
export type Sex = (typeof SEXES)[number];

export const DOB_PRECISIONS = ['day', 'month', 'year', 'unknown'] as const;
export type DobPrecision = (typeof DOB_PRECISIONS)[number];

export interface IdentityInput {
  id: string;
  /** Full name as one string, any token order. */
  name: string;
  /** Extra names the person is known by (married, vernacular, maiden). */
  otherNames?: string[];
  /** ISO date YYYY-MM-DD, or null when unknown. */
  dob?: string | null;
  dobPrecision?: DobPrecision;
  sex?: Sex;
  /** Blind indexes as hex strings; equality is all that matters. */
  phoneBidx?: string | null;
  nationalIdBidx?: string | null;
  shaBidx?: string | null;
}

export const FEATURE_KEYS = ['national_id', 'sha_number', 'phone', 'name', 'name_phonetic', 'dob', 'sex', 'mrn'] as const;
export type FeatureKey = (typeof FEATURE_KEYS)[number];

export const FEATURE_OUTCOMES = ['match', 'partial', 'mismatch', 'missing'] as const;
export type FeatureOutcome = (typeof FEATURE_OUTCOMES)[number];

export interface FeatureResult {
  key: FeatureKey;
  outcome: FeatureOutcome;
  points: number;
  detail: string;
}

export const MATCH_BANDS = ['strong', 'possible'] as const;
export type MatchBand = (typeof MATCH_BANDS)[number];

export const MATCH_CONFLICTS = ['same_name_different_id', 'same_id_different_name', 'sex_mismatch', 'dob_far'] as const;
export type MatchConflict = (typeof MATCH_CONFLICTS)[number];

export interface MatchResult {
  patientId: string;
  score: number;
  band: MatchBand;
  features: FeatureResult[];
  conflicts: MatchConflict[];
  engineVersion: typeof MATCH_ENGINE_VERSION;
}

export interface MatchContext {
  /** Count of index rows containing each normalized token. */
  tokenFreq: Map<string, number>;
  /** Number of rows the token counts were taken from. */
  indexSize: number;
}

export interface NormalizedName {
  tokens: string[];
  /** Sorted tokens joined by one space; stored as name_search. */
  nameSearch: string;
  /** Unique double metaphone codes of all tokens; stored as name_phonetic. */
  phonetic: string[];
}

export interface ParsedDob {
  date: string | null;
  precision: DobPrecision;
  /** True for 1 Jan / 1 Jul placeholders or an age-derived DOB. */
  estimated: boolean;
}

export const NAME_ALERT_REASONS = ['same_name', 'sounds_alike'] as const;
export type NameAlertReason = (typeof NAME_ALERT_REASONS)[number];

export interface NameAlertPerson {
  id: string;
  name: string;
  dob?: string | null;
  sex?: Sex;
}

export interface NameAlert {
  groupId: string;
  reason: NameAlertReason;
  /** Other patient ids in the same group, sorted. */
  others: string[];
}

/** A patient in the master index, for patient-to-patient duplicate scoring. */
export interface PatientIdentity extends IdentityInput {
  mrn: string;
  /** Temporary emergency alias ("Unknown male ED-03"); two aliases are never proposed as the same person. */
  isTemporary?: boolean;
}

export interface DuplicateCandidate {
  patientIdA: string;
  patientIdB: string;
  score: number;
  band: MatchBand;
  features: FeatureResult[];
  conflicts: MatchConflict[];
  engineVersion: typeof MATCH_ENGINE_VERSION;
}
