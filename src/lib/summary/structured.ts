import { labDisplay, UNMAPPED } from '../terminology/labs';
import { kbEntry } from '../watchdog/kb';
import type {
  ConfirmedRecord,
  StructuredSummary,
  SummaryItem,
  SummaryOrderInput,
  SummaryOrderItem,
  SummaryPatientInput,
  SummaryResultItem,
} from './types';

const MAX_RESULTS = 20;
const MAX_EVENTS = 15;
const ACTIVE = new Set(['active', 'recurrence', 'relapse']);

const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const byDateDesc = (a: string | null, b: string | null) => (b ?? '').localeCompare(a ?? '');

class Merger {
  private items = new Map<string, SummaryItem>();
  add(k: string, text: string, sourceId: string, at: string | null): void {
    const cur = this.items.get(k);
    if (!cur) {
      this.items.set(k, { text, sourceRecordIds: [sourceId], at });
      return;
    }
    if (!cur.sourceRecordIds.includes(sourceId)) cur.sourceRecordIds.push(sourceId);
    if (at && (!cur.at || at > cur.at)) cur.at = at;
  }
  list(): SummaryItem[] {
    return [...this.items.values()]
      .map((i) => ({ ...i, sourceRecordIds: [...i.sourceRecordIds].sort() }))
      .sort((a, b) => byDateDesc(a.at, b.at) || a.text.localeCompare(b.text));
  }
}

function formatValue(o: ConfirmedRecord['observations'][number]): string {
  if (o.valueNum !== null) return String(o.valueNum);
  return o.valueText ?? '';
}

function flagWord(flag: string | null): string {
  switch (flag) {
    case 'H': return 'high';
    case 'L': return 'low';
    case 'A': return 'abnormal';
    case 'POS': return 'positive';
    case 'NEG': return 'negative';
    case 'N': return 'normal';
    default: return '';
  }
}

/**
 * Deterministic patient summary from confirmed records only. Every item carries the
 * source record ids it came from, so each line can be opened and checked.
 */
export function buildStructuredSummary(
  patient: SummaryPatientInput,
  records: ConfirmedRecord[],
  orders: SummaryOrderInput[],
  now: Date,
): StructuredSummary {
  const allergies = new Merger();
  const problems = new Merger();
  const meds = new Merger();
  const events = new Merger();
  const allergyClasses: { cls: string; text: string; sourceId: string }[] = [];
  const activeMeds: { drug: string; code: string | null; sourceId: string }[] = [];

  for (const r of records) {
    for (const c of r.conditions) {
      if (!ACTIVE.has(c.clinicalStatus.toLowerCase())) continue;
      const at = c.onset ?? r.recordedAt;
      if (c.category === 'allergy') {
        allergies.add(key(c.code ?? c.text), c.text, r.id, at);
        if (c.code) allergyClasses.push({ cls: c.code.toUpperCase(), text: c.text, sourceId: r.id });
      } else {
        problems.add(c.code ? c.code.toUpperCase().replace(/\s/g, '') : key(c.text), c.text, r.id, at);
      }
    }
    for (const m of r.medications) {
      if (m.status.toLowerCase() !== 'active') continue;
      const text = [m.drug, m.dose, m.route, m.frequency].filter(Boolean).join(' ');
      meds.add(m.drugCode ?? key(m.drug), text, r.id, m.startDate ?? r.recordedAt);
      activeMeds.push({ drug: m.drug, code: m.drugCode, sourceId: r.id });
    }
    if (r.admission) {
      events.add(
        `adm-${r.id}`,
        `Admitted to ${r.admission.wardName}, bed ${r.admission.bedLabel}${r.admission.primaryDiagnosis ? `: ${r.admission.primaryDiagnosis}` : ''}`,
        r.id,
        r.admission.admittedAt,
      );
    } else if (r.origin === 'radiology' || r.origin === 'outpatient' || r.notes.some((n) => n.kind === 'clinical_note')) {
      events.add(`ev-${r.id}`, r.title, r.id, r.recordedAt);
    }
  }

  const obsByTest = new Map<string, { o: ConfirmedRecord['observations'][number]; sourceId: string }[]>();
  for (const r of records) {
    for (const o of r.observations) {
      const k = o.code && o.code !== UNMAPPED ? o.code : `raw:${key(o.rawName)}`;
      if (!obsByTest.has(k)) obsByTest.set(k, []);
      obsByTest.get(k)!.push({ o, sourceId: r.id });
    }
  }
  const results: SummaryResultItem[] = [];
  for (const [, list] of obsByTest) {
    list.sort((a, b) => b.o.effectiveAt.localeCompare(a.o.effectiveAt) || a.sourceId.localeCompare(b.sourceId));
    const { o, sourceId } = list[0];
    const testName = (o.code !== UNMAPPED && labDisplay(o.code)) || o.rawName;
    const value = formatValue(o);
    const fw = flagWord(o.flag);
    results.push({
      code: o.code,
      testName,
      value,
      unit: o.unit,
      flag: o.flag,
      text: `${testName}: ${value}${o.unit ? ` ${o.unit}` : ''}${fw && fw !== 'normal' ? ` (${fw})` : ''}`,
      sourceRecordIds: [sourceId],
      at: o.effectiveAt,
      previous: list.slice(1, 4).map((p) => ({ value: formatValue(p.o), at: p.o.effectiveAt, sourceRecordId: p.sourceId })),
    });
  }
  const abnormal = (f: string | null) => (f && f !== 'N' && f !== 'NEG' ? 1 : 0);
  results.sort((a, b) => abnormal(b.flag) - abnormal(a.flag) || byDateDesc(a.at, b.at) || a.testName.localeCompare(b.testName));

  const contradictions: SummaryItem[] = [];
  for (const m of activeMeds) {
    const classes = m.code ? (kbEntry(m.code)?.drugClasses ?? []) : [];
    for (const a of allergyClasses) {
      if (!classes.includes(a.cls)) continue;
      contradictions.push({
        text: `Allergy recorded (${a.text}) but ${m.drug} is listed as active.`,
        sourceRecordIds: [...new Set([a.sourceId, m.sourceId])].sort(),
        at: null,
      });
    }
  }

  const orderItems: SummaryOrderItem[] = orders
    .map((o) => ({
      id: o.id,
      kind: o.kind,
      display: o.display,
      status: o.status,
      dueAt: o.dueAt,
      text: o.display,
      sourceRecordIds: [o.sourceRecordId],
      at: o.dueAt,
    }))
    .sort((a, b) => (a.status === 'active' ? 0 : 1) - (b.status === 'active' ? 0 : 1) || (a.dueAt ?? '').localeCompare(b.dueAt ?? ''));

  return {
    patientId: patient.id,
    generatedAt: now.toISOString(),
    photo: patient.hasPhoto,
    allergies: allergies.list(),
    problems: problems.list(),
    medications: meds.list(),
    results: results.slice(0, MAX_RESULTS),
    events: events.list().slice(0, MAX_EVENTS),
    orders: orderItems,
    contradictions,
    recordCount: records.length,
    sourceRecordIds: records.map((r) => r.id).sort(),
  };
}
