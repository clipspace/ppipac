import { chromium } from "playwright";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const base = process.env.PPIPAC_MOBILE_WEB ?? "http://127.0.0.1:4100";
const out = fileURLToPath(new URL("../screenshots/", import.meta.url));
mkdirSync(out, { recursive: true });

const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
});
const page = await context.newPage();
await page.goto(`${base}/setup`, { waitUntil: "networkidle" });
await page.waitForTimeout(1200);
await page.screenshot({ path: `${out}/setup-390.png`, fullPage: true });
console.log("captured setup");

await page.locator("input").first().fill(process.env.PPIPAC_SERVER ?? "http://127.0.0.1:18090");
await page.getByText("Save and continue").click();
await page.waitForTimeout(2000);
await page.screenshot({ path: `${out}/login-390.png`, fullPage: true });
console.log(`captured login (${page.url()})`);

await page.goto(`${base}/register`, { waitUntil: "networkidle" });
await page.waitForTimeout(1200);
await page.screenshot({ path: `${out}/register-390.png`, fullPage: true });
console.log(`captured register (${page.url()})`);

await browser.close();
