import { IconAlertTriangle, IconCheck, IconInfo, IconStop } from "@/components/icons";

type Tone = "info" | "success" | "warn" | "danger" | "draft";

const styles: Record<Tone, string> = {
  info: "bg-primary-tint text-text border-primary/40",
  success: "bg-success-bg text-success-text border-success/50",
  warn: "bg-warn-bg text-warn-text border-warn-edge",
  danger: "bg-danger-bg text-danger-text border-danger",
  draft: "bg-draft-bg text-draft-text border-draft-text/30",
};

export function Banner({
  tone = "info",
  title,
  children,
  action,
  role,
}: {
  tone?: Tone;
  title?: React.ReactNode;
  children?: React.ReactNode;
  action?: React.ReactNode;
  role?: "alert" | "status";
}) {
  const Icon = tone === "success" ? IconCheck : tone === "danger" ? IconStop : tone === "warn" ? IconAlertTriangle : IconInfo;
  return (
    <div role={role} className={`flex flex-col gap-3 rounded-lg border px-4 py-3 sm:flex-row sm:items-center ${styles[tone]}`}>
      <div className="flex min-w-0 flex-1 gap-3">
        <Icon size={20} className="mt-0.5 flex-none" />
        <div className="min-w-0 text-[0.9375rem]">
          {title && <p className="font-semibold">{title}</p>}
          {children && <div className={title ? "mt-0.5" : ""}>{children}</div>}
        </div>
      </div>
      {action && <div className="flex-none">{action}</div>}
    </div>
  );
}
