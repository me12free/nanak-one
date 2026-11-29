"use client";

import { useState } from "react";
import type { VisitPassSentOutput } from "@/lib/contracts";
import { api } from "@/components/api";
import { SmsOutbox } from "@/components/verify/PhoneCode";
import { IconCheck } from "@/components/icons";

/** Sends the patient a signed visit pass by SMS to the phone on file. The pass finds the visit; it never proves identity. */
export function SendVisitPass({ visitId, compact = false }: { visitId: string; compact?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<VisitPassSentOutput | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [outbox, setOutbox] = useState(false);

  async function send() {
    setBusy(true);
    setError(null);
    const res = await api<VisitPassSentOutput>(`/api/visits/${visitId}/pass`, { method: "POST" });
    setBusy(false);
    if (res.ok) setSent(res.data);
    else setError(res.message);
  }

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={`btn btn-secondary ${compact ? "btn-sm" : ""}`} disabled={busy} onClick={() => void send()}>
          {busy ? "Sending" : sent ? "Send the visit pass again" : "Send visit pass"}
        </button>
        {sent?.demoOutbox && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOutbox(true)}>
            Open SMS outbox (demo)
          </button>
        )}
      </div>
      {sent && (
        <p role="status" className="flex items-center gap-1.5 text-sm text-success-text">
          <IconCheck size={16} />
          Pass for ticket {sent.ticketLabel} sent to the {sent.recipient === "guardian" ? "guardian's" : "patient's"} phone on file, <span className="tabular">{sent.sentTo}</span>.
        </p>
      )}
      {error && (
        <p role="alert" className="field-error">
          {error}
        </p>
      )}
      {sent?.demoOutbox && <SmsOutbox open={outbox} onClose={() => setOutbox(false)} />}
    </div>
  );
}
