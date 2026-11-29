import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/ui/PageHeader";
import { IconChevronRight, IconQueue } from "@/components/icons";
import { listServicePoints } from "@/lib/services/queues";
import { load, requirePermission } from "../_server/page";
import { SERVICE_POINTS } from "./points";

export const metadata: Metadata = { title: "Outpatient queue" };

export default async function QueuesPage() {
  const { session } = await requirePermission("queue.call");
  const res = await load(() => listServicePoints(session));
  const points = res.ok && res.data.length ? res.data : SERVICE_POINTS.map((p) => ({ ...p, waiting: null as number | null }));
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="Outpatient queue">Choose your service point.</PageHeader>
      <ul className="grid gap-3 sm:grid-cols-2">
        {points.map((p) => (
          <li key={p.code}>
            <Link href={`/queues/${p.code}`} className="card flex min-h-20 items-center gap-3 p-4 transition-colors duration-150 hover:border-line-strong">
              <span className="grid size-11 place-items-center rounded-lg bg-primary-tint text-primary">
                <IconQueue size={22} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-lg font-semibold">{p.name}</span>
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
