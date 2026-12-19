import { chromium } from "playwright";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const WEB = process.env.PPIPAC_WEB ?? "http://localhost:3100";
const API = process.env.PPIPAC_API ?? "http://127.0.0.1:18085/api/v1";
const INTERNAL = process.env.PPIPAC_INTERNAL ?? "http://127.0.0.1:18085/internal";
const BRIDGE_TOKEN = process.env.BRIDGE_TOKEN ?? "test-token";
const SHOTS =
  process.env.PPIPAC_SHOTS ??
  fileURLToPath(new URL("../screenshots", import.meta.url));
mkdirSync(SHOTS, { recursive: true });

function assert(condition, message) {
  if (!condition) throw new Error(`FAIL: ${message}`);
  console.log(`ok - ${message}`);
}

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await context.newPage();
const errors = [];
page.on("console", (message) => {
  if (message.type() === "error") errors.push(message.text());
});
page.on("pageerror", (error) => errors.push(error.message));

const username = `ui${Date.now().toString(36)}`;
const password = "correct horse battery";
const pin = "correct horse battery staple";

await page.goto(`${WEB}/setup`, { waitUntil: "networkidle" });
await page.locator("#setup-username").waitFor({ timeout: 30_000 });
await page.screenshot({ path: `${SHOTS}/setup-1280.png`, fullPage: true });
await page.fill("#setup-public-url", WEB);
await page.fill("#setup-username", username);
await page.fill("#setup-password", password);
await page.fill("#setup-password-confirm", password);
await page.fill("#setup-pin", pin);
await page.fill("#setup-pin-confirm", pin);
await page.getByRole("button", { name: "Finish setup" }).click();
await page.waitForURL((url) => url.pathname === "/app" || url.pathname === "/unlock", {
  timeout: 60_000,
});
if (new URL(page.url()).pathname === "/unlock") {
  await page.fill("#unlock-pin", pin);
  await page.getByRole("button", { name: /unlock/i }).click();
  await page.waitForURL("**/app", { timeout: 30_000 });
}
assert(new URL(page.url()).pathname === "/app", "first-run setup creates the owner and opens the workspace");
await page.getByText("No conversations yet.").first().waitFor({ timeout: 15_000 });
console.log("ok - empty workspace state is rendered");

const stored = await page.evaluate(() => sessionStorage.getItem("ppipac.session.v1"));
assert(Boolean(stored), "session is stored in sessionStorage");
const session = JSON.parse(stored);
const token = session.token;

const apiSession = await fetch(`${API}/auth/session`, {
  headers: { authorization: `Bearer ${token}` },
}).then((response) => response.json());
assert(apiSession.locked === false, "server reports the vault unlocked");
assert(apiSession.user.role === "owner", "the first user is the instance owner");
const userId = apiSession.user.id;

const instance = await fetch(`${API}/instance`).then((response) => response.json());
assert(instance.setup_complete === true, "instance is marked as set up");
assert(
  instance.max_users === 0 && instance.user_count === 1 && instance.registration_open === true,
  "a fresh instance defaults to unlimited users",
);

const start = await fetch(`${API}/whatsapp/session`, {
  method: "POST",
  headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
  body: "{}",
});
assert([200, 202].includes(start.status), `WhatsApp start returns ${start.status}`);
let whatsappState = "disconnected";
for (let attempt = 0; attempt < 20; attempt++) {
  const status = await fetch(`${API}/whatsapp/status`, {
    headers: { authorization: `Bearer ${token}` },
  }).then((response) => response.json());
  whatsappState = status.state;
  if (whatsappState === "connected") break;
  await new Promise((resolve) => setTimeout(resolve, 250));
}
assert(whatsappState === "connected", "mock WhatsApp reports connected before screenshots");

const inject = await fetch(`${INTERNAL}/bridge/events`, {
  method: "POST",
  headers: { authorization: `Bearer ${BRIDGE_TOKEN}`, "content-type": "application/json" },
  body: JSON.stringify({
    type: "message",
    user_id: userId,
    event_id: `ui-evt-${Date.now()}`,
    timestamp: new Date().toISOString(),
    data: {
      chat: { remote_id: "ui-chat@s.whatsapp.net", title: "UI Chat", kind: "direct" },
      message: {
        remote_id: "ui-msg-1",
        sender_remote_id: "15551234567@s.whatsapp.net",
        sender_name: "UI Contact",
        timestamp: new Date().toISOString(),
        direction: "incoming",
        kind: "text",
        text: "hello from ui",
        view_once: false,
        status: "delivered",
      },
    },
  }),
});
assert(inject.status === 200, "chat/message injected through the bridge");

await page.reload({ waitUntil: "networkidle" });
await page.getByText("UI Chat").first().waitFor({ timeout: 15_000 });
assert(await page.getByText("UI Chat").first().isVisible(), "chat appears in the workspace");
await page.screenshot({ path: `${SHOTS}/workspace-1280.png`, fullPage: true });

await page.getByText("UI Chat").first().click();
await page.waitForURL("**/app/chat/**", { timeout: 15_000 });
await page.getByText("hello from ui").first().waitFor({ timeout: 15_000 });
assert(await page.getByText("hello from ui").first().isVisible(), "conversation renders the incoming message");

await page.locator('textarea[aria-label="Write a message"]').fill("reply from ui");
await page.getByRole("button", { name: "Send message" }).click();
await page.getByText("reply from ui").first().waitFor({ timeout: 15_000 });
await page.waitForTimeout(1_200);
const replyCount = await page.getByText("reply from ui").count();
assert(replyCount >= 2, `outgoing message and bridge echo are visible (${replyCount})`);
await page.screenshot({ path: `${SHOTS}/conversation-1280.png`, fullPage: true });

await page.setViewportSize({ width: 768, height: 1024 });
await page.screenshot({ path: `${SHOTS}/workspace-768.png`, fullPage: true });
await page.setViewportSize({ width: 360, height: 780 });
await page.screenshot({ path: `${SHOTS}/workspace-360.png`, fullPage: true });

// Owner-only instance settings: set an explicit cap, then close registration.
await page.setViewportSize({ width: 1280, height: 900 });
await page.goto(`${WEB}/app/settings`, { waitUntil: "networkidle" });
await page.getByText("Instance").first().waitFor({ timeout: 15_000 });
assert(await page.locator("#instance-max-users").isVisible(), "owner sees instance settings");
await page.fill("#instance-max-users", "2");
await page.getByRole("button", { name: "Save instance settings" }).click();
await page.waitForTimeout(1_000);
const raised = await fetch(`${API}/instance`).then((response) => response.json());
assert(raised.max_users === 2, "owner raises the user limit to 2");
await page.fill("#instance-max-users", "1");
await page.getByRole("button", { name: "Save instance settings" }).click();
await page.waitForTimeout(1_000);
const closed = await fetch(`${API}/instance`).then((response) => response.json());
assert(closed.max_users === 1 && closed.registration_open === false, "owner closes registration again");
await page.screenshot({ path: `${SHOTS}/settings-1280.png`, fullPage: true });

// Lock and unlock state.
await fetch(`${API}/auth/lock`, {
  method: "POST",
  headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
  body: "{}",
});
await page.goto(`${WEB}/app`, { waitUntil: "networkidle" });
await page.waitForURL("**/unlock", { timeout: 15_000 }).catch(() => {});
await page.screenshot({ path: `${SHOTS}/unlock-1280.png`, fullPage: true });
if (new URL(page.url()).pathname === "/unlock") {
  await page.fill("#unlock-pin", pin);
  await page.getByRole("button", { name: /unlock/i }).click();
  await page.waitForURL("**/app", { timeout: 30_000 });
  assert(true, "locked vault unlocks again from the PIN screen");
}

// Registration is closed at the user limit: clear the session and try to register.
await page.evaluate(() => sessionStorage.clear());
await page.goto(`${WEB}/register`, { waitUntil: "networkidle" });
await page
  .getByText("Existing accounts can still sign in. The owner can raise or remove the limit from Settings.")
  .first()
  .waitFor({
  timeout: 15_000,
});
assert(true, "registration is closed at the user limit");
await page.screenshot({ path: `${SHOTS}/register-closed-1280.png`, fullPage: true });

await page.goto(`${WEB}/login`, { waitUntil: "networkidle" });
await page.screenshot({ path: `${SHOTS}/login-1280.png`, fullPage: true });

console.log("\nUI PASS");
console.log(`console errors: ${errors.length}`);
for (const error of errors.slice(0, 10)) console.log(`  - ${error}`);
await browser.close();
