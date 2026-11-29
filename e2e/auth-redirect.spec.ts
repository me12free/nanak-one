import { expect, test, type Page } from "@playwright/test";
import { password } from "./helpers";

const ROLES = [
  { role: "nurse", staffId: "nurse.demo", demo: "Nurse", landing: /\/wards\/[0-9a-f-]{36}$/ },
  { role: "doctor", staffId: "doctor.demo", demo: "Doctor", landing: /\/wards\/[0-9a-f-]{36}$/ },
  { role: "records_clerk", staffId: "clerk.demo", demo: "Records clerk", landing: /\/register$/ },
  { role: "lab", staffId: "lab.demo", demo: "Lab", landing: /\/scan$/ },
  { role: "admin", staffId: "admin.demo", demo: "Admin", landing: /\/audit$/ },
  { role: "auditor", staffId: "auditor.demo", demo: "Auditor", landing: /\/review$/ },
] as const;

async function formSignIn(page: Page, staffId: string, pw: string) {
  await page.getByLabel("Staff ID").fill(staffId);
  await page.getByLabel("Password", { exact: true }).fill(pw);
  await page.getByRole("button", { name: "Sign in" }).click();
}

async function expectLanded(page: Page, landing: RegExp) {
  await expect(page).toHaveURL(landing, { timeout: 30_000 });
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.locator("main .skeleton")).toHaveCount(0);
  await page.reload();
  await expect(page).toHaveURL(landing);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
}

for (const r of ROLES) {
  test(`${r.role}: sign-in form lands on the role home and the session survives a reload`, async ({ page }) => {
    await page.goto("/login");
    await formSignIn(page, r.staffId, password());
    await expectLanded(page, r.landing);
  });

  test(`${r.role}: demo one-click lands on the role home and the session survives a reload`, async ({ page }) => {
    await page.goto("/login");
    await page.getByRole("button", { name: "Demo access" }).click();
    await page.getByRole("group", { name: "Demo roles" }).getByRole("button", { name: new RegExp(`^${r.demo}\\b`) }).click();
    await expectLanded(page, r.landing);
  });
}

test("a wrong password stays on the sign-in page with an error", async ({ page }) => {
  await page.goto("/login");
  await formSignIn(page, "auditor.demo", "not-the-password-1");
  await expect(page.getByRole("alert").filter({ hasText: "Staff ID or password is incorrect." })).toBeVisible();
  await expect(page).toHaveURL(/\/login/);
});

test("a signed-out visit to a ward is sent to sign in and returns there afterwards", async ({ page }) => {
  await page.goto("/wards");
  await expect(page).toHaveURL(/\/login\?next=%2Fwards/);
  await formSignIn(page, "nurse.demo", password());
  await expect(page).toHaveURL(/\/wards$/, { timeout: 30_000 });
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
});
