import type { Metadata } from "next";
import { getWardBoard } from "@/lib/services/wards";
import { BoardView } from "@/components/board/BoardView";
import { PageHeader } from "@/components/ui/PageHeader";
import { EmptyState, ForbiddenPanel } from "@/components/ui/States";
import { load, requirePermission } from "../../_server/page";

export const metadata: Metadata = { title: "Ward board" };

export default async function WardBoardPage({ params }: { params: Promise<{ wardId: string }> }) {
  const { wardId } = await params;
  const { session } = await requirePermission("ward.view");
  const res = await load(() => getWardBoard(session, wardId));
  if (!res.ok) return <ForbiddenPanel />;
  const { ward, beds } = res.data;
  const groupCount = new Set(beds.filter((b) => b.nameAlert).map((b) => b.nameAlert!.groupId)).size;
  const due = beds.reduce((n, b) => n + b.dueOrderCount, 0);
  const review = beds.reduce((n, b) => n + b.pendingReviewCount, 0);
  const flags = beds.reduce((n, b) => n + (b.openFlagCount ?? 0), 0);
  const stats: { label: string; value: number; tone?: "alert" }[] = [
    { label: "Patients", value: beds.length },
    { label: "Name alerts", value: groupCount, tone: groupCount > 0 ? "alert" : undefined },
    { label: "Orders due", value: due },
    { label: "Records to review", value: review },
    { label: "Open flags", value: flags },
  ];
  return (
    <>
      <PageHeader
        title={ward.name}
        crumbs={[{ label: "Ward" }, { label: "Ward board", href: "/wards" }, { label: ward.name }]}
        meta={
          <>
            <span className="tabular">
              {beds.length} {beds.length === 1 ? "patient" : "patients"}
            </span>
            <span
              role="status"
              aria-live="polite"
              className={groupCount > 0 ? "inline-flex items-center gap-1.5 font-semibold text-alert-text" : ""}
            >
              {groupCount > 0 && <span aria-hidden="true" className="size-1.5 rounded-full bg-alert-edge" />}
              {groupCount === 0 ? "No name alerts on this ward" : `${groupCount} name ${groupCount === 1 ? "alert" : "alerts"} on this ward`}
            </span>
          </>
        }
      />
      <dl className="mb-5 hidden grid-cols-2 sm:grid gap-px overflow-hidden rounded-lg border border-line bg-[var(--border)] shadow-e1 sm:grid-cols-5">
        {stats.map((s) => (
          <div key={s.label} className="bg-surface px-4 py-2.5">
            <dt className="text-[0.75rem] font-medium text-muted">{s.label}</dt>
            <dd className={`tabular mt-0.5 text-[1.25rem] font-semibold leading-tight tracking-tight ${s.tone === "alert" ? "text-alert-text" : ""}`}>{s.value}</dd>
          </div>
        ))}
      </dl>
      {beds.length === 0 ? <EmptyState title="No patients on this ward." /> : <BoardView beds={beds} wardName={ward.name} />}
    </>
  );
}
