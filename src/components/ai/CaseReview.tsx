"use client";

import { useState } from "react";
import { api } from "@/components/api";
import type { CaseReviewOutput, CaseReviewSubject, CaseReviewView } from "@/lib/contracts";
import type { RecordMeta } from "@/components/summary/CitationChip";
import { fmtDateTime } from "@/components/format";
import { AiButton, AiLabel, Cites, FALLBACK_TEXT, defaultRecordHref, type RecordHref } from "./shared";

const RECOMMENDATION: Record<CaseReviewView["recommendation"], string> = {
  same_person: "Suggests: probably the same person",
  different_people: "Suggests: probably different people",
  record_misattributed: "Suggests: a record may belong to the other patient",
  needs_more_info: "Suggests: more information is needed",
};
const CONFIDENCE: Record<CaseReviewView["confidence"], string> = { low: "low confidence", medium: "medium confidence", high: "high confidence" };

/** Optional second opinion on a duplicate or a consistency flag. Advisory only: staff decide. */
export function CaseReview({
  kind,
  id,
  aiEnabled,
  initial = null,
  recordHref = defaultRecordHref,
  recordMeta,
}: {
  kind: CaseReviewSubject;
  id: string;
  aiEnabled: boolean;
  initial?: CaseReviewView | null;
  recordHref?: RecordHref;
  recordMeta?: Record<string, RecordMeta>;
}) {
  const [review, setReview] = useState<CaseReviewView | null>(initial);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  if (!aiEnabled && !review) return null;

  async function run() {
    setBusy(true);
    setNote(null);
    const res = await api<CaseReviewOutput>("/api/case-review", { body: { subjectType: kind, subjectId: id } });
    setBusy(false);
    if (!res.ok) return setNote(res.message);
    if (res.data.review) setReview(res.data.review);
    else setNote(FALLBACK_TEXT[res.data.reason ?? "error"] ?? FALLBACK_TEXT.error);
  }

  if (!review) {
    return (
      <section aria-label="Optional review" className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <AiButton busy={busy} onClick={run}>Get a second opinion</AiButton>
        <span className="text-xs text-muted">Optional, advisory only. Names and numbers are removed.</span>
        <div role="status" aria-live="polite" className="w-full text-sm text-muted empty:hidden">{note}</div>
      </section>
    );
  }

  return (
    <section aria-label="Optional review" className="rounded-xl border border-draft-text/30 bg-draft-bg p-4">
      <AiLabel>Optional, AI. Advisory only. Staff decide.</AiLabel>
      {review ? (
        <div className="mt-2 space-y-3">
          <p className="font-semibold text-draft-text">
            {RECOMMENDATION[review.recommendation]} <span className="font-normal">({CONFIDENCE[review.confidence]})</span>
          </p>
          <ul className="space-y-1">
            {review.reasons.map((r, i) => (
              <li key={i} className="text-[0.9375rem] leading-7 text-text">
                {r.text}
                <Cites ids={r.sourceRecordIds} meta={recordMeta} href={recordHref} />
              </li>
            ))}
          </ul>
          {review.askPatient.length > 0 && (
            <div>
              <h3 className="text-sm font-bold text-text">Questions to ask at the desk</h3>
              <ul className="mt-1 list-disc space-y-1 pl-5 text-[0.9375rem] text-text">
                {review.askPatient.map((q, i) => (
                  <li key={i}>{q}</li>
                ))}
              </ul>
            </div>
          )}
          <p className="text-xs text-muted">Written {fmtDateTime(review.createdAt)}.</p>
          {aiEnabled && <AiButton busy={busy} onClick={run}>Ask again</AiButton>}
        </div>
      ) : (
        <div className="mt-2">
          <p className="mb-2 text-sm text-muted">Reads both sides with names and numbers removed and suggests what to check.</p>
          <AiButton busy={busy} onClick={run}>Get a second opinion</AiButton>
        </div>
      )}
      <div role="status" aria-live="polite" className="mt-2 text-sm text-muted">{note}</div>
    </section>
  );
}
