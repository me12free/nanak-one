import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import postgres from "postgres";
import { env } from "../src/lib/env";
import { login, passIdentityCheck } from "./helpers";

// Synthetic outpatient: CHEGE, Charles, DEMO-001033, male, born 1962-05-05.
const MRN = "DEMO-001033";
const WHO = { name: "Charles Chege", dob: "1962-05-05", nationalId: "ID-DEMO-3018", phone: "+254700000133" };
const SHOTS = path.join(__dirname, "../../ops/qa/notes");
const fixture = (f: string) => fs.readFileSync(path.join(__dirname, "fixtures/notes", f), "utf8");

test.use({ viewport: { width: 1440, height: 900 } });
test.describe.configure({ mode: "serial", timeout: 120_000 });

const sql = postgres(env().databaseUrl, { max: 1 });
let patientId = "";

test.beforeAll(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const [p] = await sql<{ id: string }[]>`SELECT id FROM patients WHERE mrn = ${MRN}`;
  patientId = p.id;
  await sql`UPDATE verification_events SET valid_until = now() WHERE patient_id = ${patientId} AND user_id = (SELECT id FROM users WHERE username = 'doctor.demo') AND valid_until > now()`;
});

test.afterAll(async () => {
  await sql.end();
});

async function openNotes(page: Page) {
  await login(page, "doctor", `/patients/${patientId}/notes`);
  const verifying = await Promise.race([
    page.waitForURL(/\/verify\?/, { timeout: 30_000 }).then(() => true),
    page.getByRole("heading", { name: "Clinical notes" }).waitFor({ timeout: 30_000 }).then(() => false),
  ]);
  if (verifying) {
    await passIdentityCheck(page, WHO);
    await page.goto(`/patients/${patientId}/notes`);
  }
  await expect(page.getByRole("heading", { name: "Clinical notes" })).toBeVisible({ timeout: 30_000 });
}

async function startConsultation(page: Page): Promise<string> {
  await page.getByRole("button", { name: "Start note" }).click();
  const dialog = page.getByRole("dialog", { name: "Start a note" });
  await dialog.getByLabel(/Consultation note \(SOAP\)/).check();
  await dialog.getByRole("button", { name: "Start", exact: true }).click();
  await page.waitForURL(/\/notes\/[0-9a-f-]{36}$/);
  return page.url().split("/").pop()!;
}

async function draftFrom(page: Page, transcript: string) {
  await page.getByLabel("Patient told the conversation is being transcribed").check();
  await page.getByLabel("Transcript", { exact: true }).fill(transcript);
  const done = page.waitForResponse((r) => r.url().includes("/structure") && r.request().method() === "POST");
  await page.getByRole("button", { name: /Draft note from conversation|Check conversation for identity cues/ }).click();
  expect((await done).status()).toBe(200);
}

/** With AI off, store what a validated Claude reply would leave on the note, so the review flow is exercised end to end. */
async function seedAiDraft(noteId: string) {
  const ai = (original: string, quote: string) => ({ state: "ai_draft", original, quotes: [quote], confidence: "high" });
  const fields = {
    chiefComplaint: "Cough for 5 days with night fevers and right-sided pleuritic chest pain",
    medications: "Amlodipine 5 mg every morning; paracetamol for fever",
    allergies: "Penicillin (rash)",
    examination: "Temp 38.4, RR 24, SpO2 94%. Crackles at the right lung base",
    assessment: "Right lower lobe pneumonia",
    plan: "Chest X-ray, full blood count. Doxycycline 100 mg twice daily for 7 days",
  };
  const aiFields = {
    chiefComplaint: ai(fields.chiefComplaint, "I have had a cough for five days"),
    medications: ai(fields.medications, "I take amlodipine 5 mg every morning"),
    allergies: ai(fields.allergies, "penicillin gives me a rash"),
    examination: ai(fields.examination, "temperature is 38.4, respiratory rate 24"),
    assessment: ai(fields.assessment, "I think this is a right lower lobe pneumonia"),
    plan: ai(fields.plan, "start doxycycline 100 mg twice daily for seven days"),
  };
  await sql`
    UPDATE clinical_notes SET fields = fields || ${sql.json(fields)}, ai_fields = ${sql.json(aiFields)}, version = version + 1
    WHERE id = ${noteId}`;
}

test("consultation note: listen or paste, AI draft, accept, edit, remove, sign, cited in the summary", async ({ page }) => {
  await openNotes(page);
  const noteId = await startConsultation(page);
  await expect(page.getByRole("heading", { name: "Consultation note (SOAP)" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Start listening" })).toBeVisible();

  await draftFrom(page, fixture("consultation-en.txt"));
  await expect(page.getByTestId("wrong-patient-banner")).toHaveCount(0);
  if (!env().aiEnabled) {
    await seedAiDraft(noteId);
    await page.reload();
  }

  const drafts = page.locator('[data-state="ai_draft"]');
  await expect(drafts.first()).toBeVisible({ timeout: 30_000 });
  const keys = await drafts.evaluateAll((els) => els.map((e) => e.getAttribute("data-testid")!.replace("field-", "")));
  expect(keys.length).toBeGreaterThanOrEqual(3);
  await expect(page.getByText("AI draft").first()).toBeVisible();

  const first = page.getByTestId(`field-${keys[0]}`);
  await first.getByRole("button", { name: "Source" }).hover();
  await expect(first.getByRole("tooltip")).toContainText("From the conversation");
  await page.screenshot({ path: path.join(SHOTS, "notes-editor-1440.png") });
  await page.mouse.move(5, 5);
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.screenshot({ path: path.join(SHOTS, "notes-editor-1366.png") });
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.screenshot({ path: path.join(SHOTS, "notes-editor-768.png") });
  await page.setViewportSize({ width: 1440, height: 900 });

  await first.getByRole("button", { name: /^Accept / }).click();
  await expect(first).toHaveAttribute("data-state", "accepted");

  const second = page.getByTestId(`field-${keys[1]}`);
  const box = second.locator("textarea, input, select").first();
  await second.getByRole("button", { name: /^Edit / }).click();
  await expect(box).toBeFocused();
  await box.press("End");
  await box.pressSequentially(" (checked with patient)");
  await expect(second).toHaveAttribute("data-state", "edited");

  const third = page.getByTestId(`field-${keys[2]}`);
  await third.getByRole("button", { name: /^Remove / }).click();
  await expect(third).toHaveAttribute("data-state", "removed");
  await expect(third.locator("textarea, input, select").first()).toHaveValue("");

  if (keys.length > 3) {
    await page.getByRole("button", { name: "Accept all reviewed" }).click();
    await page.getByRole("button", { name: "I have read them, accept" }).click();
  }
  await expect(page.getByTestId("unreviewed-count")).toHaveText("All AI fields reviewed");
  const assessment = page.getByRole("textbox", { name: "Assessment and diagnosis", exact: true });
  if (!(await assessment.inputValue()).trim()) await assessment.fill("Right lower lobe pneumonia");
  await expect(page.getByTestId("save-state")).toHaveText("All changes saved", { timeout: 30_000 });

  await page.getByRole("button", { name: "Sign note" }).click();
  const dialog = page.getByRole("dialog", { name: "Sign this note" });
  await expect(dialog.getByRole("button", { name: "Sign note" })).toBeDisabled();
  await dialog.getByLabel("I have reviewed this note").check();
  await dialog.getByRole("button", { name: "Sign note" }).click();
  await expect(page.getByText("Note signed. It is now part of the patient's record.")).toBeVisible();
  await expect(page.locator(".pill-success", { hasText: "Signed" })).toBeVisible();
  await expect(page.getByLabel("Transcript", { exact: true })).toHaveCount(0);

  const [row] = await sql<{ status: string; source_record_id: string; transcript: string | null; ai_fields: Record<string, { state: string }> }[]>`
    SELECT status, source_record_id, transcript, ai_fields FROM clinical_notes WHERE id = ${noteId}`;
  expect(row.status).toBe("signed");
  expect(row.transcript).toBeNull();
  expect(row.ai_fields[keys[0]].state).toBe("accepted");
  expect(row.ai_fields[keys[1]].state).toBe("edited");
  expect(row.ai_fields[keys[2]].state).toBe("removed");

  await page.goto(`/patients/${patientId}`);
  const cite = page.locator(`a[data-record="${row.source_record_id}"]`).first();
  await expect(cite).toBeVisible();
  await expect(page.getByText(/Consultation note \(SOAP\)/).first()).toBeVisible();
  await cite.click();
  await expect(page.getByText("clinical_note").first()).toBeVisible();
});

test("a conversation that does not fit the patient raises the wrong-patient banner and a flag", async ({ page }) => {
  await openNotes(page);
  const noteId = await startConsultation(page);
  await draftFrom(page, fixture("wrong-patient-mrs-kaur.txt"));
  const banner = page.getByTestId("wrong-patient-banner");
  await expect(banner).toBeVisible();
  await expect(banner).toContainText("Possible wrong patient in this conversation");
  await expect(banner).toContainText("Mrs Kaur");
  await expect(banner.getByRole("link", { name: "Re-check identity" })).toBeVisible();
  await page.screenshot({ path: path.join(SHOTS, "notes-wrong-patient-1440.png") });
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.screenshot({ path: path.join(SHOTS, "notes-wrong-patient-1366.png") });
  await page.setViewportSize({ width: 1440, height: 900 });

  const [flag] = await sql<{ id: string; touchpoint: string; severity: string }[]>`
    SELECT f.id, f.touchpoint, f.severity FROM clinical_notes n JOIN consistency_flags f ON f.id = n.flag_id WHERE n.id = ${noteId}`;
  expect(flag.touchpoint).toBe("consultation");
  expect(flag.severity).toBe("high");

  await page.getByRole("textbox", { name: "Assessment and diagnosis", exact: true }).fill("Knee osteoarthritis");
  await page.getByRole("button", { name: "Sign note" }).click();
  const dialog = page.getByRole("dialog", { name: "Sign this note" });
  await dialog.getByLabel("I have reviewed this note").check();
  await expect(dialog.getByLabel(/I have re-checked the patient's identity/)).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Sign note" })).toBeDisabled();
  await dialog.getByRole("button", { name: "Cancel" }).click();

  await page.setViewportSize({ width: 768, height: 1024 });
  await page.screenshot({ path: path.join(SHOTS, "notes-wrong-patient-768.png") });

  await page.getByRole("button", { name: "Discard draft" }).click();
  await page.waitForURL(new RegExp(`/patients/${patientId}/notes$`));
  await page.screenshot({ path: path.join(SHOTS, "notes-list-768.png") });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.reload();
  await page.screenshot({ path: path.join(SHOTS, "notes-list-1440.png") });

  // Test cleanup only: close the flag this run raised so the shared demo data stays clean.
  await sql`
    UPDATE consistency_flags SET status = 'false_alarm', resolved_by = (SELECT id FROM users WHERE username = 'doctor.demo'), resolved_at = now(),
      resolution_reason = 'Automated test conversation', version = version + 1
    WHERE id = ${flag.id}`;
});

test("signed note is read-only and can be amended with a reason", async ({ page }) => {
  await openNotes(page);
  await page.getByTestId("notes-list").getByRole("link").filter({ hasText: "Signed" }).first().click();
  await expect(page.getByRole("button", { name: "Amend" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign note" })).toHaveCount(0);
  await page.screenshot({ path: path.join(SHOTS, "notes-signed-1440.png") });
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.screenshot({ path: path.join(SHOTS, "notes-signed-768.png") });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole("button", { name: "Amend" }).click();
  const dialog = page.getByRole("dialog", { name: "Amend this note" });
  await dialog.getByLabel("Reason for the amendment").fill("Added the follow-up interval");
  await dialog.getByRole("button", { name: "Start amendment" }).click();
  await expect(page.getByText("Amendment draft", { exact: true })).toBeVisible();
  await page.getByRole("textbox", { name: "Follow-up", exact: true }).fill("Review in 3 days");
  await expect(page.getByTestId("save-state")).toHaveText("All changes saved", { timeout: 30_000 });
  await page.getByRole("button", { name: "Sign note" }).click();
  const sign = page.getByRole("dialog", { name: "Sign this note" });
  await sign.getByLabel("I have reviewed this note").check();
  await sign.getByRole("button", { name: "Sign note" }).click();
  await expect(page.getByText("Note signed. It is now part of the patient's record.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "History" })).toBeVisible();
  await expect(page.locator(".pill-neutral", { hasText: "Replaced" }).first()).toBeVisible();
});
