import type { Metadata } from "next";
import Link from "next/link";
import { AUDIT_ACTIONS } from "@/lib/contracts";
import { listAudit, verifyAuditChain } from "@/lib/services/audit";
import { PageHeader } from "@/components/ui/PageHeader";
import { Banner } from "@/components/ui/Banner";
import { EmptyState, ForbiddenPanel } from "@/components/ui/States";
import { ROLE_LABEL, fmtDateTime } from "@/components/format";
import { AUDIT_LABEL, auditLabel } from "@/components/audit/labels";
import { load, requirePermission } from "../_server/page";
import { one, uuidOrUndefined, type SP } from "../_server/params";

export const metadata: Metadata = { title: "Audit log" };

function isoDay(v: string | undefined, end: boolean): string | undefined {
  if (!v || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return undefined;
  return `${v}T${end ? "23:59:59" : "00:00:00"}+03:00`;
}

const SENSITIVE = new Set(["access.denied", "identity.override", "watchdog.override", "auth.lockout", "identity.verify_failed", "link.undo", "identifiers.reveal"]);

function detailText(d: Record<string, unknown>): string {
  return Object.entries(d)
    .filter(([, v]) => v !== null && v !== "" && !(Array.isArray(v) && v.length === 0))
    .slice(0, 4)
    .map(([k, v]) => `${k.replace(/_/g, " ")}: ${Array.isArray(v) ? v.join(", ") : String(v)}`)
    .join(" | ");
}

export default async function AuditPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const { session } = await requirePermission("audit.view");
  const actionRaw = one(sp, "action");
  const action = actionRaw && (AUDIT_ACTIONS as readonly string[]).includes(actionRaw) ? actionRaw : undefined;
  const patientId = uuidOrUndefined(one(sp, "patientId"));
  const actorId = uuidOrUndefined(one(sp, "actorId"));
  const fromDay = one(sp, "from");
  const toDay = one(sp, "to");
  const cursorRaw = one(sp, "cursor");
  const cursor = cursorRaw && /^\d+$/.test(cursorRaw) ? cursorRaw : undefined;
  const [res, chain] = await Promise.all([
    load(() => listAudit(session, { action, patientId, actorId, from: isoDay(fromDay, false), to: isoDay(toDay, true), cursor })),
    one(sp, "verify") ? load(() => verifyAuditChain(session)) : Promise.resolve(null),
  ]);
  if (!res.ok) return <ForbiddenPanel />;
  const { items, nextCursor } = res.data;
  const qs = new URLSearchParams();
  if (action) qs.set("action", action);
  if (patientId) qs.set("patientId", patientId);
  if (actorId) qs.set("actorId", actorId);
  if (fromDay) qs.set("from", fromDay);
  if (toDay) qs.set("to", toDay);

  return (
    <>
      <PageHeader
        title="Audit log"
        actions={
          <Link href={`/audit?${new URLSearchParams([...qs.entries(), ["verify", "1"]]).toString()}`} className="btn btn-secondary">
            Check the log is intact
          </Link>
        }
      >
        Every sign-in, chart opening, identity check, link and override. Read only.
      </PageHeader>

      {chain && chain.ok && (
        <div className="mb-4">
          <Banner tone={chain.data.ok ? "success" : "danger"} role="status" title={chain.data.ok ? "The audit log is intact." : "The audit log has been changed."}>
            {chain.data.ok ? `${chain.data.checked} entries checked. None were changed or removed.` : `Entries checked: ${chain.data.checked}. First changed entry: ${chain.data.firstBrokenId}.`}
          </Banner>
        </div>
      )}

      <form method="get" className="card mb-4 grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)_auto] lg:items-end">
        <div>
          <label htmlFor="action" className="label">
            Action
          </label>
          <select id="action" name="action" defaultValue={action ?? ""} className="select">
            <option value="">All actions</option>
            {AUDIT_ACTIONS.map((a) => (
              <option key={a} value={a}>
                {AUDIT_LABEL[a] ?? a}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="from" className="label">
            From
          </label>
          <input id="from" name="from" type="date" defaultValue={fromDay} className="input tabular" />
        </div>
        <div>
          <label htmlFor="to" className="label">
            To
          </label>
          <input id="to" name="to" type="date" defaultValue={toDay} className="input tabular" />
        </div>
        {patientId && <input type="hidden" name="patientId" value={patientId} />}
        {actorId && <input type="hidden" name="actorId" value={actorId} />}
        <div className="flex gap-2">
          <button type="submit" className="btn btn-primary">
            Filter
          </button>
          <Link href="/audit" className="btn btn-ghost">
            Clear
          </Link>
        </div>
      </form>
      {(patientId || actorId) && (
        <p className="mb-3 text-sm text-muted">
          Filtered to one {patientId ? "patient" : "staff member"}.{" "}
          <Link className="link" href="/audit">
            Show everyone
          </Link>
        </p>
      )}

      {items.length === 0 ? (
        <EmptyState title="No audit entries match." />
      ) : (
        <>
          <div className="card hidden overflow-x-auto md:block">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col" className="px-4">Time</th>
                  <th scope="col" className="px-4">Staff</th>
                  <th scope="col" className="px-4">Action</th>
                  <th scope="col" className="px-4">Patient</th>
                  <th scope="col" className="px-4">Details</th>
                </tr>
              </thead>
              <tbody>
                {items.map((e) => (
                  <tr key={e.id} className="align-top">
                    <td className="tabular whitespace-nowrap px-4 py-2.5 text-muted">{fmtDateTime(e.at)}</td>
                    <td className="px-4 py-2.5">
                      {e.actor ? (
                        <Link className="hover:underline" href={`/audit?actorId=${e.actor.id}`}>
                          {e.actor.displayName}
                          <span className="block text-xs text-muted">{ROLE_LABEL[e.actor.role] ?? e.actor.role}</span>
                        </Link>
                      ) : (
                        <span className="text-muted">System</span>
                      )}
                    </td>
                    <td className={`px-4 py-2.5 font-semibold ${SENSITIVE.has(e.action) ? "text-danger" : ""}`}>{auditLabel(e.action)}</td>
                    <td className="px-4 py-2.5">
                      {e.patientId ? (
                        <Link className="link text-sm" href={`/audit?patientId=${e.patientId}`}>
                          This patient only
                        </Link>
                      ) : (
                        <span className="text-muted">None</span>
                      )}
                    </td>
                    <td className="max-w-[28rem] px-4 py-2.5 text-sm text-muted">{detailText(e.details)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="flex flex-col gap-2 md:hidden">
            {items.map((e) => (
              <li key={e.id} className="card p-3">
                <p className={`font-semibold ${SENSITIVE.has(e.action) ? "text-danger" : ""}`}>{auditLabel(e.action)}</p>
                <p className="tabular text-sm text-muted">{fmtDateTime(e.at)}</p>
                <p className="mt-1 text-[0.9375rem]">
                  {e.actor ? `${e.actor.displayName}, ${ROLE_LABEL[e.actor.role] ?? e.actor.role}` : "System"}
                </p>
                {Object.keys(e.details).length > 0 && <p className="mt-1 text-sm text-muted">{detailText(e.details)}</p>}
                {e.patientId && (
                  <Link className="link mt-1 inline-block min-h-11 py-2 text-sm" href={`/audit?patientId=${e.patientId}`}>
                    This patient only
                  </Link>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      {nextCursor && (
        <div className="mt-4">
          <Link href={`/audit?${new URLSearchParams([...qs.entries(), ["cursor", nextCursor]]).toString()}`} className="btn btn-secondary">
            Older entries
          </Link>
        </div>
      )}
    </>
  );
}
