"use client";

import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import type { ConsistencyFlag } from "@/lib/contracts";
import { api } from "@/components/api";
import { Dialog } from "@/components/ui/Dialog";
import { useToast } from "@/components/ui/Toast";

type Kind = "resolve" | "false-alarm";

export function FlagActions({ flag, canResolve }: { flag: ConsistencyFlag; canResolve: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<Kind | null>(null);
  const [reason, setReason] = useState("");
  const [touched, setTouched] = useState(false);
  const id = useId();
  const open = flag.status === "open" || flag.status === "acknowledged";
  if (!open) return null;

  async function send(path: "acknowledge" | Kind, body: Record<string, unknown>, done: string) {
    setBusy(true);
    const res = await api<ConsistencyFlag>(`/api/flags/${flag.id}/${path}`, { body: { expectedVersion: flag.version, ...body } });
    setBusy(false);
    if (res.ok) {
      toast.push({ tone: "success", message: done });
      setDialog(null);
      setReason("");
      router.refresh();
    } else if (res.status === 409) {
      toast.push({ tone: "error", message: "Someone else updated this flag. Showing the latest." });
      router.refresh();
    } else toast.push({ tone: "error", message: "Not saved. Try again." });
  }

  const valid = reason.trim().length >= 3;
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
      {canResolve && (
        <button type="button" className="btn btn-primary btn-sm min-h-11" disabled={busy} onClick={() => setDialog("resolve")}>
          Resolve
        </button>
      )}
      {flag.status === "open" && (
        <button type="button" className="btn btn-secondary btn-sm min-h-11" disabled={busy} onClick={() => void send("acknowledge", {}, "Flag acknowledged.")}>
          Acknowledge
        </button>
      )}
      {canResolve && (
        <button type="button" className="btn btn-ghost btn-sm min-h-11" disabled={busy} onClick={() => setDialog("false-alarm")}>
          False alarm
        </button>
      )}
      <Dialog
        open={dialog !== null}
        onClose={() => setDialog(null)}
        title={dialog === "resolve" ? "Resolve this flag" : "Mark as a false alarm"}
        description={
          dialog === "resolve"
            ? "Say what was done, for example the record that was corrected in the hospital system."
            : "Say why the records do not actually disagree. This helps tune the checks."
        }
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setDialog(null)}>
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy}
              onClick={() => {
                setTouched(true);
                if (valid && dialog) void send(dialog, { reason: reason.trim().slice(0, 200) }, dialog === "resolve" ? "Flag resolved." : "Marked as a false alarm.");
              }}
            >
              {dialog === "resolve" ? "Resolve" : "Mark as false alarm"}
            </button>
          </>
        }
      >
        <label htmlFor={id} className="label">
          Reason
        </label>
        <textarea id={id} className="textarea" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} aria-invalid={touched && !valid ? true : undefined} />
        {touched && !valid && <p className="field-error">Write a reason of at least 3 characters.</p>}
      </Dialog>
    </div>
  );
}
