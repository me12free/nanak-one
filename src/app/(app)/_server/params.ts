import { VerifContext, VerifEntry } from "@/lib/contracts";

export type SP = Record<string, string | string[] | undefined>;

export function one(sp: SP, key: string): string | undefined {
  const v = sp[key];
  return Array.isArray(v) ? v[0] : v;
}

export function safePath(v: string | undefined, fallback: string): string {
  if (!v || !v.startsWith("/") || v.startsWith("//") || v.includes("\\")) return fallback;
  return v;
}

export function parseContext(v: string | undefined): VerifContext {
  const r = VerifContext.safeParse(v);
  return r.success ? r.data : "chart_open";
}

export function parseEntry(v: string | undefined): VerifEntry {
  const r = VerifEntry.safeParse(v);
  return r.success ? r.data : "search";
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function uuidOrUndefined(v: string | undefined): string | undefined {
  return v && UUID.test(v) ? v : undefined;
}
