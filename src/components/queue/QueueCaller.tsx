"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import type { CallNextOutput, PatientSearchItem, QueueTicket, QueueView } from "@/lib/contracts";
import { api } from "@/components/api";
import { useToast } from "@/components/ui/Toast";
import { NameAlertBadge } from "@/components/patient/NameAlertBadge";
import { PatientPhoto } from "@/components/patient/PatientPhoto";
import { fmtRelative } from "@/components/format";
import { IconAlertTriangle, IconQueue, IconSearch, IconShield } from "@/components/icons";

function firstName(displayName: string): string {
  const given = displayName.split(",")[1]?.trim() ?? displayName;
  return given.split(/\s+/)[0] ?? given;
}

export function QueueCaller({ view, canVerify, pointName }: { view: QueueView; canVerify: boolean; pointName?: string }) {
  const router = useRouter();
  const toast = useToast();
  const [call, setCall] = useState<CallNextOutput | null>(null);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => new Date());
  const callRef = useRef<HTMLDivElement>(null);
  const verifyRef = useRef<HTMLAnchorElement>(null);
  const sp = view.servicePoint;

  useEffect(() => {
    const t = setInterval(() => {
      setNow(new Date());
      router.refresh();
    }, 15000);
    return () => clearInterval(t);
  }, [router]);

  useEffect(() => {
    if (call) (verifyRef.current ?? callRef.current)?.focus();
  }, [call]);

  const callNextRef = useRef<() => void>(() => {});
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "n" || e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
      e.preventDefault();
      callNextRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  async function callNext() {
    setBusy(true);
    const res = await api<CallNextOutput>(`/api/queues/${encodeURIComponent(sp)}/call-next`, { body: {} });
    setBusy(false);
    if (!res.ok) {
      toast.push({ tone: "error", message: res.message });
      return;
    }
    if (!res.data.ticket) {
      toast.push({ tone: "info", message: "Nobody is waiting." });
      return;
    }
    setCall(res.data);
    router.refresh();
  }

  async function close(t: QueueTicket, as: "served" | "no-show") {
    setBusy(true);
    const res = await api(`/api/queue-tickets/${t.id}/${as}`, { body: {} });
    setBusy(false);
    if (res.ok) {
      toast.push({ tone: "success", message: as === "served" ? `Ticket ${t.ticketNo} served.` : `Ticket ${t.ticketNo} marked as no show.` });
      if (call?.ticket?.id === t.id) setCall(null);
      router.refresh();
    } else toast.push({ tone: "error", message: res.message });
  }

  const similarCount = view.waiting.filter((w) => w.similarNameWaiting).length;
  const current = call?.ticket ?? null;
  callNextRef.current = () => {
    if (!busy && view.waiting.length > 0) void callNext();
  };

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] lg:items-start">
      <div className="flex flex-col gap-4">
        <button
          type="button"
          className="btn btn-primary min-h-16 rounded-lg text-lg md:min-h-[72px] md:text-xl"
          disabled={busy || view.waiting.length === 0}
          onClick={() => void callNext()}
        >
          <IconQueue size={26} />
          {view.waiting.length === 0 ? "Nobody waiting" : "Call next"}
          {view.waiting.length > 0 && (
            <kbd aria-hidden="true" className="ml-1 hidden rounded border border-white/40 px-1.5 font-mono text-[0.75rem] font-medium md:inline-block">
              N
            </kbd>
          )}
        </button>

        {current && call && (
          <div ref={callRef} tabIndex={-1} className="enter-up card overflow-hidden outline-none focus-visible:shadow-none" role="status" aria-live="polite">
            {call.similarWaiting.length > 0 && (
              <div className="alert-edge border-b border-alert-edge bg-alert-bg p-4 pl-6 text-alert-text">
                <p className="flex items-center gap-2 text-lg font-bold">
                  <IconAlertTriangle size={24} />
                  {call.similarWaiting.length + 1} patients with similar names are waiting.
                </p>
                <p className="mt-1 font-semibold">Call by full name and year of birth, then check identity at the desk.</p>
                <ul className="mt-2 flex flex-wrap gap-1.5">
                  {call.similarWaiting.map((s) => (
                    <li key={s.ticketId} className="chip border border-alert-edge bg-surface text-text">
                      Ticket {s.ticketNo}: {s.displayName}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <div className="p-5">
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <p className="eyebrow">Now calling</p>
                  <p className="tabular mt-1 font-heading text-5xl font-bold leading-none md:text-6xl">{current.ticketLabel || current.ticketNo}</p>
                  <p className="mt-3 text-[1.125rem] font-medium leading-snug">
                    Announce: &ldquo;Ticket {current.ticketLabel || current.ticketNo}, {pointName ?? sp}&rdquo;
                  </p>
                  <p className="text-[0.875rem] text-muted">
                    Kiswahili: &ldquo;Tiketi {current.ticketLabel || current.ticketNo}, {pointName ?? sp}&rdquo;
                  </p>
                </div>
                <div className="flex flex-none flex-col items-center gap-1">
                  <PatientPhoto patientId={current.patient.id} hasPhoto bedLabel={current.ticketLabel} size={72} alt={`Photo on file for ${current.patient.displayName}`} />
                  <span className="text-[0.6875rem] text-subtle">Photo on file</span>
                </div>
              </div>
              <div className="mt-4 rounded-md border border-line bg-surface-2/60 px-3 py-2.5">
                <p className="eyebrow">For staff only, at the desk</p>
                <p className="mt-1 text-[1rem]">
                  <span className="font-semibold">{firstName(current.patient.displayName)}</span>, born{" "}
                  <span className="tabular font-semibold">{current.patient.birthYear ?? "year not known"}</span>
                  <span className="text-muted"> / full record: {current.patient.displayName}, MRN ..{current.patient.mrnTail}</span>
                </p>
              </div>
              {call.callScript && (
                <div className="mt-3 rounded-md border-l-[3px] border-primary bg-primary-tint px-3 py-2.5">
                  <p className="eyebrow">When the patient reaches the desk, confirm</p>
                  <p className="mt-1 text-[1rem] font-medium leading-snug">{call.callScript.replace(/^Call:\s*/i, "")}</p>
                </div>
              )}
              <div className="mt-5 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
                {canVerify && (
                  <a
                    ref={verifyRef}
                    className="btn btn-primary"
                    href={`/patients/${current.patient.id}/verify?context=queue_call&entry=queue&next=${encodeURIComponent(`/queues/${sp}`)}`}
                  >
                    <IconShield size={18} />
                    Patient is here: check identity
                    <kbd aria-hidden="true" className="ml-1 hidden rounded border border-white/40 px-1.5 font-mono text-[0.6875rem] font-medium md:inline-block">
                      Enter
                    </kbd>
                  </a>
                )}
                <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => void close(current, "served")}>
                  Served
                </button>
                <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void close(current, "no-show")}>
                  No show
                </button>
              </div>
            </div>
          </div>
        )}

        {!current && (
          <div className="card flex items-start gap-4 p-5">
            <span aria-hidden="true" className="grid size-10 flex-none place-items-center rounded-full bg-primary-tint text-primary">
              <IconQueue size={20} />
            </span>
            <div>
              <p className="font-medium">No one is being called.</p>
              <p className="mt-1 text-[0.8125rem] text-muted">
                Press Call next. Announce the ticket number and room; the patient&apos;s first name and year of birth are shown to you only, to confirm at the desk.
              </p>
              {similarCount > 0 && (
                <p className="mt-2 inline-flex items-center gap-1.5 text-[0.8125rem] font-medium text-alert-text">
                  <IconAlertTriangle size={14} />
                  {similarCount} waiting {similarCount === 1 ? "patient has" : "patients have"} a similar name.
                </p>
              )}
            </div>
          </div>
        )}

        {view.called.length > 0 && (
          <section aria-labelledby="called-h" className="card p-4">
            <h2 id="called-h" className="text-base font-bold">
              Called, not yet closed
            </h2>
            <ul className="mt-2 divide-y divide-line">
              {view.called.map((t) => (
                <li key={t.id} className="flex flex-col gap-2 py-2.5 sm:flex-row sm:items-center">
                  <span className="min-w-0 flex-1">
                    <span className="tabular mr-2 font-bold">{t.ticketNo}</span>
                    <span className="font-semibold">{t.patient.displayName}</span>
                    <span className="tabular block text-sm text-muted">Called {fmtRelative(t.calledAt, now)}</span>
                  </span>
                  <span className="flex gap-2">
                    {canVerify && (
                      <a className="btn btn-secondary btn-sm min-h-11" href={`/patients/${t.patient.id}/verify?context=queue_call&entry=queue&next=${encodeURIComponent(`/queues/${sp}`)}`}>
                        Check identity
                      </a>
                    )}
                    <button type="button" className="btn btn-secondary btn-sm min-h-11" disabled={busy} onClick={() => void close(t, "served")}>
                      Served
                    </button>
                    <button type="button" className="btn btn-ghost btn-sm min-h-11" disabled={busy} onClick={() => void close(t, "no-show")}>
                      No show
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>

      <div className="flex flex-col gap-4">
        <section aria-labelledby="waiting-h" className="card overflow-hidden">
          <h2 id="waiting-h" className="panel-head justify-between">
            Waiting
            <span className="tabular rounded-full bg-surface-3 px-2 text-[0.6875rem] text-muted">{view.waiting.length}</span>
          </h2>
          {similarCount > 0 && (
            <p role="status" className="flex items-center gap-2 border-b border-alert-edge/30 bg-alert-bg px-4 py-2 text-[0.8125rem] font-medium text-alert-text">
              <IconAlertTriangle size={14} className="flex-none" />
              {similarCount} waiting patients have similar names. Call by ticket number, then confirm name and year of birth at the desk.
            </p>
          )}
          {view.waiting.length === 0 ? (
            <p className="px-4 py-4 text-[0.875rem] text-muted">Nobody is waiting.</p>
          ) : (
            <ol className="max-h-[70vh] divide-y divide-[var(--border)] overflow-y-auto">
              {view.waiting.map((w) => (
                <li key={w.id} className={`flex items-center gap-3 px-4 py-2 transition-colors duration-150 hover:bg-surface-2/50 ${w.similarNameWaiting ? "alert-edge bg-alert-bg/40 pl-5" : ""}`}>
                  <span className="tabular w-12 flex-none rounded-md border border-line bg-surface-2 py-1 text-center font-mono text-[0.8125rem] font-medium">{w.ticketLabel || w.ticketNo}</span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2">
                      <span className="truncate font-medium">{w.patient.displayName}</span>
                      {w.similarNameWaiting && <NameAlertBadge reason="sounds_alike" size="sm" />}
                    </span>
                    <span className="tabular block text-[0.75rem] text-muted">
                      Born {w.patient.birthYear ?? "?"} | MRN ..{w.patient.mrnTail} | waiting {fmtRelative(w.createdAt, now).replace(" ago", "")}
                    </span>
                  </span>
                </li>
              ))}
            </ol>
          )}
        </section>
        <AddToQueue servicePoint={sp} />
      </div>
    </div>
  );
}

function AddToQueue({ servicePoint }: { servicePoint: string }) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<PatientSearchItem[] | null>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const router = useRouter();
  const id = useId();
  async function search(e: React.FormEvent) {
    e.preventDefault();
    if (q.trim().length < 2) return;
    setBusy(true);
    const res = await api<PatientSearchItem[]>(`/api/patients?q=${encodeURIComponent(q.trim())}&limit=8`);
    setBusy(false);
    setResults(res.ok ? res.data : []);
  }
  async function add(p: PatientSearchItem) {
    const res = await api<QueueTicket>(`/api/queues/${encodeURIComponent(servicePoint)}/tickets`, { body: { patientId: p.id } });
    if (res.ok) {
      toast.push({ tone: "success", message: `Ticket ${res.data.ticketNo} given to ${p.displayName}.` });
      setResults(null);
      setQ("");
      router.refresh();
    } else toast.push({ tone: "error", message: res.message });
  }
  return (
    <section aria-labelledby={`${id}-h`} className="card p-4">
      <h2 id={`${id}-h`} className="text-base font-bold">
        Add a patient to this queue
      </h2>
      <form method="post" onSubmit={search} className="mt-2 flex gap-2">
        <label htmlFor={id} className="sr-only">
          Name or MRN
        </label>
        <input id={id} className="input min-w-0 flex-1" placeholder="Name or MRN" value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" />
        <button type="submit" className="btn btn-secondary" disabled={busy || q.trim().length < 2}>
          <IconSearch size={18} />
          <span className="sr-only sm:not-sr-only">Find</span>
        </button>
      </form>
      {results && (
        <ul className="mt-2 divide-y divide-line">
          {results.length === 0 && <li className="py-2 text-sm text-muted">No patients found.</li>}
          {results.map((p) => (
            <li key={p.id} className="flex items-center gap-2 py-2">
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold">{p.displayName}</span>
                <span className="tabular block text-sm text-muted">MRN {p.mrn}</span>
              </span>
              <button type="button" className="btn btn-secondary btn-sm min-h-11" onClick={() => void add(p)}>
                Add
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
