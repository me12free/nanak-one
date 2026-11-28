"use client";

import { useState } from "react";
import { api } from "@/components/api";
import type { AiExplanation } from "@/lib/contracts";
import type { RecordMeta } from "@/components/summary/CitationChip";
import { AiButton, AiLabel, Cites, FALLBACK_TEXT, defaultRecordHref, type RecordHref } from "./shared";

type ExplainResponse = { explanation: AiExplanation } | { fallback: true; reason: string };

/** Optional plain-English explanation of a watchdog flag. It never changes the check. */
export function ExplainFlagButton({
  flagId,
  aiEnabled,
  initial = null,
  recordHref = defaultRecordHref,
  recordMeta,
}: {
  flagId: string;
  aiEnabled: boolean;
  initial?: AiExplanation | null;
  recordHref?: RecordHref;
  recordMeta?: Record<string, RecordMeta>;
}) {
  const [explanation, setExplanation] = useState<AiExplanation | null>(initial);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  if (!aiEnabled) return null;

  async function run() {
    setBusy(true);
    setNote(null);
    const res = await api<ExplainResponse>(`/api/watchdog/flags/${encodeURIComponent(flagId)}/explain`, { body: {} });
    setBusy(false);
    if (!res.ok) return setNote(res.message);
    if ("explanation" in res.data) setExplanation(res.data.explanation);
    else setNote(FALLBACK_TEXT[res.data.reason] ?? FALLBACK_TEXT.error);
  }

  return (
    <div className="mt-2">
      {explanation ? (
        <div className="rounded-lg border border-draft-text/30 bg-draft-bg p-3">
          <AiLabel>Explanation (optional, AI). Does not change the check.</AiLabel>
          <p className="mt-1 text-[0.9375rem] leading-7 text-text">
            {explanation.text}
            <Cites ids={explanation.sourceRecordIds} meta={recordMeta} href={recordHref} />
          </p>
        </div>
      ) : (
        <AiButton busy={busy} onClick={run}>Explain this check</AiButton>
      )}
      <div role="status" aria-live="polite" className="mt-1 text-sm text-muted">{note}</div>
    </div>
  );
}
