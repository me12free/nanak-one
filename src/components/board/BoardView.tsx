"use client";

import Link from "next/link";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { BoardBed } from "@/lib/contracts";
import { MovedBadge } from "@/components/flow/MovedBadge";
import { NameAlertBadge } from "@/components/patient/NameAlertBadge";
import { differingKeys, type StripData } from "@/components/patient/DistinguishingStrip";
import { PatientPhoto } from "@/components/patient/PatientPhoto";
import { FLAG_LABEL } from "@/components/patient/flags";
import { ageLabel, sexLong, sexShort } from "@/components/format";
import { IconFile, IconFlag, IconPill, IconSearch, IconTwoHeads } from "@/components/icons";

interface GroupInfo {
  position: number;
  total: number;
  differs: Set<"bed" | "ageSex" | "mrn" | "dx">;
  partners: string[];
}

function strip(b: BoardBed): StripData {
  return {
    bedLabel: b.bedLabel,
    ageYears: b.patient.ageYears,
    ageBand: b.patient.ageBand,
    sex: b.patient.sex,
    mrnTail: b.patient.mrnTail,
    primaryDiagnosis: b.patient.primaryDiagnosis,
  };
}

const bedCollator = new Intl.Collator("en", { numeric: true });

export function buildGroups(beds: BoardBed[]): Map<string, GroupInfo> {
  const byGroup = new Map<string, BoardBed[]>();
  for (const b of beds) {
    if (!b.nameAlert) continue;
    const g = byGroup.get(b.nameAlert.groupId) ?? [];
    g.push(b);
    byGroup.set(b.nameAlert.groupId, g);
  }
  const out = new Map<string, GroupInfo>();
  for (const members of byGroup.values()) {
    members.sort((a, b) => bedCollator.compare(a.bedLabel, b.bedLabel));
    const total = Math.max(members.length, 1 + (members[0]?.nameAlert?.others.length ?? 0));
    members.forEach((m, i) => {
      const others = members.filter((o) => o !== m).map(strip);
      out.set(m.patient.id, {
        position: i + 1,
        total,
        differs: differingKeys(strip(m), others),
        partners: members.filter((o) => o !== m).map((o) => o.bedLabel),
      });
    });
  }
  return out;
}

export function patientHref(b: BoardBed): string {
  const target = `/patients/${b.patient.id}`;
  if (!b.nameAlert) return `${target}?entry=ward_board`;
  return `${target}/verify?context=chart_open&entry=ward_board&next=${encodeURIComponent(target)}`;
}

export function BoardView({ beds, wardName }: { beds: BoardBed[]; wardName: string }) {
  const [query, setQuery] = useState("");
  const [alertsFirst, setAlertsFirst] = useState(true);
  const [pulse, setPulse] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const searchId = useId();
  const groups = useMemo(() => buildGroups(beds), [beds]);

  useEffect(() => {
    try {
      if (!sessionStorage.getItem("rr_board_pulsed")) {
        sessionStorage.setItem("rr_board_pulsed", "1");
        setPulse(true);
      }
    } catch {
      setPulse(false);
    }
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
      e.preventDefault();
      searchRef.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = q
      ? beds.filter(
          (b) =>
            b.patient.displayName.toLowerCase().includes(q) ||
            b.patient.mrnTail.includes(q) ||
            b.bedLabel.toLowerCase() === q ||
            `bed ${b.bedLabel}`.toLowerCase() === q,
        )
      : beds;
    return [...filtered].sort((a, b) => {
      if (alertsFirst) {
        const d = Number(!!b.nameAlert) - Number(!!a.nameAlert);
        if (d) return d;
        if (a.nameAlert && b.nameAlert && a.nameAlert.groupId !== b.nameAlert.groupId)
          return a.nameAlert.groupId < b.nameAlert.groupId ? -1 : 1;
      }
      return bedCollator.compare(a.bedLabel, b.bedLabel);
    });
  }, [beds, query, alertsFirst]);

  const pairs = useMemo(() => {
    const m = new Map<string, BoardBed[]>();
    for (const b of beds) {
      if (!b.nameAlert) continue;
      const g = m.get(b.nameAlert.groupId) ?? [];
      g.push(b);
      m.set(b.nameAlert.groupId, g);
    }
    return [...m.values()].map((g) => g.sort((a, b) => bedCollator.compare(a.bedLabel, b.bedLabel)));
  }, [beds]);

  return (
    <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_280px] lg:gap-5 xl:grid-cols-[minmax(0,1fr)_300px]">
      <section aria-label={`Beds on ${wardName}`} className="min-w-0">
        <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="relative min-w-0 flex-1 sm:max-w-xs">
            <label htmlFor={searchId} className="sr-only">
              Filter this ward by name, MRN or bed
            </label>
            <IconSearch size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-subtle" />
            <input
              ref={searchRef}
              id={searchId}
              type="search"
              placeholder="Filter by name, MRN or bed"
              className="input pl-9 pr-10 text-[0.875rem]"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <span aria-hidden="true" className="kbd absolute right-2.5 top-1/2 hidden -translate-y-1/2 md:inline-block">
              /
            </span>
          </div>
          <label className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md px-1 text-[0.8125rem] font-medium text-muted sm:ml-auto lg:min-h-9">
            <input type="checkbox" className="size-4 accent-[var(--primary)]" checked={alertsFirst} onChange={(e) => setAlertsFirst(e.target.checked)} />
            Show name alerts first
          </label>
        </div>

        {shown.length === 0 ? (
          <p className="rounded-lg border border-dashed border-line-strong/50 bg-surface px-4 py-8 text-center text-muted">No beds match &ldquo;{query}&rdquo;.</p>
        ) : (
          <ul className="grid grid-cols-1 gap-2 sm:grid-cols-[repeat(auto-fill,minmax(15.5rem,1fr))]">
            {shown.map((b) => (
              <li key={b.admissionId} id={`bed-${b.bedLabel}`} className="scroll-mt-24">
                <BedCard bed={b} group={groups.get(b.patient.id)} pulse={pulse} />
              </li>
            ))}
          </ul>
        )}
      </section>

      <aside aria-label="Name alerts" className="mt-5 lg:mt-0">
        <div className="card enter-up overflow-hidden lg:sticky lg:top-[calc(var(--topbar-h)+16px)]">
          <div className="panel-head">
            <IconTwoHeads size={15} className="text-alert-edge" />
            <h2 className="flex-1">Name alerts</h2>
            <span className="tabular text-muted">{pairs.length}</span>
          </div>
          {pairs.length === 0 ? (
            <p className="px-4 py-4 text-[0.8125rem] text-muted">No name alerts on this ward.</p>
          ) : (
            <ul className="divide-y divide-[var(--border)]">
              {pairs.map((g) => {
                const first = g[0];
                const reason = first.nameAlert?.reason ?? "same_name";
                const offWard = first.nameAlert?.others.filter((o) => !g.some((m) => m.patient.id === o.patientId)) ?? [];
                const diff = groups.get(first.patient.id)?.differs;
                return (
                  <li key={first.nameAlert?.groupId} className="px-4 py-3.5">
                    <NameAlertBadge reason={reason} size="sm" />
                    <p className="mt-2 text-[0.875rem] font-semibold leading-snug">
                      {g.map((m, i) => (
                        <span key={m.patient.id}>
                          {i > 0 && <span className="font-normal text-subtle"> / </span>}
                          {m.patient.displayName}
                        </span>
                      ))}
                    </p>
                    <table className="tabular mt-2.5 w-full table-fixed border-collapse text-[0.75rem]">
                      <caption className="sr-only">How to tell them apart</caption>
                      <thead>
                        <tr>
                          <th scope="col" className="w-[4.5rem] pb-1 text-left font-medium text-subtle">
                            <span className="sr-only">Field</span>
                          </th>
                          {g.map((m) => (
                            <th key={m.patient.id} scope="col" className="pb-1 text-left">
                              <a className="rounded-sm font-semibold text-alert-text underline decoration-alert-edge/60 underline-offset-2 hover:decoration-2" href={`#bed-${m.bedLabel}`}>
                                Bed {m.bedLabel}
                              </a>
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {(
                          [
                            ["ageSex", "Age, sex", (m: BoardBed) => `${ageLabel(m.patient.ageYears, m.patient.ageBand)} ${sexLong(m.patient.sex).charAt(0).toUpperCase()}`],
                            ["mrn", "MRN", (m: BoardBed) => `..${m.patient.mrnTail}`],
                            ["dx", "Diagnosis", (m: BoardBed) => m.patient.primaryDiagnosis ?? "Not recorded"],
                          ] as const
                        ).map(([k, label, val]) => (
                          <tr key={k} className="border-t border-line">
                            <th scope="row" className="py-1 pr-2 text-left align-top font-medium text-subtle">
                              {label}
                            </th>
                            {g.map((m) => (
                              <td key={m.patient.id} className={`py-1 pr-2 align-top leading-snug ${diff?.has(k) ? "font-semibold text-text" : "text-muted"}`} title={val(m)}>
                                <span className="line-clamp-2 break-words">{diff?.has(k) ? <mark className="box-decoration-clone rounded-[3px] bg-alert-bg px-1 text-alert-text">{val(m)}</mark> : val(m)}</span>
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <p className="tabular mt-2 text-[0.75rem] text-alert-text">
                      Beds{" "}
                      {g.map((m, i) => (
                        <span key={m.patient.id}>
                          {i > 0 && (i === g.length - 1 ? " and " : ", ")}
                          {m.bedLabel}
                        </span>
                      ))}
                      {offWard.length > 0 && `, plus ${offWard.length} on another ward`}. Check two identifiers.
                    </p>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </aside>
    </div>
  );
}

function BedCard({ bed, group, pulse }: { bed: BoardBed; group?: GroupInfo; pulse: boolean }) {
  const p = bed.patient;
  const alert = bed.nameAlert;
  const flags = bed.openFlagCount ?? 0;
  const d = group?.differs;
  const cell = (k: "ageSex" | "mrn" | "dx") => (alert && d?.has(k) ? "font-semibold text-text underline decoration-alert-edge decoration-2 underline-offset-[3px]" : "");
  return (
    <Link
      href={patientHref(bed)}
      aria-label={`Bed ${bed.bedLabel}, ${p.displayName}${alert ? `, ${alert.reason === "same_name" ? "name alert" : "similar name"}${group ? ` ${group.position} of ${group.total}` : ""}` : ""}, ${ageLabel(p.ageYears, p.ageBand)} ${sexLong(p.sex)}, MRN ending ${p.mrnTail}${p.primaryDiagnosis ? `, ${p.primaryDiagnosis}` : ""}${bed.dueOrderCount ? `, ${bed.dueOrderCount} orders due` : ""}${flags ? `, ${flags} flags` : ""}${bed.recentMove ? `, recently moved from bed ${bed.recentMove.fromBed} (${bed.recentMove.fromWard}), check two identifiers` : ""}`}
      className={`group relative flex h-full flex-col overflow-hidden rounded-lg border bg-surface shadow-e1 transition-[border-color,box-shadow] duration-150 ease-out hover:shadow-e2 ${alert ? `alert-edge border-alert-edge/70 hover:border-alert-edge ${pulse ? "alert-pulse" : ""}` : "border-line hover:border-line-strong/60"}`}
    >
      {alert && (
        <span aria-hidden="true" className="flex items-center gap-2 border-b border-alert-edge/30 bg-alert-bg py-1.5 pl-4 pr-3">
          <NameAlertBadge reason={alert.reason} position={group?.position} total={group?.total} size="sm" />
          {group && group.partners.length > 0 && (
            <span className="tabular ml-auto truncate text-[0.6875rem] font-semibold text-alert-text">
              Pair: bed {group.partners.join(", ")}
            </span>
          )}
        </span>
      )}
      {bed.recentMove && (
        <span className="border-b border-warn-edge/30 bg-warn-bg px-3 py-1">
          <MovedBadge move={bed.recentMove} size="sm" />
        </span>
      )}
      <span className={`flex min-h-[72px] flex-1 gap-3 py-2.5 pr-3 ${alert ? "pl-4" : "pl-3"}`} aria-hidden="true">
        <span className="tabular flex w-10 flex-none flex-col items-center gap-1.5">
          <span className={`flex w-10 flex-col items-center rounded-md border py-1 ${alert ? "border-alert-edge/40 bg-surface" : "border-line bg-surface-2"}`}>
            <span className="text-[0.5625rem] font-semibold uppercase tracking-wider text-subtle">Bed</span>
            <span className={`font-semibold leading-none ${bed.bedLabel.length > 3 ? "text-[0.75rem]" : "text-[1.25rem]"}`}>{bed.bedLabel}</span>
          </span>
          {alert && <PatientPhoto patientId={p.id} hasPhoto={p.hasPhoto} bedLabel={bed.bedLabel} size={40} alt="" />}
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="line-clamp-2 break-words text-[0.9375rem] font-semibold leading-snug group-hover:underline group-hover:underline-offset-2">{p.displayName}</span>
          <span className="tabular mt-1 flex flex-wrap items-center gap-x-1.5 text-[0.75rem] text-muted">
            <span className={cell("ageSex")}>
              {ageLabel(p.ageYears, p.ageBand)} {sexShort(p.sex)}
            </span>
            <span className="text-line-strong/70">/</span>
            <span className={cell("mrn")}>MRN ..{p.mrnTail}</span>
          </span>
          {p.primaryDiagnosis && (
            <span className="mt-0.5 block truncate text-[0.75rem] text-muted" title={p.primaryDiagnosis}>
              <span className={cell("dx")}>{p.primaryDiagnosis}</span>
            </span>
          )}
          {(bed.dueOrderCount > 0 || bed.pendingReviewCount > 0 || flags > 0 || p.idFlags.length > 0 || p.isTemporary) && (
            <span className="mt-auto flex flex-wrap gap-1 pt-2">
              {bed.dueOrderCount > 0 && (
                <span className="chip bg-primary-tint text-primary">
                  <IconPill size={12} />
                  {bed.dueOrderCount} due
                </span>
              )}
              {flags > 0 && (
                <span className="chip border border-warn-edge/60 bg-warn-bg text-warn-text">
                  <IconFlag size={12} />
                  {flags} {flags === 1 ? "flag" : "flags"}
                </span>
              )}
              {bed.pendingReviewCount > 0 && (
                <span className="chip bg-surface-2 text-muted">
                  <IconFile size={12} />
                  {bed.pendingReviewCount} to review
                </span>
              )}
              {p.isTemporary && <span className="chip bg-surface-2 text-muted">Temporary record</span>}
              {p.idFlags.slice(0, 2).map((f) => (
                <span key={f} className="chip bg-surface-2 text-muted">
                  {FLAG_LABEL[f] ?? f}
                </span>
              ))}
            </span>
          )}
        </span>
      </span>
    </Link>
  );
}
