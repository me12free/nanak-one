import type { Metadata } from "next";
import Link from "next/link";
import { auditLabel } from "@/components/audit/labels";
import { can } from "@/lib/contracts";
import { getLink, listLinkQueue } from "@/lib/services/links";
import { getSourceRecord } from "@/lib/services/records";
import { CompareTable, CONFLICT_TEXT, reasonSentence, strengthWord } from "@/components/links/CompareTable";
import { LinkDecisionBar } from "@/components/links/LinkDecisionBar";
import { SourceRecordView } from "@/components/summary/SourceRecordView";
import { Banner } from "@/components/ui/Banner";
import { ForbiddenPanel } from "@/components/ui/States";
import { fmtDateTime } from "@/components/format";
import { IconChevronLeft } from "@/components/icons";
import { load, requirePermission } from "../../_server/page";

export const metadata: Metadata = { title: "Compare record" };

const HISTORY_WORD: Record<string, string> = {
  suggested: "Suggested",
  confirmed: "Linked",
  confirm: "Linked",
  rejected: "Marked not this patient",
  reject: "Marked not this patient",
  undone: "Undone",
  undo: "Undone",
};

export default async function LinkComparePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { session } = await requirePermission("link.decide");
  const [res, queue] = await Promise.all([load(() => getLink(session, id)), load(() => listLinkQueue(session, {}))]);
  if (!res.ok) return <ForbiddenPanel backHref="/links" />;
  const link = res.data;
  const record = await load(() => getSourceRecord(session, link.sourceRecord.id));
  const ids = queue.ok ? queue.data.items.map((i) => i.id) : [];
  const pos = ids.indexOf(id);
  const nextId = pos >= 0 ? (ids[pos + 1] ?? null) : (ids.find((x) => x !== id) ?? null);
  const prevId = pos > 0 ? ids[pos - 1] : null;
  const patientLabel = `${link.patient.displayName} (MRN ..${link.patient.mrn.slice(-4)})`;

  return (
    <div className="mx-auto max-w-[1180px]">
      <div className="mb-2 flex items-center justify-between gap-2">
        <Link href="/links" className="inline-flex min-h-9 items-center gap-1 rounded-md text-[0.8125rem] text-muted hover:text-text max-md:min-h-11">
          <IconChevronLeft size={16} />
          Review queue
        </Link>
        {pos >= 0 && (
          <p className="tabular text-sm text-muted">
            {pos + 1} of {ids.length}
            {queue.ok && queue.data.nextCursor ? "+" : ""}
          </p>
        )}
      </div>
      <div className="enter-fade">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h1 className="text-[1.5rem] leading-tight">Is this record for this patient?</h1>
          <span className={`pill ${link.band === "strong" ? "pill-primary" : "pill-neutral"}`}>{strengthWord(link.band)}</span>
        </div>
        <p className="mt-1 max-w-[110ch] text-[0.875rem] text-muted">{reasonSentence(link)}</p>

        <div className="mt-3 flex flex-col gap-3 empty:hidden">
          {link.conflicts.length > 0 && (
            <Banner tone="danger" role="alert" title="Conflict: check carefully before linking.">
              {link.conflicts.map((c) => CONFLICT_TEXT[c] ?? c).join(". ")}.
            </Banner>
          )}
          {link.confirmedElsewhere && (
            <Banner tone="warn" title={`This record is already linked to ${link.confirmedElsewhere.displayName} (MRN ..${link.confirmedElsewhere.mrn.slice(-4)}).`}>
              Undo that link first if it is wrong.
            </Banner>
          )}
          {link.otherOpenCandidates.length > 0 && (
            <Banner tone="info" title="Other possible patients for this record">
              <ul className="mt-1 flex flex-col gap-1">
                {link.otherOpenCandidates.map((o) => (
                  <li key={o.linkId}>
                    <Link href={`/links/${o.linkId}`} className="link">
                      {o.displayName} (MRN ..{o.mrn.slice(-4)})
                    </Link>{" "}
                    <span className="text-muted">{strengthWord(o.band)}</span>
                  </li>
                ))}
              </ul>
            </Banner>
          )}
        </div>

        <div className="card mt-3 overflow-hidden max-md:p-4">
          <CompareTable link={link} />
        </div>

        <div className="mt-3 grid gap-3 lg:grid-cols-2 lg:items-start">
          {record.ok && (
            <details id="record-details" className="card group min-w-0 overflow-hidden">
              <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2 px-4 py-3 font-semibold [&::-webkit-details-marker]:hidden">
                Record details
                <span className="kbd hidden md:inline-block">O</span>
              </summary>
              <div className="border-t border-line p-4">
                <SourceRecordView record={record.data} />
              </div>
            </details>
          )}

          {link.history.length > 0 && (
            <section aria-labelledby="hist-h" className="card min-w-0 px-4 py-3">
              <h2 id="hist-h" className="text-base font-bold">
                History
              </h2>
              <ol className="mt-1.5 flex flex-col gap-1 text-[0.875rem]">
                {link.history.map((h, i) => (
                  <li key={i} className="flex flex-wrap gap-x-2">
                    <span className="tabular text-muted">{fmtDateTime(h.at)}</span>
                    <span className="font-medium">{HISTORY_WORD[h.action] ?? auditLabel(h.action)}</span>
                    {h.actor && <span>by {h.actor.displayName}</span>}
                    {h.reason && <span className="text-muted">: {h.reason}</span>}
                  </li>
                ))}
              </ol>
            </section>
          )}
        </div>
      </div>

      <div className="h-4" />
      <LinkDecisionBar
          linkId={link.id}
          version={link.version}
          status={link.status}
          patientLabel={patientLabel}
          nextId={nextId}
          prevId={prevId}
          canUndo={can(session.role, "link.undo")}
          canDecide={can(session.role, "link.decide")}
        />
    </div>
  );
}
