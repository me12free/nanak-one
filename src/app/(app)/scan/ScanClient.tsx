"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import type { PatientSearchItem, QueueView } from "@/lib/contracts";
import { api } from "@/components/api";
import { WristbandScanner } from "@/components/scan/WristbandScanner";
import { NameAlertBadge } from "@/components/patient/NameAlertBadge";
import { ageLabel, sexShort } from "@/components/format";
import { IconChevronRight, IconQueue, IconScan, IconSearch } from "@/components/icons";

type Mode = "search" | "scan" | "ticket";

function verifyHref(id: string, entry: "search" | "wristband_scan" | "queue") {
  const next = `/patients/${id}`;
  return `/patients/${id}/verify?context=chart_open&entry=${entry}&next=${encodeURIComponent(next)}`;
}

export function ScanClient({ canQueue, initial = "scan" }: { canQueue: boolean; initial?: Mode }) {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>(initial);
  const modes: { key: Mode; label: string; Icon: typeof IconScan }[] = [
    { key: "scan", label: "Scan wristband", Icon: IconScan },
    { key: "search", label: "Search", Icon: IconSearch },
    ...(canQueue ? [{ key: "ticket" as const, label: "Ticket number", Icon: IconQueue }] : []),
  ];
  return (
    <div className="card overflow-hidden">
      <div role="tablist" aria-label="How to find the patient" className="flex border-b border-line bg-surface-2/60 px-2 pt-2">
        {modes.map((m) => (
          <button
            key={m.key}
            type="button"
            role="tab"
            aria-selected={mode === m.key}
            onClick={() => setMode(m.key)}
            className={`relative -mb-px flex min-h-11 items-center gap-2 rounded-t-md border border-b-0 px-3.5 text-[0.8125rem] font-medium transition-colors duration-150 ${mode === m.key ? "border-line bg-surface text-text" : "border-transparent text-muted hover:text-text"}`}
          >
            <m.Icon size={15} />
            {m.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" className="p-4 md:p-5">
        {mode === "scan" && (
          <>
            <p className="mb-3 flex flex-wrap items-center gap-2 text-[0.8125rem] text-muted">
              <span className="pill pill-neutral">Barcode scanning</span>
              Inpatients: scan the code on the wristband. The identity check opens next.
            </p>
            <WristbandScanner onPatient={(pid) => router.push(verifyHref(pid, "wristband_scan"))} />
          </>
        )}
        {mode === "search" && <SearchPanel />}
        {mode === "ticket" && <TicketPanel />}
      </div>
    </div>
  );
}

function SearchPanel() {
  const [q, setQ] = useState("");
  const [items, setItems] = useState<PatientSearchItem[] | null>(null);
  const [loading, setLoading] = useState(false);
  const id = useId();
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => ref.current?.focus(), []);
  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) {
      setItems(null);
      return;
    }
    const ctrl = new AbortController();
    setLoading(true);
    const t = setTimeout(async () => {
      try {
        const res = await api<PatientSearchItem[]>(`/api/patients?q=${encodeURIComponent(term)}&limit=10`, { signal: ctrl.signal });
        setItems(res.ok ? res.data : []);
        setLoading(false);
      } catch {
        /* superseded by a newer keystroke */
      }
    }, 200);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [q]);
  return (
    <div>
      <label htmlFor={id} className="label">
        Name or MRN
      </label>
      <div className="relative">
        <IconSearch size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-subtle" />
        <input ref={ref} id={id} type="search" autoComplete="off" spellCheck={false} className="input pl-9" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <p className="hint mt-1.5">Other spellings and swapped name order are found too.</p>
      <div aria-live="polite" className="mt-4">
        {loading && (
          <div className="flex flex-col gap-1.5" aria-hidden="true">
            <div className="skeleton h-14" />
            <div className="skeleton h-14" />
          </div>
        )}
        {!loading && items && items.length === 0 && <p className="text-[0.875rem] text-muted">No patients found for &ldquo;{q.trim()}&rdquo;.</p>}
        {!loading && items && items.length > 0 && (
          <ul className="divide-y divide-[var(--border)] overflow-hidden rounded-lg border border-line">
            {items.map((p) => (
              <li key={p.id}>
                <Link href={verifyHref(p.id, "search")} className={`group flex min-h-14 items-center gap-3 px-3 py-2 transition-colors duration-150 hover:bg-surface-2/70 ${p.nameAlert ? "alert-edge pl-4" : ""}`}>
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="truncate font-medium group-hover:text-primary">{p.displayName}</span>
                      {p.nameAlert && <NameAlertBadge reason={p.nameAlert.reason} size="sm" />}
                    </span>
                    <span className="tabular block text-[0.75rem] text-muted">
                      {ageLabel(p.ageYears)} {sexShort(p.sex)} / MRN {p.mrn}
                      {p.wardBed ? ` / ${p.wardBed}` : ""}
                    </span>
                  </span>
                  <span className="flex-none text-[0.75rem] text-primary">Check identity</span>
                  <IconChevronRight size={16} className="flex-none text-subtle" />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function TicketPanel() {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const router = useRouter();
  const id = useId();
  async function find(e: React.FormEvent) {
    e.preventDefault();
    const want = code.trim().toUpperCase();
    if (!want) return;
    setBusy(true);
    setMsg(null);
    const points = await api<{ code: string }[]>("/api/queues");
    if (!points.ok) {
      setBusy(false);
      setMsg(points.message);
      return;
    }
    for (const p of points.data) {
      const v = await api<QueueView>(`/api/queues/${encodeURIComponent(p.code)}`);
      if (!v.ok) continue;
      const hit = [...v.data.waiting, ...v.data.called].find((t) => t.ticketLabel.toUpperCase() === want || String(t.ticketNo) === want);
      if (hit) {
        router.push(`/patients/${hit.patient.id}/verify?context=queue_call&entry=queue&next=${encodeURIComponent(`/queues/${p.code}`)}`);
        return;
      }
    }
    setBusy(false);
    setMsg("No waiting ticket has that number today.");
  }
  return (
    <form onSubmit={find} className="flex flex-col gap-3">
      <p className="text-[0.8125rem] text-muted">Outpatients: type the number on the ticket slip. The identity check opens next.</p>
      <div className="flex gap-2">
        <div className="min-w-0 flex-1">
          <label htmlFor={id} className="sr-only">
            Ticket number
          </label>
          <input id={id} className="input tabular font-mono uppercase" placeholder="For example A015" value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" autoFocus />
        </div>
        <button type="submit" className="btn btn-primary" disabled={busy || !code.trim()}>
          {busy ? "Finding" : "Find"}
        </button>
      </div>
      {msg && (
        <p role="status" className="text-[0.8125rem] text-muted">
          {msg}
        </p>
      )}
    </form>
  );
}
