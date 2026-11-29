import fs from "node:fs";
import path from "node:path";
import { expect, type Page } from "@playwright/test";

export type DemoRole = "nurse" | "nurse2" | "doctor" | "clerk" | "lab" | "admin" | "auditor";

export function password(): string {
  const p = process.env.E2E_PASSWORD ?? process.env.SEED_USER_PASSWORD;
  if (!p) throw new Error("Set E2E_PASSWORD (or run with node --env-file=.env so SEED_USER_PASSWORD is set)");
  return p;
}

// Parallel runs against the same server must not share saved sessions, so a run can point this elsewhere.
const AUTH_DIR = process.env.E2E_AUTH_DIR ?? path.join(__dirname, ".auth");

// Sign-in is rate limited per user, so each role signs in once per run and reuses its session cookie.
export async function login(page: Page, role: DemoRole, next = "/") {
  const file = path.join(AUTH_DIR, `${role}.json`);
  if (fs.existsSync(file)) {
    await page.context().addCookies(JSON.parse(fs.readFileSync(file, "utf8")));
    await page.goto(next);
    if (!new URL(page.url()).pathname.startsWith("/login")) return;
    await page.context().clearCookies();
  }
  await page.goto(`/login?next=${encodeURIComponent(next)}`);
  await page.getByLabel("Staff ID").fill(`${role}.demo`);
  await page.getByLabel("Password", { exact: true }).fill(password());
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
  fs.mkdirSync(AUTH_DIR, { recursive: true });
  const cookies = (await page.context().cookies()).filter((c) => c.name.endsWith("rr_session"));
  fs.writeFileSync(file, JSON.stringify(cookies), { mode: 0o600 });
}

export async function openWard(page: Page, wardName: RegExp | string) {
  await page.goto("/wards");
  await page.getByRole("link", { name: wardName }).first().click();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
}

type Who = { name: string; dob: string; nationalId?: string; phone?: string };

/** Answers each step the plan offers until the check ends; returns how it ended. */
export async function answerIdentityChecks(page: Page, who: Who): Promise<"confirmed" | "mismatch"> {
  const confirmed = page.getByRole("heading", { name: /Identity confirmed|Check overridden/ });
  const mismatch = page.getByRole("alert").filter({ hasText: /don't match/ });
  for (let i = 0; i < 6; i++) {
    const title = page.locator("form h2").first();
    await expect(confirmed.or(mismatch).or(title).first()).toBeVisible();
    if (await confirmed.isVisible()) return "confirmed";
    if (await mismatch.isVisible()) return "mismatch";
    const t = (await title.textContent()) ?? "";
    if (/states name/i.test(t)) {
      await page.getByLabel("Full name, as the patient says it").fill(who.name);
      await page.getByLabel("Date of birth, as the patient says it").fill(who.dob);
      await page.getByRole("button", { name: "Record answer" }).click();
    } else if (/photo/i.test(t)) {
      await page.getByRole("button", { name: "Same person" }).click();
    } else if (/ID document/i.test(t) && who.nationalId) {
      await page.getByLabel("Number on the document").fill(who.nationalId);
      await page.getByRole("button", { name: "Record answer" }).click();
    } else if (/SMS code/i.test(t)) {
      await page.getByRole("button", { name: "Skip, use another check" }).click();
    } else if (/Phone/i.test(t) && who.phone) {
      await page.getByLabel("Phone number, as said").fill(who.phone);
      await page.getByRole("button", { name: "Record answer" }).click();
    } else if (/Second staff/i.test(t)) {
      await page.getByLabel("Colleague's staff ID").fill("nurse2.demo");
      await page.getByLabel("Colleague's password").fill(password());
      await page.getByLabel(/I am the colleague/).check();
      await page.getByRole("button", { name: "Record answer" }).click();
    } else {
      await page.getByRole("button", { name: /Skip, use another check|Can't do this check|Continue|Not sure/ }).first().click();
    }
    await expect(title.filter({ hasText: t })).toHaveCount(0, { timeout: 5000 }).catch(() => undefined);
  }
  await expect(confirmed.or(mismatch).first()).toBeVisible();
  return (await confirmed.isVisible()) ? "confirmed" : "mismatch";
}

/** Completes the adaptive identity check using the patient's real details, whatever order the plan offers. */
export async function passIdentityCheck(page: Page, who: Who) {
  expect(await answerIdentityChecks(page, who)).toBe("confirmed");
}
