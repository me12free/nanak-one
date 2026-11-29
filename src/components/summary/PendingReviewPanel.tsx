import Link from "next/link";
import type { PendingReviewItem } from "@/lib/contracts";
import { ORIGIN_LABEL, fmtDate } from "@/components/format";
import { IconChevronDown, IconChevronRight } from "@/components/icons";

export const BAND_WORD: Record<string, string> = { strong: "Strong", possible: "Possible" };

export function PendingReviewPanel({ items, canDecide, defaultOpen = false }: { items: PendingReviewItem[]; canDecide: boolean; defaultOpen?: boolean }) {
  if (items.length === 0) {
    return <p className="rounded-lg border border-line bg-surface px-4 py-3 text-sm text-muted">No possible records waiting for review for this patient.</p>;
  }
  return (
    <details className="group card overflow-hidden" open={defaultOpen}>
      <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2 px-4 py-3 font-semibold [&::-webkit-details-marker]:hidden">
        <IconChevronDown size={18} className="flex-none text-muted transition-transform duration-150 group-[:not([open])]:-rotate-90" />
        <span>
          Possible records, needs review ({items.length}).
          <span className="font-normal text-muted"> Not used in this summary.</span>
        </span>
      </summary>
      <ul className="divide-y divide-line border-t border-line">
        {items.map((it) => {
          const body = (
            <>
              <span className="min-w-0 flex-1">
                <span className="block font-semibold">{it.title}</span>
                <span className="block text-sm text-muted">
                  {ORIGIN_LABEL[it.origin] ?? it.origin} | {fmtDate(it.recordedAt)}
                </span>
              </span>
              <span className="chip flex-none border border-line-strong/50 bg-surface-2 text-text">{BAND_WORD[it.band] ?? it.band} match</span>
              {canDecide && <IconChevronRight size={18} className="flex-none text-muted" />}
            </>
          );
          return (
            <li key={it.linkId}>
              {canDecide ? (
                <Link href={`/links/${it.linkId}`} className="flex min-h-14 items-center gap-3 px-4 py-2.5 hover:bg-surface-2">
                  {body}
                </Link>
              ) : (
                <div className="flex min-h-14 items-center gap-3 px-4 py-2.5">{body}</div>
              )}
            </li>
          );
        })}
      </ul>
      {!canDecide && <p className="border-t border-line px-4 py-2.5 text-sm text-muted">A records clerk or doctor decides whether these belong to this patient.</p>}
    </details>
  );
}
