import { doubleMetaphone } from 'double-metaphone';
import type { DobPrecision, NormalizedName, ParsedDob } from './types';

const HONORIFICS = new Set(['mr', 'mrs', 'ms', 'miss', 'dr', 'bw', 'mzee', 'prof', 'rev', 'sr', 'fr', 'mama', 'baba']);

/** Same name, different spelling. Kept small and explicit so a reviewer can audit it. */
const VARIANTS: Record<string, string> = {
  mohammed: 'mohamed',
  muhammad: 'mohamed',
  muhammed: 'mohamed',
  mohamad: 'mohamed',
  mohammad: 'mohamed',
  muhamed: 'mohamed',
  muhamad: 'mohamed',
  mohd: 'mohamed',
  aly: 'ali',
  ahmad: 'ahmed',
  ahmet: 'ahmed',
  hasan: 'hassan',
  otiyeno: 'otieno',
  atyeno: 'atieno',
  harprit: 'harpreet',
  jaspaul: 'jaspal',
  wafulah: 'wafula',
  fatma: 'fatuma',
  abdullahi: 'abdullah',
};

/**
 * Names that look alike but belong to different people. Spelling distance alone
 * over-matches these, so token comparison caps their similarity.
 */
const DISTINCT_PAIRS: [string, string][] = [
  ['wanjiku', 'wanjiru'],
  ['wanjiku', 'wanjugu'],
  ['achieng', 'akinyi'],
  ['atieno', 'akinyi'],
  ['atieno', 'achieng'],
  ['cherono', 'chelangat'],
  ['kevin', 'kelvin'],
  ['otieno', 'odhiambo'],
  ['ochieng', 'otieno'],
  ['onyango', 'omondi'],
  ['gurpreet', 'harpreet'],
  ['harjit', 'harjeet'],
  ['jane', 'joan'],
  ['brian', 'bryan'],
];
const DISTINCT = new Set(DISTINCT_PAIRS.flatMap(([a, b]) => [`${a}|${b}`, `${b}|${a}`]));

/** Tokens so frequent in this population that agreement on them carries little information. */
export const COMMON_TOKENS = new Set([
  'singh', 'kaur', 'mohamed', 'ali', 'hassan', 'abdi', 'wanjiku', 'otieno', 'achieng', 'kamau', 'mary', 'john',
  'grace', 'omondi', 'odhiambo', 'ochieng', 'atieno', 'akinyi', 'njoroge', 'mwangi', 'wanjiru', 'kiprotich',
  'cheruiyot', 'ahmed', 'fatuma', 'joseph', 'peter', 'jane', 'wambui', 'njeri', 'muthoni',
]);

export function isDistinctPair(a: string, b: string): boolean {
  return DISTINCT.has(`${a}|${b}`);
}

export function stripDiacritics(s: string): string {
  return s.normalize('NFKD').replace(/[̀-ͯ]/g, '');
}

export interface Tokenized {
  tokens: string[];
  /** Tokens before the variant map, used to tell "same name" from "sounds alike". */
  rawTokens: string[];
  babyOf: boolean;
}

export function tokenize(raw: string): Tokenized {
  let s = stripDiacritics(raw).toLowerCase();
  s = s.replace(/\bb\/o\b/g, ' babyof ');
  s = s.replace(/\bbaby\s+of\b/g, ' babyof ');
  s = s.replace(/[^a-z\s]/g, ' ');
  const parts = s.split(/\s+/).filter(Boolean);
  let babyOf = false;
  const rawTokens: string[] = [];
  for (const p of parts) {
    if (p === 'babyof' || p === 'baby' || p === 'bo') {
      babyOf = true;
      continue;
    }
    if (HONORIFICS.has(p)) continue;
    rawTokens.push(p);
  }
  const tokens = rawTokens.map((t) => VARIANTS[t] ?? t);
  return { tokens, rawTokens, babyOf };
}

export function phoneticCodes(token: string): string[] {
  if (token.length < 2) return [];
  const [p, s] = doubleMetaphone(token);
  return p === s ? [p] : [p, s].filter(Boolean);
}

export function normalizeName(raw: string): NormalizedName {
  const { tokens, babyOf } = tokenize(raw);
  const sorted = [...tokens].sort();
  const nameSearch = (babyOf ? ['babyof', ...sorted] : sorted).join(' ');
  const phonetic = [...new Set(tokens.flatMap(phoneticCodes))].sort();
  return { tokens: sorted, nameSearch, phonetic };
}

const pad2 = (n: number) => String(n).padStart(2, '0');

function validYmd(y: number, m: number, d: number): boolean {
  if (y < 1880 || y > 2200 || m < 1 || m > 12 || d < 1) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function placeholderDay(m: number, d: number): boolean {
  return d === 1 && (m === 1 || m === 7);
}

/**
 * Parses the DOB formats seen in Kenyan HMIS exports: ISO, DD/MM/YYYY, MM/YYYY,
 * year only, and an age ("45", "45y", "45 years") which becomes an estimated year.
 */
export function parseDob(raw: string | null | undefined, now: Date = new Date()): ParsedDob {
  const unknown: ParsedDob = { date: null, precision: 'unknown', estimated: false };
  if (!raw) return unknown;
  const s = raw.trim().toLowerCase();
  if (!s) return unknown;

  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (m) {
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    if (!validYmd(y, mo, d)) return unknown;
    return { date: `${y}-${pad2(mo)}-${pad2(d)}`, precision: 'day', estimated: placeholderDay(mo, d) };
  }
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s);
  if (m) {
    const [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
    if (!validYmd(y, mo, d)) return unknown;
    return { date: `${y}-${pad2(mo)}-${pad2(d)}`, precision: 'day', estimated: placeholderDay(mo, d) };
  }
  m = /^(\d{4})-(\d{1,2})$/.exec(s) ?? null;
  if (m) {
    const [y, mo] = [Number(m[1]), Number(m[2])];
    if (!validYmd(y, mo, 1)) return unknown;
    return { date: `${y}-${pad2(mo)}-01`, precision: 'month', estimated: false };
  }
  m = /^(\d{1,2})[/.-](\d{4})$/.exec(s);
  if (m) {
    const [mo, y] = [Number(m[1]), Number(m[2])];
    if (!validYmd(y, mo, 1)) return unknown;
    return { date: `${y}-${pad2(mo)}-01`, precision: 'month', estimated: false };
  }
  m = /^(\d{4})$/.exec(s);
  if (m) {
    const y = Number(m[1]);
    if (!validYmd(y, 1, 1)) return unknown;
    return { date: `${y}-01-01`, precision: 'year', estimated: true };
  }
  m = /^(\d{1,3})\s*(y|yr|yrs|year|years)?$/.exec(s);
  if (m) {
    const age = Number(m[1]);
    if (age > 120) return unknown;
    const y = now.getUTCFullYear() - age;
    return { date: `${y}-01-01`, precision: 'year', estimated: true };
  }
  return unknown;
}

export interface DobParts {
  y: number;
  m: number;
  d: number;
  precision: DobPrecision;
  estimated: boolean;
}

export function dobParts(date: string | null | undefined, precision: DobPrecision | undefined): DobParts | null {
  if (!date || precision === 'unknown') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(date);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const p: DobPrecision = precision ?? 'day';
  const estimated = p !== 'day' || placeholderDay(mo, d);
  return { y, m: mo, d, precision: p, estimated };
}
