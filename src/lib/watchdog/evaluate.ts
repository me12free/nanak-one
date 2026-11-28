import { fitScore, type FitDetail } from './fit';
import { kbEntry } from './kb';
import {
  KB_VERSION,
  WATCHDOG_ENGINE_VERSION,
  type FlagSeverity,
  type KbEntry,
  type PatientContext,
  type Verdict,
  type WatchdogFlag,
  type WatchdogInput,
  type WatchdogResult,
} from './types';

const RANK: Record<Verdict, number> = { pass: 0, warn: 1, block: 2, hard_stop: 3 };
export const BETTER_FIT_MARGIN = 3;
export const NAME_PREFERENCE_MARGIN = 0.1;

function where(p: PatientContext): string {
  const parts: string[] = [];
  if (p.bedLabel) parts.push(`Bed ${p.bedLabel}`);
  if (p.mrnTail) parts.push(`MRN ..${p.mrnTail}`);
  return parts.join(', ');
}

function who(p: PatientContext): string {
  const w = where(p);
  return w ? `${p.displayName} (${w})` : p.displayName;
}

export function formatAge(ageDays: number): string {
  if (ageDays < 60) return `${ageDays} days old`;
  if (ageDays < 730) return `${Math.floor(ageDays / 30.4)} months old`;
  return `${Math.floor(ageDays / 365.25)} years old`;
}

function ageLimitText(days: number): string {
  if (days < 365) return `${Math.round(days / 7)} weeks`;
  return `${Math.round(days / 365)} years`;
}

function actedWord(entry: KbEntry): string {
  return entry.kind === 'medication' ? 'given' : entry.kind === 'lab' ? 'collected' : 'done';
}

function result(flags: WatchdogFlag[], fitSelf: number): WatchdogResult {
  const verdict = flags.reduce<Verdict>((v, f) => (RANK[f.severity] > RANK[v] ? f.severity : v), 'pass');
  const order: Record<FlagSeverity, number> = { hard_stop: 0, block: 1, warn: 2 };
  const sorted = [...flags].sort((a, b) => order[a.severity] - order[b.severity]);
  return { verdict, flags: sorted, fitSelf, engineVersion: WATCHDOG_ENGINE_VERSION, kbVersion: KB_VERSION };
}

function indicationLabel(entry: KbEntry): string {
  const labels = [...new Set(entry.indications.map((i) => i.label))];
  if (labels.length <= 2) return labels.join(' or ');
  return `${labels.slice(0, 2).join(', ')} or another listed reason`;
}

/**
 * Deterministic wrong-patient check run before an order is acted on.
 * Contexts must be built only from confirmed records. AI may explain a flag afterwards but never changes it.
 */
export function evaluateOrder(input: WatchdogInput): WatchdogResult {
  const { order, presentPatient: me, orderPatient, neighbours, now, nameSim } = input;

  if (!order.patientId) {
    return result(
      [
        {
          ruleCode: 'IDENTITY_UNRESOLVED',
          severity: 'hard_stop',
          message: "This order's patient has not been confirmed. Ask records to confirm the record before acting on it.",
          evidence: { sourceRecordIds: [order.sourceRecordId] },
        },
      ],
      0,
    );
  }

  if (order.patientId !== me.patientId) {
    const owner = orderPatient && orderPatient.patientId === order.patientId ? who(orderPatient) : 'another patient';
    return result(
      [
        {
          ruleCode: 'PATIENT_MISMATCH',
          severity: 'hard_stop',
          message: `This order is for ${owner}. The patient you verified is ${who(me)}. Do not continue with this patient.`,
          evidence: {
            sourceRecordIds: [order.sourceRecordId],
            otherPatientId: order.patientId,
            otherDisplayName: orderPatient?.displayName,
            otherBedLabel: orderPatient?.bedLabel ?? null,
            otherMrnTail: orderPatient?.mrnTail ?? null,
            nameSimilarity: orderPatient ? round2(nameSim(orderPatient.displayName, me.displayName)) : undefined,
          },
        },
      ],
      0,
    );
  }

  const entry = kbEntry(order.code);
  if (!entry) return result([], 0);

  const flags: WatchdogFlag[] = [];
  const self = fitScore(entry, me);

  if (self.allergy) {
    flags.push({
      ruleCode: 'ALLERGY',
      severity: 'block',
      message: `Confirmed allergy: ${self.allergy.text}. ${entry.display} is in the ${self.allergy.classCode.toLowerCase().replace(/_/g, ' ')} group.`,
      evidence: { sourceRecordIds: [self.allergy.sourceRecordId], matchedFacts: [self.allergy.text] },
    });
  }
  if (self.sexViolation) {
    flags.push({
      ruleCode: 'SEX',
      severity: 'block',
      message: `${entry.display} is only for ${entry.sex} patients. This patient is recorded as ${me.sex}.`,
      evidence: { sourceRecordIds: [order.sourceRecordId] },
    });
  }
  if (self.ageViolation && me.ageDays !== null) {
    const limit =
      self.ageViolation === 'too_young'
        ? `under ${ageLimitText(entry.minAgeDays ?? 0)}`
        : `over ${ageLimitText(entry.maxAgeDays ?? 0)}`;
    flags.push({
      ruleCode: 'AGE',
      severity: 'block',
      message: `${entry.display} is not used for patients ${limit}. This patient is ${formatAge(me.ageDays)}.`,
      evidence: { sourceRecordIds: [order.sourceRecordId] },
    });
  }
  if (entry.minIntervalHours !== undefined) {
    const last = me.lastActions
      .filter((a) => a.orderCode === entry.code)
      .map((a) => Date.parse(a.at))
      .filter((t) => !Number.isNaN(t) && t <= now.getTime())
      .sort((a, b) => b - a)[0];
    if (last !== undefined) {
      const hours = (now.getTime() - last) / 3_600_000;
      if (hours < entry.minIntervalHours) {
        const ago = hours < 1 ? `${Math.max(1, Math.round(hours * 60))} minutes` : `${Math.floor(hours)} hours`;
        flags.push({
          ruleCode: 'DUPLICATE',
          severity: 'block',
          message: `${entry.display} was already ${actedWord(entry)} ${ago} ago. The minimum interval is ${entry.minIntervalHours} hours.`,
          evidence: { sourceRecordIds: [order.sourceRecordId] },
        });
      }
    }
  }
  if (entry.indications.length > 0 && !self.indicationMatched && !self.labMatched && !self.continuation) {
    flags.push({
      ruleCode: 'NO_INDICATION',
      severity: 'warn',
      message: `No confirmed record of ${indicationLabel(entry)} supports ${entry.display}. Check the indication.`,
      evidence: { sourceRecordIds: [order.sourceRecordId], fitSelf: self.score },
    });
  }

  const better = bestOther(entry, me, self, neighbours, order.rawOrderedName, nameSim);
  if (better) flags.push(better);

  return result(flags, self.score);
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function bestOther(
  entry: KbEntry,
  me: PatientContext,
  self: FitDetail,
  neighbours: PatientContext[],
  rawName: string | null,
  nameSim: (a: string, b: string) => number,
): WatchdogFlag | null {
  const meName = rawName ? nameSim(rawName, me.displayName) : 0;
  type Cand = { p: PatientContext; fit: FitDetail; simToMe: number; rawPref: number };
  const cands: Cand[] = [];
  for (const p of neighbours) {
    if (p.patientId === me.patientId) continue;
    const fit = fitScore(entry, p);
    if (fit.score <= self.score) continue;
    const rawPref = rawName ? nameSim(rawName, p.displayName) - meName : 0;
    const byMargin = fit.score >= self.score + BETTER_FIT_MARGIN;
    const byName = rawName !== null && rawPref >= NAME_PREFERENCE_MARGIN;
    if (!byMargin && !byName) continue;
    cands.push({ p, fit, simToMe: nameSim(p.displayName, me.displayName), rawPref });
  }
  if (cands.length === 0) return null;
  cands.sort(
    (a, b) =>
      b.fit.score - a.fit.score || b.simToMe - a.simToMe || (a.p.patientId < b.p.patientId ? -1 : 1),
  );
  const c = cands[0];
  const otherFacts = c.fit.facts.length > 0 ? `confirmed ${c.fit.facts.join(', ')}` : 'better supported';
  const selfFacts = self.facts.length > 0 ? `confirmed ${self.facts.join(', ')}` : `no ${indicationLabel(entry) || 'supporting'} record`;
  const w = where(c.p);
  return {
    ruleCode: 'BETTER_FIT_OTHER',
    severity: 'block',
    message: `This ${entry.display.toLowerCase()} order fits ${c.p.displayName} (${w ? `${w}, ` : ''}${otherFacts}) better than this patient (${selfFacts}). Possible wrong patient.`,
    evidence: {
      sourceRecordIds: c.fit.sourceRecordIds,
      otherPatientId: c.p.patientId,
      otherDisplayName: c.p.displayName,
      otherBedLabel: c.p.bedLabel,
      otherMrnTail: c.p.mrnTail,
      fitSelf: self.score,
      fitOther: c.fit.score,
      nameSimilarity: round2(c.simToMe),
      matchedFacts: c.fit.facts,
    },
  };
}
