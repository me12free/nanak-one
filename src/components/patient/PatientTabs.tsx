import Link from "next/link";

export type PatientTab = "profile" | "summary" | "journey" | "notes" | "records" | "orders" | "identity";

export function PatientTabs({
  patientId,
  active,
  show,
  recordCount,
  dueCount,
}: {
  patientId: string;
  active: PatientTab;
  show: Record<PatientTab, boolean>;
  recordCount?: number;
  dueCount?: number;
}) {
  const tabs: { key: PatientTab; label: string; href: string; count?: number }[] = [
    { key: "profile", label: "Profile", href: `/patients/${patientId}/profile` },
    { key: "summary", label: "Summary", href: `/patients/${patientId}` },
    { key: "journey", label: "Journey", href: `/patients/${patientId}/journey` },
    { key: "notes", label: "Notes", href: `/patients/${patientId}/notes` },
    { key: "records", label: "Records", href: `/patients/${patientId}/records`, count: recordCount },
    { key: "orders", label: "Orders", href: `/patients/${patientId}/orders`, count: dueCount },
    { key: "identity", label: "Identity", href: `/patients/${patientId}/identity` },
  ];
  return (
    <nav aria-label="Patient sections" className="-mx-4 overflow-x-auto px-4 md:mx-0 md:px-0">
      <ul className="flex min-w-max gap-1 border-b border-line">
        {tabs
          .filter((t) => show[t.key])
          .map((t) => {
            const on = t.key === active;
            return (
              <li key={t.key}>
                <Link
                  href={t.href}
                  aria-current={on ? "page" : undefined}
                  className={`relative flex min-h-11 items-center gap-1.5 rounded-t-md px-3 text-[0.875rem] font-medium transition-colors duration-150 ${on ? "text-primary" : "text-muted hover:bg-surface-2/60 hover:text-text"}`}
                >
                  {t.label}
                  {typeof t.count === "number" && <span className={`tabular rounded-full px-1.5 text-[0.6875rem] leading-[18px] ${on ? "bg-primary-tint text-primary" : "bg-surface-3 text-muted"}`}>{t.count}</span>}
                  {on && <span aria-hidden="true" className="absolute inset-x-2 -bottom-px h-[2px] rounded-t bg-primary" />}
                </Link>
              </li>
            );
          })}
      </ul>
    </nav>
  );
}
