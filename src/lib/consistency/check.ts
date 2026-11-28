import { fitScore } from '../watchdog/fit';
import { kbEntry } from '../watchdog/kb';
import type { PatientContext } from '../watchdog/types';
import { labDisplay } from '../terminology/labs';
import { identifierPolicyViolations, nextBestIdentifier, policyGroup, type Touchpoint } from '../identity/policy';
import {
  CONSISTENCY_VERSION,
  type ConsistencyContext,
  type ConsistencyFlag,
  type RecommendedAction,
  type ConsistencyPatient,
  type ConsistencyRecord,
  type ConsistencyRule,
  type ConsistencyResult,
  type ConsistencySeverity,
} from './types';

const Y = 365;

type RawFlag = Omit<ConsistencyFlag, 'likelyBelongsTo' | 'relatedPatientIds' | 'touchpoint' | 'recommendedAction' | 'askForIdentifier'>;
const SAME_NAME = 0.85;
const SOURCE: Record<string, string> = {
  registration: 'registration', ward: 'the ward record', lab: 'a lab result', pharmacy: 'pharmacy',
  radiology: 'radiology', outpatient: 'an outpatient visit', order_entry: 'an order',
};

function flag(
  patientId: string,
  ruleCode: ConsistencyRule,
  severity: ConsistencySeverity,
  message: string,
  ids: string[],
  other?: { id: string; displayName: string },
): RawFlag {
  const sourceRecordIds = [...new Set(ids)].sort();
  return {
    ruleCode,
    severity,
    message,
    evidence: { sourceRecordIds, ...(other ? { otherPatientId: other.id, otherDisplayName: other.displayName } : {}) },
    dedupeKey: `${patientId}:${ruleCode}:${sourceRecordIds.join(',')}`,
  };
}

function toWatchdogContext(p: ConsistencyPatient, records: ConsistencyRecord[]): PatientContext {
  return {
    patientId: p.id,
    displayName: p.displayName,
    bedLabel: null,
    mrnTail: null,
    ageDays: p.ageDays,
    sex: p.sex,
    conditions: records.flatMap((r) => r.conditions.filter((c) => c.category !== 'allergy').map((c) => ({ code: c.code, text: c.text, sourceRecordId: r.id }))),
    allergies: records.flatMap((r) => r.conditions.filter((c) => c.category === 'allergy' && c.code).map((c) => ({ classCode: c.code!.toUpperCase(), text: c.text, sourceRecordId: r.id }))),
    activeDrugs: [],
    recentLabs: records.flatMap((r) => r.observations.map((o) => ({ code: o.code, flag: o.flag, at: o.effectiveAt, sourceRecordId: r.id }))),
    lastActions: [],
  };
}

const isPregnancyCode = (code: string | null, text: string) =>
  (code !== null && /^O\d/i.test(code)) || /\bpregnan|antenatal|labou?r\b|postnatal|postpartum/i.test(text);
const isProstate = (code: string | null, text: string) => (code !== null && /^(N40|C61)/i.test(code)) || /prostat/i.test(text);

/** Neighbour with the same or a similar name who fits the finding better, to point staff at a likely mix-up. */
function likelyOwner(
  ctx: ConsistencyContext,
  fits: (p: ConsistencyPatient, records: ConsistencyRecord[]) => boolean,
): { id: string; displayName: string } | undefined {
  const n = ctx.neighbours
    .filter((x) => x.patient.id !== ctx.patient.id && ctx.nameSim(x.patient.displayName, ctx.patient.displayName) >= SAME_NAME)
    .find((x) => fits(x.patient, x.records));
  return n ? { id: n.patient.id, displayName: n.patient.displayName } : undefined;
}

function mayBelong(o?: { displayName: string }): string {
  return o ? ` It may belong to ${o.displayName}, a patient with a similar name.` : '';
}

function sexRules(ctx: ConsistencyContext, out: RawFlag[]): void {
  const { patient: p, records } = ctx;
  const known = records.filter((r) => r.recordedSex === 'male' || r.recordedSex === 'female');
  const sexes = new Set(known.map((r) => r.recordedSex));
  if (sexes.size > 1) {
    const odd = known.filter((r) => p.sex !== 'unknown' && r.recordedSex !== p.sex);
    const parts = [...sexes].map((s) => `${s} (${known.filter((r) => r.recordedSex === s).map((r) => SOURCE[r.origin]).filter((v, i, a) => a.indexOf(v) === i).join(', ')})`);
    out.push(flag(p.id, 'SEX_CONFLICT', 'high', `Records disagree on sex: ${parts.join(' and ')}.`, (odd.length ? odd : known).map((r) => r.id)));
  }
  if (p.sex !== 'female' && p.sex !== 'male') return;
  for (const r of records) {
    for (const o of r.observations) {
      const e = kbEntry(o.code);
      if (!e?.sex || e.sex === p.sex) continue;
      if (o.code === 'HCG' && o.flag !== 'POS') continue;
      const other = likelyOwner(ctx, (n) => n.sex === e.sex);
      out.push(flag(p.id, 'SEX_CONFLICT', 'high', `${labDisplay(o.code) ?? o.rawName} result on a ${p.sex} patient.${mayBelong(other)}`, [r.id], other));
    }
    for (const c of r.conditions) {
      if (p.sex === 'male' && isPregnancyCode(c.code, c.text)) {
        const other = likelyOwner(ctx, (n) => n.sex === 'female');
        out.push(flag(p.id, 'SEX_CONFLICT', 'high', `Pregnancy-related record (${c.text}) on a male patient.${mayBelong(other)}`, [r.id], other));
      }
      if (p.sex === 'female' && isProstate(c.code, c.text)) {
        const other = likelyOwner(ctx, (n) => n.sex === 'male');
        out.push(flag(p.id, 'SEX_CONFLICT', 'high', `Prostate record (${c.text}) on a female patient.${mayBelong(other)}`, [r.id], other));
      }
    }
    for (const m of r.medications) {
      const e = m.drugCode ? kbEntry(m.drugCode) : undefined;
      if (!e?.sex || e.sex === p.sex) continue;
      const other = likelyOwner(ctx, (n) => n.sex === e.sex);
      out.push(flag(p.id, 'SEX_CONFLICT', 'high', `${m.drug} is recorded for a ${p.sex} patient but is only used for ${e.sex} patients.${mayBelong(other)}`, [r.id], other));
    }
  }
}

function ageRules(ctx: ConsistencyContext, out: RawFlag[]): void {
  const { patient: p, records } = ctx;
  if (p.ageDays === null) return;
  const years = p.ageDays / Y;
  const ageText = p.ageDays < 60 ? `${p.ageDays} days old` : years < 2 ? `${Math.floor(p.ageDays / 30.4)} months old` : `${Math.floor(years)} years old`;
  const fitsAge = (min: number, max: number) => (n: ConsistencyPatient) => n.ageDays !== null && n.ageDays >= min && n.ageDays <= max;
  for (const r of records) {
    for (const m of r.medications) {
      const e = m.drugCode ? kbEntry(m.drugCode) : undefined;
      if (!e) continue;
      if (e.minAgeDays !== undefined && p.ageDays < e.minAgeDays) {
        const other = likelyOwner(ctx, fitsAge(e.minAgeDays, 200 * Y));
        out.push(flag(p.id, 'AGE_CONFLICT', 'high', `${m.drug} is recorded for a patient who is ${ageText}, below its age limit.${mayBelong(other)}`, [r.id], other));
      }
    }
    for (const o of r.observations) {
      const e = kbEntry(o.code);
      if (o.code === 'HCG' && o.flag === 'POS' && (years < 10 || years > 55)) {
        const other = likelyOwner(ctx, fitsAge(12 * Y, 50 * Y));
        out.push(flag(p.id, 'AGE_CONFLICT', 'high', `Positive pregnancy test for a patient who is ${ageText}.${mayBelong(other)}`, [r.id], other));
      } else if (e?.minAgeDays !== undefined && p.ageDays < e.minAgeDays) {
        const other = likelyOwner(ctx, fitsAge(e.minAgeDays, 200 * Y));
        out.push(flag(p.id, 'AGE_CONFLICT', 'medium', `${labDisplay(o.code) ?? o.rawName} result for a patient who is ${ageText}.${mayBelong(other)}`, [r.id], other));
      } else if (p.ageDays < 90 && ['HBA1C', 'PSA', 'LIPIDS'].includes(o.code)) {
        const other = likelyOwner(ctx, fitsAge(18 * Y, 200 * Y));
        out.push(flag(p.id, 'AGE_CONFLICT', 'medium', `${labDisplay(o.code) ?? o.rawName} result for a newborn.${mayBelong(other)}`, [r.id], other));
      }
    }
    for (const c of r.conditions) {
      if (isPregnancyCode(c.code, c.text) && (years < 10 || years > 55)) {
        const other = likelyOwner(ctx, fitsAge(12 * Y, 50 * Y));
        out.push(flag(p.id, 'AGE_CONFLICT', 'high', `Pregnancy-related record (${c.text}) for a patient who is ${ageText}.${mayBelong(other)}`, [r.id], other));
      }
    }
  }
}

function dxRxRule(ctx: ConsistencyContext, out: RawFlag[]): void {
  const { patient: p, records } = ctx;
  const self = toWatchdogContext(p, records);
  const seen = new Set<string>();
  for (const r of records) {
    for (const m of r.medications) {
      if (!m.drugCode || seen.has(m.drugCode) || m.status.toLowerCase() !== 'active') continue;
      const e = kbEntry(m.drugCode);
      if (!e || e.kind !== 'medication' || e.indications.length === 0) continue;
      seen.add(m.drugCode);
      const f = fitScore(e, self);
      if (f.indicationMatched || f.labMatched) continue;
      const ids = records.filter((x) => x.medications.some((y) => y.drugCode === m.drugCode)).map((x) => x.id);
      const other = likelyOwner(ctx, (n, recs) => {
        const nf = fitScore(e, toWatchdogContext(n, recs));
        return nf.indicationMatched || nf.labMatched;
      });
      const label = [...new Set(e.indications.map((i) => i.label))].slice(0, 2).join(' or ');
      out.push(
        flag(
          p.id,
          'DX_RX_MISMATCH',
          other ? 'high' : 'medium',
          `${m.drug} is recorded, but no confirmed record of ${label} supports it.${other ? ` ${other.displayName}, a patient with a similar name, has a supporting record.` : ''}`,
          ids,
          other,
        ),
      );
    }
  }
}

function orderRules(ctx: ConsistencyContext, out: RawFlag[]): void {
  const { patient: p, records, orders, now } = ctx;
  const hours = ctx.options?.orderResultHours ?? 24;
  for (const o of orders) {
    if (o.status !== 'active' || o.kind === 'medication') continue;
    const orderedAt = Date.parse(o.orderedAt);
    if (Number.isNaN(orderedAt) || now.getTime() - orderedAt < hours * 3_600_000) continue;
    const resulted =
      o.kind === 'lab'
        ? records.some((r) => r.observations.some((x) => x.code === o.code && Date.parse(x.effectiveAt) >= orderedAt))
        : records.some((r) => r.origin === 'radiology' && Date.parse(r.recordedAt) >= orderedAt);
    if (!resulted) {
      const h = Math.floor((now.getTime() - orderedAt) / 3_600_000);
      out.push(flag(p.id, 'ORDER_WITHOUT_RESULT', 'low', `${o.display} was ordered ${h} hours ago and has no result yet. Check the sample or request did not go to another patient.`, [o.sourceRecordId]));
    }
  }
  if (!ctx.options?.labOrderRequired) return;
  for (const r of records) {
    for (const x of r.observations) {
      const e = kbEntry(x.code);
      if (!e || e.kind !== 'lab') continue;
      const t = Date.parse(x.effectiveAt);
      const ordered = orders.some((o) => o.code === x.code && Date.parse(o.orderedAt) <= t && t - Date.parse(o.orderedAt) <= 7 * 24 * 3_600_000);
      if (!ordered) out.push(flag(p.id, 'LAB_WITHOUT_ORDER', 'low', `${labDisplay(x.code) ?? x.rawName} result arrived with no matching order for this patient.`, [r.id]));
    }
  }
}

export function parseBloodGroup(text: string | null): string | null {
  if (!text) return null;
  const t = text.toUpperCase().replace(/\s+/g, ' ');
  const abo = /(?:^|[^A-Z])(AB|A|B|O)(?![A-Z])/.exec(t)?.[1];
  if (!abo) return null;
  const neg = /NEG|-/.test(t);
  const pos = /POS|\+/.test(t);
  if (neg === pos) return abo;
  return `${abo}${pos ? '+' : '-'}`;
}

function bloodGroupRule(ctx: ConsistencyContext, out: RawFlag[]): void {
  const found: { g: string; id: string }[] = [];
  for (const r of ctx.records)
    for (const o of r.observations) {
      if (o.code !== 'BLOOD_GROUP') continue;
      const g = parseBloodGroup(o.valueText);
      if (g) found.push({ g, id: r.id });
    }
  const abo = new Set(found.map((f) => f.g.replace(/[+-]$/, '')));
  const rh = new Set(found.map((f) => f.g.slice(-1)).filter((s) => s === '+' || s === '-'));
  if (abo.size > 1 || rh.size > 1) {
    out.push(
      flag(ctx.patient.id, 'BLOODGROUP_CONFLICT', 'high', `Two different blood groups are recorded (${[...new Set(found.map((f) => f.g))].join(' and ')}). Do not transfuse until a new group and crossmatch is done.`, found.map((f) => f.id)),
    );
  }
}

function allergyRule(ctx: ConsistencyContext, out: RawFlag[]): void {
  const allergies = ctx.records.flatMap((r) => r.conditions.filter((c) => c.category === 'allergy' && c.code).map((c) => ({ cls: c.code!.toUpperCase(), text: c.text, id: r.id })));
  if (allergies.length === 0) return;
  for (const r of ctx.records) {
    for (const m of r.medications) {
      if (!m.drugCode || m.status.toLowerCase() !== 'active') continue;
      const classes = kbEntry(m.drugCode)?.drugClasses ?? [];
      const hit = allergies.find((a) => classes.includes(a.cls));
      if (!hit) continue;
      out.push(
        flag(ctx.patient.id, 'ALLERGY_DISPENSED', 'high', `${m.drug} is ${r.origin === 'pharmacy' ? 'dispensed' : 'recorded as active'}, but a confirmed allergy is on file: ${hit.text}.`, [r.id, hit.id]),
      );
    }
  }
}

type BodySystem = 'cardio' | 'resp' | 'gi' | 'neuro' | 'renal' | 'obstetric' | 'injury' | 'endocrine' | 'skin' | 'msk' | 'eye_ear' | 'blood' | 'mental';

const COMPLAINT_SYSTEMS: [RegExp, BodySystem[]][] = [
  [/chest pain|palpitation/, ['cardio', 'resp', 'msk', 'gi']],
  [/cough|breath|wheez|asthma/, ['resp', 'cardio']],
  [/abdominal|vomit|diarrh|stomach|jaundice/, ['gi', 'obstetric', 'renal']],
  [/headache|seizure|convuls|weakness of|confus|unconscious|fit\b/, ['neuro', 'injury']],
  [/urin|dysuria|flank/, ['renal', 'obstetric']],
  [/pregnan|labou?r|contraction|bleeding pv|antenatal|fetal/, ['obstetric']],
  [/injur|fall|accident|cut|burn|wound|fracture|assault|stab/, ['injury', 'skin', 'msk']],
  [/thirst|high sugar|polyuria/, ['endocrine']],
  [/rash|itch|ulcer/, ['skin', 'endocrine']],
  [/joint|back pain|swollen leg|leg pain/, ['msk', 'cardio', 'injury']],
  [/pale|tired|bleeding/, ['blood', 'obstetric', 'gi']],
];

function icdSystem(code: string): BodySystem | 'any' | null {
  const c = code.toUpperCase();
  const ch = c[0];
  if (ch === 'A' || ch === 'B') return 'any';
  if (ch === 'R' || ch === 'Z' || ch === 'C') return null;
  if (ch === 'D') return Number(c.slice(1, 3)) < 50 ? null : 'blood';
  if (ch === 'I' && c[1] === '6') return 'neuro';
  const map: Record<string, BodySystem> = { E: 'endocrine', F: 'mental', G: 'neuro', H: 'eye_ear', I: 'cardio', J: 'resp', K: 'gi', L: 'skin', M: 'msk', N: 'renal', O: 'obstetric', S: 'injury', T: 'injury' };
  return map[ch] ?? null;
}

function triageRule(ctx: ConsistencyContext, out: RawFlag[]): void {
  const triage = ctx.records.flatMap((r) => r.notes.filter((n) => n.kind === 'triage').map((n) => ({ text: n.text.toLowerCase(), id: r.id, raw: n.text })));
  const dx = ctx.records.flatMap((r) => r.conditions.filter((c) => c.category !== 'allergy' && c.code).map((c) => ({ sys: icdSystem(c.code!), text: c.text, id: r.id })));
  const usable = dx.filter((d) => d.sys !== null);
  if (triage.length === 0 || usable.length === 0 || usable.some((d) => d.sys === 'any')) return;
  for (const t of triage) {
    const systems = new Set(COMPLAINT_SYSTEMS.filter(([re]) => re.test(t.text)).flatMap(([, s]) => s));
    if (systems.size === 0 || /fever/.test(t.text)) continue;
    if (usable.some((d) => systems.has(d.sys as BodySystem))) continue;
    out.push(
      flag(ctx.patient.id, 'TRIAGE_DX_CONFLICT', 'low', `Triage complaint "${t.raw}" does not fit the recorded diagnosis (${usable.map((d) => d.text).join(', ')}). Check the triage note is for this patient.`, [t.id, ...usable.map((d) => d.id)]),
    );
  }
}

const PAEDIATRIC_YEARS = 12;
/** Rough single-dose bands in mg for the DOSE_AGE rule (kb1 demo values, for clinical review). */
const DOSE_BANDS: Record<string, { adultMinMg: number; childMaxMg: number }> = {
  PARACETAMOL: { adultMinMg: 500, childMaxMg: 500 },
  AMOXICILLIN: { adultMinMg: 250, childMaxMg: 500 },
  CEFTRIAXONE: { adultMinMg: 1000, childMaxMg: 1000 },
  METFORMIN: { adultMinMg: 500, childMaxMg: 1000 },
};

export function doseMg(dose: string | null): number | null {
  if (!dose || /\/\s*kg|per kg|mg\/kg/i.test(dose)) return null;
  const m = /^(\d+(?:\.\d+)?)\s*\/\s*\d+/.exec(dose) ?? /(\d+(?:\.\d+)?)\s*(mg|g)\b/i.exec(dose);
  if (!m) return null;
  const v = Number(m[1]);
  return m[2]?.toLowerCase() === 'g' ? v * 1000 : v;
}

function doseAgeRule(ctx: ConsistencyContext, out: RawFlag[]): void {
  const { patient: p, records } = ctx;
  if (p.ageDays === null) return;
  const years = p.ageDays / Y;
  for (const r of records) {
    for (const m of r.medications) {
      const band = m.drugCode ? DOSE_BANDS[m.drugCode] : undefined;
      const mg = doseMg(m.dose);
      if (!band || mg === null) continue;
      if (years >= 18 && mg < band.adultMinMg) {
        const other = likelyOwner(ctx, (n) => n.ageDays !== null && n.ageDays < PAEDIATRIC_YEARS * Y);
        out.push(flag(p.id, 'DOSE_AGE', 'medium', `${m.drug} ${m.dose} looks like a child's dose, but this patient is an adult.${mayBelong(other)}`, [r.id], other));
      } else if (years < PAEDIATRIC_YEARS && mg > band.childMaxMg) {
        const other = likelyOwner(ctx, (n) => n.ageDays !== null && n.ageDays >= 18 * Y);
        out.push(flag(p.id, 'DOSE_AGE', 'high', `${m.drug} ${m.dose} is an adult dose, but this patient is a child.${mayBelong(other)}`, [r.id], other));
      }
    }
  }
}

const PREGNANCY_WORDS = /\b(pregnan\w*|gravid\w*|antenatal|gestation\w*|lmp|weeks? of amenorrh\w*|fundal height|g\d\s*p\d)\b/i;
const PROSTATE_WORDS = /\b(prostat\w*|psa)\b/i;

function noteSexRule(ctx: ConsistencyContext, out: RawFlag[]): void {
  const { patient: p, records } = ctx;
  if (p.sex !== 'male' && p.sex !== 'female') return;
  const re = p.sex === 'male' ? PREGNANCY_WORDS : PROSTATE_WORDS;
  for (const r of records) {
    const hit = r.notes.find((n) => re.test(n.text));
    if (!hit) continue;
    const other = likelyOwner(ctx, (n) => n.sex === (p.sex === 'male' ? 'female' : 'male'));
    const what = p.sex === 'male' ? 'mentions pregnancy' : 'mentions the prostate';
    out.push(flag(p.id, 'NOTE_SEX', 'medium', `A ${hit.kind} note ${what}, but this patient is recorded as ${p.sex}.${mayBelong(other)}`, [r.id], other));
  }
}

function timelineRule(ctx: ConsistencyContext, out: RawFlag[]): void {
  const { patient: p, records, now } = ctx;
  const birth = p.ageDays !== null ? now.getTime() - p.ageDays * 86_400_000 : null;
  for (const r of records) {
    const t = Date.parse(r.recordedAt);
    if (birth !== null && r.origin !== 'registration' && t < birth - 86_400_000) {
      const other = likelyOwner(ctx, (n) => n.ageDays !== null && now.getTime() - n.ageDays * 86_400_000 < t);
      out.push(flag(p.id, 'TIMELINE', 'high', `${r.title} is dated before this patient was born.${mayBelong(other)}`, [r.id], other));
    }
    for (const o of r.observations) {
      const at = Date.parse(o.effectiveAt);
      if (at > now.getTime() + 3_600_000) {
        out.push(flag(p.id, 'TIMELINE', 'medium', `${labDisplay(o.code) ?? o.rawName} result is dated in the future.`, [r.id]));
        continue;
      }
      const samples = (ctx.events ?? []).filter((e) => e.kind === 'sample_collected' && e.code === o.code).map((e) => Date.parse(e.at));
      if (samples.length === 0) continue;
      const before = samples.some((s) => s <= at);
      const soonAfter = samples.some((s) => s > at && s - at <= 72 * 3_600_000);
      if (!before && soonAfter)
        out.push(flag(p.id, 'TIMELINE', 'high', `${labDisplay(o.code) ?? o.rawName} result was reported before this patient's sample was collected. The result may belong to another patient.`, [r.id]));
    }
  }
}

function rxNotOrderedRule(ctx: ConsistencyContext, out: RawFlag[]): void {
  if (!ctx.options?.rxOrderRequired) return;
  const recent = ctx.now.getTime() - 48 * 3_600_000;
  for (const r of ctx.records) {
    if (r.origin !== 'pharmacy' || Date.parse(r.recordedAt) < recent) continue;
    for (const m of r.medications) {
      if (!m.drugCode) continue;
      const ordered = ctx.orders.some((o) => o.kind === 'medication' && o.code === m.drugCode);
      if (!ordered) out.push(flag(ctx.patient.id, 'RX_NOT_ORDERED', 'medium', `${m.drug} was dispensed but no order for it exists for this patient.`, [r.id]));
    }
  }
}

function policyRule(ctx: ConsistencyContext, out: RawFlag[]): void {
  const v = identifierPolicyViolations({ ageDays: ctx.patient.ageDays, hasNationalId: ctx.patient.hasNationalId ?? false });
  const reg = ctx.records.filter((r) => r.origin === 'registration').map((r) => r.id);
  for (const x of v) out.push(flag(ctx.patient.id, x.ruleCode, x.severity, x.message, reg.length ? reg : ctx.records.slice(0, 1).map((r) => r.id)));
}

const TOUCH_ORDER: Touchpoint[] = ['pharmacy', 'lab', 'imaging', 'ward', 'triage', 'consultation', 'registration'];

function touchpointOf(r: ConsistencyRecord): Touchpoint {
  switch (r.origin) {
    case 'pharmacy': return 'pharmacy';
    case 'lab': return 'lab';
    case 'radiology': return 'imaging';
    case 'ward': return 'ward';
    case 'registration': return 'registration';
    default: return r.notes.some((n) => n.kind === 'triage') ? 'triage' : 'consultation';
  }
}

const IDENTITY_RULES = new Set<ConsistencyRule>(['SEX_CONFLICT', 'AGE_CONFLICT', 'TIMELINE', 'NOTE_SEX', 'DOSE_AGE', 'POLICY_VIOLATION', 'TRIAGE_DX_CONFLICT']);

function enrich(ctx: ConsistencyContext, f: RawFlag): ConsistencyFlag {
  const byId = new Map(ctx.records.map((r) => [r.id, r]));
  const touches = f.evidence.sourceRecordIds.map((id) => byId.get(id)).filter((r): r is ConsistencyRecord => !!r).map(touchpointOf);
  const touchpoint = TOUCH_ORDER.find((t) => touches.includes(t)) ?? (ctx.orders.some((o) => f.evidence.sourceRecordIds.includes(o.sourceRecordId)) ? 'consultation' : 'registration');
  const likelyBelongsTo = f.evidence.otherPatientId ? { patientId: f.evidence.otherPatientId, displayName: f.evidence.otherDisplayName ?? '' } : null;
  let recommendedAction: RecommendedAction;
  if (f.severity === 'high' && (touchpoint === 'lab' || touchpoint === 'pharmacy' || touchpoint === 'imaging')) recommendedAction = 'hold';
  else if (likelyBelongsTo || f.ruleCode === 'POLICY_VIOLATION') recommendedAction = 'ask_identifier';
  else recommendedAction = f.severity === 'low' ? 'warn' : 'review';
  const askForIdentifier =
    likelyBelongsTo || IDENTITY_RULES.has(f.ruleCode)
      ? nextBestIdentifier(policyGroup({ ageDays: ctx.patient.ageDays, flags: ctx.patient.flags }))
      : null;
  return {
    ...f,
    likelyBelongsTo,
    relatedPatientIds: likelyBelongsTo ? [likelyBelongsTo.patientId] : [],
    touchpoint,
    recommendedAction,
    askForIdentifier,
  };
}

const SEV: Record<ConsistencySeverity, number> = { high: 0, medium: 1, low: 2 };

/** Cross-stage consistency sweep over one patient's confirmed records. Pure and deterministic; flags go to a human inbox. */
export function checkPatientConsistency(ctx: ConsistencyContext): ConsistencyResult {
  const out: RawFlag[] = [];
  sexRules(ctx, out);
  ageRules(ctx, out);
  dxRxRule(ctx, out);
  orderRules(ctx, out);
  bloodGroupRule(ctx, out);
  allergyRule(ctx, out);
  triageRule(ctx, out);
  policyRule(ctx, out);
  timelineRule(ctx, out);
  doseAgeRule(ctx, out);
  noteSexRule(ctx, out);
  rxNotOrderedRule(ctx, out);
  const unique = new Map<string, RawFlag>();
  for (const f of out) if (!unique.has(f.dedupeKey)) unique.set(f.dedupeKey, f);
  const flags = [...unique.values()]
    .sort((a, b) => SEV[a.severity] - SEV[b.severity] || a.ruleCode.localeCompare(b.ruleCode) || a.dedupeKey.localeCompare(b.dedupeKey))
    .map((f) => enrich(ctx, f));
  return { flags, version: CONSISTENCY_VERSION };
}
