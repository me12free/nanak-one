import { expect, test } from "@playwright/test";
import { login } from "./helpers";

test("clerk compares a suggested link, confirms with the keyboard and can undo", async ({ page }) => {
  await login(page, "clerk");
  await expect(page).toHaveURL(/\/links/);
  await page.locator("main a[href^='/links/']").first().click();
  await expect(page.getByRole("heading", { level: 1, name: "Is this record for this patient?" })).toBeVisible();
  await expect(page.getByText(/Match|Close|Differs|Missing/).filter({ visible: true }).first()).toBeVisible();
  await page.locator("body").click({ position: { x: 5, y: 300 } });
  await page.keyboard.press("c");
  const ids = page.getByRole("dialog", { name: "Check two identifiers" });
  if (await ids.isVisible({ timeout: 3000 }).catch(() => false)) {
    // A name-alert patient: the clerk types the date of birth and MRN tail from the paper file.
    const linkId = new URL(page.url()).pathname.split("/").pop()!;
    const link = (await (await page.request.get(`/api/links/${linkId}`)).json()) as { item?: { patient: { dob: string | null; mrn: string } }; patient?: { dob: string | null; mrn: string } };
    const p = link.item?.patient ?? link.patient!;
    if (p.dob) await ids.getByLabel("Date of birth", { exact: true }).fill(p.dob);
    await ids.getByLabel("MRN, last 4 characters").fill(p.mrn.slice(-4));
    if (!p.dob) await ids.getByLabel(/Why you are sure/).fill("Temporary MRN checked on the paper file");
    await ids.getByRole("button", { name: "Check and link" }).click();
  }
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
