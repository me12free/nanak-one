import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { login, passIdentityCheck } from "../helpers";
import fs from "node:fs";
import { GOLDEN, MARY, MOHAMMED_AHMED, clickForResponse, findOrder, findPatient, openChart, settled } from "../journey/support";

// Records the shareable end-to-end demo: run with --project=desktop and the video option on.
test.use({ viewport: { width: 1440, height: 900 }, video: { mode: "on", size: { width: 1440, height: 900 } }, colorScheme: "light" });
test.setTimeout(15 * 60_000);

const FIX = path.join(__dirname, "..", "fixtures", "docscan");

async function overlay(page: Page) {
  await page.addInitScript(() => {
    const draw = () => {
      const t = sessionStorage.getItem("demo_caption");
      document.getElementById("demo-cap")?.remove();
      if (!t || !document.body) return;
      const el = document.createElement("div");
      el.id = "demo-cap";
      el.textContent = t;
      el.setAttribute("style", "position:fixed;left:50%;bottom:28px;transform:translateX(-50%);z-index:2147483647;max-width:1100px;padding:14px 26px;border-radius:12px;background:#012758;color:#fff;font:600 22px/1.35 Roboto,system-ui,sans-serif;box-shadow:0 10px 30px rgba(0,0,0,.25);border-left:6px solid #FBD007;pointer-events:none");
      document.body.appendChild(el);
    };
    try { sessionStorage.setItem("rr_shift_pledge", "1"); } catch {}
    document.addEventListener("DOMContentLoaded", draw);
    (window as unknown as { __drawCap: () => void }).__drawCap = draw;
  });
}

async function cap(page: Page, text: string, hold = 3500) {
  await page.evaluate((t) => {
    sessionStorage.setItem("demo_caption", t);
    (window as unknown as { __drawCap?: () => void }).__drawCap?.();
  }, text).catch(() => undefined);
  await page.waitForTimeout(hold);
}

async function card(page: Page, title: string, sub: string, hold = 5000) {
  await page.evaluate(([t, s]) => {
    document.getElementById("demo-card")?.remove();
    const el = document.createElement("div");
    el.id = "demo-card";
    el.setAttribute("style", "position:fixed;inset:0;z-index:2147483647;background:#012758;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:18px;font-family:Roboto,system-ui,sans-serif");
    el.innerHTML = `<div style="color:#fff;font-size:64px;font-weight:700">${t}</div><div style="color:#FBD007;font-size:30px;font-weight:600">${s}</div><div style="color:#8FA6FF;font-size:20px">for Guru Nanak Ramgarhia Sikh Hospital</div>`;
    document.body.appendChild(el);
  }, [title, sub]);
  await page.waitForTimeout(hold);
  await page.evaluate(() => document.getElementById("demo-card")?.remove());
}

async function go(page: Page, url: string) {
  for (let i = 0; i < 5; i++) {
    await page.waitForLoadState("networkidle").catch(() => undefined);
    try {
      await page.goto(url, { waitUntil: "load" });
      await page.waitForLoadState("networkidle").catch(() => undefined);
      return;
    } catch {
      await page.waitForTimeout(1200);
    }
  }
  await page.goto(url);
}

async function scene(name: string, fn: () => Promise<void>) {
  try {
    await fn();
  } catch (e) {
    fs.appendFileSync(process.env.DEMO_VIDEO_LOG ?? "demo-video.log", `scene skipped: ${name}: ${String(e).slice(0, 400)}\n`);
  }
}

test("Nanak One end-to-end demo", async ({ page }) => {
  await overlay(page);
  await go(page, "/login");
  await card(page, "Nanak One", "One patient. One record. Every step.");
  await cap(page, "Staff sign in. Demo roles follow the patient journey.", 3000);

  await scene("registration", async () => {
    await page.getByRole("button", { name: /Records clerk/ }).click();
    await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 60_000 });
    await go(page, "/register");
    await cap(page, "1. Registration: type the details or scan any document", 2500);
    await expect(async () => {
      await page.getByRole("button", { name: "Scan a document" }).click();
      await expect(page.getByRole("heading", { name: "Scan a document" })).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: 30_000 });
    await page.getByText("National ID", { exact: true }).click();
    await page.getByText("Back, with the code lines", { exact: true }).click().catch(() => undefined);
    await page.getByLabel("Upload a photo of the document").setInputFiles(path.join(FIX, "id-back-DEMO-000401.png"));
    await page.getByRole("button", { name: "Read this document" }).click();
    await expect(page.getByRole("button", { name: "Start again" })).toBeVisible({ timeout: 120_000 });
    await cap(page, "Read on this computer. Check digits verify the details. Nothing is uploaded.", 4000);
    await page.getByRole("button", { name: "Use these details" }).click();
    await page.getByRole("button", { name: "Search before creating" }).click();
    await expect(page.getByLabel("Possible existing patients")).toBeVisible({ timeout: 30_000 });
    await cap(page, "Search before creating finds her existing file. No duplicate is opened.", 5000);
  });

  await scene("registration typed", async () => {
    if (await page.getByLabel("Possible existing patients").isVisible().catch(() => false)) return;
    await login(page, "clerk", "/register");
    await go(page, "/register");
    await page.waitForLoadState("networkidle");
    await cap(page, "1. Registration: the clerk types what the patient says", 2500);
    await page.getByLabel("Given name").fill("Wanjiku");
    await page.getByLabel("Family name").fill("Mary");
    await page.getByRole("radio", { name: "Female" }).check();
    await page.getByLabel("Date of birth", { exact: true }).fill(MARY.dob);
    await clickForResponse(page, () => page.getByRole("button", { name: "Search before creating" }).click(), /\/api\/registrations\/check/);
    await cap(page, "Search before creating finds her existing file under another spelling. No duplicate.", 5000);
  });

  await scene("queue", async () => {
    await login(page, "nurse", "/queues");
    await go(page, "/queues");
    await settled(page);
    await cap(page, "2. Outpatient queue: one ticket follows the patient through every stage", 3500);
    const call = page.getByRole("button", { name: /^Call next/ }).first();
    if (await call.isEnabled().catch(() => false)) await call.click();
    await page.waitForTimeout(1500);
    await cap(page, "Staff see photo, name and age. Similar names are flagged. Called by ticket and room.", 5000);
  });

  await scene("display", async () => {
    await go(page, "/display/OPD");
    await cap(page, "The waiting room shows ticket and room only, in English and Kiswahili", 5000);
  });

  await scene("ward board", async () => {
    await go(page, "/");
    await settled(page);
    await cap(page, "3. Ward board: Mohammed Ahmed and Mohamed Ahmed on the same ward", 5000);
  });

  await scene("identity and guard", async () => {
    const p = await findPatient(page, MOHAMMED_AHMED.name, MOHAMMED_AHMED.displayName);
    const orderId = await findOrder(page, p.id, "INSULIN_SOLUBLE");
    await go(page, `/orders/${orderId}/act`);
    await settled(page);
    await cap(page, "4. Before giving insulin, the nurse must confirm who is in bed 3", 3500);
    await page.getByRole("region", { name: /Or check the patient on the order/ }).getByRole("button").click();
    await expect(page).toHaveURL(/\/verify\?/);
    await settled(page);
    await cap(page, "The check is chosen for this patient. The name stays hidden until confirmed.", 4000);
    await passIdentityCheck(page, MOHAMMED_AHMED);
    await page.waitForTimeout(1200);
    await page.getByRole("status").filter({ hasText: /Identity confirmed/ }).getByRole("link").click();
    await expect(page.getByRole("heading", { level: 2, name: "Possible wrong patient" })).toBeVisible({ timeout: 30_000 });
    await cap(page, "5. Insulin for bed 3 is blocked: it fits Mohamed Ahmed in bed 9, the patient with diabetes", 7000);
  });

  await scene("profile", async () => {
    await login(page, "doctor", "/");
    const p = await findPatient(page, GOLDEN.name, GOLDEN.displayName);
    await openChart(page, p.id, GOLDEN, "/profile");
    await settled(page);
    await cap(page, "6. One record: allergy banner, trends and identity history, every item linked to its source", 5000);
    await page.mouse.wheel(0, 600);
    await page.waitForTimeout(2500);
  });

  await scene("flags", async () => {
    await go(page, "/flags");
    await settled(page);
    await cap(page, "7. Records that disagree across triage, lab and pharmacy are flagged for staff", 5000);
  });

  await scene("visits", async () => {
    await go(page, "/visits");
    await settled(page);
    await cap(page, "8. Visit tracker: time in each stage, missed and recalled tickets, bottlenecks", 5000);
  });

  await scene("monitoring", async () => {
    await go(page, "/monitoring");
    await settled(page);
    await cap(page, "9. Monitoring shows where errors happen and the one change to make", 5000);
    for (let i = 0; i < 4; i++) {
      await page.mouse.wheel(0, 700);
      await page.waitForTimeout(1600);
    }
    await cap(page, "Exports to PDF for the quality committee. No staff names.", 3500);
  });

  await card(page, "Nanak One", "Right patient. Right record. Every step.", 5000);
});
