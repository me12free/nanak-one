"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useId, useState } from "react";
import { BRAND } from "@/lib/brand";
import { IconClose, IconList } from "@/components/icons";
import { BrandMark } from "./BrandMark";
import { CommandPalette } from "./CommandPalette";
import { NavList, Sidebar } from "./Sidebar";
import { ShiftPledge } from "./ShiftPledge";
import { ThemeToggle } from "./ThemeToggle";
import { UserMenu } from "./UserMenu";
import { WardSwitcher } from "./WardSwitcher";
import type { NavItem } from "./nav";

export function ShellFrame({
  items,
  role,
  displayName,
  roleLabel,
  counts,
  wards,
  lastWardId,
  demo,
  collapsed,
  canSearch,
  children,
}: {
  items: NavItem[];
  role: string;
  displayName: string;
  roleLabel: string;
  counts?: Record<string, number>;
  wards: { id: string; name: string; code: string }[];
  lastWardId?: string | null;
  demo: boolean;
  collapsed: boolean;
  canSearch: boolean;
  children: React.ReactNode;
}) {
  const [rail, setRail] = useState(collapsed);
  const [drawer, setDrawer] = useState(false);
  const pathname = usePathname();
  const drawerTitle = useId();

  useEffect(() => setDrawer(false), [pathname]);
  useEffect(() => {
    if (!drawer) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setDrawer(false);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [drawer]);

  const toggle = () => {
    const next = !rail;
    setRail(next);
    document.cookie = `rr_sidebar=${next ? "rail" : "full"}; path=/; max-age=31536000; samesite=lax`;
  };

  return (
    <div className="shell min-h-dvh" data-sidebar={rail ? "rail" : "full"}>
      <Sidebar items={items} role={role} counts={counts} wards={wards} lastWardId={lastWardId} demo={demo} onToggle={toggle} />
      <div className="shell-main flex min-h-dvh flex-col">
        <header className="sticky top-0 z-30 border-b border-line bg-surface/90 backdrop-blur-[6px]">
          <div className="flex h-[var(--topbar-h)] items-center gap-2 px-3 md:gap-3 md:px-5">
            <button
              type="button"
              className="btn btn-ghost w-11 flex-none px-0 md:hidden"
              aria-label="Open navigation"
              aria-expanded={drawer}
              onClick={() => setDrawer(true)}
            >
              <IconList size={20} />
            </button>
            <Link href="/" className="flex flex-none items-center rounded-md md:hidden" aria-label={`${BRAND.name}, home`}>
              <BrandMark size={26} />
            </Link>
            {wards.length > 0 && (
              <div className="topbar-ward w-52 flex-none">
                <WardSwitcher wards={wards} lastWardId={lastWardId} />
              </div>
            )}
            <div className="flex min-w-0 flex-1 justify-center md:justify-start">
              <CommandPalette items={items} canSearch={canSearch} />
            </div>
            {demo && (
              <span className="demo-mark hidden flex-none md:inline-flex lg:hidden" title="Every patient on this system is fictional">
                Synthetic demo data
              </span>
            )}
            <div className="flex flex-none items-center gap-1">
              <ThemeToggle />
              <UserMenu displayName={displayName} roleLabel={roleLabel} />
            </div>
          </div>
        </header>
        <main id="main" tabIndex={-1} className="mx-auto w-full max-w-[1440px] flex-1 px-4 pb-24 pt-4 outline-none md:px-6 md:pb-10 md:pt-5 xl:px-8">
          {demo && (
            <p className="mb-3 flex justify-center md:hidden">
              <span className="demo-mark">Synthetic demo data</span>
            </p>
          )}
          <ShiftPledge role={role} />
          <div key={pathname} className="page-enter">
            {children}
          </div>
        </main>
      </div>

      {drawer && (
        <div className="fixed inset-0 z-[60] md:hidden">
          <div aria-hidden="true" className="enter-fade absolute inset-0 bg-[var(--overlay)]" onClick={() => setDrawer(false)} />
          <div role="dialog" aria-modal="true" aria-labelledby={drawerTitle} className="enter-drawer absolute inset-y-0 left-0 flex w-[84%] max-w-[320px] flex-col bg-sidebar shadow-e3">
            <div className="flex h-[var(--topbar-h)] flex-none items-center gap-2.5 border-b border-line px-4">
              <BrandMark size={26} />
              <span id={drawerTitle} className="flex-1 text-[0.9375rem] font-semibold">
                {BRAND.name}
              </span>
              <button type="button" className="btn btn-ghost w-11 px-0" aria-label="Close navigation" onClick={() => setDrawer(false)}>
                <IconClose size={20} />
              </button>
            </div>
            {wards.length > 0 && (
              <div className="border-b border-line px-3 py-3">
                <p className="eyebrow mb-1.5 px-1" aria-hidden="true">
                  Current ward
                </p>
                <WardSwitcher wards={wards} lastWardId={lastWardId} />
              </div>
            )}
            <nav aria-label="All pages" className="min-h-0 flex-1 overflow-y-auto px-3 py-4">
              <NavList items={items} role={role} counts={counts} onNavigate={() => setDrawer(false)} />
            </nav>
            {demo && (
              <div className="border-t border-line px-4 py-3">
                <span className="demo-mark">Synthetic demo data</span>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
