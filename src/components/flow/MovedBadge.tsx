export function movedText(m: { fromWard: string; fromBed: string; movedAt: string }, now = Date.now()): string {
  const mins = Math.max(0, Math.round((now - new Date(m.movedAt).getTime()) / 60_000));
  const ago = mins < 60 ? `${mins} min ago` : `${Math.round(mins / 60)} h ago`;
  return `Moved from Bed ${m.fromBed} (${m.fromWard}), ${ago}. Check two identifiers`;
}

export function MovedBadge({ move, size = "md" }: { move: { fromWard: string; fromBed: string; movedAt: string }; size?: "sm" | "md" }) {
  return (
    <span
      data-testid="moved-badge"
      className={`chip border border-warn-edge/60 bg-warn-bg font-semibold text-warn-text ${size === "sm" ? "text-[0.6875rem]" : "text-[0.8125rem]"}`}
    >
      {movedText(move)}
    </span>
  );
}
