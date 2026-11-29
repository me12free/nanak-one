import type { Metadata } from "next";
import Link from "next/link";
import { searchPatients } from "@/lib/services/patients";
import { PageHeader } from "@/components/ui/PageHeader";
import { EmptyState, ForbiddenPanel } from "@/components/ui/States";
import { NameAlertBadge } from "@/components/patient/NameAlertBadge";
import { ageLabel, sexShort } from "@/components/format";
import { IconChevronRight, IconSearch } from "@/components/icons";
import { load, requirePermission } from "../_server/page";
import { one, type SP } from "../_server/params";
import { verifyHref } from "../_server/patient";

export const metadata: Metadata = { title: "Find patient" };

export default async function SearchPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const { session } = await requirePermission("patient.search");
  const q = (one(sp, "q") ?? "").trim().slice(0, 100);
  const dobRaw = (one(sp, "dob") ?? "").trim();
  const dob = /^\d{4}(-\d{2}(-\d{2})?)?$/.test(dobRaw) ? dobRaw : undefined;
  const res = q.length >= 2 ? await load(() => searchPatients(session, { q, dob, limit: 20 })) : null;
  if (res && !res.ok) return <ForbiddenPanel />;
  const items = res?.ok ? res.data : [];

  return (
    <div>
      <PageHeader title="Find patient">Search by name or MRN. Names in a different order or spelling are found too.</PageHeader>
      <form method="get" role="search" className="card mb-4 grid gap-3 p-3 sm:grid-cols-[minmax(0,1fr)_12rem_auto] sm:items-end">
        <div>
          <label htmlFor="q" className="label">
            Name or MRN
          </label>
          <input id="q" name="q" type="search" defaultValue={q} minLength={2} maxLength={100} className="input" autoFocus autoComplete="off" spellCheck={false} />
        </div>
        <div>
          <label htmlFor="dob" className="label">
            Date of birth <span className="font-normal text-muted">(optional)</span>
          </label>
          <input id="dob" name="dob" type="date" defaultValue={dob && dob.length === 10 ? dob : undefined} className="input tabular" />
        </div>
        <button type="submit" className="btn btn-primary">
          <IconSearch size={18} />
          Search
        </button>
      </form>

      {q.length > 0 && q.length < 2 && <p className="text-muted">Type at least 2 characters.</p>}
      {res && items.length === 0 && <EmptyState title={`No patients found for "${q}".`}>Check the spelling, try the family name only, or search by MRN.</EmptyState>}
      {items.length > 0 && (
        <>
          <p role="status" className="mb-2 text-sm text-muted">
            {items.length} {items.length === 1 ? "patient" : "patients"} found. You will check the patient&apos;s identity before the chart opens.
          </p>
          <div className="card overflow-hidden">
            <div aria-hidden="true" className="hidden grid-cols-[minmax(0,2fr)_6rem_minmax(0,1fr)_minmax(0,1.4fr)_7rem_1rem] gap-4 border-b border-line bg-surface-2 px-4 py-2 text-[0.6875rem] font-medium uppercase tracking-[0.05em] text-muted md:grid">
              <span>Patient</span>
              <span>Age, sex</span>
              <span>MRN</span>
              <span>Ward and bed</span>
              <span />
              <span />
            </div>
            <ul className="divide-y divide-[var(--border)]">
              {items.map((p) => (
                <li key={p.id}>
                  <Link
                    href={verifyHref(p.id, `/patients/${p.id}`, "search")}
                    className={`group flex min-h-12 items-center gap-3 px-4 py-2 transition-colors duration-150 hover:bg-surface-2/60 md:grid md:grid-cols-[minmax(0,2fr)_6rem_minmax(0,1fr)_minmax(0,1.4fr)_7rem_1rem] md:gap-4 ${p.nameAlert ? "alert-edge pl-5" : ""}`}
                  >
                    <span className="min-w-0 flex-1">
                      {p.nameAlert && (
                        <span className="mb-1 block">
                          <NameAlertBadge reason={p.nameAlert.reason} size="sm" />
                        </span>
                      )}
                      <span className="block truncate font-medium group-hover:text-primary">{p.displayName}</span>
                      <span className="tabular block text-[0.75rem] text-muted md:hidden">
                        {ageLabel(p.ageYears)} {sexShort(p.sex)} | MRN {p.mrn}
                        {p.wardBed ? ` | ${p.wardBed}` : ""}
                      </span>
                    </span>
                    <span className="tabular hidden text-[0.8125rem] md:block">
                      {ageLabel(p.ageYears)} {sexShort(p.sex)}
                    </span>
                    <span className="tabular hidden truncate text-[0.8125rem] md:block">{p.mrn}</span>
                    <span className="hidden truncate text-[0.8125rem] text-muted md:block">{p.wardBed ?? "Not admitted"}</span>
                    <span className="hidden flex-none text-[0.75rem] text-primary sm:inline md:text-right">Check identity</span>
                    <IconChevronRight size={16} className="flex-none text-subtle" />
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </>
      )}
    </div>
  );
}
