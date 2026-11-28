import type { Metadata } from "next";
import Link from "next/link";
import { can } from "@/lib/contracts";
import { getSummary } from "@/lib/services/summary";
import { getPatientRecords, getSourceRecord } from "@/lib/services/records";
import { PatientIdentityHeader } from "@/components/patient/PatientIdentityHeader";
import { PatientTabs } from "@/components/patient/PatientTabs";
import { StructuredSummaryView } from "@/components/summary/StructuredSummaryView";
import { SourcePanelShell } from "@/components/summary/SourcePanelShell";
import { SourceRecordView } from "@/components/summary/SourceRecordView";
import { PendingReviewPanel } from "@/components/summary/PendingReviewPanel";
import { AiNarrative } from "@/components/ai";
import type { RecordMeta } from "@/components/summary/CitationChip";
import { Banner } from "@/components/ui/Banner";
import { ForbiddenPanel } from "@/components/ui/States";
import { fmtDateTime } from "@/components/format";
import { PatientFlowPanel } from "@/components/flow/PatientFlowPanel";
import { getPatientFlow } from "@/lib/services/patientFlow";
import { aiOn, load, requirePermission } from "../../_server/page";
import { gateOn428, loadPatientOrGate, tabsFor } from "../../_server/patient";
import { one, parseEntry, uuidOrUndefined, type SP } from "../../_server/params";

export const metadata: Metadata = { title: "Patient" };

export default async function PatientPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SP> }) {
  const { id } = await params;
  const sp = await searchParams;
  const { session } = await requirePermission("patient.search");
  const entry = parseEntry(one(sp, "entry"));
  const base = `/patients/${id}`;
  const patient = await loadPatientOrGate(session, id, entry, base);
  if (!patient) return <ForbiddenPanel />;
  const tabs = tabsFor(session);

  if (!can(session.role, "summary.view")) {
    return (
      <div className="flex flex-col gap-4">
        <PatientIdentityHeader patient={patient} />
        <PatientTabs patientId={id} active="summary" show={tabs} />
        <Banner tone="info" title="The clinical summary is for nurses and doctors.">
          {tabs.orders ? "Open Orders to act on this patient's orders." : tabs.identity ? "Use the Identity tab to update identity details, the photo or the wristband." : ""}
        </Banner>
      </div>
    );
  }

  const recordId = uuidOrUndefined(one(sp, "record"));
  const [summary, records, record] = await Promise.all([
    load(() => getSummary(session, id)),
    load(() => getPatientRecords(session, id)),
    recordId ? load(() => getSourceRecord(session, recordId)) : Promise.resolve(null),
  ]);
  const flow = can(session.role, "ward.view") ? await load(() => getPatientFlow(session, id)) : null;
  if (!summary.ok) {
    gateOn428(summary.code, id, base, entry);
    return <ForbiddenPanel />;
  }
  const meta = new Map<string, RecordMeta>();
  if (records.ok) for (const r of records.data.confirmed) meta.set(r.id, { origin: r.origin, recordedAt: r.recordedAt, title: r.title });
  const pending = records.ok ? records.data.pendingReview : [];
  const s = summary.data.structured;
  const href = (rid: string) => `${base}?record=${rid}`;
  const panelOpen = !!(record && record.ok);

  return (
    <div className="flex flex-col gap-4">
      <div className="sticky top-[var(--topbar-h)] z-20 -mx-4 bg-bg/95 px-4 pb-2 pt-1 backdrop-blur-[6px] md:-mx-6 md:px-6 xl:-mx-8 xl:px-8">
        <PatientIdentityHeader patient={patient} allergies={s.allergies.map((a) => a.text)} />
      </div>
      <PatientTabs patientId={id} active="summary" show={tabs} recordCount={records.ok ? records.data.confirmed.length : undefined} />
      {flow?.ok && (
        <PatientFlowPanel
          patientId={id}
          admission={flow.data.admission}
          move={flow.data.move}
          canTransfer={can(session.role, "admission.transfer")}
          canDischarge={can(session.role, "admission.discharge")}
          aiEnabled={aiOn()}
          servicePoints={flow.data.servicePoints}
        />
      )}

      <div className={panelOpen ? "lg:grid lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:items-start lg:gap-5" : ""}>
        <div className="min-w-0">
          <div className="card p-4 md:p-5">
            <div className="mb-4 flex flex-col gap-1 border-b border-line pb-3 sm:flex-row sm:items-baseline sm:justify-between">
              <h2 className="font-heading text-[1.125rem] font-bold">Summary</h2>
              <p className="text-[0.75rem] text-muted">
                Built only from {s.recordCount} confirmed {s.recordCount === 1 ? "record" : "records"}. Each line links to its source.
              </p>
            </div>
            {summary.data.aiAvailable && aiOn() && (
              <div className="mb-5">
                <AiNarrative patientId={id} aiEnabled initial={summary.data.ai} stale={summary.data.aiStale} />
              </div>
            )}
            {s.recordCount === 0 ? (
              <p className="text-muted">No confirmed records for this patient yet.</p>
            ) : (
              <StructuredSummaryView summary={s} meta={meta} href={href} active={recordId} />
            )}
            {!summary.data.aiAvailable && <p className="mt-5 text-sm text-muted">Narrative summary is off on this network. This view is built directly from the records.</p>}
            <p className="mt-5 border-t border-line pt-3 text-xs text-muted">
              Updated {fmtDateTime(s.generatedAt)}. {pending.length > 0 ? `${pending.length} possible ${pending.length === 1 ? "record is" : "records are"} not included.` : ""}
            </p>
          </div>

          <div className="mt-4">
            <PendingReviewPanel items={pending} canDecide={can(session.role, "link.decide")} />
          </div>
        </div>

        {record && record.ok && (
          <SourcePanelShell closeHref={base} title={`Source record: ${record.data.title}`}>
            <SourceRecordView record={record.data} />
            <p className="mt-6 border-t border-line pt-3 text-sm text-muted">
              Wrong patient?{" "}
              <Link className="link" href={`/patients/${id}/records?record=${record.data.id}`}>
                See link details
              </Link>
            </p>
          </SourcePanelShell>
        )}
      </div>
    </div>
  );
}
