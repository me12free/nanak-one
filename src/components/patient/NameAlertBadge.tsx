import { IconTwoHeads } from "@/components/icons";

export type AlertReason = "same_name" | "sounds_alike";

export function NameAlertBadge({
  reason,
  position,
  total,
  size = "md",
}: {
  reason: AlertReason;
  position?: number;
  total?: number;
  size?: "sm" | "md";
}) {
  const label = reason === "same_name" ? "NAME ALERT" : "SIMILAR NAME";
  const pair = position && total ? `${position} of ${total}` : null;
  const spoken = `${reason === "same_name" ? "Name alert" : "Similar name"}${pair ? `, ${pair}` : ""}`;
  return (
    <span className="inline-flex flex-none items-center gap-1 whitespace-nowrap align-middle">
      <span
        className={`inline-flex items-center gap-1 rounded-[4px] border border-alert-edge bg-alert-bg font-bold tracking-[0.06em] text-alert-text ${size === "sm" ? "h-5 px-1.5 text-[0.625rem]" : "h-6 px-2 text-[0.6875rem]"}`}
      >
        <IconTwoHeads size={size === "sm" ? 13 : 15} />
        <span aria-hidden="true">{label}</span>
        <span className="sr-only">{spoken}</span>
      </span>
      {pair && (
        <span
          aria-hidden="true"
          className={`tabular inline-flex items-center rounded-[4px] bg-alert-strong font-bold text-[var(--surface)] ${size === "sm" ? "h-5 px-1.5 text-[0.625rem]" : "h-6 px-2 text-[0.6875rem]"}`}
        >
          {pair}
        </span>
      )}
    </span>
  );
}
