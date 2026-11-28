import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { OUT, demoLogin, findPatient } from "./ux-helpers";

const fixtures = JSON.parse(fs.readFileSync(path.join(__dirname, "../../scripts/fixtures/records.json"), "utf8")) as {
  identity?: { mrn?: string; rawName?: string };
}[];
const nameOf = (mrn: string) => fixtures.find((r) => r.identity?.mrn === mrn)?.identity?.rawName ?? mrn;

const GROUPS: { n: string; group: string; mrn: string; phone?: boolean }[] = [
  { n: "01", group: "newborn", mrn: "DEMO-000402", phone: true },
  { n: "02", group: "child-under-7", mrn: "DEMO-000410" },
  { n: "03", group: "child-7-to-11", mrn: "DEMO-000409" },
  { n: "04", group: "adolescent", mrn: "DEMO-000512" },
  { n: "05", group: "adult", mrn: "DEMO-000309", phone: true },
  { n: "06", group: "elderly", mrn: "DEMO-000606" },
  { n: "07", group: "elderly-no-fingerprint-visual", mrn: "DEMO-000303", phone: true },
  { n: "08", group: "emergency-alias", mrn: "DEMO-TMP-0003" },
  { n: "09", group: "no-documents", mrn: "DEMO-000507" },
  { n: "10", group: "name-alert-pair", mrn: "DEMO-000408" },
  { n: "11", group: "minor-with-national-id", mrn: "DEMO-001234" },
];

const CONTEXT = process.env.UX_CONTEXT ?? "med_admin";

test("identity plan gallery", async ({ page }) => {
  test.setTimeout(240_000);
  const dir = path.join(OUT, "idplan");
  fs.mkdirSync(dir, { recursive: true });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/login");
  await demoLogin(page, "nurse");
  const results: unknown[] = [];
  for (const g of GROUPS) {
    const id = await findPatient(page, nameOf(g.mrn), g.mrn);
    const plan = await (await page.request.get(`/api/patients/${id}/id-plan?context=${CONTEXT}`)).json();
    const profRes = await page.request.get(`/api/patients/${id}/id-profile`);
    const profile = profRes.ok() ? await profRes.json() : { status: profRes.status() };
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/patients/${id}/verify?context=${CONTEXT}&entry=search`);
    const panel = page.getByRole("complementary", { name: "Identity check plan" });
    await expect(panel).toBeVisible();
    const panelText = (await panel.innerText()).replace(/\s+\n/g, "\n");
    const stepText = (await page.locator("main").innerText()).slice(0, 4000);
    await page.screenshot({ path: path.join(dir, `${g.n}-${g.group}.png`), fullPage: true });
    if (g.phone) {
      await page.setViewportSize({ width: 360, height: 780 });
      await page.reload();
      await expect(panel).toBeVisible();
      await page.screenshot({ path: path.join(dir, `${g.n}-${g.group}-360.png`), fullPage: true });
    }
    results.push({ ...g, name: nameOf(g.mrn), context: CONTEXT, plan, profile, panelText, biometricShown: /Not available on this system/.test(stepText + panelText) });
  }
  fs.writeFileSync(path.join(dir, "plans.json"), JSON.stringify(results, null, 1));
});
