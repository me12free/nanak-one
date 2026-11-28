import type { StayEvent } from "@/lib/services/patientFlow";
import { fmtDateTime } from "@/components/format";

const LABEL: Record<StayEvent["kind"], string> = {
  arrival: "Arrival",
  admission: "Admission",
  move: "Bed move",
  order: "Order",
  result: "Result",
  discharge: "Discharge",
  followup_booked: "Follow-up booked",
  attended: "Attended",
};

export function StayTimeline({ events }: { events: StayEvent[] }) {
  if (events.length === 0) return null;
  return (
    <section aria-labelledby="stay-h" className="card p-4" data-testid="stay-timeline">
      <h2 id="stay-h" className="text-lg font-bold">Full stay</h2>
      <p className="text-sm text-muted">Arrival to follow-up, all on the same patient record.</p>
      <ol className="mt-3 flex flex-col gap-2">
        {events.map((e, i) => (
          <li key={i} className="flex gap-3 border-l-2 border-line pl-3">
            <span className="tabular w-36 flex-none text-xs text-muted">{fmtDateTime(e.at)}</span>
            <span className="min-w-0">
              <span className="block text-xs font-semibold uppercase tracking-wide text-subtle">{LABEL[e.kind]}</span>
              <span className="block text-sm font-semibold">{e.title}</span>
              {e.detail && <span className="block text-sm text-muted">{e.detail}</span>}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}
