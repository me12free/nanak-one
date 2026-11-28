"use client";

import { useEffect, useState } from "react";
import { IconShield } from "@/components/icons";

const CLINICAL = new Set(["nurse", "doctor", "lab"]);
const KEY = "rr_shift_pledge";

export function ShiftPledge({ role }: { role: string }) {
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (!CLINICAL.has(role)) return;
    try {
      setShow(!sessionStorage.getItem(KEY));
    } catch {
      setShow(false);
    }
  }, [role]);
  if (!show) return null;
  return (
    <section aria-label="Start of shift" className="enter-up mb-4 flex flex-col gap-3 rounded-lg border border-primary/20 bg-primary-tint px-4 py-3 sm:flex-row sm:items-center">
      <span aria-hidden="true" className="grid size-9 flex-none place-items-center rounded-full bg-surface text-primary shadow-e1">
        <IconShield size={18} />
      </span>
      <p className="min-w-0 flex-1 text-[0.875rem]">
        <span className="font-semibold">Start of shift.</span> I check two identifiers for every patient, every time, before any medicine, sample or scan.
      </p>
      <button
        type="button"
        className="btn btn-primary btn-sm flex-none"
        onClick={() => {
          try {
            sessionStorage.setItem(KEY, new Date().toISOString());
          } catch {
            /* storage blocked: the pledge simply shows again next page */
          }
          setShow(false);
        }}
      >
        I will
      </button>
    </section>
  );
}
