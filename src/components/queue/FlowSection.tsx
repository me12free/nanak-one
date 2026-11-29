import type { FlowStats } from "@/lib/contracts";
import { ChartFrame, DataTable } from "@/components/charts/ChartFrame";
import { BarChart } from "@/components/charts/BarChart";

const m = (n: number | null) => (n === null ? "-" : `${Math.round(n * 10) / 10} min`);

/** "Flow and waiting times" for the monitoring page: per-stage waits, the bottleneck and the hour-of-day load. */
export function FlowSection({ f }: { f: FlowStats }) {
  const kpis: [string, string, string?][] = [
    ["Outpatient visits", String(f.visits)],
    ["Completed", String(f.completed)],
    ["Left without being seen", String(f.left), f.visits ? `${Math.round((f.left / f.visits) * 1000) / 10}% of visits` : undefined],
    ["Median turnaround", m(f.medianTurnaroundMin), "Registration to visit complete"],
    ["90th percentile turnaround", m(f.p90TurnaroundMin)],
    ["Bottleneck", f.bottleneck ? f.bottleneck.label : "-", f.bottleneck ? `Median wait ${m(f.bottleneck.medianWaitMin)}` : "Not enough data"],
  ];
  return (
    <div className="flex flex-col gap-3" data-testid="flow-times">
      <div className="grid gap-2 [grid-template-columns:repeat(auto-fit,minmax(10rem,1fr))]">
        {kpis.map(([label, value, note]) => (
          <div key={label} className="kpi" data-metric={`flow.${label}`}>
            <p className="text-[0.75rem] font-medium text-muted">{label}</p>
            <p className="kpi-value tabular">{value}</p>
            {note && <p className="text-[0.75rem] leading-snug text-subtle">{note}</p>}
          </div>
        ))}
      </div>
      <div className="grid min-w-0 gap-3 lg:grid-cols-2">
        <ChartFrame
          id="flow-wait"
          title="Median wait by stage"
          summary={f.bottleneck ? `${f.bottleneck.label} has the longest median wait, ${m(f.bottleneck.medianWaitMin)}.` : "No waits recorded yet."}
          chart={<BarChart unit=" min" rows={f.stages.map((s) => ({ label: s.label, value: s.medianWaitMin ?? 0, sub: `90th percentile ${m(s.p90WaitMin)}`, emphasis: s.stage === f.bottleneck?.stage }))} />}
          table={
            <DataTable
              caption="Waiting and service time by stage"
              head={["Stage", "Tickets", "Median wait", "90th pct wait", "Median service", "Missed", "Left"]}
              rows={f.stages.map((s) => [s.label, s.tickets, m(s.medianWaitMin), m(s.p90WaitMin), m(s.medianServiceMin), s.missed, s.left])}
            />
          }
        />
        <ChartFrame
          id="flow-hour"
          title="Arrivals at each stage by hour"
          summary={(() => {
            const peak = [...f.byHour].sort((a, b) => b.arrivals - a.arrivals)[0];
            return peak && peak.arrivals > 0 ? `Busiest hour: ${String(peak.hour).padStart(2, "0")}:00 with ${peak.arrivals} arrivals.` : "No arrivals recorded yet.";
          })()}
          chart={<BarChart rows={f.byHour.map((h) => ({ label: `${String(h.hour).padStart(2, "0")}:00`, value: h.arrivals }))} />}
          table={<DataTable caption="Stage arrivals by hour of day" head={["Hour", "Arrivals"]} rows={f.byHour.map((h) => [`${String(h.hour).padStart(2, "0")}:00`, h.arrivals])} />}
        />
      </div>
      <p className="text-[0.75rem] text-subtle">
        Wait: arrival at a stage to the first call. Service: identity confirmed to done. Turnaround: start of the visit to completion. Counts only, no patient names.
      </p>
    </div>
  );
}
