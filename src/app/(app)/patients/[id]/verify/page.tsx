import type { Metadata } from "next";
import Link from "next/link";
import { can } from "@/lib/contracts";
import { aiConfig } from "@/lib/ai";
import { getPatient } from "@/lib/services/patients";
import { getIdPlan } from "@/lib/services/identity";
import { getOrder } from "@/lib/services/orders";
import { PatientIdentityHeader } from "@/components/patient/PatientIdentityHeader";
import { VerifyStepper } from "@/components/verify/VerifyStepper";
import { ForbiddenPanel } from "@/components/ui/States";
import { CONTEXT_LABEL } from "@/components/patient/flags";
import { IconChevronLeft } from "@/components/icons";
import { load, requirePermission } from "../../../_server/page";
import { one, parseContext, parseEntry, safePath, uuidOrUndefined, type SP } from "../../../_server/params";

export const metadata: Metadata = { title: "Identity check" };

const CONTINUE: Record<string, string> = {
  chart_open: "Open chart",
  med_admin: "Continue to the medication check",
  lab_sample: "Continue to the sample check",
  imaging: "Continue to the imaging check",
  registration: "Continue",
  queue_call: "Back to the queue",
  transfusion: "Continue to the transfusion check",
  discharge: "Continue to discharge",
  bed_move: "Continue the bed move",
};

export default async function VerifyPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SP> }) {
  const { id } = await params;
  const sp = await searchParams;
  const { session } = await requirePermission("identity.verify");
  const context = parseContext(one(sp, "context"));
  const entry = parseEntry(one(sp, "entry"));
  const orderId = uuidOrUndefined(one(sp, "orderId"));
  const next = safePath(one(sp, "next"), orderId ? `/orders/${orderId}/act` : `/patients/${id}`);

  const [patient, plan, order] = await Promise.all([
    load(() => getPatient(session, id, { entry })),
    load(() => getIdPlan(session, id, context)),
    orderId ? load(() => getOrder(session, orderId)) : Promise.resolve(null),
  ]);
  if (!patient.ok || !plan.ok) return <ForbiddenPanel />;

  return (
    <div className="mx-auto max-w-[1180px]">
      <Link href={entry === "ward_board" && patient.data.admission ? `/wards/${patient.data.admission.wardId}` : "/"} className="mb-2 inline-flex min-h-9 items-center gap-1 rounded-md text-[0.8125rem] text-muted hover:text-text max-md:min-h-11">
        <IconChevronLeft size={16} />
        Back
      </Link>
      <p className="eyebrow">Identity check: {CONTEXT_LABEL[context]}</p>
      <h1 className="mb-4 mt-1 text-[1.5rem] leading-tight md:text-[1.75rem]">Check this is the right patient</h1>
      <PatientIdentityHeader patient={patient.data} hideName showPhoto={false} level={2} />
      {order?.ok && (
        <p className="mt-3 rounded-lg border border-line bg-surface px-4 py-2.5 text-[0.8125rem]">
          <span className="font-semibold">Order: </span>
          {order.data.display}
          {order.data.dose ? `, ${order.data.dose}` : ""}
          {order.data.route ? `, ${order.data.route}` : ""}
        </p>
      )}
      <div className="mt-5">
        <VerifyStepper
          patientId={id}
          plan={plan.data}
          context={context}
          entry={entry}
          orderId={orderId}
          next={next}
          canOverride={can(session.role, "identity.override")}
          hasPhoto={patient.data.hasPhoto}
          noDocuments={patient.data.idProfile.flags.includes("no_documents")}
          noPhoto={patient.data.idProfile.flags.includes("prefers_no_photo")}
          continueLabel={CONTINUE[context]}
          confirmSubject={{ patientId: id }}
          aiReview={aiConfig().enabled}
        />
      </div>
    </div>
  );
}
