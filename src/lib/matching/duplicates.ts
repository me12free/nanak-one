import { COMMON_TOKENS, dobParts, phoneticCodes, tokenize } from './normalize';
import { explainPair, POSSIBLE_MIN, STRONG_MIN } from './score';
import {
  MATCH_ENGINE_VERSION,
  type DuplicateCandidate,
  type FeatureResult,
  type MatchContext,
  type PatientIdentity,
} from './types';

export type MrnRelation = 'equal' | 'transposition' | 'edit1' | 'different';

const mrnDigits = (m: string) => m.toUpperCase().replace(/[^A-Z0-9]/g, '');

function levenshtein1(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i++;
      j++;
      continue;
    }
    if (++edits > 1) return false;
    if (a.length > b.length) i++;
    else if (b.length > a.length) j++;
    else {
      i++;
      j++;
    }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

/** GNR-000123 vs GNR-000132 is a transposition; one wrong or missing character is edit1. */
export function mrnRelation(a: string, b: string): MrnRelation {
  const x = mrnDigits(a);
  const y = mrnDigits(b);
  if (!x || !y) return 'different';
  if (x === y) return 'equal';
  if (x.length === y.length) {
    const diff: number[] = [];
    for (let k = 0; k < x.length; k++) if (x[k] !== y[k]) diff.push(k);
    if (diff.length === 2 && diff[1] === diff[0] + 1 && x[diff[0]] === y[diff[1]] && x[diff[1]] === y[diff[0]]) return 'transposition';
  }
  return levenshtein1(x, y) ? 'edit1' : 'different';
}

function mrnFeature(rel: MrnRelation, corroborated: boolean): FeatureResult {
  if (rel === 'equal') return { key: 'mrn', outcome: 'match', points: 40, detail: 'Same hospital number' };
  if (rel === 'different') return { key: 'mrn', outcome: 'mismatch', points: 0, detail: 'Hospital numbers are unrelated' };
  const what = rel === 'transposition' ? 'two digits swapped' : 'one character different';
  if (!corroborated)
    return { key: 'mrn', outcome: 'partial', points: 0, detail: `Hospital numbers look alike (${what}) but name and date of birth do not support it` };
  return { key: 'mrn', outcome: 'partial', points: rel === 'transposition' ? 15 : 10, detail: `Hospital numbers look alike (${what}), a common typing slip` };
}

/** Scores two registered patients as a possible double registration. A proposal only; nothing is merged. */
export function scorePatientPair(a: PatientIdentity, b: PatientIdentity, ctx?: MatchContext): DuplicateCandidate | null {
  const [p, q] = a.id < b.id ? [a, b] : [b, a];
  if (p.isTemporary && q.isTemporary) return null;
  const e = explainPair(p, q, ctx);
  const name = e.features.find((f) => f.key === 'name')!;
  const dob = e.features.find((f) => f.key === 'dob')!;
  const corroborated = name.points >= 18 || dob.points >= 12;
  const mrn = mrnFeature(mrnRelation(p.mrn, q.mrn), corroborated);
  const features = [...e.features, mrn];
  const score = Math.max(0, Math.min(100, Math.round(features.reduce((s, f) => s + f.points, 0))));
  if (score < POSSIBLE_MIN || e.conflicts.includes('same_id_different_name')) return null;
  return {
    patientIdA: p.id,
    patientIdB: q.id,
    score,
    band: score >= STRONG_MIN ? 'strong' : 'possible',
    features,
    conflicts: e.conflicts,
    engineVersion: MATCH_ENGINE_VERSION,
  };
}

function blockKeys(p: PatientIdentity): string[] {
  const keys: string[] = [];
  const t = tokenize(p.name);
  for (const tok of t.tokens) {
    if (COMMON_TOKENS.has(tok)) continue;
    for (const c of phoneticCodes(tok)) keys.push(`ph:${c}`);
  }
  const d = dobParts(p.dob, p.dobPrecision);
  if (d) keys.push(`dob:${d.y}-${d.m}-${d.d}`, `dobt:${d.y}-${d.d}-${d.m}`);
  if (p.phoneBidx) keys.push(`tel:${p.phoneBidx}`);
  if (p.nationalIdBidx) keys.push(`nid:${p.nationalIdBidx}`);
  if (p.shaBidx) keys.push(`sha:${p.shaBidx}`);
  const m = mrnDigits(p.mrn);
  if (m) {
    keys.push(`mrns:${[...m].sort().join('')}`);
    for (let k = 0; k < m.length; k++) keys.push(`mrnw:${m.slice(0, k)}*${m.slice(k + 1)}`);
  }
  return keys;
}

/** Blocks the index, then scores only pairs sharing a block. Sorted by score, highest first. */
export function duplicateCandidates(patients: PatientIdentity[], ctx?: MatchContext): DuplicateCandidate[] {
  const blocks = new Map<string, number[]>();
  patients.forEach((p, i) => {
    for (const k of new Set(blockKeys(p))) {
      if (!blocks.has(k)) blocks.set(k, []);
      blocks.get(k)!.push(i);
    }
  });
  const seen = new Set<string>();
  const out: DuplicateCandidate[] = [];
  for (const members of blocks.values()) {
    if (members.length < 2 || members.length > 200) continue;
    for (let x = 0; x < members.length; x++) {
      for (let y = x + 1; y < members.length; y++) {
        const a = patients[members[x]];
        const b = patients[members[y]];
        const key = a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const r = scorePatientPair(a, b, ctx);
        if (r) out.push(r);
      }
    }
  }
  return out.sort((p, q) => q.score - p.score || p.patientIdA.localeCompare(q.patientIdA) || p.patientIdB.localeCompare(q.patientIdB));
}
