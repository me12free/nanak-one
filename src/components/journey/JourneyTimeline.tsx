import Link from "next/link";
import { fmtTime } from "@/components/format";
import { IconAlertTriangle, IconBed, IconFile, IconFlask, IconImage, IconPill, IconQueue, IconShield, IconUser, IconUsers } from "@/components/icons";

export interface JourneyEvent {
  id: string;
  touchpoint: string;
  at: string;
  title: string;
  detail?: string | null;
  sourceRecordId?: string | null;
  staff?: string | null;
  flags: { id: string; severity: string; message: string }[];
}

const TOUCH: Record<string, { label: string; Icon: typeof IconUser }> = {
  registration: { label: "Registration", Icon: IconUser },
  queue: { label: "Queue", Icon: IconQueue },
  triage: { label: "Triage", Icon: IconUsers },
  consultation: { label: "Consultation", Icon: IconFile },
  lab: { label: "Lab", Icon: IconFlask },
  pharmacy: { label: "Pharmacy", Icon: IconPill },
  imaging: { label: "Imaging", Icon: IconImage },
  ward: { label: "Ward", Icon: IconBed },
  identity: { label: "Identity check", Icon: IconShield },
  order: { label: "Order", Icon: IconPill },
};

export function JourneyTimeline({ events, recordHref }: { events: JourneyEvent[]; recordHref: (id: string) => string }) {
  return (
    <ol className="relative flex flex-col">
      {events.map((e, i) => {
        const t = TOUCH[e.touchpoint] ?? { label: e.touchpoint, Icon: IconFile };
        const flagged = e.flags.length > 0;
        const high = e.flags.some((f) => f.severity === "high" || f.severity === "hard_stop" || f.severity === "block");
        const last = i === events.length - 1;
        return (
          <li key={e.id} className="relative grid grid-cols-[3.25rem_minmax(0,1fr)] gap-3 pb-2 md:grid-cols-[4rem_2.25rem_minmax(0,1fr)]">
            <time dateTime={e.at} className="tabular pt-2.5 text-right text-[0.8125rem] font-medium text-muted">
              {fmtTime(e.at)}
            </time>
            <span className="relative hidden justify-center md:flex" aria-hidden="true">
              {!last && <span className="absolute bottom-[-0.5rem] top-10 w-px bg-[var(--border-strong)] opacity-40" />}
              <span
                className={`relative z-[1] mt-1 grid size-8 place-items-center rounded-full border ${high ? "border-danger bg-danger-bg text-danger" : flagged ? "border-warn-edge bg-warn-bg text-warn-text" : "border-primary/40 bg-primary-tint text-primary"}`}
              >
                <t.Icon size={15} />
              </span>
            </span>
            <div className={`card min-w-0 px-4 py-2.5 transition-shadow duration-150 hover:shadow-e2 ${high ? "danger-edge border-danger/50 pl-5" : flagged ? "border-warn-edge/70" : ""}`}>
              <div className="md:flex md:items-start md:gap-4">
                <div className="min-w-0 flex-1">
                  <p className="eyebrow flex items-center gap-2">
                    <t.Icon size={14} className="md:hidden" />
                    {t.label}
                  </p>
                  <p className="mt-0.5 font-medium">{e.title}</p>
                  {e.detail && <p className="text-[0.8125rem] text-muted">{e.detail}</p>}
                </div>
                <p className="mt-1 flex flex-none flex-wrap items-center gap-x-3 gap-y-1 text-[0.75rem] text-subtle md:mt-0 md:justify-end md:pt-0.5">
                  {e.staff && <span>{e.staff}</span>}
                  {e.sourceRecordId && (
                    <Link href={recordHref(e.sourceRecordId)} scroll={false} className="link">
                      Open record
                    </Link>
                  )}
                </p>
              </div>
              {flagged && (
                <ul className="mt-2 flex flex-col gap-1.5">
                  {e.flags.map((f) => (
                    <li
                      key={f.id}
                      className={`flex gap-2 rounded-md px-3 py-2 text-[0.8125rem] ${high ? "bg-danger-bg text-danger-text" : "bg-warn-bg text-warn-text"}`}
                    >
                      <IconAlertTriangle size={15} className="mt-0.5 flex-none" />
                      <span>{f.message}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
