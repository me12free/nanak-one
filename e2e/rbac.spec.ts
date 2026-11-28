import { expect, test } from "@playwright/test";
import { login } from "./helpers";

test("lab staff are sent to the no-access page for the audit log", async ({ page }) => {
  await login(page, "lab");
  await page.goto("/audit");
  await expect(page).toHaveURL(/\/forbidden/);
  await expect(page.getByRole("heading", { name: "You don't have access to this page." })).toBeVisible();
});

test("administrators have no clinical pages", async ({ page }) => {
  await login(page, "admin");
  await expect(page.getByRole("navigation", { name: "Main" }).first()).not.toContainText("Ward");
  await page.goto("/wards");
  await expect(page).toHaveURL(/\/forbidden/);
});

test("signed-out visitors are sent to sign in", async ({ page }) => {
  await page.goto("/links");
  await expect(page).toHaveURL(/\/login/);
});
