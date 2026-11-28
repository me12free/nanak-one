"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { IconChevronRight } from "@/components/icons";
import { NAV_ITEMS, groupOf } from "@/components/shell/nav";

export interface Crumb {
  label: string;
  href?: string;
}

export function Crumbs({ items }: { items?: Crumb[] }) {
  const pathname = usePathname();
  let trail = items;
  if (!trail) {
    const hit = NAV_ITEMS.find((i) => i.match.some((m) => pathname === m || pathname.startsWith(`${m}/`)));
    trail = hit ? [{ label: groupOf(hit.href) }, { label: hit.label, href: pathname === hit.href ? undefined : hit.href }] : [];
  }
  if (trail.length === 0) return null;
  return (
    <nav aria-label="Breadcrumb" className="mb-1.5">
      <ol className="flex flex-wrap items-center gap-1 text-[0.75rem] text-subtle">
        {trail.map((c, i) => (
          <li key={`${c.label}-${i}`} className="flex items-center gap-1">
            {i > 0 && <IconChevronRight size={12} className="text-line-strong" />}
            {c.href ? (
              <Link href={c.href} className="rounded-sm hover:text-text hover:underline hover:underline-offset-2">
                {c.label}
              </Link>
            ) : (
              <span aria-current={i === trail.length - 1 ? "page" : undefined}>{c.label}</span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}
