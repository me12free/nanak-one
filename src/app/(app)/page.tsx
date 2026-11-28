import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { homeForRole } from "@/components/shell/nav";
import { listWards } from "@/lib/services/wards";
import { requireUser } from "./_server/page";

export default async function Home() {
  const { session, permissions } = await requireUser();
  if (permissions.includes("ward.view") && session.role !== "records_clerk") {
    const last = (await cookies()).get("rr_ward")?.value;
    const wards = await listWards(session);
    const target = wards.find((w) => w.id === last) ?? wards[0];
    redirect(target ? `/wards/${target.id}` : "/wards");
  }
  redirect(homeForRole(session.role, permissions));
}
