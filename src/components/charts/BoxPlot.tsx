const nf = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 0 });

export interface BoxRow {
  label: string;
  n: number;
  min: number;
  q1: number;
  median: number;
  q3: number;
  max: number;
}

/** Horizontal box plots on one shared axis: whiskers min to max, box the middle half, a bar at the median. */
export function BoxPlot({ rows, unit }: { rows: BoxRow[]; unit: string }) {
  if (rows.length === 0) return <p className="py-4 text-[0.8125rem] text-muted">Nothing reviewed for these filters.</p>;
  const top = Math.max(1, ...rows.map((r) => r.max));
  const W = 100;
  const x = (v: number) => (v / top) * W;
  return (
    <div className="flex flex-col gap-2" aria-hidden="true">
      {rows.map((r) => (
        <div key={r.label} className="grid grid-cols-[minmax(0,7rem)_minmax(0,1fr)] items-center gap-2 text-[0.8125rem]">
          <span className="leading-tight">
            {r.label}
            <span className="block text-[0.6875rem] text-subtle">
              median {nf.format(r.median)} {unit}, n {r.n}
            </span>
          </span>
          <svg className="h-6 w-full" viewBox={`0 0 ${W} 24`} preserveAspectRatio="none" role="presentation">
            <line x1={x(r.min)} x2={x(r.max)} y1="12" y2="12" stroke="var(--text-subtle)" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
            <rect
              x={x(r.q1)}
              y="4"
              width={Math.max(0.8, x(r.q3) - x(r.q1))}
              height="16"
              rx="2"
              fill="color-mix(in srgb, var(--primary) 35%, var(--surface))"
              stroke="var(--primary)"
              strokeWidth="1.5"
              vectorEffect="non-scaling-stroke"
            >
              <title>{`${r.label}: min ${nf.format(r.min)}, middle half ${nf.format(r.q1)} to ${nf.format(r.q3)}, median ${nf.format(r.median)}, max ${nf.format(r.max)} ${unit}`}</title>
            </rect>
            <line x1={x(r.median)} x2={x(r.median)} y1="3" y2="21" stroke="var(--text)" strokeWidth="2.5" vectorEffect="non-scaling-stroke" />
          </svg>
        </div>
      ))}
      <div className="grid grid-cols-[minmax(0,7rem)_minmax(0,1fr)] gap-2 text-[0.6875rem] text-subtle">
        <span />
        <span className="flex justify-between">
          <span>0</span>
          <span>
            {nf.format(top)} {unit}
          </span>
        </span>
      </div>
    </div>
  );
}
