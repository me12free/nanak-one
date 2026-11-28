"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { BRAND } from "@/lib/brand";
import { IconChevronLeft, IconChevronRight } from "@/components/icons";
import { BrandMark } from "./BrandMark";
import { NavIcon } from "./NavIcon";
import { WardSwitcher } from "./WardSwitcher";
import { groupedNav, type NavItem } from "./nav";

export function isActive(pathname: string, item: NavItem) {
  return item.match.some((m) => pathname === m || pathname.startsWith(m.endsWith("/") ? m : `${m}/`));
}

const ALERT_COUNTS = new Set(["/flags", "/duplicates"]);

export function NavList({
  items,
  role,
  counts,
  rail = false,
  onNavigate,
}: {
  items: NavItem[];
  role: string;
  counts?: Record<string, number>;
  rail?: boolean;
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  const groups = groupedNav(items, role);
  return (
    <div className="flex flex-col gap-4">
      {groups.map((g) => (
        <div key={g.group} role="group" aria-label={g.group}>
          <p className={`eyebrow mb-1 px-2.5 ${rail ? "side-label" : ""}`} aria-hidden="true">
            {g.group}
          </p>
          {rail && <div aria-hidden="true" className="rail-only mx-auto mb-1 h-px w-6 bg-line" />}
          <ul className="flex flex-col gap-px">
            {g.items.map((item) => {
              const active = isActive(pathname, item);
              const n = counts?.[item.href];
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    aria-current={active ? "page" : undefined}
                    title={rail ? item.label : undefined}
                    onClick={onNavigate}
                    className="nav-item side-item"
                  >
                    <span className="relative flex-none">
                      <NavIcon name={item.icon} size={17} />
                      {rail && typeof n === "number" && n > 0 && (
                        <span aria-hidden="true" className="rail-only absolute -right-1 -top-1 size-2 rounded-full bg-warn-edge ring-2 ring-[var(--bg-sidebar)]" />
                      )}
                    </span>
                    <span className={`min-w-0 flex-1 truncate ${rail ? "side-label" : ""}`}>{item.label}</span>
                    {typeof n === "number" && n > 0 && (
                      <span className={`nav-count ${rail ? "side-label" : ""}`} data-tone={ALERT_COUNTS.has(item.href) ? "alert" : item.href === "/links" ? "primary" : undefined}>
                        {n > 99 ? "99+" : n}
                        <span className="sr-only"> open</span>
                      </span>
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </div>
  );
}

export function Sidebar({
  items,
  role,
  counts,
  wards,
  lastWardId,
  demo,
  onToggle,
}: {
  items: NavItem[];
  role: string;
  counts?: Record<string, number>;
  wards: { id: string; name: string; code: string }[];
  lastWardId?: string | null;
  demo: boolean;
  onToggle: () => void;
}) {
  return (
    <div className="shell-sidebar fixed inset-y-0 left-0 z-40 flex-col border-r border-line bg-sidebar">
      <div className="flex h-[var(--topbar-h)] flex-none items-center gap-2.5 border-b border-line px-4">
        <Link href="/" className="flex min-w-0 items-center gap-2.5 rounded-md">
          <BrandMark size={26} />
          <span className="side-label min-w-0 leading-tight">
            <span className="block truncate text-[0.9375rem] font-semibold tracking-tight">{BRAND.name}</span>
            <span className="block truncate text-[0.6875rem] text-subtle">Patient identity safety</span>
          </span>
          <span className="sr-only">{BRAND.name}, home</span>
        </Link>
      </div>
      {wards.length > 0 && (
        <div className="side-label flex-none border-b border-line px-3 py-3">
          <p className="eyebrow mb-1.5 px-1" aria-hidden="true">
            Current ward
          </p>
          <WardSwitcher wards={wards} lastWardId={lastWardId} />
        </div>
      )}
      <nav aria-label="Main" className="min-h-0 flex-1 overflow-y-auto px-3 py-4">
        <NavList items={items} role={role} counts={counts} rail />
      </nav>
      <div className="flex flex-none flex-col gap-2 border-t border-line px-3 py-3">
        <div className="side-label">
          <div className="flex items-center gap-2.5 rounded-md border border-line bg-surface px-2.5 py-2">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/brand/hospital-mark.svg" alt="" width={26} height={26} className="size-[26px] flex-none" />
            <span className="min-w-0 text-[0.6875rem] leading-tight text-muted">
              for <span className="font-medium text-text">Guru Nanak Ramgarhia Sikh Hospital</span>
            </span>
          </div>
        </div>
        <div className="rail-only mx-auto" title="for Guru Nanak Ramgarhia Sikh Hospital">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/hospital-mark.svg" alt="for Guru Nanak Ramgarhia Sikh Hospital" width={26} height={26} className="size-[26px]" />
        </div>
        {demo && (
          <span className="side-label demo-mark self-start" title="Every patient on this system is fictional">
            <span aria-hidden="true" className="size-1.5 rounded-full bg-[var(--info)]" />
            Synthetic demo data
          </span>
        )}
        <button
          type="button"
          onClick={onToggle}
          className="nav-item side-toggle w-full"
          aria-label="Collapse or expand the sidebar"
          title="Collapse or expand the sidebar"
        >
          <span className="side-label">
            <span className="flex items-center gap-2.5">
              <IconChevronLeft size={17} />
              <span>Collapse</span>
            </span>
          </span>
          <span className="rail-only mx-auto">
            <IconChevronRight size={17} />
          </span>
        </button>
      </div>
    </div>
  );
}
