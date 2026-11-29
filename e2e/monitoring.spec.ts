import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { login } from "./helpers";

// Run after `npm run demo:history`. Screenshots go to the QA folder outside the repo when it exists.
const QA_DIR = process.env.MONITORING_QA_DIR ?? path.join(__dirname, "..", "..", "ops", "qa", "monitoring");
const STAFF_NAMES = ["Doctor Demo", "Nurse Demo", "Records Clerk Demo", "Lab Technician Demo", "Administrator Demo", "Auditor Demo", ".demo"];

async function kpi(page: Page, id: string): Promise<number> {
  const t = await page.locator(`[data-metric="${id}"] .kpi-value`).innerText();
  return Number(t.replace(/[^0-9.]/g, ""));
}

test.describe("monitoring and insights", () => {
  test.beforeEach(async ({ page }) => {
    await login(page, "doctor", "/monitoring");
    await page.goto("/monitoring");
    await expect(page.getByRole("heading", { level: 1, name: "Monitoring and insights" })).toBeVisible();
  });

  test("every section renders with non-zero numbers", async ({ page }) => {
    await expect(page.getByTestId("synthetic-history")).toBeVisible();
    for (const name of [
      /Where to act/,
      /Headline numbers/,
      /Where do errors happen/,
      /Who is most often misidentified/,
      /Why does it happen/,
      /Is the tool working/,
      /Patient journey consistency/,
      /Insight summary/,
      /Definitions/,
    ]) {
      await expect(page.getByRole("heading", { level: 2, name })).toBeVisible();
    }
    expect(await kpi(page, "A.visits")).toBeGreaterThan(100);
    expect(await kpi(page, "A.admissions")).toBeGreaterThan(10);
    expect(await kpi(page, "A.confirmed")).toBeGreaterThan(0);
    await expect(page.getByTestId("where-to-act").locator("li")).toHaveCount(3);
    for (const id of [
      "by-handoff",
      "by-department",
      "handoff-issue",
      "dow-hour",
      "by-source",
      "by-age",
      "by-setting",
      "causes",
      "dup-fields",
      "detection",
      "resolve",
      "caught",
    ]) {
      await expect(page.locator(`[data-chart="${id}"]`)).toBeVisible();
    }
    await expect(page.getByTestId("before-after")).toContainText("SIMULATED");
    await expect(page.getByTestId("accuracy").locator("tbody tr").first()).toBeVisible();
    expect(await page.getByTestId("journey").locator("tbody tr").count()).toBeGreaterThan(0);
  });

  test("a chart can be read as a table", async ({ page }) => {
    const frame = page.locator('[data-chart="by-handoff"]');
    await frame.getByRole("button", { name: "View as table" }).click();
    await expect(frame.getByRole("table")).toContainText("H5");
    await frame.getByRole("button", { name: "View as chart" }).click();
    await expect(frame.getByRole("table")).toHaveCount(0);
  });

  test("filters change the numbers and live in the URL", async ({ page }) => {
    const all = await kpi(page, "A.confirmed");
    await page.getByRole("combobox", { name: "Care setting" }).selectOption("inpatient");
    await page.waitForURL(/setting=inpatient/);
    await expect.poll(() => kpi(page, "A.confirmed")).not.toBe(all);
    expect(await kpi(page, "A.visits")).toBe(0);
    await page.getByRole("combobox", { name: "Handoff", exact: true }).selectOption("H10");
    await page.waitForURL(/handoff=H10/);
    await page.goto("/monitoring?handoff=H5");
    const h5 = await kpi(page, "A.confirmed");
    expect(h5).toBeGreaterThan(0);
    expect(h5).toBeLessThan(all);
  });

  test("CSV and PDF exports download aggregated numbers only", async ({ page }) => {
    const [csv] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Export CSV" }).click()]);
    expect(csv.suggestedFilename()).toMatch(/^monitoring_.*\.csv$/);
    const text = fs.readFileSync((await csv.path())!, "utf8");
    expect(text).toContain("Metric id");
    expect(text).toContain("B.handoff.H5");
    expect(text).toContain("Definitions");
    expect(text).not.toMatch(/DEMO-\d|DEMO-H\d/);
    for (const n of STAFF_NAMES) expect(text).not.toContain(n);

    const [pdf] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Export PDF" }).click()]);
    expect(pdf.suggestedFilename()).toMatch(/\.pdf$/);
    const buf = fs.readFileSync((await pdf.path())!);
    expect(buf.subarray(0, 5).toString()).toBe("%PDF-");
    expect(buf.length).toBeGreaterThan(20_000);
    if (fs.existsSync(path.dirname(QA_DIR))) {
      fs.mkdirSync(QA_DIR, { recursive: true });
      fs.writeFileSync(path.join(QA_DIR, "sample-report.pdf"), buf);
    }
  });

  test("no staff names on the page", async ({ page }) => {
    const main = await page.locator("main").innerText();
    for (const n of STAFF_NAMES) expect(main).not.toContain(n);
  });

  test("screenshots", async ({ page }) => {
    test.skip(!fs.existsSync(path.dirname(QA_DIR)), "QA folder not present");
    test.setTimeout(180_000);
    fs.mkdirSync(QA_DIR, { recursive: true });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ colorScheme: "light" });
    await page.goto("/monitoring");
    await page.screenshot({
      path: path.join(QA_DIR, "monitoring-1440-light.png"),
      fullPage: true,
    });
    const base = new URL(page.url());
    await page.context().addCookies([{ name: "rr_theme", value: "dark", domain: base.hostname, path: "/" }]);
    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto("/monitoring");
    await page.screenshot({
      path: path.join(QA_DIR, "monitoring-1440-dark.png"),
      fullPage: true,
    });
    await page.context().addCookies([{ name: "rr_theme", value: "light", domain: base.hostname, path: "/" }]);
    await page.emulateMedia({ colorScheme: "light" });
    await page.setViewportSize({ width: 360, height: 780 });
    await page.goto("/monitoring");
    await page.screenshot({
      path: path.join(QA_DIR, "monitoring-360-light.png"),
      fullPage: true,
    });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  });
});

test("roles without monitoring.view are turned away", async ({ page }) => {
  await login(page, "nurse", "/wards");
  await page.goto("/monitoring");
  await expect(page).toHaveURL(/\/forbidden/);
  const res = await page.request.get("/api/monitoring/export.csv");
  expect(res.status()).toBe(403);
});
