"use client";

import { useRouter } from "next/navigation";
import { useRef, useTransition } from "react";

export interface FilterOption {
  value: string;
  label: string;
}

export interface FilterField {
  name: string;
  label: string;
  value: string;
  options: FilterOption[];
}

/** Filters live in the URL query; the form also works without JavaScript (Apply button). */
export function FilterBar({ from, to, fields }: { from: string; to: string; fields: FilterField[] }) {
  const router = useRouter();
  const form = useRef<HTMLFormElement>(null);
  const [pending, start] = useTransition();
  const submit = () => {
    if (!form.current) return;
    const p = new URLSearchParams();
    new FormData(form.current).forEach((v, k) => {
      if (typeof v === "string" && v !== "" && v !== "all") p.set(k, v);
    });
    start(() => router.push(`/monitoring${p.size ? `?${p}` : ""}`, { scroll: false }));
  };
  return (
    <form
      ref={form}
      method="get"
      action="/monitoring"
      aria-label="Filters"
      aria-busy={pending}
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      className="card mb-4 grid grid-cols-2 gap-x-2.5 gap-y-2 p-3 sm:grid-cols-3 lg:grid-cols-[9.5rem_9.5rem_repeat(6,minmax(0,1fr))_auto]"
    >
      <label className="flex min-w-0 flex-col gap-1 text-[0.75rem] font-medium text-muted">
        From
        <input className="input" type="date" name="from" defaultValue={from} max={to} onChange={submit} />
      </label>
      <label className="flex min-w-0 flex-col gap-1 text-[0.75rem] font-medium text-muted">
        To
        <input className="input" type="date" name="to" defaultValue={to} onChange={submit} />
      </label>
      {fields.map((f) => (
        <label key={f.name} className="flex min-w-0 flex-col gap-1 text-[0.75rem] font-medium text-muted">
          {f.label}
          <select className="select" name={f.name} defaultValue={f.value || "all"} onChange={submit}>
            <option value="all">All</option>
            {f.options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
      ))}
      <div className="col-span-2 flex items-end gap-2 sm:col-span-1">
        <button type="submit" className="btn btn-secondary btn-sm">
          Apply
        </button>
        <a className="btn btn-ghost btn-sm" href="/monitoring">
          Reset
        </a>
      </div>
      <p className="sr-only" role="status" aria-live="polite">
        {pending ? "Updating the numbers" : ""}
      </p>
    </form>
  );
}
