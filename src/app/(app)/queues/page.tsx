import type { Metadata } from "next";
import Link from "next/link";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { PageHeader } from "@/components/ui/PageHeader";
import { IconChevronRight, IconQueue } from "@/components/icons";
import { listServicePoints } from "@/lib/services/queues";
import { load, requirePermission } from "../_server/page";
import { SERVICE_POINTS } from "./points";

export const metadata: Metadata = { title: "Outpatient queue" };

const ROLE_POINT: Record<string, string> = {
  records_clerk: "REG",
  nurse: "TRIAGE",
  lab: "LAB",
  pharmacist: "PHARMACY",
};

export default async function QueuesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { session } = await requirePermission("queue.call");
  const all = (await searchParams).all !== undefined;
  if (!all) {
    const room = (await cookies()).get("opd_room")?.value;
    const target = session.role === "doctor" ? (room && /^CONSULT-[0-9]{1,2}$/.test(room) ? room : "CONSULT-1") : ROLE_POINT[session.role];
    if (target) redirect(`/queues/${target}`);
  }
  const res = await load(() => listServicePoints(session));
  const points = res.ok && res.data.length ? res.data : SERVICE_POINTS.map((p) => ({ ...p, waiting: null as number | null }));
  return (
    <div>
      <PageHeader title="Outpatient queue">Choose your service point.</PageHeader>
      <ul className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(16rem,1fr))]">
        {points.map((p) => (
          <li key={p.code}>
            <Link href={`/queues/${p.code}`} className="card flex min-h-16 items-center gap-3 p-3 transition-colors duration-150 hover:border-line-strong">
              <span className="grid size-10 place-items-center rounded-lg bg-primary-tint text-primary">
                <IconQueue size={20} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block font-semibold">{p.name}</span>
                <span className="block text-sm text-muted">
                  <span className="font-mono">{p.code}</span>
                  {typeof p.waiting === "number" && <span className="tabular"> | {p.waiting} waiting</span>}
                </span>
              </span>
              <IconChevronRight size={20} className="text-muted" />
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
