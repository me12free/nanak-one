"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import type {
  CallNextOutput,
  FlowPoint,
  FlowQueueView,
  OpdPriority,
  OpdStage,
  OpdTarget,
  PatientSearchItem,
  StaffTicket,
  TicketActionOutput,
} from "@/lib/contracts";
import { PRIORITIES, PRIORITY_LABEL, STAGES, STAGE_LABEL, isUsualStep, usualNext } from "@/lib/flow/opd";
import { api } from "@/components/api";
import { useToast } from "@/components/ui/Toast";
import { Dialog } from "@/components/ui/Dialog";
import { NameAlertBadge } from "@/components/patient/NameAlertBadge";
import { PatientPhoto } from "@/components/patient/PatientPhoto";
import { sexLong } from "@/components/format";
import { IconAlertTriangle, IconMore, IconQueue, IconSearch, IconShield } from "@/components/icons";
import { announce } from "./announce";
import { roomSw } from "@/lib/flow/speech";
import { SoundToggle } from "./SoundToggle";

type WaitingTicket = FlowQueueView["waiting"][number];

function mins(n: number | null | undefined): string {
  if (n === null || n === undefined) return "-";
  if (n < 60) return `${Math.round(n)} min`;
  return `${Math.floor(n / 60)} h ${Math.round(n % 60)} min`;
}

function PriorityBadge({ p }: { p: OpdPriority }) {
  return <span className="chip border border-danger bg-danger-bg font-semibold text-danger-text">Priority: {PRIORITY_LABEL[p]}</span>;
}

function Stat({ label, value, tone, hint }: { label: string; value: string; tone?: "danger"; hint?: string }) {
  return (
    <div className={`rounded-md border px-3 py-2 ${tone === "danger" ? "border-danger bg-danger-bg text-danger-text" : "border-line bg-surface"}`}>
      <p className="text-[0.6875rem] font-medium uppercase tracking-[0.05em] text-muted">{label}</p>
      <p className="tabular text-[1.25rem] font-semibold leading-tight">{value}</p>
      {hint && <p className="text-[0.6875rem] text-muted">{hint}</p>}
    </div>
  );
}

type DialogState =
  | { kind: "skip"; t: StaffTicket }
  | { kind: "transfer"; t: StaffTicket }
  | { kind: "left"; t: StaffTicket }
  | { kind: "priority"; t: StaffTicket }
  | { kind: "cancel"; t: StaffTicket }
  | { kind: "send"; t: StaffTicket; to: OpdTarget; point?: string }
  | { kind: "pause" }
  | { kind: "target" };

export function QueueCaller({
  view,
  canVerify,
  arrived,
}: {
  view: FlowQueueView;
  canVerify: boolean;
  arrived?: { ticketId: string; verificationEventId: string } | null;
}) {
  const router = useRouter();
  const toast = useToast();
  const [lastCall, setLastCall] = useState<CallNextOutput | null>(null);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const sp = view.servicePoint;
  const isFlow = view.stage !== null;
  const arrivedDone = useRef(false);

  useEffect(() => {
    const t = setInterval(() => router.refresh(), 15000);
    return () => clearInterval(t);
  }, [router]);

  useEffect(() => {
    if (view.stage === "consultation") document.cookie = `opd_room=${sp}; path=/; max-age=43200; samesite=lax`;
  }, [view.stage, sp]);

  useEffect(() => {
    if (!arrived || arrivedDone.current) return;
    arrivedDone.current = true;
    void (async () => {
      const res = await api<TicketActionOutput>(`/api/queue-tickets/${arrived.ticketId}/arrived`, {
        body: { verificationEventId: arrived.verificationEventId },
      });
      if (res.ok) {
        toast.push({ tone: "success", message: res.data.message });
        setFocusId(arrived.ticketId);
      } else toast.push({ tone: "error", message: res.message });
      router.replace(`/queues/${sp}`);
      router.refresh();
    })();
  }, [arrived, router, sp, toast]);

  const open = [...view.inService, ...view.called];
  const focus = open.find((t) => t.id === focusId) ?? open.find((t) => t.id === lastCall?.ticket?.id) ?? view.inService[0] ?? view.called[0] ?? null;

  const callNextRef = useRef<() => void>(() => {});
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "n" || e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
      if (document.querySelector("dialog[open]")) return;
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
    if (!res.ok) return toast.push({ tone: "error", message: res.message });
    if (!res.data.ticket) return toast.push({ tone: "info", message: "Nobody is waiting." });
    setLastCall(res.data);
    setFocusId(res.data.ticket.id);
    void announce(res.data.ticket.ticketLabel, view.room);
    router.refresh();
    requestAnimationFrame(() => cardRef.current?.focus());
  }
  callNextRef.current = () => {
    if (!busy && !view.paused && view.waiting.length > 0) void callNext();
  };

  async function act(path: string, body: Record<string, unknown> = {}, opts: { focusNew?: boolean } = {}) {
    setBusy(true);
    const res = await api<TicketActionOutput | CallNextOutput>(path, { body });
    setBusy(false);
    if (!res.ok) {
      toast.push({ tone: "error", message: res.message });
      return false;
    }
    const d = res.data as TicketActionOutput & Partial<CallNextOutput>;
    if (d.announcement && d.ticket) void announce(d.ticket.ticketLabel, view.room);
    if ("callScript" in d && d.callScript !== undefined) {
      setLastCall(d as unknown as CallNextOutput);
      if (d.ticket) setFocusId(d.ticket.id);
      toast.push({
        tone: "success",
        message: `Ticket ${d.ticket?.ticketLabel} called.`,
      });
    } else {
      toast.push({ tone: d.flagId ? "error" : "success", message: d.message });
      if (opts.focusNew && d.ticket?.servicePoint === sp) setFocusId(d.ticket.id);
    }
    setDialog(null);
    router.refresh();
    return true;
  }

  const similarCount = view.waiting.filter((w) => w.similarNameWaiting).length;
  const p = view.panel;

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] lg:items-start">
      <div className="flex min-w-0 flex-col gap-3">
        <section aria-label="Live figures for this point" className="grid gap-2 [grid-template-columns:repeat(auto-fit,minmax(5.75rem,1fr))]">
          <Stat label="Waiting" value={String(p.waiting)} />
          <Stat label="Median wait" value={mins(p.medianWaitMin)} />
          <Stat
            label="Longest wait"
            value={mins(p.longestWaitMin)}
            tone={p.overTarget ? "danger" : undefined}
            hint={p.overTarget ? `Over ${p.targetMin} min target` : undefined}
          />
          <Stat label="Seen last hour" value={String(p.throughputPerHour)} />
          <Stat label="Missed" value={String(p.missed)} />
          <button
            type="button"
            className="rounded-md border border-line bg-surface px-3 py-2 text-left hover:border-line-strong"
            onClick={() => setDialog({ kind: "target" })}
          >
            <span className="block text-[0.6875rem] font-medium uppercase tracking-[0.05em] text-muted">Wait target</span>
            <span className="tabular block text-[1.25rem] font-semibold leading-tight">{p.targetMin} min</span>
            <span className="block text-[0.6875rem] text-primary">Change</span>
          </button>
        </section>

        {view.paused && (
          <div role="status" className="flex flex-wrap items-center gap-3 rounded-md border border-warn-edge bg-warn-bg px-4 py-2.5 text-warn-text">
            <IconAlertTriangle size={18} />
            <span className="min-w-0 flex-1 font-semibold">
              This point is paused
              {view.paused.reason ? `: ${view.paused.reason}` : ""}. Patients can still join the queue.
            </span>
            <button
              type="button"
              className="btn btn-secondary btn-sm min-h-11"
              disabled={busy}
              onClick={() => void act(`/api/queues/${sp}/pause`, { paused: false })}
            >
              Resume
            </button>
          </div>
        )}

        <div className="flex gap-2">
          <button
            type="button"
            className="btn btn-primary min-h-14 flex-1 rounded-lg text-lg"
            disabled={busy || !!view.paused || view.waiting.length === 0}
            onClick={() => void callNext()}
          >
            <IconQueue size={24} />
            {view.waiting.length === 0 ? "Nobody waiting" : "Call next"}
            {view.waiting.length > 0 && (
              <kbd aria-hidden="true" className="ml-1 hidden rounded border border-white/40 px-1.5 font-mono text-[0.75rem] font-medium md:inline-block">
                N
              </kbd>
            )}
          </button>
          {!view.paused && (
            <button type="button" className="btn btn-secondary min-h-14" disabled={busy} onClick={() => setDialog({ kind: "pause" })}>
              Pause
            </button>
          )}
          <SoundToggle className="btn btn-ghost min-h-14" />
        </div>
        {view.displayMode === "ticket_first_name" && view.displayNamesHidden && (
          <p role="status" className="rounded-md border border-alert-edge bg-alert-bg px-3 py-1.5 text-[0.8125rem] font-medium text-alert-text">
            Names hidden on the display: similar names waiting.
          </p>
        )}

        {focus ? (
          <CurrentCard
            refEl={cardRef}
            t={focus}
            view={view}
            call={lastCall?.ticket?.id === focus.id ? lastCall : null}
            canVerify={canVerify}
            busy={busy}
            onAct={act}
            onDialog={setDialog}
          />
        ) : (
          <p className="card px-4 py-3 text-[0.875rem] text-muted">
            No one is being called. Press Call next; announce the ticket and room only.
            {similarCount > 0 && (
              <span className="ml-1 font-medium text-alert-text">
                {similarCount} waiting {similarCount === 1 ? "patient has" : "patients have"} a similar name.
              </span>
            )}
          </p>
        )}
      </div>

      <div className="flex min-w-0 flex-col gap-3">
        <section aria-labelledby="waiting-h" className="card flex max-h-[min(36rem,calc(100dvh-12rem))] min-h-0 flex-col overflow-hidden">
          <h2 id="waiting-h" className="panel-head sticky top-0 z-[1] justify-between bg-surface">
            <span>Waiting, in calling order</span>
            <span className="tabular rounded-full bg-surface-3 px-2 text-[0.6875rem] text-muted">{view.waiting.length}</span>
          </h2>
          {similarCount > 0 && (
            <p
              role="status"
              className="flex items-center gap-2 border-b border-alert-edge/30 bg-alert-bg px-4 py-1.5 text-[0.8125rem] font-medium text-alert-text"
            >
              <IconAlertTriangle size={14} className="flex-none" />
              {similarCount} waiting patients have similar names. Confirm name and year of birth at the desk.
            </p>
          )}
          {view.waiting.length === 0 ? (
            <p className="px-4 py-3 text-[0.875rem] text-muted">Nobody is waiting.</p>
          ) : (
            <ol className="min-h-0 flex-1 divide-y divide-[var(--border)] overflow-y-auto" aria-label="Waiting tickets">
              {view.waiting.map((w) => (
                <WaitingRow key={w.id} w={w} isFlow={isFlow} busy={busy} onDialog={setDialog} />
              ))}
            </ol>
          )}
        </section>

        {open.length > (focus ? 1 : 0) && (
          <section aria-labelledby="open-h" className="card overflow-hidden">
            <h2 id="open-h" className="panel-head">
              Called and being seen
            </h2>
            <ul className="divide-y divide-line">
              {open
                .filter((t) => t.id !== focus?.id)
                .map((t) => (
                  <li key={t.id} className="flex items-center gap-2 px-4 py-2">
                    <span className="tabular w-14 font-mono font-semibold">{t.ticketLabel}</span>
                    <span className="min-w-0 flex-1 truncate">{t.patient.displayName}</span>
                    <span className="chip bg-surface-2 text-muted">{t.status === "in_service" ? "Being seen" : `Called x${t.announceCount}`}</span>
                    <button type="button" className="btn btn-secondary btn-sm min-h-11" onClick={() => setFocusId(t.id)}>
                      Open
                    </button>
                  </li>
                ))}
            </ul>
          </section>
        )}

        {view.missed.length > 0 && (
          <section aria-labelledby="missed-h" className="card overflow-hidden">
            <h2 id="missed-h" className="panel-head">
              Missed (called 3 times)
              <span className="tabular rounded-full bg-surface-3 px-2 text-[0.6875rem] text-muted">{view.missed.length}</span>
            </h2>
            <ul className="divide-y divide-line">
              {view.missed.map((t) => (
                <li key={t.id} className="flex flex-wrap items-center gap-2 px-4 py-2">
                  <span className="tabular w-14 font-mono font-semibold">{t.ticketLabel}</span>
                  <span className="min-w-0 flex-1 truncate">{t.patient.displayName}</span>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm min-h-11"
                    disabled={busy}
                    onClick={() => void act(`/api/queue-tickets/${t.id}/return`)}
                  >
                    Return to queue
                  </button>
                  <button type="button" className="btn btn-ghost btn-sm min-h-11" disabled={busy} onClick={() => setDialog({ kind: "left", t })}>
                    Left without being seen
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
        {view.stage === "registration" ? <StartVisit /> : !isFlow ? <AddToQueue servicePoint={sp} /> : null}
      </div>

      <ActionDialogs dialog={dialog} view={view} busy={busy} onClose={() => setDialog(null)} onAct={act} />
    </div>
  );
}

function WaitingRow({ w, isFlow, busy, onDialog }: { w: WaitingTicket; isFlow: boolean; busy: boolean; onDialog: (d: DialogState) => void }) {
  const [menu, setMenu] = useState(false);
  return (
    <li
      className={`flex items-center gap-3 px-4 py-2 ${w.priority ? "border-l-4 border-danger" : w.similarNameWaiting ? "alert-edge bg-alert-bg/40 pl-5" : ""}`}
      data-ticket={w.ticketLabel}
    >
      <span className="tabular w-14 flex-none rounded-md border border-line bg-surface-2 py-1 text-center font-mono text-[0.8125rem] font-medium">
        {w.ticketLabel}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-1.5">
          <span className="truncate font-medium">{w.patient.displayName}</span>
          {w.priority && <PriorityBadge p={w.priority} />}
          {w.similarNameWaiting && <NameAlertBadge reason="sounds_alike" size="sm" />}
          {w.recallCount > 0 && <span className="chip bg-warn-bg text-warn-text">Not here x{w.recallCount}</span>}
        </span>
        <span className="tabular block text-[0.75rem] text-muted">
          Born {w.patient.birthYear ?? "?"} | {w.ageYears ?? "?"} y | {sexLong(w.sex)} | waiting {mins(w.waitedMinutes)}
          {w.fromStage ? ` | from ${STAGE_LABEL[w.fromStage]}` : ""}
        </span>
      </span>
      <div className="relative flex-none">
        <button
          type="button"
          className="btn btn-ghost btn-sm min-h-11 w-11 px-0"
          aria-label={`More actions for ticket ${w.ticketLabel}`}
          aria-expanded={menu}
          onClick={() => setMenu((m) => !m)}
        >
          <IconMore size={18} />
        </button>
        {menu && (
          <div
            role="menu"
            className="absolute right-0 top-11 z-10 flex w-56 flex-col rounded-md border border-line bg-surface py-1 shadow-e3" onKeyDown={(e) => e.key === "Escape" && setMenu(false)}
          >
            {[
              {
                label: "Call now (skip the line)",
                d: { kind: "skip", t: w } as DialogState,
              },
              {
                label: w.priority ? "Change priority" : "Set priority",
                d: { kind: "priority", t: w } as DialogState,
              },
              ...(isFlow
                ? [
                    {
                      label: "Transfer to another room",
                      d: { kind: "transfer", t: w } as DialogState,
                    },
                  ]
                : []),
              {
                label: "Left without being seen",
                d: { kind: "left", t: w } as DialogState,
              },
              ...(isFlow
                ? [
                    {
                      label: "Cancel visit",
                      d: { kind: "cancel", t: w } as DialogState,
                    },
                  ]
                : []),
            ].map((it) => (
              <button
                key={it.label}
                type="button"
                role="menuitem"
                disabled={busy}
                className="min-h-11 px-3 text-left text-[0.875rem] hover:bg-surface-2"
                onClick={() => {
                  setMenu(false);
                  onDialog(it.d);
                }}
              >
                {it.label}
              </button>
            ))}
          </div>
        )}
      </div>
    </li>
  );
}

function roomName(points: FlowPoint[], code: string | undefined): string {
  const pt = points.find((x) => x.code === code);
  return pt?.room ?? pt?.name ?? code ?? "";
}

function defaultRoom(view: FlowQueueView): string {
  const rooms = view.points.filter((x) => x.stage === "consultation" && !x.paused).sort((a, b) => a.waiting - b.waiting);
  return rooms[0]?.code ?? "CONSULT-1";
}

function CurrentCard({
  refEl,
  t,
  view,
  call,
  canVerify,
  busy,
  onAct,
  onDialog,
}: {
  refEl: React.RefObject<HTMLDivElement | null>;
  t: StaffTicket;
  view: FlowQueueView;
  call: CallNextOutput | null;
  canVerify: boolean;
  busy: boolean;
  onAct: (path: string, body?: Record<string, unknown>, opts?: { focusNew?: boolean }) => Promise<boolean>;
  onDialog: (d: DialogState) => void;
}) {
  const sp = view.servicePoint;
  const where = view.room ?? view.name;
  const [room, setRoom] = useState(() => defaultRoom(view));
  const verifyHref = `/patients/${t.patient.id}/verify?context=queue_call&entry=queue&next=${encodeURIComponent(`/queues/${sp}?ticket=${t.id}`)}`;
  const called = t.status === "called";
  const nexts = t.stage ? usualNext(t.stage) : [];
  return (
    <div ref={refEl} tabIndex={-1} className="enter-up card overflow-hidden outline-none" role="region" aria-label={`Current patient, ticket ${t.ticketLabel}`}>
      {call && call.similarWaiting.length > 0 && (
        <div className="alert-edge border-b border-alert-edge bg-alert-bg px-4 py-2 pl-6 text-alert-text">
          <p className="flex items-center gap-2 font-bold">
            <IconAlertTriangle size={18} />
            {call.similarWaiting.length + 1} patients with similar names are waiting.
          </p>
          <p className="text-[0.875rem]">Call by full name and year of birth, then check identity at the desk.</p>
        </div>
      )}
      {t.lastCheckFailed && (
        <p role="alert" className="border-b border-danger bg-danger-bg px-4 py-2 text-[0.875rem] font-semibold text-danger-text">
          The last identity check for this ticket failed. If the wrong person came forward, press &ldquo;Wrong person&rdquo;.
        </p>
      )}
      <div className="flex gap-4 p-4">
        <div className="flex flex-none flex-col items-center gap-1">
          <PatientPhoto patientId={t.patient.id} hasPhoto={t.hasPhoto} bedLabel={t.ticketLabel} size={96} alt={`Photo on file for ${t.patient.displayName}`} />
          <span className="text-[0.6875rem] text-subtle">{t.hasPhoto ? "Photo on file" : "No photo on file"}</span>
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <p className="eyebrow w-full">{t.status === "in_service" ? "Now seeing" : "Now calling"}</p>
            <p className="tabular font-heading text-[2.5rem] font-bold leading-none">{t.ticketLabel}</p>
            <span className="chip bg-primary-tint text-primary">
              {t.status === "in_service" ? "Being seen" : `Called${t.announceCount > 1 ? ` x${t.announceCount}` : ""}`}
            </span>
            {t.priority && <PriorityBadge p={t.priority} />}
            {t.similarActive.length > 0 && <NameAlertBadge reason="sounds_alike" size="sm" />}
          </div>
          <p className="mt-2 text-[1.125rem] font-semibold leading-snug">{t.patient.displayName}</p>
          <p className="tabular text-[0.9375rem]">
            Born <b>{t.patient.birthYear ?? "year not known"}</b> | {t.ageYears ?? "?"} years | {sexLong(t.sex)} | MRN ..
            {t.patient.mrnTail}
          </p>
          <p className="tabular text-[0.875rem] text-muted">
            Waited {mins(t.waitedMinutes)}
            {t.recallCount > 0 ? ` | not here ${t.recallCount} of 3` : ""}
            {t.fromStage ? ` | from ${STAGE_LABEL[t.fromStage]}` : ""}
          </p>
          {t.nextAction && (
            <p className="mt-1 text-[0.875rem]">
              <span className="font-semibold">Next: </span>
              {t.nextAction}
              {t.arrivalReason ? ` (sent here: ${t.arrivalReason})` : ""}
            </p>
          )}
          {t.similarActive.length > 0 && (
            <p className="mt-1 text-[0.8125rem] text-alert-text">
              Similar name today:{" "}
              {t.similarActive
                .slice(0, 3)
                .map((s) => `${s.displayName} (${s.ticketLabel}, ${s.where})`)
                .join("; ")}
            </p>
          )}
        </div>
      </div>
      {call?.callScript && (
        <div className="border-t border-line border-l-[3px] border-l-primary bg-primary-tint px-4 py-2">
          <p className="eyebrow">When the patient reaches the desk, confirm</p>
          <p className="text-[0.9375rem] font-medium">{call.callScript.replace(/^Call:\s*/i, "")}</p>
        </div>
      )}
      <div className="border-t border-line bg-surface-2/50 px-4 py-2 text-[0.9375rem]">
        Announce: &ldquo;Ticket {t.ticketLabel} &gt; {where}&rdquo;{" "}
        <span className="text-muted">
          / Tiketi {t.ticketLabel} &gt; {roomSw(where)}
        </span>
      </div>
      <div className="flex flex-wrap gap-2 border-t border-line p-4">
        {called && (
          <>
            {canVerify && (
              <a className="btn btn-primary" href={verifyHref}>
                <IconShield size={18} />
                Arrived: check identity
              </a>
            )}
            <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => void onAct(`/api/queue-tickets/${t.id}/recall`)}>
              Recall (announce again)
            </button>
            <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => void onAct(`/api/queue-tickets/${t.id}/not-here`)}>
              Not here
            </button>
          </>
        )}
        {t.status === "in_service" && t.stage && (
          <>
            {nexts.map((to) =>
              to === "done" ? (
                <button
                  key={to}
                  type="button"
                  className="btn btn-primary"
                  disabled={busy}
                  onClick={() =>
                    void onAct(`/api/queue-tickets/${t.id}/advance`, {
                      to: "done",
                    })
                  }
                >
                  Visit complete
                </button>
              ) : to === "consultation" ? (
                <span key={to} className="flex gap-1">
                  {t.stage !== "lab" && (
                    <>
                      <label htmlFor={`room-${t.id}`} className="sr-only">
                        Consultation room
                      </label>
                      <select id={`room-${t.id}`} className="select min-h-11 w-auto" value={room} onChange={(e) => setRoom(e.target.value)}>
                        {view.points
                          .filter((x) => x.stage === "consultation")
                          .map((x) => (
                            <option key={x.code} value={x.code}>
                              {x.room ?? x.name} ({x.waiting} waiting
                              {x.paused ? ", paused" : ""})
                            </option>
                          ))}
                      </select>
                    </>
                  )}
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={busy}
                    onClick={() => void onAct(`/api/queue-tickets/${t.id}/advance`, t.stage === "lab" ? { to } : { to, servicePoint: room })}
                  >
                    Done: send to {t.stage === "lab" ? "Consultation" : roomName(view.points, room)}
                  </button>
                </span>
              ) : (
                <button
                  key={to}
                  type="button"
                  className="btn btn-primary"
                  disabled={busy}
                  onClick={() => void onAct(`/api/queue-tickets/${t.id}/advance`, { to })}
                >
                  Done: send to {STAGE_LABEL[to]}
                </button>
              ),
            )}
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy}
              onClick={() =>
                onDialog({
                  kind: "send",
                  t,
                  to: STAGES.find((s) => !isUsualStep(t.stage!, s) && s !== t.stage) ?? "pharmacy",
                })
              }
            >
              Other stage
            </button>
          </>
        )}
        {!isFlowTicket(t) && (t.status === "called" || t.status === "in_service") && (
          <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => void onAct(`/api/queue-tickets/${t.id}/served`)}>
            Served
          </button>
        )}
        <button
          type="button"
          className="btn btn-ghost text-danger-text"
          disabled={busy}
          onClick={() => void onAct(`/api/queue-tickets/${t.id}/identity-failed`, {})}
        >
          Wrong person
        </button>
        {isFlowTicket(t) && (
          <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => onDialog({ kind: "transfer", t })}>
            Transfer
          </button>
        )}
        {called && (
          <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => onDialog({ kind: "left", t })}>
            Left without being seen
          </button>
        )}
        {isFlowTicket(t) && (
          <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => onDialog({ kind: "cancel", t })}>
            Cancel visit
          </button>
        )}
      </div>
    </div>
  );
}

function isFlowTicket(t: StaffTicket): boolean {
  return t.visitId !== null && t.stage !== null;
}

function ActionDialogs({
  dialog,
  view,
  busy,
  onClose,
  onAct,
}: {
  dialog: DialogState | null;
  view: FlowQueueView;
  busy: boolean;
  onClose: () => void;
  onAct: (path: string, body?: Record<string, unknown>, opts?: { focusNew?: boolean }) => Promise<boolean>;
}) {
  const [reason, setReason] = useState("");
  const [point, setPoint] = useState("");
  const [to, setTo] = useState<OpdTarget>("pharmacy");
  const [priority, setPriorityValue] = useState<OpdPriority | "">("");
  const [target, setTarget] = useState(String(view.panel.targetMin));
  const reasonId = useId();
  const pointId = useId();
  const key = dialog ? `${dialog.kind}:${"t" in dialog ? dialog.t.id : ""}` : "";

  useEffect(() => {
    setReason("");
    setTarget(String(view.panel.targetMin));
    if (dialog && "t" in dialog) setPriorityValue(dialog.t.priority ?? "");
    if (dialog?.kind === "send") setTo(dialog.to);
    if (dialog?.kind === "transfer") {
      const same = view.points.filter((x) => x.stage === dialog.t.stage && x.code !== dialog.t.servicePoint);
      setPoint(same[0]?.code ?? view.points.find((x) => x.stage && x.code !== dialog.t.servicePoint)?.code ?? "");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const stagePoints = useMemo(() => view.points.filter((x) => x.stage), [view.points]);
  if (!dialog) return null;
  const ok = reason.trim().length >= 3;
  const reasonField = (label: string, required = true) => (
    <div className="flex flex-col gap-1">
      <label htmlFor={reasonId} className="label">
        {label}
        {!required && <span className="text-muted"> (optional)</span>}
      </label>
      <textarea id={reasonId} className="input min-h-20" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} data-autofocus />
    </div>
  );
  const cancelBtn = (
    <button type="button" className="btn btn-secondary" onClick={onClose}>
      Back
    </button>
  );

  switch (dialog.kind) {
    case "skip":
      return (
        <Dialog
          open
          onClose={onClose}
          title={`Call ticket ${dialog.t.ticketLabel} now`}
          description="Calling out of turn is recorded with your reason."
          footer={
            <>
              {cancelBtn}
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy || !ok}
                onClick={() =>
                  void onAct(`/api/queue-tickets/${dialog.t.id}/skip`, {
                    reason: reason.trim(),
                  })
                }
              >
                Call now
              </button>
            </>
          }
        >
          {reasonField("Clinical reason")}
        </Dialog>
      );
    case "transfer":
      return (
        <Dialog
          open
          onClose={onClose}
          title={`Transfer ticket ${dialog.t.ticketLabel}`}
          description="The ticket number stays the same. The patient keeps their place in time for this stage."
          footer={
            <>
              {cancelBtn}
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy || !ok || !point}
                onClick={() =>
                  void onAct(`/api/queue-tickets/${dialog.t.id}/transfer`, {
                    servicePoint: point,
                    reason: reason.trim(),
                  })
                }
              >
                Transfer
              </button>
            </>
          }
        >
          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-1">
              <label htmlFor={pointId} className="label">
                Move to
              </label>
              <select id={pointId} className="select" value={point} onChange={(e) => setPoint(e.target.value)}>
                {stagePoints
                  .filter((x) => x.code !== dialog.t.servicePoint)
                  .map((x) => (
                    <option key={x.code} value={x.code}>
                      {x.room ?? x.name} ({STAGE_LABEL[x.stage as OpdStage]}, {x.waiting} waiting{x.paused ? ", paused" : ""})
                    </option>
                  ))}
              </select>
            </div>
            {reasonField("Reason for the transfer")}
          </div>
        </Dialog>
      );
    case "send": {
      const from = dialog.t.stage!;
      const usual = isUsualStep(from, to);
      return (
        <Dialog
          open
          onClose={onClose}
          title={`Send ticket ${dialog.t.ticketLabel} to another stage`}
          description={usual ? "This is the usual next step." : "This is not the usual order. The reason is recorded."}
          footer={
            <>
              {cancelBtn}
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy || (!usual && !ok)}
                onClick={() =>
                  void onAct(`/api/queue-tickets/${dialog.t.id}/advance`, {
                    to,
                    ...(usual ? {} : { reason: reason.trim() }),
                  })
                }
              >
                {to === "done" ? "Complete the visit" : `Send to ${STAGE_LABEL[to]}`}
              </button>
            </>
          }
        >
          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-1">
              <label htmlFor={pointId} className="label">
                Send to
              </label>
              <select id={pointId} className="select" value={to} onChange={(e) => setTo(e.target.value as OpdTarget)}>
                {[...STAGES.filter((s) => s !== from), "done" as const].map((s) => (
                  <option key={s} value={s}>
                    {s === "done" ? "Visit complete" : STAGE_LABEL[s]}
                    {isUsualStep(from, s) ? "" : " (needs a reason)"}
                  </option>
                ))}
              </select>
            </div>
            {!usual && reasonField("Reason")}
          </div>
        </Dialog>
      );
    }
    case "left":
      return (
        <Dialog
          open
          onClose={onClose}
          title={`Ticket ${dialog.t.ticketLabel} left without being seen`}
          description="The time is recorded and the visit is closed."
          footer={
            <>
              {cancelBtn}
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy}
                onClick={() => void onAct(`/api/queue-tickets/${dialog.t.id}/left`, reason.trim().length >= 3 ? { reason: reason.trim() } : {})}
              >
                Record as left
              </button>
            </>
          }
        >
          {reasonField("Note", false)}
        </Dialog>
      );
    case "cancel":
      return (
        <Dialog
          open
          onClose={onClose}
          tone="danger"
          title={`Cancel visit ${dialog.t.ticketLabel}`}
          description="All open tickets for this visit close. The reason is recorded."
          footer={
            <>
              {cancelBtn}
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy || !ok || !dialog.t.visitId}
                onClick={() =>
                  void onAct(`/api/visits/${dialog.t.visitId}/cancel`, {
                    reason: reason.trim(),
                  })
                }
              >
                Cancel visit
              </button>
            </>
          }
        >
          {reasonField("Reason for cancelling")}
        </Dialog>
      );
    case "priority":
      return (
        <Dialog
          open
          onClose={onClose}
          title={`Priority for ticket ${dialog.t.ticketLabel}`}
          description="Priority patients are called before others, behind earlier priority patients."
          footer={
            <>
              {cancelBtn}
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy}
                onClick={() =>
                  void onAct(`/api/queue-tickets/${dialog.t.id}/priority`, {
                    priority: priority || null,
                  })
                }
              >
                Save priority
              </button>
            </>
          }
        >
          <fieldset className="flex flex-col gap-1">
            <legend className="label">Priority</legend>
            {[...PRIORITIES, ""].map((pr) => (
              <label key={pr || "none"} className="flex min-h-11 items-center gap-2">
                <input type="radio" name="priority" checked={priority === pr} onChange={() => setPriorityValue(pr as OpdPriority | "")} />
                {pr ? PRIORITY_LABEL[pr as OpdPriority] : "No priority"}
              </label>
            ))}
          </fieldset>
        </Dialog>
      );
    case "pause":
      return (
        <Dialog
          open
          onClose={onClose}
          title={`Pause ${view.room ?? view.name}`}
          description="Call next is blocked until you resume. Patients can still join this queue."
          footer={
            <>
              {cancelBtn}
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy}
                onClick={() =>
                  void onAct(`/api/queues/${view.servicePoint}/pause`, {
                    paused: true,
                    ...(ok ? { reason: reason.trim() } : {}),
                  })
                }
              >
                Pause
              </button>
            </>
          }
        >
          {reasonField("Reason shown to staff", false)}
        </Dialog>
      );
    case "target": {
      const n = Number(target);
      const valid = Number.isInteger(n) && n >= 1 && n <= 480;
      return (
        <Dialog
          open
          onClose={onClose}
          title="Wait target for this point"
          description="The longest wait turns red above this target."
          footer={
            <>
              {cancelBtn}
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy || !valid}
                onClick={() =>
                  void onAct(`/api/queues/${view.servicePoint}/settings`, {
                    waitTargetMinutes: n,
                  })
                }
              >
                Save
              </button>
            </>
          }
        >
          <label htmlFor={reasonId} className="label">
            Minutes
          </label>
          <input id={reasonId} className="input" type="number" min={1} max={480} value={target} onChange={(e) => setTarget(e.target.value)} data-autofocus />
        </Dialog>
      );
    }
  }
}

function PatientFinder({
  label,
  action,
  onPick,
}: {
  label: string;
  action: string;
  onPick: (p: PatientSearchItem, priority: OpdPriority | null) => Promise<boolean>;
}) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<PatientSearchItem[] | null>(null);
  const [priority, setPriority] = useState<OpdPriority | "">("");
  const [busy, setBusy] = useState(false);
  const id = useId();
  async function search(e: React.FormEvent) {
    e.preventDefault();
    if (q.trim().length < 2) return;
    setBusy(true);
    const res = await api<PatientSearchItem[]>(`/api/patients?q=${encodeURIComponent(q.trim())}&limit=8`);
    setBusy(false);
    setResults(res.ok ? res.data : []);
  }
  return (
    <section aria-labelledby={`${id}-h`} className="card p-4">
      <h2 id={`${id}-h`} className="text-base font-bold">
        {label}
      </h2>
      <form method="post" onSubmit={search} className="mt-2 flex flex-wrap gap-2">
        <label htmlFor={id} className="sr-only">
          Name or MRN
        </label>
        <input id={id} className="input min-w-0 flex-1" placeholder="Name or MRN" value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" />
        <label htmlFor={`${id}-p`} className="sr-only">
          Priority
        </label>
        <select id={`${id}-p`} className="select w-auto" value={priority} onChange={(e) => setPriority(e.target.value as OpdPriority | "")}>
          <option value="">No priority</option>
          {PRIORITIES.map((p) => (
            <option key={p} value={p}>
              Priority: {PRIORITY_LABEL[p]}
            </option>
          ))}
        </select>
        <button type="submit" className="btn btn-secondary" disabled={busy || q.trim().length < 2}>
          <IconSearch size={18} />
          Find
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
              <button
                type="button"
                className="btn btn-secondary btn-sm min-h-11"
                onClick={async () => {
                  if (await onPick(p, priority || null)) {
                    setResults(null);
                    setQ("");
                  }
                }}
              >
                {action}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function StartVisit() {
  const toast = useToast();
  const router = useRouter();
  return (
    <PatientFinder
      label="Start today's visit"
      action="Start visit"
      onPick={async (p, priority) => {
        const res = await api<{ visitId: string; ticket: StaffTicket }>(`/api/visits`, { body: { patientId: p.id, priority } });
        if (!res.ok) {
          toast.push({ tone: "error", message: res.message });
          return false;
        }
        toast.push({
          tone: "success",
          message: `Ticket ${res.data.ticket.ticketLabel} given to ${p.displayName}.`,
        });
        router.refresh();
        return true;
      }}
    />
  );
}

function AddToQueue({ servicePoint }: { servicePoint: string }) {
  const toast = useToast();
  const router = useRouter();
  return (
    <PatientFinder
      label="Add a patient to this queue"
      action="Add"
      onPick={async (p) => {
        const res = await api<StaffTicket>(`/api/queues/${encodeURIComponent(servicePoint)}/tickets`, { body: { patientId: p.id } });
        if (!res.ok) {
          toast.push({ tone: "error", message: res.message });
          return false;
        }
        toast.push({
          tone: "success",
          message: `Ticket ${res.data.ticketLabel} given to ${p.displayName}.`,
        });
        router.refresh();
        return true;
      }}
    />
  );
}
