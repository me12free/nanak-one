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
  { href: "/queues", label: "Call patients", short: "Queue", icon: "queue", needs: "queue.call", match: ["/queues"] },
  { href: "/flags", label: "Flags", short: "Flags", icon: "flag", needs: "flag.view", match: ["/flags"] },
  { href: "/links", label: "Review queue", short: "Review", icon: "link", needs: "link.decide", match: ["/links"] },
  { href: "/duplicates", label: "Duplicates", short: "Duplicates", icon: "copy", needs: "duplicate.decide", match: ["/duplicates"] },
  { href: "/review", label: "Overrides", short: "Overrides", icon: "shield", needs: "watchdog.review", match: ["/review"] },
  { href: "/audit", label: "Audit log", short: "Audit", icon: "history", needs: "audit.view", match: ["/audit"] },
  { href: "/impact", label: "Safety impact", short: "Impact", icon: "chart", needs: "impact.view", match: ["/impact"] },
  { href: "/admin/users", label: "Users", short: "Users", icon: "users", needs: "users.manage", match: ["/admin/users"] },
  { href: "/admin/import", label: "Import", short: "Import", icon: "upload", needs: "import.run", match: ["/admin/import"] },
];

const ROLE_ORDER: Record<string, string[]> = {
  records_clerk: ["/links", "/register", "/duplicates", "/search", "/scan", "/queues", "/wards", "/flags", "/impact", "/admin/import"],
  doctor: ["/wards", "/scan", "/search", "/flags", "/links", "/duplicates", "/review", "/impact"],
  admin: ["/impact", "/audit", "/admin/users", "/admin/import"],
  auditor: ["/impact", "/review", "/audit"],
};

export function navFor(permissions: readonly string[], role?: string): NavItem[] {
  const items = NAV_ITEMS.filter((i) => permissions.includes(i.needs) && (!i.roles || (role !== undefined && i.roles.includes(role))));
  const order = role ? ROLE_ORDER[role] : undefined;
  if (!order) return items;
  const rank = (h: string) => {
    const i = order.indexOf(h);
    return i < 0 ? 99 : i;
  };
  return [...items].sort((a, b) => rank(a.href) - rank(b.href));
}

export type NavGroup = "Ward" | "Front desk" | "Records" | "Safety" | "Admin";

const GROUP_OF: Record<string, NavGroup> = {
  "/wards": "Ward",
  "/scan": "Ward",
  "/search": "Ward",
  "/register": "Front desk",
  "/queues": "Front desk",
  "/links": "Records",
  "/duplicates": "Records",
  "/flags": "Safety",
  "/review": "Safety",
  "/impact": "Safety",
  "/audit": "Admin",
  "/admin/users": "Admin",
  "/admin/import": "Admin",
};

const GROUP_ORDER: Record<string, NavGroup[]> = {
  records_clerk: ["Records", "Front desk", "Ward", "Safety", "Admin"],
  admin: ["Safety", "Admin"],
  auditor: ["Safety", "Admin"],
};
const DEFAULT_GROUPS: NavGroup[] = ["Ward", "Front desk", "Safety", "Records", "Admin"];

export function groupOf(href: string): NavGroup {
  return GROUP_OF[href] ?? "Admin";
}

export function groupedNav(items: NavItem[], role?: string): { group: NavGroup; items: NavItem[] }[] {
  const order = (role && GROUP_ORDER[role]) || DEFAULT_GROUPS;
  return order
    .map((group) => ({ group, items: items.filter((i) => (GROUP_OF[i.href] ?? "Admin") === group) }))
    .filter((g) => g.items.length > 0);
}

export function homeFor(permissions: readonly string[]): string {
  return navFor(permissions)[0]?.href ?? "/forbidden";
}

export function homeForRole(role: string, permissions: readonly string[]): string {
  if (role === "records_clerk" && permissions.includes("link.decide")) return "/links";
  if (role === "lab" && permissions.includes("patient.search")) return "/scan";
  return homeFor(permissions);
}
