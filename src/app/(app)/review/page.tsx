import type { Metadata } from "next";
import Link from "next/link";
import { listOverrides } from "@/lib/services/watchdog";
import { PageHeader } from "@/components/ui/PageHeader";
import { EmptyState, ForbiddenPanel } from "@/components/ui/States";
import { fmtDateTime } from "@/components/format";
import { CONTEXT_LABEL } from "@/components/patient/flags";
import { RULE_TITLE } from "@/components/orders/orderText";
import { IconShield, IconStop } from "@/components/icons";
import { load, requirePermission } from "../_server/page";
import { one, type SP } from "../_server/params";

export const metadata: Metadata = { title: "Overrides" };

export default async function OverridesPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const { session } = await requirePermission("watchdog.review");
  const cursor = one(sp, "cursor");
  const res = await load(() => listOverrides(session, { cursor: cursor && cursor.length <= 200 ? cursor : undefined }));
  if (!res.ok) return <ForbiddenPanel />;
  const { items, nextCursor } = res.data;
  return (
    <>
      <PageHeader title="Overrides">Every time staff continued past a blocked order or an identity check, with their reason. Newest first.</PageHeader>
      {items.length === 0 ? (
        <EmptyState title="No overrides to review." />
      ) : (
        <ul className="grid gap-2.5 lg:grid-cols-2">
          {items.map((it) => (
            <li key={it.type === "watchdog" ? it.runId : it.verificationEventId} className="card relative flex flex-col overflow-hidden px-4 py-3 pl-5 before:absolute before:inset-y-0 before:left-0 before:w-[3px] before:bg-danger before:content-['']">
              <div className="flex flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between">
                <p className="flex items-center gap-2 font-semibold">
                  {it.type === "watchdog" ? <IconStop size={18} className="text-danger" /> : <IconShield size={18} className="text-danger" />}
                  {it.type === "watchdog"
                    ? `${it.flags.map((f) => RULE_TITLE[f.ruleCode] ?? f.ruleCode).join(", ")}: ${it.order.display}`
                    : `Identity check overridden: ${CONTEXT_LABEL[it.context] ?? it.context} (${it.passes} of ${it.requiredPasses} checks passed)`}
                </p>
                <p className="tabular text-sm text-muted">{fmtDateTime(it.at)}</p>
              </div>
              {it.type === "watchdog" && it.flags[0] && <p className="mt-0.5 text-[0.875rem] text-muted">{it.flags[0].message}</p>}
              <p className="mt-1.5 rounded-lg bg-surface-2 px-3 py-1.5 text-[0.875rem]">
                <span className="font-semibold">{it.overriddenBy.displayName}:</span> &ldquo;{it.reason}&rdquo;
              </p>
              <p className="mt-auto pt-1.5 text-sm">
                <span className="tabular text-muted">Patient MRN ..{it.patientMrnTail}. </span>
                <Link className="link" href={`/audit?patientId=${it.patientId}`}>
                  Audit trail for this patient
                </Link>
              </p>
            </li>
          ))}
        </ul>
      )}
      {nextCursor && (
        <div className="mt-4">
          <Link href={`/review?cursor=${encodeURIComponent(nextCursor)}`} className="btn btn-secondary">
            Older overrides
          </Link>
        </div>
      )}
    </>
  );
}
