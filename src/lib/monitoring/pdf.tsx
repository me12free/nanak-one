import React from 'react';
import type { FlowStats } from '@/lib/contracts';
import { Document, Font, G, Page, Rect, StyleSheet, Svg, Text, View, renderToBuffer } from '@react-pdf/renderer';
import { AGE_LABEL, HANDOFFS, HANDOFF_IDS, ISSUE_LABEL, SHIFT_LABEL, shiftOf, type HandoffId } from './model';
import { DEFINITIONS } from './definitions';
import type { CsvInput } from './csv';
import type { JourneyRow } from './aggregate';

Font.registerHyphenationCallback((word) => [word]);

export interface ReportInput extends CsvInput {
  hospital: string;
  product: string;
  generatedByRole: string;
  demoMode: boolean;
  journey: {
    windowFrom: string;
    windowTo: string;
    rows: JourneyRow[];
    total: number;
  };
  /** Outpatient flow and waiting times from the stage queues, when available. */
  flow?: FlowStats | null;
  insights: {
    headline: string;
    findings: { text: string; citations: string[] }[];
    actions: { text: string; citations: string[] }[];
    generatedAt: string;
  } | null;
}

const mins = (n: number | null): string => (n === null ? '-' : `${Math.round(n * 10) / 10} min`);

const NAVY = '#012758';
const BLUE = '#0528E4';
const MUTED = '#4A5568';
const LINE = '#C9D1DD';
const DANGER = '#B91C1C';
const WARN = '#D97706';
const GREY = '#8C98AE';
const W = 483;

/** No em dashes in any shareable document. */
const t = (s: string | number | null | undefined) => (s === null || s === undefined ? '' : String(s).replace(/\u2014/g, ', ').replace(/\u2013/g, '-'));
const nf = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 1 });
const n = (v: number | null | undefined) => (v === null || v === undefined ? 'Not measured' : nf.format(v));
const pct = (v: number | null) => (v === null ? 'Not measured' : `${(v * 100).toFixed(1)}%`);

const s = StyleSheet.create({
  page: {
    fontFamily: 'Times-Roman',
    fontSize: 12,
    paddingTop: 72,
    paddingBottom: 78,
    paddingHorizontal: 56,
    color: '#1A2433',
  },
  header: {
    position: 'absolute',
    top: 28,
    left: 56,
    right: 56,
    borderBottomWidth: 0.75,
    borderBottomColor: LINE,
    paddingBottom: 6,
    flexDirection: 'row',
    justifyContent: 'space-between',
    fontSize: 9,
    color: MUTED,
  },
  footer: {
    position: 'absolute',
    bottom: 24,
    left: 56,
    right: 56,
    borderTopWidth: 0.75,
    borderTopColor: LINE,
    paddingTop: 5,
    fontSize: 8.5,
    color: MUTED,
  },
  fixedText: {},
  body: { lineHeight: 1.5 },
  h1: {
    fontFamily: 'Times-Bold',
    fontSize: 22,
    lineHeight: 1.2,
    color: NAVY,
    marginBottom: 6,
  },
  h2: {
    fontFamily: 'Times-Bold',
    fontSize: 15,
    lineHeight: 1.3,
    color: NAVY,
    marginTop: 14,
    marginBottom: 6,
  },
  h3: {
    fontFamily: 'Times-Bold',
    fontSize: 12.5,
    lineHeight: 1.3,
    marginTop: 8,
    marginBottom: 4,
  },
  p: { textAlign: 'justify', marginBottom: 6 },
  small: { fontSize: 10, lineHeight: 1.4, color: MUTED, textAlign: 'justify' },
  banner: {
    borderWidth: 1,
    borderColor: WARN,
    backgroundColor: '#FFF7E6',
    padding: 6,
    fontSize: 10.5,
    lineHeight: 1.4,
    marginVertical: 8,
  },
  table: { marginBottom: 8 },
  tr: { flexDirection: 'row', borderBottomWidth: 0.5, borderBottomColor: LINE },
  thRow: {
    flexDirection: 'row',
    borderTopWidth: 0.75,
    borderTopColor: LINE,
    borderBottomWidth: 0.75,
    borderBottomColor: LINE,
  },
  th: {
    fontFamily: 'Times-Bold',
    fontSize: 10,
    lineHeight: 1.3,
    paddingVertical: 3,
    paddingHorizontal: 3,
    backgroundColor: '#EEF2F8',
  },
  td: {
    fontSize: 10,
    lineHeight: 1.3,
    paddingVertical: 3,
    paddingHorizontal: 3,
  },
  act: {
    borderLeftWidth: 3,
    borderLeftColor: BLUE,
    paddingLeft: 8,
    marginBottom: 8,
  },
  bold: { fontFamily: 'Times-Bold' },
});

function Heading({ children, level = 2 }: { children: string; level?: 2 | 3 }) {
  return (
    <Text style={level === 2 ? s.h2 : s.h3} minPresenceAhead={130}>
      {t(children)}
    </Text>
  );
}

function P({ children, small }: { children: string; small?: boolean }) {
  return <Text style={small ? s.small : s.p}>{t(children)}</Text>;
}

function Table({ head, rows, widths }: { head: string[]; rows: (string | number | null)[][]; widths: number[] }) {
  const total = widths.reduce((a, b) => a + b, 0);
  const cell = (i: number) => ({
    width: `${(widths[i] / total) * 100}%`,
    textAlign: (i === 0 ? 'left' : 'right') as 'left' | 'right',
  });
  return (
    <View style={s.table}>
      <View style={s.thRow} wrap={false} minPresenceAhead={40}>
        {head.map((h, i) => (
          <Text key={h + i} style={[s.th, cell(i)]}>
            {t(h)}
          </Text>
        ))}
      </View>
      {rows.map((r, ri) => (
        <View key={ri} style={s.tr} wrap={false}>
          {r.map((c, ci) => (
            <Text key={ci} style={[s.td, cell(ci)]}>
              {typeof c === 'number' ? nf.format(c) : t(c)}
            </Text>
          ))}
        </View>
      ))}
    </View>
  );
}

export function StackedBars({ rows }: { rows: { label: string; values: [number, number, number] }[] }) {
  const labelW = 150;
  const rowH = 15;
  const max = Math.max(1, ...rows.map((r) => r.values[0] + r.values[1] + r.values[2]));
  const scale = (W - labelW - 40) / max;
  const colors = [DANGER, WARN, GREY];
  const h = rows.length * rowH + 24;
  return (
    <View>
      <Svg width={W} height={h}>
        {rows.map((r, i) => {
          let x = labelW;
          const y = i * rowH;
          const total = r.values[0] + r.values[1] + r.values[2];
          return (
            <G key={r.label}>
              <Text x={0} y={y + 10} style={{ fontSize: 8.5, fontFamily: 'Times-Roman' }} fill="#1A2433">
                {t(r.label)}
              </Text>
              {r.values.map((v, k) => {
                if (v <= 0) return null;
                const w = v * scale;
                const el = <Rect key={k} x={x} y={y + 2} width={Math.max(0.8, w - 1)} height={10} fill={colors[k]} />;
                x += w;
                return el;
              })}
              <Text x={x + 4} y={y + 10} style={{ fontSize: 8.5, fontFamily: 'Times-Roman' }} fill="#1A2433">
                {String(total)}
              </Text>
            </G>
          );
        })}
        {['Confirmed', 'Waiting for review', 'False alarm'].map((l, k) => (
          <G key={l}>
            <Rect x={labelW + k * 110} y={rows.length * rowH + 8} width={9} height={9} fill={colors[k]} />
            <Text x={labelW + k * 110 + 13} y={rows.length * rowH + 16} style={{ fontSize: 8.5, fontFamily: 'Times-Roman' }} fill={MUTED}>
              {l}
            </Text>
          </G>
        ))}
      </Svg>
    </View>
  );
}

export function Bars({ rows, unit }: { rows: { label: string; value: number }[]; unit: string }) {
  const labelW = 190;
  const rowH = 15;
  const max = Math.max(1, ...rows.map((r) => r.value));
  const scale = (W - labelW - 50) / max;
  return (
    <View>
      <Svg width={W} height={rows.length * rowH + 4}>
        {rows.map((r, i) => (
          <G key={r.label}>
            <Text x={0} y={i * rowH + 10} style={{ fontSize: 8.5, fontFamily: 'Times-Roman' }} fill="#1A2433">
              {t(r.label.length > 44 ? `${r.label.slice(0, 43)}...` : r.label)}
            </Text>
            <Rect x={labelW} y={i * rowH + 2} width={Math.max(0.8, r.value * scale)} height={10} fill={BLUE} />
            <Text x={labelW + r.value * scale + 4} y={i * rowH + 10} style={{ fontSize: 8.5, fontFamily: 'Times-Roman' }} fill="#1A2433">
              {`${nf.format(r.value)}${unit}`}
            </Text>
          </G>
        ))}
      </Svg>
    </View>
  );
}

function HeatmapPdf({
  rows,
  cols,
  cells,
  rowLabelW = 40,
  colLabelH = 60,
  caption,
}: {
  rows: string[];
  cols: string[];
  cells: number[][];
  rowLabelW?: number;
  colLabelH?: number;
  caption: string;
}) {
  const cw = (W - rowLabelW) / cols.length;
  const ch = 14;
  const max = Math.max(1, ...cells.flat());
  const op = (v: number) => (v <= 0 ? 0 : 0.14 + 0.86 * (v / max));
  return (
    <View>
      <Svg width={W} height={colLabelH + rows.length * ch + 26}>
        {cols.map((c, ci) => (
          <Text key={c} x={rowLabelW + ci * cw + 1} y={colLabelH - 4} style={{ fontSize: 7, fontFamily: 'Times-Roman' }} fill={MUTED}>
            {t(c)}
          </Text>
        ))}
        {rows.map((r, ri) => (
          <G key={r}>
            <Text x={0} y={colLabelH + ri * ch + 10} style={{ fontSize: 8, fontFamily: 'Times-Roman' }} fill="#1A2433">
              {t(r)}
            </Text>
            {cols.map((c, ci) => {
              const v = cells[ri]?.[ci] ?? 0;
              return (
                <G key={c}>
                  <Rect
                    x={rowLabelW + ci * cw + 0.5}
                    y={colLabelH + ri * ch + 0.5}
                    width={cw - 1}
                    height={ch - 1}
                    fill={v > 0 ? BLUE : '#F1F3F6'}
                    fillOpacity={v > 0 ? op(v) : 1}
                  />
                  {v > 0 && cw > 14 && (
                    <Text
                      x={rowLabelW + ci * cw + cw / 2 - (v > 9 ? 4 : 2)}
                      y={colLabelH + ri * ch + 10}
                      style={{ fontSize: 7, fontFamily: 'Times-Roman' }}
                      fill={op(v) > 0.55 ? '#FFFFFF' : '#1A2433'}
                    >
                      {String(v)}
                    </Text>
                  )}
                </G>
              );
            })}
          </G>
        ))}
        <Text x={rowLabelW} y={colLabelH + rows.length * ch + 17} style={{ fontSize: 8, fontFamily: 'Times-Roman' }} fill={MUTED}>
          0
        </Text>
        {[0.14, 0.35, 0.57, 0.78, 1].map((o, i) => (
          <Rect key={o} x={rowLabelW + 10 + i * 18} y={colLabelH + rows.length * ch + 10} width={16} height={9} fill={BLUE} fillOpacity={o} />
        ))}
        <Text x={rowLabelW + 104} y={colLabelH + rows.length * ch + 17} style={{ fontSize: 8, fontFamily: 'Times-Roman' }} fill={MUTED}>
          {`${max}  ${caption}`}
        </Text>
      </Svg>
    </View>
  );
}

function Report({ d }: { d: ReportInput }) {
  const headline = d.metrics.filter((m) => m.id.startsWith('A.'));
  const fmt = (m: { value: number; unit: string }) => (m.unit === 'pct' ? `${nf.format(m.value)}%` : nf.format(m.value));
  const generated = new Date(d.generatedAt);
  const stamp = `${generated.toLocaleDateString('en-GB', { timeZone: 'Africa/Nairobi', day: 'numeric', month: 'long', year: 'numeric' })}, ${generated.toLocaleTimeString('en-GB', { timeZone: 'Africa/Nairobi', hour: '2-digit', minute: '2-digit' })} EAT`;
  const shiftRows = (['day', 'evening', 'night'] as const).map((sh) => {
    let total = 0;
    d.dowHour.forEach((row) => row.forEach((v, h) => (total += shiftOf(h) === sh ? v : 0)));
    return [SHIFT_LABEL[sh].charAt(0).toUpperCase() + SHIFT_LABEL[sh].slice(1), total] as (string | number)[];
  });
  const journeyAgg = HANDOFF_IDS.map((h: HandoffId) => {
    const c = { ok: 0, warn: 0, hold: 0 };
    for (const r of d.journey.rows) if (r.cells[h] !== 'none') c[r.cells[h] as 'ok' | 'warn' | 'hold']++;
    return [`${h} ${HANDOFFS[h].short}`, c.ok + c.warn + c.hold, c.ok, c.warn, c.hold] as (string | number)[];
  }).filter((r) => (r[1] as number) > 0);
  return (
    <Document
      title="Monitoring and insights report"
      author={d.product}
      subject={`Monitoring and insights, ${d.range.from} to ${d.range.to}`}
      creator={d.product}
      producer={d.product}
    >
      <Page size="A4" style={s.page}>
        <View style={s.header} fixed>
          <Text style={s.fixedText}>{t(`${d.product} | Monitoring and insights report`)}</Text>
          <Text style={s.fixedText}>{t(`for ${d.hospital}`)}</Text>
        </View>
        <View style={s.footer} fixed>
          <Text
            style={s.fixedText}
            render={({ pageNumber, totalPages }) =>
              `Page ${pageNumber} of ${totalPages}  |  Generated ${stamp}${d.demoMode ? '  |  Synthetic demo data' : ''}`
            }
          />
          <Text style={s.fixedText}>{t(`Filters: ${d.filtersText}`)}</Text>
        </View>

        <View style={s.body}>
          <Text style={s.h1}>Monitoring and insights report</Text>
          <Text style={{ fontSize: 13, color: MUTED, marginBottom: 8 }}>{t(d.hospital)}</Text>
          <Table
            head={['Report detail', '']}
            widths={[1, 2.6]}
            rows={[
              ['Period', `${d.range.from} to ${d.range.to} (East Africa Time)`],
              ['Filters', d.filtersText],
              ['Generated by', `${d.generatedByRole} (role only)`],
              ['Generated', stamp],
            ]}
          />
          {d.demoMode && (
            <View style={s.banner} wrap={false}>
              <Text>
                {t(
                  `Synthetic demo data. ${d.syntheticHistory ? 'The 30 days before today are synthetic history generated for this demonstration, and the before and after baseline is SIMULATED, not measured. ' : ''}No real patient data is included. This report holds aggregated numbers only: no patient names, hospital numbers or staff names.`,
                )}
              </Text>
            </View>
          )}

          <Heading>Executive summary</Heading>
          <P>{`In this period the system recorded ${nf.format(d.totals.outpatientVisits)} outpatient visits and ${nf.format(d.totals.admissions)} admissions. Staff confirmed ${headline.find((m) => m.id === 'A.confirmed')?.value ?? 0} wrong-patient or duplicate-record errors at the handoffs, ${headline.find((m) => m.id === 'A.rate')?.value ?? 0} per 100 visits, and ${headline.find((m) => m.id === 'A.before_harm')?.value ?? 0}% of them were caught before they could reach the patient.`}</P>
          <Table head={['Headline number', 'Value']} widths={[3, 1]} rows={headline.map((m) => [m.label, fmt(m)])} />
          <Heading level={3}>Where to act first</Heading>
          {d.actions.length === 0 ? (
            <P>No confirmed errors in this view.</P>
          ) : (
            d.actions.map((a, i) => (
              <View key={a.id} style={s.act} wrap={false}>
                <Text style={s.bold}>{t(`${i + 1}. ${a.title}`)}</Text>
                <Text style={{ textAlign: 'justify' }}>{t(`Evidence: ${a.evidence}`)}</Text>
                <Text style={{ textAlign: 'justify' }}>{t(`Improvement: ${a.improvement}`)}</Text>
              </View>
            ))
          )}

          <Heading>A. Headline numbers</Heading>
          <P>
            A confirmed error is an issue a person confirmed as real. Issues waiting for review and false alarms are counted separately, so the
            headline never counts an unreviewed flag as an error.
          </P>
          <P>The headline numbers are in the executive summary above. The daily totals below show how they built up over the period.</P>
        <Table
          head={['Date', 'Confirmed', 'All issues', 'Visits']}
          widths={[2, 1, 1, 1]}
          rows={d.daily.slice(-14).map((r) => [r.date, r.confirmed, r.all, r.visits])}
        />

          <Heading>B. Where errors happen</Heading>
          <P>Issues by handoff, from arrival to discharge. Each bar shows confirmed errors, issues still waiting for review and false alarms.</P>
          <StackedBars
            rows={d.byHandoff.map((h) => ({
              label: `${h.handoff} ${HANDOFFS[h.handoff].short}`,
              values: [h.confirmed, h.pending, h.falsePositive],
            }))}
          />
          <Table
            head={['Handoff', 'Confirmed', 'Pending', 'False alarm', 'Per 100']}
            widths={[3.4, 1, 1, 1, 1]}
            rows={d.byHandoff.map((h) => [`${h.handoff} ${h.label}`, h.confirmed, h.pending, h.falsePositive, h.per100 === null ? '' : h.per100])}
          />
          <Heading level={3}>By department</Heading>
          <Table
            head={['Department', 'Confirmed', 'Pending', 'False alarm']}
            widths={[3, 1, 1, 1]}
            rows={d.byDepartment.map((r) => [r.department, r.confirmed, r.pending, r.falsePositive])}
          />
          <Heading level={3}>Handoff by issue type</Heading>
          <HeatmapPdf
            rows={d.handoffIssue.cols.map((c) => ISSUE_LABEL[c])}
            cols={[...d.handoffIssue.rows]}
            cells={d.handoffIssue.cols.map((_, ci) => d.handoffIssue.rows.map((_h, ri) => d.handoffIssue.cells[ri][ci]))}
            colLabelH={14}
            rowLabelW={150}
            caption="confirmed errors"
          />
          <Heading level={3}>Day of week by hour</Heading>
          <HeatmapPdf
            rows={['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']}
            cols={Array.from({ length: 24 }, (_, h) => String(h).padStart(2, '0'))}
            cells={d.dowHour}
            colLabelH={22}
            rowLabelW={30}
            caption="confirmed errors, East Africa Time"
          />
          <Table head={['Shift', 'Confirmed errors']} widths={[3, 1]} rows={shiftRows} />

          <Heading>C. Who is most often misidentified</Heading>
          <P>Rates per 100 visits, not raw counts, so small groups such as newborns compare fairly with large ones.</P>
          <Heading level={3}>By age group</Heading>
          <Bars rows={d.byAge.filter((r) => r.per100 !== null).map((r) => ({ label: r.label, value: r.per100 ?? 0 }))} unit=" per 100" />
          <Table
            head={['Age group', 'Confirmed', 'Visits', 'Per 100']}
            widths={[3, 1, 1, 1]}
            rows={d.byAge.map((r) => [r.label, r.issues, r.visits, r.per100 ?? ''])}
          />
          <Heading level={3}>By patient source</Heading>
          <Table
            head={['Patient source', 'Confirmed', 'Visits', 'Per 100']}
            widths={[3, 1, 1, 1]}
            rows={d.bySource.map((r) => [r.label, r.issues, r.visits, r.per100 ?? ''])}
          />
          <Heading level={3}>By care setting</Heading>
          <Table
            head={['Care setting', 'Confirmed', 'Visits', 'Per 100']}
            widths={[3, 1, 1, 1]}
            rows={d.bySetting.map((r) => [r.label, r.issues, r.visits, r.per100 ?? ''])}
          />
          <Heading level={3}>Name risk</Heading>
          <P>
            Patient pairs involved in flagged errors, by the kind of name similarity. Identical names belong to different people with the same name.
          </P>
          <Table head={['Kind of similarity', 'Patient pairs']} widths={[3, 1]} rows={d.namePairs.map((r) => [r.kind, r.count])} />

          <Heading>D. Why it happens</Heading>
          <Bars rows={d.causes.slice(0, 10).map((c) => ({ label: c.cause, value: c.count }))} unit="" />
          <Table head={['Cause of confirmed errors', 'Count']} widths={[4, 1]} rows={d.causes.map((c) => [c.cause, c.count])} />
          <Heading level={3}>Duplicates by the field that differed</Heading>
          <Table head={['Field that differed', 'Duplicate pairs']} widths={[3, 1]} rows={d.duplicatesByField.map((c) => [c.field, c.count])} />

          <Heading>E. Is the tool working</Heading>
          <Heading level={3}>Detection by method</Heading>
          <Table
            head={['Method', 'Confirmed', 'Pending', 'False alarm']}
            widths={[3.4, 1, 1, 1]}
            rows={d.detection.map((r) => [r.label, r.confirmed, r.pending, r.falsePositive])}
          />
          <Heading level={3}>Minutes from issue to decision</Heading>
          <Table
            head={['Severity', 'Reviewed', 'Median', 'Middle half', 'Max']}
            widths={[1.4, 1, 1, 1.6, 1]}
            rows={d.resolve.map((r) => [r.severity, r.n, r.median, `${n(r.q1)} to ${n(r.q3)}`, r.max])}
          />
          <Heading level={3}>Caught before harm or found later</Heading>
          <Table
            head={['Handoff', 'Caught before harm', 'Found after the fact']}
            widths={[2.4, 1.3, 1.3]}
            rows={d.caughtVsFound.map((r) => [`${r.handoff} ${HANDOFFS[r.handoff].short}`, r.beforeHarm, r.foundLater])}
          />
          <Heading level={3}>Accuracy against planted errors (synthetic evaluation)</Heading>
          <Table
            head={['Test', 'Handoff', 'Planted', 'Caught']}
            widths={[3.4, 0.9, 0.9, 0.9]}
            rows={d.benchmarks.plantedByHandoff.map((r) => [r.label, r.handoff, r.planted, r.caught])}
          />
          <Heading level={3}>Public benchmarks</Heading>
          <Table
            head={['Dataset and fields', 'Band', 'Precision', 'Recall']}
            widths={[3, 1.4, 1, 1]}
            rows={d.benchmarks.record.map((r) => [`${r.dataset}: ${r.variant}`, r.band, pct(r.precision), pct(r.recall)])}
          />
          <Table head={['Face check measure', 'Result']} widths={[3, 1.6]} rows={d.benchmarks.face.map((r) => [r.name, r.value])} />
          {d.beforeAfter && (
            <View wrap={false}>
              <Heading level={3}>Before and after (baseline SIMULATED)</Heading>
              <Table
                head={['Period', 'Visits', 'Errors at lab, pharmacy, medicines', 'Reached patient', 'Per 1000']}
                widths={[2.6, 0.9, 1.6, 1.1, 0.9]}
                rows={[d.beforeAfter.baseline, d.beforeAfter.current].map((p) => [
                  String(p.label),
                  Number(p.visits),
                  Number(p.errorsAtLabOrPharmacy),
                  Number(p.reachedPatient),
                  Number(p.per1000),
                ])}
              />
              <P small>{d.beforeAfter.method}</P>
            </View>
          )}

          <Heading>F. Patient journey consistency</Heading>
          <P>{`Patients seen in the 24 hours before the end of the period (${d.journey.total} patients), counted per handoff. In-app, staff open each patient by hospital number tail; this report holds counts only.`}</P>
          <Table head={['Handoff', 'Patients reached', 'No issue', 'Warning', 'Hold']} widths={[2.4, 1.2, 1, 1, 1]} rows={journeyAgg} />

          {d.flow && (
            <View>
              <Heading>Flow and waiting times</Heading>
              <P>{`Outpatient visits through the stage queues: ${d.flow.visits} visits, ${d.flow.completed} completed, ${d.flow.left} left without being seen, ${d.flow.cancelled} cancelled. Median turnaround ${mins(d.flow.medianTurnaroundMin)} (90th percentile ${mins(d.flow.p90TurnaroundMin)}).${d.flow.bottleneck ? ` Bottleneck: ${d.flow.bottleneck.label}, median wait ${mins(d.flow.bottleneck.medianWaitMin)}.` : ''}`}</P>
              <Table
                head={['Stage', 'Tickets', 'Median wait', '90th pct wait', 'Median service', 'Missed', 'Left']}
                widths={[1.6, 0.8, 1, 1, 1.1, 0.8, 0.7]}
                rows={d.flow.stages.map((st) => [st.label, st.tickets, mins(st.medianWaitMin), mins(st.p90WaitMin), mins(st.medianServiceMin), st.missed, st.left])}
              />
              <Heading level={3}>Arrivals at each stage by hour</Heading>
              <Bars rows={d.flow.byHour.filter((h) => h.arrivals > 0).map((h) => ({ label: `${String(h.hour).padStart(2, '0')}:00`, value: h.arrivals }))} unit="" />
              <P small>Wait: arrival at a stage to the first call. Service: identity confirmed to done. Turnaround: start of the visit to completion.</P>
            </View>
          )}

          {d.insights && (
            <View>
              <Heading>G. Claude insight summary</Heading>
              <View style={s.banner} wrap={false}>
                <Text>
                  AI-assisted, reviewed by staff. Generated from the aggregated numbers in this report only; every line cites the metric ids it uses.
                </Text>
              </View>
              {d.insights.headline ? <P>{d.insights.headline}</P> : null}
              {d.insights.findings.map((f, i) => (
                <Text key={i} style={s.p}>
                  {t(`${i + 1}. ${f.text} (${f.citations.join(', ')})`)}
                </Text>
              ))}
              {d.insights.actions.length > 0 && <Heading level={3}>Suggested actions</Heading>}
              {d.insights.actions.map((f, i) => (
                <Text key={i} style={s.p}>
                  {t(`${i + 1}. ${f.text} (${f.citations.join(', ')})`)}
                </Text>
              ))}
            </View>
          )}

          <Heading>Definitions and method</Heading>
          {DEFINITIONS.map((def) => (
            <View key={def.term} wrap={false} style={{ marginBottom: 4 }}>
              <Text style={s.bold}>{t(def.term)}</Text>
              <Text style={{ textAlign: 'justify' }}>{t(def.text)}</Text>
            </View>
          ))}
          <P small>{`Age groups: ${Object.values(AGE_LABEL).join('; ')}.`}</P>

          <Heading>Limitations</Heading>
          <P>
            The data in this demonstration is synthetic. The 30 days of history were generated by a script into the system&apos;s own tables to show how
            the page and this report read with a month of activity; they are not hospital data. The before and after comparison uses a SIMULATED
            baseline and must not be read as a measured improvement. The accuracy figures come from planted errors in synthetic data and from public
            benchmarks, not from live use at the hospital; they show that the checks catch known error patterns, not their accuracy on real records. A
            real baseline should be measured on site before go-live.
          </P>
        </View>
      </Page>
    </Document>
  );
}

export function renderReport(d: ReportInput): Promise<Buffer> {
  return renderToBuffer(<Report d={d} />);
}
