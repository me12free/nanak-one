import type { LinkDetail, LinkItem } from "@/lib/contracts";
import { ORIGIN_LABEL, fmtDate, fmtDob, sexLong } from "@/components/format";
import { IconCheck, IconCross, IconDash, IconTilde } from "@/components/icons";

export type Outcome = "match" | "partial" | "mismatch" | "missing";
type FeatureKey = LinkItem["features"][number]["key"];

const VERDICT: Record<Outcome, { word: string; Icon: typeof IconCheck; cls: string }> = {
  match: { word: "Match", Icon: IconCheck, cls: "text-success-text bg-success-bg" },
  partial: { word: "Close", Icon: IconTilde, cls: "text-warn-text bg-warn-bg" },
  mismatch: { word: "Differs", Icon: IconCross, cls: "text-danger-text bg-danger-bg" },
  missing: { word: "Missing", Icon: IconDash, cls: "text-muted bg-surface-2" },
};

export const CONFLICT_TEXT: Record<string, string> = {
  same_name_different_id: "Same name, but a different ID number",
  sex_mismatch: "Sex recorded differently",
  dob_far: "Dates of birth are more than 2 years apart",
};

export function strengthWord(band: string): string {
  return band === "strong" ? "Strong match" : "Possible match";
}

function feature(link: LinkItem, key: FeatureKey) {
  return link.features.find((f) => f.key === key);
}

export function local(a: string | null | undefined, b: string | null | undefined): { outcome: Outcome; detail?: string } {
  const x = a && a !== "unknown" ? a : null;
  const y = b && b !== "unknown" ? b : null;
  if (!x || !y) return { outcome: "missing" };
  return x === y ? { outcome: "match" } : { outcome: "mismatch" };
}

export function reasonSentence(link: { features: LinkItem["features"] }): string {
  const parts: string[] = [];
  for (const f of link.features) {
    if (f.key === "name_phonetic") continue;
    if (f.detail) {
      const t = f.detail.replace(/\s*\(\d+(\.\d+)?%\)/g, "").replace(/\.$/, "").trim();
      if (t) parts.push(t.charAt(0).toUpperCase() + t.slice(1));
    }
  }
  return parts.length ? `${parts.join(". ")}.` : "No identifiers in common.";
}

export function Verdict({ outcome, detail }: { outcome: Outcome; detail?: string }) {
  const v = VERDICT[outcome];
  return (
    <span className="inline-flex flex-col items-start gap-1">
      <span className={`inline-flex h-6 items-center gap-1 rounded-full px-2 text-[0.75rem] font-medium ${v.cls}`}>
        <v.Icon size={13} className="flex-none" />
        {v.word}
      </span>
      <span className="contents">
        {outcome === "missing" && <span className="sr-only">: not recorded on one or both sides</span>}
        {outcome === "partial" && detail && <span className="block text-[0.75rem] font-normal leading-snug text-muted">{detail.replace(/\s*\(\d+(\.\d+)?%\)/g, "")}</span>}
        {outcome === "mismatch" && detail && <span className="block text-[0.75rem] font-normal leading-snug text-muted">{detail.replace(/\s*\(\d+(\.\d+)?%\)/g, "")}</span>}
      </span>
    </span>
  );
}

interface Row {
  label: string;
  patient: React.ReactNode;
  record: React.ReactNode;
  outcome?: Outcome;
  detail?: string;
}

export function CompareTable({ link }: { link: LinkDetail }) {
  const p = link.patient;
  const r = link.sourceRecord;
  const nm = feature(link, "name");
  const dob = feature(link, "dob");
  const sex = feature(link, "sex") ?? local(p.sex, r.sex);
  const ph = feature(link, "phone") ?? local(p.phoneMasked, r.phoneMasked);
  const nid = feature(link, "national_id") ?? local(p.nationalIdMasked, r.nationalIdMasked);
  const sha = feature(link, "sha_number") ?? local(p.shaMasked, r.shaMasked);
  const u = (o?: Outcome) => (o === "mismatch" ? "underline decoration-danger decoration-2 underline-offset-4" : "");
  const notRec = <span className="text-muted">Not recorded</span>;

  const rows: Row[] = [
    { label: "Full name", patient: <span className={`font-semibold ${u(nm?.outcome)}`}>{p.displayName}</span>, record: <span className={`font-semibold ${u(nm?.outcome)}`}>{r.rawName}</span>, outcome: nm?.outcome, detail: nm?.detail },
    {
      label: "Date of birth",
      patient: <span className={`tabular ${u(dob?.outcome)}`}>{fmtDob(p.dob, p.dobPrecision)}</span>,
      record: <span className={`tabular ${u(dob?.outcome)}`}>{r.rawDob ?? "Not recorded"}</span>,
      outcome: dob?.outcome ?? "missing",
      detail: dob?.detail,
    },
    { label: "Sex", patient: <span className={u(sex.outcome)}>{sexLong(p.sex)}</span>, record: <span className={u(sex.outcome)}>{sexLong(r.sex)}</span>, outcome: sex.outcome, detail: sex.detail },
    { label: "Phone", patient: p.phoneMasked ? <span className="tabular">{p.phoneMasked}</span> : notRec, record: r.phoneMasked ? <span className="tabular">{r.phoneMasked}</span> : notRec, outcome: ph.outcome, detail: ph.detail },
    {
      label: "National ID",
      patient: p.nationalIdMasked ? <span className={`tabular ${u(nid.outcome)}`}>{p.nationalIdMasked}</span> : notRec,
      record: r.nationalIdMasked ? <span className={`tabular ${u(nid.outcome)}`}>{r.nationalIdMasked}</span> : notRec,
      outcome: nid.outcome,
      detail: nid.detail,
    },
    {
      label: "SHA number",
      patient: p.shaMasked ? <span className="tabular">{p.shaMasked}</span> : notRec,
      record: r.shaMasked ? <span className="tabular">{r.shaMasked}</span> : notRec,
      outcome: sha.outcome,
      detail: sha.detail,
    },
    { label: "MRN and ward", patient: <span className="tabular">{p.mrn}{p.wardBed ? `, ${p.wardBed}` : ""}</span>, record: <span>{ORIGIN_LABEL[r.origin] ?? r.origin} ref {r.originRef}</span> },
    { label: "Record", patient: <span className="text-muted">Patient on file</span>, record: <span>{r.title}, {fmtDate(r.recordedAt)}</span> },
  ];

  return (
    <>
      <table className="hidden w-full table-fixed text-left text-[0.8125rem] md:table">
        <caption className="sr-only">Patient on file compared with the incoming record</caption>
        <thead>
          <tr className="border-b border-line bg-surface-2 text-[0.6875rem] uppercase tracking-[0.05em] text-muted">
            <th scope="col" className="w-[9.5rem] py-2 pl-4 pr-3 font-medium">
              Field
            </th>
            <th scope="col" className="py-2 pr-3 font-medium">
              Patient on file
            </th>
            <th scope="col" className="py-2 pr-3 font-medium">
              Incoming record
            </th>
            <th scope="col" className="w-[11rem] py-2 pr-4 font-medium">
              Verdict
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.label} className={`border-b border-line align-top transition-colors duration-150 last:border-b-0 hover:bg-surface-2/50 ${row.outcome === "mismatch" ? "bg-danger-bg/40" : ""}`}>
              <th scope="row" className="py-2.5 pl-4 pr-3 font-medium text-muted">
                {row.label}
              </th>
              <td className="break-words py-2.5 pr-3">{row.patient}</td>
              <td className="break-words py-2.5 pr-3">{row.record}</td>
              <td className="py-2.5 pr-4">{row.outcome ? <Verdict outcome={row.outcome} detail={row.detail} /> : null}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <dl className="flex flex-col divide-y divide-line md:hidden">
        {rows.map((row) => (
          <div key={row.label} className="py-3">
            <dt className="flex items-center justify-between gap-2 text-sm font-semibold text-muted">
              {row.label}
              {row.outcome && <Verdict outcome={row.outcome} />}
            </dt>
            <dd className="mt-1 grid grid-cols-[4.5rem_minmax(0,1fr)] gap-x-2 gap-y-0.5 text-[0.9375rem]">
              <span className="text-sm text-muted">Patient</span>
              <span className="break-words">{row.patient}</span>
              <span className="text-sm text-muted">Record</span>
              <span className="break-words">{row.record}</span>
              {row.detail && (row.outcome === "partial" || row.outcome === "mismatch") && <span className="col-span-2 text-sm text-muted">{row.detail}</span>}
            </dd>
          </div>
        ))}
      </dl>
    </>
  );
}
