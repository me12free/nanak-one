import {
  AGE_GROUPS,
  AGE_LABEL,
  HANDOFFS,
  HANDOFF_IDS,
  ISSUE_LABEL,
  ISSUE_TYPES,
  METHODS,
  METHOD_LABEL,
  SHIFT_LABEL,
  SOURCES,
  SOURCE_LABEL,
  eatParts,
  shiftOf,
  type AgeGroup,
  type HandoffId,
  type Issue,
  type IssueType,
  type Method,
  type MonitoringFilters,
  type PatientSource,
  type Severity,
  type Shift,
  type Visit,
} from './model';

export interface Metric {
  id: string;
  label: string;
  value: number;
  unit: 'count' | 'per100' | 'pct' | 'minutes' | 'per1000';
}

export interface OutcomeCounts {
  confirmed: number;
  pending: number;
  falsePositive: number;
}

export interface RateRow {
  key: string;
  label: string;
  issues: number;
  visits: number;
  per100: number | null;
}

export interface BoxStats {
  severity: Severity;
  n: number;
  min: number;
  q1: number;
  median: number;
  q3: number;
  max: number;
}

export interface WhereToAct {
  id: string;
  handoff: HandoffId;
  title: string;
  evidence: string;
  improvement: string;
  metricIds: string[];
}

export interface JourneyRow {
  patientId: string;
  mrnTail: string;
  setting: 'outpatient' | 'inpatient';
  cells: Record<HandoffId, 'hold' | 'warn' | 'ok' | 'none'>;
}

export interface Aggregates {
  headline: Metric[];
  byHandoff: (OutcomeCounts & {
    handoff: HandoffId;
    label: string;
    per100: number | null;
    denominator: number;
  })[];
  byDepartment: (OutcomeCounts & { department: string })[];
  handoffIssue: { rows: HandoffId[]; cols: IssueType[]; cells: number[][] };
  dowHour: number[][];
  daily: { date: string; confirmed: number; all: number; visits: number }[];
  bySource: RateRow[];
  byAge: RateRow[];
  bySetting: RateRow[];
  causes: { cause: string; count: number }[];
  duplicatesByField: { field: string; count: number }[];
  detection: (OutcomeCounts & { method: Method; label: string })[];
  resolve: BoxStats[];
  caughtVsFound: {
    handoff: HandoffId;
    beforeHarm: number;
    foundLater: number;
  }[];
  actions: WhereToAct[];
  metrics: Metric[];
  totals: {
    issues: number;
    visits: number;
    outpatientVisits: number;
    admissions: number;
  };
}

const round1 = (n: number) => Math.round(n * 10) / 10;
export const per100 = (n: number, d: number): number | null => (d > 0 ? round1((n / d) * 100) : null);

export function applyFilters<
  T extends {
    at: Date;
    setting: string;
    department: string;
    ageGroup: AgeGroup;
    source: PatientSource;
  },
>(rows: T[], f: MonitoringFilters, range: { start: Date; end: Date }): T[] {
  return rows.filter(
    (r) =>
      r.at >= range.start &&
      r.at < range.end &&
      (!f.setting || r.setting === f.setting) &&
      (!f.dept || r.department === f.dept) &&
      (!f.age || r.ageGroup === f.age) &&
      (!f.source || r.source === f.source),
  );
}

export function filterIssues(issues: Issue[], f: MonitoringFilters, range: { start: Date; end: Date }): Issue[] {
  return applyFilters(issues, f, range).filter((i) => (!f.handoff || i.handoff === f.handoff) && (!f.issue || i.issueType === f.issue));
}

function outcomes(rows: Issue[]): OutcomeCounts {
  let confirmed = 0;
  let pending = 0;
  let falsePositive = 0;
  for (const r of rows) {
    if (r.outcome === 'confirmed') confirmed++;
    else if (r.outcome === 'pending') pending++;
    else falsePositive++;
  }
  return { confirmed, pending, falsePositive };
}

function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return round1(sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo));
}

export function boxStats(values: number[], severity: Severity): BoxStats | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  return {
    severity,
    n: s.length,
    min: s[0],
    q1: quantile(s, 0.25),
    median: quantile(s, 0.5),
    q3: quantile(s, 0.75),
    max: s[s.length - 1],
  };
}

function denominatorFor(h: HandoffId, v: { all: number; out: number; inp: number }): number {
  const s = HANDOFFS[h].setting;
  return s === 'outpatient' ? v.out : s === 'inpatient' ? v.inp : v.all;
}

/** Concrete improvements, keyed by the cause first and the handoff second. Process changes, never people. */
const IMPROVE_BY_CAUSE: Record<string, string> = {
  'Sample about to be labelled for the wrong patient':
    'Print sample labels at the bedside or chair only after the wristband scan or two identifiers, never in batches at the station.',
  'Sample labelled for the wrong patient':
    'Print sample labels at the bedside or chair only after the wristband scan or two identifiers, never in batches at the station.',
  'Result filed to a same-name patient':
    'Release lab results only to the patient confirmed at sample collection; keep misspelt results as suggestions for the records team.',
  'Similar name answered the queue call':
    'Call by ticket number and room, then ask for full name and year of birth at the door before triage starts.',
  'Wrong file retrieved (same-name patient)':
    'Retrieve files by the OPD number on the ticket, not by name, and check two identifiers before handing the file to triage.',
  'Wrong open record (same-name patient)':
    'Check two identifiers at the dispensing window or bedside, and keep the hold on high-severity flags until a pharmacist reviews.',
  'Allergy not checked before dispensing':
    'Make the allergy check part of the dispensing step: the guard runs before the medicine leaves the window.',
  'Medicine does not fit the patient':
    'Confirm the indication with the prescriber when the guard warns; review prescribing templates for same-name patients.',
  'Patient moved bed or ward, identity not re-checked':
    'Re-check identity on arrival in the new bed and read the handover note before the first medicine.',
  'Follow-up registered as a new patient': 'Open booked follow-ups from "Expected today" so the existing file is used.',
  'New file opened at admission':
    'Search by phone and date of birth before opening a file at admission, and use the "may already have a file" prompt.',
  '"Baby of" record not renamed or linked': 'Rename "Baby of" records within 24 hours and link each baby to the mother\'s record.',
  'Guardian ID recorded for a minor': "Record the guardian's ID in the guardian field, never as the child's own ID.",
  'Spelling or name-order variant':
    'Search by phone and date of birth as well as name before creating a file; the search tolerates spelling and order variants.',
  'Registration search not done or missed an exact match': 'Make search before create the only way to open a new file at the front desk.',
  'Date of birth defaulted or estimated':
    'Record the real date of birth from a document when available; mark estimates as estimates instead of 1 January.',
  'Wrong patient at the point of care':
    'Ask the patient to state full name and date of birth before the chart opens; never read the name out for them to agree with.',
  'Face did not match the photo on file':
    'When the face check does not match, compare the photo on file and ask for a second identifier before continuing.',
  'Wrong patient at the bedside': 'When the face check does not match, compare the photo on file and ask for a second identifier before continuing.',
};

const IMPROVE_BY_HANDOFF: Record<HandoffId, string> = {
  H1: 'Make search before create the only way to open a new file, with phone and date of birth in the search.',
  H2: 'Retrieve files by OPD number and confirm two identifiers before the file leaves records.',
  H3: 'Call by ticket and room, and confirm full name and year of birth at the door.',
  H4: 'Confirm two identifiers before the consultation chart opens.',
  H5: 'Label samples at the bedside after the wristband scan or two identifiers.',
  H6: 'Release results only to the patient confirmed at collection; keep mismatches as suggestions.',
  H7: 'Check two identifiers at the dispensing window and keep holds until a pharmacist reviews.',
  H8: 'Search before opening a file at admission and carry the OPD file across.',
  H9: 'Check the wristband against the bed board on arrival; separate same-name patients by bay.',
  H10: 'Scan the wristband or check two identifiers before every medicine.',
  H11: 'Re-check identity on arrival in the new bed and read the handover note first.',
  H12: 'Rename and link "Baby of" records within 24 hours.',
  H13: 'Use "Expected today" so follow-ups reopen the existing file.',
};

export function improvementFor(handoff: HandoffId, cause: string): string {
  return IMPROVE_BY_CAUSE[cause] ?? IMPROVE_BY_HANDOFF[handoff];
}

const pctText = (n: number) => `${Math.round(n * 100)}%`;

export function aggregate(issues: Issue[], visits: Visit[]): Aggregates {
  const metrics: Metric[] = [];
  const m = (id: string, label: string, value: number, unit: Metric['unit'] = 'count'): Metric => {
    const x = { id, label, value, unit };
    metrics.push(x);
    return x;
  };
  const outVisits = visits.filter((v) => v.setting === 'outpatient').length;
  const admissions = visits.length - outVisits;
  const den = { all: visits.length, out: outVisits, inp: admissions };
  const o = outcomes(issues);
  const before = issues.filter((i) => i.outcome === 'confirmed' && i.beforeHarm).length;
  const reviewed = o.confirmed + o.falsePositive;

  const headline = [
    m('A.visits', 'Outpatient visits', outVisits),
    m('A.admissions', 'Admissions', admissions),
    m('A.confirmed', 'Confirmed errors', o.confirmed),
    m('A.rate', 'Confirmed errors per 100 visits', per100(o.confirmed, visits.length) ?? 0, 'per100'),
    m('A.before_harm', 'Caught before harm (share of confirmed)', o.confirmed ? round1((before / o.confirmed) * 100) : 0, 'pct'),
    m('A.pending', 'Waiting for review', o.pending),
    m('A.false_positive', 'False alarms (share of reviewed)', reviewed ? round1((o.falsePositive / reviewed) * 100) : 0, 'pct'),
  ];

  const byHandoff = HANDOFF_IDS.map((h) => {
    const rows = issues.filter((i) => i.handoff === h);
    const oc = outcomes(rows);
    const d = denominatorFor(h, den);
    const r = per100(oc.confirmed, d);
    m(`B.handoff.${h}`, `${h} ${HANDOFFS[h].short}: confirmed errors`, oc.confirmed);
    if (r !== null) m(`B.handoff.${h}.per100`, `${h} ${HANDOFFS[h].short}: confirmed per 100 visits`, r, 'per100');
    return {
      handoff: h,
      label: HANDOFFS[h].label,
      ...oc,
      per100: r,
      denominator: d,
    };
  });

  const deptMap = new Map<string, Issue[]>();
  for (const i of issues) deptMap.set(i.department, [...(deptMap.get(i.department) ?? []), i]);
  const byDepartment = [...deptMap.entries()]
    .map(([department, rows]) => ({ department, ...outcomes(rows) }))
    .sort((a, b) => b.confirmed - a.confirmed || b.pending - a.pending);
  byDepartment.forEach((d, i) => m(`B.dept.${i}`, `${d.department}: confirmed errors`, d.confirmed));

  const confirmed = issues.filter((i) => i.outcome === 'confirmed');
  const cells = HANDOFF_IDS.map((h) => ISSUE_TYPES.map((t) => confirmed.filter((i) => i.handoff === h && i.issueType === t).length));
  const dowHour = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => 0));
  for (const i of confirmed) {
    const p = eatParts(i.at);
    dowHour[p.dow][p.hour]++;
  }

  const dayMap = new Map<string, { confirmed: number; all: number; visits: number }>();
  const day = (k: string) => dayMap.get(k) ?? dayMap.set(k, { confirmed: 0, all: 0, visits: 0 }).get(k)!;
  for (const v of visits) day(eatParts(v.at).ymd).visits++;
  for (const i of issues) {
    const d = day(eatParts(i.at).ymd);
    d.all++;
    if (i.outcome === 'confirmed') d.confirmed++;
  }
  const daily = [...dayMap.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([date, v]) => ({ date, ...v }));

  const rate = <K extends string>(
    prefix: string,
    keys: readonly K[],
    label: (k: K) => string,
    ofIssue: (i: Issue) => string,
    ofVisit: (v: Visit) => string,
  ): RateRow[] =>
    keys
      .map((k) => {
        const n = confirmed.filter((i) => ofIssue(i) === k).length;
        const d = visits.filter((v) => ofVisit(v) === k).length;
        const r = per100(n, d);
        if (d > 0 && r !== null) m(`C.${prefix}.${k}`, `${label(k)}: confirmed per 100 visits`, r, 'per100');
        return { key: k, label: label(k), issues: n, visits: d, per100: r };
      })
      .filter((r) => r.visits > 0 || r.issues > 0);
  const bySource = rate(
    'source',
    SOURCES,
    (k) => SOURCE_LABEL[k],
    (i) => i.source,
    (v) => v.source,
  );
  const byAge = rate(
    'age',
    AGE_GROUPS,
    (k) => AGE_LABEL[k],
    (i) => i.ageGroup,
    (v) => v.ageGroup,
  );
  const bySetting = rate(
    'setting',
    ['outpatient', 'inpatient'] as const,
    (k) => (k === 'outpatient' ? 'Per 100 outpatient visits' : 'Per 100 admissions'),
    (i) => i.setting,
    (v) => v.setting,
  );

  const causeMap = new Map<string, number>();
  for (const i of confirmed) causeMap.set(i.cause, (causeMap.get(i.cause) ?? 0) + 1);
  const causes = [...causeMap.entries()].map(([cause, count]) => ({ cause, count })).sort((a, b) => b.count - a.count);
  causes.forEach((c, i) => m(`D.cause.${i}`, `Cause: ${c.cause}`, c.count));

  const fieldMap = new Map<string, number>();
  for (const i of issues) if (i.differing && i.outcome !== 'false_positive') fieldMap.set(i.differing, (fieldMap.get(i.differing) ?? 0) + 1);
  const duplicatesByField = [...fieldMap.entries()].map(([field, count]) => ({ field, count })).sort((a, b) => b.count - a.count);
  duplicatesByField.forEach((c, i) => m(`D.dupfield.${i}`, `Duplicates where the ${c.field} differed`, c.count));

  const detection = METHODS.map((method) => ({
    method,
    label: METHOD_LABEL[method],
    ...outcomes(issues.filter((i) => i.method === method)),
  })).filter((d) => d.confirmed + d.pending + d.falsePositive > 0);
  detection.forEach((d) => m(`E.method.${d.method}`, `${d.label}: confirmed`, d.confirmed));

  const resolve = (['high', 'medium', 'low'] as const)
    .map((sev) =>
      boxStats(
        issues.filter((i) => i.severity === sev && i.outcome !== 'pending' && i.minutesToResolve !== null).map((i) => i.minutesToResolve!),
        sev,
      ),
    )
    .filter((b): b is BoxStats => b !== null);
  resolve.forEach((b) => m(`E.resolve.${b.severity}`, `Median minutes to resolve, ${b.severity} severity`, b.median, 'minutes'));

  const caughtVsFound = HANDOFF_IDS.map((h) => {
    const rows = confirmed.filter((i) => i.handoff === h);
    return {
      handoff: h,
      beforeHarm: rows.filter((i) => i.beforeHarm).length,
      foundLater: rows.filter((i) => !i.beforeHarm).length,
    };
  }).filter((r) => r.beforeHarm + r.foundLater > 0);
  caughtVsFound.forEach((r) => m(`E.found_later.${r.handoff}`, `${r.handoff}: confirmed errors found only after the fact`, r.foundLater));

  const actions = whereToAct(byHandoff, confirmed);

  return {
    headline,
    byHandoff,
    byDepartment,
    handoffIssue: { rows: [...HANDOFF_IDS], cols: [...ISSUE_TYPES], cells },
    dowHour,
    daily,
    bySource,
    byAge,
    bySetting,
    causes,
    duplicatesByField,
    detection,
    resolve,
    caughtVsFound,
    actions,
    metrics,
    totals: {
      issues: issues.length,
      visits: visits.length,
      outpatientVisits: outVisits,
      admissions,
    },
  };
}

function topOf<T>(rows: T[], key: (r: T) => string): { key: string; n: number } | null {
  const c = new Map<string, number>();
  for (const r of rows) c.set(key(r), (c.get(key(r)) ?? 0) + 1);
  let best: { key: string; n: number } | null = null;
  for (const [k, n] of c) if (!best || n > best.n) best = { key: k, n };
  return best;
}

const SEVERITY_WEIGHT: Record<Severity, number> = {
  high: 3,
  medium: 2,
  low: 1,
};

/**
 * Ranks handoffs by confirmed errors weighted by severity (high 3, medium 2, low 1), so a small ward with a few errors
 * does not outrank a busy handoff with many high-risk ones, then turns the top 3 into a concrete next step.
 */
export function whereToAct(byHandoff: Aggregates['byHandoff'], confirmed: Issue[]): WhereToAct[] {
  const weight = (h: HandoffId) => confirmed.filter((i) => i.handoff === h).reduce((s, i) => s + SEVERITY_WEIGHT[i.severity], 0);
  return byHandoff
    .filter((h) => h.confirmed > 0)
    .map((h) => ({ ...h, w: weight(h.handoff) }))
    .sort((a, b) => b.w - a.w || (b.per100 ?? 0) - (a.per100 ?? 0))
    .slice(0, 3)
    .map((h, idx) => {
      const rows = confirmed.filter((i) => i.handoff === h.handoff);
      const shift = topOf(rows, (i) => shiftOf(eatParts(i.at).hour));
      const cause = topOf(rows, (i) => i.cause)!;
      const dept = topOf(rows, (i) => i.department);
      const reached = rows.filter((i) => !i.beforeHarm).length;
      const parts = [
        `${h.confirmed} confirmed (${h.per100 ?? 0} per 100 ${HANDOFFS[h.handoff].setting === 'inpatient' ? 'admissions' : 'visits'})`,
        `main cause (${pctText(cause.n / rows.length)}): ${cause.key.startsWith('"') ? cause.key : cause.key.charAt(0).toLowerCase() + cause.key.slice(1)}`,
      ];
      if (shift && rows.length >= 3) parts.push(`${pctText(shift.n / rows.length)} on the ${SHIFT_LABEL[shift.key as Shift]}`);
      if (dept && rows.length >= 3) parts.push(`most in ${dept.key}`);
      if (reached > 0) parts.push(`${reached} found only after the fact`);
      const rank = ['First', 'Second', 'Third'][idx];
      return {
        id: `ACT.${idx + 1}`,
        handoff: h.handoff,
        title: `${rank}: ${h.handoff} ${HANDOFFS[h.handoff].label.toLowerCase()}`,
        evidence: parts.join('; ') + '.',
        improvement: improvementFor(h.handoff, cause.key),
        metricIds: [`B.handoff.${h.handoff}`, `B.handoff.${h.handoff}.per100`],
      };
    });
}

export const ISSUE_TYPE_LABEL = ISSUE_LABEL;
