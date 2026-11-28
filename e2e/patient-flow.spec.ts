import { expect, test } from "@playwright/test";
import postgres from "postgres";
import { env } from "../src/lib/env";
import { login } from "./helpers";

// Fixture setup goes straight to the database so this spec covers the move, discharge and follow-up screens;
// the identity check screens have their own specs. DEMO-001230 is a Fatuma Hassan who is not admitted,
// and the Medical Ward already has a Fatuma Hassan.
const MRN = "DEMO-001230";
let sql: postgres.Sql;
let patientId: string;
let oldBed: string;

function dbUrl(): string {
  return env().databaseUrl;
}

async function verifiedFor(username: string) {
  await sql`
    INSERT INTO verification_events (patient_id, user_id, context, entry, plan, steps, passes, required_passes, result, valid_until)
    SELECT ${patientId}, id, 'chart_open', 'search', ${sql.json({ source: "e2e" })}, ${sql.json([])}, 2, 2, 'verified', now() + interval '20 minutes'
    FROM users WHERE username = ${username}`;
}

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  sql = postgres(dbUrl(), { max: 1 });
  [{ id: patientId }] = await sql<{ id: string }[]>`SELECT id FROM patients WHERE mrn = ${MRN}`;
  await sql`UPDATE admissions SET discharged_at = now() WHERE patient_id = ${patientId} AND discharged_at IS NULL`;
  await sql`UPDATE queue_tickets SET status = 'no_show', closed_at = now() WHERE patient_id = ${patientId} AND status IN ('waiting','called')`;
  await sql`UPDATE appointments SET status = 'missed' WHERE patient_id = ${patientId} AND status = 'booked'`;
  const [{ id: sur }] = await sql<{ id: string }[]>`SELECT id FROM wards WHERE code = 'SUR'`;
  const [{ bed }] = await sql<{ bed: string }[]>`
    SELECT b::text AS bed FROM generate_series(24, 1, -1) b
    WHERE NOT EXISTS (SELECT 1 FROM admissions a WHERE a.ward_id = ${sur} AND a.bed_label = b::text AND a.discharged_at IS NULL) LIMIT 1`;
  oldBed = bed;
  await sql`INSERT INTO admissions (patient_id, ward_id, bed_label, admitted_at, primary_diagnosis)
    VALUES (${patientId}, ${sur}, ${bed}, now() - interval '2 days', 'Acute appendicitis, after appendicectomy')`;
  for (const u of ["nurse.demo", "doctor.demo", "clerk.demo"]) await verifiedFor(u);
});

test.afterAll(async () => {
  await sql?.end();
});

test("move to another ward warns about a similar name, frees the old bed and shows the moved badge", async ({ page }) => {
  await login(page, "nurse", `/patients/${patientId}`);
  await page.getByRole("button", { name: "Move bed or ward" }).click();
  const dialog = page.getByRole("dialog", { name: "Move bed or ward" });
  await dialog.getByLabel("Ward").selectOption({ label: await dialog.getByLabel("Ward").locator("option", { hasText: "Medical Ward" }).innerText() });
  await expect(dialog.getByRole("alert").filter({ hasText: /Medical Ward already has .*Name alert will be raised/ })).toBeVisible();
  const bed = dialog.getByLabel("Bed (free beds only)");
  await bed.selectOption({ index: 1 });
  await dialog.getByLabel("Reason").fill("Post-operative fever, medical review");
  await expect(dialog.getByTestId("move-summary")).toContainText(`Bed ${oldBed} on Surgical Ward becomes free`);
  await dialog.getByRole("button", { name: "Move patient" }).click();
  await expect(page.getByTestId("moved-badge")).toContainText(`Moved from Bed ${oldBed} (Surgical Ward)`);
  await expect(page.getByTestId("handover-note")).toContainText("Handover from Surgical Ward");

  const [{ n }] = await sql<{ n: number }[]>`
    SELECT count(*)::int AS n FROM admissions a JOIN wards w ON w.id = a.ward_id WHERE w.code = 'SUR' AND a.bed_label = ${oldBed} AND a.discharged_at IS NULL`;
  expect(n).toBe(0);
  const [{ id: med }] = await sql<{ id: string }[]>`SELECT id FROM wards WHERE code = 'MED'`;
  await page.goto(`/wards/${med}`);
  await expect(page.locator("a[aria-label*='recently moved from bed']").first()).toBeVisible();
});

test("discharge with follow-up, expected today in the queue, arrival on the same record, full stay on the journey tab", async ({ page }) => {
  await login(page, "doctor", `/patients/${patientId}`);
  await page.getByRole("button", { name: "Discharge" }).click();
  const dialog = page.getByRole("dialog", { name: "Discharge" });
  await dialog.getByLabel("Clinic").selectOption("OPD-GENERAL");
  await dialog.getByRole("button", { name: "Discharge patient" }).click();
  await expect(page.getByTestId("discharge-draft")).toBeVisible();
  await page.getByRole("button", { name: "Done" }).click();

  await page.context().clearCookies();
  await login(page, "clerk", "/queues/OPD-GENERAL");
  const expected = page.getByTestId("expected-today");
  await expect(expected).toContainText("Expected today");
  const row = expected.locator("li").filter({ hasText: /Fatuma/ }).filter({ has: page.getByRole("button", { name: "Arrived: add to queue" }) });
  await row.first().getByRole("button", { name: "Arrived: add to queue" }).click();
  await expect(expected.locator("li").filter({ hasText: /Fatuma/ }).filter({ hasText: "Arrived" }).first()).toBeVisible();

  await page.context().clearCookies();
  await login(page, "doctor", `/patients/${patientId}/journey`);
  const stay = page.getByTestId("stay-timeline");
  for (const t of ["Admitted to Surgical Ward", "Moved from bed", "Discharged from Medical Ward", "Follow-up booked", "Attended follow-up", "Arrived at OPD-GENERAL"]) {
    await expect(stay).toContainText(t);
  }
});
