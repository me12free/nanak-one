import { expect, test } from "@playwright/test";
import { login } from "./helpers";

// Needs a fake camera feed: DOCSCAN_Y4M=<file.y4m>, for example made with ffmpeg from e2e/fixtures/docscan/id-back-DEMO-000401.png.
const y4m = process.env.DOCSCAN_Y4M;

test.use({
  permissions: ["camera"],
  launchOptions: { args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-video-capture=${y4m ?? ""}`] },
});
test.setTimeout(150_000);

test.skip(!y4m, "set DOCSCAN_Y4M to a y4m video of a specimen");

test("takes a photo with the camera and reads the national ID", async ({ page }) => {
  await login(page, "clerk", "/register");
  await page.goto("/register");
  await page.getByRole("button", { name: "Scan a document" }).click();
  await page.getByText("National ID", { exact: true }).click();
  await page.getByText("Back, with the code lines", { exact: true }).click();
  await page.getByRole("button", { name: "Use the camera" }).click();
  await expect(page.getByLabel("Camera view")).toBeVisible();
  await page.waitForFunction(() => (document.querySelector("video")?.videoWidth ?? 0) > 0);
  await page.getByRole("button", { name: "Take photo" }).click();
  await page.getByRole("button", { name: "Read this document" }).click();
  await expect(page.getByRole("button", { name: "Use these details" })).toBeVisible({ timeout: 120_000 });
  await page.getByRole("button", { name: "Use these details" }).click();
  await expect(page.getByLabel("Family name")).toHaveValue("Kamau");
  await expect(page.getByLabel("National ID (optional)")).toHaveValue(/^ID-?DEMO-?1101$/);
});
