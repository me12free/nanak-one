"use client";

import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { api } from "@/components/api";
import { Banner } from "@/components/ui/Banner";
import { Dialog } from "@/components/ui/Dialog";
import { Verdict } from "@/components/links/CompareTable";
import { CONFLICT_TEXT, strengthWord } from "@/components/links/CompareTable";
import { IconCheck, IconSearch, IconUser } from "@/components/icons";
import type { RegistrationCheckOutput } from "@/lib/contracts";
import { useToast } from "@/components/ui/Toast";
import { DocumentScan } from "@/components/register/DocumentScan";
import { toFormPatch, type FormPatch } from "@/lib/docscan/mapping";

type Result = RegistrationCheckOutput;

const VERDICT_TEXT: Record<string, string> = {
  likely_existing: "This person probably already has a file.",
  possibly_existing: "This person may already have a file.",
  new: "No existing file found for these details.",
};

const FEATURE_LABEL: Record<string, string> = {
  name: "Name",
  dob: "Date of birth",
  sex: "Sex",
  phone: "Phone",
  national_id: "ID number",
  sha_number: "SHA number",
  mrn: "MRN",
};

export function RegisterForm({ checkPath }: { checkPath: string }) {
  const router = useRouter();
  const toast = useToast();
  const id = useId();
  const [form, setForm] = useState({ givenName: "", middleNames: "", familyName: "", otherNames: "", sex: "", dob: "", phone: "", nationalId: "", shaNumber: "", birthCertificate: "", guardianName: "" });
  const [noDocs, setNoDocs] = useState(false);
  const [yearOnly, setYearOnly] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [confirmNew, setConfirmNew] = useState(false);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => {
    setForm((f) => ({ ...f, [k]: e.target.value }));
    setResult(null);
  };

  function applyScan(patch: FormPatch) {
    setForm((f) => ({ ...f, ...patch.values }));
    if (patch.values.dob) setYearOnly(false);
    if (patch.noKenyanDocuments) setNoDocs(true);
    setResult(null);
    setError(null);
    toast.push({ tone: "success", message: "Details added. Check each one against the document." });
  }

  const opt = (v: string) => (v.trim() ? v.trim() : undefined);
  const body = () => ({
    givenName: form.givenName.trim(),
    familyName: form.familyName.trim(),
    middleNames: opt(form.middleNames),
    otherNames: form.otherNames.trim() ? form.otherNames.split(",").map((x) => x.trim()).filter(Boolean).slice(0, 5) : undefined,
    sex: form.sex as "female" | "male",
    dob: form.dob || undefined,
    phone: opt(form.phone),
    nationalId: opt(form.nationalId),
    shaNumber: opt(form.shaNumber),
    birthCertificate: opt(form.birthCertificate),
    guardianName: opt(form.guardianName),
    ...(noDocs ? { noKenyanDocuments: true } : {}),
  });

  async function search(e: React.FormEvent) {
    e.preventDefault();
    if (form.givenName.trim().length < 1 || form.familyName.trim().length < 1) {
      setError("Enter at least the given name and family name.");
      return;
    }
    if (form.sex !== "female" && form.sex !== "male") {
      setError("Select the patient's sex.");
      return;
    }
    setError(null);
    setBusy(true);
    const res = await api<Result>(checkPath, { body: body() });
    setBusy(false);
    if (res.ok) setResult(res.data);
    else setError(res.message);
  }

  function registerNew() {
    setConfirmNew(false);
    toast.push({ tone: "success", message: "Checked. Register the patient as new in the hospital system." });
    setResult(null);
    router.refresh();
  }

  const field = (k: keyof typeof form, label: string, extra?: React.InputHTMLAttributes<HTMLInputElement>) => (
    <div>
      <label htmlFor={`${id}-${k}`} className="label">
        {label}
      </label>
      <input id={`${id}-${k}`} className="input" value={form[k]} onChange={set(k)} autoComplete="off" spellCheck={false} {...extra} />
    </div>
  );

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)] lg:items-start">
      <div className="flex min-w-0 flex-col gap-3">
      <DocumentScan onUse={(fields, doc, r) => applyScan(toFormPatch(fields, doc, r.nationality))} />
      <form method="post" onSubmit={search} noValidate className="card flex flex-col gap-3 p-4">
        <div className="grid gap-3 sm:grid-cols-3">
          {field("givenName", "Given name")}
          {field("middleNames", "Middle names (optional)")}
          {field("familyName", "Family name")}
        </div>
        <div className="grid gap-3 sm:grid-cols-[minmax(0,10rem)_minmax(0,1fr)_minmax(0,1fr)] sm:items-start">
          <fieldset>
            <legend className="label">Sex</legend>
            <div className="flex flex-wrap gap-x-4">
              {[
                ["female", "Female"],
                ["male", "Male"],
              ].map(([v, l]) => (
                <label key={v} className="flex min-h-11 cursor-pointer items-center gap-2">
                  <input type="radio" name="sex" value={v} checked={form.sex === v} onChange={set("sex")} className="size-5 accent-[var(--primary)]" />
                  {l}
                </label>
              ))}
            </div>
          </fieldset>
          <div>
            <label htmlFor={`${id}-dob`} className="label">
              Date of birth
            </label>
            {yearOnly ? (
              <input id={`${id}-dob`} inputMode="numeric" maxLength={4} className="input tabular" value={form.dob} onChange={(e) => setForm((f) => ({ ...f, dob: e.target.value.replace(/\D/g, "").slice(0, 4) }))} />
            ) : (
              <input id={`${id}-dob`} type="date" className="input tabular" value={form.dob} onChange={set("dob")} />
            )}
            <label className="mt-1 flex min-h-11 cursor-pointer items-center gap-2.5 text-[0.875rem]">
              <input type="checkbox" className="size-5 accent-[var(--primary)]" checked={yearOnly} onChange={(e) => { setYearOnly(e.target.checked); setForm((f) => ({ ...f, dob: "" })); }} />
              Only the year is known
            </label>
          </div>
          {field("phone", "Phone (optional)", { inputMode: "tel" })}
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          {field("nationalId", "National ID (optional)")}
          {field("birthCertificate", "Birth certificate (optional)")}
          {field("shaNumber", "SHA number (optional)")}
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          {field("otherNames", "Other names, comma separated (optional)")}
          {field("guardianName", "Guardian's name, for a child (optional)")}
        </div>
        <label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-[0.9375rem]">
          <input type="checkbox" className="size-5 accent-[var(--primary)]" checked={noDocs} onChange={(e) => setNoDocs(e.target.checked)} />
          No Kenyan documents (for example a refugee or alien number)
        </label>
        {error && (
          <p role="alert" className="field-error">
            {error}
          </p>
        )}
        <button type="submit" className="btn btn-primary" disabled={busy}>
          <IconSearch size={18} />
          Search before creating
        </button>
      </form>
      </div>

      <section aria-label="Possible existing patients" aria-live="polite" className="lg:sticky lg:top-20 lg:max-h-[calc(100vh-6rem)] lg:overflow-y-auto">
        {!result ? (
          <div className="card p-4">
            <p className="font-semibold">No search yet. Matches for this patient show here.</p>
            <ol className="mt-2 flex flex-col gap-1.5 text-[0.8125rem] text-muted">
              {[
                "Scan a document or type the name as the patient says it, with the date of birth.",
                "Matches include other spellings, swapped name order and similar MRNs.",
                "Open the existing file; register a new patient only when none of them is this person.",
              ].map((t, i) => (
                <li key={i} className="flex gap-2.5">
                  <span aria-hidden="true" className="tabular grid size-5 flex-none place-items-center rounded-full bg-primary-tint text-[0.6875rem] font-semibold text-primary">
                    {i + 1}
                  </span>
                  {t}
                </li>
              ))}
            </ol>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <Banner tone={result.check.verdict === "new" ? "success" : "warn"} title={VERDICT_TEXT[result.check.verdict]}>
              {result.check.verdict === "new" ? "Creating a new file is still your decision." : "Check the possible files below before creating a new one."}
            </Banner>
            {result.check.askNext && (
              <Banner tone="info" title={`Ask for: ${result.check.askNext.label}`}>
                The strongest identifier still missing for this age group.
              </Banner>
            )}
            {result.check.policyViolations.map((v) => (
              <Banner key={v.code} tone="danger" title={v.message} />
            ))}
            {result.advice && (
              <section className="rounded-xl border border-draft-text/30 bg-draft-bg p-4 text-draft-text">
                <p className="text-xs font-bold uppercase tracking-wide">Optional, AI. Advisory only. Staff decide.</p>
                <p className="mt-1 font-semibold">
                  Suggests: {VERDICT_TEXT[result.advice.verdict]} ({result.advice.confidence} confidence)
                </p>
                <ul className="mt-1 list-disc pl-5 text-[0.9375rem] text-text">
                  {result.advice.reasons.map((r) => (
                    <li key={r}>{r}</li>
                  ))}
                </ul>
              </section>
            )}
            {result.check.candidates.length > 0 && (
              <>
                <h2 className="text-lg font-bold">
                  {result.check.candidates.length} possible existing {result.check.candidates.length === 1 ? "patient" : "patients"}
                </h2>
                {result.check.candidates.map((c) => (
                  <article key={c.patientId} className={`card p-4 ${c.conflicts.length ? "danger-edge pl-6" : ""}`}>
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <p className="font-semibold">
                        {c.displayName}{" "}
                        <span className="tabular text-sm font-normal text-muted">
                          MRN {c.mrn}
                          {c.wardBed ? ` | ${c.wardBed}` : ""}
                        </span>
                      </p>
                      <span className="chip border border-line-strong/50 bg-surface-2 text-text">{strengthWord(c.band)}</span>
                    </div>
                    {c.conflicts.length > 0 && <p className="mt-1 text-sm font-semibold text-danger">{c.conflicts.map((x) => CONFLICT_TEXT[x] ?? x).join(". ")}</p>}
                    <ul className="mt-2 grid gap-1.5 sm:grid-cols-2">
                      {c.features
                        .filter((f) => FEATURE_LABEL[f.key])
                        .map((f) => (
                          <li key={f.key} className="flex items-start justify-between gap-2 rounded-lg bg-surface-2 px-3 py-1.5 text-sm">
                            <span className="text-muted">{FEATURE_LABEL[f.key]}</span>
                            <Verdict outcome={f.outcome} detail={f.outcome === "partial" || f.outcome === "mismatch" ? f.detail : undefined} />
                          </li>
                        ))}
                    </ul>
                    <a
                      href={`/patients/${c.patientId}/verify?context=registration&entry=search&next=${encodeURIComponent(`/patients/${c.patientId}`)}`}
                      className="btn btn-primary mt-3"
                    >
                      <IconCheck size={18} />
                      This is the patient: check identity
                    </a>
                  </article>
                ))}
              </>
            )}
            <div className="card p-4">
              <p className="text-[0.9375rem] text-muted">{result.check.candidates.length ? "None of these is the patient?" : "No existing file found. Is this a new patient?"}</p>
              <button type="button" className="btn btn-secondary mt-2" disabled={busy} onClick={() => setConfirmNew(true)}>
                <IconUser size={18} />
                Register as a new patient
              </button>
            </div>
          </div>
        )}
      </section>

      <Dialog
        open={confirmNew}
        onClose={() => setConfirmNew(false)}
        title="Register as a new patient?"
        description={result && result.check.candidates.length ? "You checked the possible existing files and none is this person. Register the patient in the hospital system as usual." : "Nothing is created here. Register the patient in the hospital system as usual."}
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setConfirmNew(false)}>
              Cancel
            </button>
            <button type="button" className="btn btn-primary" onClick={registerNew}>
              Yes, this is a new patient
            </button>
          </>
        }
      >
        <p className="text-[0.9375rem]">
          {form.familyName.toUpperCase()}, {form.givenName} {form.otherNames}
        </p>
      </Dialog>
    </div>
  );
}
