import type { ConfirmedRecord, Origin } from '../summary/types';
import { labDisplay } from '../terminology/labs';
import type { RuleCode } from '../watchdog/types';

/**
 * The only shape of patient data that may leave the hospital, and only when AI is enabled.
 * No names, MRN, DOB, phone, ID or SHA numbers, guardians, photos, ward, bed, staff names,
 * free-text notes, record titles or source references. Dates become whole-day offsets from today.
 */
export interface PseudoRecord {
  alias: string;
  patient: string;
  source: string;
  day: number;
  observations: { test: string; value: number | string | null; unit: string | null; low: number | null; high: number | null; flag: string | null }[];
  conditions: { category: string; code: string | null; text: string; onsetDay: number | null }[];
  medications: { drug: string; dose: string | null; route: string | null; frequency: string | null; status: string }[];
}

export interface PseudoPatient {
  label: string;
  ageYears: number | null;
  sex: string;
}

export interface PseudoPayload {
  patients: PseudoPatient[];
  records: PseudoRecord[];
}

export interface Pseudonymised {
  payload: PseudoPayload;
  /** alias -> source record uuid; never sent. */
  aliasMap: Map<string, string>;
}

const SOURCE_LABEL: Record<Origin, string> = {
  registration: 'Registration',
  ward: 'Ward record',
  lab: 'Lab result',
  pharmacy: 'Pharmacy record',
  radiology: 'Radiology report',
  outpatient: 'Outpatient visit',
  order_entry: 'Order',
};

const DAY_MS = 86_400_000;

export function dayOffset(iso: string | null, now: Date): number | null {
  if (!iso) return null;
  const t = Date.parse(iso.length === 10 ? `${iso}T00:00:00Z` : iso);
  if (Number.isNaN(t)) return null;
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const d = new Date(t);
  const day = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  return Math.round((day - today) / DAY_MS);
}

/** Strips anything that looks like an identifier from structured text fields. */
export function scrubText(s: string): string {
  return s
    .replace(/\bDEMO-[A-Z0-9-]+\b/gi, '[id]')
    .replace(/\+?\d[\d\s-]{7,}\d/g, '[number]')
    .replace(/\b(mrn|ip|op|id|sha)\s*[:#.]?\s*[a-z0-9-]{3,}\b/gi, '[id]')
    .replace(/\bbed\s*\w+\b/gi, '[bed]')
    .slice(0, 300);
}

function toPseudo(r: ConfirmedRecord, alias: string, patient: string, now: Date): PseudoRecord {
  return {
    alias,
    patient,
    source: SOURCE_LABEL[r.origin],
    day: dayOffset(r.recordedAt, now) ?? 0,
    observations: r.observations.map((o) => ({
      test: (o.code !== 'UNMAPPED' && labDisplay(o.code)) || scrubText(o.rawName),
      value: o.valueNum ?? (o.valueText !== null ? scrubText(o.valueText) : null),
      unit: o.unit,
      low: o.refLow,
      high: o.refHigh,
      flag: o.flag,
    })),
    conditions: r.conditions.map((c) => ({
      category: c.category,
      code: c.code,
      text: scrubText(c.text),
      onsetDay: dayOffset(c.onset, now),
    })),
    medications: r.medications.map((m) => ({
      drug: scrubText(m.drug),
      dose: m.dose,
      route: m.route,
      frequency: m.frequency,
      status: m.status,
    })),
  };
}

export function pseudonymiseForSummary(
  patient: { ageYears: number | null; sex: string },
  records: ConfirmedRecord[],
  now: Date,
): Pseudonymised {
  const sorted = [...records].sort((a, b) => a.recordedAt.localeCompare(b.recordedAt) || a.id.localeCompare(b.id));
  const aliasMap = new Map<string, string>();
  const out: PseudoRecord[] = sorted.map((r, i) => {
    const alias = `R${i + 1}`;
    aliasMap.set(alias, r.id);
    return toPseudo(r, alias, 'Patient', now);
  });
  return { payload: { patients: [{ label: 'Patient', ageYears: patient.ageYears, sex: patient.sex }], records: out }, aliasMap };
}

export interface FlagForAi {
  ruleCode: RuleCode;
  severity: 'warn' | 'block' | 'hard_stop';
  orderDisplay: string;
  fitSelf?: number;
  fitOther?: number;
  matchedFacts?: string[];
}

/** Neutral restatement of a flag for the model: no names, beds or MRNs from the template message. */
export function neutralFlagText(f: FlagForAi): string {
  const facts = f.matchedFacts && f.matchedFacts.length > 0 ? ` Supporting facts: ${f.matchedFacts.map(scrubText).join('; ')}.` : '';
  switch (f.ruleCode) {
    case 'BETTER_FIT_OTHER':
      return `The order "${f.orderDisplay}" fits Patient B (fit score ${f.fitOther ?? 0}) better than Patient A (fit score ${f.fitSelf ?? 0}), who is the patient it is about to be given to.${facts}`;
    case 'PATIENT_MISMATCH':
      return `The order "${f.orderDisplay}" belongs to a different patient from the one whose identity was checked.`;
    case 'IDENTITY_UNRESOLVED':
      return `The order "${f.orderDisplay}" has no confirmed patient yet.`;
    case 'ALLERGY':
      return `Patient A has a recorded allergy to a drug group that includes "${f.orderDisplay}".${facts}`;
    case 'SEX':
      return `"${f.orderDisplay}" is sex-specific and does not fit Patient A's recorded sex.`;
    case 'AGE':
      return `"${f.orderDisplay}" is outside the age limits in the rule set for Patient A.`;
    case 'DUPLICATE':
      return `"${f.orderDisplay}" was already recorded for Patient A within its minimum interval.`;
    case 'NO_INDICATION':
      return `No confirmed record for Patient A supports "${f.orderDisplay}".`;
  }
}

export function pseudonymiseForFlag(
  present: { ageYears: number | null; sex: string; records: ConfirmedRecord[] },
  other: { ageYears: number | null; sex: string; records: ConfirmedRecord[] } | null,
  now: Date,
): Pseudonymised {
  const aliasMap = new Map<string, string>();
  const records: PseudoRecord[] = [];
  let n = 0;
  const add = (rs: ConfirmedRecord[], label: string) => {
    for (const r of [...rs].sort((a, b) => a.recordedAt.localeCompare(b.recordedAt) || a.id.localeCompare(b.id))) {
      const alias = `R${++n}`;
      aliasMap.set(alias, r.id);
      records.push(toPseudo(r, alias, label, now));
    }
  };
  add(present.records, 'Patient A');
  const patients: PseudoPatient[] = [{ label: 'Patient A', ageYears: present.ageYears, sex: present.sex }];
  if (other) {
    add(other.records, 'Patient B');
    patients.push({ label: 'Patient B', ageYears: other.ageYears, sex: other.sex });
  }
  return { payload: { patients, records }, aliasMap };
}
