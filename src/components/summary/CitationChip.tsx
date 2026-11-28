import Link from "next/link";
import { ORIGIN_LABEL, fmtDate, fmtShortDate } from "@/components/format";

export interface RecordMeta {
  origin: string;
  recordedAt: string;
  title: string;
}

export function CitationChip({ recordId, meta, href, active }: { recordId: string; meta?: RecordMeta; href: string; active?: boolean }) {
  const label = meta ? `${ORIGIN_LABEL[meta.origin] ?? meta.origin} ${fmtShortDate(meta.recordedAt)}` : "Source";
  const a11y = meta ? `Source: ${meta.title}, ${fmtDate(meta.recordedAt)}. Open record.` : "Open source record.";
  return (
    <Link
      href={href}
      scroll={false}
      aria-label={a11y}
      aria-current={active ? "true" : undefined}
      data-record={recordId}
      className={`relative ml-1 inline-flex h-[22px] items-center gap-1 whitespace-nowrap rounded-[5px] border px-1.5 align-[1px] text-[0.75rem] font-medium leading-none transition-colors duration-150 before:absolute before:-inset-x-1 before:-inset-y-2.5 before:content-[''] ${active ? "border-primary bg-primary text-on-primary" : "border-primary/20 bg-primary-tint text-primary hover:border-primary/60 hover:bg-primary-soft"}`}
    >
      <svg aria-hidden="true" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
        <path d="M14 3H7a2 2 0 00-2 2v14a2 2 0 002 2h10a2 2 0 002-2V8z" />
        <path d="M14 3v5h5" />
      </svg>
      <span aria-hidden="true" className="tabular">{label}</span>
    </Link>
  );
}
