import "server-only";
import { redirect } from "next/navigation";
import type { PatientDetail, VerifEntry } from "@/lib/contracts";
import { can } from "@/lib/contracts";
import type { Session } from "@/lib/auth/types";
import { getPatient } from "@/lib/services/patients";
import type { PatientTab } from "@/components/patient/PatientTabs";
import { load } from "./page";

export function verifyHref(patientId: string, next: string, entry: VerifEntry = "search", context = "chart_open") {
  return `/patients/${patientId}/verify?context=${context}&entry=${entry}&next=${encodeURIComponent(next)}`;
}

export function tabsFor(session: Session): Record<PatientTab, boolean> {
  return {
    profile: can(session.role, "summary.view"),
    summary: can(session.role, "summary.view"),
    journey: true,
    notes: can(session.role, "note.view"),
    records: can(session.role, "summary.view"),
    orders: can(session.role, "order.view"),
    identity: can(session.role, "identity.profile.edit") || can(session.role, "wristband.issue") || can(session.role, "photo.capture"),
  };
}

export async function loadPatientOrGate(session: Session, id: string, entry: VerifEntry, here: string): Promise<PatientDetail | null> {
  const res = await load(() => getPatient(session, id, { entry }));
  if (!res.ok) {
    if (res.code === "identity_check_required") redirect(verifyHref(id, here, entry));
    return null;
  }
  const p = res.data;
  if (p.verificationRequired && !p.verification) redirect(verifyHref(id, here, entry));
  return p;
}

export function gateOn428(code: string, id: string, here: string, entry: VerifEntry) {
  if (code === "identity_check_required") redirect(verifyHref(id, here, entry));
}
