import "server-only";
import { requirePageSession } from "@/lib/auth/page";
import type { Session } from "@/lib/auth/types";

export { HttpError } from "@/lib/http/errors";

export async function getSession(): Promise<Session> {
  return requirePageSession();
}
