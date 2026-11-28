import type { Metadata } from "next";
import { can } from "@/lib/contracts";
import { PatientIdentityHeader } from "@/components/patient/PatientIdentityHeader";
import { PatientTabs } from "@/components/patient/PatientTabs";
import { IdentityTools } from "@/components/patient/IdentityTools";
import { ForbiddenPanel } from "@/components/ui/States";
import { ageLabel, fmtDob, sexShort } from "@/components/format";
import { requirePermission } from "../../../_server/page";
import { loadPatientOrGate, tabsFor } from "../../../_server/patient";
import { one, parseEntry, type SP } from "../../../_server/params";

export const metadata: Metadata = { title: "Identity" };

export default async function IdentityPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SP> }) {
  const { id } = await params;
  const sp = await searchParams;
  const { session } = await requirePermission("identity.profile.edit", "wristband.issue", "photo.capture");
  const entry = parseEntry(one(sp, "entry"));
  const patient = await loadPatientOrGate(session, id, entry, `/patients/${id}/identity`);
  if (!patient) return <ForbiddenPanel />;
  return (
    <div className="flex flex-col gap-4">
      <PatientIdentityHeader patient={patient} />
      <PatientTabs patientId={id} active="identity" show={tabsFor(session)} />
      <IdentityTools
        patientId={id}
        profile={patient.idProfile}
        hasPhoto={patient.hasPhoto}
        bedLabel={patient.admission?.bedLabel ?? null}
        wristbandIssuedAt={patient.wristband?.issuedAt ?? null}
        label={{
          name: patient.displayName,
          dob: fmtDob(patient.dob, patient.dobPrecision),
          mrn: patient.mrn,
          sexAge: `${ageLabel(patient.ageYears, patient.ageBand)} ${sexShort(patient.sex)}`,
        }}
        can={{
          editProfile: can(session.role, "identity.profile.edit"),
          capturePhoto: can(session.role, "photo.capture"),
          issueWristband: can(session.role, "wristband.issue"),
        }}
      />
    </div>
  );
}
