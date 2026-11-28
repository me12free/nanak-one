import type { PseudoRecord } from './pseudonymise';
import type { SummarySection } from './types';

export const MAX_DROPPED_FRACTION = 0.25;

const NUM = /(?<![A-Za-z0-9.])\d+(?:\.\d+)?(?![A-Za-z0-9])/g;

/** Words that would turn an explanation into advice that changes the decision. */
const DECISION_WORDS =
  /\b(safe to|ignore|disregard|overrid\w*|go ahead|proceed|can be given|okay to give|ok to give|false alarm|not a real|no need to)\b/i;

export function numbersIn(text: string): string[] {
  return (text.match(NUM) ?? []).map(canonicalNumber);
}

function canonicalNumber(n: string): string {
  const v = Number(n);
  return Number.isFinite(v) ? String(v) : n;
}

function collectNumbers(value: unknown, out: Set<string>): void {
  if (value === null || value === undefined) return;
  if (typeof value === 'number') {
    out.add(canonicalNumber(String(Math.abs(value))));
    return;
  }
  if (typeof value === 'string') {
    for (const n of numbersIn(value)) out.add(n);
    return;
  }
  if (Array.isArray(value)) {
    for (const v of value) collectNumbers(v, out);
    return;
  }
  if (typeof value === 'object') for (const v of Object.values(value)) collectNumbers(v, out);
}

export function numbersOfRecords(records: PseudoRecord[]): Set<string> {
  const s = new Set<string>();
  for (const r of records) collectNumbers(r, s);
  return s;
}

export type Rejection = 'unknown_alias' | 'too_many_dropped' | 'decision_language' | 'empty';

export interface RawSentence {
  section: SummarySection;
  text: string;
  citations: string[];
}

export interface ValidatedSentence {
  section: SummarySection;
  text: string;
  sourceRecordIds: string[];
}

/**
 * Strict checks on model output. An unknown alias rejects everything (the model invented a source).
 * Sentences with no citation, or with a number that is not in their cited records, are dropped.
 */
export function validateSummary(
  sentences: RawSentence[],
  aliasMap: Map<string, string>,
  records: PseudoRecord[],
  extraNumbers: string[] = [],
): { ok: true; sentences: ValidatedSentence[]; dropped: number } | { ok: false; rejection: Rejection } {
  for (const s of sentences) for (const c of s.citations) if (!aliasMap.has(c)) return { ok: false, rejection: 'unknown_alias' };
  const byAlias = new Map(records.map((r) => [r.alias, r]));
  const kept: ValidatedSentence[] = [];
  let dropped = 0;
  for (const s of sentences) {
    const cites = [...new Set(s.citations)];
    if (cites.length === 0 || !s.text.trim()) {
      dropped++;
      continue;
    }
    const allowed = numbersOfRecords(cites.map((c) => byAlias.get(c)!).filter(Boolean));
    for (const n of extraNumbers) allowed.add(canonicalNumber(n));
    if (!numbersIn(s.text).every((n) => allowed.has(n))) {
      dropped++;
      continue;
    }
    kept.push({ section: s.section, text: s.text.trim(), sourceRecordIds: cites.map((c) => aliasMap.get(c)!) });
  }
  if (sentences.length === 0 || kept.length === 0) return { ok: false, rejection: 'empty' };
  if (dropped / sentences.length > MAX_DROPPED_FRACTION) return { ok: false, rejection: 'too_many_dropped' };
  return { ok: true, sentences: kept, dropped };
}

export function validateExplanation(
  out: { text: string; citations: string[] },
  aliasMap: Map<string, string>,
  records: PseudoRecord[],
  extraNumbers: string[] = [],
): { ok: true; text: string; sourceRecordIds: string[] } | { ok: false; rejection: Rejection | 'unsupported_number' } {
  for (const c of out.citations) if (!aliasMap.has(c)) return { ok: false, rejection: 'unknown_alias' };
  const text = out.text.trim();
  if (!text) return { ok: false, rejection: 'empty' };
  if (DECISION_WORDS.test(text)) return { ok: false, rejection: 'decision_language' };
  const cites = [...new Set(out.citations)];
  const allowed = numbersOfRecords(records.filter((r) => cites.includes(r.alias)));
  for (const n of extraNumbers) allowed.add(canonicalNumber(n));
  if (!numbersIn(text).every((n) => allowed.has(n))) return { ok: false, rejection: 'unsupported_number' };
  return { ok: true, text, sourceRecordIds: cites.map((c) => aliasMap.get(c)!) };
}
