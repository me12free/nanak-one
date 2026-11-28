"use client";

import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { ConfirmCardOutput, PatientConfirmOutput } from "@/lib/contracts";
import { api } from "@/components/api";
import { PatientPhoto } from "@/components/patient/PatientPhoto";
import { IconCheck, IconClose, IconCross } from "@/components/icons";

/** Holds no name or date of birth: those are fetched only after the check has passed. */
export interface ConfirmSubject {
  patientId: string;
}

interface CardData {
  patientId: string;
  firstName: string;
  birthYear: string | null;
  hasPhoto: boolean;
  guardianMode: boolean;
}

type Answer = "yes" | "no" | null;

function useVoice(): boolean {
  const [ok, setOk] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    const check = () => setOk(window.speechSynthesis.getVoices().length > 0);
    check();
    window.speechSynthesis.addEventListener("voiceschanged", check);
    return () => window.speechSynthesis.removeEventListener("voiceschanged", check);
  }, []);
  return ok;
}

function speak(text: string, lang: string) {
  const u = new SpeechSynthesisUtterance(text);
  u.lang = lang;
  u.rate = 0.9;
  const v = window.speechSynthesis.getVoices().find((x) => x.lang.toLowerCase().startsWith(lang.slice(0, 2)));
  if (v) u.voice = v;
  window.speechSynthesis.speak(u);
}

export function PatientConfirmButton({
  subject,
  verificationId,
  onAnswer,
}: {
  subject: ConfirmSubject;
  verificationId: string;
  onAnswer: (a: "yes" | "no") => void;
}) {
  const [card, setCard] = useState<CardData | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const open = async () => {
    setBusy(true);
    setError(null);
    const res = await api<ConfirmCardOutput>(`/api/patients/${subject.patientId}/confirm-card`);
    setBusy(false);
    if (!res.ok) {
      setError(res.status === 428 ? "The check has expired. Start the check again." : "The confirm card could not be opened. Try again.");
      return;
    }
    setCard({ patientId: subject.patientId, firstName: res.data.firstName, birthYear: res.data.birthYear, hasPhoto: res.data.photoUrl !== null, guardianMode: res.data.isMinor });
  };

  const record = async (a: "yes" | "no") => {
    const res = await api<PatientConfirmOutput>(`/api/patients/${subject.patientId}/verifications/${verificationId}/patient-confirm`, { body: { answer: a } });
    if (!res.ok && a === "yes") setError("The patient's answer was not saved. Ask again.");
    // A "no" is acted on in the staff view even if saving failed: the check is treated as not passed.
    onAnswer(a);
  };

  return (
    <>
      <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => void open()}>
        <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <rect x="5" y="2.5" width="14" height="19" rx="2.5" />
          <path d="M10 18.5h4" />
        </svg>
        {busy ? "Opening" : "Ask the patient to confirm"}
      </button>
      {error && (
        <p role="alert" className="field-error">
          {error}
        </p>
      )}
      {card && (
        <PatientConfirmCard
          subject={card}
          onClose={() => setCard(null)}
          onAnswer={(a) => {
            void record(a);
          }}
        />
      )}
    </>
  );
}

function PatientConfirmCard({ subject, onClose, onAnswer }: { subject: CardData; onClose: () => void; onAnswer: (a: "yes" | "no") => void }) {
  const [answer, setAnswer] = useState<Answer>(null);
  const voice = useVoice();
  const titleId = useId();
  const yesRef = useRef<HTMLButtonElement>(null);
  const g = subject.guardianMode;
  const qEn = g ? "Is this your child?" : "Is this you?";
  const qSw = g ? "Je, huyu ni mtoto wako?" : "Je, huyu ni wewe?";
  const yesEn = g ? "Yes, this is my child" : "Yes, this is me";
  const yesSw = g ? "Ndiyo, ni mtoto wangu" : "Ndiyo, ni mimi";
  const born = subject.birthYear ? `born ${subject.birthYear}` : "";
  const bornSw = subject.birthYear ? `mwaka wa kuzaliwa ${subject.birthYear}` : "";

  useEffect(() => {
    yesRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    };
  }, [onClose]);

  const pick = (a: "yes" | "no") => {
    setAnswer(a);
    onAnswer(a);
  };

  return createPortal(
    <div role="dialog" aria-modal="true" aria-labelledby={titleId} className="enter-fade fixed inset-0 z-[90] flex flex-col bg-surface">
      <div className="flex items-center justify-between gap-3 border-b border-line bg-surface-2/70 px-4 py-2.5">
        <p className="flex items-center gap-2 text-[0.8125rem] text-muted">
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M3 12a9 9 0 0115.5-6.3L21 8M21 3v5h-5" />
          </svg>
          Turn the screen to the patient / Geuza skrini kwa mgonjwa
        </p>
        <button type="button" className="btn btn-ghost btn-sm flex-none" onClick={onClose}>
          <IconClose size={16} />
          Staff view
        </button>
      </div>

      <div className="mx-auto flex w-full max-w-xl flex-1 flex-col items-center justify-center gap-6 overflow-y-auto px-5 py-8 text-center">
        {answer === null ? (
          <>
            {subject.hasPhoto && (
              <div className="rounded-2xl border border-line bg-surface p-2 shadow-e2">
                <PatientPhoto patientId={subject.patientId} hasPhoto size={168} alt={g ? "Photo of the child on file" : "Your photo on file"} />
              </div>
            )}
            <div>
              <p className="font-heading text-[2.5rem] font-bold leading-tight">{subject.firstName}</p>
              {born && (
                <p className="tabular mt-1 text-[1.25rem] text-muted">
                  {born} <span className="text-subtle">/ {bornSw}</span>
                </p>
              )}
            </div>
            <h2 id={titleId} className="text-[1.75rem] font-medium leading-snug">
              {qEn}
              <span className="block text-[1.25rem] text-muted">{qSw}</span>
            </h2>
            {voice && (
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => {
                  speak(`${subject.firstName}, ${born}. ${qEn}`, "en-GB");
                  speak(`${subject.firstName}, ${bornSw}. ${qSw}`, "sw-KE");
                }}
              >
                <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M11 5L6 9H3v6h3l5 4z" />
                  <path d="M15.5 8.5a5 5 0 010 7M18.5 5.5a9 9 0 010 13" />
                </svg>
                Read aloud / Soma kwa sauti
              </button>
            )}
            <div className="grid w-full gap-3 sm:grid-cols-2">
              <button
                ref={yesRef}
                type="button"
                onClick={() => pick("yes")}
                className="flex min-h-28 flex-col items-center justify-center gap-1.5 rounded-2xl bg-success px-4 py-4 text-white shadow-e2 transition-transform duration-150 active:scale-[0.98]"
              >
                <IconCheck size={36} />
                <span className="text-[1.25rem] font-semibold">{yesEn}</span>
                <span className="text-[1rem] opacity-90">{yesSw}</span>
              </button>
              <button
                type="button"
                onClick={() => pick("no")}
                className="flex min-h-28 flex-col items-center justify-center gap-1.5 rounded-2xl border-2 border-danger bg-surface px-4 py-4 text-danger shadow-e1 transition-transform duration-150 active:scale-[0.98]"
              >
                <IconCross size={36} />
                <span className="text-[1.25rem] font-semibold">No</span>
                <span className="text-[1rem] opacity-90">Hapana</span>
              </button>
            </div>
          </>
        ) : answer === "yes" ? (
          <div role="status" className="enter-up flex flex-col items-center gap-4">
            <span className="grid size-20 place-items-center rounded-full bg-success-bg text-success">
              <IconCheck size={44} />
            </span>
            <p className="font-heading text-[2rem] font-bold">Thank you</p>
            <p className="text-[1.25rem] text-muted">Asante</p>
            <button type="button" className="btn btn-primary mt-4" onClick={onClose}>
              Back to staff view
            </button>
          </div>
        ) : (
          <div role="alert" className="enter-up flex flex-col items-center gap-4">
            <span className="grid size-20 place-items-center rounded-full bg-danger-bg text-danger">
              <IconCross size={44} />
            </span>
            <p className="font-heading text-[1.75rem] font-bold">Thank you. Please wait for the nurse.</p>
            <p className="text-[1.125rem] text-muted">Asante. Tafadhali subiri muuguzi.</p>
            <button type="button" className="btn btn-primary mt-4" onClick={onClose}>
              Back to staff view
            </button>
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
