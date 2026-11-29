const nf = new Intl.NumberFormat("en-GB");

/** One-hue sequential heatmap (light to dark primary) with a value legend. Scrolls sideways on narrow screens. */
export function Heatmap({
  rows,
  cols,
  cells,
  cellW = 34,
  cellH = 22,
  rowLabelW = 116,
  colLabelH = 70,
  showValues = true,
  label,
}: {
  rows: string[];
  cols: string[];
  cells: number[][];
  cellW?: number;
  cellH?: number;
  rowLabelW?: number;
  colLabelH?: number;
  showValues?: boolean;
  label: (r: number, c: number, v: number) => string;
}) {
  const max = Math.max(1, ...cells.flat());
  const w = rowLabelW + cols.length * cellW;
  const h = colLabelH + rows.length * cellH;
  const level = (v: number) => (v <= 0 ? 0 : 0.14 + 0.86 * (v / max));
  return (
    <div className="flex flex-col gap-2">
      <div className="overflow-x-auto">
        <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} role="presentation" aria-hidden="true" className="block" style={{ fontSize: 11 }}>
          {cols.map((c, ci) => (
            <text key={c} transform={`translate(${rowLabelW + ci * cellW + cellW / 2 + 3}, ${colLabelH - 6}) rotate(-55)`} fill="var(--text-muted)">
              {c}
            </text>
          ))}
          {rows.map((r, ri) => (
            <g key={r}>
              <text x={rowLabelW - 8} y={colLabelH + ri * cellH + cellH / 2 + 4} textAnchor="end" fill="var(--text)">
                {r}
              </text>
              {cols.map((c, ci) => {
                const v = cells[ri]?.[ci] ?? 0;
                const a = level(v);
                return (
                  <g key={c}>
                    <rect
                      x={rowLabelW + ci * cellW + 1}
                      y={colLabelH + ri * cellH + 1}
                      width={cellW - 2}
                      height={cellH - 2}
                      rx="3"
                      fill={v > 0 ? "var(--primary)" : "var(--surface-2)"}
                      fillOpacity={v > 0 ? a : 1}
                      stroke="var(--border)"
                      strokeWidth={v > 0 ? 0 : 0.5}
                    >
                      <title>{label(ri, ci, v)}</title>
                    </rect>
                    {showValues && v > 0 && (
                      <text
                        x={rowLabelW + ci * cellW + cellW / 2}
                        y={colLabelH + ri * cellH + cellH / 2 + 4}
                        textAnchor="middle"
                        fill={a > 0.55 ? "var(--surface)" : "var(--text)"}
                        style={{ fontSize: 10, fontWeight: 600 }}
                        pointerEvents="none"
                      >
                        {nf.format(v)}
                      </text>
                    )}
                  </g>
                );
              })}
            </g>
          ))}
        </svg>
      </div>
      <div className="flex items-center gap-2 text-[0.75rem] text-muted" aria-hidden="true">
        <span>0</span>
        <svg width="120" height="10" viewBox="0 0 120 10" role="presentation">
          {[0.14, 0.35, 0.57, 0.78, 1].map((o, i) => (
            <rect key={o} x={i * 24} y="0" width="22" height="10" rx="2" fill="var(--primary)" fillOpacity={o} />
          ))}
        </svg>
        <span>{nf.format(max)}</span>
        <span className="ml-1">Darker means more confirmed errors</span>
      </div>
    </div>
  );
}
