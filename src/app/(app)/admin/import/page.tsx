import type { Metadata } from "next";
import Link from "next/link";
import { can } from "@/lib/contracts";
import { PageHeader } from "@/components/ui/PageHeader";
import { ImportForm } from "@/components/admin/ImportForm";
import { requirePermission } from "../../_server/page";

export const metadata: Metadata = { title: "Import records" };

const STEPS = [
  { title: "Choose the format", body: "JSON for the standard export, CSV for a lab or pharmacy system." },
  { title: "Upload the file", body: "Records already present are skipped. Lines that cannot be read are listed with the reason." },
  { title: "Review possible matches", body: "Records are never linked to a patient automatically. Staff confirm each one." },
];

export default async function ImportPage() {
  const { session } = await requirePermission("import.run");
  const canLinks = can(session.role, "link.decide");
  const canDups = can(session.role, "duplicate.decide");
  return (
    <>
      <PageHeader title="Import records">
        Load records exported from the hospital system. Nothing is linked to a patient automatically: possible matches go to the review queue.
      </PageHeader>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px] lg:items-start">
        <ImportForm />
        <aside aria-labelledby="import-how" className="card px-4 py-3">
          <h2 id="import-how" className="text-[0.9375rem] font-bold">
            How an import works
          </h2>
          <ol className="mt-2 flex flex-col gap-2.5">
            {STEPS.map((s, i) => (
              <li key={s.title} className="flex gap-3 text-[0.8125rem]">
                <span aria-hidden="true" className="tabular grid size-6 flex-none place-items-center rounded-full bg-primary-tint text-[0.75rem] font-semibold text-primary">
                  {i + 1}
                </span>
                <span>
                  <span className="block font-semibold text-text">{s.title}</span>
                  <span className="text-muted">{s.body}</span>
                </span>
              </li>
            ))}
          </ol>
          {(canLinks || canDups) && (
            <div className="mt-3 flex flex-wrap gap-2 border-t border-line pt-3">
              {canLinks && (
                <Link href="/links" className="btn btn-secondary btn-sm">
                  Open the review queue
                </Link>
              )}
              {canDups && (
                <Link href="/duplicates" className="btn btn-ghost btn-sm">
                  Possible duplicates
                </Link>
              )}
            </div>
          )}
        </aside>
      </div>
    </>
  );
}
