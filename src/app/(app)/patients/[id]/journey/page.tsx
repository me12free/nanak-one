import type { Metadata } from "next";
import Link from "next/link";
import { getJourney } from "@/lib/services/journey";
import { getSourceRecord } from "@/lib/services/records";
import { PatientIdentityHeader } from "@/components/patient/PatientIdentityHeader";
import { PatientTabs } from "@/components/patient/PatientTabs";
import { JourneyTimeline } from "@/components/journey/JourneyTimeline";
import { StayTimeline } from "@/components/flow/StayTimeline";
import { patientStay } from "@/lib/services/patientFlow";
import { SourcePanelShell } from "@/components/summary/SourcePanelShell";
import { SourceRecordView } from "@/components/summary/SourceRecordView";
import { EmptyState, ForbiddenPanel } from "@/components/ui/States";
import { fmtDate } from "@/components/format";
import { load, requirePermission } from "../../../_server/page";
import { gateOn428, loadPatientOrGate, tabsFor } from "../../../_server/patient";
import { one, parseEntry, uuidOrUndefined, type SP } from "../../../_server/params";

export const metadata: Metadata = { title: "Journey" };

function shiftDay(d: string, n: number): string {
  const t = new Date(`${d}T12:00:00Z`);
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
}

export default async function JourneyPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SP> }) {
  const { id } = await params;
  const sp = await searchParams;
  const { session } = await requirePermission("patient.search");
  const entry = parseEntry(one(sp, "entry"));
  const base = `/patients/${id}/journey`;
  const patient = await loadPatientOrGate(session, id, entry, base);
  if (!patient) return <ForbiddenPanel />;
  const dateRaw = one(sp, "date");
  const date = dateRaw && /^\d{4}-\d{2}-\d{2}$/.test(dateRaw) ? dateRaw : undefined;
  const recordId = uuidOrUndefined(one(sp, "record"));
  const [res, record] = await Promise.all([
    load(() => getJourney(session, id, { date, entry })),
    recordId ? load(() => getSourceRecord(session, recordId)) : Promise.resolve(null),
  ]);
  if (!res.ok) {
    gateOn428(res.code, id, base, entry);
    return <ForbiddenPanel />;
  }
  const day = res.data.date;
  const q = (extra: string) => `${base}?date=${day}${extra}`;
  const flagged = res.data.events.reduce((n, e) => n + e.flags.length, 0);
  const panel = !!(record && record.ok);

  const stay = await load(() => patientStay(session, id));
  return (
    <div className="flex flex-col gap-4">
      <PatientIdentityHeader patient={patient} />
      <PatientTabs patientId={id} active="journey" show={tabsFor(session)} />
      {stay?.ok && <StayTimeline events={stay.data.events} />}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-bold">Journey on {fmtDate(`${day}T12:00:00+03:00`)}</h2>
          <p className="text-sm text-muted">
            {res.data.events.length} {res.data.events.length === 1 ? "step" : "steps"}
            {flagged > 0 ? `, ${flagged} ${flagged === 1 ? "flag" : "flags"}` : ""}. Every step checked against the same patient.
          </p>
        </div>
        <nav aria-label="Day" className="seg">
          <Link className="seg-item" href={`${base}?date=${shiftDay(day, -1)}`}>
            Previous day
          </Link>
          <Link className="seg-item" href={base}>
            Today
          </Link>
          <Link className="seg-item" href={`${base}?date=${shiftDay(day, 1)}`}>
            Next day
          </Link>
        </nav>
      </div>
      <div className={panel ? "lg:grid lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:items-start lg:gap-5" : ""}>
        <div className="min-w-0">
          {res.data.events.length === 0 ? (
            <EmptyState title="Nothing recorded for this patient on this day." />
          ) : (
            <JourneyTimeline events={res.data.events} recordHref={(rid) => q(`&record=${rid}`)} />
          )}
        </div>
        {record && record.ok && (
          <SourcePanelShell closeHref={q("")} title={`Source record: ${record.data.title}`}>
            <SourceRecordView record={record.data} />
          </SourcePanelShell>
        )}
      </div>
    </div>
  );
}
