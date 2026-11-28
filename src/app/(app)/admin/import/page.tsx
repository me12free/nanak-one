import type { Metadata } from "next";
import { PageHeader } from "@/components/ui/PageHeader";
import { ImportForm } from "@/components/admin/ImportForm";
import { requirePermission } from "../../_server/page";

export const metadata: Metadata = { title: "Import records" };

export default async function ImportPage() {
  await requirePermission("import.run");
  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader title="Import records">
        Load records exported from the hospital system. Nothing is linked to a patient automatically: possible matches go to the review queue.
      </PageHeader>
      <ImportForm />
    </div>
  );
}
