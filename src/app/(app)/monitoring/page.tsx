import type { Metadata } from "next";
import Link from "next/link";
import { can } from "@/lib/contracts";
import { getMonitoring, type MonitoringView } from "@/lib/services/monitoring";
import {
  AGE_GROUPS,
  AGE_LABEL,
  CARE_SETTINGS,
  HANDOFFS,
  HANDOFF_IDS,
  ISSUE_LABEL,
  ISSUE_TYPES,
  MonitoringFilters,
  SOURCES,
  SOURCE_LABEL,
  FILTER_KEYS,
  describeFilters,
  type HandoffId,
} from "@/lib/monitoring/model";
import { DEFINITIONS } from "@/lib/monitoring/definitions";
import { PageHeader } from "@/components/ui/PageHeader";
import { ForbiddenPanel } from "@/components/ui/States";
import { ChartFrame, DataTable } from "@/components/charts/ChartFrame";
import { BarChart } from "@/components/charts/BarChart";
import { StackedBar, type Series } from "@/components/charts/StackedBar";
import { Heatmap } from "@/components/charts/Heatmap";
import { Sparkline } from "@/components/charts/Sparkline";
import { BoxPlot } from "@/components/charts/BoxPlot";
import { FilterBar } from "@/components/monitoring/FilterBar";
import { InsightsPanel } from "@/components/monitoring/InsightsPanel";
import { FlowSection } from "@/components/queue/FlowSection";
import { flowStats } from "@/lib/services/visits";
import { aiOn, load, requirePermission } from "../_server/page";
import type { SP } from "../_server/params";

export const metadata: Metadata = { title: "Monitoring and insights" };

const nf = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 1 });
const OUTCOME_SERIES: Series[] = [
  { key: "confirmed", label: "Confirmed error", color: "var(--danger)" },
  { key: "pending", label: "Waiting for review", color: "var(--warn-edge)" },
  { key: "fp", label: "False alarm", color: "var(--text-subtle)" },
];
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const pct = (v: number | null) => (v === null ? "Not measured" : `${(v * 100).toFixed(1)}%`);

function Section({ id, letter, title, lead, children }: { id: string; letter: string; title: string; lead?: string; children: React.ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-h`} className="mb-8 scroll-mt-20" data-section={letter}>
      <h2 id={`${id}-h`} className="font-heading text-[1.125rem] font-bold">
        {letter !== "" && <span className="mr-2 text-primary">{letter}.</span>}
        {title}
      </h2>
      {lead && <p className="mb-3 mt-0.5 max-w-[80ch] text-[0.875rem] text-muted">{lead}</p>}
      {children}
    </section>
  );
}

function Kpi({ label, value, note, tone, id }: { label: string; value: string; note?: string; tone?: "danger" | "success"; id: string }) {
  return (
    <div className="kpi overflow-hidden" data-metric={id}>
      {tone && <span aria-hidden="true" className={`absolute inset-x-0 top-0 h-[3px] ${tone === "danger" ? "bg-danger" : "bg-success"}`} />}
      <p className="text-[0.75rem] font-medium text-muted">{label}</p>
      <p className="kpi-value tabular">{value}</p>
      {note && <p className="text-[0.75rem] leading-snug text-subtle">{note}</p>}
    </div>
  );
}

function grid2(children: React.ReactNode) {
  return <div className="grid min-w-0 gap-3 lg:grid-cols-2">{children}</div>;
}

const CELL: Record<string, { cls: string; text: string; sr: string }> = {
  hold: {
    cls: "pill pill-danger",
    text: "Hold",
    sr: "held, high-severity issue",
  },
  warn: { cls: "pill pill-warn", text: "Warn", sr: "open issue" },
  ok: { cls: "pill pill-success", text: "OK", sr: "recorded, no issue" },
  none: { cls: "text-subtle", text: "·", sr: "not reached" },
};

export default async function MonitoringPage({ searchParams }: { searchParams: Promise<SP> }) {
  const { session } = await requirePermission("monitoring.view");
  const sp = await searchParams;
  const raw = Object.fromEntries(FILTER_KEYS.map((k) => [k, typeof sp[k] === "string" ? (sp[k] as string) : undefined]));
  const parsed = MonitoringFilters.safeParse(raw);
  const filters = parsed.success ? parsed.data : {};
  const res = await load(() => getMonitoring(session, filters, { audit: "view" }));
  if (!res.ok) return <ForbiddenPanel />;
  const v: MonitoringView = res.data;
  const flow = await load(() => flowStats(session, { from: v.range.from, to: v.range.to }));
  const q = v.query;
  const canOpen = can(session.role, "patient.search");
  const metric = (id: string) => v.metrics.find((m) => m.id === id)?.value ?? 0;
  const labels = Object.fromEntries(v.metrics.map((m) => [m.id, m.label]));
  const filterRecord = Object.fromEntries(Object.entries(filters).filter(([, x]) => typeof x === "string")) as Record<string, string>;
  const handoffRows = v.byHandoff.map((h) => ({
    label: `${h.handoff} ${HANDOFFS[h.handoff].short}`,
    sub: h.per100 === null ? undefined : `${nf.format(h.per100)} per 100`,
    values: [h.confirmed, h.pending, h.falsePositive],
  }));
  const topHandoff = [...v.byHandoff].sort((a, b) => b.confirmed - a.confirmed)[0];
  const peak = v.dowHour.flatMap((r, d) => r.map((n, h) => ({ d, h, n }))).sort((a, b) => b.n - a.n)[0];

  return (
    <>
      <PageHeader
        title="Monitoring and insights"
        meta={
          <>
            <span className="demo-mark">Synthetic demo data</span>
            {v.syntheticHistory && (
              <span className="pill pill-warn" data-testid="synthetic-history">
                Synthetic history: the 30 days before today
              </span>
            )}
            <span>
              {v.range.from} to {v.range.to}
            </span>
            <Link className="link" href="/impact">
              Safety impact summary
            </Link>
          </>
        }
        actions={
          <>
            <a className="btn btn-secondary" href={`/api/monitoring/export.csv${q}`} download>
              Export CSV
            </a>
            <a className="btn btn-secondary" href={`/api/monitoring/report.pdf${q}`} download>
              Export PDF
            </a>
          </>
        }
      >
        Where wrong-patient and duplicate-record errors happen across the patient&apos;s journey, who they affect, why, and whether the checks are
        catching them. No staff names: fix processes, not people.
      </PageHeader>

      <FilterBar
        from={v.range.from}
        to={v.range.to}
        fields={[
          {
            name: "setting",
            label: "Care setting",
            value: filters.setting ?? "",
            options: CARE_SETTINGS.map((c) => ({
              value: c,
              label: c === "outpatient" ? "Outpatient" : "Inpatient",
            })),
          },
          {
            name: "dept",
            label: "Department or ward",
            value: filters.dept ?? "",
            options: v.departments.map((d) => ({ value: d, label: d })),
          },
          {
            name: "handoff",
            label: "Handoff",
            value: filters.handoff ?? "",
            options: HANDOFF_IDS.map((h) => ({
              value: h,
              label: `${h} ${HANDOFFS[h].short}`,
            })),
          },
          {
            name: "age",
            label: "Age group",
            value: filters.age ?? "",
            options: AGE_GROUPS.map((a) => ({ value: a, label: AGE_LABEL[a] })),
          },
          {
            name: "source",
            label: "Patient source",
            value: filters.source ?? "",
            options: SOURCES.map((s) => ({ value: s, label: SOURCE_LABEL[s] })),
          },
          {
            name: "issue",
            label: "Issue type",
            value: filters.issue ?? "",
            options: ISSUE_TYPES.map((i) => ({
              value: i,
              label: ISSUE_LABEL[i],
            })),
          },
        ]}
      />
      <p className="sr-only" aria-live="polite">
        Showing {describeFilters(v.filters, v.range)}.
      </p>

      <Section
        id="where-to-act"
        letter=""
        title="Where to act"
        lead="The three handoffs with the most confirmed errors, weighted by risk, with the evidence and one process change each."
      >
        {v.actions.length === 0 ? (
          <p className="card p-4 text-muted">No confirmed errors for these filters.</p>
        ) : (
          <ol className="grid gap-3 lg:grid-cols-3" data-testid="where-to-act">
            {v.actions.map((a, i) => (
              <li key={a.id} className="card alert-edge flex flex-col gap-2 p-4">
                <p className="eyebrow">{["Act first", "Second", "Third"][i]}</p>
                <h3 className="font-semibold leading-snug">
                  {a.handoff} {HANDOFFS[a.handoff].label}
                </h3>
                <p className="text-[0.8125rem] text-muted">{a.evidence}</p>
                <p className="text-[0.875rem]">
                  <span className="font-semibold">Improve: </span>
                  {a.improvement}
                </p>
              </li>
            ))}
          </ol>
        )}
      </Section>

      <Section
        id="a"
        letter="A"
        title="Headline numbers"
        lead="A confirmed error is one a person confirmed as real. Issues waiting for review and false alarms are counted separately."
      >
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
          <Kpi id="A.visits" label="Outpatient visits" value={nf.format(metric("A.visits"))} />
          <Kpi id="A.admissions" label="Admissions" value={nf.format(metric("A.admissions"))} />
          <Kpi id="A.confirmed" label="Confirmed errors" value={nf.format(metric("A.confirmed"))} tone="danger" />
          <Kpi id="A.rate" label="Per 100 visits" value={nf.format(metric("A.rate"))} />
          <Kpi
            id="A.before_harm"
            label="Caught before harm"
            value={`${nf.format(metric("A.before_harm"))}%`}
            tone="success"
            note="Share of confirmed errors"
          />
          <Kpi id="A.pending" label="Waiting for review" value={nf.format(metric("A.pending"))} />
          <Kpi id="A.false_positive" label="False alarms" value={`${nf.format(metric("A.false_positive"))}%`} note="Share of reviewed issues" />
        </div>
        {v.daily.length > 1 && (
          <div className="card mt-3 flex flex-wrap items-center gap-4 p-3">
            <p className="text-[0.8125rem] text-muted">Confirmed errors per day</p>
            <div className="min-w-[160px] flex-1">
              <Sparkline
                values={v.daily.map((d) => d.confirmed)}
                label={`Confirmed errors per day over ${v.daily.length} days, from ${v.daily[0].confirmed} to ${v.daily[v.daily.length - 1].confirmed}`}
              />
            </div>
          </div>
        )}
      </Section>

      <Section
        id="b"
        letter="B"
        title="Where do errors happen?"
        lead="Which handoffs, departments and times of day let a wrong-patient error or duplicate record through."
      >
        {grid2(
          <>
            <ChartFrame
              id="by-handoff"
              title="By handoff (H1 to H13)"
              summary={
                topHandoff && topHandoff.confirmed > 0
                  ? `Most confirmed errors at ${topHandoff.handoff} ${HANDOFFS[topHandoff.handoff].short} (${topHandoff.confirmed}).`
                  : "No confirmed errors."
              }
              chart={<StackedBar rows={handoffRows} series={OUTCOME_SERIES} />}
              table={
                <DataTable
                  caption="Issues by handoff"
                  head={["Handoff", "Confirmed", "Pending", "False alarm", "Per 100"]}
                  rows={v.byHandoff.map((h) => [
                    `${h.handoff} ${HANDOFFS[h.handoff].label}`,
                    h.confirmed,
                    h.pending,
                    h.falsePositive,
                    h.per100 ?? "",
                  ])}
                />
              }
              note="Per 100 uses outpatient visits, admissions, or all visits, depending on where the handoff happens."
            />
            <ChartFrame
              id="by-department"
              title="By department or ward"
              summary={
                v.byDepartment[0] ? `${v.byDepartment[0].department} has the most confirmed errors (${v.byDepartment[0].confirmed}).` : "No issues."
              }
              chart={
                <StackedBar
                  rows={v.byDepartment.map((d) => ({
                    label: d.department,
                    values: [d.confirmed, d.pending, d.falsePositive],
                  }))}
                  series={OUTCOME_SERIES}
                />
              }
              table={
                <DataTable
                  caption="Issues by department"
                  head={["Department", "Confirmed", "Pending", "False alarm"]}
                  rows={v.byDepartment.map((d) => [d.department, d.confirmed, d.pending, d.falsePositive])}
                />
              }
            />
          </>,
        )}
        <div className="mt-3 grid min-w-0 gap-3 xl:grid-cols-2">
          <ChartFrame
            id="handoff-issue"
            title="Handoff by issue type"
            summary="Each cell counts confirmed errors that entered at that handoff with that issue type. Darker is riskier."
            chart={
              <Heatmap
                rows={HANDOFF_IDS.map((h) => `${h} ${HANDOFFS[h].short}`)}
                cols={ISSUE_TYPES.map((t) => ISSUE_LABEL[t])}
                cells={v.handoffIssue.cells}
                rowLabelW={124}
                colLabelH={118}
                label={(r, c, n) => `${HANDOFF_IDS[r]}, ${ISSUE_LABEL[ISSUE_TYPES[c]]}: ${n}`}
              />
            }
            table={
              <DataTable
                caption="Confirmed errors by handoff and issue type"
                head={["Handoff", ...ISSUE_TYPES.map((t) => ISSUE_LABEL[t])]}
                rows={HANDOFF_IDS.map((h, i) => [h, ...v.handoffIssue.cells[i]])}
              />
            }
          />
          <ChartFrame
            id="dow-hour"
            title="Day of week by hour"
            summary={
              peak && peak.n > 0
                ? `Busiest slot: ${DAYS[peak.d]} ${String(peak.h).padStart(2, "0")}:00 with ${peak.n} confirmed errors (East Africa Time).`
                : "No confirmed errors."
            }
            chart={
              <Heatmap
                rows={DAYS}
                cols={Array.from({ length: 24 }, (_, h) => String(h).padStart(2, "0"))}
                cells={v.dowHour}
                cellW={22}
                cellH={22}
                rowLabelW={40}
                colLabelH={30}
                showValues={false}
                label={(r, c, n) => `${DAYS[r]} ${String(c).padStart(2, "0")}:00: ${n}`}
              />
            }
            table={
              <DataTable
                caption="Confirmed errors by day and hour"
                head={["Day", ...Array.from({ length: 24 }, (_, h) => String(h).padStart(2, "0"))]}
                rows={DAYS.map((d, i) => [d, ...v.dowHour[i]])}
              />
            }
            note="Shifts: day 07:00 to 15:00, evening 15:00 to 23:00, night 23:00 to 07:00."
          />
        </div>
      </Section>

      <Section
        id="c"
        letter="C"
        title="Who is most often misidentified?"
        lead="Rates per 100 visits, not raw counts, so small groups such as newborns compare fairly with large ones."
      >
        <div className="grid min-w-0 gap-3 lg:grid-cols-3">
          {(
            [
              ["by-source", "By patient source", v.bySource],
              ["by-age", "By age group", v.byAge],
              ["by-setting", "By care setting", v.bySetting],
            ] as const
          ).map(([id, title, rows]) => {
            const top = [...rows].filter((r) => r.per100 !== null).sort((a, b) => (b.per100 ?? 0) - (a.per100 ?? 0))[0];
            return (
              <ChartFrame
                key={id}
                id={id}
                title={title}
                summary={top ? `Highest: ${top.label}, ${nf.format(top.per100 ?? 0)} per 100 (${top.issues} of ${top.visits}).` : "No visits."}
                chart={
                  <BarChart
                    rows={rows.map((r) => ({
                      label: r.label,
                      value: r.per100 ?? 0,
                      sub: `${r.issues} of ${nf.format(r.visits)}`,
                      emphasis: top?.key === r.key,
                    }))}
                  />
                }
                table={
                  <DataTable
                    caption={title}
                    head={["Group", "Confirmed", "Visits", "Per 100"]}
                    rows={rows.map((r) => [r.label, r.issues, r.visits, r.per100 ?? ""])}
                  />
                }
              />
            );
          })}
        </div>
        <div className="mt-3 grid min-w-0 gap-3 lg:grid-cols-2">
          <ChartFrame
            id="name-risk"
            title="Name risk"
            summary="Patient pairs involved in flagged errors, by the kind of name similarity. Identical names are different people with the same name."
            chart={
              <BarChart
                rows={v.namePairs.map((n) => ({
                  label: n.kind,
                  value: n.count,
                }))}
              />
            }
            table={<DataTable caption="Name risk by kind" head={["Kind", "Pairs"]} rows={v.namePairs.map((n) => [n.kind, n.count])} />}
          />
          <div className="card min-w-0 overflow-x-auto p-4">
            <h3 className="mb-1 text-[0.9375rem] font-semibold">Top name-risk pairs</h3>
            <p className="mb-2 text-[0.8125rem] text-muted">
              By hospital number tail, never by name. Keep these pairs apart: different bays, different queue slots, a name alert on both files.
            </p>
            <DataTable
              caption="Top name-risk pairs by hospital number tail"
              head={["Pair", "Similarity", "Events"]}
              rows={v.topPairs.map((p) => [`${p.a} and ${p.b}`, p.kind, p.events])}
            />
          </div>
        </div>
      </Section>

      <Section id="d" letter="D" title="Why does it happen?">
        {grid2(
          <>
            <ChartFrame
              id="causes"
              title="Causes of confirmed errors"
              summary={v.causes[0] ? `Most common: ${v.causes[0].cause} (${v.causes[0].count}).` : "No confirmed errors."}
              chart={<BarChart rows={v.causes.slice(0, 10).map((c) => ({ label: c.cause, value: c.count }))} />}
              table={<DataTable caption="Causes" head={["Cause", "Count"]} rows={v.causes.map((c) => [c.cause, c.count])} />}
            />
            <ChartFrame
              id="dup-fields"
              title="Duplicates by the field that differed"
              summary="Why the registration search missed the existing file. False alarms are excluded."
              chart={
                <BarChart
                  rows={v.duplicatesByField.map((c) => ({
                    label: c.field,
                    value: c.count,
                  }))}
                />
              }
              table={<DataTable caption="Duplicates by field" head={["Field", "Pairs"]} rows={v.duplicatesByField.map((c) => [c.field, c.count])} />}
            />
          </>,
        )}
      </Section>

      <Section id="e" letter="E" title="Is the tool working?">
        {grid2(
          <>
            <ChartFrame
              id="detection"
              title="Detection by method"
              summary="Which check found each issue, and how many were confirmed or dismissed."
              chart={
                <StackedBar
                  rows={v.detection.map((d) => ({
                    label: d.label,
                    values: [d.confirmed, d.pending, d.falsePositive],
                  }))}
                  series={OUTCOME_SERIES}
                />
              }
              table={
                <DataTable
                  caption="Detection by method"
                  head={["Method", "Confirmed", "Pending", "False alarm"]}
                  rows={v.detection.map((d) => [d.label, d.confirmed, d.pending, d.falsePositive])}
                />
              }
            />
            <ChartFrame
              id="resolve"
              title="Minutes from issue to decision, by severity"
              summary={v.resolve.map((r) => `${r.severity}: median ${nf.format(r.median)} minutes`).join("; ") || "Nothing reviewed."}
              chart={
                <BoxPlot
                  rows={v.resolve.map((r) => ({
                    ...r,
                    label: r.severity.charAt(0).toUpperCase() + r.severity.slice(1),
                  }))}
                  unit="min"
                />
              }
              table={
                <DataTable
                  caption="Minutes to resolve"
                  head={["Severity", "Reviewed", "Min", "Lower quartile", "Median", "Upper quartile", "Max"]}
                  rows={v.resolve.map((r) => [r.severity, r.n, r.min, r.q1, r.median, r.q3, r.max])}
                />
              }
              note="Guard blocks are decided on the spot (0 minutes). Box: middle half; bar: median."
            />
            <ChartFrame
              id="caught"
              title="Caught before harm or found later"
              summary={`${v.caughtVsFound.reduce((s, r) => s + r.foundLater, 0)} confirmed errors were found only after the fact.`}
              chart={
                <StackedBar
                  rows={v.caughtVsFound.map((r) => ({
                    label: `${r.handoff} ${HANDOFFS[r.handoff as HandoffId].short}`,
                    values: [r.beforeHarm, r.foundLater],
                  }))}
                  series={[
                    {
                      key: "before",
                      label: "Caught before harm",
                      color: "var(--success)",
                    },
                    {
                      key: "later",
                      label: "Found after the fact",
                      color: "var(--danger)",
                    },
                  ]}
                />
              }
              table={
                <DataTable
                  caption="Caught before harm or found later"
                  head={["Handoff", "Before harm", "Found later"]}
                  rows={v.caughtVsFound.map((r) => [r.handoff, r.beforeHarm, r.foundLater])}
                />
              }
            />
            <div className="card min-w-0 overflow-x-auto p-4" data-testid="accuracy">
              <h3 className="mb-1 text-[0.9375rem] font-semibold">Accuracy against the ground truth</h3>
              <p className="mb-2 text-[0.8125rem] text-muted">Planted errors in synthetic hospital data (evaluation script, not live use).</p>
              <DataTable
                caption="Planted errors caught"
                head={["Test", "Handoff", "Planted", "Caught"]}
                rows={v.benchmarks.plantedByHandoff.map((r) => [r.label, r.handoff, r.planted, r.caught])}
              />
              {v.benchmarks.matcherEval && (
                <p className="mt-2 text-[0.8125rem]">
                  Wrong automatic links: {v.benchmarks.matcherEval.wrongAutomaticLinks ?? 0}. Staff confirm every link.
                </p>
              )}
            </div>
          </>,
        )}
        <div className="mt-3 grid min-w-0 gap-3 lg:grid-cols-2">
          <div className="card min-w-0 overflow-x-auto p-4">
            <h3 className="mb-1 text-[0.9375rem] font-semibold">Public benchmarks</h3>
            <p className="mb-2 text-[0.8125rem] text-muted">
              Record linkage on FEBRL dataset 3 and Splink fake_1000; face checks on LFW and FairFace. The engine was not tuned on them.
            </p>
            <DataTable
              caption="Record-linkage benchmarks"
              head={["Dataset and fields", "Band", "Precision", "Recall"]}
              rows={v.benchmarks.record.map((r) => [`${r.dataset}: ${r.variant}`, r.band, pct(r.precision), pct(r.recall)])}
            />
            <div className="mt-3">
              <DataTable caption="Face benchmarks" head={["Face check", "Result"]} rows={v.benchmarks.face.map((r) => [r.name, r.value])} />
            </div>
          </div>
          <div className="card min-w-0 p-4" data-testid="before-after">
            <h3 className="mb-1 text-[0.9375rem] font-semibold">
              Before and after <span className="pill pill-warn ml-1">Baseline SIMULATED</span>
            </h3>
            {v.beforeAfter ? (
              <>
                <p className="mb-2 text-[0.8125rem] text-muted">{v.beforeAfter.method} It does not follow the filters.</p>
                <BarChart
                  unit=" per 1000"
                  rows={[
                    {
                      label: v.beforeAfter.baseline.label,
                      value: v.beforeAfter.baseline.per1000,
                      sub: `${v.beforeAfter.baseline.reachedPatient} of ${v.beforeAfter.baseline.errorsAtLabOrPharmacy} errors reached the patient`,
                    },
                    {
                      label: v.beforeAfter.current.label,
                      value: v.beforeAfter.current.per1000,
                      sub: `${v.beforeAfter.current.reachedPatient} of ${v.beforeAfter.current.errorsAtLabOrPharmacy} errors reached the patient`,
                      emphasis: true,
                    },
                  ]}
                />
                <p className="mt-2 text-[0.75rem] text-subtle">Errors at lab, pharmacy or medicines that reached the patient, per 1000 visits.</p>
              </>
            ) : (
              <p className="text-[0.8125rem] text-muted">No baseline has been generated.</p>
            )}
          </div>
        </div>
      </Section>

      <Section
        id="f"
        letter="F"
        title="Patient journey consistency"
        lead={`Patients seen in the 24 hours to ${new Date(v.journey.windowTo).toLocaleString("en-GB", { timeZone: "Africa/Nairobi", dateStyle: "medium", timeStyle: "short" })}, by hospital number tail, never by name. One column per handoff. ${v.journey.total > v.journey.rows.length ? `Showing the ${v.journey.rows.length} with the most issues of ${v.journey.total}.` : ""}`}
      >
        <div className="card relative min-w-0 overflow-x-auto p-2" data-testid="journey">
          <table className="w-full min-w-[760px] text-[0.8125rem]">
            <caption className="sr-only">Status at each handoff for patients seen in the last 24 hours</caption>
            <thead>
              <tr className="border-b border-line text-[0.6875rem] text-muted">
                <th scope="col" className="px-2 py-2 text-left font-semibold">
                  Patient
                </th>
                {HANDOFF_IDS.map((h) => (
                  <th key={h} scope="col" className="px-1 py-2 text-center font-semibold" title={HANDOFFS[h].label}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {v.journey.rows.map((r) => (
                <tr key={r.patientId} className="border-b border-line last:border-b-0">
                  <th scope="row" className="whitespace-nowrap px-2 py-1.5 text-left font-medium">
                    {canOpen ? (
                      <Link className="link tabular" href={`/patients/${r.patientId}?entry=search`}>
                        {r.mrnTail}
                      </Link>
                    ) : (
                      <span className="tabular">{r.mrnTail}</span>
                    )}
                    <span className="ml-1 text-[0.6875rem] text-subtle">{r.setting === "inpatient" ? "IP" : "OP"}</span>
                  </th>
                  {HANDOFF_IDS.map((h) => {
                    const c = CELL[r.cells[h]];
                    return (
                      <td key={h} className="px-1 py-1.5 text-center">
                        <span className={`${c.cls} text-[0.6875rem]`} title={`${h}: ${c.sr}`}>
                          <span aria-hidden="true">{c.text}</span>
                          <span className="sr-only">{c.sr}</span>
                        </span>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          {v.journey.rows.length === 0 && <p className="p-3 text-muted">No patients seen in this window.</p>}
        </div>
        <p className="mt-2 text-[0.75rem] text-subtle">
          Hold: high-severity issue held for review. Warn: open issue. OK: recorded with no issue. A dot: not reached. IP inpatient, OP outpatient.
          Opening a patient asks for the usual identity check.
        </p>
      </Section>

      <Section id="flow" letter="" title="Flow and waiting times" lead="Outpatient visits through Registration, Triage, Consultation, Laboratory and Pharmacy, from the stage queues.">
        {flow.ok ? <FlowSection f={flow.data} /> : <p className="text-[0.875rem] text-muted">Flow figures are not available.</p>}
      </Section>

      <Section id="g" letter="G" title="Insight summary">
        <InsightsPanel filters={filterRecord} aiEnabled={aiOn()} labels={labels} />
      </Section>

      <section id="definitions" aria-labelledby="def-h" className="mb-8">
        <h2 id="def-h" className="mb-2 font-heading text-[1.125rem] font-bold">
          Definitions and how the numbers are calculated
        </h2>
        <dl className="card grid gap-x-6 gap-y-2 p-4 text-[0.8125rem] md:grid-cols-[minmax(0,12rem)_minmax(0,1fr)]">
          {DEFINITIONS.map((d) => (
            <div key={d.term} className="contents">
              <dt className="font-semibold">{d.term}</dt>
              <dd className="mb-2 text-muted md:mb-0">{d.text}</dd>
            </div>
          ))}
        </dl>
      </section>
    </>
  );
}
