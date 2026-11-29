import type { Metadata } from "next";
import Link from "next/link";
import { can, type ConsistencyFlag, type FlagExtras } from "@/lib/contracts";
import { listFlags } from "@/lib/services/consistency";
import { getSourceRecord } from "@/lib/services/records";
import { PageHeader } from "@/components/ui/PageHeader";
import { EmptyState, ForbiddenPanel } from "@/components/ui/States";
import { FlagActions } from "@/components/flags/FlagActions";
import { ReassignAction } from "@/components/flags/ReassignAction";
import { CaseReview } from "@/components/ai";
import { SourcePanelShell } from "@/components/summary/SourcePanelShell";
import { SourceRecordView } from "@/components/summary/SourceRecordView";
import { fmtDateTime } from "@/components/format";
import { IconAlertTriangle, IconFile, IconFlag, IconInfo } from "@/components/icons";
import { aiOn, load, requirePermission } from "../_server/page";
import { one, uuidOrUndefined, type SP } from "../_server/params";

export const metadata: Metadata = { title: "Flags" };

const STATUS_TABS = [
  { key: "open", label: "Open" },
  { key: "acknowledged", label: "Acknowledged" },
  { key: "resolved", label: "Resolved" },
  { key: "false_alarm", label: "False alarm" },
] as const;

const SEVERITY = {
  high: { title: "High priority", Icon: IconAlertTriangle, card: "border-line before:absolute before:inset-y-0 before:left-0 before:w-[3px] before:rounded-l-[inherit] before:bg-danger before:content-[''] relative overflow-hidden pl-5", text: "text-danger" },
  medium: { title: "Check soon", Icon: IconFlag, card: "border-line before:absolute before:inset-y-0 before:left-0 before:w-[3px] before:rounded-l-[inherit] before:bg-warn-edge before:content-[''] relative overflow-hidden pl-5", text: "text-warn-text" },
  low: { title: "For information", Icon: IconInfo, card: "border-line", text: "text-muted" },
} as const;

export default async function FlagsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const { session } = await requirePermission("flag.view");
  const statusRaw = one(sp, "status");
  const status = STATUS_TABS.some((t) => t.key === statusRaw) ? (statusRaw as ConsistencyFlag["status"]) : "open";
  const patientId = uuidOrUndefined(one(sp, "patientId"));
  const recordId = uuidOrUndefined(one(sp, "record"));
  const [res, record] = await Promise.all([
    load(() => listFlags(session, { status, patientId })),
    recordId ? load(() => getSourceRecord(session, recordId)) : Promise.resolve(null),
  ]);
  if (!res.ok) return <ForbiddenPanel />;
  const canResolve = can(session.role, "flag.resolve");
  const ai = aiOn();
  const canReassign = can(session.role, "link.undo");
  const extras = (f: ConsistencyFlag) => f as ConsistencyFlag & Partial<FlagExtras>;
  const groups = (["high", "medium", "low"] as const).map((sev) => ({ sev, items: res.data.items.filter((f) => f.severity === sev) })).filter((g) => g.items.length);
  const base = `/flags?status=${status}${patientId ? `&patientId=${patientId}` : ""}`;
  const panel = !!(record && record.ok);

  return (
    <>
      <PageHeader
        title="Flags"
        actions={
          <nav aria-label="Flag status" className="seg">
            {STATUS_TABS.map((t) => (
              <Link key={t.key} href={`/flags?status=${t.key}`} aria-current={t.key === status ? "page" : undefined} className="seg-item">
                {t.label}
              </Link>
            ))}
          </nav>
        }
      >
        Places where a patient&apos;s confirmed records disagree with each other, for example a diagnosis without the lab result that supports it. These are suggestions for staff to check.
      </PageHeader>
      <div className={panel ? "lg:grid lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:items-start lg:gap-5" : ""}>
        <div className="flex min-w-0 flex-col gap-4">
          {groups.length === 0 && <EmptyState title={status === "open" ? "No open flags." : "Nothing here."}>The checks run over confirmed records after every import.</EmptyState>}
          {groups.map(({ sev, items }) => {
            const S = SEVERITY[sev];
            return (
              <section key={sev} aria-labelledby={`sev-${sev}`}>
                <h2 id={`sev-${sev}`} className={`mb-2 flex items-center gap-2 text-[0.875rem] font-semibold ${S.text}`}>
                  <S.Icon size={18} />
                  {S.title}
                  <span className="tabular text-sm text-muted">({items.length})</span>
                </h2>
                <ul className="flex flex-col gap-2.5">
                  {items.map((f) => (
                    <li key={f.id} className={`card px-4 py-3 ${S.card}`}>
                      <div className="flex flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between">
                        <p className="font-semibold">
                          {f.patient.displayName}
                          <span className="tabular ml-2 text-sm font-normal text-muted">
                            MRN ..{f.patient.mrnTail}
                            {f.patient.wardBed ? ` | ${f.patient.wardBed}` : ""}
                          </span>
                        </p>
                        <p className="tabular text-sm text-muted">{fmtDateTime(f.createdAt)}</p>
                      </div>
                      <p className="mt-1 text-[0.875rem] leading-relaxed">{f.message}</p>
                      {extras(f).likelyBelongsTo ? (
                        <p className="alert-edge mt-2 rounded-lg border border-alert-edge bg-alert-bg py-2 pl-4 pr-3 text-sm text-alert-text">
                          Likely belongs to: <span className="font-semibold text-text">{extras(f).likelyBelongsTo?.displayName}</span>
                          {extras(f).likelyBelongsTo?.wardBed ? ` (${extras(f).likelyBelongsTo?.wardBed})` : ""}
                        </p>
                      ) : f.evidence.otherDisplayName && (
                        <p className="alert-edge mt-2 rounded-lg border border-alert-edge bg-alert-bg py-2 pl-4 pr-3 text-sm text-alert-text">
                          Involves another patient with a similar name: <span className="font-semibold text-text">{f.evidence.otherDisplayName}</span>
                        </p>
                      )}
                      {f.status !== "open" && (
                        <p className="mt-2 text-sm text-muted">
                          {f.status === "acknowledged" && f.acknowledgedBy ? `Acknowledged by ${f.acknowledgedBy.displayName}` : ""}
                          {(f.status === "resolved" || f.status === "false_alarm") && f.resolvedBy
                            ? `${f.status === "resolved" ? "Resolved" : "False alarm"} by ${f.resolvedBy.displayName}${f.resolutionReason ? `: ${f.resolutionReason}` : ""}`
                            : ""}
                        </p>
                      )}
                      <div className="mt-2 flex flex-col gap-2 lg:flex-row lg:flex-wrap lg:items-center">
                        <div className="flex flex-col gap-2 empty:hidden sm:flex-row sm:flex-wrap sm:items-center">
                          {f.evidence.sourceRecordIds.length > 0 && (
                            <ul className="flex flex-wrap gap-1.5" aria-label="Evidence records">
                              {f.evidence.sourceRecordIds.map((rid, i) => (
                                <li key={rid}>
                                  <Link
                                    href={`${base}&record=${rid}`}
                                    scroll={false}
                                    aria-current={recordId === rid ? "true" : undefined}
                                    className={`chip min-h-8 border ${recordId === rid ? "border-primary bg-primary text-on-primary" : "border-primary/30 bg-primary-tint text-primary hover:border-primary"}`}
                                  >
                                    <IconFile size={14} />
                                    Source {i + 1}
                                  </Link>
                                </li>
                              ))}
                            </ul>
                          )}
                          {extras(f).askForIdentifier && (
                            <p className="text-[0.8125rem]"><span className="text-muted">Ask for:</span> <span className="font-medium">{extras(f).askForIdentifier?.label}</span></p>
                          )}
                        </div>
                        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap lg:ml-auto lg:justify-end">
                          {canReassign && extras(f).reassign && extras(f).likelyBelongsTo && (f.status === "open" || f.status === "acknowledged") && (
                            <ReassignAction current={f.patient} target={extras(f).likelyBelongsTo!} reassign={extras(f).reassign!} />
                          )}
                          <FlagActions flag={f} canResolve={canResolve} />
                        </div>
                      </div>
                      {(ai || f.latestReview) && (f.status === "open" || f.status === "acknowledged") && (
                        <div className="mt-2.5">
                          <CaseReview kind="consistency_flag" id={f.id} aiEnabled={ai} initial={f.latestReview} />
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
        {record && record.ok && (
          <SourcePanelShell closeHref={base} title={`Source record: ${record.data.title}`}>
            <SourceRecordView record={record.data} />
          </SourcePanelShell>
        )}
      </div>
    </>
  );
}
