import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { login } from "./helpers";

// Quick check (fast path), the SMS one-time code (demo outbox) and scan-to-confirm on the identity check.
const FIXTURES = path.join(__dirname, "fixtures", "docscan");
const SHOTS = process.env.DOCSCAN_SHOTS;

test.describe.configure({ mode: "serial" });
test.setTimeout(180_000);

async function idByMrn(page: Page, q: string, mrn: string): Promise<string> {
  const res = await page.request.get(`/api/patients?q=${encodeURIComponent(q)}&limit=20`);
  expect(res.ok()).toBeTruthy();
  const hit = ((await res.json()) as { id: string; mrn: string }[]).find((p) => p.mrn === mrn);
  expect(hit, mrn).toBeTruthy();
  return hit!.id;
}

const stepTitle = (page: Page) => page.locator("form h2").first();

async function skipTo(page: Page, title: RegExp) {
  for (let i = 0; i < 8; i++) {
    await expect(stepTitle(page)).toBeVisible();
    const t = (await stepTitle(page).textContent()) ?? "";
    if (title.test(t)) return;
    await page.getByRole("button", { name: /Skip, use another check|Not sure/ }).first().click();
    await expect(stepTitle(page)).not.toHaveText(t, { timeout: 5000 });
  }
  throw new Error(`step ${title} not reached`);
}

/** Opens the Identity tab, passing the quick name and date of birth check first when the chart asks for it. */
async function openIdentityTab(page: Page, id: string) {
  await page.goto(`/patients/${id}/identity`);
  const needs = page.getByRole("heading", { name: "Identity needs" });
  const check = page.getByRole("heading", { name: "Check this is the right patient" });
  await expect(needs.or(check).first()).toBeVisible();
  if (await check.isVisible()) {
    await skipTo(page, /states name/);
    await page.getByLabel("Full name, as the patient says it").fill("Brian Otieno");
    await page.getByLabel("Date of birth, as the patient says it").fill("1997-04-20");
    await page.getByRole("button", { name: "Record answer" }).click();
    await expect(page.getByRole("heading", { name: "Identity confirmed" })).toBeVisible();
    await page.goto(`/patients/${id}/identity`);
    await expect(needs).toBeVisible();
  }
}

async function readCodeFromOutbox(page: Page): Promise<string> {
  await page.getByRole("button", { name: "Open SMS outbox (demo)" }).click();
  const dialog = page.getByRole("dialog", { name: "SMS outbox (demo)" });
  const first = dialog.getByRole("listitem").first();
  await expect(first).toContainText("check code is");
  const text = (await first.textContent()) ?? "";
  expect(text).toMatch(/Nanak One: your Guru Nanak Hospital check code is \d{6}\. It expires in 5 minutes\. Do not share it\./);
  await dialog.getByRole("button", { name: "Close", exact: true }).last().click();
  return /code is (\d{6})/.exec(text)![1];
}

test("quick check: a low-risk chart open passes with one SMS code read out by the patient", async ({ page }, info) => {
  const shot = SHOTS ? path.join(SHOTS, info.project.name === "phone" ? "360" : "1440") : undefined;
  if (shot) await page.setViewportSize(info.project.name === "phone" ? { width: 360, height: 780 } : { width: 1440, height: 900 });
  await login(page, "nurse");
  const id = await idByMrn(page, "Brian Otieno", "DEMO-000304");
  await page.goto(`/patients/${id}/verify?context=chart_open&entry=search`);
  await expect(page.getByText("Quick check (low risk)")).toBeVisible();
  await expect(page.getByText("Check 1 of 1")).toBeVisible();
  await expect(page.getByRole("button", { name: "Skip, use another check" })).toBeVisible();
  await skipTo(page, /SMS code/);
  await page.getByRole("button", { name: "Send code" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Code sent to the patient's phone on file" })).toContainText("****0008");
  const code = await readCodeFromOutbox(page);
  await page.getByLabel("Code, as read out").fill(code);
  if (shot) await page.screenshot({ path: path.join(shot, "10-sms-code-step.png") });
  await page.getByRole("button", { name: "Record answer" }).click();
  await expect(page.getByRole("heading", { name: "Identity confirmed" })).toBeVisible();
});

test("a wrong code fails the check; three wrong codes lock it so even the right code no longer works", async ({ page, baseURL }) => {
  await login(page, "nurse");
  const id = await idByMrn(page, "Samuel Kariuki Ndungu", "DEMO-000502");
  const headers = { Origin: baseURL!, "Content-Type": "application/json" };
  const sent = await page.request.post(`/api/patients/${id}/phone-code`, { headers: { Origin: baseURL! } });
  expect(sent.status()).toBe(201);
  const body = (await sent.json()) as { sentTo: string; recipient: string; demoOutbox: boolean };
  expect(body).toMatchObject({ sentTo: "****0051", recipient: "patient", demoOutbox: true });
  expect(JSON.stringify(body)).not.toMatch(/\d{6}/);
  const verify = (value: string) =>
    page.request.post(`/api/patients/${id}/verifications`, { headers, data: { context: "chart_open", entry: "search", steps: [{ method: "phone_code", value }] } });
  const outbox = (await (await page.request.get("/api/sms-outbox")).json()) as { messages: { body: string; toMasked: string }[] };
  const right = /code is (\d{6})/.exec(outbox.messages.find((m) => m.toMasked === "****0051")!.body)![1];
  const wrong = right === "000000" ? "111111" : "000000";
  for (let i = 0; i < 3; i++) {
    const r = await verify(wrong);
    expect(r.status()).toBe(422);
    expect(JSON.stringify(await r.json())).toContain('"outcome":"fail"');
  }
  const locked = await verify(right);
  expect(locked.status()).toBe(422);
  expect(JSON.stringify(await locked.json())).toContain('"outcome":"unavailable"');
});

test("high-risk context needs two checks and says why", async ({ page }) => {
  await login(page, "nurse");
  const id = await idByMrn(page, "Jane Wairimu Mwangi", "DEMO-000501");
  await page.goto(`/patients/${id}/verify?context=discharge&entry=search`);
  await expect(page.getByText("Two checks (high risk: discharge)")).toBeVisible();
  await expect(page.getByText("Check 2 of 2")).toBeVisible();
});

test("scan to confirm: an adult's national ID is read on this computer and compared on the server", async ({ page }, info) => {
  const shot = SHOTS ? path.join(SHOTS, info.project.name === "phone" ? "360" : "1440") : undefined;
  if (shot) await page.setViewportSize(info.project.name === "phone" ? { width: 360, height: 780 } : { width: 1440, height: 900 });
  await login(page, "nurse");
  const id = await idByMrn(page, "Mary Wanjiku Kamau", "DEMO-000401");
  await page.goto(`/patients/${id}/verify?context=chart_open&entry=search`);
  await expect(page.getByText(/Two checks \(high risk: similar name nearby\)/)).toBeVisible();
  await skipTo(page, /states name/);
  await page.getByLabel("Full name, as the patient says it").fill("Mary Wanjiku Kamau");
  await page.getByLabel("Date of birth, as the patient says it").fill("1990-05-12");
  await page.getByRole("button", { name: "Record answer" }).click();
  await skipTo(page, /ID document/);
  await page.getByRole("button", { name: "Scan the document" }).click();
  await page.getByText("National ID", { exact: true }).click();
  await page.getByText("Back, with the code lines", { exact: true }).click();
  await page.getByLabel("Upload a photo of the document").setInputFiles(path.join(FIXTURES, "id-back-DEMO-000401.png"));
  await page.getByRole("button", { name: "Read this document" }).click();
  await expect(page.getByRole("button", { name: "Use this number" })).toBeVisible({ timeout: 120_000 });
  if (shot) await page.screenshot({ path: path.join(shot, "11-scan-to-confirm.png") });
  await page.getByRole("button", { name: "Use this number" }).click();
  await expect(page.getByLabel(/Number on the document/)).toHaveValue(/^ID-?DEMO-?1101$/);
  await page.getByRole("button", { name: "Record answer" }).click();
  await expect(page.getByRole("heading", { name: "Identity confirmed" })).toBeVisible();
});

test("scan to confirm: a child's birth certificate with the guardian", async ({ page }) => {
  await login(page, "nurse");
  const id = await idByMrn(page, "Kevin Omondi", "DEMO-000407");
  await page.goto(`/patients/${id}/verify?context=chart_open&entry=search`);
  await skipTo(page, /Guardian/);
  await page.getByLabel(/Child's full name/).fill("Kevin Omondi");
  await page.getByLabel("Child's date of birth").fill("2019-08-14");
  await page.getByLabel("Guardian's own name").fill("Beatrice Achieng Omondi");
  await page.getByRole("button", { name: "Record answer" }).click();
  await skipTo(page, /ID document/);
  await page.getByRole("button", { name: "Scan the document" }).click();
  await page.getByLabel("Upload a photo of the document").setInputFiles(path.join(FIXTURES, "birth-certificate-DEMO-000407.png"));
  await page.getByRole("button", { name: "Read this document" }).click();
  await page.getByRole("button", { name: "Use this number" }).click({ timeout: 120_000 });
  await expect(page.getByLabel(/Number on the document/)).toHaveValue("9900407");
  await page.getByRole("button", { name: "Record answer" }).click();
  await expect(page.getByRole("heading", { name: "Identity confirmed" })).toBeVisible();
});

test("upload surfaces share one style: identity photo card and the import drop zone", async ({ page }, info) => {
  test.skip(!SHOTS, "screenshots only");
  const dir = path.join(SHOTS!, info.project.name === "phone" ? "360" : "1440");
  if (info.project.name !== "phone") await page.setViewportSize({ width: 1440, height: 900 });
  await login(page, "nurse");
  const id = await idByMrn(page, "Brian Otieno", "DEMO-000304");
  await openIdentityTab(page, id);
  const photo = page.getByRole("heading", { name: "Photo on file" });
  await expect(photo).toBeVisible();
  await expect(page.getByRole("button", { name: "Use the camera" })).toBeDisabled();
  await page.getByLabel(/agreed to the photo/).check();
  await expect(page.getByRole("button", { name: "Use the camera" })).toBeEnabled();
  await expect(page.getByText("Upload a photo", { exact: true })).toBeVisible();
  await photo.evaluate((el) => el.scrollIntoView({ block: "start" }));
  await page.evaluate(() => window.scrollBy(0, -80));
  await page.screenshot({ path: path.join(dir, "20-identity-photo-card.png") });
  await page.getByLabel(/agreed to the photo/).uncheck();

  await login(page, "admin", "/admin/import");
  await page.goto("/admin/import");
  await expect(page.getByRole("heading", { name: "Upload an export" })).toBeVisible();
  await expect(page.getByText(/Drop the JSON file here/)).toBeVisible();
  await page.screenshot({ path: path.join(dir, "21-import-drop-zone.png") });
});

test("visit pass by SMS: public page shows only the ticket and QR; typing the code at a desk finds the patient", async ({ page, baseURL, browser }) => {
  await login(page, "nurse");
  const patientId = await idByMrn(page, "Jane Wairimu Mwangi", "DEMO-000501");
  const list = (await (await page.request.get("/api/visits?status=active")).json()) as { visits: { id: string; patient: { id: string } }[] };
  let visitId = list.visits.find((v) => v.patient.id === patientId)?.id;
  if (!visitId) {
    const started = await page.request.post("/api/visits", { headers: { Origin: baseURL!, "Content-Type": "application/json" }, data: { patientId } });
    expect(started.status(), await started.text()).toBe(201);
    visitId = ((await started.json()) as { id?: string; visitId?: string }).id ?? ((await started.json()) as { visitId: string }).visitId;
  }
  const sent = await page.request.post(`/api/visits/${visitId}/pass`, { headers: { Origin: baseURL! } });
  expect(sent.status(), await sent.text()).toBe(201);
  const out = (await sent.json()) as { sentTo: string; ticketLabel: string };
  expect(out.sentTo).toBe("****0050");
  const outbox = (await (await page.request.get("/api/sms-outbox")).json()) as { messages: { body: string }[] };
  const msg = outbox.messages.find((m) => m.body.includes(`ticket ${out.ticketLabel}`))!.body;
  expect(msg).toMatch(/^Nanak One: your Guru Nanak Hospital visit pass, ticket [A-Z]\d{3,4}\. Show it at any desk: http\S+\/p\/NO1V\.\S+ \. Staff will still check who you are\.$/);
  const code = /\/p\/(NO1V\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)/.exec(msg)![1];

  const anon = await browser.newContext({ viewport: { width: 360, height: 780 } });
  const pub = await anon.newPage();
  await pub.goto(`${baseURL}/p/${code}`);
  await expect(pub.getByTestId("pass-ticket")).toHaveText(out.ticketLabel);
  await expect(pub.getByRole("img", { name: "Visit pass code" })).toBeVisible();
  await expect(pub.locator("body")).not.toContainText(/Jane|Mwangi|DEMO-000501/);
  if (SHOTS) await pub.screenshot({ path: path.join(SHOTS, "360", "30-visit-pass-public.png") });
  await pub.goto(`${baseURL}/p/${code.slice(0, -2)}AA`);
  await expect(pub.getByRole("heading", { name: "This pass is not valid" })).toBeVisible();
  await anon.close();

  await page.goto("/scan");
  await page.getByLabel(/typed wristband or visit pass code/).fill(code);
  await page.getByRole("button", { name: "Find" }).click();
  await page.waitForURL(new RegExp(`/patients/${patientId}/verify`));
  await expect(page.getByText("Quick check (low risk)")).toBeVisible();
});

test("prefers no photo: no photo or face check is offered, the photo card says so, and consent can undo it", async ({ page }) => {
  await login(page, "nurse");
  const id = await idByMrn(page, "Brian Otieno", "DEMO-000304");
  await page.waitForLoadState("networkidle");
  await openIdentityTab(page, id);
  await page.getByRole("checkbox", { name: "Prefers no photo" }).check();
  await page.getByLabel("Reason (optional)").selectOption("religious_or_cultural");
  await page.getByRole("button", { name: "Save identity needs" }).click();
  await expect(page.getByText("Patient prefers no photo: not offered.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Use the camera" })).toHaveCount(0);
  const plan = (await (await page.request.get(`/api/patients/${id}/id-plan?context=chart_open`)).json()) as { methods: { method: string }[]; notes: string[] };
  expect(plan.methods.map((m) => m.method)).not.toContain("photo_compare");
  expect(plan.methods.map((m) => m.method)).not.toContain("biometric");
  expect(plan.notes.join(" ")).toMatch(/same sex/);
  if (SHOTS) {
    await page.getByRole("heading", { name: "Photo on file" }).evaluate((el) => el.scrollIntoView({ block: "start" }));
    await page.screenshot({ path: path.join(SHOTS, "1440", "22-prefers-no-photo.png") });
  }
  await page.getByRole("button", { name: "The patient now agrees to a photo" }).click();
  await page.getByRole("button", { name: "Yes, the patient agrees" }).click();
  await expect(page.getByRole("button", { name: "Use the camera" })).toBeVisible();
  await expect(page.getByRole("checkbox", { name: "Prefers no photo" })).not.toBeChecked();
});
