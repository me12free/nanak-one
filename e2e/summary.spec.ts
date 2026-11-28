import { expect, test } from "@playwright/test";
import { login, passIdentityCheck } from "./helpers";

test("doctor sees a cited summary and opens a source record from a citation chip", async ({ page }) => {
  await login(page, "doctor");
  await page.locator("a[aria-label^='Bed 3,']").click();
  await passIdentityCheck(page, { name: "Mohammed Ahmed", dob: "1971-02-03", nationalId: "ID-DEMO-1001", phone: "+254700000001" });
  await page.getByRole("link", { name: "Open chart" }).click();
  await expect(page.getByRole("heading", { name: "Summary" })).toBeVisible();
  await expect(page.getByText(/Built only from \d+ confirmed record/)).toBeVisible();
  const chip = page.locator("a[aria-label^='Source:']").first();
  await chip.click();
  const panel = page.getByRole("region", { name: /Source record/ });
  await expect(panel).toBeVisible();
  await expect(panel).toContainText("Identity as written on the record");
  // The panel's key listener attaches once the new segment hydrates; retry the key press, not the assertion.
  await expect(async () => {
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden({ timeout: 1000 });
  }).toPass({ timeout: 15_000 });
});
