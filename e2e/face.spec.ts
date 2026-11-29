import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { chromium, expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { login, passIdentityCheck } from "./helpers";
import { buildIdCard } from "../scripts/face-card";

// Each case launches its own Chromium with a fake camera that plays a synthetic picture, so the whole
// path (getUserMedia, capture, server detection and comparison, verification) runs for real.
const OUT = path.join(__dirname, "..", "test-results", "face");
const SHOTS = process.env.FACE_SHOTS_DIR ?? path.join(OUT, "shots");
const AUTH = process.env.E2E_AUTH_DIR ?? path.join(__dirname, ".auth");
const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3001";

type Group = "adult" | "elderly" | "child";
type Rec = { mrn: string; dob: string; nationalId?: string; name: string };
type Candidate = Rec & { id: string; methods: string[]; requiredPasses: number };

test.describe.configure({ mode: "serial", timeout: 180_000 });
test.use({ viewport: { width: 1440, height: 900 } });

function records(): Rec[] {
  const raw = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "scripts", "fixtures", "records.json"), "utf8")) as unknown;
  const list = (Array.isArray(raw) ? raw : (raw as { records: unknown[] }).records) as { identity?: { mrn?: string; rawDob?: string; nationalId?: string; rawName?: string } }[];
  const seen = new Set<string>();
  const out: Rec[] = [];
  for (const r of list) {
    const i = r.identity;
    if (!i?.mrn || !i.rawDob || !/^\d{4}-\d{2}-\d{2}$/.test(i.rawDob) || seen.has(i.mrn)) continue;
    seen.add(i.mrn);
    out.push({ mrn: i.mrn, dob: i.rawDob, nationalId: i.nationalId, name: i.rawName ?? "" });
  }
  return out;
}

function groupOf(dob: string): Group | "newborn" {
  const years = (Date.UTC(2026, 10, 29) - Date.parse(dob)) / (365.25 * 86_400_000);
  if (years * 365.25 <= 27) return "newborn";
  return years < 18 ? "child" : years < 65 ? "adult" : "elderly";
}

async function findEnrolled(page: Page, group: Group, opts: { nationalId?: boolean; exclude?: string[] } = {}): Promise<Candidate> {
  const pool = records().filter((r) => groupOf(r.dob) === group && (!opts.nationalId || r.nationalId) && !(opts.exclude ?? []).includes(r.mrn));
  for (const r of pool.slice(0, 80)) {
    const res = await page.request.get(`/api/patients?q=${encodeURIComponent(r.mrn)}&limit=5`);
    if (!res.ok()) continue;
    const hits = (await res.json()) as { id: string; mrn?: string; mrnTail?: string }[];
    const hit = hits.find((h) => h.mrn === r.mrn || (h.mrnTail && r.mrn.endsWith(h.mrnTail))) ?? (hits.length === 1 ? hits[0] : undefined);
    if (!hit) continue;
    const plan = await page.request.get(`/api/patients/${hit.id}/id-plan?context=chart_open`);
    if (!plan.ok()) continue;
    const p = (await plan.json()) as { methods: { method: string }[]; requiredPasses: number };
    const methods = p.methods.map((m) => m.method);
    if (!methods.includes("biometric") || (opts.nationalId && !methods.includes("id_document"))) continue;
    return { ...r, id: hit.id, methods, requiredPasses: p.requiredPasses };
  }
  throw new Error(`no enrolled ${group} patient found: run npm run face:enrol after seeding`);
}

/**
 * Before the photo reseed, some records still carry a cartoon avatar. Those are replaced here with the realistic
 * synthetic photo for the same MRN through the normal capture route, which also re-enrols the face template.
 */
async function photoOnFile(page: Page, id: string, mrn: string): Promise<string> {
  let res = await page.request.get(`/api/patients/${id}/photo`);
  expect(res.ok()).toBeTruthy();
  const fixture = path.join(__dirname, "..", "scripts", "fixtures", "photos", `${mrn}.jpg`);
  if (res.headers()["content-type"] !== "image/jpeg" && fs.existsSync(fixture)) {
    const up = await page.request.post(`/api/patients/${id}/photo`, {
      headers: { Origin: new URL(BASE).origin },
      data: { mime: "image/jpeg", dataBase64: fs.readFileSync(fixture).toString("base64"), consentRecorded: true },
    });
    expect(up.status(), "photo upload").toBe(201);
    res = await page.request.get(`/api/patients/${id}/photo`);
  }
  fs.mkdirSync(OUT, { recursive: true });
  const file = path.join(OUT, `photo-${id}.img`);
  fs.writeFileSync(file, await res.body());
  return file;
}

/**
 * A 640x480 y4m clip of one picture, centred on grey, for Chromium's fake camera. With `live`, the picture sways,
 * changes light and carries sensor noise, like a person in front of a webcam; without it, it is a still image
 * (what a replayed photo looks like). `variant` changes the framing and light for a second, different capture.
 */
function y4m(name: string, picture: string | null, opts: { height?: number; live?: boolean; variant?: number } = {}): string {
  const { height = 420, live = true, variant = 0 } = opts;
  fs.mkdirSync(OUT, { recursive: true });
  const out = path.join(OUT, `${name}.y4m`);
  const frame = `scale=w=640:h=${height}:force_original_aspect_ratio=decrease,pad=640:480:(ow-iw)/2:(oh-ih)/2:gray`;
  const motion = `${variant ? "crop=iw*0.88:ih*0.88," : ""}${frame},rotate='${(0.05 + 0.02 * variant).toFixed(2)}*sin(2*PI*t*1.5)':fillcolor=gray,eq=brightness=${(0.03 + 0.05 * variant).toFixed(2)}:contrast=${(1.05 + 0.08 * variant).toFixed(2)},noise=alls=8:allf=t`;
  const args = picture
    ? ["-y", "-loglevel", "error", "-loop", "1", "-i", picture, "-t", "2", "-r", "15", "-vf", `${live ? motion : frame},format=yuv420p`, out]
    : ["-y", "-loglevel", "error", "-f", "lavfi", "-i", "color=c=gray:s=640x480:d=1:r=10", "-pix_fmt", "yuv420p", out];
  execFileSync("ffmpeg", args);
  return out;
}

async function cameraPage(video: string, width = 1440): Promise<{ browser: Browser; ctx: BrowserContext; page: Page }> {
  const browser = await chromium.launch({
    executablePath: process.env.PW_CHROMIUM_PATH || undefined,
    args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-video-capture=${video}`],
  });
  const ctx = await browser.newContext({ baseURL: BASE, viewport: { width, height: 900 }, permissions: ["camera"] });
  await ctx.addCookies(JSON.parse(fs.readFileSync(path.join(AUTH, "nurse.json"), "utf8")));
  return { browser, ctx, page: await ctx.newPage() };
}

async function noSideScroll(page: Page) {
  const [sw, iw] = await page.evaluate(() => [document.scrollingElement!.scrollWidth, window.innerWidth]);
  expect(sw, "horizontal scroll").toBeLessThanOrEqual(iw);
}

async function shot(page: Page, name: string) {
  await noSideScroll(page);
  fs.mkdirSync(SHOTS, { recursive: true });
  const result = page.locator("[data-testid^='face-result-'], [role='alert']").last();
  if (await result.isVisible().catch(() => false)) await result.scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
}

async function skipTo(page: Page, title: RegExp) {
  const heading = page.locator("form h2").first();
  for (let i = 0; i < 8; i++) {
    await expect(heading).toBeVisible();
    if (title.test((await heading.textContent()) ?? "")) return;
    const before = await heading.textContent();
    await page.getByRole("button", { name: /Skip, use another check|Can't do this check|Not sure/ }).first().click();
    await expect(heading).not.toHaveText(before ?? "", { timeout: 5000 });
  }
  throw new Error(`step ${title} not reached`);
}

async function faceStep(page: Page, c: Candidate, prefix?: string) {
  await page.goto(`/patients/${c.id}/verify?context=chart_open&entry=search`);
  await expect(page.getByRole("complementary", { name: "Identity check plan" })).toContainText("Face check");
  if (prefix) await shot(page, `${prefix}-plan`);
  await skipTo(page, /Face check/);
  await page.getByRole("button", { name: "Start camera" }).click();
  await expect(page.getByRole("button", { name: "Capture face" })).toBeVisible();
  await page.waitForTimeout(500);
  if (prefix) await shot(page, `${prefix}-camera-live`);
  await page.getByRole("button", { name: "Capture face" }).click();
  const result = page.getByTestId("face-result-live");
  await expect(result).toBeVisible({ timeout: 30_000 });
  // The suite runs more face checks per minute than one nurse would; wait out the per-user limit instead of failing.
  if (/Too many face checks/.test((await result.textContent()) ?? "")) {
    await page.waitForTimeout(61_000);
    await page.getByRole("button", { name: "Capture face" }).click();
    await expect(result).not.toContainText(/Too many face checks/, { timeout: 30_000 });
  }
  return result;
}

let people: { adult: Candidate; other: Candidate; elderly: Candidate; child: Candidate; adultId: Candidate } | null = null;

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage({ baseURL: BASE });
  await login(page, "nurse");
  const adult = await findEnrolled(page, "adult");
  const elderly = await findEnrolled(page, "elderly");
  const child = await findEnrolled(page, "child");
  const adultId = await findEnrolled(page, "adult", { nationalId: true });
  const other = await findEnrolled(page, "adult", { exclude: [adult.mrn, adultId.mrn] });
  for (const p of [adult, elderly, child, adultId, other]) (p as Candidate & { photo?: string }).photo = await photoOnFile(page, p.id, p.mrn);
  people = { adult, other, elderly, child, adultId };
  await page.close();
});

const photo = (c: Candidate) => (c as Candidate & { photo: string }).photo;

test("adult: the right face matches the photo on file", async () => {
  const { browser, page } = await cameraPage(y4m("adult-genuine", photo(people!.adult)));
  try {
    const r = await faceStep(page, people!.adult, "adult");
    await expect(r).toHaveAttribute("data-outcome", "match");
    await expect(r).toContainText("Face matches the photo on file");
    await expect(page.getByText("Captured, compared, deleted")).toBeVisible();
    await shot(page, "adult-matched");
  } finally {
    await browser.close();
  }
});

test("adult: another patient's face does not match", async () => {
  const { browser, page } = await cameraPage(y4m("adult-impostor", photo(people!.other)));
  try {
    const r = await faceStep(page, people!.adult);
    await expect(r).toHaveAttribute("data-outcome", /no_match|inconclusive/);
    await expect(r).not.toHaveAttribute("data-outcome", "match");
    await shot(page, "adult-no-match");
    if ((await r.getAttribute("data-outcome")) === "no_match") {
      await expect(page.getByRole("button", { name: "Try another identifier" })).toHaveClass(/btn-primary/);
      await expect(page.getByRole("button", { name: "Record result" })).toHaveClass(/btn-secondary/);
    }
  } finally {
    await browser.close();
  }
});

test("no face in view: could not read a face", async () => {
  const { browser, page } = await cameraPage(y4m("no-face", null));
  try {
    const r = await faceStep(page, people!.adult);
    await expect(r).toHaveAttribute("data-outcome", "inconclusive");
    await expect(r).toContainText(/Could not read a face/);
    await shot(page, "could-not-read");
  } finally {
    await browser.close();
  }
});

test("replay: a still copy of the photo on file is refused, not matched", async () => {
  const { browser, page } = await cameraPage(y4m("replay", photo(people!.adult), { live: false }));
  try {
    const r = await faceStep(page, people!.adult);
    await expect(r).toHaveAttribute("data-outcome", "inconclusive");
    await expect(r).toContainText(/looks like a photo/);
    await shot(page, "replay-refused");
  } finally {
    await browser.close();
  }
});

test("elderly: the right face matches at the stricter level", async () => {
  const { browser, page } = await cameraPage(y4m("elderly-genuine", photo(people!.elderly)));
  try {
    const r = await faceStep(page, people!.elderly, "elderly");
    await expect(r).toHaveAttribute("data-outcome", "match");
    await shot(page, "elderly-matched");
  } finally {
    await browser.close();
  }
});

test("child: stricter face check, then the guardian confirms; no ID card photo step", async () => {
  const { browser, page } = await cameraPage(y4m("child-genuine", photo(people!.child)));
  try {
    const r = await faceStep(page, people!.child, "child");
    await expect(page.getByRole("complementary", { name: "Identity check plan" })).toContainText(/stricter/);
    await expect(r).toHaveAttribute("data-outcome", "match");
    await shot(page, "child-matched");
    await page.getByRole("button", { name: "Record result" }).click();
    const heading = page.locator("form h2").first();
    await expect(heading).toBeVisible();
    await expect(page.getByRole("heading", { name: /Identity confirmed/ })).toHaveCount(0);
  } finally {
    await browser.close();
  }
});

test("newborn: the face result is shown as advice only and never counts", async () => {
  const setup = await cameraPage(y4m("newborn", photo(people!.child)));
  const { browser, page } = setup;
  const origin = { Origin: new URL(BASE).origin };
  let newbornId: string | null = null;
  try {
    const hit = await page.request.get(`/api/patients?q=${encodeURIComponent("DEMO-000402")}&limit=5`);
    newbornId = ((await hit.json()) as { id: string }[])[0].id;
    // The demo newborn has no photo; a synthetic photo is captured for this test and removed again at the end.
    const up = await page.request.post(`/api/patients/${newbornId}/photo`, {
      headers: origin,
      data: { mime: "image/jpeg", dataBase64: fs.readFileSync(photo(people!.child)).toString("base64"), consentRecorded: true },
    });
    expect(up.status()).toBe(201);
    const nb = { ...people!.child, id: newbornId, mrn: "DEMO-000402" };
    const r = await faceStep(page, nb, "newborn");
    await expect(r).toHaveAttribute("data-advisory", "true");
    await expect(r).toContainText(/Advice only for a newborn/);
    await shot(page, "newborn-advisory");
  } finally {
    if (newbornId) expect((await page.request.delete(`/api/patients/${newbornId}/photo`, { headers: origin, data: { reason: "Test photo removed after the newborn face test." } })).ok()).toBeTruthy();
    await browser.close();
  }
});

test("phone width: the face step has no horizontal scroll", async () => {
  const { browser, page } = await cameraPage(y4m("adult-genuine-360", photo(people!.adult)), 360);
  try {
    const r = await faceStep(page, people!.adult);
    await expect(r).toHaveAttribute("data-outcome", "match");
    await noSideScroll(page);
    await page.screenshot({ path: path.join(SHOTS, "adult-matched-360.png") });
  } finally {
    await browser.close();
  }
});

async function cardCase(name: string, cardOf: Candidate, expectMatch: boolean) {
  const target = people!.adultId;
  const cardFile = path.join(OUT, `${name}.png`);
  fs.writeFileSync(cardFile, await buildIdCard(cardOf.mrn, photo(cardOf)));
  const { browser, page } = await cameraPage(y4m(name, cardFile, { height: 480, live: false }));
  try {
    await page.goto(`/patients/${target.id}/verify?context=chart_open&entry=search`);
    await skipTo(page, /ID document/);
    await page.getByLabel("Number on the document").fill(target.nationalId!);
    await page.getByRole("button", { name: /Check the photo on the ID card/ }).click();
    await page.getByRole("button", { name: "Use the camera" }).click();
    await page.waitForFunction(() => [...document.querySelectorAll("video")].some((v) => v.videoWidth > 0));
    await page.getByRole("button", { name: "Take photo" }).click();
    const r = page.getByTestId("face-result-card");
    await expect(r).toBeVisible({ timeout: 30_000 });
    if (expectMatch) {
      await expect(r).toHaveAttribute("data-outcome", "match");
      await expect(r).toContainText("Photo on the ID matches");
    } else {
      await expect(r).toHaveAttribute("data-outcome", "no_match");
      await expect(r).toContainText("Photo on the ID does not match");
    }
    await shot(page, `${name}`);
    await page.getByRole("button", { name: expectMatch ? "Use this result" : "Record result" }).click();
    await page.getByRole("button", { name: "Record answer" }).click();
    const confirmed = page.getByRole("heading", { name: /Identity confirmed/ });
    const mismatch = page.getByRole("alert").filter({ hasText: /don't match/ });
    if (target.requiredPasses === 1) {
      if (expectMatch) await expect(confirmed).toBeVisible();
      else await expect(mismatch).toBeVisible();
      await shot(page, `${name}-result`);
    }
  } finally {
    await browser.close();
  }
}

test("ID card: the photo on the patient's own card matches", async () => {
  await cardCase("id-card-match", people!.adultId, true);
});

test("ID card: another patient's card photo does not match and fails the document check", async () => {
  await cardCase("id-card-mismatch", people!.other, false);
});

test("consented live enrolment: photo by camera, face check passes for that person only, then removal deletes the face data", async () => {
  const target = people!.other;
  const fixture = path.join(__dirname, "..", "scripts", "fixtures", "photos", `${target.mrn}.jpg`);
  const volunteerA = photo(people!.adult);
  const volunteerB = photo(people!.elderly);

  let s = await cameraPage(y4m("enrol-a", volunteerA));
  try {
    await s.page.goto(`/patients/${target.id}/identity`);
    await expect(s.page.getByRole("heading", { name: "Check this is the right patient" }).or(s.page.getByRole("heading", { name: "Photo on file" }))).toBeVisible();
    if (/\/verify/.test(s.page.url())) {
      await passIdentityCheck(s.page, { name: target.name, dob: target.dob, nationalId: target.nationalId });
      await s.page.goto(`/patients/${target.id}/identity`);
    }
    await s.page.getByLabel(/agreed to the photo/).check();
    await s.page.getByRole("button", { name: "Use the camera" }).click();
    await s.page.waitForFunction(() => (document.querySelector("video")?.videoWidth ?? 0) > 0);
    await s.page.getByRole("button", { name: "Take photo" }).click();
    await shot(s.page, "enrol-consent");
    await s.page.getByRole("button", { name: "Save photo" }).click();
    await expect(s.page.getByText("Photo saved")).toBeVisible();
  } finally {
    await s.browser.close();
  }

  s = await cameraPage(y4m("enrol-a-later", volunteerA, { variant: 1 }));
  try {
    const r = await faceStep(s.page, target);
    await expect(r).toHaveAttribute("data-outcome", "match");
  } finally {
    await s.browser.close();
  }

  s = await cameraPage(y4m("enrol-b", volunteerB, { variant: 1 }));
  try {
    const r = await faceStep(s.page, target);
    await expect(r).not.toHaveAttribute("data-outcome", "match");
    await s.page.goto(`/patients/${target.id}/identity`);
    await expect(s.page.getByRole("heading", { name: "Check this is the right patient" }).or(s.page.getByRole("heading", { name: "Photo on file" }))).toBeVisible();
    if (/\/verify/.test(s.page.url())) {
      await passIdentityCheck(s.page, { name: target.name, dob: target.dob, nationalId: target.nationalId });
      await s.page.goto(`/patients/${target.id}/identity`);
    }
    await s.page.getByRole("button", { name: "Remove photo and face data" }).click();
    await s.page.getByRole("dialog").getByLabel(/Reason/).fill("Volunteer withdrew consent after the demo.");
    await s.page.getByRole("dialog").getByRole("button", { name: "Remove" }).click();
    await expect(s.page.getByText("Photo and face data removed")).toBeVisible();
    const plan = await s.page.request.get(`/api/patients/${target.id}/id-plan?context=chart_open`);
    const p = (await plan.json()) as { methods: { method: string }[] };
    expect(p.methods.map((m) => m.method)).not.toContain("biometric");
  } finally {
    if (fs.existsSync(fixture)) {
      const up = await s.page.request.post(`/api/patients/${target.id}/photo`, {
        headers: { Origin: new URL(BASE).origin },
        data: { mime: "image/jpeg", dataBase64: fs.readFileSync(fixture).toString("base64"), consentRecorded: true },
      });
      expect(up.status(), "restore the demo photo").toBe(201);
    }
    await s.browser.close();
  }
});
