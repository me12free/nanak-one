import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { resolveWristband } from "@/lib/services/wristbands";
import { Banner } from "@/components/ui/Banner";
import { ForbiddenPanel } from "@/components/ui/States";
import { load, requirePermission } from "../../_server/page";

export const metadata: Metadata = { title: "Wristband" };

export default async function WristbandLanding({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const { session } = await requirePermission("patient.search");
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) return <Revoked notFound />;
  const res = await load(() => resolveWristband(session, token));
  if (res.ok) {
    const pid = res.data.patientId;
    redirect(`/patients/${pid}/verify?context=chart_open&entry=wristband_scan&next=${encodeURIComponent(`/patients/${pid}`)}`);
  }
  if (res.status === 410) return <Revoked />;
  if (res.status === 403) return <ForbiddenPanel />;
  return <Revoked notFound />;
}

function Revoked({ notFound = false }: { notFound?: boolean }) {
  return (
    <div className="mx-auto max-w-lg py-6">
      <Banner tone="danger" role="alert" title={notFound ? "No patient found for this wristband." : "This wristband has been replaced."}>
        {notFound
          ? "Find the patient by name or MRN instead."
          : "It no longer points to a patient. Do not use it. Check the patient's identity and print a new wristband."}
      </Banner>
      <div className="mt-4 flex flex-wrap gap-2">
        <Link href="/search" className="btn btn-primary">
          Find patient
        </Link>
        <Link href="/scan" className="btn btn-secondary">
          Scan again
        </Link>
      </div>
    </div>
  );
}
