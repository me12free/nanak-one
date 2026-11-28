"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { ConfirmIdentifier, LinkItem, UndoLinkOutput } from "@/lib/contracts";
import { api } from "@/components/api";
import { Dialog } from "@/components/ui/Dialog";
import { Banner } from "@/components/ui/Banner";
import { useToast } from "@/components/ui/Toast";
import { IconCheck, IconCross, IconQuestion } from "@/components/icons";

const REJECT_REASONS = ["Different date of birth", "Different person with the same name", "Different ID number", "Different sex"];
const SHORTCUTS_KEY = "rr_shortcuts_off";
// Long enough to read which patient the record went to before the next record replaces the screen.
const ADVANCE_AFTER_MS = 1200;

function inField(t: EventTarget | null) {
  const el = t as HTMLElement | null;
  return !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable);
}

export function LinkDecisionBar({
  linkId,
  version,
  status,
  patientLabel,
  nextId,
  prevId,
  canUndo,
  canDecide,
}: {
  linkId: string;
  version: number;
  status: LinkItem["status"];
  patientLabel: string;
  nextId: string | null;
  prevId: string | null;
  canUndo: boolean;
  canDecide: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [undoOpen, setUndoOpen] = useState(false);
  const [idsOpen, setIdsOpen] = useState(false);
  const [idsError, setIdsError] = useState<string | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [conflict, setConflict] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [shortcutsOff, setShortcutsOff] = useState(false);
  const lastUndo = useRef<(() => void) | null>(null);
  const noteId = useId();

  useEffect(() => {
    try {
      setShortcutsOff(localStorage.getItem(SHORTCUTS_KEY) === "1");
    } catch {
      setShortcutsOff(false);
    }
  }, []);

  const goNext = useCallback(() => {
    router.push(nextId ? `/links/${nextId}` : "/links?done=1");
  }, [nextId, router]);

  const undoAfter = useCallback(
    async (item: LinkItem) => {
      const res = await api<UndoLinkOutput>(`/api/links/${item.id}/undo`, {
        body: { expectedVersion: item.version, reason: "Undone straight after confirming" },
      });
      if (res.ok) {
        toast.push({ tone: "info", message: "Undone. The record is back in the queue." });
        router.refresh();
      } else {
        toast.push({ tone: "error", message: res.status === 409 ? "Someone else changed this record. Open it from the queue." : "Your decision wasn't undone. Try again." });
      }
    },
    [router, toast],
  );

  const decide = useCallback(
    async (kind: "confirm" | "reject", reason?: string, identifiers?: ConfirmIdentifier[]) => {
      if (busy || !canDecide || status !== "candidate") return;
      setBusy(true);
      setError(null);
      const confirmReason = reason ?? (note.trim() ? note.trim().slice(0, 200) : undefined);
      const body =
        kind === "confirm"
          ? { expectedVersion: version, ...(confirmReason ? { reason: confirmReason } : {}), ...(identifiers ? { identifiers } : {}) }
          : { expectedVersion: version, reason };
      const res = await api<LinkItem>(`/api/links/${linkId}/${kind}`, { body });
      setBusy(false);
      if (kind === "confirm" && !res.ok && (res.status === 428 || (identifiers && res.status === 422))) {
        setIdsError(res.status === 422 ? res.message : null);
        setIdsOpen(true);
        return;
      }
      if (res.ok) {
        setIdsOpen(false);
        setIdsError(null);
        const item = res.data;
        if (kind === "confirm" && canUndo) {
          const undo = () => void undoAfter(item);
          lastUndo.current = undo;
          toast.push({ tone: "success", message: `Record linked to ${patientLabel}.`, action: { label: "Undo", onClick: undo } });
          setTimeout(() => {
            lastUndo.current = null;
          }, 10000);
        } else {
          toast.push({ tone: "success", message: kind === "confirm" ? `Record linked to ${patientLabel}.` : "Marked as not this patient. The record stays unlinked." });
        }
        setTimeout(goNext, ADVANCE_AFTER_MS);
        return;
      }
      if (res.status === 409) {
        setConflict(res.code === "already_confirmed" ? "This record was already linked to a patient by someone else." : "Someone else decided this record while you were looking at it.");
        return;
      }
      setError(res.status === 0 ? res.message : "Your decision wasn't saved. Try again.");
    },
    [busy, canDecide, status, version, note, linkId, toast, patientLabel, goNext, undoAfter, canUndo],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (shortcutsOff || inField(e.target) || e.altKey || e.metaKey) return;
      if (rejectOpen || undoOpen || idsOpen) return;
      const k = e.key.toLowerCase();
      if ((k === "z" && e.ctrlKey) || (k === "z" && !e.ctrlKey)) {
        if (lastUndo.current) {
          e.preventDefault();
          const u = lastUndo.current;
          lastUndo.current = null;
          u();
        }
        return;
      }
      if (e.ctrlKey) return;
      if (k === "?" || (e.shiftKey && k === "/")) {
        e.preventDefault();
        setHelpOpen(true);
      } else if (k === "j" && nextId) router.push(`/links/${nextId}`);
      else if (k === "k" && prevId) router.push(`/links/${prevId}`);
      else if (k === "c") {
        e.preventDefault();
        void decide("confirm");
      } else if (k === "x") {
        e.preventDefault();
        if (status === "candidate" && canDecide) setRejectOpen(true);
      } else if (k === "u") {
        e.preventDefault();
        goNext();
      } else if (k === "o") {
        const d = document.getElementById("record-details") as HTMLDetailsElement | null;
        if (d) {
          d.open = !d.open;
          d.querySelector("summary")?.focus();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [shortcutsOff, rejectOpen, undoOpen, idsOpen, nextId, prevId, router, decide, status, canDecide, goNext]);

  return (
    <>
      {conflict && (
        <div className="mb-3">
          <Banner
            tone="warn"
            role="alert"
            title={conflict}
            action={
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  setConflict(null);
                  router.refresh();
                }}
              >
                Reload
              </button>
            }
          >
            Reload to see the latest decision before doing anything else.
          </Banner>
        </div>
      )}
      <div className="sticky bottom-[64px] z-20 -mx-4 border-t border-line bg-surface/95 px-4 py-3 shadow-e2 backdrop-blur-[2px] md:bottom-0 md:mx-0 md:rounded-xl md:border md:px-4">
        {status === "candidate" && canDecide ? (
          <div className="flex flex-col gap-3 lg:flex-row lg:items-end">
            <div className="min-w-0 lg:flex-1">
              <label htmlFor={noteId} className="text-sm font-semibold text-muted">
                Note (optional)
              </label>
              <input id={noteId} className="input mt-1 min-h-10 py-2" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3 lg:flex lg:flex-none">
              <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void decide("confirm")}>
                <IconCheck size={18} />
                Confirm link
                <span className="kbd ml-1 hidden border-on-primary/40 bg-transparent text-on-primary lg:inline-block">C</span>
              </button>
              <button type="button" className="btn btn-danger-outline" disabled={busy} onClick={() => setRejectOpen(true)}>
                <IconCross size={18} />
                Not this patient
                <span className="kbd ml-1 hidden lg:inline-block">X</span>
              </button>
              <button type="button" className="btn btn-ghost" disabled={busy} onClick={goNext} title="Leaves the record unlinked for a senior colleague to decide.">
                Unsure
                <span className="kbd ml-1 hidden lg:inline-block">U</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <p className="min-w-0 flex-1 text-[0.9375rem] text-muted">
              {status === "confirmed" ? "This record is linked to this patient." : status === "rejected" ? "Marked as not this patient." : status === "undone" ? "This link was undone." : "You can't decide links."}
            </p>
            {status === "confirmed" && canUndo && (
              <button type="button" className="btn btn-danger-outline" onClick={() => setUndoOpen(true)}>
                Undo link
              </button>
            )}
            <button type="button" className="btn btn-secondary" onClick={goNext}>
              Next record
            </button>
          </div>
        )}
        {error && (
          <p role="alert" className="field-error">
            {error}
          </p>
        )}
        <p className="mt-2 hidden items-center gap-1.5 text-xs text-muted md:flex">
          <IconQuestion size={14} />
          {shortcutsOff ? "Keyboard shortcuts are off." : "Shortcuts: J and K move, C confirms, X rejects, U skips, Z undoes, O opens the record."}
          <button type="button" className="link ml-1" onClick={() => setHelpOpen(true)}>
            {shortcutsOff ? "Turn on" : "All shortcuts"}
          </button>
        </p>
      </div>

      <IdentifierDialog
        open={idsOpen}
        error={idsError}
        busy={busy}
        onClose={() => {
          setIdsOpen(false);
          setIdsError(null);
        }}
        onSubmit={(identifiers, reason) => void decide("confirm", reason, identifiers)}
      />
      <ReasonDialog
        open={rejectOpen}
        title="Not this patient"
        description="Say why, in a few words. The record stays unlinked and this pair is not suggested again."
        confirmLabel="Mark as not this patient"
        quick={REJECT_REASONS}
        onClose={() => setRejectOpen(false)}
        onSubmit={(reason) => {
          setRejectOpen(false);
          void decide("reject", reason);
        }}
      />
      <ReasonDialog
        open={undoOpen}
        title="Undo this link"
        description="The record leaves this patient's chart and summary and goes back to the review queue."
        confirmLabel="Undo link"
        quick={["Linked to the wrong patient", "Clinician reported it does not fit"]}
        onClose={() => setUndoOpen(false)}
        onSubmit={async (reason) => {
          setUndoOpen(false);
          const res = await api<UndoLinkOutput>(`/api/links/${linkId}/undo`, { body: { expectedVersion: version, reason } });
          if (res.ok) {
            toast.push({ tone: "info", message: "Undone. The record is back in the queue." });
            router.refresh();
          } else if (res.status === 409) setConflict("Someone else changed this link while you were looking at it.");
          else toast.push({ tone: "error", message: "Your decision wasn't saved. Try again." });
        }}
      />
      <Dialog open={helpOpen} onClose={() => setHelpOpen(false)} title="Keyboard shortcuts" description="Shortcuts never fire while you type in a field.">
        <table className="w-full text-[0.9375rem]">
          <tbody>
            {[
              ["J / K", "Next / previous record"],
              ["C", "Confirm link"],
              ["X", "Not this patient"],
              ["U", "Unsure, leave for a senior colleague"],
              ["Z or Ctrl+Z", "Undo the last decision (while the message shows)"],
              ["O", "Open the record details"],
              ["?", "Show this list"],
              ["Esc", "Close a dialog"],
            ].map(([k, v]) => (
              <tr key={k} className="border-b border-line last:border-b-0">
                <th scope="row" className="py-2 pr-4 text-left font-mono text-sm font-semibold">
                  {k}
                </th>
                <td className="py-2">{v}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <label className="mt-4 flex min-h-11 cursor-pointer items-center gap-2.5">
          <input
            type="checkbox"
            className="size-5 accent-[var(--primary)]"
            checked={!shortcutsOff}
            onChange={(e) => {
              const off = !e.target.checked;
              setShortcutsOff(off);
              try {
                localStorage.setItem(SHORTCUTS_KEY, off ? "1" : "0");
              } catch {
                /* per-device preference only */
              }
            }}
          />
          Keyboard shortcuts on
        </label>
      </Dialog>
    </>
  );
}

function ReasonDialog({
  open,
  title,
  description,
  confirmLabel,
  quick,
  onClose,
  onSubmit,
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  quick: string[];
  onClose: () => void;
  onSubmit: (reason: string) => void;
}) {
  const [reason, setReason] = useState("");
  const [touched, setTouched] = useState(false);
  const id = useId();
  const valid = reason.trim().length >= 3;
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={title}
      description={description}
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
              if (valid) {
                onSubmit(reason.trim().slice(0, 200));
                setReason("");
                setTouched(false);
              }
            }}
          >
            {confirmLabel}
          </button>
        </>
      }
    >
      <div className="mb-3 flex flex-wrap gap-2">
        {quick.map((q) => (
          <button key={q} type="button" className="btn btn-secondary btn-sm" onClick={() => setReason(q)}>
            {q}
          </button>
        ))}
      </div>
      <label htmlFor={id} className="label">
        Reason
      </label>
      <textarea id={id} className="textarea" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} aria-invalid={touched && !valid ? true : undefined} />
      {touched && !valid && <p className="field-error">Write a reason of at least 3 characters.</p>}
    </Dialog>
  );
}

/** Blind entry: the clerk types what the incoming record says; nothing from the patient on file is shown or prefilled. */
function IdentifierDialog({
  open,
  error,
  busy,
  onClose,
  onSubmit,
}: {
  open: boolean;
  error: string | null;
  busy: boolean;
  onClose: () => void;
  onSubmit: (identifiers: ConfirmIdentifier[], reason?: string) => void;
}) {
  const [dob, setDob] = useState("");
  const [mrn, setMrn] = useState("");
  const [reason, setReason] = useState("");
  const [touched, setTouched] = useState(false);
  const dobId = useId();
  const mrnId = useId();
  const reasonId = useId();
  const mrnOk = /^[A-Za-z0-9]{4}$/.test(mrn.trim());
  const dobOk = dob === "" || /^\d{4}-\d{2}-\d{2}$/.test(dob);
  const reasonOk = dob !== "" || reason.trim().length >= 10;
  const submit = () => {
    setTouched(true);
    if (!mrnOk || !dobOk || !reasonOk) return;
    const ids: ConfirmIdentifier[] = [{ kind: "mrn_last4", value: mrn.trim() }];
    if (dob) ids.unshift({ kind: "dob", value: dob });
    onSubmit(ids, dob ? undefined : reason.trim());
  };
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Check two identifiers"
      description="This patient has a similar name on the ward. Type them from the incoming record or the paper file, not from this screen."
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={submit}>
            {busy ? "Checking" : "Check and link"}
          </button>
        </>
      }
    >
      <form
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        {error && (
          <p role="alert" className="rounded-md border border-danger/40 bg-danger-bg px-3 py-2.5 text-[0.875rem] font-medium text-danger-text">
            {error}
          </p>
        )}
        <div>
          <label htmlFor={dobId} className="label">
            Date of birth
          </label>
          <input id={dobId} type="date" className="input" value={dob} onChange={(e) => setDob(e.target.value)} aria-invalid={touched && !dobOk ? true : undefined} />
          <p className="mt-1 text-xs text-muted">Leave empty only if no date of birth is known.</p>
        </div>
        <div>
          <label htmlFor={mrnId} className="label">
            MRN, last 4 characters
          </label>
          <input
            id={mrnId}
            className="input tabular"
            inputMode="numeric"
            autoComplete="off"
            maxLength={4}
            value={mrn}
            onChange={(e) => setMrn(e.target.value)}
            aria-invalid={touched && !mrnOk ? true : undefined}
          />
          {touched && !mrnOk && <p className="field-error">Enter the last 4 characters of the MRN.</p>}
        </div>
        {dob === "" && (
          <div>
            <label htmlFor={reasonId} className="label">
              Why you are sure (no date of birth)
            </label>
            <textarea id={reasonId} className="textarea min-h-[64px]" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
            {touched && !reasonOk && <p className="field-error">Write at least 10 characters.</p>}
          </div>
        )}
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}
