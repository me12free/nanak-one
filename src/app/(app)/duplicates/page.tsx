import type { Metadata } from "next";
import Link from "next/link";
import type { DuplicateStatus } from "@/lib/contracts";
import { listDuplicates } from "@/lib/services/duplicates";
import { PageHeader } from "@/components/ui/PageHeader";
import { EmptyState, ForbiddenPanel } from "@/components/ui/States";
import { CONFLICT_TEXT, strengthWord } from "@/components/links/CompareTable";
import { fmtDate } from "@/components/format";
import { IconAlertTriangle, IconChevronRight } from "@/components/icons";
import { load, requirePermission } from "../_server/page";
import { one, type SP } from "../_server/params";

export const metadata: Metadata = { title: "Duplicates" };

const TABS: { key: DuplicateStatus; label: string }[] = [
  { key: "candidate", label: "To review" },
  { key: "same_person", label: "Same person" },
  { key: "different_people", label: "Different people" },
];

export default async function DuplicatesPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const { session } = await requirePermission("duplicate.decide");
  const s = one(sp, "status");
  const status = TABS.some((t) => t.key === s) ? (s as DuplicateStatus) : "candidate";
  const cursor = one(sp, "cursor");
  const res = await load(() => listDuplicates(session, { status, cursor: cursor && cursor.length <= 200 ? cursor : undefined }));
  if (!res.ok) return <ForbiddenPanel />;
  const { items, nextCursor } = res.data;
  return (
    <>
      <PageHeader
        title="Possible duplicate patients"
        actions={
          <nav aria-label="Status" className="seg">
            {TABS.map((t) => (
              <Link key={t.key} href={`/duplicates?status=${t.key}`} aria-current={t.key === status ? "page" : undefined} className="seg-item">
                {t.label}
              </Link>
            ))}
          </nav>
        }
      >
        Two files that may be the same person, for example registered twice or with MRN digits swapped. Nothing is changed in the hospital system: a decision here is a flag for the records team.
      </PageHeader>
      {items.length === 0 ? (
        <EmptyState title={status === "candidate" ? "No possible duplicates waiting for review." : "Nothing here yet."} />
      ) : (
        <div className="card overflow-hidden">
          <div aria-hidden="true" className="hidden grid-cols-[minmax(0,1fr)_2rem_minmax(0,1fr)_7rem_1.25rem] gap-4 border-b border-line bg-surface-2 px-4 py-2 text-[0.6875rem] font-medium uppercase tracking-[0.05em] text-muted md:grid">
            <span>File A</span>
            <span />
            <span>File B</span>
            <span>Match</span>
            <span />
          </div>
          <ul className="divide-y divide-[var(--border)]">
            {items.map((d) => (
              <li key={d.id}>
                <Link
                  href={`/duplicates/${d.id}`}
                  className={`group grid min-h-[52px] items-center gap-x-4 gap-y-1.5 px-4 py-2 transition-colors duration-150 hover:bg-surface-2/70 md:grid-cols-[minmax(0,1fr)_2rem_minmax(0,1fr)_7rem_1.25rem] ${d.conflicts.length ? "danger-edge pl-5" : ""}`}
                >
                  {[d.patientA, d.patientB].map((p, i) => (
                    <span key={p.id} className={`min-w-0 ${i === 1 ? "md:col-start-3" : ""}`}>
                      <span className="block truncate font-medium group-hover:text-primary">{p.displayName}</span>
                      <span className="tabular block text-[0.75rem] text-muted">
                        <span className="font-mono">{p.mrn}</span>
                        <span className="text-subtle"> / registered {fmtDate(p.createdAt)}</span>
                      </span>
                    </span>
                  ))}
                  <span aria-hidden="true" className="hidden size-7 place-items-center rounded-full border border-line bg-surface text-[0.625rem] font-bold text-subtle md:col-start-2 md:row-start-1 md:grid">
                    vs
                  </span>
                  <span className="flex flex-col items-start gap-0.5">
                    <span className={`pill ${d.band === "strong" ? "pill-primary" : "pill-neutral"}`}>{strengthWord(d.band).replace(/ match$/i, "")}</span>
                    {d.conflicts.length > 0 && (
                      <span className="flex items-center gap-1 text-[0.6875rem] font-medium text-danger">
                        <IconAlertTriangle size={12} />
                        {d.conflicts.map((c) => CONFLICT_TEXT[c] ?? c).join(". ")}
                      </span>
                    )}
                  </span>
                  <IconChevronRight size={16} className="hidden text-subtle transition-transform duration-150 group-hover:translate-x-0.5 md:block" />
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
      {nextCursor && (
        <div className="mt-4">
          <Link href={`/duplicates?status=${status}&cursor=${encodeURIComponent(nextCursor)}`} className="btn btn-secondary">
            Show more
          </Link>
        </div>
      )}
    </>
  );
}
