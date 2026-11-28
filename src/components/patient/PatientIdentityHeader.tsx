import type { PatientDetail } from "@/lib/contracts";
import { NameAlertBadge } from "./NameAlertBadge";
import { DistinguishingStrip } from "./DistinguishingStrip";
import { PatientPhoto } from "./PatientPhoto";
import { FLAG_LABEL } from "./flags";

export function PatientIdentityHeader({
  patient,
  hideName = false,
  showPhoto = true,
  allergies,
  children,
  level = 1,
}: {
  level?: 1 | 2;
  patient: PatientDetail;
  hideName?: boolean;
  showPhoto?: boolean;
  allergies?: string[];
  children?: React.ReactNode;
}) {
  const alert = patient.nameAlert;
  const H = level === 1 ? "h1" : "h2";
  const total = alert ? alert.others.length + 1 : 0;
  return (
    <div className={`card relative flex items-center gap-3 p-3 md:gap-4 md:px-5 md:py-4 ${alert ? "alert-edge border-alert-edge/70 pl-4 md:pl-6" : ""}`}>
      {showPhoto && !hideName && (
        <PatientPhoto patientId={patient.id} hasPhoto={patient.hasPhoto} bedLabel={patient.admission?.bedLabel} size={60} alt="" />
      )}
      <div className="min-w-0 flex-1">
        {alert && (
          <div className="mb-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">
            <NameAlertBadge reason={alert.reason} total={total} />
            <span className="text-[0.8125rem] font-medium text-alert-text">
              {total === 2 ? "Another patient" : `${total - 1} other patients`} with {alert.reason === "same_name" ? "the same" : "a similar"} name
              {alert.others[0]?.bedLabel ? ` (bed ${alert.others.map((o) => o.bedLabel ?? "?").join(", ")})` : ""}
            </span>
          </div>
        )}
        {hideName ? (
          <H className="font-heading text-xl font-bold leading-tight md:text-[1.625rem]">
            Patient in {patient.admission ? `bed ${patient.admission.bedLabel}` : `MRN ..${patient.mrn.slice(-4)}`}
            <span className="ml-2 align-middle font-sans text-[0.75rem] font-medium text-muted">Name hidden during the check</span>
          </H>
        ) : (
          <H className="font-heading truncate text-xl font-bold leading-tight md:text-[1.625rem]">{patient.displayName}</H>
        )}
        <DistinguishingStrip
          className="mt-1"
          data={{
            bedLabel: hideName ? null : (patient.admission?.bedLabel ?? null),
            ageYears: patient.ageYears,
            ageBand: patient.ageBand,
            sex: patient.sex,
            mrnTail: patient.mrn.slice(-4),
            primaryDiagnosis: patient.admission?.primaryDiagnosis ?? null,
          }}
        />
        {(patient.isTemporary || patient.idProfile.flags.length > 0 || (allergies && allergies.length > 0)) && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {allergies && allergies.length > 0 && (
              <span className="chip border border-danger bg-danger-bg text-danger-text">Allergy: {allergies.join(", ")}</span>
            )}
            {patient.isTemporary && <span className="chip bg-surface-2 text-muted">Temporary record</span>}
            {patient.idProfile.flags.map((f) => (
              <span key={f} className="chip bg-surface-2 text-muted">
                {FLAG_LABEL[f] ?? f}
              </span>
            ))}
          </div>
        )}
      </div>
      {children && <div className="flex flex-none items-start">{children}</div>}
    </div>
  );
}
