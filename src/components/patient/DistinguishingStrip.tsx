import { ageLabel, mrnTail as fmtMrn, sexShort } from "@/components/format";

export type StripKey = "bed" | "ageSex" | "mrn" | "dx";

export interface StripData {
  bedLabel: string | null;
  ageYears: number | null;
  ageBand?: string | null;
  ageDays?: number | null;
  sex: string;
  mrnTail: string | null;
  primaryDiagnosis: string | null;
}

const EMPH = "font-semibold text-text underline decoration-alert-edge decoration-2 underline-offset-[3px]";

function Cell({ k, label, value, differs }: { k: StripKey; label: string; value: string; differs?: ReadonlySet<StripKey> }) {
  return (
    <span className="whitespace-nowrap">
      <span className="sr-only">{label}: </span>
      <span className={differs?.has(k) ? EMPH : ""}>{value}</span>
    </span>
  );
}

const Sep = () => <span aria-hidden="true" className="mx-2 inline-block h-3 w-px translate-y-[1px] bg-[var(--border-strong)] opacity-40" />;

export function DistinguishingStrip({
  data,
  differs,
  size = "md",
  stacked = false,
  className = "",
}: {
  data: StripData;
  differs?: ReadonlySet<StripKey>;
  size?: "sm" | "md";
  stacked?: boolean;
  className?: string;
}) {
  const text = size === "sm" ? "text-[0.75rem]" : "text-[0.875rem]";
  const first = (
    <>
      {data.bedLabel && (
        <>
          <Cell k="bed" label="Bed" value={`Bed ${data.bedLabel}`} differs={differs} />
          <Sep />
        </>
      )}
      <Cell k="ageSex" label="Age and sex" value={`${ageLabel(data.ageYears, data.ageBand, data.ageDays)} ${sexShort(data.sex)}`} differs={differs} />
      <Sep />
      <Cell k="mrn" label="MRN last 4" value={`MRN ${fmtMrn(data.mrnTail)}`} differs={differs} />
    </>
  );
  const dx = data.primaryDiagnosis ? (
    <span className="block min-w-0 truncate" title={data.primaryDiagnosis}>
      <span className="sr-only">Primary diagnosis: </span>
      <span className={differs?.has("dx") ? EMPH : ""}>Dx: {data.primaryDiagnosis}</span>
    </span>
  ) : null;

  if (stacked) {
    return (
      <span className={`tabular block min-w-0 leading-snug text-muted ${text} ${className}`}>
        <span className="block">{first}</span>
        {dx && <span className="mt-0.5 block">{dx}</span>}
      </span>
    );
  }
  return (
    <span className={`tabular flex min-w-0 flex-wrap items-center gap-y-0.5 leading-snug text-muted ${text} ${className}`}>
      <span className="whitespace-nowrap">{first}</span>
      {dx && (
        <>
          <Sep />
          <span className="min-w-0 max-w-full">{dx}</span>
        </>
      )}
    </span>
  );
}

export function differingKeys(self: StripData, others: StripData[]): Set<StripKey> {
  const out = new Set<StripKey>();
  for (const o of others) {
    if (o.bedLabel !== self.bedLabel) out.add("bed");
    if (o.ageYears !== self.ageYears || o.sex !== self.sex) out.add("ageSex");
    if (o.mrnTail !== self.mrnTail) out.add("mrn");
    if ((o.primaryDiagnosis ?? "") !== (self.primaryDiagnosis ?? "")) out.add("dx");
  }
  return out;
}
