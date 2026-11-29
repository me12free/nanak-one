import type { Metadata } from "next";
import Link from "next/link";
import { auditLabel } from "@/components/audit/labels";
import { can } from "@/lib/contracts";
import { getDuplicate, listDuplicates } from "@/lib/services/duplicates";
import { DuplicateCompare } from "@/components/duplicates/DuplicateCompare";
import { DuplicateDecisionBar } from "@/components/duplicates/DuplicateDecisionBar";
import { CaseReview } from "@/components/ai";
import { CONFLICT_TEXT, reasonSentence, strengthWord } from "@/components/links/CompareTable";
import { Banner } from "@/components/ui/Banner";
import { ForbiddenPanel } from "@/components/ui/States";
import { fmtDateTime } from "@/components/format";
import { IconChevronLeft } from "@/components/icons";
import { aiOn, load, requirePermission } from "../../_server/page";

export const metadata: Metadata = { title: "Compare patients" };

const HISTORY: Record<string, string> = {
  "duplicate.scan": "Suggested",
  "duplicate.same_person": "Flagged as same person",
  "duplicate.different_people": "Marked as different people",
  "duplicate.undo": "Undone",
};

export default async function DuplicatePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { session } = await requirePermission("duplicate.decide");
  const [res, list] = await Promise.all([load(() => getDuplicate(session, id)), load(() => listDuplicates(session, { status: "candidate" }))]);
  if (!res.ok) return <ForbiddenPanel backHref="/duplicates" />;
  const d = res.data;
  const ids = list.ok ? list.data.items.map((i) => i.id) : [];
  const pos = ids.indexOf(id);
  const nextId = pos >= 0 ? (ids[pos + 1] ?? null) : (ids.find((x) => x !== id) ?? null);

  return (
    <div className="mx-auto max-w-[1180px]">
      <Link href="/duplicates" className="mb-2 flex w-fit min-h-9 items-center gap-1 rounded-md text-[0.8125rem] text-muted hover:text-text max-md:min-h-11">
        <IconChevronLeft size={16} />
        Possible duplicates
      </Link>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h1 className="text-[1.5rem] leading-tight">Are these two files the same person?</h1>
        <span className={`pill ${d.band === "strong" ? "pill-primary" : "pill-neutral"}`}>{strengthWord(d.band)}</span>
      </div>
      <p className="mt-1 max-w-[110ch] text-[0.875rem] text-muted">{reasonSentence(d)}</p>
      <div className="mt-3 flex flex-col gap-3 empty:hidden">
        {d.conflicts.length > 0 && (
          <Banner tone="danger" role="alert" title="Conflict: check carefully.">
            {d.conflicts.map((c) => CONFLICT_TEXT[c] ?? c).join(". ")}.
          </Banner>
        )}
      </div>
      <div className="card mt-3 px-4 py-3">
        <DuplicateCompare item={d} />
      </div>
      <div className="mt-3 grid gap-3 lg:grid-cols-2 lg:items-start">
        <div className="min-w-0">
          <CaseReview kind="duplicate" id={d.id} aiEnabled={aiOn()} initial={d.latestReview} />
        </div>
        {d.history.length > 0 && (
          <section aria-labelledby="hist-h" className="card min-w-0 px-4 py-3">
            <h2 id="hist-h" className="text-base font-bold">
              History
            </h2>
            <ol className="mt-1.5 flex flex-col gap-1 text-[0.875rem]">
              {d.history.map((h, i) => (
                <li key={i} className="flex flex-wrap gap-x-2">
                  <span className="tabular text-muted">{fmtDateTime(h.at)}</span>
                  <span className="font-medium">{HISTORY[h.action] ?? auditLabel(h.action)}</span>
                  {h.actor && <span>by {h.actor.displayName}</span>}
                  {h.reason && <span className="text-muted">: {h.reason}</span>}
                </li>
              ))}
            </ol>
          </section>
        )}
      </div>
      <div className="h-4" />
      <DuplicateDecisionBar item={d} canDecide={can(session.role, "duplicate.decide")} nextId={nextId} />
    </div>
  );
}
