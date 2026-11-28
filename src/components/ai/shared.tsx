"use client";

import { CitationChip, type RecordMeta } from "@/components/summary/CitationChip";

export type RecordHref = (recordId: string) => string;

export const defaultRecordHref: RecordHref = (id) => `?record=${encodeURIComponent(id)}`;

export const FALLBACK_TEXT: Record<string, string> = {
  disabled: "The optional AI feature is turned off on this server.",
  timeout: "The optional AI feature took too long. The checks above are complete without it.",
  refused: "The optional AI feature declined this request. The checks above are complete without it.",
  validation_failed: "The optional AI text did not pass our source checks, so it is not shown.",
  rate_limited: "The optional AI feature is busy. Try again in a minute.",
  error: "The optional AI feature is unavailable right now.",
};

export function Cites({ ids, meta, href }: { ids: string[]; meta?: Record<string, RecordMeta>; href: RecordHref }) {
  return (
    <>
      {ids.map((id) => (
        <CitationChip key={id} recordId={id} meta={meta?.[id]} href={href(id)} />
      ))}
    </>
  );
}

export function AiLabel({ children }: { children: React.ReactNode }) {
  return <p className="text-xs font-bold uppercase tracking-wide text-draft-text">{children}</p>;
}

export function AiButton({ busy, onClick, children }: { busy: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy}
      aria-busy={busy}
      className="inline-flex min-h-11 items-center rounded-lg border border-draft-text/40 bg-draft-bg px-4 text-[0.9375rem] font-semibold text-draft-text transition-colors duration-150 hover:border-draft-text disabled:opacity-60"
    >
      {busy ? "Working..." : children}
    </button>
  );
}
