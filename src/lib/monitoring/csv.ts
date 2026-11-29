import { AGE_LABEL, HANDOFFS, ISSUE_LABEL, SOURCE_LABEL } from './model';
import { DEFINITIONS } from './definitions';
import type { Aggregates } from './aggregate';

export interface CsvInput extends Aggregates {
  range: { from: string; to: string };
  filtersText: string;
  generatedAt: string;
  syntheticHistory: boolean;
  namePairs: { kind: string; count: number }[];
  beforeAfter: {
    method: string;
    baseline: Record<string, number | string | boolean>;
    current: Record<string, number | string | boolean>;
  } | null;
  benchmarks: {
    record: {
      dataset: string;
      variant: string;
      band: string;
      precision: number | null;
      recall: number | null;
      f1: number | null;
    }[];
    face: { name: string; value: string }[];
    plantedByHandoff: {
      label: string;
      handoff: string;
      planted: number;
      caught: number;
    }[];
  };
}

/** Quotes every cell and neutralises spreadsheet formulas, so a label can never run as a formula. */
export function csvCell(v: string | number | null | undefined): string {
  let s = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

export function toCsv(d: CsvInput): string {
  const out: string[] = [];
  const row = (...cells: (string | number | null | undefined)[]) => out.push(cells.map(csvCell).join(','));
  const blank = () => out.push('');
  row('Monitoring and insights', 'Aggregated numbers only, no patient-level data');
  row('Period', `${d.range.from} to ${d.range.to}`);
  row('Filters', d.filtersText);
  row('Generated', d.generatedAt);
  row('Data', d.syntheticHistory ? 'Synthetic demo data with synthetic history; the before and after baseline is SIMULATED' : 'Synthetic demo data');
  blank();
  row('Section', 'Metric id', 'Metric', 'Value', 'Unit');
  for (const m of d.metrics) row(m.id.split('.')[0], m.id, m.label, m.value, m.unit);
  blank();
  row('B. By handoff', 'Handoff', 'Confirmed', 'Pending', 'False alarm', 'Confirmed per 100', 'Denominator');
  for (const h of d.byHandoff) row('', `${h.handoff} ${HANDOFFS[h.handoff].label}`, h.confirmed, h.pending, h.falsePositive, h.per100, h.denominator);
  blank();
  row('B. By department', 'Department', 'Confirmed', 'Pending', 'False alarm');
  for (const r of d.byDepartment) row('', r.department, r.confirmed, r.pending, r.falsePositive);
  blank();
  row('B. Handoff by issue type (confirmed)', 'Handoff', ...d.handoffIssue.cols.map((c) => ISSUE_LABEL[c]));
  d.handoffIssue.rows.forEach((h, i) => row('', h, ...d.handoffIssue.cells[i]));
  blank();
  row('B. Day of week by hour (confirmed, EAT)', 'Day', ...Array.from({ length: 24 }, (_, h) => `${String(h).padStart(2, '0')}:00`));
  ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'].forEach((day, i) => row('', day, ...d.dowHour[i]));
  blank();
  row('B. Daily', 'Date', 'Confirmed', 'All issues', 'Visits');
  for (const r of d.daily) row('', r.date, r.confirmed, r.all, r.visits);
  blank();
  for (const [title, rows] of [
    ['C. By patient source', d.bySource],
    ['C. By age group', d.byAge],
    ['C. By care setting', d.bySetting],
  ] as const) {
    row(title, 'Group', 'Confirmed', 'Visits', 'Per 100 visits');
    for (const r of rows) row('', r.label, r.issues, r.visits, r.per100);
    blank();
  }
  row('C. Name risk by kind', 'Kind of similarity', 'Patient pairs');
  for (const r of d.namePairs) row('', r.kind, r.count);
  blank();
  row('D. Causes (confirmed)', 'Cause', 'Count');
  for (const r of d.causes) row('', r.cause, r.count);
  blank();
  row('D. Duplicates by field that differed', 'Field', 'Count');
  for (const r of d.duplicatesByField) row('', r.field, r.count);
  blank();
  row('E. Detection by method', 'Method', 'Confirmed', 'Pending', 'False alarm');
  for (const r of d.detection) row('', r.label, r.confirmed, r.pending, r.falsePositive);
  blank();
  row('E. Minutes to resolve', 'Severity', 'Reviewed', 'Min', 'Lower quartile', 'Median', 'Upper quartile', 'Max');
  for (const r of d.resolve) row('', r.severity, r.n, r.min, r.q1, r.median, r.q3, r.max);
  blank();
  row('E. Caught before harm or found later', 'Handoff', 'Caught before harm', 'Found after the fact');
  for (const r of d.caughtVsFound) row('', r.handoff, r.beforeHarm, r.foundLater);
  blank();
  row('E. Planted errors caught (synthetic evaluation)', 'Test', 'Handoff', 'Planted', 'Caught');
  for (const r of d.benchmarks.plantedByHandoff) row('', r.label, r.handoff, r.planted, r.caught);
  blank();
  row('E. Public record-linkage benchmarks', 'Dataset', 'Fields', 'Band', 'Precision', 'Recall', 'F1');
  for (const r of d.benchmarks.record) row('', r.dataset, r.variant, r.band, r.precision, r.recall, r.f1);
  blank();
  row('E. Public face benchmarks', 'Measure', 'Value');
  for (const r of d.benchmarks.face) row('', r.name, r.value);
  blank();
  if (d.beforeAfter) {
    row(
      'E. Before and after (baseline SIMULATED)',
      'Period',
      'Visits',
      'Errors at lab, pharmacy or medication',
      'Reached the patient',
      'Reached per 1000 visits',
    );
    for (const p of [d.beforeAfter.baseline, d.beforeAfter.current])
      row('', String(p.label), Number(p.visits), Number(p.errorsAtLabOrPharmacy), Number(p.reachedPatient), Number(p.per1000));
    row('', d.beforeAfter.method);
    blank();
  }
  row('Where to act', 'Rank', 'Handoff', 'Evidence', 'Improvement');
  d.actions.forEach((a, i) => row('', i + 1, a.title, a.evidence, a.improvement));
  blank();
  row('Definitions', 'Term', 'Definition');
  for (const def of DEFINITIONS) row('', def.term, def.text);
  row('Labels', 'Age groups', Object.values(AGE_LABEL).join('; '));
  row('Labels', 'Patient sources', Object.values(SOURCE_LABEL).join('; '));
  return '﻿' + out.join('\r\n') + '\r\n';
}
