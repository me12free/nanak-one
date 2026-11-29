import type { Action } from "@/lib/contracts/enums";

export type NavIcon = "user" | "bed" | "scan" | "search" | "link" | "shield" | "history" | "users" | "upload" | "queue" | "flag" | "copy" | "chart";

export interface NavItem {
  href: string;
  label: string;
  short: string;
  icon: NavIcon;
  needs: Action;
  match: string[];
  roles?: string[];
}

export const NAV_ITEMS: NavItem[] = [
  { href: "/wards", label: "Ward board", short: "Ward", icon: "bed", needs: "ward.view", match: ["/wards", "/patients", "/orders"] },
  { href: "/register", label: "Register", short: "Register", icon: "user", needs: "patient.search", match: ["/register"], roles: ["records_clerk"] },
  { href: "/scan", label: "Find patient", short: "Find", icon: "search", needs: "patient.search", match: ["/scan", "/w/", "/search"] },
  { href: "/queues", label: "Outpatient queue", short: "Queue", icon: "queue", needs: "queue.call", match: ["/queues"] },
  { href: "/visits", label: "Visit tracker", short: "Visits", icon: "history", needs: "visit.view", match: ["/visits"] },
  { href: "/flags", label: "Flags", short: "Flags", icon: "flag", needs: "flag.view", match: ["/flags"] },
  { href: "/links", label: "Review queue", short: "Review", icon: "link", needs: "link.decide", match: ["/links"] },
  { href: "/duplicates", label: "Duplicates", short: "Duplicates", icon: "copy", needs: "duplicate.decide", match: ["/duplicates"] },
  { href: "/review", label: "Overrides", short: "Overrides", icon: "shield", needs: "watchdog.review", match: ["/review"] },
  { href: "/audit", label: "Audit log", short: "Audit", icon: "history", needs: "audit.view", match: ["/audit"] },
  { href: "/impact", label: "Safety impact", short: "Impact", icon: "chart", needs: "impact.view", match: ["/impact"] },
  { href: "/monitoring", label: "Monitoring and insights", short: "Monitor", icon: "chart", needs: "monitoring.view", match: ["/monitoring"] },
  { href: "/admin/users", label: "Users", short: "Users", icon: "users", needs: "users.manage", match: ["/admin/users"] },
  { href: "/admin/import", label: "Import", short: "Import", icon: "upload", needs: "import.run", match: ["/admin/import"] },
];

// Sidebar per role follows the patient journey (arrival, care, records, safety, insights) and each role's priorities.
type Layout = { group: NavGroup; hrefs: string[] }[];

export type NavGroup = "Arrival" | "Patients" | "Records" | "Safety" | "Insights" | "Assurance" | "Admin";

const ROLE_LAYOUT: Record<string, Layout> = {
  records_clerk: [
    { group: "Arrival", hrefs: ["/register", "/queues", "/visits", "/scan"] },
    { group: "Records", hrefs: ["/links", "/duplicates"] },
    { group: "Patients", hrefs: ["/wards"] },
    { group: "Safety", hrefs: ["/flags"] },
    { group: "Insights", hrefs: ["/monitoring", "/impact"] },
    { group: "Admin", hrefs: ["/admin/import"] },
  ],
  nurse: [
    { group: "Arrival", hrefs: ["/queues", "/visits", "/scan"] },
    { group: "Patients", hrefs: ["/wards"] },
    { group: "Safety", hrefs: ["/flags"] },
  ],
  doctor: [
    { group: "Patients", hrefs: ["/wards", "/scan"] },
    { group: "Arrival", hrefs: ["/queues", "/visits"] },
    { group: "Safety", hrefs: ["/flags", "/review"] },
    { group: "Records", hrefs: ["/links", "/duplicates"] },
    { group: "Insights", hrefs: ["/monitoring", "/impact"] },
  ],
  lab: [
    { group: "Patients", hrefs: ["/scan"] },
    { group: "Arrival", hrefs: ["/queues", "/visits"] },
    { group: "Safety", hrefs: ["/flags"] },
  ],
  pharmacist: [
    { group: "Arrival", hrefs: ["/queues", "/visits"] },
    { group: "Patients", hrefs: ["/scan"] },
    { group: "Safety", hrefs: ["/flags"] },
  ],
  auditor: [
    { group: "Insights", hrefs: ["/monitoring", "/impact", "/visits"] },
    { group: "Assurance", hrefs: ["/review", "/audit"] },
  ],
  admin: [
    { group: "Insights", hrefs: ["/impact", "/monitoring"] },
    { group: "Admin", hrefs: ["/admin/users", "/admin/import", "/audit"] },
  ],
};

const DEFAULT_LAYOUT: Layout = [
  { group: "Arrival", hrefs: ["/register", "/queues", "/visits", "/scan"] },
  { group: "Patients", hrefs: ["/wards"] },
  { group: "Records", hrefs: ["/links", "/duplicates"] },
  { group: "Safety", hrefs: ["/flags", "/review"] },
  { group: "Insights", hrefs: ["/monitoring", "/impact"] },
  { group: "Admin", hrefs: ["/audit", "/admin/users", "/admin/import"] },
];

function layoutFor(role?: string): Layout {
  return (role && ROLE_LAYOUT[role]) || DEFAULT_LAYOUT;
}

export function navFor(permissions: readonly string[], role?: string): NavItem[] {
  const allowed = NAV_ITEMS.filter((i) => permissions.includes(i.needs) && (!i.roles || (role !== undefined && i.roles.includes(role))));
  const order = layoutFor(role).flatMap((g) => g.hrefs);
  const rank = (h: string) => {
    const i = order.indexOf(h);
    return i < 0 ? 99 : i;
  };
  return [...allowed].sort((a, b) => rank(a.href) - rank(b.href));
}

export function groupOf(href: string, role?: string): NavGroup {
  return layoutFor(role).find((g) => g.hrefs.includes(href))?.group ?? "Admin";
}

export function groupedNav(items: NavItem[], role?: string): { group: NavGroup; items: NavItem[] }[] {
  const layout = layoutFor(role);
  const placed = new Set(layout.flatMap((g) => g.hrefs));
  const groups = layout
    .map(({ group, hrefs }) => ({ group, items: hrefs.map((h) => items.find((i) => i.href === h)).filter((i): i is NavItem => !!i) }))
    .filter((g) => g.items.length > 0);
  const rest = items.filter((i) => !placed.has(i.href));
  if (rest.length) groups.push({ group: "Admin", items: rest });
  return groups;
}

export function homeFor(permissions: readonly string[], role?: string): string {
  return navFor(permissions, role)[0]?.href ?? "/forbidden";
}

export function homeForRole(role: string, permissions: readonly string[]): string {
  return homeFor(permissions, role);
}
