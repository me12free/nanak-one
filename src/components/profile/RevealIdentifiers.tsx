"use client";

import { useId, useState } from "react";
import { api } from "@/components/api";

interface Revealed {
  phone: string | null;
  nationalId: string | null;
  shaNumber: string | null;
}

export function RevealIdentifiers({ patientId }: { patientId: string }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [data, setData] = useState<Revealed | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (data) {
    return (
      <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 text-sm" data-testid="revealed">
        <dt className="text-muted">Phone</dt>
        <dd className="tabular">{data.phone ?? "Not recorded"}</dd>
        <dt className="text-muted">National ID</dt>
        <dd className="tabular">{data.nationalId ?? "Not recorded"}</dd>
        <dt className="text-muted">SHA number</dt>
        <dd className="tabular">{data.shaNumber ?? "Not recorded"}</dd>
      </dl>
    );
  }
  if (!open) {
    return (
      <button type="button" className="btn btn-ghost btn-sm mt-1" onClick={() => setOpen(true)}>
        Show full numbers
      </button>
    );
  }
  return (
    <form
      className="mt-2 flex flex-wrap items-end gap-2"
      onSubmit={async (e) => {
        e.preventDefault();
        const r = await api<Revealed>(`/api/patients/${patientId}/reveal-identifiers`, { body: { reason } });
        if (r.ok) setData(r.data);
        else setError(r.message);
      }}
    >
      <label htmlFor={id} className="flex min-w-0 flex-1 flex-col gap-1 text-sm font-medium">
        Reason
        <input id={id} className="input" required minLength={5} maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      <button type="submit" className="btn btn-secondary btn-sm min-h-11">Show</button>
      {error && <p role="alert" className="w-full text-sm text-alert-text">{error}</p>}
    </form>
  );
}
