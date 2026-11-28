"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/components/api";

export interface ExpectedItem {
  appointmentId: string;
  patientId: string;
  displayName: string;
  reason: string;
  status: "booked" | "arrived" | "missed";
}

export function ExpectedToday({ servicePoint, items }: { servicePoint: string; items: ExpectedItem[] }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  if (items.length === 0) return null;
  async function arrive(it: ExpectedItem) {
    setBusy(it.appointmentId);
    setError(null);
    const r = await api(`/api/queues/${encodeURIComponent(servicePoint)}/tickets`, { body: { patientId: it.patientId } });
    setBusy(null);
    if (!r.ok) return setError(r.message);
    router.refresh();
  }
  return (
    <section aria-labelledby="expected-h" className="card mb-4 p-4" data-testid="expected-today">
      <h2 id="expected-h" className="text-base font-bold">Expected today</h2>
      <p className="text-sm text-muted">Follow-up appointments. Checking in uses the existing record, so no new registration is needed.</p>
      <ul className="mt-2 divide-y divide-line">
        {items.map((it) => (
          <li key={it.appointmentId} className="flex items-center gap-2 py-2">
            <span className="min-w-0 flex-1">
              <span className="block truncate font-semibold">{it.displayName}</span>
              <span className="block text-sm text-muted">{it.reason}</span>
            </span>
            {it.status === "booked" ? (
              <button type="button" className="btn btn-secondary btn-sm min-h-11" disabled={busy === it.appointmentId} onClick={() => void arrive(it)}>
                Arrived: add to queue
              </button>
            ) : (
              <span className="chip bg-surface-2 text-muted">{it.status === "arrived" ? "Arrived" : "Missed"}</span>
            )}
          </li>
        ))}
      </ul>
      {error && <p role="alert" className="mt-2 text-sm text-alert-text">{error}</p>}
    </section>
  );
}
