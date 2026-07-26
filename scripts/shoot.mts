/**
 * Seeds + serves the demo board and captures screenshots (board and ticket
 * detail, light and dark, plus a read-only view and a 375px mobile board) so a
 * human can judge the UI by eye. Everything runs in one process because the
 * harness reaps background servers between shell calls.
 *
 *   tsx scripts/shoot.mts
 */
import * as path from "node:path";
import { chromium, type Browser } from "playwright-core";
import { seedAndServe } from "./seed-demo.mjs";

const OUT = path.join(process.cwd(), "docs/screenshots");
const STATIC = path.join(process.cwd(), "web/dist");
const CHROME =
  process.env["CHROME_BIN"] ?? "/usr/bin/google-chrome";

async function shoot(
  browser: Browser,
  opts: {
    url: string;
    file: string;
    theme: "light" | "dark";
    width?: number;
    height?: number;
    mobile?: boolean;
    afterLoad?: (page: import("playwright-core").Page) => Promise<void>;
  },
) {
  const context = await browser.newContext({
    viewport: { width: opts.width ?? 1440, height: opts.height ?? 900 },
    deviceScaleFactor: 2,
    colorScheme: opts.theme,
    isMobile: opts.mobile ?? false,
  });
  // Pin the theme before any app code runs.
  await context.addInitScript((theme) => {
    localStorage.setItem("bored-theme", theme as string);
  }, opts.theme);
  const page = await context.newPage();
  await page.goto(opts.url, { waitUntil: "networkidle" });
  await page.waitForTimeout(700);
  if (opts.afterLoad) await opts.afterLoad(page);
  await page.screenshot({ path: path.join(OUT, opts.file), fullPage: false });
  await context.close();
  console.log("shot", opts.file);
}

async function main() {
  const rw = await seedAndServe({
    root: path.join(process.cwd(), ".demo-root-rw"),
    port: 7801,
    staticDir: STATIC,
    readOnly: false,
  });
  const ro = await seedAndServe({
    root: path.join(process.cwd(), ".demo-root-ro"),
    port: 7802,
    staticDir: STATIC,
    readOnly: true,
  });

  const browser = await chromium.launch({
    executablePath: CHROME,
    headless: true,
    args: ["--no-sandbox", "--force-color-profile=srgb", "--hide-scrollbars"],
  });

  const base = "http://127.0.0.1:7801";
  const openDetail = (p: import("playwright-core").Page) =>
    p.waitForSelector("text=Journal", { timeout: 5000 }).then(() => p.waitForTimeout(500));

  try {
    await shoot(browser, { url: base + "/", file: "board-light.png", theme: "light" });
    await shoot(browser, { url: base + "/", file: "board-dark.png", theme: "dark" });

    await shoot(browser, {
      url: base + "/tickets/%231",
      file: "detail-light.png",
      theme: "light",
      afterLoad: openDetail,
    });
    await shoot(browser, {
      url: base + "/tickets/%232",
      file: "detail-dark.png",
      theme: "dark",
      afterLoad: openDetail,
    });
    await shoot(browser, {
      url: base + "/tickets/%231",
      file: "detail-overview.png",
      theme: "light",
      afterLoad: async (p) => {
        await openDetail(p);
        await p.getByRole("tab", { name: "Overview" }).click();
        await p.waitForTimeout(400);
      },
    });

    await shoot(browser, {
      url: "http://127.0.0.1:7802/",
      file: "board-readonly-dark.png",
      theme: "dark",
    });
    await shoot(browser, {
      url: "http://127.0.0.1:7802/tickets/%231",
      file: "detail-readonly-dark.png",
      theme: "dark",
      afterLoad: openDetail,
    });

    await shoot(browser, {
      url: base + "/",
      file: "board-mobile-light.png",
      theme: "light",
      width: 375,
      height: 812,
      mobile: true,
    });
  } finally {
    await browser.close();
    await rw.close();
    await ro.close();
  }
  console.log("all screenshots →", OUT);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
