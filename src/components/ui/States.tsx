import Link from "next/link";
import { IconInfo, IconLock } from "@/components/icons";

export function EmptyState({ title, children, action }: { title: string; children?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center rounded-lg border border-dashed border-line-strong/40 bg-surface px-6 py-12 text-center">
      <span className="grid size-11 place-items-center rounded-full bg-surface-2 text-subtle">
        <IconInfo size={20} />
      </span>
      <p className="mt-3 text-[0.9375rem] font-medium">{title}</p>
      {children && <div className="mt-1 max-w-md text-[0.8125rem] text-muted">{children}</div>}
      {action && <div className="mt-4">{action}</div>}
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
    <div className="card mx-auto mt-10 flex max-w-md flex-col items-center px-8 py-10 text-center">
      <span className="grid size-14 place-items-center rounded-full bg-surface-2 text-muted ring-8 ring-[var(--surface-2)]/40">
        <IconLock size={24} />
      </span>
      <p className="eyebrow mt-5">No access</p>
      <h1 className="mt-1 text-[1.5rem] leading-tight">You don&apos;t have access to this page.</h1>
      <p className="mt-2 text-[0.875rem] text-muted">Your role cannot view this. Ask a doctor or the records office if you need it.</p>
      <Link href={backHref} className="btn btn-primary mt-6">
        Go back
      </Link>
    </div>
  );
}
