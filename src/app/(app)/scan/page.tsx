import type { Metadata } from "next";
import { can } from "@/lib/contracts";
import { PageHeader } from "@/components/ui/PageHeader";
import { requirePermission } from "../_server/page";
import { one, type SP } from "../_server/params";
import { ScanClient } from "./ScanClient";

export const metadata: Metadata = { title: "Find patient" };

export default async function ScanPage({ searchParams }: { searchParams: Promise<SP> }) {
  const { session } = await requirePermission("patient.search");
  const m = one(await searchParams, "mode");
  const initial = m === "search" || m === "ticket" ? m : "scan";
  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader title="Find patient">
        Scan a wristband, search by name or MRN, or use the ticket number. Each one finds the record; the identity check that follows confirms the person.
      </PageHeader>
      <ScanClient canQueue={can(session.role, "queue.call")} initial={initial} />
    </div>
  );
}
