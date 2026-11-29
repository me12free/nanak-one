const nf = new Intl.NumberFormat("en-GB");

export interface Series {
  key: string;
  label: string;
  color: string;
  pattern?: boolean;
}

export function Legend({ series }: { series: Series[] }) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-[0.75rem] text-muted" aria-hidden="true">
      {series.map((s) => (
        <li key={s.key} className="flex items-center gap-1.5">
          <svg width="12" height="12" viewBox="0 0 12 12" role="presentation">
            <rect width="12" height="12" rx="3" fill={s.color} />
          </svg>
          {s.label}
        </li>
      ))}
    </ul>
  );
}

/** Horizontal stacked bars with a 2 px surface gap between segments. */
export function StackedBar({ rows, series }: { rows: { label: string; values: number[]; sub?: string }[]; series: Series[] }) {
  const top = Math.max(1, ...rows.map((r) => r.values.reduce((a, b) => a + b, 0)));
  if (rows.length === 0) return <p className="py-4 text-[0.8125rem] text-muted">Nothing recorded for these filters.</p>;
  return (
    <div className="flex flex-col gap-3">
      <Legend series={series} />
      <ul className="flex flex-col gap-2" aria-hidden="true">
        {rows.map((r) => {
          const total = r.values.reduce((a, b) => a + b, 0);
          let x = 0;
          return (
            <li
              key={r.label}
              className="grid grid-cols-[minmax(0,9.5rem)_minmax(0,1fr)_3rem] items-center gap-2 text-[0.8125rem] sm:grid-cols-[minmax(0,14rem)_minmax(0,1fr)_3.25rem]"
            >
              <span className="min-w-0 leading-tight">
                <span className="block truncate" title={r.label}>
                  {r.label}
                </span>
                {r.sub && <span className="block truncate text-[0.6875rem] text-subtle">{r.sub}</span>}
              </span>
              <svg className="h-3 w-full" viewBox="0 0 100 12" preserveAspectRatio="none" role="presentation">
                <rect x="0" y="0" width="100" height="12" rx="3" fill="var(--surface-3)" />
                {r.values.map((v, i) => {
                  if (v <= 0) return null;
                  const w = (v / top) * 100;
                  const seg = (
                    <rect key={series[i].key} x={x} y="0" width={Math.max(0.6, w - 0.4)} height="12" rx="2" fill={series[i].color}>
                      <title>{`${r.label}, ${series[i].label}: ${nf.format(v)}`}</title>
                    </rect>
                  );
                  x += w;
                  return seg;
                })}
              </svg>
              <span className="tabular text-right font-medium">{nf.format(total)}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
