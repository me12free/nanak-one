"use client";

import { useId, useState } from "react";

/** One chart card: a title, a plain-language summary that doubles as the text alternative, and a table view. */
export function ChartFrame({
  title,
  summary,
  chart,
  table,
  note,
  id,
}: {
  title: string;
  summary: string;
  chart: React.ReactNode;
  table: React.ReactNode;
  note?: React.ReactNode;
  id?: string;
}) {
  const [asTable, setAsTable] = useState(false);
  const uid = useId();
  return (
    <figure className="card flex min-w-0 flex-col gap-2 p-4" aria-labelledby={`${uid}-t`} aria-describedby={`${uid}-s`} data-chart={id}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 id={`${uid}-t`} className="text-[0.9375rem] font-semibold leading-snug">
          {title}
        </h3>
        <button type="button" className="btn btn-ghost btn-sm" aria-pressed={asTable} onClick={() => setAsTable((v) => !v)}>
          {asTable ? "View as chart" : "View as table"}
        </button>
      </div>
      <p id={`${uid}-s`} className="text-[0.8125rem] leading-snug text-muted">
        {summary}
      </p>
      <div className="min-w-0">{asTable ? <div className="relative overflow-x-auto">{table}</div> : chart}</div>
      {note && <figcaption className="text-[0.75rem] leading-snug text-subtle">{note}</figcaption>}
    </figure>
  );
}

export function DataTable({ head, rows, caption }: { head: string[]; rows: (string | number)[][]; caption: string }) {
  return (
    <div className="relative">
      <table className="w-full min-w-[320px] text-left text-[0.8125rem]">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-b border-line text-[0.6875rem] uppercase tracking-[0.05em] text-muted">
            {head.map((h, i) => (
              <th key={h} scope="col" className={`py-1.5 pr-2 font-semibold ${i > 0 ? "text-right" : ""}`}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, ri) => (
            <tr key={ri} className="tabular border-b border-line last:border-b-0">
              {r.map((c, ci) =>
                ci === 0 ? (
                  <th key={ci} scope="row" className="py-1.5 pr-2 font-medium">
                    {c}
                  </th>
                ) : (
                  <td key={ci} className="py-1.5 pr-2 text-right">
                    {c}
                  </td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
