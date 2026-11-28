"use client";

import { useState } from "react";
import { api } from "@/components/api";
import type { AiSummary, AiSummaryOutput } from "@/lib/contracts";
import type { RecordMeta } from "@/components/summary/CitationChip";
import { AiButton, AiLabel, Cites, FALLBACK_TEXT, defaultRecordHref, type RecordHref } from "./shared";

const SECTION: Record<string, string> = {
  problems: "Problems",
  medicines: "Medicines",
  results: "Recent results",
  events: "Recent events",
  allergies: "Allergies",
  contradictions: "Records that disagree",
};
const ORDER = ["allergies", "contradictions", "problems", "medicines", "results", "events"];

/** Optional AI narrative over confirmed records. Renders nothing when AI is off. Never auto-runs. */
export function AiNarrative({
  patientId,
  aiEnabled,
  initial = null,
  stale = false,
  recordHref = defaultRecordHref,
  recordMeta,
}: {
  patientId: string;
  aiEnabled: boolean;
  initial?: AiSummary | null;
  stale?: boolean;
  recordHref?: RecordHref;
  recordMeta?: Record<string, RecordMeta>;
}) {
  const [summary, setSummary] = useState<AiSummary | null>(initial);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  if (!aiEnabled) return null;

  async function run() {
    setBusy(true);
    setNote(null);
    const res = await api<AiSummaryOutput>(`/api/patients/${encodeURIComponent(patientId)}/summary/ai`, { body: {} });
    setBusy(false);
    if (!res.ok) return setNote(res.message);
    if ("ai" in res.data) setSummary(res.data.ai);
    else setNote(FALLBACK_TEXT[res.data.reason] ?? FALLBACK_TEXT.error);
  }

  const groups = ORDER.map((s) => [s, summary?.sentences.filter((x) => x.section === s) ?? []] as const).filter(([, l]) => l.length > 0);

  return (
    <section aria-label="Optional written summary" className="rounded-xl border border-draft-text/30 bg-draft-bg p-4">
      <AiLabel>Optional, AI. Draft summary, check before use. Built only from confirmed records.</AiLabel>
      {summary ? (
        <div className="mt-3 space-y-3">
          {stale && <p className="text-sm font-semibold text-warn-text">New records since this summary.</p>}
          {groups.map(([section, list]) => (
            <div key={section}>
              <h3 className="text-sm font-bold text-text">{SECTION[section]}</h3>
              <ul className="mt-1 space-y-1">
                {list.map((s, i) => (
                  <li key={i} className="text-[0.9375rem] leading-7 text-text">
                    {s.text}
                    <Cites ids={s.sourceRecordIds} meta={recordMeta} href={recordHref} />
                  </li>
                ))}
              </ul>
            </div>
          ))}
          <div className="flex flex-wrap items-center gap-3">
            <AiButton busy={busy} onClick={run}>Refresh summary</AiButton>
            {summary.droppedSentences > 0 && (
              <span className="text-xs text-muted">{summary.droppedSentences} sentence(s) removed because they could not be matched to a record.</span>
            )}
          </div>
        </div>
      ) : (
        <div className="mt-2">
          <p className="mb-2 text-sm text-muted">A short written summary of the records above, with every sentence linked to its source.</p>
          <AiButton busy={busy} onClick={run}>Write a short summary</AiButton>
        </div>
      )}
      <div role="status" aria-live="polite" className="mt-2 text-sm text-muted">{note}</div>
    </section>
  );
}
