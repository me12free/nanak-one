const FLAG: Record<string, { label: string; tone: "high" | "low" | "abn" | "norm" }> = {
  H: { label: "High", tone: "high" },
  L: { label: "Low", tone: "low" },
  A: { label: "Abnormal", tone: "abn" },
  POS: { label: "Positive", tone: "abn" },
  NEG: { label: "Negative", tone: "norm" },
  N: { label: "Normal", tone: "norm" },
};

export function FlagMark({ flag }: { flag: string | null | undefined }) {
  if (!flag) return null;
  const f = FLAG[flag];
  if (!f) return null;
  const cls = f.tone === "norm" ? "border-line text-muted" : "border-danger/60 text-danger";
  return (
    <span className={`ml-1 inline-flex items-center rounded border px-1 text-[0.75rem] font-bold leading-5 ${cls}`}>
      {f.tone === "high" ? "↑ " : f.tone === "low" ? "↓ " : ""}
      {f.label}
    </span>
  );
}
