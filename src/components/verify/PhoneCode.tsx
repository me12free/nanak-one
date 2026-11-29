"use client";

import { useEffect, useId, useState } from "react";
import type { PhoneCodeSentOutput, SmsOutboxOutput } from "@/lib/contracts";
import { api } from "@/components/api";
import { Dialog } from "@/components/ui/Dialog";
import { fmtTime } from "@/components/format";
import { IconAlertTriangle, IconCheck, IconClock } from "@/components/icons";

/** Staff press Send; the server picks the phone on file. The patient or guardian reads the code out and staff type it. */
export function PhoneCodeField({ patientId, code, onCode }: { patientId: string; code: string; onCode: (v: string) => void }) {
  const id = useId();
  const [sent, setSent] = useState<PhoneCodeSentOutput | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [outboxOpen, setOutboxOpen] = useState(false);

  async function send() {
    setBusy(true);
    setError(null);
    const res = await api<PhoneCodeSentOutput>(`/api/patients/${patientId}/phone-code`, { method: "POST" });
    setBusy(false);
    if (res.ok) {
      setSent(res.data);
      onCode("");
    } else setError(res.message);
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className={sent ? "btn btn-secondary" : "btn btn-primary"} onClick={() => void send()} disabled={busy}>
          {busy ? "Sending" : sent ? "Send a new code" : "Send code"}
        </button>
        {sent?.demoOutbox && (
          <button type="button" className="btn btn-ghost" onClick={() => setOutboxOpen(true)}>
            Open SMS outbox (demo)
          </button>
        )}
      </div>
      {sent && (
        <p role="status" className="flex items-start gap-2 rounded-lg bg-success-bg px-3 py-2.5 text-[0.9375rem] text-success-text">
          <IconCheck size={18} className="mt-0.5 flex-none" />
          <span>
            Code sent to the {sent.recipient === "guardian" ? "parent or guardian's" : "patient's"} phone on file, <span className="tabular font-semibold">{sent.sentTo}</span>.
            <span className="mt-0.5 flex items-center gap-1 text-sm">
              <IconClock size={14} /> Expires at {fmtTime(sent.expiresAt)}. Three tries, then send a new code.
            </span>
          </span>
        </p>
      )}
      {error && (
        <p role="alert" className="flex items-start gap-2 rounded-lg border border-warn-edge bg-warn-bg px-3 py-2.5 text-[0.9375rem] text-warn-text">
          <IconAlertTriangle size={18} className="mt-0.5 flex-none" />
          {error}
        </p>
      )}
      <div>
        <label htmlFor={id} className="label">
          Code, as read out
        </label>
        <input
          id={id}
          className="input tabular max-w-[12rem] text-lg tracking-[0.3em]"
          inputMode="numeric"
          maxLength={6}
          value={code}
          onChange={(e) => onCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
          disabled={!sent}
          autoComplete="off"
        />
        <p className="hint mt-1.5">Never type a number the patient gives you: the code only goes to the phone already on file.</p>
      </div>
      {sent?.demoOutbox && <SmsOutbox open={outboxOpen} onClose={() => setOutboxOpen(false)} />}
    </div>
  );
}

export function SmsOutbox({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [data, setData] = useState<SmsOutboxOutput | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let live = true;
    void api<SmsOutboxOutput>("/api/sms-outbox").then((res) => {
      if (!live) return;
      if (res.ok) setData(res.data);
      else setError(res.message);
    });
    return () => {
      live = false;
    };
  }, [open]);

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="SMS outbox (demo)"
      description="Demo only. On this closed network, messages show here instead of going to a phone. A live deployment sends them by SMS."
      footer={
        <button type="button" className="btn btn-secondary" onClick={onClose}>
          Close
        </button>
      }
    >
      {error && <p role="alert" className="field-error">{error}</p>}
      {!data && !error && <p className="text-muted">Loading</p>}
      {data && data.messages.length === 0 && <p className="text-muted">No messages in the last 15 minutes.</p>}
      {data && data.messages.length > 0 && (
        <ul className="flex flex-col gap-2" aria-label="Recent messages">
          {data.messages.map((m) => (
            <li key={m.id} className="rounded-xl border border-line bg-surface-2 p-3">
              <p className="flex items-center justify-between gap-2 text-xs text-muted">
                <span className="tabular">To {m.toMasked}</span>
                <span className="tabular">{fmtTime(m.createdAt)}</span>
              </p>
              <p className="mt-1 text-[0.9375rem]">{m.body}</p>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}
