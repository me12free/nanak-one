import { expect, test } from "@playwright/test";
import { login } from "./helpers";

test("lab staff opening the audit log are taken to their own home, never shown it", async ({ page }) => {
  await login(page, "lab");
  await page.goto("/audit");
  await expect(page).toHaveURL(/\/scan/);
  await expect(page.getByRole("heading", { name: /audit/i })).toHaveCount(0);
});

test("administrators have no clinical pages", async ({ page }) => {
  await login(page, "admin");
  await expect(page.getByRole("navigation", { name: "Main" }).first()).not.toContainText("Ward");
  await page.goto("/wards");
  await expect(page).not.toHaveURL(/\/wards/);
});

test("signed-out visitors are sent to sign in", async ({ page }) => {
  await page.goto("/links");
  await expect(page).toHaveURL(/\/login/);
});
