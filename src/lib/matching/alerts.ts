import { tokenize } from './normalize';
import { phoneticMatches, tokenSetSimilarity } from './similarity';
import type { MatchContext, NameAlert, NameAlertPerson, NameAlertReason } from './types';

export const ALERT_MIN_SIMILARITY = 0.85;
export const LOOKALIKE_MIN_SIMILARITY = 0.9;

function sameRawName(a: ReturnType<typeof tokenize>, b: ReturnType<typeof tokenize>): boolean {
  if (a.babyOf !== b.babyOf) return false;
  const x = [...a.rawTokens].sort().join(' ');
  const y = [...b.rawTokens].sort().join(' ');
  return x.length > 0 && x === y;
}

export function alertPairReason(a: NameAlertPerson, b: NameAlertPerson, ctx?: MatchContext): NameAlertReason | null {
  const ta = tokenize(a.name);
  const tb = tokenize(b.name);
  if (ta.tokens.length === 0 || tb.tokens.length === 0) return null;
  if (sameRawName(ta, tb)) return 'same_name';
  if (tokenSetSimilarity(ta, tb, ctx) >= ALERT_MIN_SIMILARITY) return 'sounds_alike';
  const ph = phoneticMatches(ta, tb);
  if (ph.shorter >= 2 && ph.matched === ph.shorter && ta.babyOf === tb.babyOf) return 'sounds_alike';
  // Different people with near-identical spellings (Wanjiku and Wanjiru, twins Kevin and Kelvin) are exactly the
  // confusable pairs a ward needs warning about, so the look-alike cap used for linking is lifted here.
  if (tokenSetSimilarity(ta, tb, ctx, { distinctCap: false }) >= LOOKALIKE_MIN_SIMILARITY) return 'sounds_alike';
  return null;
}

/**
 * Groups patients (normally one ward) whose names could be confused.
 * Returns an entry only for patients that are in a group.
 */
export function nameAlertGroups(people: NameAlertPerson[], ctx?: MatchContext): Map<string, NameAlert> {
  const sorted = [...people].sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
  const parent = new Map<string, string>(sorted.map((p) => [p.id, p.id]));
  const find = (x: string): string => {
    let r = x;
    while (parent.get(r) !== r) r = parent.get(r)!;
    parent.set(x, r);
    return r;
  };
  const pairReasons: { a: string; b: string; reason: NameAlertReason }[] = [];
  for (let i = 0; i < sorted.length; i++) {
    for (let j = i + 1; j < sorted.length; j++) {
      const reason = alertPairReason(sorted[i], sorted[j], ctx);
      if (!reason) continue;
      pairReasons.push({ a: sorted[i].id, b: sorted[j].id, reason });
      const ra = find(sorted[i].id);
      const rb = find(sorted[j].id);
      if (ra !== rb) parent.set(ra < rb ? rb : ra, ra < rb ? ra : rb);
    }
  }
  const groups = new Map<string, string[]>();
  for (const p of sorted) {
    const r = find(p.id);
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r)!.push(p.id);
  }
  const out = new Map<string, NameAlert>();
  for (const [root, members] of groups) {
    if (members.length < 2) continue;
    const set = new Set(members);
    const reasons = pairReasons.filter((p) => set.has(p.a)).map((p) => p.reason);
    const reason: NameAlertReason = reasons.every((r) => r === 'same_name') ? 'same_name' : 'sounds_alike';
    for (const id of members) {
      out.set(id, { groupId: `na-${root}`, reason, others: members.filter((m) => m !== id) });
    }
  }
  return out;
}
