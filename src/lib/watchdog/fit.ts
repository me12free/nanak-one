import type { KbEntry, KbIndication, PatientContext } from './types';

export const FIT_INDICATION = 3;
export const FIT_LAB = 2;
export const FIT_CONTINUATION = 1;
export const FIT_VIOLATION = -5;

const normCode = (c: string) => c.toUpperCase().replace(/[^A-Z0-9]/g, '');

export function conditionMatches(ind: KbIndication, cond: { code: string | null; text: string }): boolean {
  if (ind.icd10Prefix && cond.code && normCode(cond.code).startsWith(normCode(ind.icd10Prefix))) return true;
  if (ind.textMatch) {
    const t = ` ${cond.text.toLowerCase()} `;
    return ind.textMatch.some((w) => t.includes(w));
  }
  return false;
}

export interface FitDetail {
  score: number;
  /** Labels such as "type 2 diabetes" or "high HbA1c" that support the order, from confirmed records. */
  facts: string[];
  sourceRecordIds: string[];
  indicationMatched: boolean;
  labMatched: boolean;
  continuation: boolean;
  allergy: { classCode: string; text: string; sourceRecordId: string } | null;
  sexViolation: boolean;
  ageViolation: 'too_young' | 'too_old' | null;
}

export function sexViolation(entry: KbEntry, ctx: PatientContext): boolean {
  if (!entry.sex) return false;
  if (ctx.sex !== 'female' && ctx.sex !== 'male') return false;
  return ctx.sex !== entry.sex;
}

export function ageViolation(entry: KbEntry, ctx: PatientContext): 'too_young' | 'too_old' | null {
  if (ctx.ageDays === null) return null;
  if (entry.minAgeDays !== undefined && ctx.ageDays < entry.minAgeDays) return 'too_young';
  if (entry.maxAgeDays !== undefined && ctx.ageDays > entry.maxAgeDays) return 'too_old';
  return null;
}

/** How well a patient's confirmed record supports an order (kb1 weights). */
export function fitScore(entry: KbEntry, ctx: PatientContext): FitDetail {
  const facts: string[] = [];
  const ids = new Set<string>();
  const labels = new Set<string>();
  for (const ind of entry.indications) {
    for (const c of ctx.conditions) {
      if (!conditionMatches(ind, c)) continue;
      ids.add(c.sourceRecordId);
      if (!labels.has(ind.label)) {
        labels.add(ind.label);
        facts.push(c.text);
      }
    }
  }
  const labLabels = new Set<string>();
  for (const trig of entry.labTriggers) {
    for (const l of ctx.recentLabs) {
      if (l.code !== trig.code || !l.flag || !trig.flags.includes(l.flag)) continue;
      ids.add(l.sourceRecordId);
      if (!labLabels.has(trig.label)) {
        labLabels.add(trig.label);
        facts.push(trig.label);
      }
    }
  }
  const cont = ctx.activeDrugs.filter((d) => d.drugCode === entry.code);
  for (const d of cont) ids.add(d.sourceRecordId);
  if (cont.length > 0) facts.push(`already on ${entry.display.toLowerCase()}`);

  const allergy = ctx.allergies.find((a) => entry.drugClasses.includes(a.classCode.toUpperCase())) ?? null;
  const sexBad = sexViolation(entry, ctx);
  const ageBad = ageViolation(entry, ctx);

  let score = labels.size * FIT_INDICATION + labLabels.size * FIT_LAB + (cont.length > 0 ? FIT_CONTINUATION : 0);
  if (allergy) score += FIT_VIOLATION;
  if (sexBad) score += FIT_VIOLATION;
  if (ageBad) score += FIT_VIOLATION;

  return {
    score,
    facts,
    sourceRecordIds: [...ids].sort(),
    indicationMatched: labels.size > 0,
    labMatched: labLabels.size > 0,
    continuation: cont.length > 0,
    allergy,
    sexViolation: sexBad,
    ageViolation: ageBad,
  };
}
