#!/usr/bin/env node
/**
 * Repeatable screenshot harness for the web YORD redesign visual pass.
 *
 * Uses the Playwright copy already installed in apps/web/node_modules (no new
 * dependencies, no global installs). If the Playwright package or its Chromium
 * binary is unavailable, the script skips cleanly with an actionable message
 * unless --strict is passed.
 *
 * Usage:
 *   node scripts/capture-web-yord.mjs \
 *     --base-url http://localhost:18092 \
 *     --themes yord-dark,yord-light
 *
 * See README-yord-screenshots.md next to this file for auth/session details.
 */

import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const WEB_DIR = path.resolve(SCRIPT_DIR, "..");

const SESSION_KEY = "ppipac.session.v1";
const APPEARANCE_KEY = "ppipac.appearance.v2";
const SCHEME_KEY = "ppipac.appearance.scheme.v2";
const LEGACY_APPEARANCE_KEY = "ppipac.appearance.v1";
const LEGACY_SCHEME_KEY = "ppipac.appearance.scheme.v1";
const PALETTE_KEY = "ppipac.appearance.palette.v1";
const CUSTOM_PALETTE_KEY = "ppipac.appearance.custom-palette.v1";
const EXTRAS_KEY = "ppipac.appearance.extras.v1";

const DEFAULT_BASE_URL = "http://localhost:18092";
const DEFAULT_OUT_DIR = path.resolve(WEB_DIR, "screenshots", "yord");
const DEFAULT_TIMEOUT_MS = 20_000;
const DEFAULT_WAIT_MS = 500;

const DEFAULT_ROUTES = [
  { name: "home", path: "/" },
  { name: "login", path: "/login" },
  { name: "unlock", path: "/unlock" },
  { name: "app", path: "/app" },
  { name: "app-settings", path: "/app/settings" },
  { name: "app-sources", path: "/app/sources" },
  { name: "app-rules", path: "/app/rules" },
  { name: "app-saved", path: "/app/saved" },
];

const VIEWPORT_PRESETS = {
  mobile: { width: 390, height: 844 },
  desktop: { width: 1440, height: 900 },
};

// Keep in sync with APPEARANCE_MODES in lib/appearance.ts.
const APPEARANCE_MODES = ["yord", "ppipac", "whatsapp", "beeper", "instagram"];
const THEME_PRESETS = Object.fromEntries(
  APPEARANCE_MODES.flatMap((appearance) =>
    ["dark", "light"].map((scheme) => [
      `${appearance}-${scheme}`,
      { id: `${appearance}-${scheme}`, appearance, scheme },
    ]),
  ),
);
const DEFAULT_THEME_IDS = ["yord-dark", "yord-light"];
const THEME_ALIASES = {
  dark: ["yord-dark"],
  light: ["yord-light"],
  yord: ["yord-dark", "yord-light"],
  all: Object.keys(THEME_PRESETS),
};

const HELP = `Capture ppipac web screenshots into apps/web/screenshots/yord/

Usage:
  node scripts/capture-web-yord.mjs [options]

Options:
  --base-url <url>         Server URL (default: $PPIPAC_WEB or ${DEFAULT_BASE_URL})
  --out <dir>              Output directory (default: apps/web/screenshots/yord)
  --themes <list>          Comma-separated theme ids (default: yord-dark,yord-light)
                           Presets: ${Object.keys(THEME_PRESETS).join(", ")}
                           Aliases: dark, light, yord, all
  --viewports <list>       Comma-separated mobile, desktop or name:WxH
                           (default: mobile,desktop => 390x844, 1440x900)
  --routes <list>          Comma-separated route names or paths (default: all key routes)
                           Names: ${DEFAULT_ROUTES.map((route) => route.name).join(", ")}
  --storage-state <file>   Playwright storageState JSON (cookies + localStorage)
                           (or $PPIPAC_STORAGE_STATE)
  --session-file <file>    JSON with ppipac.session.v1 payload, or {"sessionStorage": {...}}
                           (or $PPIPAC_SESSION_FILE / $PPIPAC_SESSION_JSON)
  --timeout <ms>           Navigation timeout (default: ${DEFAULT_TIMEOUT_MS})
  --wait <ms>              Extra settle time after load (default: ${DEFAULT_WAIT_MS})
  --full-page              Capture the full scrollable page instead of the viewport
  --locale <locale>        Browser locale (default: en-US)
  --executable-path <bin>  Chromium/Chrome binary (or $PPIPAC_CHROMIUM_EXECUTABLE / $CHROME_PATH)
  --strict                 Exit 1 when the browser is unavailable or a capture errors
  --help                   Show this help

Optional credential login (never logged):
  $PPIPAC_USERNAME and $PPIPAC_PASSWORD, plus $PPIPAC_PIN to unlock an encrypted vault.

Without auth, / and /login are captured; /unlock and /app* are skipped when they
redirect to /login. See README-yord-screenshots.md for details.
`;

function parsePositiveInt(name, raw) {
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`--${name} expects a positive number of milliseconds`);
  }
  return Math.round(value);
}

function parseArgs(argv) {
  const options = {
    baseUrl:
      process.env.PPIPAC_WEB ??
      process.env.YORD_SCREENSHOT_BASE_URL ??
      DEFAULT_BASE_URL,
    outDir: process.env.YORD_SCREENSHOT_DIR ?? DEFAULT_OUT_DIR,
    themes: DEFAULT_THEME_IDS,
    viewports: ["mobile", "desktop"],
    routes: DEFAULT_ROUTES,
    storageState: process.env.PPIPAC_STORAGE_STATE ?? null,
    sessionFile: process.env.PPIPAC_SESSION_FILE ?? null,
    sessionJson: process.env.PPIPAC_SESSION_JSON ?? null,
    timeoutMs: DEFAULT_TIMEOUT_MS,
    waitMs: DEFAULT_WAIT_MS,
    fullPage: false,
    locale: "en-US",
    executablePath:
      process.env.PPIPAC_CHROMIUM_EXECUTABLE ??
      process.env.CHROME_PATH ??
      null,
    strict: false,
    help: false,
  };

  const valueFlags = {
    "--base-url": "baseUrl",
    "--out": "outDir",
    "--themes": "themes",
    "--viewports": "viewports",
    "--routes": "routes",
    "--storage-state": "storageState",
    "--session-file": "sessionFile",
    "--timeout": "timeoutMs",
    "--wait": "waitMs",
    "--locale": "locale",
    "--executable-path": "executablePath",
  };

  for (let index = 0; index < argv.length; index += 1) {
    let arg = argv[index];
    let inlineValue = null;
    if (arg.startsWith("--") && arg.includes("=")) {
      const eq = arg.indexOf("=");
      inlineValue = arg.slice(eq + 1);
      arg = arg.slice(0, eq);
    }
    if (arg === "--help" || arg === "-h") {
      options.help = true;
      continue;
    }
    if (arg === "--full-page") {
      options.fullPage = true;
      continue;
    }
    if (arg === "--strict") {
      options.strict = true;
      continue;
    }
    if (!Object.prototype.hasOwnProperty.call(valueFlags, arg)) {
      throw new Error(`Unknown option: ${arg}`);
    }
    const value =
      inlineValue ?? (index + 1 < argv.length ? argv[(index += 1)] : null);
    if (value === null || value === "") {
      throw new Error(`Missing value for ${arg}`);
    }
    const key = valueFlags[arg];
    if (key === "timeoutMs" || key === "waitMs") {
      options[key] = parsePositiveInt(key === "timeoutMs" ? "timeout" : "wait", value);
    } else {
      options[key] = value;
    }
  }

  if (options.help) return options;

  options.baseUrl = normalizeBaseUrl(options.baseUrl);
  options.outDir = path.resolve(options.outDir);
  options.themes = parseThemes(options.themes);
  options.viewports = parseViewports(options.viewports);
  options.routes = parseRoutes(options.routes);
  if (options.storageState) options.storageState = path.resolve(options.storageState);
  if (options.sessionFile) options.sessionFile = path.resolve(options.sessionFile);

  return options;
}

function normalizeBaseUrl(raw) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`Invalid base URL: ${raw}`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`Base URL must use http(s): ${raw}`);
  }
  return url.toString().replace(/\/+$/, "");
}

function slugify(value) {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function parseThemes(raw) {
  const list = Array.isArray(raw) ? raw : String(raw).split(",");
  const ids = [];
  for (const tokenRaw of list) {
    const token = tokenRaw.trim().toLowerCase();
    if (!token) continue;
    const expanded = THEME_ALIASES[token] ?? [token];
    for (const id of expanded) {
      if (!THEME_PRESETS[id]) {
        throw new Error(
          `Unknown theme "${token}". Known: ${Object.keys(THEME_PRESETS).join(", ")}, aliases: ${Object.keys(THEME_ALIASES).join(", ")}`,
        );
      }
      if (!ids.includes(id)) ids.push(id);
    }
  }
  if (ids.length === 0) {
    throw new Error("At least one theme is required");
  }
  return ids.map((id) => THEME_PRESETS[id]);
}

function parseViewports(raw) {
  const list = Array.isArray(raw) ? raw : String(raw).split(",");
  const viewports = [];
  const seen = new Set();
  for (const tokenRaw of list) {
    const token = tokenRaw.trim().toLowerCase();
    if (!token) continue;
    if (VIEWPORT_PRESETS[token]) {
      if (!seen.has(token)) {
        viewports.push({ name: token, ...VIEWPORT_PRESETS[token] });
        seen.add(token);
      }
      continue;
    }
    const custom = /^([a-z0-9_-]+):(\d+)x(\d+)$/i.exec(token);
    if (!custom) {
      throw new Error(
        `Unknown viewport "${token}". Use mobile, desktop, or name:WIDTHxHEIGHT`,
      );
    }
    const name = custom[1].toLowerCase();
    const width = Number(custom[2]);
    const height = Number(custom[3]);
    if (width < 100 || height < 100) {
      throw new Error(`Viewport "${token}" is too small`);
    }
    if (!seen.has(name)) {
      viewports.push({ name, width, height });
      seen.add(name);
    }
  }
  if (viewports.length === 0) {
    throw new Error("At least one viewport is required");
  }
  return viewports;
}

function parseRoutes(raw) {
  if (
    Array.isArray(raw) &&
    raw.every((route) => route && typeof route === "object" && typeof route.name === "string" && typeof route.path === "string")
  ) {
    return raw;
  }
  const list = Array.isArray(raw) ? raw : String(raw).split(",");
  const byName = new Map(DEFAULT_ROUTES.map((route) => [route.name, route]));
  const byPath = new Map(DEFAULT_ROUTES.map((route) => [route.path, route]));
  const routes = [];
  const seen = new Set();
  for (const tokenRaw of list) {
    const token = tokenRaw.trim();
    if (!token) continue;
    let route;
    if (byName.has(token)) {
      route = byName.get(token);
    } else if (token.startsWith("/")) {
      route = byPath.get(token) ?? {
        name: token === "/" ? "home" : slugify(token) || "route",
        path: token,
      };
    } else {
      throw new Error(`Unknown route "${token}". Pass a route path starting with "/" or a known route name.`);
    }
    if (!seen.has(route.path)) {
      routes.push(route);
      seen.add(route.path);
    }
  }
  if (routes.length === 0) {
    throw new Error("At least one route is required");
  }
  return routes;
}

async function loadPlaywright() {
  try {
    const module = await import("playwright");
    if (module.chromium) return module.chromium;
  } catch {
    // Fall through to @playwright/test, which re-exports browser types.
  }
  try {
    const module = await import("@playwright/test");
    if (module.chromium) return module.chromium;
  } catch {
    // Handled by the caller with a clear skip message.
  }
  return null;
}

function browserMissingMessage() {
  return [
    "[capture-web-yord] SKIP: Playwright is not available in apps/web/node_modules.",
    "  Install the existing dev dependency once with: cd apps/web && npm install",
    "  Then install the browser binary with: cd apps/web && npx playwright install chromium",
    "  No packages or dependencies were added by this script.",
  ].join("\n");
}

async function launchChromium(chromium, options) {
  try {
    const browser = await chromium.launch({
      headless: true,
      ...(options.executablePath ? { executablePath: options.executablePath } : {}),
    });
    return { browser, error: null };
  } catch (error) {
    let expected = null;
    try {
      expected = chromium.executablePath();
    } catch {
      // Older/custom Playwright builds may not expose it.
    }
    const message = error instanceof Error ? error.message : String(error);
    const looksLikeMissingBinary =
      /Executable doesn't exist|browserType\.launch|Failed to launch|ENOENT|not found/i.test(
        message,
      );
    if (!looksLikeMissingBinary) {
      throw error;
    }
    return {
      browser: null,
      error: [
        "[capture-web-yord] SKIP: Playwright Chromium is not installed or cannot launch.",
        expected ? `  Expected browser: ${expected}` : null,
        "  Install it once (does not modify package.json): cd apps/web && npx playwright install chromium",
        "  Or pass an existing browser: --executable-path /path/to/chromium (or $PPIPAC_CHROMIUM_EXECUTABLE)",
      ]
        .filter(Boolean)
        .join("\n"),
    };
  }
}

async function checkServer(baseUrl) {
  try {
    const response = await fetch(baseUrl, {
      redirect: "manual",
      signal: AbortSignal.timeout(5_000),
    });
    return { ok: true, status: response.status };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

function normalizeSessionEntries(parsed) {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Session JSON must be an object");
  }

  if (parsed.sessionStorage && typeof parsed.sessionStorage === "object") {
    const entries = {};
    for (const [key, value] of Object.entries(parsed.sessionStorage)) {
      if (typeof value === "string") entries[key] = value;
      else if (value !== undefined && value !== null) entries[key] = JSON.stringify(value);
    }
    if (!entries[SESSION_KEY]) {
      throw new Error(`Session JSON is missing ${SESSION_KEY} in sessionStorage`);
    }
    return entries;
  }

  if (typeof parsed.token === "string" && parsed.token.length > 0) {
    return { [SESSION_KEY]: JSON.stringify(parsed) };
  }

  if (typeof parsed[SESSION_KEY] === "string") {
    return { [SESSION_KEY]: parsed[SESSION_KEY] };
  }

  throw new Error(
    `Session JSON must contain the ppipac.session.v1 payload (with "token"), {"sessionStorage": {...}}, or {"${SESSION_KEY}": "..."}`,
  );
}

async function loadSessionEntries(options) {
  if (options.sessionFile) {
    let raw;
    try {
      raw = await readFile(options.sessionFile, "utf8");
    } catch (error) {
      throw new Error(
        `Cannot read session file ${options.sessionFile}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new Error(`Session file ${options.sessionFile} is not valid JSON`);
    }
    return normalizeSessionEntries(parsed);
  }
  if (options.sessionJson) {
    let parsed;
    try {
      parsed = JSON.parse(options.sessionJson);
    } catch {
      throw new Error("PPIPAC_SESSION_JSON is not valid JSON");
    }
    return normalizeSessionEntries(parsed);
  }
  return null;
}

async function loginWithCredentials(browser, options) {
  const username = process.env.PPIPAC_USERNAME;
  const password = process.env.PPIPAC_PASSWORD;
  const pin = process.env.PPIPAC_PIN;
  if (!username || !password) return null;

  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    locale: options.locale,
  });
  try {
    const page = await context.newPage();
    await page.goto(`${options.baseUrl}/login`, {
      waitUntil: "domcontentloaded",
      timeout: options.timeoutMs,
    });
    await page.locator("#login-username").waitFor({ timeout: options.timeoutMs });
    await page.fill("#login-username", username);
    await page.fill("#login-password", password);
    await page.getByRole("button", { name: /sign in/i }).click();
    await page.waitForURL(
      (url) => url.pathname === "/app" || url.pathname === "/unlock",
      { timeout: options.timeoutMs },
    );

    if (new URL(page.url()).pathname === "/unlock") {
      if (pin) {
        await page.locator("#unlock-pin").waitFor({ timeout: options.timeoutMs });
        await page.fill("#unlock-pin", pin);
        await page.getByRole("button", { name: /unlock/i }).click();
        await page.waitForURL(
          (url) => url.pathname === "/app",
          { timeout: options.timeoutMs },
        );
      } else {
        console.warn(
          "[capture-web-yord] Signed in, but the vault is locked and PPIPAC_PIN is not set; /unlock can be captured, /app* will be skipped.",
        );
      }
    }

    const sessionRaw = await page.evaluate(
      (key) => window.sessionStorage.getItem(key),
      SESSION_KEY,
    );
    if (!sessionRaw) {
      throw new Error("Login succeeded but no session was stored in sessionStorage");
    }
    const storageState = await context.storageState();
    return {
      sessionEntries: { [SESSION_KEY]: sessionRaw },
      storageState,
    };
  } finally {
    await context.close().catch(() => {});
  }
}

function isProtectedAppPath(routePath) {
  return routePath === "/app" || routePath.startsWith("/app/");
}

function samePath(a, b) {
  const normalize = (value) => (value.length > 1 ? value.replace(/\/+$/, "") : value);
  return normalize(a) === normalize(b);
}

async function settlePage(page, options, requestedPath) {
  await page.waitForLoadState("networkidle", {
    timeout: Math.min(options.timeoutMs, 8_000),
  }).catch(() => {});

  // Client-side redirects (e.g. "/" -> "/login" or RequireAuth) may happen
  // after the first load event; give them a short chance to settle.
  const initialPath = await page.evaluate(() => window.location.pathname).catch(() => requestedPath);
  if (!samePath(initialPath, requestedPath) || requestedPath === "/") {
    await page.waitForTimeout(Math.min(options.waitMs, 500));
    await page.waitForLoadState("networkidle", {
      timeout: Math.min(options.timeoutMs, 3_000),
    }).catch(() => {});
  }

  await page.evaluate(async () => {
    try {
      if (document.fonts && document.fonts.ready) await document.fonts.ready;
    } catch {
      // Ignore font API failures.
    }
  }).catch(() => {});

  // Never keep a transient boot/auth LoadingScreen in a design screenshot.
  await page.locator('[aria-busy="true"]').first().waitFor({
    state: "detached",
    timeout: Math.min(options.timeoutMs, 5_000),
  }).catch(() => {});
  await page.waitForTimeout(options.waitMs);
}

async function captureRoute(page, route, options) {
  const url = `${options.baseUrl}${route.path}`;
  let response = null;
  try {
    response = await page.goto(url, {
      waitUntil: "domcontentloaded",
      timeout: options.timeoutMs,
    });
  } catch (error) {
    return {
      status: "error",
      reason: `navigation failed: ${error instanceof Error ? error.message : String(error)}`,
    };
  }

  await settlePage(page, options, route.path);
  const finalPath = await page.evaluate(() => window.location.pathname);

  if (isProtectedAppPath(route.path) && !isProtectedAppPath(finalPath)) {
    const dest = finalPath === "/login"
      ? "not authenticated (redirected to /login)"
      : finalPath === "/unlock"
        ? "vault locked (redirected to /unlock)"
        : finalPath === "/setup"
          ? "instance not set up (redirected to /setup)"
          : `redirected to ${finalPath}`;
    return { status: "skipped", reason: dest };
  }

  if (route.path === "/unlock" && !samePath(finalPath, "/unlock")) {
    const dest = finalPath === "/login"
      ? "not authenticated (redirected to /login)"
      : finalPath === "/app"
        ? "session already unlocked (redirected to /app)"
        : `redirected to ${finalPath}`;
    return { status: "skipped", reason: dest };
  }

  if (route.path !== "/" && !samePath(finalPath, route.path)) {
    return {
      status: "skipped",
      reason: `unexpected redirect to ${finalPath}`,
    };
  }

  const applied = await page.evaluate(() => ({
    appearance: document.documentElement.getAttribute("data-appearance"),
    scheme: document.documentElement.getAttribute("data-appearance-scheme"),
  }));

  await page.evaluate(() => window.scrollTo(0, 0)).catch(() => {});
  const relativeFile = path.join(
    options.theme.id,
    options.viewport.name,
    `${route.name}.png`,
  );
  const filePath = path.join(options.outDir, relativeFile);
  await mkdir(path.dirname(filePath), { recursive: true });
  await page.screenshot({
    path: filePath,
    fullPage: options.fullPage,
    animations: "disabled",
    caret: "hide",
    timeout: options.timeoutMs,
  });

  return {
    status: "captured",
    relativeFile,
    finalPath,
    httpStatus: response ? response.status() : null,
    appearance: applied.appearance,
    scheme: applied.scheme,
  };
}

async function runCaptures(browser, options, authState) {
  const captures = [];
  const skipped = [];
  const errors = [];
  const origin = new URL(options.baseUrl).origin;
  const manifest = {
    generatedAt: new Date().toISOString(),
    baseUrl: options.baseUrl,
    fullPage: options.fullPage,
    auth: authState
      ? { mode: authState.mode, storageState: Boolean(authState.storageState) }
      : { mode: "none" },
    viewports: options.viewports,
    themes: options.themes.map((theme) => ({
      id: theme.id,
      appearance: theme.appearance,
      scheme: theme.scheme,
    })),
    routes: options.routes,
    captures,
    skipped,
    errors,
  };

  for (const theme of options.themes) {
    for (const viewport of options.viewports) {
      const contextOptions = {
        viewport: { width: viewport.width, height: viewport.height },
        colorScheme: theme.scheme,
        locale: options.locale,
      };
      if (authState?.storageState) {
        contextOptions.storageState = authState.storageState;
      } else if (options.storageState) {
        contextOptions.storageState = options.storageState;
      }

      const context = await browser.newContext(contextOptions);
      await context.addInitScript(
        (payload) => {
          if (window.location.origin !== payload.origin) return;
          try {
            localStorage.setItem(payload.appearanceKey, payload.appearance);
            localStorage.setItem(payload.schemeKey, payload.scheme);
            for (const key of payload.clearKeys) localStorage.removeItem(key);
          } catch {
            // Storage may be blocked; the page still loads.
          }
        },
        {
          origin,
          appearanceKey: APPEARANCE_KEY,
          schemeKey: SCHEME_KEY,
          appearance: theme.appearance,
          scheme: theme.scheme,
          clearKeys: [
            LEGACY_APPEARANCE_KEY,
            LEGACY_SCHEME_KEY,
            PALETTE_KEY,
            CUSTOM_PALETTE_KEY,
            EXTRAS_KEY,
          ],
        },
      );

      if (authState?.sessionEntries) {
        await context.addInitScript(
          (payload) => {
            if (window.location.origin !== payload.origin) return;
            try {
              for (const [key, value] of Object.entries(payload.entries)) {
                sessionStorage.setItem(key, value);
              }
            } catch {
              // SessionStorage may be blocked; auth routes will redirect.
            }
          },
          { origin, entries: authState.sessionEntries },
        );
      }

      const page = await context.newPage();
      const pageErrors = [];
      page.on("pageerror", (error) => {
        if (pageErrors.length < 20) pageErrors.push(error.message);
      });

      for (const route of options.routes) {
        const label = `${theme.id}/${viewport.name}${route.path}`;
        const needsSession = isProtectedAppPath(route.path) || route.path === "/unlock";
        if (needsSession && !authState?.sessionEntries) {
          skipped.push({
            route: route.path,
            name: route.name,
            theme: theme.id,
            viewport: viewport.name,
            reason: "not authenticated (no ppipac.session.v1 session provided; see README-yord-screenshots.md)",
          });
          console.log(`skip - ${label}: not authenticated (no session provided)`);
          continue;
        }
        try {
          const result = await captureRoute(page, route, { ...options, theme, viewport });
          if (result.status === "captured") {
            const entry = {
              route: route.path,
              name: route.name,
              theme: theme.id,
              viewport: viewport.name,
              width: viewport.width,
              height: viewport.height,
              file: result.relativeFile,
              finalPath: result.finalPath,
              httpStatus: result.httpStatus,
              appliedAppearance: result.appearance,
              appliedScheme: result.scheme,
            };
            const warnings = [];
            if (result.appearance !== theme.appearance) {
              warnings.push(
                `expected data-appearance=${theme.appearance}, got ${result.appearance}`,
              );
            }
            if (result.scheme !== theme.scheme) {
              warnings.push(
                `expected data-appearance-scheme=${theme.scheme}, got ${result.scheme}`,
              );
            }
            if (pageErrors.length > 0) {
              entry.pageErrors = [...pageErrors];
              pageErrors.length = 0;
            }
            if (warnings.length > 0) entry.warnings = warnings;
            captures.push(entry);
            const suffix = result.finalPath !== route.path ? ` -> ${result.finalPath}` : "";
            const warn = warnings.length > 0 ? ` [warn: ${warnings.join("; ")}]` : "";
            console.log(`ok - ${label}${suffix} -> ${result.relativeFile}${warn}`);
          } else if (result.status === "skipped") {
            skipped.push({
              route: route.path,
              name: route.name,
              theme: theme.id,
              viewport: viewport.name,
              reason: result.reason,
            });
            console.log(`skip - ${label}: ${result.reason}`);
          } else {
            errors.push({
              route: route.path,
              name: route.name,
              theme: theme.id,
              viewport: viewport.name,
              reason: result.reason,
            });
            console.error(`FAIL - ${label}: ${result.reason}`);
          }
        } catch (error) {
          const reason = error instanceof Error ? error.message : String(error);
          errors.push({
            route: route.path,
            name: route.name,
            theme: theme.id,
            viewport: viewport.name,
            reason,
          });
          console.error(`FAIL - ${label}: ${reason}`);
          pageErrors.length = 0;
        }
      }

      await context.close().catch(() => {});
    }
  }

  return manifest;
}

async function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`[capture-web-yord] ${error instanceof Error ? error.message : String(error)}`);
    console.error("Run with --help to see options.");
    process.exitCode = 1;
    return;
  }

  if (options.help) {
    console.log(HELP);
    return;
  }

  const chromium = await loadPlaywright();
  if (!chromium) {
    console.warn(browserMissingMessage());
    if (options.strict) process.exitCode = 1;
    return;
  }

  const { browser, error: launchError } = await launchChromium(chromium, options);
  if (!browser) {
    console.warn(launchError);
    if (options.strict) process.exitCode = 1;
    return;
  }

  try {
    const server = await checkServer(options.baseUrl);
    if (!server.ok) {
      console.error(
        `[capture-web-yord] ERROR: web server is not reachable at ${options.baseUrl} (${server.error})`,
      );
      console.error(
        "  Start it with: cd apps/web && npm run dev -- -p 18092   (or npm run build && npm run start -- -p 18092)",
      );
      process.exitCode = 1;
      return;
    }

    let authState = null;
    const sessionEntries = await loadSessionEntries(options);
    if (sessionEntries) {
      authState = {
        mode: "session-file",
        sessionEntries,
        storageState: options.storageState ?? null,
      };
    } else if (options.storageState) {
      authState = {
        mode: "storage-state",
        sessionEntries: null,
        storageState: options.storageState,
      };
    }

    const loginState = await loginWithCredentials(browser, options);
    if (loginState) {
      authState = {
        mode: "credentials",
        sessionEntries: loginState.sessionEntries,
        storageState: loginState.storageState,
      };
    }

    await mkdir(options.outDir, { recursive: true });
    const manifest = await runCaptures(browser, options, authState);
    const manifestPath = path.join(options.outDir, "manifest.json");
    await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");

    console.log(
      `[capture-web-yord] ${manifest.captures.length} captured, ${manifest.skipped.length} skipped, ${manifest.errors.length} failed -> ${manifestPath}`,
    );
    if (manifest.captures.length === 0) {
      console.warn(
        "[capture-web-yord] No screenshots were written. For authenticated routes, see README-yord-screenshots.md (PPIPAC_USERNAME/PASSWORD/PIN or PPIPAC_SESSION_FILE).",
      );
    }
    if (manifest.errors.length > 0 || (options.strict && manifest.skipped.length > 0)) {
      process.exitCode = 1;
    }
  } finally {
    await browser.close().catch(() => {});
  }
}

main().catch((error) => {
  console.error(
    `[capture-web-yord] ERROR: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exitCode = 1;
});
