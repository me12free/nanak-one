import Link from "next/link";
import { IconInfo, IconLock } from "@/components/icons";

export function EmptyState({ title, children, action }: { title: string; children?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-dashed border-line-strong/40 bg-surface px-4 py-3.5 sm:flex-row sm:items-center">
      <span className="grid size-9 flex-none place-items-center rounded-full bg-surface-2 text-subtle">
        <IconInfo size={18} />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-[0.9375rem] font-medium">{title}</p>
        {children && <div className="mt-0.5 text-[0.8125rem] text-muted">{children}</div>}
      </div>
      {action && <div className="flex-none">{action}</div>}
    </div>
  );
}

export function SkeletonRows({ rows = 6, label = "Loading" }: { rows?: number; label?: string }) {
  return (
    <div role="status" aria-live="polite" className="flex flex-col gap-2">
      <span className="sr-only">{label}</span>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="skeleton h-[60px]" />
      ))}
    </div>
  );
}

export function SkeletonGrid({ cards = 8, label = "Loading" }: { cards?: number; label?: string }) {
  return (
    <div role="status" aria-live="polite" className="grid grid-cols-1 gap-2 sm:grid-cols-[repeat(auto-fill,minmax(15.5rem,1fr))]">
      <span className="sr-only">{label}</span>
      {Array.from({ length: cards }, (_, i) => (
        <div key={i} className="skeleton h-[118px] rounded-lg" />
      ))}
    </div>
  );
}

export function ForbiddenPanel({ backHref = "/" }: { backHref?: string }) {
  return (
    <div className="card mx-auto mt-6 flex max-w-md flex-col items-center px-8 py-8 text-center">
      <span className="grid size-14 place-items-center rounded-full bg-surface-2 text-muted ring-8 ring-[var(--surface-2)]/40">
        <IconLock size={24} />
      </span>
      <p className="eyebrow mt-4">No access</p>
      <h1 className="mt-1 text-[1.5rem] leading-tight">You don&apos;t have access to this page.</h1>
      <p className="mt-2 text-[0.875rem] text-muted">Your role cannot view this. Ask a doctor or the records office if you need it.</p>
      <Link href={backHref} className="btn btn-primary mt-5">
        Go back
      </Link>
    </div>
  );
}
