import type { OrderActionKind, OrderKind, VerifContext } from "@/lib/contracts";

export const KIND_CONTEXT: Record<OrderKind, VerifContext> = { medication: "med_admin", lab: "lab_sample", imaging: "imaging" };

export const KIND_VERB: Record<OrderKind, string> = { medication: "Give", lab: "Collect", imaging: "Perform" };

export const KIND_LABEL: Record<OrderKind, string> = { medication: "Medication", lab: "Lab sample", imaging: "Imaging" };

export const DONE_ACTION: Record<OrderKind, { action: OrderActionKind; label: string; past: string }> = {
  medication: { action: "med_given", label: "Record as given", past: "given" },
  lab: { action: "sample_collected", label: "Record sample collected", past: "collected" },
  imaging: { action: "imaging_done", label: "Record as done", past: "done" },
};

export const NOT_DONE_ACTION: Record<OrderKind, { action: OrderActionKind; label: string; past: string }> = {
  medication: { action: "med_withheld", label: "Record as withheld", past: "withheld" },
  lab: { action: "not_done", label: "Record as not collected", past: "not collected" },
  imaging: { action: "not_done", label: "Record as not done", past: "not done" },
};

export const RULE_TITLE: Record<string, string> = {
  IDENTITY_UNRESOLVED: "Order has no confirmed patient",
  PATIENT_MISMATCH: "Wrong patient",
  ALLERGY: "Allergy",
  SEX: "Does not fit this patient's sex",
  AGE: "Outside the age limits",
  DUPLICATE: "Already done recently",
  NO_INDICATION: "No recorded reason for this order",
  BETTER_FIT_OTHER: "Possible wrong patient",
};

export function orderLine(o: { display: string; dose: string | null; route: string | null; frequency: string | null }): string {
  const dose = o.dose && !o.display.toLowerCase().includes(o.dose.toLowerCase()) ? o.dose : null;
  return [o.display, dose, o.route, o.frequency].filter(Boolean).join(", ");
}
