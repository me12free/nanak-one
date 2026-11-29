import type { DuplicateItem, DuplicatePatientSide } from "@/lib/contracts";
import { fmtDate, fmtDob, sexLong } from "@/components/format";
import { PatientPhoto } from "@/components/patient/PatientPhoto";
import { Verdict, local, type Outcome } from "@/components/links/CompareTable";

type Key = DuplicateItem["features"][number]["key"];

export function DuplicateCompare({ item }: { item: DuplicateItem }) {
  const a = item.patientA;
  const b = item.patientB;
  const f = (k: Key) => item.features.find((x) => x.key === k);
  const u = (o?: Outcome) => (o === "mismatch" ? "underline decoration-danger decoration-2 underline-offset-4" : "");
  const nr = <span className="text-muted">Not recorded</span>;
  const rows: { label: string; render: (p: DuplicatePatientSide) => React.ReactNode; v?: { outcome: Outcome; detail?: string } }[] = [
    { label: "Full name", render: (p) => <span className={`font-semibold ${u(f("name")?.outcome)}`}>{p.displayName}</span>, v: f("name") ?? local(a.displayName, b.displayName) },
    { label: "MRN", render: (p) => <span className={`tabular font-mono ${u(f("mrn")?.outcome)}`}>{p.mrn}</span>, v: f("mrn") ?? local(a.mrn, b.mrn) },
    { label: "Date of birth", render: (p) => <span className="tabular">{fmtDob(p.dob, p.dobPrecision)}</span>, v: f("dob") ?? local(a.dob, b.dob) },
    { label: "Sex", render: (p) => sexLong(p.sex), v: f("sex") ?? local(a.sex, b.sex) },
    { label: "Phone", render: (p) => (p.phoneMasked ? <span className="tabular">{p.phoneMasked}</span> : nr), v: f("phone") ?? local(a.phoneMasked, b.phoneMasked) },
    { label: "National ID", render: (p) => (p.nationalIdMasked ? <span className="tabular">{p.nationalIdMasked}</span> : nr), v: f("national_id") ?? local(a.nationalIdMasked, b.nationalIdMasked) },
    { label: "SHA number", render: (p) => (p.shaMasked ? <span className="tabular">{p.shaMasked}</span> : nr), v: f("sha_number") ?? local(a.shaMasked, b.shaMasked) },
    { label: "Ward and bed", render: (p) => p.wardBed ?? <span className="text-muted">Not admitted</span> },
    { label: "Records", render: (p) => <span className="tabular">{p.confirmedRecordCount} confirmed, registered {fmtDate(p.createdAt)}</span> },
  ];
  return (
    <>
      <div className="mb-2 grid grid-cols-2 gap-3 md:ml-[9.5rem] md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_11rem]">
        {[a, b].map((p, i) => (
          <div key={p.id} className="flex items-center gap-3">
            <PatientPhoto patientId={p.id} hasPhoto={p.hasPhoto} size={44} alt={`Photo on file, patient ${i === 0 ? "A" : "B"}`} />
            <p className="min-w-0 text-sm font-bold uppercase tracking-wide text-muted">Patient {i === 0 ? "A" : "B"}</p>
          </div>
        ))}
      </div>
      <table className="hidden w-full table-fixed text-left text-[0.9375rem] md:table">
        <caption className="sr-only">Two patient files compared</caption>
        <thead>
          <tr className="border-b-2 border-line text-sm text-muted">
            <th scope="col" className="w-[9.5rem] py-2 pr-3 font-semibold">Field</th>
            <th scope="col" className="py-2 pr-3 font-semibold">Patient A</th>
            <th scope="col" className="py-2 pr-3 font-semibold">Patient B</th>
            <th scope="col" className="w-[11rem] py-2 font-semibold">Verdict</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.label} className={`border-b border-line align-top ${r.v?.outcome === "mismatch" ? "bg-danger-bg/40" : ""}`}>
              <th scope="row" className="py-2 pr-3 font-semibold text-muted">{r.label}</th>
              <td className="break-words py-2 pr-3">{r.render(a)}</td>
              <td className="break-words py-2 pr-3">{r.render(b)}</td>
              <td className="py-2">{r.v ? <Verdict outcome={r.v.outcome} detail={r.v.detail} /> : null}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <dl className="flex flex-col divide-y divide-line md:hidden">
        {rows.map((r) => (
          <div key={r.label} className="py-3">
            <dt className="flex items-center justify-between gap-2 text-sm font-semibold text-muted">
              {r.label}
              {r.v && <Verdict outcome={r.v.outcome} />}
            </dt>
            <dd className="mt-1 grid grid-cols-[1.5rem_minmax(0,1fr)] gap-x-2 gap-y-0.5 text-[0.9375rem]">
              <span className="text-sm font-bold text-muted">A</span>
              <span className="break-words">{r.render(a)}</span>
              <span className="text-sm font-bold text-muted">B</span>
              <span className="break-words">{r.render(b)}</span>
            </dd>
          </div>
        ))}
      </dl>
    </>
  );
}
