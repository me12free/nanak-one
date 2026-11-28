"use client";

import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import type { DuplicateItem } from "@/lib/contracts";
import { api } from "@/components/api";
import { Dialog } from "@/components/ui/Dialog";
import { Banner } from "@/components/ui/Banner";
import { useToast } from "@/components/ui/Toast";
import { IconCheck, IconCross, IconUndo } from "@/components/icons";

type Kind = "same-person" | "different-people" | "undo";

const COPY: Record<Kind, { title: string; description: string; button: string; quick: string[]; done: string }> = {
  "same-person": {
    title: "Same person: flag for the records team",
    description:
      "Nothing is changed in the hospital system. Both files stay as they are. The records team is asked to combine them in the hospital system. You can undo this flag.",
    button: "Flag as the same person",
    quick: ["Same ID number", "Same phone and date of birth", "MRN digits swapped"],
    done: "Flagged for the records team as the same person.",
  },
  "different-people": {
    title: "Different people",
    description: "The two files stay separate and this pair is not suggested again. You can undo this.",
    button: "Mark as different people",
    quick: ["Different date of birth", "Different ID number", "Confirmed with the patient"],
    done: "Marked as different people.",
  },
  undo: {
    title: "Undo this decision",
    description: "The pair goes back to the list for review.",
    button: "Undo decision",
    quick: ["Decided by mistake", "New information"],
    done: "Undone. The pair is back in the list.",
  },
};

export function DuplicateDecisionBar({ item, canDecide, nextId }: { item: DuplicateItem; canDecide: boolean; nextId: string | null }) {
  const router = useRouter();
  const toast = useToast();
  const [dialog, setDialog] = useState<Kind | null>(null);
  const [reason, setReason] = useState("");
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [conflict, setConflict] = useState(false);
  const id = useId();

  async function send(kind: Kind) {
    setBusy(true);
    const res = await api<DuplicateItem>(`/api/duplicates/${item.id}/${kind}`, { body: { expectedVersion: item.version, reason: reason.trim().slice(0, 200) } });
    setBusy(false);
    setDialog(null);
    setReason("");
    setTouched(false);
    if (res.ok) {
      const decided = res.data;
      toast.push({
        tone: "success",
        message: COPY[kind].done,
        ...(kind !== "undo"
          ? {
              action: {
                label: "Undo",
                onClick: () =>
                  void api(`/api/duplicates/${decided.id}/undo`, { body: { expectedVersion: decided.version, reason: "Undone straight after deciding" } }).then((r) => {
                    toast.push({ tone: r.ok ? "info" : "error", message: r.ok ? COPY.undo.done : "Not undone. Try again." });
                    router.refresh();
                  }),
              },
            }
          : {}),
      });
      if (kind !== "undo" && nextId) router.push(`/duplicates/${nextId}`);
      else router.refresh();
    } else if (res.status === 409) setConflict(true);
    else toast.push({ tone: "error", message: "Your decision wasn't saved. Try again." });
  }

  const decided = item.status === "same_person" || item.status === "different_people";
  const valid = reason.trim().length >= 3;
  return (
    <>
      {conflict && (
        <div className="mb-3">
          <Banner
            tone="warn"
            role="alert"
            title="Someone else decided this pair while you were looking at it."
            action={
              <button type="button" className="btn btn-secondary" onClick={() => { setConflict(false); router.refresh(); }}>
                Reload
              </button>
            }
          />
        </div>
      )}
      <div className="sticky bottom-[64px] z-20 -mx-4 border-t border-line bg-surface/95 px-4 py-3 shadow-e2 md:bottom-0 md:mx-0 md:rounded-xl md:border">
        {!canDecide ? (
          <p className="text-muted">A records clerk or doctor decides duplicates.</p>
        ) : decided ? (
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <p className="min-w-0 flex-1 font-semibold">
              {item.status === "same_person" ? "Flagged as the same person for the records team." : "Marked as different people."}
              {item.decidedBy && <span className="font-normal text-muted"> By {item.decidedBy.displayName}.</span>}
            </p>
            <button type="button" className="btn btn-secondary" onClick={() => setDialog("undo")}>
              <IconUndo size={18} />
              Undo
            </button>
          </div>
        ) : (
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <p className="min-w-0 flex-1 text-sm text-muted">Nothing is changed in the hospital system. Your decision is a flag for the records team.</p>
            <button type="button" className="btn btn-primary" disabled={busy} onClick={() => setDialog("same-person")}>
              <IconCheck size={18} />
              Same person (flag for records team)
            </button>
            <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => setDialog("different-people")}>
              <IconCross size={18} />
              Different people
            </button>
          </div>
        )}
      </div>
      {dialog && (
        <Dialog
          open
          onClose={() => setDialog(null)}
          title={COPY[dialog].title}
          description={COPY[dialog].description}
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
                  if (valid) void send(dialog);
                }}
              >
                {COPY[dialog].button}
              </button>
            </>
          }
        >
          <div className="mb-3 flex flex-wrap gap-2">
            {COPY[dialog].quick.map((q) => (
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
      )}
    </>
  );
}
