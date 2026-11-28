"use client";

import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import type { FlagExtras, LinkDetail, ReassignLinkOutput } from "@/lib/contracts";
import { api } from "@/components/api";
import { Dialog } from "@/components/ui/Dialog";
import { useToast } from "@/components/ui/Toast";
import { IconSwitch, IconTwoHeads } from "@/components/icons";

export function ReassignAction({
  current,
  target,
  reassign,
}: {
  current: { displayName: string; mrnTail: string; wardBed: string | null };
  target: NonNullable<FlagExtras["likelyBelongsTo"]>;
  reassign: NonNullable<FlagExtras["reassign"]>;
}) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const id = useId();
  const valid = reason.trim().length >= 3;

  async function undo(out: ReassignLinkOutput) {
    const link = await api<LinkDetail>(`/api/links/${out.confirmedLinkId}`);
    if (!link.ok) {
      toast.push({ tone: "error", message: "Not undone. Open the record from the review queue." });
      return;
    }
    const res = await api<ReassignLinkOutput>(`/api/links/${out.confirmedLinkId}/reassign`, {
      body: { toPatientId: out.fromPatientId, reason: "Undone straight after reassigning", expectedVersion: link.data.version },
    });
    toast.push({ tone: res.ok ? "info" : "error", message: res.ok ? "Undone. The record is back with the first patient." : "Not undone. Try again." });
    router.refresh();
  }

  async function send() {
    setBusy(true);
    const res = await api<ReassignLinkOutput>(`/api/links/${reassign.linkId}/reassign`, {
      body: { toPatientId: reassign.toPatientId, reason: reason.trim().slice(0, 200), expectedVersion: reassign.linkVersion },
    });
    setBusy(false);
    setOpen(false);
    if (res.ok) {
      const out = res.data;
      toast.push({ tone: "success", message: `Record moved to ${target.displayName}.`, action: { label: "Undo", onClick: () => void undo(out) } });
      router.refresh();
    } else if (res.status === 409) {
      toast.push({ tone: "error", message: "Someone else changed this record. Showing the latest." });
      router.refresh();
    } else toast.push({ tone: "error", message: "Not moved. Try again." });
  }

  return (
    <>
      <button type="button" className="btn btn-secondary btn-sm min-h-11" onClick={() => setOpen(true)}>
        <IconSwitch size={16} />
        Reassign to the right patient
      </button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="Move this record to the right patient?"
        description="The record leaves this chart and is linked to the other patient in one step. Nothing is changed in the hospital system. You can undo it."
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setOpen(false)}>
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy}
              onClick={() => {
                setTouched(true);
                if (valid) void send();
              }}
            >
              Move the record
            </button>
          </>
        }
      >
        <div className="mb-4 grid gap-2 sm:grid-cols-2">
          <div className="rounded-lg border border-line p-3">
            <p className="text-xs font-bold uppercase tracking-wide text-muted">From</p>
            <p className="mt-1 font-semibold">{current.displayName}</p>
            <p className="tabular text-sm text-muted">
              MRN ..{current.mrnTail}
              {current.wardBed ? ` | ${current.wardBed}` : ""}
            </p>
          </div>
          <div className="alert-edge rounded-lg border border-alert-edge bg-alert-bg p-3 pl-4 text-alert-text">
            <p className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide">
              <IconTwoHeads size={14} />
              To
            </p>
            <p className="mt-1 font-semibold text-text">{target.displayName}</p>
            <p className="tabular text-sm">
              {target.mrnTail ? `MRN ..${target.mrnTail}` : ""}
              {target.wardBed ? ` | ${target.wardBed}` : ""}
            </p>
          </div>
        </div>
        <label htmlFor={id} className="label">
          Reason
        </label>
        <textarea id={id} className="textarea" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} aria-invalid={touched && !valid ? true : undefined} />
        {touched && !valid && <p className="field-error">Write a reason of at least 3 characters.</p>}
      </Dialog>
    </>
  );
}
