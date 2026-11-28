"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { IconMore } from "@/components/icons";
import { NavIcon } from "./NavIcon";
import type { NavItem } from "./nav";

function isActive(pathname: string, item: NavItem) {
  return item.match.some((m) => pathname === m || pathname.startsWith(m.endsWith("/") ? m : `${m}/`));
}

function Count({ n, small = false }: { n?: number; small?: boolean }) {
  if (typeof n !== "number" || n <= 0) return null;
  return (
    <span className={`tabular rounded-full bg-primary font-bold text-on-primary ${small ? "absolute -right-3 -top-1.5 px-1 text-[0.6875rem] leading-4" : "px-1.5 text-xs leading-5"}`}>
      {n > 99 ? "99+" : n}
      <span className="sr-only"> open</span>
    </span>
  );
}

function useMenu() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const pathname = usePathname();
  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  return { open, setOpen, ref };
}

export function DesktopNav({ items, counts }: { items: NavItem[]; counts?: Record<string, number> }) {
  const pathname = usePathname();
  const primary = items.length > 6 ? items.slice(0, 5) : items;
  const more = items.length > 6 ? items.slice(5) : [];
  const menu = useMenu();
  const moreActive = more.some((i) => isActive(pathname, i));
  return (
    <nav aria-label="Main" className="hidden md:block">
      <ul className="flex items-center gap-1">
        {primary.map((item) => {
          const active = isActive(pathname, item);
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={`relative flex min-h-11 items-center gap-2 rounded-lg px-2.5 text-[0.9375rem] font-semibold transition-colors duration-150 xl:px-3 ${active ? "bg-primary-tint text-primary" : "text-muted hover:bg-surface-2 hover:text-text"}`}
              >
                <NavIcon name={item.icon} size={18} />
                <span className="hidden whitespace-nowrap xl:inline">{item.label}</span>
                <span className="whitespace-nowrap xl:hidden">{item.short}</span>
                <Count n={counts?.[item.href]} />
              </Link>
            </li>
          );
        })}
        {more.length > 0 && (
          <li>
            <div ref={menu.ref} className="relative">
              <button
                type="button"
                aria-expanded={menu.open}
                aria-haspopup="true"
                onClick={() => menu.setOpen(!menu.open)}
                className={`flex min-h-11 items-center gap-2 rounded-lg px-2.5 text-[0.9375rem] font-semibold transition-colors duration-150 ${moreActive ? "bg-primary-tint text-primary" : "text-muted hover:bg-surface-2 hover:text-text"}`}
              >
                <IconMore size={18} />
                More
              </button>
              {menu.open && (
                <ul className="enter-fade absolute left-0 top-full z-40 mt-1 min-w-56 rounded-xl border border-line bg-surface p-1.5 shadow-e3">
                  {more.map((item) => {
                    const active = isActive(pathname, item);
                    return (
                      <li key={item.href}>
                        <Link
                          href={item.href}
                          aria-current={active ? "page" : undefined}
                          className={`flex min-h-11 items-center gap-2.5 rounded-lg px-3 font-semibold ${active ? "bg-primary-tint text-primary" : "hover:bg-surface-2"}`}
                        >
                          <NavIcon name={item.icon} size={18} />
                          <span className="flex-1">{item.label}</span>
                          <Count n={counts?.[item.href]} />
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </li>
        )}
      </ul>
    </nav>
  );
}

export function BottomNav({ items, counts }: { items: NavItem[]; counts?: Record<string, number> }) {
  const pathname = usePathname();
  const menu = useMenu();
  if (items.length === 0) return null;
  const primary = items.length > 5 ? items.slice(0, 4) : items;
  const more = items.length > 5 ? items.slice(4) : [];
  const cols = primary.length + (more.length ? 1 : 0);
  const cell = (active: boolean) =>
    `relative flex h-16 w-full flex-col items-center justify-center gap-0.5 text-xs font-semibold transition-colors duration-150 ${active ? "text-primary" : "text-muted"}`;
  return (
    <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] md:hidden">
      <div ref={menu.ref}>
        {menu.open && (
          <ul className="enter-up absolute inset-x-2 bottom-full mb-2 rounded-xl border border-line bg-surface p-1.5 shadow-e3">
            {more.map((item) => (
              <li key={item.href}>
                <Link
                  href={item.href}
                  aria-current={isActive(pathname, item) ? "page" : undefined}
                  className={`flex min-h-12 items-center gap-3 rounded-lg px-3 font-semibold ${isActive(pathname, item) ? "bg-primary-tint text-primary" : ""}`}
                >
                  <NavIcon name={item.icon} size={20} />
                  <span className="flex-1">{item.label}</span>
                  <Count n={counts?.[item.href]} />
                </Link>
              </li>
            ))}
          </ul>
        )}
        <ul className="grid" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
          {primary.map((item) => {
            const active = isActive(pathname, item);
            return (
              <li key={item.href}>
                <Link href={item.href} aria-current={active ? "page" : undefined} className={cell(active)}>
                  {active && <span aria-hidden="true" className="absolute inset-x-4 top-0 h-[3px] rounded-b bg-primary" />}
                  <span className="relative">
                    <NavIcon name={item.icon} size={22} />
                    <Count n={counts?.[item.href]} small />
                  </span>
                  <span>{item.short}</span>
                </Link>
              </li>
            );
          })}
          {more.length > 0 && (
            <li>
              <button type="button" aria-expanded={menu.open} onClick={() => menu.setOpen(!menu.open)} className={cell(more.some((i) => isActive(pathname, i)))}>
                <IconMore size={22} />
                <span>More</span>
              </button>
            </li>
          )}
        </ul>
      </div>
    </nav>
  );
}
