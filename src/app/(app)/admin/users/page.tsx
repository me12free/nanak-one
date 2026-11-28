import type { Metadata } from "next";
import { listUsers } from "@/lib/services/users";
import { PageHeader } from "@/components/ui/PageHeader";
import { ForbiddenPanel } from "@/components/ui/States";
import { UsersAdmin } from "@/components/admin/UsersAdmin";
import { load, requirePermission } from "../../_server/page";

export const metadata: Metadata = { title: "Users" };

export default async function UsersPage() {
  const { session } = await requirePermission("users.manage");
  const res = await load(() => listUsers(session));
  if (!res.ok) return <ForbiddenPanel />;
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="Users">Staff accounts and roles. Administrators cannot see patient records.</PageHeader>
      <UsersAdmin users={res.data} selfId={session.userId} />
    </div>
  );
}
