const nf = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 1 });

export interface BarRow {
  label: string;
  value: number;
  sub?: string;
  emphasis?: boolean;
}

/** Horizontal bars: HTML labels so text stays legible at 360 px, SVG marks for the data. */
export function BarChart({ rows, unit = "", max }: { rows: BarRow[]; unit?: string; max?: number }) {
  const top = Math.max(max ?? 0, ...rows.map((r) => r.value), 1);
  if (rows.length === 0) return <p className="py-4 text-[0.8125rem] text-muted">Nothing recorded for these filters.</p>;
  return (
    <ul className="flex flex-col gap-2" aria-hidden="true">
      {rows.map((r) => {
        const w = Math.max(r.value > 0 ? 1.5 : 0, (r.value / top) * 100);
        return (
          <li
            key={r.label}
            className="grid grid-cols-[minmax(0,9.5rem)_minmax(0,1fr)_3.25rem] items-center gap-2 text-[0.8125rem] sm:grid-cols-[minmax(0,14rem)_minmax(0,1fr)_3.5rem]"
          >
            <span className="min-w-0 leading-tight">
              <span className={`block truncate ${r.emphasis ? "font-semibold" : ""}`} title={r.label}>
                {r.label}
              </span>
              {r.sub && <span className="block truncate text-[0.6875rem] text-subtle">{r.sub}</span>}
            </span>
            <svg className="h-3 w-full overflow-visible" viewBox="0 0 100 12" preserveAspectRatio="none" role="presentation">
              <rect x="0" y="0" width="100" height="12" rx="3" fill="var(--surface-3)" />
              {w > 0 && (
                <rect
                  x="0"
                  y="0"
                  width={w}
                  height="12"
                  rx="3"
                  fill={r.emphasis ? "var(--primary)" : "color-mix(in srgb, var(--primary) 62%, var(--surface))"}
                >
                  <title>{`${r.label}: ${nf.format(r.value)}${unit}`}</title>
                </rect>
              )}
            </svg>
            <span className="tabular text-right font-medium">
              {nf.format(r.value)}
              {unit}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
