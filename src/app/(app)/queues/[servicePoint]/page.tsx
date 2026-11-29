import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { can } from "@/lib/contracts";
import { getQueue } from "@/lib/services/queues";
import { QueueCaller } from "@/components/queue/QueueCaller";
import { DisplayModeSelect } from "@/components/queue/DisplayModeSelect";
import { ExpectedToday } from "@/components/flow/ExpectedToday";
import { expectedToday } from "@/lib/services/patientFlow";
import { ForbiddenPanel } from "@/components/ui/States";
import { STAGE_LABEL } from "@/lib/flow/opd";
import { load, requirePermission } from "../../_server/page";
import { servicePointName } from "../points";

export const metadata: Metadata = { title: "Outpatient queue" };

type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function QueuePage({ params, searchParams }: { params: Promise<{ servicePoint: string }>; searchParams: Promise<SP> }) {
  const raw = (await params).servicePoint;
  if (!/^[A-Za-z0-9-]{2,20}$/.test(raw)) notFound();
  const sp = raw.toUpperCase();
  const q = await searchParams;
  const { session } = await requirePermission("queue.call");
  const res = await load(() => getQueue(session, sp));
  if (!res.ok) return <ForbiddenPanel />;
  const view = res.data;
  const expected = view.stage ? null : await load(() => expectedToday(session, sp));
  const ticket = one(q.ticket);
  const v = one(q.v);
  const arrived = ticket && v && UUID.test(ticket) && UUID.test(v) ? { ticketId: ticket, verificationEventId: v } : null;
  const flowPoints = view.points.filter((p) => p.stage);
  const otherPoints = view.points.filter((p) => !p.stage);
  const canSetDisplay = session.role === "records_clerk";
  return (
    <>
      <header className="mb-3 flex flex-col gap-2 border-b border-line pb-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="eyebrow">{view.stage ? `Outpatient visit, stage: ${STAGE_LABEL[view.stage]}` : "Outpatient queue"}</p>
            <h1 className="text-[1.375rem] font-semibold leading-tight">{view.name === sp ? servicePointName(sp) : view.room && view.room !== view.name ? `${view.name}, ${view.room}` : view.name}</h1>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {canSetDisplay && <DisplayModeSelect servicePoint={sp} mode={view.displayMode} />}
            <Link href="/visits" className="btn btn-secondary btn-sm min-h-11">
              Visit tracker
            </Link>
            <a href={`/display/${sp}`} target="_blank" rel="noopener" className="btn btn-secondary btn-sm min-h-11">
              Waiting room display
            </a>
            {view.stage && (
              <a href="/display/OPD" target="_blank" rel="noopener" className="btn btn-ghost btn-sm min-h-11">
                All OPD display
              </a>
            )}
          </div>
        </div>
        <nav aria-label="Stage queues" className="-mx-1 flex flex-wrap gap-1">
          {flowPoints.map((p) => (
            <Link
              key={p.code}
              href={`/queues/${p.code}`}
              aria-current={p.code === sp ? "page" : undefined}
              className={`inline-flex min-h-10 items-center gap-1.5 rounded-md border px-2.5 text-[0.8125rem] font-medium ${p.code === sp ? "border-primary bg-primary-tint text-primary" : "border-line bg-surface hover:border-line-strong"}`}
            >
              {p.stage === "consultation" ? (p.room ?? p.name) : STAGE_LABEL[p.stage!]}
              <span className="tabular rounded-full bg-surface-3 px-1.5 text-[0.6875rem] text-muted">{p.waiting}</span>
              {p.paused && <span className="text-[0.6875rem] text-warn-text">paused</span>}
            </Link>
          ))}
          {otherPoints.length > 0 && <span className="mx-1 self-center text-subtle" aria-hidden="true">|</span>}
          {otherPoints.map((p) => (
            <Link
              key={p.code}
              href={`/queues/${p.code}`}
              aria-current={p.code === sp ? "page" : undefined}
              className={`inline-flex min-h-10 items-center gap-1.5 rounded-md border px-2.5 text-[0.8125rem] ${p.code === sp ? "border-primary bg-primary-tint text-primary" : "border-line bg-surface text-muted hover:border-line-strong"}`}
            >
              {p.name}
              <span className="tabular rounded-full bg-surface-3 px-1.5 text-[0.6875rem]">{p.waiting}</span>
            </Link>
          ))}
        </nav>
      </header>
      {expected?.ok && <ExpectedToday servicePoint={sp} items={expected.data} />}
      <QueueCaller view={view} canVerify={can(session.role, "identity.verify")} arrived={arrived} />
    </>
  );
}
