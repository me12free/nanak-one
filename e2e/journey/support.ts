import fs from "node:fs";
import path from "node:path";
import { expect, type Page } from "@playwright/test";
import { passIdentityCheck } from "../helpers";

type Ident = { mrn?: string; rawName: string; rawDob: string; phone?: string; nationalId?: string; givenName?: string; middleNames?: string; familyName?: string };
type Rec = { origin: string; identity: Ident };

const FIXTURES = path.join(__dirname, "..", "..", "scripts", "fixtures");
const records = JSON.parse(fs.readFileSync(path.join(FIXTURES, "records.json"), "utf8")) as Rec[];
const queue = JSON.parse(fs.readFileSync(path.join(FIXTURES, "queue.json"), "utf8")) as { tickets: { servicePoint: string; mrn: string }[] };

function person(mrn: string) {
  const reg = records.find((r) => r.identity.mrn === mrn && r.identity.familyName);
  if (!reg) throw new Error(`fixture patient ${mrn} not found`);
  const i = reg.identity;
  const given = [i.givenName, i.middleNames].filter(Boolean).join(" ");
  return {
    mrn,
    name: [i.givenName, i.middleNames, i.familyName].filter(Boolean).join(" "),
    displayName: `${(i.familyName ?? "").toUpperCase()}, ${given}`,
    dob: i.rawDob,
    nationalId: i.nationalId,
    phone: i.phone,
  };
}

function byName(name: string) {
  const r = records.find((x) => x.origin === "registration" && x.identity.mrn && x.identity.rawName === name);
  if (!r?.identity.mrn) throw new Error(`fixture registration for ${name} not found`);
  return person(r.identity.mrn);
}

export const MARY = byName("Mary Wanjiku Njoroge");
export const MOVED = person("DEMO-000604");
export const FOLLOW_UP = person("DEMO-001229");
export const GOLDEN = person("DEMO-000417");
export const MOHAMMED_AHMED = byName("Mohammed Ahmed");
export const OPD = "OPD-GENERAL";
export const QUEUE_PAIR = [byName("Mohammed Ali"), byName("Muhammad Ali")].filter((p) => queue.tickets.some((t) => t.servicePoint === OPD && t.mrn === p.mrn));

export async function shot(page: Page, dir: string, name: string) {
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await expect
    .poll(
      () =>
        page.evaluate(() =>
          Array.from(document.querySelectorAll("main img")).every((el) => {
            const img = el as HTMLImageElement;
            const r = img.getBoundingClientRect();
            const onScreen = r.bottom > 0 && r.top < window.innerHeight && r.width > 0;
            return !onScreen || (img.complete && img.naturalWidth > 0);
          }),
        ),
      { timeout: 20_000 },
    )
    .toBe(true);
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(dir, `${name}.png`) });
}

export async function findPatient(page: Page, q: string, displayName: string): Promise<{ id: string; displayName: string }> {
  const res = await page.request.get(`/api/patients?q=${encodeURIComponent(q)}&limit=20`);
  expect(res.ok()).toBeTruthy();
  const hit = ((await res.json()) as { id: string; displayName: string }[]).find((p) => p.displayName === displayName);
  expect(hit, `patient ${displayName}`).toBeTruthy();
  return hit!;
}

export async function findOrder(page: Page, patientId: string, code: string): Promise<string> {
  const res = await page.request.get(`/api/orders?patientId=${patientId}`);
  expect(res.ok()).toBeTruthy();
  const o = ((await res.json()) as { id: string; code: string }[]).find((x) => x.code === code);
  expect(o, `order ${code}`).toBeTruthy();
  return o!.id;
}

export type LinkItem = {
  id: string;
  status: string;
  band: string;
  sourceRecord: { origin: string; originRef: string; rawName: string };
  patient: { id: string; mrn: string; displayName: string };
};

/** The lab result written as a misspelt Mohamed Ahmed; falls back to any open lab suggestion when another tester already decided it. */
export async function findLinkItem(page: Page, originRef?: string): Promise<LinkItem> {
  const items: LinkItem[] = [];
  let cursor: string | null = null;
  for (let i = 0; i < 20; i++) {
    const res = await page.request.get(`/api/link-queue${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`);
    expect(res.ok()).toBeTruthy();
    const body = (await res.json()) as { items: LinkItem[]; nextCursor: string | null };
    items.push(...body.items);
    cursor = body.nextCursor;
    if (!cursor) break;
  }
  const open = items.filter((i) => i.status === "candidate");
  if (originRef) {
    const back = open.find((i) => i.sourceRecord.originRef === originRef);
    expect(back, `record ${originRef} back in the queue`).toBeTruthy();
    return back!;
  }
  const pick =
    open.find((i) => /^Moh?am+[ae]d Ahm/i.test(i.sourceRecord.rawName) && i.patient.displayName === "AHMED, Mohamed") ??
    open.find((i) => /ahm/i.test(i.sourceRecord.rawName) && i.sourceRecord.origin === "lab") ??
    open.find((i) => i.sourceRecord.origin === "lab");
  expect(pick, "an open lab suggestion in the review queue").toBeTruthy();
  return pick!;
}

/** The shared dev server can take well over the default timeout to load a page under parallel testers. */
export async function settled(page: Page) {
  await expect(page.getByRole("status").filter({ hasText: /^Loading/ })).toHaveCount(0, { timeout: 45_000 });
}

/** Opens a chart the way staff do: the identity check first, then its continue link, which carries the check to the chart. */
export async function openChart(page: Page, patientId: string, who: { name: string; dob: string; nationalId?: string; phone?: string }, tab = "") {
  const target = `/patients/${patientId}${tab}`;
  await page.goto(target);
  if (/\/verify\?/.test(page.url())) {
    await settled(page);
    await passIdentityCheck(page, who);
    await page.getByRole("status").filter({ hasText: /Identity confirmed/ }).getByRole("link").first().click();
  }
  await expect(page).toHaveURL(new RegExp(`${target}(\\?|$)`));
}

/** Clicks until the request goes out: a click that lands before hydration does nothing on the dev server. */
export async function clickForResponse(page: Page, click: () => Promise<void>, url: RegExp, tries = 4) {
  for (let i = 0; i < tries; i++) {
    const res = page.waitForResponse((r) => url.test(r.url()) && r.request().method() === "POST", { timeout: 20_000 }).catch(() => null);
    await click();
    const r = await res;
    if (r) return r;
  }
  throw new Error(`no POST to ${url} after ${tries} clicks`);
}
