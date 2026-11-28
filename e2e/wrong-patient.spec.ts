import { expect, test, type Page } from "@playwright/test";
import { login, passIdentityCheck } from "./helpers";

type Found = { id: string; displayName: string };

async function findPatient(page: Page, q: string, displayName: string): Promise<Found> {
  const res = await page.request.get(`/api/patients?q=${encodeURIComponent(q)}&limit=20`);
  expect(res.ok()).toBeTruthy();
  const list = (await res.json()) as Found[];
  const hit = list.find((p) => p.displayName === displayName);
  expect(hit, `patient ${displayName}`).toBeTruthy();
  return hit!;
}

async function findOrder(page: Page, patientId: string, code: string): Promise<string> {
  const res = await page.request.get(`/api/orders?patientId=${patientId}`);
  expect(res.ok()).toBeTruthy();
  const list = (await res.json()) as { id: string; code: string }[];
  const o = list.find((x) => x.code === code);
  expect(o, `order ${code}`).toBeTruthy();
  return o!.id;
}

async function continueAfterVerify(page: Page) {
  await page.getByRole("status").filter({ hasText: /Identity confirmed/ }).getByRole("link").click();
  await expect(page).toHaveURL(/\/orders\/[0-9a-f-]+\/act/);
}

async function checkOnOrderPatient(page: Page, orderId: string, who: { name: string; dob: string; nationalId?: string; phone?: string }) {
  await page.goto(`/orders/${orderId}/act`);
  await page.getByRole("region", { name: /Or check the patient on the order/ }).getByRole("button").click();
  await expect(page).toHaveURL(/\/verify\?/);
  await passIdentityCheck(page, who);
  await continueAfterVerify(page);
}

const MOHAMMED = { name: "Mohammed Ahmed", dob: "1971-02-03", nationalId: "ID-DEMO-1001", phone: "+254700000001" };

test("insulin on the patient without diabetes: possible wrong patient, points at the same-name patient in bed 9", async ({ page }) => {
  await login(page, "nurse");
  const p = await findPatient(page, "Mohammed Ahmed", "AHMED, Mohammed");
  const orderId = await findOrder(page, p.id, "INSULIN_SOLUBLE");
  await checkOnOrderPatient(page, orderId, MOHAMMED);

  await expect(page.getByRole("heading", { level: 2, name: "Possible wrong patient" })).toBeVisible();
  await expect(page.getByText(/fits AHMED, Mohamed \(Bed 9, MRN \.\.0417, confirmed Type 2 diabetes mellitus/)).toBeVisible();
  await expect(page.getByRole("link", { name: "Stop and verify a different patient" })).toBeVisible();

  await page.getByRole("button", { name: "Override with a reason" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByRole("textbox").fill("too short");
  await dialog.getByRole("button", { name: /^Override and/ }).click();
  await expect(dialog.getByText("Write a reason of at least 10 characters.")).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
});

test("order for bed 9 with the bed 3 patient verified is a hard stop with no override", async ({ page }) => {
  await login(page, "nurse");
  const present = await findPatient(page, "Mohammed Ahmed", "AHMED, Mohammed");
  const owner = await findPatient(page, "Mohamed Ahmed", "AHMED, Mohamed");
  const orderId = await findOrder(page, owner.id, "INSULIN_SOLUBLE");

  await page.goto(`/orders/${orderId}/act?p=${present.id}`);
  await expect(page).toHaveURL(/\/verify\?/);
  await passIdentityCheck(page, MOHAMMED);
  await continueAfterVerify(page);

  await expect(page.getByRole("heading", { level: 2, name: "Wrong patient" })).toBeVisible();
  await expect(page.getByText(/This order is for AHMED, Mohamed \(Bed 9, MRN \.\.0417\)/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Override with a reason" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Verify a different patient" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Report to records" })).toBeVisible();
});

test("amoxicillin with a confirmed penicillin allergy is blocked", async ({ page }) => {
  await login(page, "nurse");
  const p = await findPatient(page, "Joseph Wafula", "WAFULA, Joseph");
  const orderId = await findOrder(page, p.id, "AMOXICILLIN");
  await checkOnOrderPatient(page, orderId, { name: "Joseph Wafula", dob: "1980-07-07", nationalId: "ID-DEMO-1007", phone: "+254700000009" });
  await expect(page.getByRole("heading", { level: 2, name: "Allergy" })).toBeVisible();
  await expect(page.getByText(/Penicillin allergy/).first()).toBeVisible();
});

test("doxycycline for a 7-year-old is outside the age limits", async ({ page }) => {
  await login(page, "nurse");
  const p = await findPatient(page, "Kelvin Omondi", "OMONDI, Kelvin");
  const orderId = await findOrder(page, p.id, "DOXYCYCLINE");
  await checkOnOrderPatient(page, orderId, { name: "Kelvin Omondi", dob: "2019-08-14", phone: "+254700000034" });
  await expect(page.getByRole("heading", { level: 2, name: "Outside the age limits" })).toBeVisible();
  await expect(page.getByText(/not used for patients under 8 years/)).toBeVisible();
});

test("obstetric ultrasound for a male patient does not fit his sex", async ({ page }) => {
  await login(page, "doctor");
  const p = await findPatient(page, "David Karanja", "KARANJA, David Mwangi");
  const orderId = await findOrder(page, p.id, "US_OBSTETRIC");
  await checkOnOrderPatient(page, orderId, { name: "David Mwangi Karanja", dob: "1986-04-04", nationalId: "ID-DEMO-1203", phone: "+254700000053" });
  await expect(page.getByRole("heading", { level: 2, name: "Does not fit this patient's sex" })).toBeVisible();
});

test("an order whose patient is not confirmed cannot be acted on", async ({ page }) => {
  await login(page, "nurse");
  const res = await page.request.get(`/api/orders?status=due`);
  expect(res.ok()).toBeTruthy();
  const list = (await res.json()) as { id: string; identityUnresolved: boolean; code: string }[];
  const unresolved = list.find((o) => o.identityUnresolved && o.code === "INSULIN_SOLUBLE");
  expect(unresolved, "unresolved insulin order for G Kaur").toBeTruthy();
  await page.goto(`/orders/${unresolved!.id}/act`);
  await expect(page.getByText(/no confirmed patient|not been confirmed/i).first()).toBeVisible();
});
