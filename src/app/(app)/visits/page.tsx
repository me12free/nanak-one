import type { Metadata } from "next";
import Link from "next/link";
import { VisitsQuery } from "@/lib/contracts";
import { listVisits } from "@/lib/services/visits";
import { PRIORITY_LABEL, STAGES, STAGE_LABEL } from "@/lib/flow/opd";
import { ForbiddenPanel } from "@/components/ui/States";
import { fmtTime } from "@/components/format";
import { load, requirePermission } from "../_server/page";

export const metadata: Metadata = { title: "Visit tracker" };
export const dynamic = "force-dynamic";

type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) || undefined;

function mins(n: number | null): string {
  if (n === null) return "-";
  return n < 60 ? `${Math.round(n)} min` : `${Math.floor(n / 60)} h ${Math.round(n % 60)} min`;
}

const STATUS_LABEL: Record<string, string> = { active: "In progress", completed: "Completed", left: "Left without being seen", cancelled: "Cancelled" };
const TICKET_LABEL: Record<string, string> = {
  waiting: "Waiting",
  called: "Called",
  in_service: "Being seen",
  served: "Done",
  missed: "Missed",
  transferred: "Transferred",
  left: "Left",
  cancelled: "Cancelled",
};

export default async function VisitsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const { session } = await requirePermission("visit.view");
  const sp = await searchParams;
  const parsed = VisitsQuery.safeParse({ stage: one(sp.stage), status: one(sp.status), priority: one(sp.priority), q: one(sp.q) });
  const query = parsed.success ? parsed.data : {};
  const res = await load(() => listVisits(session, query));
  if (!res.ok) return <ForbiddenPanel />;
  const { visits, stats, namesHidden } = res.data;
  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-end justify-between gap-3 border-b border-line pb-3">
        <div>
          <p className="eyebrow">Outpatients today</p>
          <h1 className="text-[1.375rem] font-semibold leading-tight">Visit tracker</h1>
        </div>
        <form method="get" className="flex flex-wrap items-end gap-2" aria-label="Filter visits">
          <label className="flex flex-col text-[0.75rem] text-muted">
            Stage
            <select name="stage" defaultValue={query.stage ?? ""} className="select min-h-11 w-auto">
              <option value="">All stages</option>
              {STAGES.map((s) => (
                <option key={s} value={s}>
                  {STAGE_LABEL[s]}
                </option>
              ))}
              <option value="done">Done</option>
            </select>
          </label>
          <label className="flex flex-col text-[0.75rem] text-muted">
            Status
            <select name="status" defaultValue={query.status ?? ""} className="select min-h-11 w-auto">
              <option value="">Any status</option>
              {Object.entries(STATUS_LABEL).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          <label className="flex min-h-11 items-center gap-2 text-[0.875rem]">
            <input type="checkbox" name="priority" value="any" defaultChecked={query.priority === "any"} />
            Priority only
          </label>
          <label className="flex flex-col text-[0.75rem] text-muted">
            Ticket{namesHidden ? " or MRN" : ", name or MRN"}
            <input name="q" defaultValue={query.q ?? ""} className="input min-h-11 w-44" maxLength={40} />
          </label>
          <button type="submit" className="btn btn-primary btn-sm min-h-11">
            Filter
          </button>
          <Link href="/visits" className="btn btn-ghost btn-sm min-h-11">
            Clear
          </Link>
        </form>
      </header>

      <section aria-label="Today in figures" className="grid gap-2 [grid-template-columns:repeat(auto-fit,minmax(9rem,1fr))]">
        {[
          ["Visits", String(stats.visits)],
          ["In progress", String(stats.active)],
          ["Completed", String(stats.completed)],
          ["Left without being seen", String(stats.left)],
          ["Cancelled", String(stats.cancelled)],
          ["Median turnaround", mins(stats.medianTurnaroundMin)],
          ["Bottleneck", stats.bottleneck ? `${stats.bottleneck.label}, ${mins(stats.bottleneck.medianWaitMin)}` : "-"],
        ].map(([k, v]) => (
          <div key={k} className="rounded-md border border-line bg-surface px-3 py-2">
            <p className="text-[0.6875rem] font-medium uppercase tracking-[0.05em] text-muted">{k}</p>
            <p className="tabular text-[1.125rem] font-semibold leading-tight">{v}</p>
          </div>
        ))}
      </section>

      <section aria-labelledby="stage-h" className="card overflow-x-auto">
        <h2 id="stage-h" className="panel-head">
          Waiting time by stage
        </h2>
        <table className="table">
          <thead>
            <tr>
              <th className="px-3 py-2 text-left">Stage</th>
              <th className="px-3 py-2 text-right">Tickets</th>
              <th className="px-3 py-2 text-right">Waiting now</th>
              <th className="px-3 py-2 text-right">Median wait</th>
              <th className="px-3 py-2 text-right">90th percentile wait</th>
              <th className="px-3 py-2 text-right">Median service</th>
              <th className="px-3 py-2 text-right">Missed</th>
              <th className="px-3 py-2 text-right">Left</th>
            </tr>
          </thead>
          <tbody>
            {stats.stages.map((s) => (
              <tr key={s.stage} className="border-t border-line">
                <td className="px-3 py-1.5 font-medium">
                  <Link className="link" href={`/visits?stage=${s.stage}`}>
                    {s.label}
                  </Link>
                </td>
                <td className="tabular px-3 py-1.5 text-right">{s.tickets}</td>
                <td className="tabular px-3 py-1.5 text-right">{s.waitingNow}</td>
                <td className={`tabular px-3 py-1.5 text-right ${s.medianWaitMin !== null && s.medianWaitMin > s.targetMin ? "font-semibold text-danger-text" : ""}`}>{mins(s.medianWaitMin)}</td>
                <td className="tabular px-3 py-1.5 text-right">{mins(s.p90WaitMin)}</td>
                <td className="tabular px-3 py-1.5 text-right">{mins(s.medianServiceMin)}</td>
                <td className="tabular px-3 py-1.5 text-right">{s.missed}</td>
                <td className="tabular px-3 py-1.5 text-right">{s.left}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section aria-labelledby="visits-h" className="card overflow-x-auto">
        <h2 id="visits-h" className="panel-head justify-between">
          <span>Visits</span>
          <span className="tabular text-muted">{visits.length}</span>
        </h2>
        {visits.length === 0 ? (
          <p className="px-4 py-3 text-[0.875rem] text-muted">No visits match.</p>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th className="px-3 py-2 text-left">Ticket</th>
                <th className="px-3 py-2 text-left">Patient</th>
                <th className="px-3 py-2 text-left">Stage now</th>
                <th className="px-3 py-2 text-left">Where</th>
                <th className="px-3 py-2 text-left">Status</th>
                <th className="px-3 py-2 text-right">Time in stage</th>
                <th className="px-3 py-2 text-right">Total</th>
                <th className="px-3 py-2 text-left">Stage history</th>
              </tr>
            </thead>
            <tbody>
              {visits.map((v) => (
                <tr key={v.id} className="border-t border-line align-top" data-ticket={v.ticketLabel}>
                  <td className="tabular px-3 py-1.5 font-mono font-semibold">{v.ticketLabel}</td>
                  <td className="px-3 py-1.5">
                    <span className="block font-medium">{v.patient.displayName}</span>
                    <span className="block text-[0.75rem] text-muted">
                      MRN ..{v.patient.mrnTail}
                      {v.priority ? ` | Priority: ${PRIORITY_LABEL[v.priority]}` : ""}
                      {v.recallCount ? ` | not here x${v.recallCount}` : ""}
                    </span>
                  </td>
                  <td className="px-3 py-1.5">{v.stage === "done" ? "Done" : STAGE_LABEL[v.stage]}</td>
                  <td className="px-3 py-1.5">{v.status === "active" ? (v.room ?? "-") : "-"}</td>
                  <td className="px-3 py-1.5">
                    {STATUS_LABEL[v.status]}
                    {v.status === "active" && v.ticketStatus ? `, ${TICKET_LABEL[v.ticketStatus] ?? v.ticketStatus}` : ""}
                    {v.endReason && v.status !== "completed" ? <span className="block text-[0.75rem] text-muted">{v.endReason}</span> : null}
                  </td>
                  <td className="tabular px-3 py-1.5 text-right">{v.status === "active" ? mins(v.timeInStageMin) : "-"}</td>
                  <td className="tabular px-3 py-1.5 text-right">{mins(v.totalMin)}</td>
                  <td className="px-3 py-1.5">
                    <details>
                      <summary className="cursor-pointer text-[0.8125rem]">
                        {v.history.map((h) => STAGE_LABEL[h.stage]).join(" > ")}
                      </summary>
                      <ol className="mt-1 text-[0.75rem]">
                        {v.history.map((h) => (
                          <li key={h.ticketId} className="tabular">
                            {STAGE_LABEL[h.stage]} ({h.room ?? h.servicePoint}): arrived {fmtTime(h.arrivedAt)}, waited {mins(h.waitMin)}
                            {h.serviceMin !== null ? `, seen ${mins(h.serviceMin)}` : ""}, {TICKET_LABEL[h.status] ?? h.status}
                            {h.reason ? `. Reason: ${h.reason}` : ""}
                          </li>
                        ))}
                      </ol>
                    </details>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
