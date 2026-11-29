import path from "node:path";
import { expect, test, type Page, type Response } from "@playwright/test";
import { login, passIdentityCheck } from "./helpers";
import { FOLLOW_UP, GOLDEN, MARY, MOHAMMED_AHMED, MOVED, OPD, QUEUE_PAIR, findLinkItem, findOrder, findPatient, clickForResponse, openChart, settled, shot } from "./journey/support";

const SHOTS = path.join(__dirname, "journey", "shots");

test.use({ viewport: { width: 1440, height: 900 }, colorScheme: "light", reducedMotion: "reduce" });
test.describe.configure({ timeout: 150_000 });

let linkItemId: string | null = null;

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem("rr_shift_pledge", "dismissed by the journey spec"));
});

test("scene 1: registration search finds the existing patient instead of creating a duplicate", async ({ page }) => {
  await login(page, "clerk", "/register");
  await page.goto("/register");
  await page.waitForLoadState("networkidle");
  await page.getByLabel("Given name").fill("Wanjiku");
  await page.getByLabel("Family name").fill("Mary");
  await page.getByRole("radio", { name: "Female" }).check();
  await page.getByLabel("Date of birth", { exact: true }).fill(MARY.dob);
  const checked = await clickForResponse(page, () => page.getByRole("button", { name: "Search before creating" }).click(), /\/api\/registrations\/check/);
  expect(checked.status()).toBe(200);

  const results = page.getByRole("region", { name: "Possible existing patients" });
  await expect(results.getByText("This person may already have a file.")).toBeVisible();
  await expect(results.getByText("Ask for: National ID number")).toBeVisible();
  const card = results.getByRole("article").filter({ hasText: MARY.displayName });
  await expect(card).toBeVisible();
  await expect(card.getByText(/Likely|Strong|Possible|match/i).first()).toBeVisible();
  await shot(page, SHOTS, "01-register");

  await card.getByRole("link", { name: "This is the patient: check identity" }).click();
  await expect(page).toHaveURL(/\/patients\/[0-9a-f-]+\/verify\?/);
  await settled(page);
  await passIdentityCheck(page, MARY);
});

// Scene 2 runs at Outpatient clinic 1, which the seed leaves empty: adding the pair there through the real
// "Add a patient" form puts them first in line without serving anyone in the seeded General outpatients queue.
const CLINIC = "OPD-1";

test("scene 2: the queue warns about similar names and the desk check passes for the right patient", async ({ page }) => {
  await login(page, "nurse", `/queues/${CLINIC}`);
  await page.goto(`/queues/${CLINIC}`);
  await page.waitForLoadState("networkidle").catch(() => undefined);
  const waiting = page.locator("section[aria-labelledby='waiting-h']");
  const calledList = page.locator("section[aria-labelledby='called-h']");
  const add = page.locator("section").filter({ has: page.getByRole("heading", { name: "Add a patient to this queue" }) });

  for (const p of QUEUE_PAIR) {
    const stale = calledList.getByRole("listitem").filter({ hasText: p.displayName });
    if (await stale.count()) {
      await stale.first().getByRole("button", { name: "Served" }).click();
      await expect(stale).toHaveCount(0, { timeout: 30_000 });
    }
    if (await waiting.getByText(p.displayName, { exact: true }).count()) continue;
    await add.getByLabel("Name or MRN").fill(p.mrn);
    await add.getByRole("button", { name: /Find/ }).click();
    await add.getByRole("listitem").filter({ hasText: p.displayName }).first().getByRole("button", { name: "Add" }).click();
    await expect(waiting.getByText(p.displayName, { exact: true })).toBeVisible({ timeout: 30_000 });
  }
  await expect(waiting.getByRole("status").filter({ hasText: /waiting patients have similar names/ })).toBeVisible();
  for (const p of QUEUE_PAIR) await expect(waiting.getByRole("listitem").filter({ hasText: p.displayName }).getByText(/Similar name/i).first()).toBeVisible();

  const head = (await waiting.getByRole("listitem").first().textContent()) ?? "";
  const who = QUEUE_PAIR.find((p) => head.includes(p.displayName));
  expect(who, `one of the similar-name pair heads the ${CLINIC} queue (head: ${head.slice(0, 60)})`).toBeTruthy();
  const called = page.getByRole("status").filter({ hasText: "Now calling" });
  await page.getByRole("button", { name: "Call next" }).click();
  await expect(called).toBeVisible({ timeout: 30_000 });
  await expect(called.getByText(/2 patients with similar names are waiting\./)).toBeVisible();
  await expect(called.getByText(/Call by full name and year of birth/)).toBeVisible();
  await expect(called.getByText(/When the patient reaches the desk, confirm/)).toBeVisible();
  await expect(called).toContainText(`${who!.name}, born ${who!.dob.slice(0, 4)}, ticket`);
  await shot(page, SHOTS, "02-queue");

  await called.getByRole("link", { name: "Patient is here: check identity" }).click();
  await expect(page).toHaveURL(/\/verify\?/);
  await settled(page);
  await passIdentityCheck(page, who!);
  await page.goto(`/queues/${CLINIC}`);
  await calledList.getByRole("listitem").filter({ hasText: who!.displayName }).first().getByRole("button", { name: "Served" }).click();
  await expect(calledList.getByRole("listitem").filter({ hasText: who!.displayName })).toHaveCount(0, { timeout: 30_000 });
});

test("scene 3: a misspelt lab result waits as a suggestion with reasons, not a link", async ({ page }) => {
  await login(page, "lab", "/scan");
  await page.waitForLoadState("networkidle").catch(() => undefined);
  const labQueue = await page.request.get("/api/link-queue");
  expect(labQueue.status(), "the lab cannot link records itself").toBe(403);

  await page.context().clearCookies();
  await login(page, "clerk", "/links");
  const item = await findLinkItem(page);
  linkItemId = item.id;
  expect(item.status).toBe("candidate");

  await page.goto("/links");
  await expect(page.getByRole("heading", { level: 1, name: "Review queue" })).toBeVisible();
  await expect(page.getByText("Nothing is linked until you confirm.")).toBeVisible();
  await page.goto(`/links/${item.id}`);
  await expect(page.getByRole("heading", { level: 1, name: "Is this record for this patient?" })).toBeVisible();
  await expect(page.getByText(item.sourceRecord.rawName).first()).toBeVisible();
  await expect(page.getByText(item.patient.displayName).first()).toBeVisible();
  await expect(page.getByText(/names agree/i).first()).toBeVisible();
  await expect(page.getByText(/day and month swapped/i).first()).toBeVisible();
  await expect(page.getByText(/same phone/i).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Confirm link" })).toBeVisible();
  await shot(page, SHOTS, "03-suggestion");
});

test("scene 4: the clerk confirms the link, then one click undoes it", async ({ page }) => {
  await login(page, "clerk", "/links");
  linkItemId ??= (await findLinkItem(page)).id;
  await page.goto(`/links/${linkItemId}`);
  await page.waitForLoadState("networkidle").catch(() => undefined);
  let res: Response | null = null;
  // A click that lands before hydration does nothing on the shared dev server, so retry until the request goes out.
  for (let i = 0; i < 4 && !res; i++) {
    const decided = page.waitForResponse((r) => /\/api\/links\/[^/]+\/confirm/.test(r.url()) && r.request().method() === "POST", { timeout: 15_000 }).catch(() => null);
    await page.getByRole("button", { name: "Confirm link" }).click();
    res = await decided;
  }
  expect(res, "confirm request sent").toBeTruthy();
  if (!res) return;
  if (res.status() === 428) {
    // Name-alert patient: the server asks for two identifiers, typed from the paper file.
    const ids = page.getByRole("dialog", { name: "Check two identifiers" });
    await expect(ids).toBeVisible();
    const detail = (await page.request.get(`/api/links/${linkItemId}`).then((r) => r.json())) as { patient: { dob: string | null; mrn: string } };
    if (detail.patient.dob) await ids.getByLabel("Date of birth", { exact: true }).fill(detail.patient.dob);
    await ids.getByLabel("MRN, last 4 characters").fill(detail.patient.mrn.slice(-4));
    if (!detail.patient.dob) await ids.getByLabel(/Why you are sure/).fill("Temporary MRN checked on the paper file");
    const second = page.waitForResponse((r) => /\/api\/links\/[^/]+\/confirm/.test(r.url()) && r.request().method() === "POST", { timeout: 15_000 });
    await ids.getByRole("button", { name: "Check and link" }).click();
    res = await second;
  }
  expect(res.status(), `confirm link: ${await res.text().catch(() => "")}`).toBe(200);
  const toast = page.getByRole("status").filter({ hasText: "Record linked to" });
  await expect(toast).toBeVisible();
  await expect(toast.getByRole("button", { name: "Undo" })).toBeVisible();
  await shot(page, SHOTS, "04-confirm-undo");
  await toast.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByText("Undone. The record is back in the queue.")).toBeVisible();
  const ref = (await page.request.get(`/api/links/${linkItemId}`).then((r) => r.json())) as { sourceRecord?: { originRef: string } };
  if (ref.sourceRecord) {
    const back = await findLinkItem(page, ref.sourceRecord.originRef);
    expect(back.status).toBe("candidate");
  }
});

async function bed(page: Page, label: string) {
  return page.locator(`a[aria-label^='Bed ${label},']`);
}

test("scene 5: the ward board marks both Ahmeds and bed 3 asks for two identifiers first", async ({ page }) => {
  await login(page, "doctor", "/wards");
  await page.goto("/wards");
  await page.getByRole("link", { name: /Medical/ }).first().click();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: /name alerts? on this ward/ })).toBeVisible();
  const bed3 = await bed(page, "3");
  const bed9 = await bed(page, "9");
  await expect(bed3).toHaveAttribute("aria-label", /AHMED, Mohammed, (name alert|similar name) [12] of 2/);
  await expect(bed9).toHaveAttribute("aria-label", /AHMED, Mohamed, (name alert|similar name) [12] of 2/);
  await expect(bed3).toContainText(/[12] of 2/);
  await expect(bed9).toContainText(/[12] of 2/);
  await expect(page.getByRole("complementary", { name: "Name alerts" })).toContainText("Check two identifiers");
  await shot(page, SHOTS, "05-ward-board");

  await bed3.click();
  await expect(page).toHaveURL(/\/verify\?/);
  await expect(page.getByRole("heading", { level: 1, name: "Check this is the right patient" })).toBeVisible();
  await expect(page.getByText("Mohammed Ahmed")).toHaveCount(0);
});

test("scene 6: after the identity check the summary is built from confirmed records, every line cited", async ({ page }) => {
  await login(page, "doctor", "/wards");
  await page.goto("/wards");
  await page.getByRole("link", { name: /Medical/ }).first().click();
  await (await bed(page, "3")).click();
  await settled(page);
  await passIdentityCheck(page, MOHAMMED_AHMED);
  await page.getByRole("link", { name: "Open chart" }).click();
  await expect(page).toHaveURL(/\/patients\/[0-9a-f-]+(\?|$)/);
  await expect(page.getByRole("heading", { name: "Summary" })).toBeVisible();
  await expect(page.getByText(/Built only from \d+ confirmed record/)).toBeVisible();
  const chips = page.locator("a[aria-label^='Source:']");
  expect(await chips.count()).toBeGreaterThan(0);
  await shot(page, SHOTS, "06-summary");
});

test("scene 7: insulin for the bed 3 patient is blocked as BETTER_FIT_OTHER pointing at bed 9", async ({ page }) => {
  await login(page, "nurse");
  const p = await findPatient(page, "Mohammed Ahmed", MOHAMMED_AHMED.displayName);
  const orderId = await findOrder(page, p.id, "INSULIN_SOLUBLE");
  await page.goto(`/orders/${orderId}/act`);
  await page.getByRole("region", { name: /Or check the patient on the order/ }).getByRole("button").click();
  await expect(page).toHaveURL(/\/verify\?/);
  await settled(page);
  await passIdentityCheck(page, MOHAMMED_AHMED);

  const check = page.waitForResponse((r) => r.url().includes(`/api/orders/${orderId}/check`) && r.request().method() === "POST");
  await page.getByRole("status").filter({ hasText: /Identity confirmed/ }).getByRole("link").click();
  const body = (await (await check).json()) as { verdict: string; flags: { ruleCode: string; evidence: { otherDisplayName?: string; otherWardBed?: string } }[] };
  const better = body.flags.find((f) => f.ruleCode === "BETTER_FIT_OTHER");
  expect(better, "BETTER_FIT_OTHER finding").toBeTruthy();
  expect(better!.evidence.otherDisplayName).toBe("AHMED, Mohamed");

  await expect(page.getByRole("heading", { level: 2, name: "Possible wrong patient" })).toBeVisible();
  await expect(page.getByText(/fits AHMED, Mohamed \(Bed 9/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Override with a reason" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Stop and verify a different patient" })).toBeVisible();
  await shot(page, SHOTS, "07-insulin-blocked");
});

test("scene 8: the Gurpreet Kaur flag gets a case review and is reassigned to the right patient", async ({ page }) => {
  test.setTimeout(150_000);
  await login(page, "doctor", "/flags");
  await page.goto("/flags");
  await expect(page.getByRole("heading", { level: 1, name: "Flags" })).toBeVisible();
  const card = page
    .getByRole("listitem")
    .filter({ hasText: /KAUR, Gurpreet/ })
    .filter({ hasText: /Soluble insulin/ })
    .filter({ has: page.getByRole("button", { name: "Reassign to the right patient" }) })
    .first();
  await expect(card, "the open Gurpreet Kaur insulin flag with Reassign").toBeVisible();
  await expect(card.getByText(/Likely belongs to: KAUR, Gurpreet/)).toBeVisible();
  await expect(page.getByRole("listitem").filter({ hasText: /KAUR, Gurpreet/ }).filter({ hasText: "Do not transfuse until a new group and crossmatch is done" }).first()).toBeVisible();

  const review = card.getByRole("region", { name: "Optional review" });
  const run = review.getByRole("button", { name: /Get a second opinion|Ask again/ });
  const suggests = review.getByText(/^Suggests: /);
  for (let i = 0; i < 2 && !(await suggests.count()); i++) {
    await run.click();
    await expect(suggests.or(review.getByRole("status").filter({ hasText: /\S/ })).first()).toBeVisible({ timeout: 90_000 });
  }
  await card.evaluate((el) => el.scrollIntoView({ block: "start" }));
  await page.mouse.wheel(0, -80);
  await shot(page, SHOTS, "08-flag-review");
  await expect(suggests, `case review: ${await review.getByRole("status").textContent().catch(() => "")}`).toBeVisible();
  await expect(review.locator("a").first()).toBeVisible();

  await card.getByRole("button", { name: "Reassign to the right patient" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("Move this record to the right patient?")).toBeVisible();
  await dialog.getByLabel("Reason").fill("Result fits the younger patient: age and history match");
  const moved = await clickForResponse(page, () => dialog.getByRole("button", { name: "Move the record" }).click(), /\/api\/links\/[^/]+\/reassign/, 1);
  expect(moved.status(), `reassign: ${await moved.text().catch(() => "")}`).toBe(200);
  const toast = page.getByRole("status").filter({ hasText: /Record moved to KAUR, Gurpreet/ });
  await expect(toast).toBeVisible();
  await toast.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByText("Undone. The record is back with the first patient.")).toBeVisible();
  await page.reload();
  await expect(card, "the undo reopens the insulin flag").toBeVisible();
});

async function patientId(page: Page, mrn: string): Promise<string> {
  const res = await page.request.get(`/api/patients?q=${encodeURIComponent(mrn)}&limit=5`);
  expect(res.ok()).toBeTruthy();
  const hit = ((await res.json()) as { id: string; mrn: string }[]).find((p) => p.mrn === mrn);
  expect(hit, `patient ${mrn}`).toBeTruthy();
  return hit!.id;
}

test("scene 9a: a patient moved from Surgical to Medical shows the moved badge and a cited handover note", async ({ page }) => {
  await login(page, "nurse", "/wards");
  const id = await patientId(page, MOVED.mrn);
  await openChart(page, id, MOVED);
  const stay = page.getByRole("region", { name: "Bed and stay" });
  await expect(stay).toContainText("Medical Ward");
  await expect(page.getByTestId("moved-badge").first()).toContainText(/Moved from Bed \S+ \(Surgical Ward\), \d+ h ago\. Check two identifiers/);
  const note = page.getByTestId("handover-note");
  await expect(note).toContainText("Handover from Surgical Ward");
  await expect(note).toContainText(/Drafted by Claude from the record\. Each line cites its source fact\.|Built directly from the record\./);
  await expect(note.locator("li").first()).toBeVisible();
  await expect(stay.getByRole("button", { name: "Move bed or ward" })).toBeVisible();
  await shot(page, SHOTS, "09a-bed-move");

  await page.goto("/wards");
  await page.getByRole("link", { name: /Medical/ }).first().click();
  await expect(page.locator(`a[aria-label*='${MOVED.displayName}']`).first()).toHaveAttribute("aria-label", /recently moved from bed/);
});

test("scene 9b: the patient discharged with a follow-up has the whole stay on the journey tab", async ({ page }) => {
  await login(page, "doctor", "/wards");
  const id = await patientId(page, FOLLOW_UP.mrn);
  await openChart(page, id, FOLLOW_UP, "/journey");
  const stay = page.getByTestId("stay-timeline");
  for (const t of ["Admitted to Surgical Ward", "Moved from bed", "Discharged from Medical Ward", "Follow-up booked"]) await expect(stay).toContainText(t);
  await stay.scrollIntoViewIfNeeded();
  await shot(page, SHOTS, "09b-discharge");
});

test("scene 9c: the follow-up shows as Expected today and arrival uses the same record", async ({ page }) => {
  await login(page, "clerk", `/queues/${OPD}`);
  await page.goto(`/queues/${OPD}`);
  await page.waitForLoadState("networkidle").catch(() => undefined);
  const expected = page.getByTestId("expected-today");
  await expect(expected.getByRole("heading", { name: "Expected today" })).toBeVisible();
  const row = expected.locator("li").filter({ hasText: FOLLOW_UP.displayName }).first();
  await expect(row).toContainText("Wound check and review after discharge");
  const arrive = row.getByRole("button", { name: "Arrived: add to queue" });
  if (await arrive.count()) await arrive.click();
  await expect(row.getByText("Arrived", { exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(page.locator("section[aria-labelledby='waiting-h'], section[aria-labelledby='called-h']").getByText(FOLLOW_UP.displayName, { exact: true }).first()).toBeVisible();
  await shot(page, SHOTS, "09c-expected-today");

  const hits = (await (await page.request.get(`/api/patients?q=${encodeURIComponent(FOLLOW_UP.name)}&limit=20`)).json()) as { id: string; mrn: string; dob?: string | null }[];
  const id = await patientId(page, FOLLOW_UP.mrn);
  expect(hits.filter((h) => h.mrn === FOLLOW_UP.mrn)).toHaveLength(1);
  const tickets = (await (await page.request.get(`/api/queues/${OPD}`)).json()) as { waiting: { patient: { id: string } }[]; called: { patient: { id: string } }[] };
  expect([...tickets.waiting, ...tickets.called].some((t) => t.patient.id === id), "the arrival ticket is on the existing record").toBe(true);
});

test("scene 9d: the Profile tab gathers the golden patient's whole record", async ({ page }) => {
  await login(page, "doctor", "/wards");
  const id = await patientId(page, GOLDEN.mrn);
  await openChart(page, id, GOLDEN, "/profile");
  await expect(page.getByRole("navigation", { name: "Patient sections" }).getByRole("link").first()).toHaveText(/Profile/);
  await expect(page.getByTestId("allergy-banner")).toContainText(/Penicillin/i);
  for (const s of ["demographics", "contacts", "identifiers", "care-team", "problems", "medicines", "trends", "appointments", "identity-history"]) await expect(page.getByTestId(`profile-${s}`)).toBeVisible();
  await expect(page.getByTestId("profile-care-team")).toContainText("bed 9");
  await expect(page.getByTestId("profile-identity-history")).toContainText("Name alert with");
  await page.mouse.move(1200, 600);
  await shot(page, SHOTS, "09d-profile");
});

test("scene 9: the safety impact page shows real, non-zero counts", async ({ page }) => {
  await login(page, "doctor", "/impact");
  await page.goto("/impact");
  await expect(page.getByRole("heading", { level: 1, name: "Safety impact" })).toBeVisible();
  for (const label of ["Possible wrong patient caught", "Orders checked", "Identity checks passed", "Queue calls"]) {
    const value = page.getByText(label, { exact: true }).locator("xpath=following-sibling::p[1]");
    const n = Number(((await value.textContent()) ?? "").replace(/[^\d]/g, ""));
    expect(n, label).toBeGreaterThan(0);
  }
  await expect(page.getByText("Wrong automatic links", { exact: true }).first()).toBeVisible();
  await shot(page, SHOTS, "09-impact");
});
