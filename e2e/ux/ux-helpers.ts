import { expect, type Page } from "@playwright/test";

export const OUT = process.env.UX_OUT ?? "../ops/qa/ux";

export type UxRole = "nurse" | "nurse2" | "doctor" | "clerk" | "lab" | "admin" | "auditor";

export async function demoLogin(page: Page, role: UxRole) {
  const base = new URL(page.url().startsWith("http") ? page.url() : (process.env.E2E_BASE_URL ?? "http://localhost:3000")).origin;
  await page.context().clearCookies();
  const res = await page.request.post("/api/auth/demo-login", { data: { role }, headers: { origin: base } });
  expect(res.ok(), `demo-login ${role}: ${res.status()}`).toBeTruthy();
}

export async function findPatient(page: Page, q: string, mrn: string): Promise<string> {
  const res = await page.request.get(`/api/patients?q=${encodeURIComponent(q)}&limit=20`);
  expect(res.ok()).toBeTruthy();
  const hit = ((await res.json()) as { id: string; mrn: string }[]).find((p) => p.mrn === mrn);
  expect(hit, `${q} ${mrn}`).toBeTruthy();
  return hit!.id;
}
