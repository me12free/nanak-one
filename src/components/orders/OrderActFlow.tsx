"use client";

import Link from "next/link";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { OrderActionOutput, OrderCheckOutput, OrderDetail, WatchdogFlag } from "@/lib/contracts";
import { api } from "@/components/api";
import { fmtTime } from "@/components/format";
import { IconAlertTriangle, IconCheck, IconShield, IconStop, IconTwoHeads } from "@/components/icons";
import { Dialog } from "@/components/ui/Dialog";
import { useToast } from "@/components/ui/Toast";
import { ExplainFlagButton } from "@/components/ai";
import { DONE_ACTION, NOT_DONE_ACTION, RULE_TITLE, orderLine } from "./orderText";

export interface PresentPatient {
  id: string;
  displayName: string;
  bedLabel: string | null;
  mrnTail: string;
}

type Phase =
  | { kind: "checking" }
  | { kind: "result"; run: OrderCheckOutput }
  | { kind: "recording"; run: OrderCheckOutput }
  | { kind: "done"; past: string; at: Date }
  | { kind: "error"; message: string };

export function OrderActFlow({
  order,
  present,
  verificationEventId,
  canOverride,
  aiEnabled,
}: {
  order: OrderDetail;
  present: PresentPatient;
  verificationEventId: string;
  canOverride: boolean;
  aiEnabled: boolean;
}) {
  const [phase, setPhase] = useState<Phase>({ kind: "checking" });
  const [ack, setAck] = useState(false);
  const [notes, setNotes] = useState("");
  const [overrideOpen, setOverrideOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const headingRef = useRef<HTMLDivElement>(null);
  const notesId = useId();
  const started = useRef(false);

  const runCheck = useCallback(async () => {
    setPhase({ kind: "checking" });
    setAck(false);
    const res = await api<OrderCheckOutput>(`/api/orders/${order.id}/check`, {
      body: { presentPatientId: present.id, verificationEventId },
    });
    if (res.ok) setPhase({ kind: "result", run: res.data });
    else if (res.status === 428) window.location.assign(verifyAgainHref(order, present.id));
    else setPhase({ kind: "error", message: res.message });
  }, [order, present.id, verificationEventId]);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void runCheck();
  }, [runCheck]);

  useEffect(() => {
    if (phase.kind === "result" || phase.kind === "done") headingRef.current?.focus();
  }, [phase.kind]);

  async function record(kind: "done" | "not_done", overrideReason?: string) {
    if (phase.kind !== "result") return;
    const run = phase.run;
    const a = kind === "done" ? DONE_ACTION[order.kind] : NOT_DONE_ACTION[order.kind];
    setErrorMsg(null);
    setPhase({ kind: "recording", run });
    const res = await api<OrderActionOutput>(`/api/orders/${order.id}/actions`, {
      body: {
        watchdogRunId: run.runId,
        verificationEventId,
        action: a.action,
        ...(run.verdict === "warn" ? { acknowledgeWarn: true } : {}),
        ...(overrideReason ? { override: { reason: overrideReason } } : {}),
        ...(notes.trim() ? { notes: notes.trim() } : {}),
      },
    });
    if (res.ok) {
      setPhase({ kind: "done", past: a.past, at: new Date() });
      return;
    }
    if (res.code === "run_stale") {
      setPhase({ kind: "error", message: "The check expired or the chart changed since it ran. Run the check again." });
      return;
    }
    setPhase({ kind: "result", run });
    setErrorMsg(res.message);
  }

  if (phase.kind === "checking") {
    return (
      <div className="card overflow-hidden" role="status" aria-live="polite">
        <div className="flex items-center gap-3 border-b border-line px-5 py-4">
          <span className="skeleton size-9 rounded-full" />
          <div className="flex-1">
            <div className="skeleton h-4 w-56" />
            <div className="skeleton mt-2 h-3 w-80 max-w-full" />
          </div>
        </div>
        <div className="grid gap-3 p-5 sm:grid-cols-2">
          <div className="skeleton h-28" />
          <div className="skeleton h-28" />
        </div>
        <p className="sr-only">Checking this order against the confirmed records</p>
        <p aria-hidden="true" className="px-5 pb-4 text-[0.8125rem] text-muted">Checking this order against the confirmed records</p>
      </div>
    );
  }

  if (phase.kind === "error") {
    return (
      <div className="card border-danger p-5" role="alert">
        <p className="font-semibold text-danger">{phase.message}</p>
        <button type="button" className="btn btn-primary mt-4" onClick={() => void runCheck()}>
          Run the check again
        </button>
      </div>
    );
  }

  if (phase.kind === "done") {
    return (
      <div ref={headingRef} tabIndex={-1} className="enter-up card overflow-hidden border-success outline-none focus-visible:shadow-none" role="status">
        <div className="flex items-start gap-3 bg-success-bg p-5 text-success-text">
          <IconCheck size={26} className="flex-none" />
          <div>
            <h2 className="text-lg font-bold">Recorded as {phase.past}</h2>
            <p className="mt-0.5">
              {orderLine(order)} for {present.displayName} at {fmtTime(phase.at)}.
            </p>
          </div>
        </div>
        <div className="flex flex-col gap-2 p-5 sm:flex-row">
          <Link href={`/patients/${present.id}/orders`} className="btn btn-primary">
            Back to this patient&apos;s orders
          </Link>
          <Link href="/" className="btn btn-secondary">
            Back to the ward
          </Link>
        </div>
      </div>
    );
  }

  const run = phase.run;
  const busy = phase.kind === "recording";
  const v = run.verdict;
  const top = [...run.flags].sort((a, b) => sevRank(b.severity) - sevRank(a.severity))[0];

  return (
    <div className="flex flex-col gap-4 lg:grid lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start lg:gap-5">
      <div ref={headingRef} tabIndex={-1} className="min-w-0 outline-none focus-visible:shadow-none">
        <VerdictPanel verdict={v} flags={run.flags} top={top} present={present} order={order} aiEnabled={aiEnabled} />
      </div>
      <div className="flex min-w-0 flex-col gap-3 lg:sticky lg:top-[calc(var(--topbar-h)+16px)]">
        {errorMsg && (
          <p role="alert" className="field-error">
            {errorMsg}
          </p>
        )}

        {v === "hard_stop" ? (
          <div className="card flex flex-col gap-2 p-4 sm:flex-row lg:flex-col">
            <Link href={`/orders/${order.id}/act`} className="btn btn-primary">
              Verify a different patient
            </Link>
            <button type="button" className="btn btn-secondary" onClick={() => setReportOpen(true)}>
              Report to records
            </button>
          </div>
        ) : (
          <div className="card flex flex-col gap-4 p-4 md:p-5">
            {v === "warn" && (
              <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border border-warn-edge bg-warn-bg px-3 py-2.5 text-warn-text">
                <input type="checkbox" className="mt-0.5 size-5 flex-none accent-[var(--warn-edge)]" checked={ack} onChange={(e) => setAck(e.target.checked)} />
                <span className="font-semibold">I have read the warning and will continue.</span>
              </label>
            )}
            <div>
              <label htmlFor={notesId} className="label">
                Note (optional)
              </label>
              <textarea id={notesId} className="textarea min-h-[64px]" maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} />
            </div>
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:flex-wrap sm:items-center lg:flex-col lg:items-stretch">
              <button type="button" className="btn btn-secondary lg:order-3" disabled={busy} onClick={() => void record("not_done")}>
                {NOT_DONE_ACTION[order.kind].label}
              </button>
              {v === "block" ? (
                <>
                  <Link href={`/orders/${order.id}/act`} className="btn btn-primary sm:ml-auto lg:order-1 lg:ml-0">
                    Stop and verify a different patient
                  </Link>
                  {canOverride ? (
                    <button type="button" className="btn btn-danger-outline lg:order-2" disabled={busy} onClick={() => setOverrideOpen(true)}>
                      Override with a reason
                    </button>
                  ) : (
                    <p className="text-sm text-muted lg:order-2">Only a nurse, doctor or lab staff member can override this.</p>
                  )}
                </>
              ) : (
                <button
                  type="button"
                  className="btn btn-primary sm:ml-auto lg:order-1 lg:ml-0"
                  disabled={busy || (v === "warn" && !ack)}
                  onClick={() => void record("done")}
                >
                  {busy ? "Saving" : DONE_ACTION[order.kind].label}
                </button>
              )}
            </div>
            <p className="tabular text-xs text-muted">This check is valid until {fmtTime(run.expiresAt)}.</p>
          </div>
        )}
      </div>

      <OverrideDialog
        open={overrideOpen}
        title={top ? RULE_TITLE[top.ruleCode] : "Override"}
        actionLabel={DONE_ACTION[order.kind].label}
        onClose={() => setOverrideOpen(false)}
        onSubmit={(reason) => {
          setOverrideOpen(false);
          void record("done", reason);
        }}
      />
      <ReportDialog open={reportOpen} onClose={() => setReportOpen(false)} sourceRecordId={order.sourceRecordId} presentPatientId={present.id} />
    </div>
  );
}

function sevRank(s: string) {
  return s === "hard_stop" ? 3 : s === "block" ? 2 : s === "warn" ? 1 : 0;
}

function verifyAgainHref(order: OrderDetail, patientId: string) {
  const ctx = order.kind === "medication" ? "med_admin" : order.kind === "lab" ? "lab_sample" : "imaging";
  const next = `/orders/${order.id}/act?p=${patientId}`;
  return `/patients/${patientId}/verify?context=${ctx}&entry=order_list&orderId=${order.id}&next=${encodeURIComponent(next)}`;
}

function VerdictPanel({
  verdict,
  flags,
  top,
  present,
  order,
  aiEnabled,
}: {
  verdict: OrderCheckOutput["verdict"];
  flags: WatchdogFlag[];
  top?: WatchdogFlag;
  present: PresentPatient;
  order: OrderDetail;
  aiEnabled: boolean;
}) {
  if (verdict === "pass") {
    return (
      <div className="enter-up card overflow-hidden border-success" role="status">
        <div className="flex items-start gap-3 bg-success-bg p-5 text-success-text">
          <span className="grid size-10 flex-none place-items-center rounded-full bg-success text-surface">
            <IconShield size={22} />
          </span>
          <div>
            <h2 className="text-lg font-bold">No problems found</h2>
            <p className="mt-0.5">This order fits {present.displayName} based on the confirmed records. You can continue.</p>
          </div>
        </div>
      </div>
    );
  }

  const tone = verdict === "warn" ? "warn" : "danger";
  const title =
    verdict === "hard_stop"
      ? `Stop. ${top ? RULE_TITLE[top.ruleCode] : "Do not continue"}.`
      : verdict === "block"
        ? (top ? RULE_TITLE[top.ruleCode] : "Possible wrong patient")
        : "Check before you continue";
  const sub =
    verdict === "hard_stop"
      ? "This cannot be overridden. Do not give or collect anything for this order."
      : verdict === "block"
        ? "Do not continue unless you are sure. An override needs a reason and is reviewed."
        : "Read the warning, then confirm to continue.";
  const danger = tone === "danger";

  return (
    <div className={`enter-up card overflow-hidden ${danger ? "border-danger/60" : "border-warn-edge/70"}`} role="alert">
      <div className={`relative flex items-start gap-4 border-b px-5 py-3.5 pl-6 ${danger ? "danger-edge border-danger/25 bg-danger-bg" : "border-warn-edge/30 bg-warn-bg"}`}>
        <span className={`grid size-10 flex-none place-items-center rounded-full ${danger ? "bg-danger text-[var(--on-danger)]" : "bg-warn-edge text-white"}`}>
          {danger ? <IconStop size={22} /> : <IconAlertTriangle size={22} />}
        </span>
        <div className="min-w-0 flex-1">
          <h2 className={`font-heading text-[1.375rem] font-bold leading-tight ${danger ? "text-danger-text" : "text-warn-text"}`}>{title}</h2>
          <p className={`mt-1 text-[0.875rem] font-medium ${danger ? "text-danger-text" : "text-warn-text"}`}>{sub}</p>
          <p className="mt-2 text-[0.8125rem] text-muted">
            <span className="font-medium text-text">Order:</span> {orderLine(order)}
          </p>
        </div>
        <span className={`pill hidden flex-none sm:inline-flex ${danger ? "pill-danger" : "pill-warn"}`}>
          {flags.length} {flags.length === 1 ? "finding" : "findings"}
        </span>
      </div>
      <ul className="flex flex-col divide-y divide-[var(--border)]">
        {flags.map((f) => (
          <li key={f.id} className="px-5 py-3.5 pl-6">
            <p className="flex flex-wrap items-center gap-2">
              <SeverityChip severity={f.severity} />
              <span className="text-[0.9375rem] font-semibold">{RULE_TITLE[f.ruleCode] ?? "Finding"}</span>
            </p>
            <p className="mt-1.5 max-w-[75ch] text-[0.875rem] leading-relaxed">{f.message}</p>
            {(f.ruleCode === "BETTER_FIT_OTHER" || f.ruleCode === "PATIENT_MISMATCH") && f.evidence.otherDisplayName && (
              <Compare present={present} flag={f} order={order} />
            )}
            {f.evidence.matchedFacts && f.evidence.matchedFacts.length > 0 && (
              <div className="mt-3">
                <p className="eyebrow mb-1.5">Evidence from confirmed records</p>
                <ul className="flex flex-wrap gap-1.5" aria-label="Evidence">
                  {f.evidence.matchedFacts.map((m) => (
                    <li key={m} className="chip border border-line bg-surface-2 text-text">
                      <IconCheck size={12} className="text-muted" />
                      {m}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {aiEnabled && (
              <div className="mt-3">
                <ExplainFlagButton flagId={f.id} aiEnabled initial={f.aiExplanation} />
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

function SeverityChip({ severity }: { severity: string }) {
  const map: Record<string, { label: string; cls: string }> = {
    hard_stop: { label: "Stop", cls: "pill-danger" },
    block: { label: "Blocked", cls: "pill-danger" },
    warn: { label: "Warning", cls: "pill-warn" },
  };
  const m = map[severity] ?? map.warn;
  return <span className={`pill ${m.cls}`}>{m.label}</span>;
}

function FitMeter({ n, tone }: { n: number; tone: "neutral" | "alert" }) {
  const word = fitWord(n);
  const lit = word === "strong" ? 4 : word === "some" ? 3 : word === "weak" ? 1 : 0;
  return (
    <div className="mt-3 border-t border-current/10 pt-3">
      <p className="flex items-center justify-between text-[0.75rem]">
        <span className="text-muted">Fit with this order</span>
        <span className="font-semibold capitalize text-text">{word}</span>
      </p>
      <span aria-hidden="true" className="mt-1.5 grid grid-cols-4 gap-1">
        {[0, 1, 2, 3].map((i) => (
          <span key={i} className={`h-1.5 rounded-full ${i < lit ? (tone === "alert" ? "bg-alert-edge" : "bg-[var(--text-muted)]") : "bg-surface-3"}`} />
        ))}
      </span>
    </div>
  );
}

function Compare({ present, flag, order }: { present: PresentPatient; flag: WatchdogFlag; order: OrderDetail }) {
  const e = flag.evidence;
  const mismatch = flag.ruleCode === "PATIENT_MISMATCH";
  return (
    <div className="mt-4">
      <p className="eyebrow mb-2">{mismatch ? "Who is in front of you, and who the order is for" : "This patient, and the patient this order fits better"}</p>
      <div className="relative grid gap-3 sm:grid-cols-2">
        <div className="rounded-lg border border-line bg-surface p-4">
          <p className="eyebrow">{mismatch ? "Patient in front of you" : "This patient"}</p>
          <p className="mt-1.5 text-[1.0625rem] font-semibold">{present.displayName}</p>
          <dl className="tabular mt-2 grid grid-cols-2 gap-2 text-[0.8125rem]">
            <div>
              <dt className="text-[0.6875rem] text-subtle">Bed</dt>
              <dd className="font-medium">{present.bedLabel ?? "Not on a ward"}</dd>
            </div>
            <div>
              <dt className="text-[0.6875rem] text-subtle">MRN</dt>
              <dd className="font-medium">..{present.mrnTail}</dd>
            </div>
          </dl>
          {typeof e.fitSelf === "number" && <FitMeter n={e.fitSelf} tone="neutral" />}
        </div>
        <span aria-hidden="true" className="absolute left-1/2 top-1/2 z-10 hidden size-8 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border border-line bg-surface text-[0.6875rem] font-bold text-muted shadow-e1 sm:grid">
          vs
        </span>
        <div className="alert-edge rounded-lg border border-alert-edge/70 bg-alert-bg p-4 pl-5">
          <p className="eyebrow flex items-center gap-1.5 !text-alert-text">
            <IconTwoHeads size={13} />
            {mismatch ? "Order is for" : "Fits better"}
          </p>
          <p className="mt-1.5 text-[1.0625rem] font-semibold text-text">{e.otherDisplayName}</p>
          <dl className="tabular mt-2 grid grid-cols-2 gap-2 text-[0.8125rem] text-alert-text">
            <div>
              <dt className="text-[0.6875rem] opacity-80">Bed</dt>
              <dd className={`font-semibold ${e.otherBedLabel !== present.bedLabel ? "underline decoration-alert-edge decoration-2 underline-offset-[3px]" : ""}`}>{e.otherBedLabel ?? "Not on a ward"}</dd>
            </div>
            <div>
              <dt className="text-[0.6875rem] opacity-80">MRN</dt>
              <dd className="font-semibold underline decoration-alert-edge decoration-2 underline-offset-[3px]">{e.otherMrnTail ? `..${e.otherMrnTail}` : "Not recorded"}</dd>
            </div>
          </dl>
          {typeof e.fitOther === "number" && <FitMeter n={e.fitOther} tone="alert" />}
        </div>
      </div>
      {!mismatch && order.patient && order.patient.id !== present.id && (
        <p className="mt-2 text-[0.8125rem] text-muted">The order is on the chart of {order.patient.displayName}.</p>
      )}
    </div>
  );
}

function fitWord(n: number): string {
  if (n >= 5) return "strong";
  if (n >= 2) return "some";
  if (n > 0) return "weak";
  return "none";
}

function OverrideDialog({
  open,
  title,
  actionLabel,
  onClose,
  onSubmit,
}: {
  open: boolean;
  title: string;
  actionLabel: string;
  onClose: () => void;
  onSubmit: (reason: string) => void;
}) {
  const [reason, setReason] = useState("");
  const [touched, setTouched] = useState(false);
  const id = useId();
  const valid = reason.trim().length >= 10;
  return (
    <Dialog
      open={open}
      onClose={onClose}
      tone="danger"
      title={`Override: ${title}`}
      description="Only continue if you have checked with the prescriber or a senior colleague. Your name, the time and the reason are recorded and reviewed."
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-danger"
            onClick={() => {
              setTouched(true);
              if (valid) onSubmit(reason.trim());
            }}
          >
            Override and {actionLabel.toLowerCase()}
          </button>
        </>
      }
    >
      <label htmlFor={id} className="label">
        Reason (at least 10 characters)
      </label>
      <textarea
        id={id}
        className="textarea"
        maxLength={300}
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        aria-invalid={touched && !valid ? true : undefined}
        aria-describedby={`${id}-help`}
      />
      <p id={`${id}-help`} className={touched && !valid ? "field-error" : "hint mt-1.5"}>
        {touched && !valid ? "Write a reason of at least 10 characters." : `${reason.trim().length} of 300`}
      </p>
    </Dialog>
  );
}

function ReportDialog({ open, onClose, sourceRecordId, presentPatientId }: { open: boolean; onClose: () => void; sourceRecordId: string; presentPatientId: string }) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const id = useId();
  async function send() {
    setBusy(true);
    const res = await api(`/api/links`, { body: { sourceRecordId, patientId: presentPatientId, ...(note.trim() ? { note: note.trim().slice(0, 200) } : {}) } });
    setBusy(false);
    if (res.ok || res.status === 409) {
      toast.push({ tone: "success", message: res.ok ? "Sent to the records review queue." : "Already waiting in the records review queue." });
      onClose();
    } else {
      toast.push({ tone: "error", message: res.message });
    }
  }
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Report to records"
      description="The records office will check which patient this order belongs to. Nothing changes on the chart until they decide."
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void send()}>
            Send to records
          </button>
        </>
      }
    >
      <label htmlFor={id} className="label">
        What did you notice? (optional)
      </label>
      <textarea id={id} className="textarea" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />
    </Dialog>
  );
}
