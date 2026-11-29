import type { Metadata } from "next";
import Link from "next/link";
import { can } from "@/lib/contracts";
import { getSummary } from "@/lib/services/summary";
import { getPatientProfile } from "@/lib/services/profile";
import { PatientIdentityHeader } from "@/components/patient/PatientIdentityHeader";
import { PatientTabs } from "@/components/patient/PatientTabs";
import { Sparkline } from "@/components/profile/Sparkline";
import { RevealIdentifiers } from "@/components/profile/RevealIdentifiers";
import { ForbiddenPanel } from "@/components/ui/States";
import { fmtDate, fmtDateTime } from "@/components/format";
import { load, requirePermission } from "../../../_server/page";
import { gateOn428, loadPatientOrGate, tabsFor } from "../../../_server/patient";
import { one, parseEntry, type SP } from "../../../_server/params";

export const metadata: Metadata = { title: "Patient profile" };

const SEX: Record<string, string> = { female: "Female", male: "Male", other: "Other", unknown: "Unknown" };

function Card({ title, children, id }: { title: string; children: React.ReactNode; id: string }) {
  return (
    <section aria-labelledby={id} className="card px-4 py-3" data-testid={`profile-${id}`}>
      <h2 id={id} className="mb-1.5 text-[0.9375rem] font-bold">{title}</h2>
      {children}
    </section>
  );
}

function Src({ base, ids, children }: { base: string; ids: string[]; children: React.ReactNode }) {
  if (ids.length === 0) return <>{children}</>;
  return (
    <Link className="link" href={`${base}?record=${ids[0]}`}>
      {children}
    </Link>
  );
}

export default async function ProfilePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SP> }) {
  const { id } = await params;
  const sp = await searchParams;
  const { session } = await requirePermission("summary.view");
  const entry = parseEntry(one(sp, "entry"));
  const base = `/patients/${id}`;
  const patient = await loadPatientOrGate(session, id, entry, `${base}/profile`);
  if (!patient) return <ForbiddenPanel />;
  const [summary, profile] = await Promise.all([load(() => getSummary(session, id)), load(() => getPatientProfile(session, id))]);
  if (!summary.ok) {
    gateOn428(summary.code, id, `${base}/profile`, entry);
    return <ForbiddenPanel />;
  }
  if (!profile.ok) return <ForbiddenPanel />;
  const s = summary.data.structured;
  const p = profile.data;
  const recBase = base;
  const nok = patient.idProfile.guardians;
  const problems = s.problems.filter((x, i) => s.problems.findIndex((y) => y.text.toLowerCase() === x.text.toLowerCase()) === i);

  return (
    <div className="flex flex-col gap-3">
      <div
        role="alert"
        data-testid="allergy-banner"
        className={`rounded-lg border px-4 py-2.5 font-semibold ${s.allergies.length ? "border-alert-edge bg-alert-bg text-alert-text" : "border-line bg-surface-2 text-muted"}`}
      >
        {s.allergies.length ? (
          <>
            Allergies:{" "}
            {s.allergies.map((a, i) => (
              <span key={i}>
                {i > 0 && ", "}
                <Src base={recBase} ids={a.sourceRecordIds}>{a.text}</Src>
              </span>
            ))}
          </>
        ) : (
          "No known allergies"
        )}
      </div>
      <PatientIdentityHeader patient={patient} allergies={s.allergies.map((a) => a.text)} />
      <PatientTabs patientId={id} active="profile" show={tabsFor(session)} />

      <div className="columns-1 gap-3 md:columns-2 lg:columns-3 [&>section]:mb-3 [&>section]:break-inside-avoid">
        <Card title="Demographics" id="demographics">
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
            <dt className="text-muted">Age</dt>
            <dd>{patient.ageYears ?? "Unknown"} years</dd>
            <dt className="text-muted">Sex</dt>
            <dd>{SEX[patient.sex]}</dd>
            <dt className="text-muted">Date of birth</dt>
            <dd className="tabular">{patient.dob ? fmtDate(patient.dob) : "Unknown"}</dd>
            <dt className="text-muted">Preferred language</dt>
            <dd>{p.preferredLanguage ?? "Not recorded"}</dd>
          </dl>
        </Card>

        <Card title="Contacts and next of kin" id="contacts">
          <p className="text-sm">
            <span className="text-muted">Phone </span>
            <span className="tabular">{patient.phoneMasked ?? "Not recorded"}</span>
          </p>
          {nok.length === 0 ? (
            <p className="text-sm text-muted">No next of kin recorded.</p>
          ) : (
            <ul className="mt-1 text-sm">
              {nok.map((g) => (
                <li key={g.id}>
                  {g.name} ({g.relation}){g.isPrimary ? ", primary" : ""} <span className="tabular text-muted">{g.phoneMasked ?? ""}</span>
                </li>
              ))}
            </ul>
          )}
          {can(session.role, "identifiers.reveal") && <RevealIdentifiers patientId={id} />}
        </Card>

        <Card title="Payer" id="payer">
          <p className="text-sm">
            <span className="text-muted">Scheme </span>
            {patient.shaMasked ? "Social Health Authority (SHA)" : "Self-pay or not recorded"}
          </p>
          <p className="text-sm">
            <span className="text-muted">SHA number </span>
            <span className="tabular">{patient.shaMasked ?? "Not recorded"}</span>
          </p>
        </Card>

        <Card title="Identifiers on file" id="identifiers">
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
            <dt className="text-muted">MRN</dt>
            <dd className="tabular">{patient.mrn}</dd>
            <dt className="text-muted">National ID</dt>
            <dd className="tabular">{patient.nationalIdMasked ?? "Not recorded"}</dd>
            <dt className="text-muted">Birth certificate</dt>
            <dd>{patient.ageYears !== null && patient.ageYears < 18 ? "Required for minors, see Identity" : "Not applicable (adult)"}</dd>
            <dt className="text-muted">Wristband</dt>
            <dd>{patient.wristband ? `Active, issued ${fmtDateTime(patient.wristband.issuedAt)}` : "None active"}</dd>
            <dt className="text-muted">Photo</dt>
            <dd>{patient.hasPhoto ? "On file" : "None"}</dd>
            <dt className="text-muted">Face data</dt>
            <dd>{p.faceEnrolled ? "Enrolled" : "Not enrolled"}</dd>
          </dl>
        </Card>

        <Card title="Care team" id="care-team">
          {p.careTeam ? (
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
              <dt className="text-muted">Attending</dt>
              <dd>{p.careTeam.attending ?? "Not recorded"}</dd>
              <dt className="text-muted">Ward and bed</dt>
              <dd>
                {p.careTeam.ward}, bed {p.careTeam.bed}
              </dd>
              <dt className="text-muted">Admitted</dt>
              <dd>{fmtDateTime(p.careTeam.admittedAt)}</dd>
              <dt className="text-muted">Length of stay</dt>
              <dd>
                {p.careTeam.lengthOfStayDays} {p.careTeam.lengthOfStayDays === 1 ? "day" : "days"}
              </dd>
            </dl>
          ) : (
            <p className="text-sm text-muted">Not admitted.</p>
          )}
        </Card>

        <Card title="Active problems" id="problems">
          <ul className="text-sm">
            {problems.length === 0 && <li className="text-muted">None recorded.</li>}
            {problems.map((x, i) => (
              <li key={i}>
                <Src base={recBase} ids={x.sourceRecordIds}>{x.text}</Src>
              </li>
            ))}
          </ul>
        </Card>

        <Card title="Current medicines" id="medicines">
          <ul className="text-sm">
            {s.medications.length === 0 && <li className="text-muted">None recorded.</li>}
            {s.medications.map((x, i) => (
              <li key={i}>
                <Src base={recBase} ids={x.sourceRecordIds}>{x.text}</Src>
              </li>
            ))}
          </ul>
        </Card>

        <Card title="Latest vitals" id="vitals">
          {p.vitals.length === 0 ? (
            <p className="text-sm text-muted">None recorded.</p>
          ) : (
            <ul className="text-sm">
              {p.vitals.map((v) => (
                <li key={v.code}>
                  <Src base={recBase} ids={[v.sourceRecordId]}>
                    {v.name}: <span className="tabular font-semibold">{v.value}</span> {v.unit ?? ""}
                  </Src>{" "}
                  <span className="text-xs text-muted">{fmtDate(v.at)}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title="Key results and trends" id="trends">
          {p.trends.length === 0 ? (
            <p className="text-sm text-muted">No results yet.</p>
          ) : (
            <ul className="flex flex-col gap-2 text-sm">
              {p.trends.map((t) => {
                const last = t.points[t.points.length - 1];
                return (
                  <li key={t.code} className="flex items-center gap-3">
                    <span className="w-28 flex-none font-medium">{t.name}</span>
                    <Sparkline values={t.points.map((x) => x.value)} label={`${t.name} trend: ${t.points.map((x) => x.value).join(", ")}`} />
                    <span className="whitespace-nowrap">
                      <Src base={recBase} ids={[last.sourceRecordId]}>
                        <span className="tabular font-semibold">{last.value}</span> {t.unit ?? ""}
                      </Src>
                    </span>
                    <span className="tabular text-xs text-muted">{t.points.map((x) => x.value).join(" > ")}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        <Card title="Appointments" id="appointments">
          {p.appointments.length === 0 ? (
            <p className="text-sm text-muted">None booked.</p>
          ) : (
            <ul className="text-sm">
              {p.appointments.map((a, i) => (
                <li key={i}>
                  <span className="tabular">{fmtDate(a.date)}</span>, {a.servicePoint}: {a.reason} <span className="chip bg-surface-2 text-muted">{a.status}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title="Recent visits" id="visits">
          <ul className="text-sm">
            {p.visits.length === 0 && <li className="text-muted">None recorded.</li>}
            {p.visits.map((v) => (
              <li key={v.sourceRecordId}>
                <span className="tabular text-muted">{fmtDate(v.at)}</span>{" "}
                <Src base={recBase} ids={[v.sourceRecordId]}>{v.title}</Src>
              </li>
            ))}
          </ul>
        </Card>

        <Card title="Identity history" id="identity-history">
          {p.nameAlertWith.length > 0 && (
            <p className="mb-2 rounded-md border border-alert-edge/60 bg-alert-bg p-2 text-sm font-semibold text-alert-text">
              Name alert with {p.nameAlertWith.map((o) => `${o.displayName}${o.bedLabel ? ` (bed ${o.bedLabel})` : ""}`).join(", ")}
            </p>
          )}
          <ul className="text-sm">
            {p.identityChecks.length === 0 && <li className="text-muted">No checks yet.</li>}
            {p.identityChecks.map((c, i) => (
              <li key={i}>
                <span className="tabular text-muted">{fmtDateTime(c.at)}</span> {c.result === "overridden" ? "Override" : c.result === "verified" ? "Verified" : "Failed"} ({c.passes} of {c.required}
                {c.methods.length ? `: ${c.methods.join(", ")}` : ""}) by {c.staff}
              </li>
            ))}
          </ul>
        </Card>

        <Card title="Open flags" id="flags">
          <ul className="text-sm">
            {p.openFlags.length === 0 && <li className="text-muted">No open flags.</li>}
            {p.openFlags.map((f, i) => (
              <li key={i}>
                <span className="chip border border-warn-edge/60 bg-warn-bg text-warn-text">{f.severity}</span> {f.message}
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </div>
  );
}
