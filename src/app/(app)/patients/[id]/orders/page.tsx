import type { Metadata } from "next";
import { can, orderActPermission } from "@/lib/contracts";
import { listOrders } from "@/lib/services/orders";
import { PatientIdentityHeader } from "@/components/patient/PatientIdentityHeader";
import { PatientTabs } from "@/components/patient/PatientTabs";
import { OrderRow } from "@/components/orders/OrderRow";
import { KIND_LABEL } from "@/components/orders/orderText";
import { EmptyState, ForbiddenPanel } from "@/components/ui/States";
import { load, requirePermission } from "../../../_server/page";
import { gateOn428, loadPatientOrGate, tabsFor } from "../../../_server/patient";
import { one, parseEntry, type SP } from "../../../_server/params";

export const metadata: Metadata = { title: "Orders" };

export default async function PatientOrdersPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SP> }) {
  const { id } = await params;
  const sp = await searchParams;
  const { session } = await requirePermission("order.view");
  const entry = parseEntry(one(sp, "entry"));
  const here = `/patients/${id}/orders`;
  const patient = await loadPatientOrGate(session, id, entry, here);
  if (!patient) return <ForbiddenPanel />;
  const orders = await load(() => listOrders(session, { patientId: id, status: "due" }));
  if (!orders.ok) {
    gateOn428(orders.code, id, here, entry);
    return <ForbiddenPanel />;
  }
  const now = new Date();
  const overdue = orders.data.filter((o) => o.dueAt && new Date(o.dueAt).getTime() < now.getTime()).length;
  const kinds = (["medication", "lab", "imaging"] as const).map((k) => [k, orders.data.filter((o) => o.kind === k).length] as const).filter(([, n]) => n > 0);
  return (
    <div className="flex flex-col gap-4">
      <PatientIdentityHeader patient={patient} />
      <PatientTabs patientId={id} active="orders" show={tabsFor(session)} dueCount={orders.data.length} />
      <div className="flex flex-col gap-3 lg:grid lg:grid-cols-[minmax(0,1fr)_300px] lg:items-start lg:gap-5">
        <div className="min-w-0">
          <h2 className="sr-only">Due orders</h2>
          {orders.data.length === 0 ? (
            <EmptyState title="No orders due for this patient." />
          ) : (
            <ul className="card divide-y divide-[var(--border)] overflow-hidden">
              {orders.data.map((o) => (
                <OrderRow key={o.id} order={o} now={now} canAct={can(session.role, orderActPermission(o.kind))} />
              ))}
            </ul>
          )}
        </div>
        <aside aria-label="Orders due" className="card overflow-hidden">
          <dl className="grid grid-cols-2 gap-px border-b border-line bg-[var(--border)]">
            <div className="bg-surface px-4 py-2.5">
              <dt className="text-[0.75rem] font-medium text-muted">Due</dt>
              <dd className="tabular text-[1.25rem] font-semibold leading-tight">{orders.data.length}</dd>
            </div>
            <div className="bg-surface px-4 py-2.5">
              <dt className="text-[0.75rem] font-medium text-muted">Overdue</dt>
              <dd className={`tabular text-[1.25rem] font-semibold leading-tight ${overdue > 0 ? "text-danger" : ""}`}>{overdue}</dd>
            </div>
          </dl>
          {kinds.length > 0 && (
            <ul className="flex flex-wrap gap-1.5 border-b border-line px-4 py-2.5">
              {kinds.map(([k, n]) => (
                <li key={k} className="chip bg-surface-2 text-muted">
                  {KIND_LABEL[k]}: <span className="tabular font-semibold text-text">{n}</span>
                </li>
              ))}
            </ul>
          )}
          <p className="px-4 py-3 text-sm text-muted">Before each order is acted on, the patient&apos;s identity is checked and the order is checked against the confirmed records.</p>
        </aside>
      </div>
    </div>
  );
}
