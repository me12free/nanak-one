import { expect, test } from "@playwright/test";
import { login } from "./helpers";

const MOHAMMED = { q: "Mohammed Ahmed", displayName: "AHMED, Mohammed", given: "Mohammed", family: "Ahmed", dob: "1971-02-03" };

test("before the check, the verify page sends neither the patient's name nor date of birth to the browser", async ({ page }) => {
  // A user who has not checked this patient in this run, so no verification is active yet.
  await login(page, "nurse2");
  const res = await page.request.get(`/api/patients?q=${encodeURIComponent(MOHAMMED.q)}&limit=20`);
  const id = ((await res.json()) as { id: string; displayName: string }[]).find((p) => p.displayName === MOHAMMED.displayName)!.id;
  const url = `/patients/${id}/verify?context=chart_open&entry=search`;

  // `next dev` adds React debug rows (server component props, awaited query results) that production builds strip,
  // so the raw payload is checked for the client props that carried the answers, and the rendered page for the values.
  const rsc = await (await page.request.get(url, { headers: { RSC: "1" } })).text();
  expect(rsc).toContain("Check this is the right patient");
  for (const key of ['"firstName"', '"birthYear"', '"confirmSubject":{"patientId":"' + id + '","']) expect(rsc).not.toContain(key);

  await page.goto(url);
  await expect(page.getByRole("heading", { level: 1, name: "Check this is the right patient" })).toBeVisible();
  const dom = await page.evaluate(() => {
    const clone = document.documentElement.cloneNode(true) as HTMLElement;
    clone.querySelectorAll("script").forEach((n) => n.remove());
    return clone.outerHTML;
  });
  for (const secret of [MOHAMMED.given, MOHAMMED.family, MOHAMMED.dob, "1971"]) expect(dom).not.toContain(secret);

  const card = await page.request.get(`/api/patients/${id}/confirm-card`);
  expect(card.status()).toBe(428);
});
