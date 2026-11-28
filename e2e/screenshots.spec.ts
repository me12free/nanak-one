import { test } from "@playwright/test";
import { login, passIdentityCheck, type DemoRole } from "./helpers";

const WIDTHS = [360, 768, 1280, 1440];
const DIR = "e2e/screenshots";

interface Shot {
  name: string;
  role: DemoRole | null;
  go: (page: import("@playwright/test").Page) => Promise<void>;
}

const SHOTS: Shot[] = [
  { name: "01-sign-in", role: null, go: async (p) => void (await p.goto("/login")) },
  { name: "02-ward-board", role: "nurse", go: async (p) => void (await p.goto("/")) },
  { name: "03-identity-check", role: "nurse", go: async (p) => void (await p.locator("a[aria-label^='Bed 3,']").click()) },
  {
    name: "04-summary",
    role: "doctor",
    go: async (p) => {
      await p.locator("a[aria-label^='Bed 3,']").click();
      await passIdentityCheck(p, { name: "Mohammed Ahmed", dob: "1971-02-03" });
      await p.getByRole("link", { name: "Open chart" }).click();
      await p.locator("a[aria-label^='Source:']").first().click();
    },
  },
  { name: "05-review-queue", role: "clerk", go: async (p) => void (await p.goto("/links")) },
  {
    name: "06-compare",
    role: "clerk",
    go: async (p) => {
      await p.goto("/links");
      await p.locator("main a[href^='/links/']").first().click();
    },
  },
  { name: "07-scan", role: "nurse", go: async (p) => void (await p.goto("/scan")) },
  { name: "08-search", role: "nurse", go: async (p) => void (await p.goto("/search?q=kaur")) },
  { name: "09-queue", role: "clerk", go: async (p) => void (await p.goto("/queues/OPD-1")) },
  { name: "10-flags", role: "doctor", go: async (p) => void (await p.goto("/flags")) },
  { name: "11-duplicates", role: "clerk", go: async (p) => void (await p.goto("/duplicates")) },
  {
    name: "12-duplicate-compare",
    role: "clerk",
    go: async (p) => {
      await p.goto("/duplicates");
      const first = p.locator("main a[href^='/duplicates/']").first();
      if (await first.count()) await first.click();
    },
  },
  { name: "13-impact", role: "doctor", go: async (p) => void (await p.goto("/impact")) },
  { name: "14-audit", role: "admin", go: async (p) => void (await p.goto("/audit")) },
  { name: "15-overrides", role: "auditor", go: async (p) => void (await p.goto("/review")) },
  { name: "16-users", role: "admin", go: async (p) => void (await p.goto("/admin/users")) },
  { name: "19-register", role: "clerk", go: async (p) => void (await p.goto("/register")) },
  {
    name: "20-journey",
    role: "doctor",
    go: async (p) => {
      await p.locator("a[aria-label^='Bed 3,']").click();
      await passIdentityCheck(p, { name: "Mohammed Ahmed", dob: "1971-02-03" });
      await p.getByRole("link", { name: "Open chart" }).click();
      await p.getByRole("link", { name: "Journey" }).click();
    },
  },
  { name: "21-queues", role: "clerk", go: async (p) => void (await p.goto("/queues")) },
  { name: "17-forbidden", role: "lab", go: async (p) => void (await p.goto("/audit")) },
  { name: "18-not-found", role: "nurse", go: async (p) => void (await p.goto("/this-page-does-not-exist")) },
];

for (const shot of SHOTS) {
  test(`screens: ${shot.name}`, async ({ browser }) => {
    for (const width of WIDTHS) {
      for (const scheme of width === 1280 ? (["light", "dark"] as const) : (["light"] as const)) {
        const ctx = await browser.newContext({ viewport: { width, height: width < 700 ? 780 : width < 1000 ? 1024 : 800 }, colorScheme: scheme, reducedMotion: "reduce" });
        const page = await ctx.newPage();
        if (shot.role) await login(page, shot.role);
        await shot.go(page);
        await page.waitForLoadState("networkidle");
        await page.waitForTimeout(300);
        await page.screenshot({ path: `${DIR}/${shot.name}-${width}${scheme === "dark" ? "-dark" : ""}.png`, fullPage: true });
        await ctx.close();
      }
    }
  });
}
