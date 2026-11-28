import path from "node:path";
import { expect, test } from "@playwright/test";
import postgres from "postgres";
import { env } from "../src/lib/env";
import { login, passIdentityCheck } from "./helpers";

// The golden record (npm run demo:journey): AHMED, Mohamed, DEMO-000417, Medical Ward bed 9.
test.use({ viewport: { width: 1440, height: 900 } });

const SECTIONS = [
  "demographics",
  "contacts",
  "payer",
  "identifiers",
  "care-team",
  "problems",
  "medicines",
  "vitals",
  "trends",
  "appointments",
  "visits",
  "identity-history",
  "flags",
];

test("golden patient profile shows every section after the identity check", async ({ page }) => {
  const sql = postgres(env().databaseUrl, { max: 1 });
  const [{ id }] = await sql<{ id: string }[]>`SELECT id FROM patients WHERE mrn = 'DEMO-000417'`;
  await sql`UPDATE verification_events SET valid_until = now() WHERE patient_id = ${id} AND user_id = (SELECT id FROM users WHERE username = 'doctor.demo') AND valid_until > now()`;
  await sql.end();

  await login(page, "doctor", `/patients/${id}/profile`);
  await expect(page).toHaveURL(/\/verify\?/);
  await passIdentityCheck(page, { name: "Mohamed Ahmed", dob: "1958-10-11", nationalId: "ID-DEMO-1002", phone: "+254700000002" });
  await page.goto(`/patients/${id}/profile`);

  await expect(page.getByTestId("allergy-banner")).toContainText(/Penicillin/i);
  for (const s of SECTIONS) await expect(page.getByTestId(`profile-${s}`)).toBeVisible();
  await expect(page.getByTestId("profile-demographics")).toContainText("Kiswahili");
  await expect(page.getByTestId("profile-contacts")).toContainText("Amina Ahmed");
  await expect(page.getByTestId("profile-payer")).toContainText("SHA");
  await expect(page.getByTestId("profile-care-team")).toContainText("bed 9");
  await expect(page.getByTestId("profile-trends").locator("svg")).not.toHaveCount(0);
  await expect(page.getByTestId("profile-trends")).toContainText("9.1 > 8.2 > 7.4");
  await expect(page.getByTestId("profile-identity-history")).toContainText("Name alert with");
  await expect(page.getByTestId("profile-appointments")).toContainText("Diabetes clinic");
  await expect(page.getByTestId("profile-visits")).toContainText("Chest X-ray report");
  await expect(page.getByRole("navigation", { name: "Patient sections" }).getByRole("link").first()).toHaveText(/Profile/);

  await page.mouse.move(1200, 600);
  await page.screenshot({ path: path.join(__dirname, "../../ops/qa/profile/profile-1440.png") });
  await page.getByTestId("profile-demographics").locator("xpath=..").screenshot({ path: path.join(__dirname, "../../ops/qa/profile/profile-1440-sections.png") });
});
