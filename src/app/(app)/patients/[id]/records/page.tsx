import type { Metadata } from "next";
import Link from "next/link";
import { can } from "@/lib/contracts";
import { getPatientRecords, getSourceRecord } from "@/lib/services/records";
import { PatientIdentityHeader } from "@/components/patient/PatientIdentityHeader";
import { PatientTabs } from "@/components/patient/PatientTabs";
import { PendingReviewPanel } from "@/components/summary/PendingReviewPanel";
import { SourcePanelShell } from "@/components/summary/SourcePanelShell";
import { SourceRecordView } from "@/components/summary/SourceRecordView";
import { EmptyState, ForbiddenPanel } from "@/components/ui/States";
import { ORIGIN_LABEL, fmtDate } from "@/components/format";
import { load, requirePermission } from "../../../_server/page";
import { gateOn428, loadPatientOrGate, tabsFor } from "../../../_server/patient";
import { one, parseEntry, uuidOrUndefined, type SP } from "../../../_server/params";

export const metadata: Metadata = { title: "Records" };

export default async function RecordsPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SP> }) {
  const { id } = await params;
  const sp = await searchParams;
  const { session } = await requirePermission("summary.view");
  const entry = parseEntry(one(sp, "entry"));
  const base = `/patients/${id}/records`;
  const patient = await loadPatientOrGate(session, id, entry, base);
  if (!patient) return <ForbiddenPanel />;
  const recordId = uuidOrUndefined(one(sp, "record"));
  const [records, record] = await Promise.all([
    load(() => getPatientRecords(session, id)),
    recordId ? load(() => getSourceRecord(session, recordId)) : Promise.resolve(null),
  ]);
  if (!records.ok) {
    gateOn428(records.code, id, base, entry);
    return <ForbiddenPanel />;
  }
  const { confirmed, pendingReview } = records.data;
  const canUndo = can(session.role, "link.undo");
  const open = !!(record && record.ok);
  return (
    <div className="flex flex-col gap-4">
      <PatientIdentityHeader patient={patient} />
      <PatientTabs patientId={id} active="records" show={tabsFor(session)} recordCount={confirmed.length} />
      <div className={`lg:grid lg:items-start lg:gap-5 ${open ? "lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]" : "lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]"}`}>
        <div className="flex min-w-0 flex-col gap-3">
          <h2 className="flex items-center gap-2 text-[0.9375rem] font-semibold">
            Confirmed records <span className="tabular rounded-full bg-surface-3 px-1.5 text-[0.6875rem] text-muted">{confirmed.length}</span>
          </h2>
          {confirmed.length === 0 ? (
            <EmptyState title="No confirmed records yet." />
          ) : (
            <ul className="card divide-y divide-[var(--border)] overflow-hidden">
              {confirmed.map((r) => (
                <li key={r.id} className={`flex flex-col gap-2 px-4 py-2.5 transition-colors duration-150 hover:bg-surface-2/50 sm:flex-row sm:items-center ${recordId === r.id ? "bg-primary-tint/60" : ""}`}>
                  <span className="pill pill-neutral hidden w-24 flex-none justify-center sm:inline-flex">{ORIGIN_LABEL[r.origin] ?? r.origin}</span>
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">{r.title}</p>
                    {r.highlights.length > 0 && <p className="truncate text-[0.8125rem] text-muted">{r.highlights.join(". ")}</p>}
                    <p className="tabular mt-0.5 text-[0.75rem] text-subtle">
                      <span className="sm:hidden">{ORIGIN_LABEL[r.origin] ?? r.origin}, </span>
                      {fmtDate(r.recordedAt)}
                      {" / "}
                      {r.linkMethod === "origin" ? "Registered to this patient" : `Linked${r.confirmedBy ? ` by ${r.confirmedBy}` : ""}${r.confirmedAt ? ` on ${fmtDate(r.confirmedAt)}` : ""}`}
                    </p>
                  </div>
                  <div className="flex flex-none gap-2">
                    <Link href={`${base}?record=${r.id}`} scroll={false} className="btn btn-secondary btn-sm">
                      Open
                    </Link>
                    {canUndo && r.linkMethod !== "origin" && (
                      <Link href={`/links/${r.linkId}`} className="btn btn-ghost btn-sm text-danger">
                        Not this patient?
                      </Link>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
          {open && <PendingReviewPanel items={pendingReview} canDecide={can(session.role, "link.decide")} />}
        </div>
        {record && record.ok ? (
          <SourcePanelShell closeHref={base} title={`Source record: ${record.data.title}`}>
            <SourceRecordView record={record.data} />
          </SourcePanelShell>
        ) : (
          <div className="mt-3 min-w-0 lg:sticky lg:top-[calc(var(--topbar-h)+16px)] lg:mt-0">
            <PendingReviewPanel items={pendingReview} canDecide={can(session.role, "link.decide")} defaultOpen />
          </div>
        )}
      </div>
    </div>
  );
}
