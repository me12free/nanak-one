import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { can } from "@/lib/contracts";
import { getQueue } from "@/lib/services/queues";
import { QueueCaller } from "@/components/queue/QueueCaller";
import { ExpectedToday } from "@/components/flow/ExpectedToday";
import { expectedToday } from "@/lib/services/patientFlow";
import { ForbiddenPanel } from "@/components/ui/States";
import { PageHeader } from "@/components/ui/PageHeader";
import { load, requirePermission } from "../../_server/page";
import { servicePointName } from "../points";

export const metadata: Metadata = { title: "Queue" };

export default async function QueuePage({ params }: { params: Promise<{ servicePoint: string }> }) {
  const raw = (await params).servicePoint;
  if (!/^[A-Za-z0-9-]{2,20}$/.test(raw)) notFound();
  const sp = raw.toUpperCase();
  const { session } = await requirePermission("queue.call");
  const res = await load(() => getQueue(session, sp));
  if (!res.ok) return <ForbiddenPanel />;
  const expected = await load(() => expectedToday(session, sp));
  return (
    <>
      <PageHeader
        title={servicePointName(sp)}
        crumbs={[{ label: "Front desk" }, { label: "Call patients", href: "/queues" }, { label: sp }]}
        actions={
          <a href={`/display/${sp}`} target="_blank" rel="noopener" className="btn btn-secondary btn-sm">
            Open waiting room display
          </a>
        }
        meta={
          <>
            <span className="font-mono text-[0.75rem]">{sp}</span>
            <span className="tabular">{res.data.waiting.length} waiting</span>
          </>
        }
      />
      {expected.ok && <ExpectedToday servicePoint={sp} items={expected.data} />}
      <QueueCaller view={res.data} canVerify={can(session.role, "identity.verify")} pointName={servicePointName(sp)} />
    </>
  );
}
