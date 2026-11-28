import { dobParts, tokenize } from './normalize';
import { nameSimilarity, phoneticMatches, tokenSimilarity } from './similarity';
import {
  MATCH_ENGINE_VERSION,
  type FeatureResult,
  type IdentityInput,
  type MatchConflict,
  type MatchContext,
  type MatchResult,
} from './types';

export const STRONG_MIN = 60;
export const POSSIBLE_MIN = 35;

function idFeature(
  key: 'national_id' | 'sha_number' | 'phone',
  a: string | null | undefined,
  b: string | null | undefined,
  pts: { eq: number; ne: number },
  label: string,
): FeatureResult {
  if (!a || !b) return { key, outcome: 'missing', points: 0, detail: `${label} not recorded on both` };
  if (a === b) return { key, outcome: 'match', points: pts.eq, detail: `Same ${label}` };
  return { key, outcome: 'mismatch', points: pts.ne, detail: `${label} differs` };
}

function nameFeature(sim: number): FeatureResult {
  const pct = Math.round(sim * 100);
  if (sim >= 0.95) return { key: 'name', outcome: 'match', points: 28, detail: `Names agree (${pct}%)` };
  if (sim >= 0.88) return { key: 'name', outcome: 'partial', points: 18, detail: `Names close: spelling or order differs (${pct}%)` };
  if (sim >= 0.8) return { key: 'name', outcome: 'partial', points: 8, detail: `Names partly agree (${pct}%)` };
  return { key: 'name', outcome: 'mismatch', points: -20, detail: `Names differ (${pct}%)` };
}

export function dobFeature(
  aDate: string | null | undefined,
  aPrec: IdentityInput['dobPrecision'],
  bDate: string | null | undefined,
  bPrec: IdentityInput['dobPrecision'],
): FeatureResult {
  const a = dobParts(aDate, aPrec);
  const b = dobParts(bDate, bPrec);
  if (!a || !b) return { key: 'dob', outcome: 'missing', points: 0, detail: 'Date of birth not recorded on both' };
  const yearGap = Math.abs(a.y - b.y);
  if (yearGap > 2) return { key: 'dob', outcome: 'mismatch', points: -25, detail: `Birth years ${yearGap} years apart` };
  const bothExact = !a.estimated && !b.estimated;
  if (bothExact && a.y === b.y && a.m === b.m && a.d === b.d)
    return { key: 'dob', outcome: 'match', points: 22, detail: 'Same date of birth' };
  if (bothExact && a.y === b.y && a.d === b.m && a.m === b.d)
    return { key: 'dob', outcome: 'partial', points: 12, detail: 'Day and month swapped' };
  const monthKnown = a.precision !== 'year' && b.precision !== 'year';
  if (monthKnown && !a.estimated && !b.estimated && a.y === b.y && a.m === b.m)
    return { key: 'dob', outcome: 'partial', points: 8, detail: 'Same month and year of birth' };
  const estimated = a.estimated || b.estimated;
  if (a.y === b.y || (estimated && yearGap <= 1))
    return {
      key: 'dob',
      outcome: 'partial',
      points: 5,
      detail: estimated ? 'Birth year agrees (date estimated)' : 'Same birth year',
    };
  return { key: 'dob', outcome: 'mismatch', points: 0, detail: 'Dates of birth differ' };
}

function sexFeature(a: IdentityInput['sex'], b: IdentityInput['sex']): FeatureResult {
  const known = (s: IdentityInput['sex']) => s === 'female' || s === 'male';
  if (!known(a) || !known(b)) return { key: 'sex', outcome: 'missing', points: 0, detail: 'Sex not recorded on both' };
  if (a === b) return { key: 'sex', outcome: 'match', points: 3, detail: 'Same sex' };
  return { key: 'sex', outcome: 'mismatch', points: -12, detail: 'Sex differs' };
}

export interface PairExplanation {
  score: number;
  features: FeatureResult[];
  conflicts: MatchConflict[];
  nameSimilarity: number;
}

/** Full scoring without the storage threshold; used by scorePair and by the link compare screen. */
export function explainPair(rec: IdentityInput, pat: IdentityInput, ctx?: MatchContext): PairExplanation {
  const sim = nameSimilarity(rec.name, pat.name, ctx, { aOthers: rec.otherNames, bOthers: pat.otherNames });
  const recTok = tokenize(rec.name);
  const patTok = tokenize(pat.name);
  const ph = phoneticMatches(recTok, patTok);

  const features: FeatureResult[] = [
    idFeature('national_id', rec.nationalIdBidx, pat.nationalIdBidx, { eq: 40, ne: -35 }, 'national ID'),
    idFeature('sha_number', rec.shaBidx, pat.shaBidx, { eq: 35, ne: -25 }, 'SHA number'),
    (() => {
      const f = idFeature('phone', rec.phoneBidx, pat.phoneBidx, { eq: 12, ne: 0 }, 'phone');
      if (f.outcome === 'match') f.detail = 'Same phone (families often share one, weak on its own)';
      return f;
    })(),
    recTok.babyOf !== patTok.babyOf
      ? { key: 'name', outcome: 'missing', points: 0, detail: 'One record is registered as "baby of" the mother, so names cannot be compared' }
      : nameFeature(sim),
    ph.shorter > 0 && ph.matched === ph.shorter
      ? { key: 'name_phonetic', outcome: 'match', points: 5, detail: 'Names sound the same' }
      : { key: 'name_phonetic', outcome: 'mismatch', points: 0, detail: 'Names do not all sound the same' },
    dobFeature(rec.dob, rec.dobPrecision, pat.dob, pat.dobPrecision),
    sexFeature(rec.sex, pat.sex),
  ];

  const byKey = (k: FeatureResult['key']) => features.find((f) => f.key === k)!;
  const conflicts: MatchConflict[] = [];
  const idDiffers = byKey('national_id').outcome === 'mismatch' || byKey('sha_number').outcome === 'mismatch';
  const idEqual = byKey('national_id').outcome === 'match' || byKey('sha_number').outcome === 'match';
  if (idDiffers && sim >= 0.88) conflicts.push('same_name_different_id');
  const sharesToken = recTok.tokens.some((x) => patTok.tokens.some((y) => tokenSimilarity(x, y) >= 0.88));
  if (idEqual && !sharesToken && sim < 0.88) conflicts.push('same_id_different_name');
  if (byKey('sex').outcome === 'mismatch') conflicts.push('sex_mismatch');
  if (byKey('dob').points === -25) conflicts.push('dob_far');

  const sum = features.reduce((s, f) => s + f.points, 0);
  const score = Math.max(0, Math.min(100, Math.round(sum)));
  return { score, features, conflicts, nameSimilarity: sim };
}

/**
 * Scores one source record against one patient. Returns null below the possible band.
 * Nothing here links anything: the result is a suggestion for a human to decide.
 */
export function scorePair(rec: IdentityInput, pat: IdentityInput, ctx?: MatchContext): MatchResult | null {
  const e = explainPair(rec, pat, ctx);
  if (e.score < POSSIBLE_MIN) return null;
  if (e.conflicts.includes('same_id_different_name')) return null;
  return {
    patientId: pat.id,
    score: e.score,
    band: e.score >= STRONG_MIN ? 'strong' : 'possible',
    features: e.features,
    conflicts: e.conflicts,
    engineVersion: MATCH_ENGINE_VERSION,
  };
}
