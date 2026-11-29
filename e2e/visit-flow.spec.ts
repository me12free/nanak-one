import fs from "node:fs";
import path from "node:path";
import { expect as baseExpect, test, type Page } from "@playwright/test";
import { login, passIdentityCheck, type DemoRole } from "./helpers";

// One outpatient through every stage with the real role at each desk, plus the desk edge cases.
// Run alone: npx playwright test e2e/visit-flow.spec.ts --project=desktop --workers=1
// The dev server compiles each route on first use, so the first call of every action can take a while.
const expect = baseExpect.configure({ timeout: 45_000 });
const SHOTS = process.env.QUEUE_SHOTS ?? path.join(__dirname, "..", "..", "ops", "qa", "queue");

test.use({ viewport: { width: 1440, height: 900 }, colorScheme: "light", reducedMotion: "reduce" });
test.describe.configure({ mode: "serial", timeout: 480_000 });

type Person = { mrn: string; name: string; dob: string; displayName: string };

const SKIP = new Set(["DEMO-000801", "DEMO-000802", "DEMO-001223", "DEMO-001224", "DEMO-001227", "DEMO-001228", "DEMO-000407", "DEMO-000408"]);

function candidates(): Person[] {
  const recs = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "scripts", "fixtures", "records.json"), "utf8")) as {
    origin: string;
    identity: { rawName: string; rawDob?: string; mrn?: string; givenName?: string; familyName?: string };
    admission?: unknown;
  }[];
  const seen = new Set<string>();
  const out: Person[] = [];
  for (const r of recs) {
    const id = r.identity;
    if (r.origin !== "registration" || r.admission || !id.mrn || !id.rawDob || !id.givenName || !id.familyName) continue;
    if (SKIP.has(id.mrn) || seen.has(id.mrn) || id.rawName !== `${id.givenName} ${id.familyName}`) continue;
    const age = 2026 - Number(id.rawDob.slice(0, 4));
    if (age < 20 || age > 60) continue;
    seen.add(id.mrn);
    out.push({ mrn: id.mrn, name: id.rawName, dob: id.rawDob, displayName: `${id.familyName.toUpperCase()}, ${id.givenName}` });
  }
  return out;
}

async function freshPeople(page: Page, n: number): Promise<Person[]> {
  const out: Person[] = [];
  for (const p of candidates()) {
    const r = await page.request.get(`/api/visits?q=${encodeURIComponent(p.mrn)}`);
    const body = (await r.json()) as { visits: unknown[] };
    if (body.visits.length === 0) out.push(p);
    if (out.length === n) break;
  }
  expect(out.length, "enough patients without a visit today").toBe(n);
  return out;
}

async function as(page: Page, role: DemoRole | "pharmacist", url: string) {
  await login(page, role as DemoRole, url);
  if (!page.url().endsWith(url)) await page.goto(url);
  await expect(page.getByRole("button", { name: /Call next|Nobody waiting/ })).toBeVisible();
}

const waiting = (page: Page) => page.getByRole("list", { name: "Waiting tickets" });
const card = (page: Page) => page.getByRole("region", { name: /Current patient/ });

async function labelOf(page: Page, mrn: string): Promise<string> {
  const r = await page.request.get(`/api/visits?q=${encodeURIComponent(mrn)}`);
  const body = (await r.json()) as { visits: { ticketLabel: string }[] };
  return body.visits[0].ticketLabel;
}

async function startVisit(page: Page, p: Person, priority?: string) {
  const box = page.locator("section").filter({ has: page.getByRole("heading", { name: "Start today's visit" }) });
  await box.getByLabel("Name or MRN").fill(p.mrn);
  if (priority) await box.getByLabel("Priority").selectOption({ label: priority });
  await box.getByRole("button", { name: "Find" }).click();
  await box.getByRole("listitem").filter({ hasText: p.mrn }).getByRole("button", { name: "Start visit" }).click();
  await expect(page.getByText(/Ticket A\d+ given to/)).toBeVisible();
  return labelOf(page, p.mrn);
}

async function callNow(page: Page, label: string) {
  const row = waiting(page).locator(`li[data-ticket="${label}"]`);
  await expect(row).toBeVisible();
  const item = page.getByRole("menuitem", { name: "Call now (skip the line)" });
  // Right after navigation the dev server may still be hydrating the page, so the first click can be lost.
  await expect(async () => {
    if (!(await item.isVisible())) await row.getByRole("button", { name: `More actions for ticket ${label}` }).click();
    await expect(item).toBeVisible({ timeout: 3000 });
  }).toPass({ timeout: 60_000 });
  await item.click();
  await page.getByLabel("Clinical reason").fill("End-to-end test of the visit flow");
  await page.getByRole("button", { name: "Call now" }).click();
  await expect(card(page)).toContainText(label);
}

async function arriveAndCheck(page: Page, p: Person, label: string) {
  await card(page).getByRole("link", { name: "Arrived: check identity" }).click();
  await expect(page).toHaveURL(/\/verify\?/);
  await expect(page.getByRole("heading", { name: "Check this is the right patient" })).toBeVisible();
  await expect(page.locator("form h2").first()).toBeVisible();
  // A dropped connection to the dev server shows "Try again"; that is the stepper's own recovery path, so use it.
  await passIdentityCheck(page, p).catch(async (e: unknown) => {
    const retry = page.getByRole("button", { name: "Try again" });
    if (!(await retry.isVisible())) throw e;
    await retry.click();
    await expect(page.getByRole("heading", { name: "Identity confirmed" })).toBeVisible();
  });
  await page.getByRole("link", { name: "Back to the queue" }).or(page.getByRole("button", { name: "Back to the queue" })).first().click();
  await expect(page.getByText(`Identity confirmed. Ticket ${label} is being seen.`)).toBeVisible();
  await expect(card(page)).toContainText("Being seen");
}

async function shot(page: Page, name: string) {
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.waitForFunction(() => [...document.images].every((i) => i.complete), undefined, { timeout: 20_000 }).catch(() => undefined);
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: false });
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    sessionStorage.setItem("rr_shift_pledge", "dismissed by the visit-flow spec");
    const spoken: string[] = [];
    (window as unknown as { __spoken: string[] }).__spoken = spoken;
    class FakeUtterance {
      text: string;
      lang = "";
      rate = 1;
      voice: unknown = null;
      constructor(t: string) {
        this.text = t;
      }
    }
    Object.defineProperty(window, "SpeechSynthesisUtterance", { value: FakeUtterance, configurable: true });
    Object.defineProperty(window, "speechSynthesis", {
      configurable: true,
      value: { getVoices: () => [{ lang: "en-GB", name: "test" }], speak: (u: FakeUtterance) => spoken.push(u.text), cancel: () => undefined },
    });
  });
});

let main: Person;
let others: Person[];

test("one patient: Registration > Triage > Consultation > Lab > Consultation > Pharmacy > Done, one ticket number", async ({ page }) => {
  await login(page, "clerk", "/queues");
  await expect(page).toHaveURL(/\/queues\/REG$/);
  [main, ...others] = await freshPeople(page, 3);

  await as(page, "clerk", "/queues/REG");
  const label = await startVisit(page, main);
  await shot(page, "01-registration-1440");
  await page.setViewportSize({ width: 1366, height: 768 });
  await shot(page, "01-registration-1366");
  await page.setViewportSize({ width: 1440, height: 900 });
  await callNow(page, label);
  await expect(card(page)).toContainText(main.displayName);
  await expect(card(page)).toContainText(`Born ${main.dob.slice(0, 4)}`);
  await expect(card(page)).toContainText(/Waited \d+ min/);
  await arriveAndCheck(page, main, label);
  await card(page).getByRole("button", { name: "Done: send to Triage" }).click();
  await expect(page.getByText(`Ticket ${label} sent to Triage desk 1.`)).toBeVisible();

  await as(page, "nurse", "/queues");
  await expect(page).toHaveURL(/\/queues\/TRIAGE$/);
  await shot(page, "02-triage-1440");
  await callNow(page, label);
  await arriveAndCheck(page, main, label);
  await card(page).getByLabel("Consultation room").selectOption("CONSULT-2");
  await card(page).getByRole("button", { name: "Done: send to Consultation room 2" }).click();
  await expect(page.getByText(`Ticket ${label} sent to Consultation room 2.`)).toBeVisible();

  await as(page, "doctor", "/queues/CONSULT-2");
  await callNow(page, label);
  await shot(page, "03-consultation-1440");
  await arriveAndCheck(page, main, label);
  await card(page).getByRole("button", { name: "Done: send to Laboratory" }).click();
  await expect(page.getByText(`Ticket ${label} sent to Laboratory.`)).toBeVisible();

  await as(page, "lab", "/queues/LAB");
  await shot(page, "04-lab-1440");
  await callNow(page, label);
  await arriveAndCheck(page, main, label);
  await card(page).getByRole("button", { name: "Done: send to Consultation" }).click();
  await expect(page.getByText(`Ticket ${label} sent to Consultation room 2.`)).toBeVisible();

  await as(page, "doctor", "/queues");
  await expect(page).toHaveURL(/\/queues\/CONSULT-2$/);
  await callNow(page, label);
  await expect(card(page)).toContainText("Back from the lab");
  await arriveAndCheck(page, main, label);
  await card(page).getByRole("button", { name: "Done: send to Pharmacy" }).click();

  await as(page, "pharmacist", "/queues");
  await expect(page).toHaveURL(/\/queues\/PHARMACY$/);
  await shot(page, "05-pharmacy-1440");
  await callNow(page, label);
  await arriveAndCheck(page, main, label);
  await card(page).getByRole("button", { name: "Visit complete" }).click();
  await expect(page.getByText(`Visit ${label} complete.`)).toBeVisible();

  await page.goto(`/visits?q=${main.mrn}`);
  const row = page.locator(`tr[data-ticket="${label}"]`);
  await expect(row).toContainText("Completed");
  await expect(row).toContainText("Registration > Triage > Consultation > Laboratory > Consultation > Pharmacy");
  await expect(page.getByRole("heading", { name: "Waiting time by stage" })).toBeVisible();
  await shot(page, "06-visit-tracker-1440");
});

test("desk edge cases: not here, wrong person, priority, missed returns, left without being seen, time figures", async ({ page }) => {
  await as(page, "clerk", "/queues/REG");
  const [q, r] = others;
  const qLabel = await startVisit(page, q);

  await callNow(page, qLabel);
  await card(page).getByRole("button", { name: "Recall (announce again)" }).click();
  await expect(page.getByText(`Ticket ${qLabel} announced again.`)).toBeVisible();
  const spoken = await page.evaluate(() => (window as unknown as { __spoken: string[] }).__spoken);
  const digits = (l: string) => [...l.slice(1)].map((d) => ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"][Number(d)]).join(" ");
  expect(spoken).toContain(`Ticket A ${digits(qLabel)}, registration desk`);
  expect(spoken.some((t) => t.startsWith("Tiketi A ") && t.endsWith("dawati la usajili"))).toBe(true);

  await card(page).getByRole("button", { name: "Not here" }).click();
  await expect(page.getByText(new RegExp(`Ticket ${qLabel} is back in the queue, 3 places down`))).toBeVisible();
  await expect(waiting(page).locator(`li[data-ticket="${qLabel}"]`)).toContainText("Not here x1");

  const rLabel = await startVisit(page, r, "Priority: Emergency");
  const order = await waiting(page).locator("li[data-ticket]").evaluateAll((els) => els.map((e) => e.getAttribute("data-ticket")));
  expect(order.indexOf(rLabel)).toBeLessThan(order.indexOf(qLabel));
  await expect(waiting(page).locator(`li[data-ticket="${rLabel}"]`)).toContainText("Priority: Emergency");

  await callNow(page, qLabel);
  await card(page).getByRole("button", { name: "Wrong person" }).click();
  await expect(page.getByText(`Identity did not match. Ticket ${qLabel} is called again; a flag was raised.`)).toBeVisible();
  await expect(card(page)).toContainText(/Called x\d/);

  await card(page).getByRole("button", { name: "Left without being seen" }).click();
  await page.getByRole("button", { name: "Record as left" }).click();
  await expect(page.getByText(`Ticket ${qLabel} recorded as left without being seen.`)).toBeVisible();

  for (const label of ["Waiting", "Median wait", "Longest wait", "Seen last hour", "Missed"]) {
    await expect(page.getByRole("region", { name: "Live figures for this point" }).getByText(label, { exact: true })).toBeVisible();
  }
  await expect(page.getByRole("region", { name: "Live figures for this point" })).toContainText(/\d+ min/);

  await page.getByLabel("Display shows").selectOption("ticket_first_name");
  await expect(page.getByText("The display shows ticket and first name.")).toBeVisible();
  await expect(page.getByText("Names hidden on the display: similar names waiting.")).toBeVisible();
  await page.goto("/display/REG");
  await expect(page.getByRole("heading", { name: /Now calling/ })).toBeVisible();
  await expect(page.locator("main")).not.toContainText("KARIUKI");
  await expect(page.locator("main")).not.toContainText("Mary");
  await page.goto("/queues/REG");
  await page.getByLabel("Display shows").selectOption("ticket_only");
  await expect(page.getByText("The display shows ticket numbers only.")).toBeVisible();

  await as(page, "nurse", "/queues/TRIAGE");
  const missed = page.locator("section[aria-labelledby='missed-h']");
  await expect(missed).toBeVisible();
  const first = missed.getByRole("listitem").first();
  const missedLabel = ((await first.locator("span").first().textContent()) ?? "").trim();
  await first.getByRole("button", { name: "Return to queue" }).click();
  await expect(page.getByText(`Ticket ${missedLabel} is back in the queue.`)).toBeVisible();
  await expect(page.getByLabel("Display shows")).toHaveCount(0);
});

test("waiting room displays show ticket and room only", async ({ page }) => {
  await login(page, "doctor", "/display/CONSULT-2");
  await expect(page.getByRole("heading", { name: /Now calling/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /Sound (on|off)/ })).toBeVisible();
  const text = (await page.locator("main").textContent()) ?? "";
  expect(text).not.toMatch(/MRN|born|\b(19|20)\d\d\b/i);
  await shot(page, "07-display-consult2-1440");
  await page.goto("/display/OPD");
  await expect(page.getByRole("heading", { name: /Now calling/ })).toBeVisible();
  await expect(page.locator("main")).toContainText(/Ticket A\d+ > (Consultation room|Triage desk|Registration desk|Laboratory|Pharmacy window)/);
  await shot(page, "08-display-opd-1440");
});
