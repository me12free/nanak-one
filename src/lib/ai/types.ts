export const AI_FALLBACK_REASONS = ['disabled', 'timeout', 'refused', 'validation_failed', 'error', 'rate_limited'] as const;
export type AiFallbackReason = (typeof AI_FALLBACK_REASONS)[number];

export const SUMMARY_SECTIONS = ['problems', 'medicines', 'results', 'events', 'allergies', 'contradictions'] as const;
export type SummarySection = (typeof SUMMARY_SECTIONS)[number];

export interface AiSummarySentence {
  section: SummarySection;
  text: string;
  /** Source record uuids, mapped back from aliases after validation. */
  sourceRecordIds: string[];
}

export interface AiSummary {
  sentences: AiSummarySentence[];
  model: string;
  promptVersion: string;
  generatedAt: string;
  droppedSentences: number;
}

export interface AiExplanation {
  text: string;
  sourceRecordIds: string[];
  model: string;
  promptVersion: string;
  generatedAt: string;
}

export type AiFallback = { fallback: true; reason: AiFallbackReason };
export type AiResult<T> = { ok: true; value: T } | ({ ok: false } & AiFallback);

export const CASE_RECOMMENDATIONS = ['same_person', 'different_people', 'record_misattributed', 'needs_more_info'] as const;
export type CaseRecommendation = (typeof CASE_RECOMMENDATIONS)[number];
export const CASE_CONFIDENCE = ['low', 'medium', 'high'] as const;
export type CaseConfidence = (typeof CASE_CONFIDENCE)[number];

/** Advisory only. It never links, merges or resolves anything; a human decides. */
export interface CaseReview {
  recommendation: CaseRecommendation;
  confidence: CaseConfidence;
  reasons: { text: string; sourceRecordIds: string[] }[];
  askPatient: string[];
  model: string;
  promptVersion: string;
  generatedAt: string;
}

/** Optional second opinion at registration. Advisory only: the clerk decides whether to create a new record. */
export interface RegistrationAdvice {
  verdict: 'likely_existing' | 'possibly_existing' | 'new';
  confidence: 'low' | 'medium' | 'high';
  likelyCandidate: number | null;
  reasons: string[];
  askNext: { identifier: string; label: string } | null;
  model: string;
  promptVersion: string;
  generatedAt: string;
}
