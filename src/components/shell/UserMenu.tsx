"use client";

import { useEffect, useRef, useState } from "react";
import { IconChevronDown, IconLogout, IconMoon, IconSun, IconSwitch } from "@/components/icons";
import { signOut } from "./signOut";
import { useTheme } from "./ThemeToggle";

function initials(name: string) {
  const parts = name.replace(/[^A-Za-z\s]/g, " ").trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase() || "S";
}

export function UserMenu({ displayName, roleLabel }: { displayName: string; roleLabel: string }) {
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [mode, toggleTheme] = useTheme();
  const ref = useRef<HTMLDivElement>(null);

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

  const next = mode === "dark" ? "light" : "dark";
  const item = "flex min-h-10 w-full items-center gap-2.5 rounded-md px-2.5 text-left text-[0.8125rem] font-medium hover:bg-surface-2 disabled:opacity-50 max-md:min-h-11";

  return (
    <div ref={ref} className="relative flex items-center gap-1">
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          void signOut("switch");
        }}
        className="btn btn-secondary btn-sm hidden gap-1.5 lg:inline-flex"
        title="Sign out and let a colleague sign in"
      >
        <IconSwitch size={15} />
        Switch user
      </button>
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Account: ${displayName}, ${roleLabel}`}
        onClick={() => setOpen(!open)}
        className="flex min-h-10 items-center gap-2 rounded-md py-1 pl-1 pr-1.5 hover:bg-surface-2 max-md:min-h-11"
      >
        <span aria-hidden="true" className="grid size-7 flex-none place-items-center rounded-full bg-primary-soft text-[0.6875rem] font-bold text-primary">
          {initials(displayName)}
        </span>
        <span className="hidden min-w-0 flex-col items-start leading-tight xl:flex">
          <span className="max-w-[11rem] truncate text-[0.8125rem] font-semibold">{displayName}</span>
          <span className="text-[0.6875rem] text-muted">{roleLabel}</span>
        </span>
        <IconChevronDown size={14} className="hidden text-muted sm:block" />
      </button>
      {open && (
        <div role="menu" aria-label="Account" className="enter-fade absolute right-0 top-full z-50 mt-1.5 w-64 rounded-lg border border-line bg-surface p-1.5 shadow-e3">
          <div className="mb-1 border-b border-line px-2.5 pb-2.5 pt-1.5">
            <p className="truncate text-[0.875rem] font-semibold">{displayName}</p>
            <p className="text-[0.75rem] text-muted">Signed in as {roleLabel}</p>
          </div>
          <button
            type="button"
            role="menuitem"
            className={item}
            onClick={toggleTheme}
          >
            {mode === "dark" ? <IconSun size={16} /> : <IconMoon size={16} />}
            {`Switch to ${next} mode`}
          </button>
          <button
            type="button"
            role="menuitem"
            disabled={busy}
            className={`${item} lg:hidden`}
            onClick={() => {
              setBusy(true);
              void signOut("switch");
            }}
          >
            <IconSwitch size={16} />
            Switch user
          </button>
          <button
            type="button"
            role="menuitem"
            disabled={busy}
            className={item}
            onClick={() => {
              setBusy(true);
              void signOut("signedout");
            }}
          >
            <IconLogout size={16} />
            Sign out
          </button>
          <p className="mt-1 border-t border-line px-2.5 pb-1 pt-2 text-[0.6875rem] text-subtle">Shared computer? Sign out when you leave.</p>
        </div>
      )}
    </div>
  );
}
