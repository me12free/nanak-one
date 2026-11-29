"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { IdMethod, IdPlan, VerificationOutput, VerificationStep, VerifContext, VerifEntry } from "@/lib/contracts";
import { api } from "@/components/api";
import { METHOD_LABEL, METHOD_SHORT } from "@/components/patient/flags";
import { Dialog } from "@/components/ui/Dialog";
import { PatientConfirmButton, type ConfirmSubject } from "./PatientConfirm";
import { Banner } from "@/components/ui/Banner";
import { IconCheck, IconCross, IconDash, IconShield, IconStop, IconCamera, IconUser } from "@/components/icons";
import { fmtTime } from "@/components/format";
import { FaceCheck } from "./FaceCheck";
import { PhoneCodeField } from "./PhoneCode";
import { DocumentScan } from "@/components/register/DocumentScan";
import type { DocType } from "@/lib/docscan/extract";
import { ReviewAsk } from "./ReviewAsk";

type Collected = VerificationStep & { skipped?: boolean; at?: number };

type Phase =
  | { kind: "collect" }
  | { kind: "submitting" }
  | { kind: "verified"; out: VerificationOutput }
  | { kind: "failed"; attempts: number }
  | { kind: "error"; message: string };

function toWire(s: Collected): VerificationStep {
  const out: VerificationStep = { method: s.method };
  if (s.value !== undefined) out.value = s.value;
  if (s.name !== undefined) out.name = s.name;
  if (s.dob !== undefined) out.dob = s.dob;
  if (s.guardianName !== undefined) out.guardianName = s.guardianName;
  if (s.attest !== undefined) out.attest = s.attest;
  if (s.secondStaff !== undefined) out.secondStaff = s.secondStaff;
  return out;
}

const PROMPT: Record<IdMethod, string> = {
  patient_states_name_dob: 'Ask: "What is your full name and date of birth?" Type exactly what the patient says. Do not read the name out.',
  id_document: "Ask for the identity document. Scan it, or type the number printed on it.",
  phone_stated: "Ask the patient or guardian to say their phone number. Type what you hear.",
  phone_code: "Ask the patient or guardian to read out the code that arrives on their phone. Never ask for a phone number to send it to.",
  mother_mrn: "Read the MRN from the mother's own wristband, or scan it.",
  guardian_confirms: "Ask the guardian to say the child's full name, the child's date of birth and their own name.",
  photo_compare: "Compare the photo with the patient in front of you. This is your own visual check; the separate Face check step compares a camera picture with this photo on the hospital's server.",
  second_staff_attest: "Ask a colleague to check the patient. They sign in below with their own staff ID and password.",
  biometric: "Start the camera and capture the patient's face. The system compares it with the photo on file.",
};

export function VerifyStepper({
  patientId,
  plan,
  context,
  entry,
  orderId,
  next,
  canOverride,
  hasPhoto,
  noDocuments = false,
  noPhoto = false,
  continueLabel,
  confirmSubject,
  aiReview = false,
}: {
  patientId: string;
  plan: IdPlan;
  context: VerifContext;
  entry: VerifEntry;
  orderId?: string;
  next: string;
  canOverride: boolean;
  hasPhoto: boolean;
  noDocuments?: boolean;
  noPhoto?: boolean;
  continueLabel: string;
  confirmSubject?: ConfirmSubject;
  aiReview?: boolean;
}) {
  const [patientSaid, setPatientSaid] = useState<"yes" | "no" | null>(null);
  const [index, setIndex] = useState(0);
  const [steps, setSteps] = useState<Collected[]>([]);
  const [phase, setPhase] = useState<Phase>({ kind: "collect" });
  const [overrideOpen, setOverrideOpen] = useState(false);
  const [failures, setFailures] = useState(0);
  const resultRef = useRef<HTMLDivElement>(null);

  const methods = plan.methods;
  const current = methods[index];
  const answered = steps.filter((s) => !s.skipped).length;
  const remainingMethods = methods.length - index;

  useEffect(() => {
    if (phase.kind !== "collect") resultRef.current?.focus();
  }, [phase.kind]);

  async function submit(all: Collected[], override?: string) {
    setPhase({ kind: "submitting" });
    const res = await api<VerificationOutput>(`/api/patients/${patientId}/verifications`, {
      body: {
        context,
        entry,
        ...(orderId ? { orderId } : {}),
        steps: all.filter((s) => !s.skipped).map(toWire),
        ...(override ? { override: { reason: override } } : {}),
      },
    });
    if (res.ok) {
      if (res.data.result === "failed") {
        setFailures((n) => n + 1);
        setPhase({ kind: "failed", attempts: failures + 1 });
        return;
      }
      setPhase({ kind: "verified", out: res.data });
      return;
    }
    if (res.status === 422) {
      setFailures((n) => n + 1);
      setPhase({ kind: "failed", attempts: failures + 1 });
      return;
    }
    setPhase({ kind: "error", message: res.message });
  }

  function record(input: Collected) {
    const step = { ...input, at: index };
    const all = [...steps, step];
    setSteps(all);
    const nowAnswered = all.filter((s) => !s.skipped).length;
    const nextIndex = index + 1;
    setIndex(nextIndex);
    // A face check (or a code sent to a shared phone) never counts alone, so it cannot complete the check by itself.
    const supportOnly = plan.supportOnly ?? ["biometric"];
    if (!step.skipped && nowAnswered >= plan.requiredPasses && all.some((s) => !s.skipped && !supportOnly.includes(s.method))) void submit(all);
  }

  const doneUrl = (out: VerificationOutput) => {
    const u = new URL(next, window.location.origin);
    u.searchParams.set("v", out.verificationEventId);
    return u.pathname + u.search;
  };

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_360px] lg:items-start">
      <div className="min-w-0">
        {!plan.enoughMethods && phase.kind === "collect" && (
          <div className="mb-4">
            <Banner tone="warn" title="Not enough checks are available for this patient.">
              Complete the checks you can. Then {canOverride ? "override with a reason" : "ask a nurse or doctor to override with a reason"}.
            </Banner>
          </div>
        )}
        {plan.overrideExpected && phase.kind === "collect" && (
          <div className="mb-4">
            <Banner tone="warn" title="Emergency patient">
              The patient cannot answer. Use the checks below. An override with a reason is expected and is listed for review.
            </Banner>
          </div>
        )}

        {plan.risk && phase.kind === "collect" && (
          <p
            className={`mb-3 inline-flex min-h-9 items-center gap-2 rounded-full border px-3 text-sm font-semibold ${plan.risk.level === "low" ? "border-success/40 bg-success-bg text-success-text" : "border-warn-edge bg-warn-bg text-warn-text"}`}
          >
            <IconShield size={16} />
            {plan.risk.level === "low" ? "Quick check (low risk)" : `Two checks (high risk: ${plan.risk.reasons.join(", ")})`}
          </p>
        )}

        <ol aria-label="Progress" className="mb-4 flex flex-wrap gap-2">
          {Array.from({ length: plan.requiredPasses }, (_, i) => {
            const done = i < answered;
            return (
              <li
                key={i}
                className={`tabular flex min-h-9 items-center gap-1.5 rounded-full border px-3 text-sm font-semibold ${done ? "border-success bg-success-bg text-success-text" : i === answered ? "border-primary bg-primary-tint text-primary" : "border-line text-muted"}`}
              >
                {done ? <IconCheck size={15} /> : <span aria-hidden="true">{i + 1}</span>}
                Check {i + 1} of {plan.requiredPasses}
                {done && <span className="sr-only">, answered</span>}
              </li>
            );
          })}
        </ol>

        <div ref={resultRef} tabIndex={-1} className="outline-none focus-visible:shadow-none">
          {phase.kind === "collect" && current && (
            <StepCard
              key={`${current.method}-${index}-${failures}`}
              method={current.method}
              why={current.why}
              stepNo={answered + 1}
              patientId={patientId}
              hasPhoto={hasPhoto}
              cardPhoto={!noPhoto && (plan.ageBand === "adult" || plan.ageBand === "elderly")}
              docTypes={scanTypes(plan, noDocuments)}
              title={current.method === "phone_code" && plan.phoneCodeTo === "guardian" ? "Code to guardian's phone" : METHOD_LABEL[current.method]}
              canSkip={remainingMethods > 1 || answered > 0}
              onRecord={record}
            />
          )}

          {phase.kind === "collect" && !current && (
            <NoMoreMethods canOverride={canOverride} onOverride={() => setOverrideOpen(true)} />
          )}

          {phase.kind === "submitting" && (
            <div className="card overflow-hidden" role="status">
              <div className="h-0.5 overflow-hidden bg-primary-tint" aria-hidden="true">
                <div className="progress-bar h-full w-1/3 bg-primary" />
              </div>
              <div className="flex flex-col gap-2 p-5">
                <p className="text-[0.875rem] font-medium">Checking the answers</p>
                <div className="skeleton h-3 w-2/3" aria-hidden="true" />
                <div className="skeleton h-3 w-1/2" aria-hidden="true" />
              </div>
            </div>
          )}

          {phase.kind === "verified" && (
            <div className="enter-up card overflow-hidden border-success" role="status">
              <div className="flex items-start gap-3 bg-success-bg p-5 text-success-text">
                <span className="grid size-10 flex-none place-items-center rounded-full bg-success text-surface">
                  <IconShield size={22} />
                </span>
                <div>
                  <h2 className="text-lg font-bold">
                    {phase.out.result === "overridden" ? "Check overridden. Reason recorded." : "Identity confirmed"}
                  </h2>
                  <p className="tabular mt-0.5">
                    {phase.out.passes} of {phase.out.requiredPasses} checks passed. Valid until {fmtTime(phase.out.validUntil)}.
                  </p>
                </div>
              </div>
              {patientSaid === "no" && (
                <div role="alert" className="flex items-start gap-3 border-b border-danger/30 bg-danger-bg px-5 py-3 text-danger-text">
                  <IconCross size={18} className="mt-0.5 flex-none" />
                  <p className="text-[0.875rem] font-medium">The patient said this is not them. Stop, and start the check again with the wristband or another identifier.</p>
                </div>
              )}
              <div className="flex flex-col gap-2 p-5 sm:flex-row sm:flex-wrap sm:items-center">
                {patientSaid !== "no" && (
                  <a href={doneUrl(phase.out)} className="btn btn-primary btn-block sm:w-auto" autoFocus>
                    {continueLabel}
                  </a>
                )}
                {confirmSubject && phase.out.result !== "overridden" && (
                  <PatientConfirmButton subject={confirmSubject} verificationId={phase.out.verificationEventId} onAnswer={setPatientSaid} />
                )}
                {patientSaid === "yes" && (
                  <span role="status" className="pill pill-success">
                    Patient confirmed
                  </span>
                )}
              </div>
              {aiReview && (
                <div className="border-t border-line px-5 pb-5 pt-4">
                  <ReviewAsk patientId={patientId} verificationId={phase.out.verificationEventId} />
                </div>
              )}
            </div>
          )}

          {phase.kind === "failed" && (
            <FailedPanel
              attempts={phase.attempts}
              canTryMore={methods.length > 0}
              canOverride={canOverride}
              onTryNext={() => {
                setSteps([]);
                if (index >= methods.length) setIndex(0);
                setPhase({ kind: "collect" });
              }}
              onOverride={() => setOverrideOpen(true)}
            />
          )}

          {phase.kind === "error" && (
            <Banner
              tone="danger"
              role="alert"
              title="The check was not saved."
              action={
                <button type="button" className="btn btn-secondary" onClick={() => void submit(steps)}>
                  Try again
                </button>
              }
            >
              {phase.message}
            </Banner>
          )}
        </div>

        {phase.kind === "collect" && canOverride && current && (
          <p className="mt-4 text-sm text-muted">
            Cannot complete the checks?{" "}
            <button type="button" className="link font-semibold" onClick={() => setOverrideOpen(true)}>
              Override with a reason
            </button>
          </p>
        )}
      </div>

      <PlanPanel plan={plan} index={index} steps={steps} />

      <OverrideDialog
        open={overrideOpen}
        onClose={() => setOverrideOpen(false)}
        onSubmit={(reason) => {
          setOverrideOpen(false);
          void submit(steps, reason);
        }}
      />
    </div>
  );
}

/** Adults scan the national ID or passport (MRZ), children the birth certificate or notification, refugees their card or passport. */
function scanTypes(plan: IdPlan, noDocuments: boolean): DocType[] {
  if (noDocuments) return ["refugee_card", "passport"];
  if (plan.ageBand === "child" || plan.ageBand === "neonate_lt_3m") return ["birth_certificate"];
  return ["national_id", "passport"];
}

function PlanPanel({ plan, index, steps }: { plan: IdPlan; index: number; steps: Collected[] }) {
  return (
    <aside aria-label="Identity check plan" className="card p-4 lg:sticky lg:top-20">
      <h2 className="text-base font-bold">How to check this patient</h2>
      {plan.notes.length > 0 && (
        <ul className="mt-1.5 flex flex-col gap-1 text-sm text-muted">
          {plan.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}
      <ol className="mt-3 flex flex-col gap-2">
        {plan.methods.map((m, i) => {
          const st = steps.find((x) => x.at === i);
          const state = st ? (st.skipped ? "skipped" : "answered") : i === index ? "current" : "todo";
          return (
            <li
              key={m.method}
              aria-current={state === "current" ? "step" : undefined}
              className={`flex gap-2.5 rounded-lg border p-2.5 text-sm ${state === "current" ? "border-primary bg-primary-tint" : "border-line"}`}
            >
              <span
                className={`tabular grid size-6 flex-none place-items-center rounded-full text-xs font-bold ${state === "answered" ? "bg-success text-surface" : state === "current" ? "bg-primary text-on-primary" : "bg-surface-2 text-muted"}`}
                aria-hidden="true"
              >
                {state === "answered" ? <IconCheck size={14} /> : state === "skipped" ? <IconDash size={14} /> : i + 1}
              </span>
              <span className="min-w-0">
                <span className="block font-semibold">
                  {m.method === "phone_code" && plan.phoneCodeTo === "guardian" ? "Code to guardian's phone" : METHOD_SHORT[m.method]}
                  {state === "skipped" && <span className="font-normal text-muted"> (skipped)</span>}
                  {state === "answered" && <span className="sr-only"> (answered)</span>}
                </span>
                <span className="block text-muted">{m.why}</span>
              </span>
            </li>
          );
        })}
        {(plan.unavailable ?? []).map((m) => (
          <li key={m.method} className="flex gap-2.5 rounded-lg border border-dashed border-line p-2.5 text-sm text-muted">
            <span className="grid size-6 flex-none place-items-center rounded-full bg-surface-2 text-xs font-bold" aria-hidden="true">
              <IconDash size={14} />
            </span>
            <span className="min-w-0">
              <span className="block font-semibold text-text">
                {METHOD_SHORT[m.method]}: Not available on this system
              </span>
              <span className="block">{m.why}</span>
            </span>
          </li>
        ))}
      </ol>
      {plan.excluded.length > 0 && (
        <>
          <h3 className="mt-4 text-sm font-bold">Not used for this patient</h3>
          <ul className="mt-1.5 flex flex-col gap-1.5">
            {plan.excluded.map((x) => (
              <li key={x.method} className="flex gap-2 text-sm text-muted">
                <IconCross size={16} className="mt-0.5 flex-none" />
                <span>
                  <span className="font-semibold text-text">{METHOD_SHORT[x.method]}:</span> {x.reason}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
      <p className="mt-4 border-t border-line pt-3 text-xs text-muted">
        The wristband finds the record. It does not prove who the patient is.
      </p>
    </aside>
  );
}

function StepCard({
  method,
  why,
  stepNo,
  patientId,
  hasPhoto,
  cardPhoto,
  docTypes,
  title,
  canSkip,
  onRecord,
}: {
  method: IdMethod;
  why: string;
  stepNo: number;
  patientId: string;
  hasPhoto: boolean;
  cardPhoto: boolean;
  docTypes: DocType[];
  title: string;
  canSkip: boolean;
  onRecord: (s: Collected) => void;
}) {
  const formId = useId();
  const [name, setName] = useState("");
  const [dob, setDob] = useState("");
  const [yearOnly, setYearOnly] = useState(false);
  const [value, setValue] = useState("");
  const [guardianName, setGuardianName] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [attest, setAttest] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cardOpen, setCardOpen] = useState(false);
  const [scanOpen, setScanOpen] = useState(false);
  const [scanned, setScanned] = useState<{ dob?: string; verified: boolean } | null>(null);
  const errId = `${formId}-err`;

  const dobValid = yearOnly ? /^\d{4}$/.test(dob) : /^\d{4}-\d{2}-\d{2}$/.test(dob);

  const ready = useMemo(() => {
    switch (method) {
      case "patient_states_name_dob":
        return name.trim().length >= 2 && dobValid;
      case "guardian_confirms":
        return name.trim().length >= 2 && dobValid && guardianName.trim().length >= 2;
      case "id_document":
      case "phone_stated":
      case "mother_mrn":
        return value.trim().length >= 3;
      case "phone_code":
        return /^\d{6}$/.test(value);
      case "second_staff_attest":
        return username.trim().length > 0 && password.length > 0 && attest;
      default:
        return true;
    }
  }, [method, name, dobValid, guardianName, value, username, password, attest]);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!ready) {
      setError("Fill in every field before continuing.");
      return;
    }
    switch (method) {
      case "patient_states_name_dob":
        return onRecord({ method, name: name.trim(), dob });
      case "guardian_confirms":
        return onRecord({ method, name: name.trim(), dob, guardianName: guardianName.trim() });
      case "id_document":
        return onRecord({ method, value: value.trim(), ...(scanned?.dob ? { dob: scanned.dob } : {}) });
      case "phone_stated":
      case "mother_mrn":
      case "phone_code":
        return onRecord({ method, value: value.trim() });
      case "second_staff_attest":
        return onRecord({ method, attest: true, secondStaff: { username: username.trim(), password } });
      case "biometric":
        return onRecord({ method });
      default:
        return onRecord({ method, attest: true });
    }
  }

  const dobField = (label: string) => (
    <div>
      <label htmlFor={`${formId}-dob`} className="label">
        {label}
      </label>
      {yearOnly ? (
        <input
          id={`${formId}-dob`}
          inputMode="numeric"
          pattern="[0-9]{4}"
          maxLength={4}
          placeholder="Year, e.g. 1958"
          className="input tabular max-w-[12rem]"
          value={dob}
          onChange={(e) => setDob(e.target.value.replace(/\D/g, "").slice(0, 4))}
          autoComplete="off"
        />
      ) : (
        <input
          id={`${formId}-dob`}
          type="date"
          className="input tabular max-w-[14rem]"
          value={dob}
          onChange={(e) => setDob(e.target.value)}
          autoComplete="off"
        />
      )}
      <label className="mt-2 flex min-h-11 cursor-pointer items-center gap-2.5 text-[0.9375rem]">
        <input
          type="checkbox"
          className="size-5 accent-[var(--primary)]"
          checked={yearOnly}
          onChange={(e) => {
            setYearOnly(e.target.checked);
            setDob("");
          }}
        />
        Only the year is known
      </label>
    </div>
  );

  return (
    <form method="post" onSubmit={submit} noValidate className="enter-fade card p-5" aria-labelledby={`${formId}-title`} autoComplete="off">
      <p className="text-sm font-semibold text-muted">Check {stepNo}</p>
      <h2 id={`${formId}-title`} className="mt-0.5 text-xl font-bold">
        {title}
      </h2>
      <p className="mt-2 rounded-lg bg-surface-2 px-3 py-2.5 text-[0.9375rem]">{PROMPT[method]}</p>
      {why && <p className="mt-2 text-sm text-muted">Why: {why}</p>}

      <div className="mt-5 flex flex-col gap-4">
        {method === "patient_states_name_dob" && (
          <>
            <div>
              <label htmlFor={`${formId}-name`} className="label">
                Full name, as the patient says it
              </label>
              <input id={`${formId}-name`} className="input" value={name} onChange={(e) => setName(e.target.value)} autoFocus autoComplete="off" spellCheck={false} />
            </div>
            {dobField("Date of birth, as the patient says it")}
          </>
        )}

        {method === "guardian_confirms" && (
          <>
            <div>
              <label htmlFor={`${formId}-name`} className="label">
                Child&apos;s full name, as the guardian says it
              </label>
              <input id={`${formId}-name`} className="input" value={name} onChange={(e) => setName(e.target.value)} autoFocus autoComplete="off" spellCheck={false} />
            </div>
            {dobField("Child's date of birth")}
            <div>
              <label htmlFor={`${formId}-gname`} className="label">
                Guardian&apos;s own name
              </label>
              <input id={`${formId}-gname`} className="input" value={guardianName} onChange={(e) => setGuardianName(e.target.value)} autoComplete="off" spellCheck={false} />
            </div>
          </>
        )}

        {method === "phone_code" && <PhoneCodeField patientId={patientId} code={value} onCode={setValue} />}

        {method === "id_document" && (
          <div>
            {scanOpen ? (
              <DocumentScan
                startOpen
                types={docTypes}
                intro="Read on this computer only. The photo is not saved or sent anywhere."
                useLabel="Use this number"
                onClose={() => setScanOpen(false)}
                onUse={(fields) => {
                  const number = fields.find((f) => f.key === "nationalId" || f.key === "passportNumber" || f.key === "refugeeNumber" || f.key === "birthCertificate");
                  const dob = fields.find((f) => f.key === "dob");
                  if (number) setValue(number.value);
                  setScanned({ dob: dob?.verified ? dob.value : undefined, verified: !!number?.verified });
                  setScanOpen(false);
                }}
              />
            ) : (
              <button type="button" className="btn btn-primary" onClick={() => setScanOpen(true)}>
                <IconCamera size={18} />
                Scan the document
              </button>
            )}
            {scanned && (
              <p role="status" className="mt-2 text-sm text-muted">
                {scanned.verified ? "Number read from the code lines and checked." : "Number read from the document: check it against the document."}
                {scanned.dob ? " The date of birth on the document is checked too." : ""}
              </p>
            )}
          </div>
        )}

        {(method === "id_document" || method === "phone_stated" || method === "mother_mrn") && (
          <div>
            <label htmlFor={`${formId}-value`} className="label">
              {method === "id_document" ? "Number on the document (scanned or typed)" : method === "phone_stated" ? "Phone number, as said" : "Mother's MRN"}
            </label>
            <input
              id={`${formId}-value`}
              className="input tabular max-w-sm"
              inputMode={method === "phone_stated" ? "tel" : "text"}
              value={value}
              onChange={(e) => {
                setValue(e.target.value);
                if (method === "id_document") setScanned(null);
              }}
              autoFocus={method !== "id_document"}
              autoComplete="off"
              spellCheck={false}
            />
          </div>
        )}

        {method === "id_document" &&
          (cardPhoto ? (
            <div className="rounded-lg border border-line p-3">
              {cardOpen ? (
                <FaceCheck patientId={patientId} mode="card" onResult={() => setCardOpen(false)} />
              ) : (
                <button type="button" className="btn btn-secondary" onClick={() => setCardOpen(true)}>
                  <IconCamera size={18} />
                  Check the photo on the ID card (optional)
                </button>
              )}
            </div>
          ) : docTypes.includes("birth_certificate") ? (
            <p className="text-sm text-muted">A birth certificate has no photo, so there is no ID card photo check for a child.</p>
          ) : null)}

        {method === "photo_compare" && (
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
            {hasPhoto ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={`/api/patients/${patientId}/photo`}
                alt="Photo on file for this record"
                width={200}
                height={200}
                className="size-[200px] flex-none rounded-xl border border-line bg-surface-2 object-cover"
              />
            ) : (
              <span className="grid size-[200px] flex-none place-items-center rounded-xl border border-dashed border-line-strong bg-surface-2 text-muted">
                <IconCamera size={32} />
              </span>
            )}
            <div className="text-[0.9375rem]">
              <p className="font-semibold">Is the person in front of you the person in this photo?</p>
              <p className="mt-1 text-muted">If you are not sure, choose &ldquo;Not sure&rdquo; and use the next check.</p>
            </div>
          </div>
        )}

        {method === "second_staff_attest" && (
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor={`${formId}-u`} className="label">
                Colleague&apos;s staff ID
              </label>
              <input id={`${formId}-u`} className="input" value={username} onChange={(e) => setUsername(e.target.value)} autoFocus autoComplete="off" autoCapitalize="none" spellCheck={false} />
            </div>
            <div>
              <label htmlFor={`${formId}-p`} className="label">
                Colleague&apos;s password
              </label>
              <input id={`${formId}-p`} type="password" className="input" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />
            </div>
            <label className="flex min-h-11 cursor-pointer items-start gap-2.5 text-[0.9375rem] sm:col-span-2">
              <input type="checkbox" className="mt-0.5 size-5 flex-none accent-[var(--primary)]" checked={attest} onChange={(e) => setAttest(e.target.checked)} />
              <span>
                <IconUser size={16} className="mr-1 inline align-[-2px]" />I am the colleague and I have checked this patient&apos;s identity myself.
              </span>
            </label>
          </div>
        )}

        {method === "biometric" && (
          <FaceCheck
            patientId={patientId}
            mode="live"
            onResult={(out) => {
              if (!out || out.advisory || (out.outcome !== "match" && out.outcome !== "no_match")) onRecord({ method, skipped: true });
              else onRecord({ method });
            }}
          />
        )}
      </div>

      {error && (
        <p id={errId} role="alert" className="field-error mt-4">
          {error}
        </p>
      )}

      <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:items-center">
        {canSkip && method !== "photo_compare" && (
          <button type="button" className="btn btn-secondary" onClick={() => onRecord({ method, skipped: true })}>
            Skip, use another check
          </button>
        )}
        {method === "photo_compare" ? (
          <>
            <button type="button" className="btn btn-secondary sm:ml-auto" onClick={() => onRecord({ method, skipped: true })}>
              Not sure
            </button>
            <button type="button" className="btn btn-danger-outline" onClick={() => onRecord({ method, attest: false })}>
              <IconCross size={18} />
              Different person
            </button>
            <button type="submit" className="btn btn-primary" disabled={!hasPhoto}>
              <IconCheck size={18} />
              Same person
            </button>
          </>
        ) : method === "biometric" ? null : (
          <button type="submit" className="btn btn-primary sm:ml-auto" aria-describedby={error ? errId : undefined}>
            Record answer
          </button>
        )}
      </div>
    </form>
  );
}

function FailedPanel({
  attempts,
  canTryMore,
  canOverride,
  onTryNext,
  onOverride,
}: {
  attempts: number;
  canTryMore: boolean;
  canOverride: boolean;
  onTryNext: () => void;
  onOverride: () => void;
}) {
  return (
    <div className="enter-up card danger-edge overflow-hidden border-danger" role="alert">
      <div className="flex items-start gap-3 bg-danger-bg p-5 pl-6 text-danger-text">
        <IconStop size={26} className="flex-none" />
        <div>
          <h2 className="text-lg font-bold">{attempts >= 2 ? "Details still don't match." : "These details don't match this patient."}</h2>
          <p className="mt-0.5">
            {attempts >= 2
              ? "Ask a colleague to check the wristband. This has been recorded."
              : "Check the wristband and ask again. Do not continue with this chart until the identity is confirmed."}
          </p>
        </div>
      </div>
      <div className="flex flex-col gap-2 p-5 pl-6 sm:flex-row sm:flex-wrap">
        {canTryMore && (
          <button type="button" className="btn btn-primary" onClick={onTryNext}>
            Start the check again
          </button>
        )}
        <a href="/search" className="btn btn-secondary">
          Find a different patient
        </a>
        {canOverride && (
          <button type="button" className="btn btn-danger-outline" onClick={onOverride}>
            Override with a reason
          </button>
        )}
      </div>
    </div>
  );
}

function NoMoreMethods({ canOverride, onOverride }: { canOverride: boolean; onOverride: () => void }) {
  return (
    <div className="card p-5">
      <h2 className="text-lg font-bold">No more checks available</h2>
      <p className="mt-1 text-muted">
        {canOverride ? "Override with a reason to continue. The override is listed for review." : "Ask a nurse or doctor to complete the check."}
      </p>
      {canOverride && (
        <button type="button" className="btn btn-danger-outline mt-4" onClick={onOverride}>
          Override with a reason
        </button>
      )}
    </div>
  );
}

function OverrideDialog({ open, onClose, onSubmit }: { open: boolean; onClose: () => void; onSubmit: (reason: string) => void }) {
  const [reason, setReason] = useState("");
  const [touched, setTouched] = useState(false);
  const id = useId();
  const valid = reason.trim().length >= 10;
  return (
    <Dialog
      open={open}
      onClose={onClose}
      tone="danger"
      title="Override the identity check"
      description="Use only when the checks cannot be completed, for example an unconscious patient. Your name, the time and the reason are recorded and reviewed."
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-danger"
            onClick={() => {
              setTouched(true);
              if (valid) onSubmit(reason.trim());
            }}
          >
            Override and continue
          </button>
        </>
      }
    >
      <label htmlFor={id} className="label">
        Reason (at least 10 characters)
      </label>
      <textarea
        id={id}
        className="textarea"
        maxLength={300}
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        aria-invalid={touched && !valid ? true : undefined}
        aria-describedby={`${id}-help`}
      />
      <p id={`${id}-help`} className={touched && !valid ? "field-error" : "hint mt-1.5"}>
        {touched && !valid ? "Write a reason of at least 10 characters." : `${reason.trim().length} of 300`}
      </p>
    </Dialog>
  );
}
