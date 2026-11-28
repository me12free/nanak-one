import jaroWinkler from 'talisman/metrics/jaro-winkler';
import { COMMON_TOKENS, isDistinctPair, phoneticCodes, tokenize, type Tokenized } from './normalize';
import type { MatchContext } from './types';

export const COMMON_WEIGHT = 0.4;
const DISTINCT_CAP = 0.5;
const INITIAL_SCORE = 0.88;
const PHONETIC_FLOOR = 0.92;
const COVERAGE_ALPHA = 0.75;
const WEAK_TOKEN = 0.85;
const WEAK_DAMPING = 0.6;
const BABY_OF_FACTOR = 0.8;

export function tokenWeight(token: string, ctx?: MatchContext): number {
  if (COMMON_TOKENS.has(token)) return COMMON_WEIGHT;
  if (ctx && ctx.indexSize > 0) {
    const f = ctx.tokenFreq.get(token) ?? 0;
    if (f >= 3 && f / ctx.indexSize > 0.03) return COMMON_WEIGHT;
  }
  return 1;
}

function sharesPhonetic(a: string, b: string): boolean {
  if (a.length < 3 || b.length < 3) return false;
  const pa = phoneticCodes(a);
  const pb = phoneticCodes(b);
  return pa.some((c) => pb.includes(c));
}

export function tokenSimilarity(a: string, b: string, opts: { distinctCap?: boolean } = {}): number {
  if (a === b) return 1;
  const capDistinct = opts.distinctCap ?? true;
  if (capDistinct && isDistinctPair(a, b)) return Math.min(jaroWinkler(a, b), DISTINCT_CAP);
  if (a.length === 1 || b.length === 1) {
    const [short, long] = a.length === 1 ? [a, b] : [b, a];
    return long.startsWith(short) ? INITIAL_SCORE : 0;
  }
  const jw = jaroWinkler(a, b);
  if (sharesPhonetic(a, b)) return Math.max(jw, PHONETIC_FLOOR);
  // Jaro-Winkler gives unrelated names around 0.6 to 0.85; damp that range so it reads as disagreement.
  return jw >= WEAK_TOKEN ? jw : jw * WEAK_DAMPING;
}

export interface TokenPair {
  i: number;
  j: number;
  score: number;
}

/** Greedy one-to-one assignment, best pairs first, ties broken by position for determinism. */
export function assignPairs(a: string[], b: string[], sim: (x: string, y: string) => number): TokenPair[] {
  const all: TokenPair[] = [];
  a.forEach((x, i) => b.forEach((y, j) => all.push({ i, j, score: sim(x, y) })));
  all.sort((p, q) => q.score - p.score || p.i - q.i || p.j - q.j);
  const usedA = new Set<number>();
  const usedB = new Set<number>();
  const out: TokenPair[] = [];
  for (const p of all) {
    if (usedA.has(p.i) || usedB.has(p.j)) continue;
    usedA.add(p.i);
    usedB.add(p.j);
    out.push(p);
  }
  return out;
}

export function tokenSetSimilarity(
  A: Tokenized,
  B: Tokenized,
  ctx?: MatchContext,
  opts: { distinctCap?: boolean } = {},
): number {
  const a = A.tokens;
  const b = B.tokens;
  if (a.length === 0 || b.length === 0) return 0;
  const pairs = assignPairs(a, b, (x, y) => tokenSimilarity(x, y, opts));
  const wa = a.map((t) => tokenWeight(t, ctx));
  const wb = b.map((t) => tokenWeight(t, ctx));
  let num = 0;
  let den = 0;
  let matchedW = 0;
  for (const p of pairs) {
    const w = (wa[p.i] + wb[p.j]) / 2;
    num += w * p.score;
    den += w;
    matchedW += wa[p.i] + wb[p.j];
  }
  const quality = den > 0 ? num / den : 0;
  const totalW = wa.reduce((s, x) => s + x, 0) + wb.reduce((s, x) => s + x, 0);
  const coverage = totalW > 0 ? matchedW / totalW : 0;
  let sim = quality * (COVERAGE_ALPHA + (1 - COVERAGE_ALPHA) * coverage);
  if (A.babyOf !== B.babyOf) sim *= BABY_OF_FACTOR;
  return Math.round(sim * 10000) / 10000;
}

function variants(name: string, others?: string[]): Tokenized[] {
  return [name, ...(others ?? [])].filter((n) => n && n.trim()).map(tokenize);
}

/** Best similarity across every name each side is known by; order-insensitive and rarity-weighted. */
export function nameSimilarity(
  a: string,
  b: string,
  ctx?: MatchContext,
  extra?: { aOthers?: string[]; bOthers?: string[]; distinctCap?: boolean },
): number {
  let best = 0;
  for (const x of variants(a, extra?.aOthers)) {
    for (const y of variants(b, extra?.bOthers)) {
      best = Math.max(best, tokenSetSimilarity(x, y, ctx, { distinctCap: extra?.distinctCap }));
    }
  }
  return best;
}

/** Number of tokens of the shorter name that pair one-to-one with a phonetically equal token. */
export function phoneticMatches(A: Tokenized, B: Tokenized): { matched: number; shorter: number } {
  const pairs = assignPairs(A.tokens, B.tokens, (x, y) =>
    x === y || (!isDistinctPair(x, y) && sharesPhonetic(x, y)) ? 1 : 0,
  );
  const matched = pairs.filter((p) => p.score === 1).length;
  return { matched, shorter: Math.min(A.tokens.length, B.tokens.length) };
}

export function buildTokenFreq(names: string[]): MatchContext {
  const tokenFreq = new Map<string, number>();
  for (const n of names) {
    for (const t of new Set(tokenize(n).tokens)) tokenFreq.set(t, (tokenFreq.get(t) ?? 0) + 1);
  }
  return { tokenFreq, indexSize: names.length };
}
