import { Crumbs, type Crumb } from "./Crumbs";

export function PageHeader({
  title,
  eyebrow,
  children,
  actions,
  crumbs,
  meta,
}: {
  title: React.ReactNode;
  eyebrow?: React.ReactNode;
  children?: React.ReactNode;
  actions?: React.ReactNode;
  crumbs?: Crumb[] | false;
  meta?: React.ReactNode;
}) {
  return (
    <header className="mb-5 flex flex-col gap-3 border-b border-line pb-4 md:flex-row md:items-end md:justify-between md:gap-6">
      <div className="min-w-0">
        {crumbs !== false && <Crumbs items={crumbs || undefined} />}
        {eyebrow && <p className="eyebrow mb-0.5">{eyebrow}</p>}
        <h1 className="text-[1.375rem] font-semibold leading-tight tracking-tight md:text-[1.5rem]">{title}</h1>
        {children && <div className="mt-1 max-w-[72ch] text-[0.875rem] text-muted">{children}</div>}
        {meta && <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[0.8125rem] text-muted">{meta}</div>}
      </div>
      {actions && <div className="flex flex-none flex-wrap gap-2">{actions}</div>}
    </header>
  );
}
