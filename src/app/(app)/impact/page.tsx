import type { Metadata } from "next";
import Link from "next/link";
import { getImpact } from "@/lib/services/impact";
import { PageHeader } from "@/components/ui/PageHeader";
import { ForbiddenPanel } from "@/components/ui/States";
import { RULE_TITLE } from "@/components/orders/orderText";
import { fmtDateTime } from "@/components/format";
import { load, requirePermission } from "../_server/page";

export const metadata: Metadata = { title: "Safety impact" };

const nf = new Intl.NumberFormat("en-GB");

const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1).replace(/_/g, " ");

function Stat({ label, value, note, tone }: { label: string; value: number | string; note?: string; tone?: "danger" | "success" }) {
  return (
    <div className="kpi overflow-hidden">
      {tone && <span aria-hidden="true" className={`absolute inset-x-0 top-0 h-[3px] ${tone === "danger" ? "bg-danger" : "bg-success"}`} />}
      <p className="text-[0.75rem] font-medium text-muted">{label}</p>
      <p className={`kpi-value ${tone === "danger" ? "text-danger" : tone === "success" ? "text-success" : ""}`}>{typeof value === "number" ? nf.format(value) : value}</p>
      {note && <p className="text-[0.75rem] leading-snug text-subtle">{note}</p>}
    </div>
  );
}

function Bars({ rows, label }: { rows: { label: string; value: number; sub?: string }[]; label: string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <figure>
      <figcaption className="sr-only">{label}</figcaption>
      <ul className="flex flex-col gap-2.5">
        {rows.map((r) => (
          <li key={r.label} className="grid grid-cols-[minmax(0,13rem)_minmax(0,1fr)_2.5rem] items-center gap-3 text-[0.8125rem]">
            <span className="min-w-0 truncate">
              {r.label}
              {r.sub && <span className="block text-[0.6875rem] text-subtle">{r.sub}</span>}
            </span>
            <span aria-hidden="true" className="block h-2 overflow-hidden rounded-full bg-surface-3">
              <span className="block h-full rounded-full bg-primary transition-[width] duration-500 ease-out" style={{ width: `${Math.max(2, (r.value / max) * 100)}%` }} />
            </span>
            <span className="tabular text-right font-medium">{nf.format(r.value)}</span>
          </li>
        ))}
      </ul>
    </figure>
  );
}

const pct = (n: number | null) => (n === null ? "Not measured" : `${(n * 100).toFixed(1)}%`);

export default async function ImpactPage() {
  const { session } = await requirePermission("impact.view");
  const res = await load(() => getImpact(session, {}));
  if (!res.ok) return <ForbiddenPanel />;
  const d = res.data;
  const w = d.watchdog;
  return (
    <>
      <PageHeader title="Safety impact" meta={
          <>
            <span className="demo-mark">Synthetic demo data</span>
            <Link className="link" href="/monitoring">
              Monitoring and insights: where errors happen and where to act
            </Link>
          </>
        }
      >
        Counted from this system&apos;s own records{d.from ? ` from ${fmtDateTime(d.from)}` : ""} to {fmtDateTime(d.to)}.
      </PageHeader>

      <section aria-labelledby="h-catch" className="mb-6">
        <h2 id="h-catch" className="mb-3 font-heading text-[1.0625rem] font-bold">
          Wrong-patient checks
        </h2>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat label="Possible wrong patient caught" value={w.wrongPatientCaught} tone="danger" note="Blocks and stops before an order was acted on" />
          <Stat label="Orders checked" value={w.checks} note={`${nf.format(w.passes)} passed, ${nf.format(w.warnings)} with a warning, ${nf.format(w.blocks)} blocked, ${nf.format(w.hardStops)} stopped`} />
          <Stat label="Hard stops" value={w.hardStops} note="Cannot be overridden" />
          <Stat label="Overrides with a reason" value={w.overrides} note="Listed for review" />
        </div>
        {w.byRule.length > 0 && (
          <div className="card mt-3 p-4">
            <h3 className="mb-3 text-[0.875rem] font-semibold">Why orders were stopped or warned</h3>
            <Bars label="Flags by rule (one order can raise several)" rows={w.byRule.map((r) => ({ label: RULE_TITLE[r.ruleCode] ?? r.ruleCode, value: r.count }))} />
          </div>
        )}
      </section>

      <section aria-labelledby="h-id" className="mb-6">
        <h2 id="h-id" className="mb-3 font-heading text-[1.0625rem] font-bold">
          Identity and records
        </h2>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat label="Identity checks passed" value={d.identity.verified} note={`${nf.format(d.identity.failed)} failed, ${nf.format(d.identity.overridden)} overridden`} />
          <Stat label="Records linked by staff" value={d.links.confirmed} note={`${nf.format(d.links.undone)} undone, ${nf.format(d.links.pending)} waiting`} />
          <Stat label="Duplicate files flagged" value={d.duplicates.samePerson} note={`${nf.format(d.duplicates.pending)} waiting for review`} />
          <Stat
            label="Consistency flags resolved"
            value={d.consistency.resolved}
            note={d.consistency.medianHoursToResolution === null ? `${nf.format(d.consistency.open)} open` : `Median ${d.consistency.medianHoursToResolution.toFixed(1)} h to resolve, ${nf.format(d.consistency.open)} open`}
          />
        </div>
        <div className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat label="Queue calls" value={d.queue.calls} note={`${nf.format(d.queue.callsWithSimilarNames)} with similar names waiting`} />
          <Stat label="Automatic links" value={0} tone="success" note="By design: staff confirm every link" />
          <Stat label="Duplicate pairs reviewed" value={d.duplicates.samePerson + d.duplicates.differentPeople} note={`${nf.format(d.duplicates.differentPeople)} were different people`} />
        </div>
      </section>

      <section aria-labelledby="h-dq" className="mb-6">
        <h2 id="h-dq" className="mb-3 font-heading text-[1.0625rem] font-bold">
          Data quality
        </h2>
        <div className="grid gap-3 lg:grid-cols-2">
          <div className="card overflow-x-auto p-4">
            <h3 className="mb-3 text-[0.875rem] font-semibold">Missing identifiers by age group</h3>
            {d.dataQuality.missingIdentifiers.length === 0 ? (
              <p className="text-muted">No patients yet.</p>
            ) : (
              <table className="w-full min-w-[420px] text-left text-[0.8125rem]">
                <thead>
                  <tr className="border-b border-line text-[0.6875rem] uppercase tracking-[0.05em] text-muted">
                    <th scope="col" className="py-1.5 pr-2 font-semibold">Group</th>
                    <th scope="col" className="py-1.5 pr-2 font-semibold">Patients</th>
                    <th scope="col" className="py-1.5 pr-2 font-semibold">No ID or SHA</th>
                    <th scope="col" className="py-1.5 pr-2 font-semibold">No phone</th>
                    <th scope="col" className="py-1.5 pr-2 font-semibold">No DOB</th>
                    <th scope="col" className="py-1.5 font-semibold">No photo</th>
                  </tr>
                </thead>
                <tbody>
                  {d.dataQuality.missingIdentifiers.map((g) => (
                    <tr key={g.group} className="tabular border-b border-line last:border-b-0">
                      <th scope="row" className="py-1.5 pr-2 font-medium">{cap(g.group)}</th>
                      <td className="py-1.5 pr-2">{nf.format(g.patients)}</td>
                      <td className="py-1.5 pr-2">{nf.format(g.noNationalIdOrSha)}</td>
                      <td className="py-1.5 pr-2">{nf.format(g.noPhone)}</td>
                      <td className="py-1.5 pr-2">{nf.format(g.noDob)}</td>
                      <td className="py-1.5">{nf.format(g.noPhoto)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          <div className="card p-4">
            <h3 className="mb-3 text-[0.875rem] font-semibold">Flags by touchpoint</h3>
            {d.dataQuality.flagsByTouchpoint.length === 0 ? (
              <p className="text-muted">No flags raised.</p>
            ) : (
              <Bars label="Flags raised by touchpoint" rows={d.dataQuality.flagsByTouchpoint.map((t) => ({ label: cap(t.touchpoint), sub: `${nf.format(t.open)} open`, value: t.raised }))} />
            )}
          </div>
        </div>
      </section>

      <section aria-labelledby="h-acc">
        <h2 id="h-acc" className="mb-3 font-heading text-[1.0625rem] font-bold">
          Matcher accuracy
        </h2>
        {!d.matcherEval || d.matcherEval.metrics.length === 0 ? (
          <p className="card p-4 text-muted">No evaluation has been run yet.</p>
        ) : (
          <div className="grid gap-3 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
            <div className="card overflow-x-auto p-4">
              {d.matcherEval.dataset && <p className="mb-2 text-sm text-muted">Dataset: {d.matcherEval.dataset}</p>}
              <table className="w-full min-w-[480px] text-left text-[0.8125rem]">
                <thead>
                  <tr className="border-b border-line text-[0.6875rem] uppercase tracking-[0.05em] text-muted">
                    <th scope="col" className="py-2 pr-3 font-semibold">Test</th>
                    <th scope="col" className="py-2 pr-3 font-semibold">Cases</th>
                    <th scope="col" className="py-2 pr-3 font-semibold">Precision</th>
                    <th scope="col" className="py-2 font-semibold">Recall</th>
                  </tr>
                </thead>
                <tbody>
                  {d.matcherEval.metrics.map((m) => (
                    <tr key={m.name} className="border-b border-line align-top last:border-b-0">
                      <th scope="row" className="py-2.5 pr-3 font-semibold">
                        {m.name}
                        {m.note && <span className="block text-xs font-normal text-muted">{m.note}</span>}
                      </th>
                      <td className="tabular py-2.5 pr-3">{m.cases === null ? "" : nf.format(m.cases)}</td>
                      <td className="tabular py-2.5 pr-3">
                        <Meter value={m.precision} />
                      </td>
                      <td className="tabular py-2.5">
                        <Meter value={m.recall ?? m.hitRate} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="mt-3 text-sm text-muted">
                Precision: of the suggestions made, how many were right. Recall: of the true matches, how many were suggested. Suggestions always go to staff.
                {d.matcherEval.generatedAt ? ` Measured ${fmtDateTime(d.matcherEval.generatedAt)}.` : ""}
              </p>
            </div>
            <div className="flex flex-col gap-3">
              <Stat label="Wrong automatic links" value={d.matcherEval.wrongAutomaticLinks ?? 0} tone="success" note="Nothing is linked without a person confirming" />
              {d.matcherEval.plantedCaught.length > 0 && (
                <div className="card p-4">
                  <h3 className="mb-3 text-[0.875rem] font-semibold">Planted errors caught</h3>
                  <ul className="flex flex-col gap-2 text-[0.8125rem]">
                    {d.matcherEval.plantedCaught.map((p) => (
                      <li key={p.category}>
                        <span className="flex justify-between gap-2">
                          <span>{p.category}</span>
                          <span className="tabular font-semibold">
                            {p.caught} of {p.planted}
                          </span>
                        </span>
                        <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-surface-3" aria-hidden="true">
                          <span className="block h-full bg-success" style={{ width: `${p.planted ? Math.round((p.caught / p.planted) * 100) : 0}%` }} />
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </div>
        )}
      </section>
    </>
  );
}

function Meter({ value }: { value: number | null }) {
  if (value === null) return <span className="text-muted">Not measured</span>;
  return (
    <span className="flex items-center gap-2">
      <span className="h-1.5 w-20 overflow-hidden rounded-full bg-surface-3" aria-hidden="true">
        <span className="block h-full bg-primary" style={{ width: `${Math.round(value * 100)}%` }} />
      </span>
      {pct(value)}
    </span>
  );
}
