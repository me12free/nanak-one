import { expect, test, type Page } from "@playwright/test";
import { login } from "./helpers";

type Plan = {
  version: string;
  ageBand: string;
  requiredPasses: number;
  methods: { method: string; why: string }[];
  excluded: { method: string; reason: string }[];
  unavailable: { method: string; why: string }[];
  overrideExpected: boolean;
  notes: string[];
};

async function patientId(page: Page, q: string, displayName: string): Promise<string> {
  const res = await page.request.get(`/api/patients?q=${encodeURIComponent(q)}&limit=20`);
  expect(res.ok()).toBeTruthy();
  const hit = ((await res.json()) as { id: string; displayName: string }[]).find((p) => p.displayName === displayName);
  expect(hit, displayName).toBeTruthy();
  return hit!.id;
}

async function plan(page: Page, id: string, context = "med_admin"): Promise<Plan> {
  const res = await page.request.get(`/api/patients/${id}/id-plan?context=${context}`);
  expect(res.ok()).toBeTruthy();
  return (await res.json()) as Plan;
}

test("the wristband is never a method in any plan", async ({ page }) => {
  await login(page, "nurse");
  for (const [q, name] of [
    ["Mohammed Ahmed", "AHMED, Mohammed"],
    ["Harpreet Kaur", "KAUR, Harpreet"],
    ["Kevin Omondi", "OMONDI, Kevin"],
  ] as const) {
    const p = await plan(page, await patientId(page, q, name));
    expect(p.version).toBe("p1");
    expect(p.methods.map((m) => m.method)).not.toContain("wristband");
    expect(p.requiredPasses).toBe(2);
  }
});

test("newborn: mother's number first, face check advice only, no photo, no spoken check", async ({ page }) => {
  await login(page, "nurse");
  const p = await plan(page, await patientId(page, "Baby of Mary Wanjiku Kamau", "KAMAU, Baby of Mary Wanjiku"));
  expect(p.ageBand).toBe("neonate_lt_3m");
  expect(p.methods[0].method).toBe("mother_mrn");
  const excluded = p.excluded.map((e) => e.method);
  expect(excluded).toEqual(expect.arrayContaining(["photo_compare", "patient_states_name_dob"]));
  const face = [...p.methods, ...p.unavailable].find((m) => m.method === "biometric");
  if (face && p.methods.includes(face)) expect(face.why).toMatch(/advice only/);
});

test("elderly patient with no usable fingerprints and visual impairment: spoken checks first, never asked to read the wristband", async ({ page }) => {
  await login(page, "nurse");
  const id = await patientId(page, "Harpreet Kaur", "KAUR, Harpreet");
  const p = await plan(page, id);
  expect(p.methods[0].method).toBe("patient_states_name_dob");
  expect(p.notes.join(" ")).toMatch(/Never ask the patient to read or check the wristband/);

  await page.goto(`/patients/${id}/verify?context=med_admin&entry=search`);
  const panel = page.getByRole("complementary", { name: "Identity check plan" });
  await expect(panel).toBeVisible();
  await expect(panel).toContainText(/Never ask the patient to read or check the wristband/);
  await expect(panel).toContainText("Not used for this patient");
  await expect(page.getByText("Harpreet")).toHaveCount(0);
});

test("unconscious emergency patient: two checks, override expected, reason required", async ({ page }) => {
  await login(page, "nurse");
  const id = await patientId(page, "Unknown male ED-03", "ED-03, Unknown male");
  const p = await plan(page, id, "chart_open");
  expect(p.requiredPasses).toBe(2);
  expect(p.overrideExpected).toBe(true);
  expect(p.methods.map((m) => m.method)).not.toContain("patient_states_name_dob");
  expect(p.methods.map((m) => m.method)).not.toContain("id_document");

  await page.goto(`/patients/${id}/verify?context=chart_open&entry=search`);
  const override = page.getByRole("button", { name: /Override/ }).first();
  await expect(override).toBeVisible();
});

test("child: the guardian is asked first and a child under 7 is not asked to state their own name", async ({ page }) => {
  await login(page, "nurse");
  const p = await plan(page, await patientId(page, "Zainab Yusuf", "YUSUF, Zainab"));
  expect(p.ageBand).toBe("child");
  expect(p.methods[0].method).toBe("guardian_confirms");
  expect(p.methods.map((m) => m.method)).not.toContain("patient_states_name_dob");
  for (const m of p.methods) expect(m.why).not.toMatch(/national id/i);
});

test("chart open outside a name alert needs one check; inside an alert group it needs two", async ({ page }) => {
  await login(page, "nurse");
  const lone = await plan(page, await patientId(page, "Daniel Mutua", "MUTUA, Daniel"), "chart_open");
  expect(lone.requiredPasses).toBe(1);
  const alert = await plan(page, await patientId(page, "Mohammed Ahmed", "AHMED, Mohammed"), "chart_open");
  expect(alert.requiredPasses).toBe(2);
});
