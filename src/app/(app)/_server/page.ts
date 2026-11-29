import "server-only";
import { notFound, redirect } from "next/navigation";
import type { Action } from "@/lib/contracts";
import { can, permissionsFor } from "@/lib/contracts";
import type { Session } from "@/lib/auth/types";
import { env } from "@/lib/env";
import { getSession, HttpError } from "./auth-bridge";

export interface PageUser {
  session: Session;
  permissions: Action[];
}

export async function requireUser(): Promise<PageUser> {
  const session = await getSession();
  return { session, permissions: permissionsFor(session.role) };
}

export async function requirePermission(...anyOf: Action[]): Promise<PageUser> {
  const user = await requireUser();
  // A page outside this role's work goes to the role's own home instead of a dead end.
  if (!anyOf.some((a) => can(user.session.role, a))) redirect("/");
  return user;
}

export type Loaded<T> = { ok: true; data: T } | { ok: false; status: number; code: string; message: string };

export async function load<T>(fn: () => Promise<T>): Promise<Loaded<T>> {
  try {
    return { ok: true, data: await fn() };
  } catch (e) {
    if (e instanceof HttpError) {
      if (e.status === 401) redirect("/login?expired=1");
      if (e.status === 404) notFound();
      return { ok: false, status: e.status, code: e.code, message: e.message };
    }
    throw e;
  }
}

export function aiOn(): boolean {
  try {
    return env().aiEnabled;
  } catch {
    return false;
  }
}
