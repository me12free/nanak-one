import type { Metadata } from "next";
import { can, orderActPermission } from "@/lib/contracts";
import { listOrders } from "@/lib/services/orders";
import { PatientIdentityHeader } from "@/components/patient/PatientIdentityHeader";
import { PatientTabs } from "@/components/patient/PatientTabs";
import { OrderRow } from "@/components/orders/OrderRow";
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
  return (
    <div className="flex flex-col gap-4">
      <PatientIdentityHeader patient={patient} />
      <PatientTabs patientId={id} active="orders" show={tabsFor(session)} dueCount={orders.data.length} />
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
      <p className="text-sm text-muted">Before each order is acted on, the patient&apos;s identity is checked and the order is checked against the confirmed records.</p>
    </div>
  );
}
