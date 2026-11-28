import { ROLE_LABEL } from "@/components/format";
import { ToastProvider } from "@/components/ui/Toast";
import { BottomNav } from "./Nav";
import { IdleLock } from "./IdleLock";
import { ShellFrame } from "./ShellFrame";
import { navFor } from "./nav";

export interface ShellUser {
  username: string;
  displayName: string;
  role: string;
}

export function AppShell({
  user,
  permissions,
  wards,
  lastWardId,
  counts,
  demo = false,
  collapsed = false,
  children,
}: {
  demo?: boolean;
  collapsed?: boolean;
  user: ShellUser;
  permissions: readonly string[];
  wards: { id: string; name: string; code: string }[];
  lastWardId?: string | null;
  counts?: Record<string, number>;
  children: React.ReactNode;
}) {
  const items = navFor(permissions, user.role);
  return (
    <ToastProvider>
      <IdleLock username={user.username} displayName={user.displayName}>
        <a href="#main" className="sr-only-focusable btn btn-primary fixed left-2 top-2 z-[80]">
          Skip to main content
        </a>
        <ShellFrame
          items={items}
          role={user.role}
          displayName={user.displayName}
          roleLabel={ROLE_LABEL[user.role] ?? user.role}
          counts={counts}
          wards={wards}
          lastWardId={lastWardId}
          demo={demo}
          collapsed={collapsed}
          canSearch={permissions.includes("patient.search")}
        >
          {children}
        </ShellFrame>
        <BottomNav items={items} counts={counts} />
      </IdleLock>
    </ToastProvider>
  );
}
