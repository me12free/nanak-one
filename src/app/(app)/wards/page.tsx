import type { Metadata } from "next";
import Link from "next/link";
import { listWards } from "@/lib/services/wards";
import { PageHeader } from "@/components/ui/PageHeader";
import { EmptyState } from "@/components/ui/States";
import { IconChevronRight, IconTwoHeads } from "@/components/icons";
import { requirePermission } from "../_server/page";

export const metadata: Metadata = { title: "Wards" };

export default async function WardsPage() {
  const { session } = await requirePermission("ward.view");
  const wards = await listWards(session);
  return (
    <>
      <PageHeader title="Wards">Choose a ward to see its board.</PageHeader>
      {wards.length === 0 ? (
        <EmptyState title="No wards set up yet.">Ask an administrator to import ward admissions.</EmptyState>
      ) : (
        <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {wards.map((w) => (
            <li key={w.id}>
              <Link href={`/wards/${w.id}`} className="card flex min-h-[88px] items-center gap-4 p-4 transition-colors duration-150 hover:border-line-strong">
                <span className="min-w-0 flex-1">
                  <span className="block text-lg font-semibold">{w.name}</span>
                  <span className="tabular mt-0.5 block text-sm text-muted">
                    {w.occupiedBeds} patients | {w.dueOrders} orders due
                  </span>
                  {w.alertCount > 0 && (
                    <span className="tabular mt-1.5 inline-flex items-center gap-1 rounded border border-alert-edge bg-alert-bg px-1.5 py-0.5 text-xs font-semibold text-alert-text">
                      <IconTwoHeads size={14} />
                      {w.alertCount} name {w.alertCount === 1 ? "alert" : "alerts"}
                    </span>
                  )}
                </span>
                <IconChevronRight size={20} className="text-muted" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
