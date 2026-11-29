import type { Metadata } from "next";
import Link from "next/link";
import { listLinkQueue } from "@/lib/services/links";
import { PageHeader } from "@/components/ui/PageHeader";
import { EmptyState, ForbiddenPanel } from "@/components/ui/States";
import { Banner } from "@/components/ui/Banner";
import { CONFLICT_TEXT, strengthWord } from "@/components/links/CompareTable";
import { ORIGIN_LABEL, fmtDate, fmtRelative } from "@/components/format";
import { IconAlertTriangle, IconChevronRight } from "@/components/icons";
import { load, requirePermission } from "../_server/page";
import { one, type SP } from "../_server/params";

export const metadata: Metadata = { title: "Review queue" };

export default async function LinkQueuePage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const { session } = await requirePermission("link.decide");
  const bandParam = one(sp, "band");
  const band = bandParam === "strong" || bandParam === "possible" ? bandParam : undefined;
  const cursor = one(sp, "cursor");
  const res = await load(() => listLinkQueue(session, { band, cursor: cursor && cursor.length <= 200 ? cursor : undefined }));
  if (!res.ok) return <ForbiddenPanel />;
  const { items, nextCursor } = res.data;
  const now = new Date();
  const filters: { key: string; label: string; href: string; on: boolean }[] = [
    { key: "all", label: "All", href: "/links", on: !band },
    { key: "strong", label: "Strong", href: "/links?band=strong", on: band === "strong" },
    { key: "possible", label: "Possible", href: "/links?band=possible", on: band === "possible" },
  ];
  return (
    <>
      <PageHeader
        title="Review queue"
        meta={<span className="tabular">{items.length}{nextCursor ? "+" : ""} waiting{band ? `, ${band} matches` : ""}</span>}
        actions={
          <nav aria-label="Filter by match strength" className="seg">
            {filters.map((f) => (
              <Link key={f.key} href={f.href} aria-current={f.on ? "page" : undefined} className="seg-item">
                {f.label}
              </Link>
            ))}
          </nav>
        }
      >
        Incoming records that may belong to a patient. Nothing is linked until you confirm.
      </PageHeader>
      {one(sp, "done") && (
        <div className="mb-4">
          <Banner tone="success" title="You reached the end of the queue." />
        </div>
      )}
      {items.length === 0 ? (
        <EmptyState title="No records waiting for review." />
      ) : (
        <div className="card overflow-hidden">
          <div aria-hidden="true" className="hidden grid-cols-[minmax(0,1.3fr)_minmax(0,1.6fr)_minmax(0,1fr)_7.5rem_5.5rem_1.25rem] gap-4 border-b border-line bg-surface-2 px-4 py-2 text-[0.6875rem] font-medium uppercase tracking-[0.05em] text-muted md:grid">
            <span>Patient</span>
            <span>Incoming record</span>
            <span>Written as</span>
            <span>Match</span>
            <span className="text-right">Waiting</span>
            <span />
          </div>
          <ul className="divide-y divide-[var(--border)]">
            {items.map((it, i) => {
              const reasons = it.features.filter((f) => f.outcome === "match" || f.outcome === "partial").length;
              return (
                <li key={it.id} className={i === 0 ? "enter-fade" : ""}>
                  <Link
                    href={`/links/${it.id}`}
                    className={`group relative grid min-h-[52px] items-center gap-x-4 gap-y-1 px-4 py-2 transition-colors duration-150 hover:bg-surface-2/70 md:grid-cols-[minmax(0,1.3fr)_minmax(0,1.6fr)_minmax(0,1fr)_7.5rem_5.5rem_1.25rem] ${it.conflicts.length ? "danger-edge pl-5" : ""}`}
                  >
                    <span className="min-w-0">
                      <span className="block truncate font-medium group-hover:text-primary">{it.patient.displayName}</span>
                      {it.conflicts.length > 0 && (
                        <span className="mt-0.5 flex items-center gap-1 text-[0.75rem] font-medium text-danger">
                          <IconAlertTriangle size={13} />
                          {it.conflicts.map((c) => CONFLICT_TEXT[c] ?? c).join(". ")}
                        </span>
                      )}
                    </span>
                    <span className="min-w-0 text-[0.8125rem] text-muted">
                      <span className="block truncate">
                        <span className="font-medium text-text">{ORIGIN_LABEL[it.sourceRecord.origin] ?? it.sourceRecord.origin}</span> {it.sourceRecord.title}
                      </span>
                      <span className="tabular block text-[0.75rem] text-subtle">{fmtDate(it.sourceRecord.recordedAt)}</span>
                    </span>
                    <span className="min-w-0 truncate text-[0.8125rem]">
                      <span className="text-muted md:hidden">Written as </span>
                      {it.sourceRecord.rawName}
                    </span>
                    <span className="flex flex-col items-start gap-0.5">
                      <span className={`pill ${it.band === "strong" ? "pill-primary" : "pill-neutral"}`}>{strengthWord(it.band).replace(/ match$/i, "")}</span>
                      <span className="text-[0.6875rem] text-subtle">
                        {reasons} {reasons === 1 ? "reason" : "reasons"}
                      </span>
                    </span>
                    <span className="tabular text-[0.75rem] text-muted md:text-right">{fmtRelative(it.suggestedAt, now).replace(" ago", "")}</span>
                    <IconChevronRight size={16} className="hidden flex-none text-subtle transition-transform duration-150 group-hover:translate-x-0.5 md:block" />
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {nextCursor && (
        <div className="mt-4">
          <Link href={`/links?${band ? `band=${band}&` : ""}cursor=${encodeURIComponent(nextCursor)}`} className="btn btn-secondary">
            Show more
          </Link>
        </div>
      )}
    </>
  );
}
