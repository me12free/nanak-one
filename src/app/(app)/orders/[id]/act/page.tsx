import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { can, orderActPermission } from "@/lib/contracts";
import { getOrder } from "@/lib/services/orders";
import { getPatient } from "@/lib/services/patients";
import { OrderActFlow } from "@/components/orders/OrderActFlow";
import { ChoosePresentPatient } from "@/components/orders/ChoosePresentPatient";
import { KIND_CONTEXT, KIND_LABEL, KIND_VERB, orderLine } from "@/components/orders/orderText";
import { Banner } from "@/components/ui/Banner";
import { ForbiddenPanel } from "@/components/ui/States";
import { fmtDateTime } from "@/components/format";
import { IconChevronLeft, IconFlask, IconImage, IconPill } from "@/components/icons";
import { aiOn, load, requirePermission } from "../../../_server/page";
import { one, uuidOrUndefined, type SP } from "../../../_server/params";

export const metadata: Metadata = { title: "Act on order" };

export default async function OrderActPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SP> }) {
  const { id } = await params;
  const sp = await searchParams;
  const { session } = await requirePermission("order.view");
  const res = await load(() => getOrder(session, id));
  if (!res.ok) return <ForbiddenPanel />;
  const order = res.data;
  if (!can(session.role, orderActPermission(order.kind))) return <ForbiddenPanel backHref={order.patient ? `/patients/${order.patient.id}/orders` : "/"} />;

  const presentId = uuidOrUndefined(one(sp, "p"));
  const verificationEventId = uuidOrUndefined(one(sp, "v"));
  const context = KIND_CONTEXT[order.kind];
  const Icon = order.kind === "medication" ? IconPill : order.kind === "lab" ? IconFlask : IconImage;

  if (presentId && !verificationEventId) {
    const next = `/orders/${id}/act?p=${presentId}`;
    redirect(`/patients/${presentId}/verify?context=${context}&entry=order_list&orderId=${id}&next=${encodeURIComponent(next)}`);
  }

  let body: React.ReactNode;
  if (order.status !== "active") {
    body = <Banner tone="info" title={`This order is ${order.status}.`}>There is nothing to do.</Banner>;
  } else if (order.identityUnresolved || !order.patient) {
    body = (
      <Banner tone="danger" role="alert" title="Stop. This order has no confirmed patient.">
        It cannot be acted on until the records office confirms who it belongs to.
      </Banner>
    );
  } else if (!presentId || !verificationEventId) {
    body = <ChoosePresentPatient orderId={id} context={context} orderPatient={order.patient} />;
  } else {
    const present = await load(() => getPatient(session, presentId, { entry: "order_list" }));
    if (!present.ok) return <ForbiddenPanel />;
    const p = present.data;
    body = (
      <OrderActFlow
        order={order}
        present={{ id: p.id, displayName: p.displayName, bedLabel: p.admission?.bedLabel ?? null, mrnTail: p.mrn.slice(-4) }}
        verificationEventId={verificationEventId}
        canOverride={can(session.role, "watchdog.override")}
        aiEnabled={aiOn() && can(session.role, "ai.explain")}
      />
    );
  }

  return (
    <div className="mx-auto max-w-4xl">
      <Link href={order.patient ? `/patients/${order.patient.id}/orders` : "/"} className="mb-2 inline-flex min-h-9 items-center gap-1 rounded-md text-[0.8125rem] text-muted hover:text-text">
        <IconChevronLeft size={16} />
        Orders
      </Link>
      <p className="eyebrow">
        {KIND_VERB[order.kind]}: {KIND_LABEL[order.kind].toLowerCase()}
      </p>
      <h1 className="mt-1 text-[1.5rem] leading-tight md:text-[1.75rem]">{orderLine(order)}</h1>
      <div className="mb-5 mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-line pb-4 text-[0.8125rem] text-muted">
        <span className="inline-flex items-center gap-1.5">
          <Icon size={15} />
          On the chart of <span className="font-semibold text-text">{order.patient ? order.patient.displayName : "no confirmed patient"}</span>
          {order.patient?.bedLabel ? `, bed ${order.patient.bedLabel}` : ""}
        </span>
        {order.dueAt && <span className="tabular">Due {fmtDateTime(order.dueAt)}</span>}
        {order.orderedByName && <span>Ordered by {order.orderedByName}</span>}
      </div>
      {body}
      {order.indicationText && <p className="mt-4 text-sm text-muted">Reason on the order: {order.indicationText}</p>}
    </div>
  );
}
