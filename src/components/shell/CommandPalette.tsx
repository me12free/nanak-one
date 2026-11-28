"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { PatientSearchItem } from "@/lib/contracts";
import { api } from "@/components/api";
import { NameAlertBadge } from "@/components/patient/NameAlertBadge";
import { ageLabel, sexShort } from "@/components/format";
import { IconChevronRight, IconSearch } from "@/components/icons";
import { NavIcon } from "./NavIcon";
import type { NavItem } from "./nav";

type Row = { kind: "patient"; p: PatientSearchItem; href: string } | { kind: "page"; item: NavItem; href: string };

function patientHref(id: string) {
  const next = `/patients/${id}`;
  return `/patients/${id}/verify?context=chart_open&entry=search&next=${encodeURIComponent(next)}`;
}

function isTyping(t: EventTarget | null) {
  const el = t as HTMLElement | null;
  return !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable);
}

export function CommandPalette({ items, canSearch }: { items: NavItem[]; canSearch: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [patients, setPatients] = useState<PatientSearchItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const listId = useId();
  const titleId = useId();

  const show = useCallback(() => {
    returnFocus.current = document.activeElement as HTMLElement | null;
    setOpen(true);
  }, []);
  const close = useCallback(() => {
    setOpen(false);
    setQ("");
    setPatients([]);
    setActive(0);
    returnFocus.current?.focus?.();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (open) close();
        else show();
        return;
      }
      if (e.key === "/" && !open && !e.ctrlKey && !e.metaKey && !e.altKey && !isTyping(e.target)) {
        // Pages that own "/" (ward filter, queue search) claim it with preventDefault; only open when no page did, whatever the listener order.
        setTimeout(() => {
          if (!e.defaultPrevented) show();
        }, 0);
      }
    };
    window.addEventListener("keydown", onKey);
    const onOpen = () => show();
    window.addEventListener("rr:palette", onOpen);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("rr:palette", onOpen);
    };
  }, [open, show, close]);

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  useEffect(() => {
    const term = q.trim();
    if (!open || !canSearch || term.length < 2) {
      setPatients([]);
      setLoading(false);
      return;
    }
    const ctrl = new AbortController();
    setLoading(true);
    const t = setTimeout(async () => {
      try {
        const res = await api<PatientSearchItem[]>(`/api/patients?q=${encodeURIComponent(term)}&limit=8`, { signal: ctrl.signal });
        if (res.ok) setPatients(res.data);
        setLoading(false);
      } catch {
        /* aborted by a newer keystroke */
      }
    }, 180);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [q, open, canSearch]);

  const rows: Row[] = useMemo(() => {
    const term = q.trim().toLowerCase();
    const pages = items
      .filter((i) => !term || i.label.toLowerCase().includes(term) || i.short.toLowerCase().includes(term))
      .slice(0, term ? 4 : 8)
      .map((item) => ({ kind: "page" as const, item, href: item.href }));
    return [...patients.map((p) => ({ kind: "patient" as const, p, href: patientHref(p.id) })), ...pages];
  }, [patients, items, q]);

  useEffect(() => setActive(0), [rows.length]);

  const go = (r: Row | undefined) => {
    if (!r) return;
    close();
    router.push(r.href);
  };

  return (
    <>
      <button
        type="button"
        onClick={show}
        className="group flex h-9 w-full min-w-0 max-w-[30rem] items-center gap-2 rounded-md border border-line bg-surface-2/70 px-3 text-left text-[0.8125rem] text-subtle transition-colors duration-150 hover:border-line-strong/60 hover:bg-surface max-md:min-h-11"
        aria-label="Search patients and pages"
        aria-keyshortcuts="Control+K"
      >
        <IconSearch size={15} className="flex-none" />
        <span className="min-w-0 flex-1 truncate">{canSearch ? "Search patients by name, MRN or bed" : "Go to a page"}</span>
        <span aria-hidden="true" className="hidden flex-none items-center gap-0.5 sm:flex">
          <kbd className="kbd">Ctrl</kbd>
          <kbd className="kbd">K</kbd>
        </span>
      </button>
      {open &&
        createPortal(
        <div className="fixed inset-0 z-[70] flex items-start justify-center px-3 pt-[12vh]">
          <div aria-hidden="true" className="enter-fade absolute inset-0 bg-[var(--overlay)]" onClick={close} />
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            className="enter-dialog relative flex max-h-[70vh] w-full max-w-[38rem] flex-col overflow-hidden rounded-lg border border-line bg-surface shadow-e3"
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                close();
              } else if (e.key === "ArrowDown") {
                e.preventDefault();
                setActive((a) => Math.min(a + 1, rows.length - 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActive((a) => Math.max(a - 1, 0));
              } else if (e.key === "Enter") {
                e.preventDefault();
                go(rows[active]);
              } else if (e.key === "Tab") {
                e.preventDefault();
              }
            }}
          >
            <h2 id={titleId} className="sr-only">
              Search patients and pages
            </h2>
            <div className="flex items-center gap-3 border-b border-line px-4">
              <IconSearch size={18} className="flex-none text-muted" />
              <input
                ref={inputRef}
                type="text"
                role="combobox"
                aria-expanded="true"
                aria-controls={listId}
                aria-activedescendant={rows[active] ? `${listId}-${active}` : undefined}
                aria-label="Search patients by name, MRN or bed, or a page"
                placeholder={canSearch ? "Name, MRN or bed, or a page" : "Page name"}
                autoComplete="off"
                spellCheck={false}
                className="h-14 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-subtle focus-visible:shadow-none"
                value={q}
                onChange={(e) => setQ(e.target.value)}
              />
              <kbd className="kbd flex-none" aria-hidden="true">
                Esc
              </kbd>
            </div>
            <ul id={listId} role="listbox" aria-label="Results" className="min-h-0 flex-1 overflow-y-auto p-1.5">
              {patients.length > 0 && (
                <li role="presentation" className="eyebrow px-2.5 pb-1 pt-2">
                  Patients
                </li>
              )}
              {rows.map((r, i) => {
                const first = r.kind === "page" && (i === 0 || rows[i - 1].kind === "patient");
                return (
                  <PaletteRow key={r.href} id={`${listId}-${i}`} row={r} active={i === active} heading={first ? "Go to" : null} onHover={() => setActive(i)} onPick={() => go(r)} />
                );
              })}
              {rows.length === 0 && !loading && (
                <li role="presentation" className="px-3 py-6 text-center text-muted">
                  No patients or pages match &ldquo;{q}&rdquo;.
                </li>
              )}
            </ul>
            <div className="flex items-center gap-4 border-t border-line bg-surface-2/60 px-4 py-2 text-[0.75rem] text-muted">
              <span role="status" aria-live="polite" className="min-w-0 flex-1 truncate">
                {loading ? "Searching" : canSearch && q.trim().length >= 2 ? `${patients.length} ${patients.length === 1 ? "patient" : "patients"}` : canSearch ? "Type 2 or more characters to find a patient" : ""}
              </span>
              <span className="hidden items-center gap-1 sm:flex" aria-hidden="true">
                <kbd className="kbd">Up</kbd>
                <kbd className="kbd">Down</kbd> move
              </span>
              <span className="hidden items-center gap-1 sm:flex" aria-hidden="true">
                <kbd className="kbd">Enter</kbd> open
              </span>
            </div>
          </div>
        </div>,
          document.body,
        )}
    </>
  );
}

function PaletteRow({ id, row, active, heading, onHover, onPick }: { id: string; row: Row; active: boolean; heading: string | null; onHover: () => void; onPick: () => void }) {
  return (
    <>
      {heading && (
        <li role="presentation" className="eyebrow px-2.5 pb-1 pt-2">
          {heading}
        </li>
      )}
      <li
        id={id}
        role="option"
        aria-selected={active}
        onMouseMove={onHover}
        onClick={onPick}
        className={`flex min-h-11 cursor-pointer items-center gap-3 rounded-md px-2.5 py-1.5 ${active ? "bg-primary-tint" : ""}`}
      >
        {row.kind === "patient" ? (
          <>
            <span className={`tabular grid size-8 flex-none place-items-center rounded-md border text-[0.6875rem] font-semibold ${row.p.nameAlert ? "border-alert-edge/60 bg-alert-bg text-alert-text" : "border-line bg-surface-2 text-muted"}`}>
              {row.p.wardBed ? row.p.wardBed.replace(/^.*bed\s*/i, "") : "OPD"}
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-2">
                <span className="truncate font-semibold">{row.p.displayName}</span>
                {row.p.nameAlert && <NameAlertBadge reason={row.p.nameAlert.reason} size="sm" />}
              </span>
              <span className="tabular block truncate text-[0.75rem] text-muted">
                {ageLabel(row.p.ageYears)} {sexShort(row.p.sex)} <span className="text-line-strong">/</span> MRN {row.p.mrn}
                {row.p.wardBed ? (
                  <>
                    {" "}
                    <span className="text-line-strong">/</span> {row.p.wardBed}
                  </>
                ) : null}
              </span>
            </span>
            <span className={`flex-none text-[0.75rem] ${active ? "text-primary" : "text-subtle"}`}>Check identity</span>
          </>
        ) : (
          <>
            <span className="grid size-8 flex-none place-items-center rounded-md border border-line bg-surface-2 text-muted">
              <NavIcon name={row.item.icon} size={15} />
            </span>
            <span className="min-w-0 flex-1 truncate font-medium">{row.item.label}</span>
            <IconChevronRight size={15} className="flex-none text-subtle" />
          </>
        )}
      </li>
    </>
  );
}
