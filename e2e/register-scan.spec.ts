import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { login } from "./helpers";

// Every specimen matches a seeded demo patient, so scanning and then searching finds the existing file.
const FIXTURES = path.join(__dirname, "fixtures", "docscan");
const SHOTS = process.env.DOCSCAN_SHOTS;

test.describe.configure({ mode: "serial" });
test.setTimeout(180_000);

async function snap(page: Page, anchor: ReturnType<Page["getByRole"]>, file: string) {
  await anchor.evaluate((el) => el.scrollIntoView({ block: "start" }));
  await page.evaluate(() => window.scrollBy(0, -80));
  await page.screenshot({ path: file });
}

async function open(page: Page) {
  await login(page, "clerk", "/register");
  await page.goto("/register");
  // The first click can land before hydration on a cold dev server, so retry until the scanner opens.
  await expect(async () => {
    await page.getByRole("button", { name: "Scan a document" }).click();
    await expect(page.getByRole("heading", { name: "Scan a document" })).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
}

async function read(page: Page, file: string, opts: { tile?: string; side?: "Back, with the code lines" | "Front"; shot?: string } = {}) {
  if (opts.tile) {
    await page.getByText(opts.tile, { exact: true }).click();
    await expect(page.getByRole("radio", { name: new RegExp(`^${opts.tile}`) })).toBeChecked();
  }
  if (opts.side) await page.getByText(opts.side, { exact: true }).click();
  if (opts.shot) await snap(page, page.getByRole("heading", { name: "Scan a document" }), path.join(opts.shot, "01-picker.png"));
  await page.getByLabel("Upload a photo of the document").setInputFiles(path.join(FIXTURES, file));
  await page.getByRole("button", { name: "Read this document" }).click();
  await expect(page.getByRole("button", { name: "Start again" })).toBeVisible({ timeout: 120_000 });
}

const list = (page: Page) => page.getByRole("list", { name: "Details read from the document" });

async function useAndSearch(page: Page, mrn: string, shot?: string) {
  await page.getByRole("button", { name: "Use these details" }).click();
  await expect(page.getByRole("button", { name: "Use these details" })).toHaveCount(0);
  if (shot) await snap(page, page.getByLabel("Given name"), path.join(shot, "03-prefilled.png"));
  await page.getByRole("button", { name: "Search before creating" }).click();
  await expect(page.getByLabel("Possible existing patients")).toContainText(mrn, { timeout: 20_000 });
  if (shot) await snap(page, page.getByRole("heading", { name: /possible existing/ }), path.join(shot, "04-existing-file-found.png"));
}

test("national ID back and front merge, then the existing file is found (KAMAU, Mary Wanjiku)", async ({ page }, info) => {
  const shot = SHOTS ? path.join(SHOTS, info.project.name === "phone" ? "360" : "1440") : undefined;
  if (shot) await page.setViewportSize(info.project.name === "phone" ? { width: 360, height: 780 } : { width: 1440, height: 900 });
  await open(page);
  await read(page, "id-back-DEMO-000401.png", { tile: "National ID", side: "Back, with the code lines", shot });
  await expect(list(page).getByRole("listitem").filter({ hasText: "Date of birth" })).toContainText("Verified by check digit");
  await page.getByRole("button", { name: "Scan the front too" }).click();
  await read(page, "id-front-DEMO-000401.png");
  await expect(page.getByText(/Read from the back \(code lines\) and the front/)).toBeVisible();
  await expect(page.getByRole("list", { name: "Fields where the sides disagree" })).toHaveCount(0);
  if (shot) await snap(page, page.getByRole("heading", { name: "Scan a document" }), path.join(shot, "02-review.png"));
  await page.getByRole("button", { name: "Use these details" }).click();
  await expect(page.getByLabel("Given name")).toHaveValue("Mary");
  await expect(page.getByLabel("Middle names (optional)")).toHaveValue("Wanjiku");
  await expect(page.getByLabel("Family name")).toHaveValue("Kamau");
  await expect(page.getByLabel("Date of birth", { exact: true })).toHaveValue("1990-05-12");
  await expect(page.getByRole("radio", { name: "Female", exact: true })).toBeChecked();
  await expect(page.getByLabel("National ID (optional)")).toHaveValue(/^ID-?DEMO-?1101$/);
  await expect(page.getByLabel("Phone (optional)")).toHaveValue("");
  if (shot) await snap(page, page.getByLabel("Given name"), path.join(shot, "03-prefilled.png"));
  await page.getByRole("button", { name: "Search before creating" }).click();
  await expect(page.getByLabel("Possible existing patients")).toContainText("DEMO-000401", { timeout: 20_000 });
  if (shot) await snap(page, page.getByRole("heading", { name: /possible existing/ }), path.join(shot, "04-existing-file-found.png"));
});

test("sides that disagree are shown and not filled", async ({ page }) => {
  await open(page);
  await read(page, "id-back-DEMO-000401.png", { tile: "National ID", side: "Back, with the code lines" });
  await page.getByRole("button", { name: "Scan the front too" }).click();
  await read(page, "id-front-DEMO-000302.png");
  const conflicts = page.getByRole("list", { name: "Fields where the sides disagree" });
  await expect(conflicts).toContainText("Family name");
  await expect(conflicts).toContainText("Date of birth");
  await page.getByRole("button", { name: "Use these details" }).click();
  await expect(page.getByLabel("Family name")).toHaveValue("");
  await expect(page.getByLabel("Date of birth", { exact: true })).toHaveValue("");
});

test("national ID back alone finds AHMED, Mohamed", async ({ page }) => {
  await open(page);
  await read(page, "id-back-DEMO-000417.png", { tile: "National ID", side: "Back, with the code lines" });
  await useAndSearch(page, "DEMO-000417");
  await expect(page.getByLabel("Date of birth", { exact: true })).toHaveValue("1958-10-11");
});

test("national ID front alone finds KAUR, Gurpreet, every field to check", async ({ page }) => {
  await open(page);
  await read(page, "id-front-DEMO-000302.png", { tile: "National ID", side: "Front" });
  await expect(list(page).getByText("Verified by check digit")).toHaveCount(0);
  await useAndSearch(page, "DEMO-000302");
});

test("passport finds AHMED, Mohammed", async ({ page }) => {
  await open(page);
  await read(page, "passport-DEMO-000233.png", { tile: "Passport" });
  await useAndSearch(page, "DEMO-000233");
  await expect(page.getByLabel("National ID (optional)")).toHaveValue("");
});

test("birth certificate fills the child and the mother, and finds OMONDI, Kevin", async ({ page }) => {
  await open(page);
  await read(page, "birth-certificate-DEMO-000407.png", { tile: "Birth certificate" });
  await page.getByRole("button", { name: "Use these details" }).click();
  await expect(page.getByLabel("Birth certificate (optional)")).toHaveValue("9900407");
  await expect(page.getByLabel("Guardian's name, for a child (optional)")).toHaveValue("Beatrice Achieng Omondi");
  await expect(page.getByLabel("Date of birth", { exact: true })).toHaveValue("2019-08-14");
  await page.getByRole("button", { name: "Search before creating" }).click();
  await expect(page.getByLabel("Possible existing patients")).toContainText("DEMO-000407", { timeout: 20_000 });
});

test("birth notification finds OMONDI, Kevin", async ({ page }) => {
  await open(page);
  await read(page, "birth-notification-DEMO-000407.png", { tile: "Birth notification" });
  await useAndSearch(page, "DEMO-000407");
});

test("SHA card finds KAMAU, Mary Wanjiku, and a field can be left out", async ({ page }) => {
  await open(page);
  await read(page, "sha-card-DEMO-000401.png", { tile: "SHA or NHIF card" });
  await list(page).getByRole("checkbox", { name: /Date of birth/ }).uncheck();
  await page.getByRole("button", { name: "Use these details" }).click();
  await expect(page.getByLabel("SHA number (optional)")).toHaveValue("SHA-DEMO-2101");
  await expect(page.getByLabel("Date of birth", { exact: true })).toHaveValue("");
  await page.getByRole("button", { name: "Search before creating" }).click();
  await expect(page.getByLabel("Possible existing patients")).toContainText("DEMO-000401", { timeout: 20_000 });
});

test("refugee card ticks No Kenyan documents and finds MOSES, Odhiambo", async ({ page }) => {
  await open(page);
  await read(page, "refugee-card-DEMO-000708.png", { tile: "Refugee or alien card" });
  await page.getByRole("button", { name: "Use these details" }).click();
  await expect(page.getByRole("checkbox", { name: /No Kenyan documents/ })).toBeChecked();
  await expect(page.getByLabel("Family name")).toHaveValue("Moses");
  await page.getByRole("button", { name: "Search before creating" }).click();
  await expect(page.getByLabel("Possible existing patients")).toContainText("DEMO-000708", { timeout: 20_000 });
});

test("the photo is never uploaded", async ({ page }) => {
  const posts: string[] = [];
  page.on("request", (r) => {
    if (r.method() !== "GET") posts.push(r.url());
  });
  await open(page);
  await read(page, "id-back-DEMO-000401.png", { tile: "National ID", side: "Back, with the code lines" });
  await page.getByRole("button", { name: "Use these details" }).click();
  expect(posts).toEqual([]);
});

test("layout at 1366x768: form, scan bar and match panel above the fold", async ({ page }, info) => {
  test.skip(!SHOTS || info.project.name !== "desktop", "screenshots only");
  await page.setViewportSize({ width: 1366, height: 768 });
  await login(page, "clerk", "/register");
  await page.goto("/register");
  await expect(page.getByRole("button", { name: "Search before creating" })).toBeInViewport();
  await page.screenshot({ path: path.join(SHOTS!, "1366", "01-register.png") });
  await open(page);
  await read(page, "id-back-DEMO-000401.png", { tile: "National ID", side: "Back, with the code lines" });
  await page.getByRole("button", { name: "Use these details" }).click();
  await page.getByRole("button", { name: "Search before creating" }).click();
  await expect(page.getByLabel("Possible existing patients")).toContainText("DEMO-000401", { timeout: 20_000 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: path.join(SHOTS!, "1366", "02-register-found.png") });
});
