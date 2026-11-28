import { expect, test } from "@playwright/test";
import { login } from "./helpers";

test("ward board shows name alerts with a pair marker and distinguishing strip", async ({ page }) => {
  await login(page, "nurse");
  await expect(page).toHaveURL(/\/wards\//);
  await expect(page.getByRole("status").filter({ hasText: /name alerts? on this ward/ })).toBeVisible();
  const alertCards = page.locator("a[aria-label*='name alert'], a[aria-label*='similar name']");
  expect(await alertCards.count()).toBeGreaterThanOrEqual(2);
  await expect(alertCards.first()).toContainText(/1 of \d/);
  await expect(alertCards.first()).toContainText(/MRN \.\.\d{4}/);
  await expect(page.getByRole("complementary", { name: "Name alerts" })).toContainText("Check two identifiers");
});

test("slash focuses the ward filter and filtering by bed works", async ({ page }) => {
  await login(page, "nurse");
  await expect(page).toHaveURL(/\/wards\//);
  const filter = page.getByLabel("Filter this ward by name, MRN or bed");
  await expect(filter).toBeVisible();
  await page.waitForLoadState("networkidle");
  // The shortcut listener attaches on hydration, which can land after network idle in dev; retry the key press, not the assertion.
  await expect(async () => {
    await page.keyboard.press("Escape");
    await page.locator("body").click({ position: { x: 2, y: 400 } });
    await page.keyboard.press("/");
    await expect(filter).toBeFocused({ timeout: 1000 });
  }).toPass({ timeout: 15_000 });
  await filter.fill("3");
  await expect(page.locator("li[id^='bed-']").first()).toBeVisible();
});

test("an alerted bed opens the identity check, not the chart", async ({ page }) => {
  await login(page, "nurse");
  await page.locator("a[aria-label*='name alert'], a[aria-label*='similar name']").first().click();
  await expect(page).toHaveURL(/\/verify\?/);
  await expect(page.getByRole("heading", { level: 1, name: "Check this is the right patient" })).toBeVisible();
});
