import { cookies } from "next/headers";
import { AppShell } from "@/components/shell/AppShell";
import { listWards } from "@/lib/services/wards";
import { listFlags } from "@/lib/services/consistency";
import { listLinkQueue } from "@/lib/services/links";
import { listDuplicates } from "@/lib/services/duplicates";
import { env } from "@/lib/env";
import { load, requireUser } from "./_server/page";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { session, permissions } = await requireUser();
  const [wards, flags, links, dups] = await Promise.all([
    permissions.includes("ward.view") ? load(() => listWards(session)) : Promise.resolve(null),
    permissions.includes("flag.view") ? load(() => listFlags(session, { status: "open" })) : Promise.resolve(null),
    permissions.includes("link.decide") ? load(() => listLinkQueue(session, {})) : Promise.resolve(null),
    permissions.includes("duplicate.decide") ? load(() => listDuplicates(session, { status: "candidate" })) : Promise.resolve(null),
  ]);
  const wardList = wards?.ok ? wards.data : [];
  const counts: Record<string, number> = {};
  if (flags?.ok) counts["/flags"] = flags.data.items.length;
  if (links?.ok) counts["/links"] = links.data.items.length;
  if (dups?.ok) counts["/duplicates"] = dups.data.items.length;
  const jar = await cookies();
  const lastWardId = jar.get("rr_ward")?.value ?? null;
  return (
    <AppShell
      user={{ username: session.username, displayName: session.displayName, role: session.role }}
      permissions={permissions}
      wards={wardList.map((w) => ({ id: w.id, name: w.name, code: w.code }))}
      lastWardId={wardList.some((w) => w.id === lastWardId) ? lastWardId : null}
      counts={counts}
      demo={demoMode()}
      collapsed={jar.get("rr_sidebar")?.value === "rail"}
    >
      {children}
    </AppShell>
  );
}

function demoMode(): boolean {
  try {
    return env().seedDemo;
  } catch {
    return false;
  }
}
