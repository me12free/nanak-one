"use client";

import { useRouter } from "next/navigation";
import { WristbandScanner } from "@/components/scan/WristbandScanner";
import { IconUser } from "@/components/icons";

export function ChoosePresentPatient({
  orderId,
  context,
  orderPatient,
}: {
  orderId: string;
  context: string;
  orderPatient: { id: string; displayName: string; bedLabel: string | null; mrnTail: string } | null;
}) {
  const router = useRouter();
  const go = (pid: string) => {
    const next = `/orders/${orderId}/act?p=${pid}`;
    router.push(`/patients/${pid}/verify?context=${context}&entry=order_list&orderId=${orderId}&next=${encodeURIComponent(next)}`);
  };
  return (
    <div className="grid gap-4 md:grid-cols-2 md:items-start">
      <section className="card p-4 md:p-5" aria-labelledby="scan-h">
        <h2 id="scan-h" className="text-lg font-bold">
          Scan the wristband of the patient in front of you
        </h2>
        <p className="mb-4 mt-1 text-[0.9375rem] text-muted">Recommended at the bedside.</p>
        <WristbandScanner onPatient={go} autoFocus={false} compact />
      </section>
      {orderPatient && (
        <section className="card p-4 md:p-5" aria-labelledby="chart-h">
          <h2 id="chart-h" className="text-lg font-bold">
            Or check the patient on the order
          </h2>
          <p className="mt-1 text-[0.9375rem] text-muted">Use when there is no wristband to scan.</p>
          <button type="button" onClick={() => go(orderPatient.id)} className="btn btn-secondary btn-block mt-4 h-auto min-h-14 justify-start py-2 text-left">
            <IconUser size={20} />
            <span>
              <span className="block">{orderPatient.displayName}</span>
              <span className="tabular block text-sm font-normal text-muted">
                {orderPatient.bedLabel ? `Bed ${orderPatient.bedLabel} | ` : ""}MRN ..{orderPatient.mrnTail}
              </span>
            </span>
          </button>
        </section>
      )}
    </div>
  );
}
