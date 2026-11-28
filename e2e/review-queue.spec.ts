import { expect, test } from "@playwright/test";
import { login } from "./helpers";

test("clerk compares a suggested link, confirms with the keyboard and can undo", async ({ page }) => {
  await login(page, "clerk");
  await expect(page).toHaveURL(/\/links/);
  await page.locator("main a[href^='/links/']").first().click();
  await expect(page.getByRole("heading", { level: 1, name: "Is this record for this patient?" })).toBeVisible();
  await expect(page.getByText(/Match|Close|Differs|Missing/).first()).toBeVisible();
  await page.locator("body").click({ position: { x: 5, y: 300 } });
  await page.keyboard.press("c");
  const toast = page.getByRole("status").filter({ hasText: "Record linked to" });
  await expect(toast).toBeVisible();
  await toast.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByText("Undone. The record is back in the queue.")).toBeVisible();
});

test("not this patient needs a reason", async ({ page }) => {
  await login(page, "clerk", "/links");
  await page.locator("main a[href^='/links/']").first().click();
  await page.getByRole("button", { name: "Not this patient" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Mark as not this patient" }).click();
  await expect(dialog).toContainText("at least 3 characters");
  await dialog.getByRole("button", { name: "Cancel" }).click();
});
