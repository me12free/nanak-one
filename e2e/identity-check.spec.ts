import { expect, test } from "@playwright/test";
import { answerIdentityChecks, login, passIdentityCheck } from "./helpers";

test("identity check hides the name, explains the plan, rejects wrong answers and passes right ones", async ({ page }) => {
  await login(page, "nurse");
  await page.locator("a[aria-label^='Bed 3,']").click();
  await expect(page).toHaveURL(/\/verify\?/);
  await expect(page.getByRole("heading", { level: 2, name: /Patient in bed 3/ })).toBeVisible();
  await expect(page.getByText("Mohammed Ahmed")).toHaveCount(0);
  await expect(page.getByRole("complementary", { name: "Identity check plan" })).toBeVisible();

  // The mismatch is shown once every step in the plan is answered, not straight after the wrong one.
  expect(await answerIdentityChecks(page, { name: "Mohamed Ahmed", dob: "1958-10-11", nationalId: "ID-DEMO-1001", phone: "+254700000001" })).toBe("mismatch");
  await expect(page.getByRole("alert").filter({ hasText: /don't match/ })).toBeVisible();

  await page.getByRole("button", { name: "Start the check again" }).click();
  await passIdentityCheck(page, { name: "Mohammed Ahmed", dob: "1971-02-03", nationalId: "ID-DEMO-1001", phone: "+254700000001" });
  await page.getByRole("link", { name: "Open chart" }).click();
  await expect(page).toHaveURL(/\/patients\/[0-9a-f-]+(\?|$)/);
});

test("newborn plan treats the face check as advice only and explains why", async ({ page }) => {
  await login(page, "nurse");
  await page.goto("/wards");
  await page.getByRole("link", { name: /Paediatric/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: /Paediatric/ })).toBeVisible();
  await page.locator("a[aria-label*='Baby of']").first().click();
  await expect(page).toHaveURL(/\/verify\?/);
  const plan = page.getByRole("complementary", { name: "Identity check plan" });
  await expect(plan).toContainText("Not used for this patient");
  await expect(plan).toContainText(/Face check/);
});
