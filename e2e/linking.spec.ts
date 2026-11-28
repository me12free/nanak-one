import { expect, test, type Page } from "@playwright/test";
import { login } from "./helpers";

type Item = {
  id: string;
  status: string;
  band: string;
  version: number;
  conflicts: string[];
  sourceRecord: { id: string; originRef: string; rawName: string; title: string };
  patient: { id: string; mrn: string; displayName: string };
};

async function queue(page: Page): Promise<Item[]> {
  const items: Item[] = [];
  let cursor: string | null = null;
  for (let i = 0; i < 20; i++) {
    const res = await page.request.get(`/api/link-queue${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`);
    expect(res.ok()).toBeTruthy();
    const body = (await res.json()) as { items: Item[]; nextCursor: string | null };
    items.push(...body.items);
    cursor = body.nextCursor;
    if (!cursor) break;
  }
  return items;
}

test("misspelt lab record waits for a human, is confirmed, then undone back to the queue", async ({ page }) => {
  await login(page, "clerk");
  const items = await queue(page);
  const item = items.find((i) => i.sourceRecord.originRef === "LAB-X-0001" && i.patient.mrn === "DEMO-000304");
  expect(item, "OTIYENO Brian lab record proposed for Brian Otieno").toBeTruthy();
  expect(item!.status).toBe("candidate");

  await page.goto(`/links/${item!.id}`);
  await expect(page.getByText("OTIYENO Brian").filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByText("OTIENO, Brian").filter({ visible: true }).first()).toBeVisible();
  await page.getByRole("button", { name: "Confirm link" }).click();
  const toast = page.getByText(/Record linked to OTIENO, Brian/);
  await expect(toast).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByText("Undone. The record is back in the queue.")).toBeVisible();

  const after = (await queue(page)).find((i) => i.sourceRecord.originRef === "LAB-X-0001" && i.patient.mrn === "DEMO-000304");
  expect(after?.status).toBe("candidate");
});

test("nothing is linked automatically: every engine suggestion starts as a candidate", async ({ page }) => {
  await login(page, "clerk");
  const items = await queue(page);
  expect(items.length).toBeGreaterThan(0);
  for (const i of items) expect(i.status).toBe("candidate");
});

test("same national ID with a different name is never suggested", async ({ page }) => {
  await login(page, "clerk");
  const items = await queue(page);
  expect(items.find((i) => i.sourceRecord.originRef === "LAB-X-0007")).toBeUndefined();
});

test("a nurse cannot decide links", async ({ page }) => {
  await login(page, "nurse");
  const res = await page.request.get("/api/link-queue");
  expect(res.status()).toBe(403);
});

test("the unresolvable G. Kaur result is not offered to either Gurpreet Kaur as strong", async ({ page }) => {
  await login(page, "clerk");
  const items = (await queue(page)).filter((i) => i.sourceRecord.originRef === "LAB-X-0003");
  for (const i of items) expect(i.band).not.toBe("strong");
});
