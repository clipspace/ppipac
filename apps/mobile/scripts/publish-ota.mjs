#!/usr/bin/env node
//Co-created by ai DeepSeek V4.1 Flash 1017
/**
 * Publish a JavaScript-only update for expo-updates.
 *
 *   DOWNLOAD_DIR=/home/jachym/web/site/downloads \
 *     node scripts/publish-ota.mjs
 *
 * It exports the Android bundle, hashes every file, writes the protocol v1
 * manifest next to the files and prints the URLs. The Rust server reads
 * `<DOWNLOAD_DIR>/ota/<runtime>/<platform>/manifest.json`; Caddy serves the
 * bundle and assets from `/downloads/ota/...`.
 *
 * Native changes (new modules, SDK upgrades, permissions) still need a new APK
 * and a new `runtimeVersion`; this script only replaces JavaScript.
 */
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";

import {
  buildExpoClient,
  manifestId as contentManifestId,
  routeContextKey,
  validateBundleStrings,
  validateExpoClient,
} from "./ota-manifest.mjs";

// Resolve the real worktree root that owns this script, so a publish never
// accidentally exports from another checkout or a stale symlinked directory.
const root = fs.realpathSync(path.resolve(import.meta.dirname, ".."));
const appDir = path.join(root, "app");
for (const required of ["app.json", "package.json", "app"]) {
  if (!fs.existsSync(path.join(root, required))) {
    console.error(`refusing to publish: ${path.join(root, required)} is missing`);
    process.exit(1);
  }
}

/**
 * Literals tied to features whose absence in a previous OTA exposed a stale
 * Metro cache. Keep this list small and ASCII-only so the raw Hermes bytecode
 * string table can be checked directly without dumping 50+ MB of text.
 */
const FEATURE_MARKERS = [
  "feed-reel:", // components/experimental/experimental-reels.tsx playbackId prefix
  "https://wa.me/", // lib/whatsapp-call.ts call link prefix
  "call.missed", // lib/call-message.ts missed-call i18n key
  "same-build", // lib/update-install.ts automatic same-build guard
  "updates.apkSameBuild", // lib/i18n/locales/*.ts same-build copy (19 locales)
  "settings.account.displayName", // components/settings/display-name-field.tsx
];

const ROUTE_EXTENSIONS = new Set([".tsx", ".ts", ".jsx", ".js"]);

/** Collect Expo Router context keys for every file-based route under app/. */
function collectRouteKeys(directory) {
  const keys = [];
  const walk = (current) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (!entry.isFile()) continue;
      if (!ROUTE_EXTENSIONS.has(path.extname(entry.name))) continue;
      if (/\.(test|spec)\.[^.]+$/.test(entry.name) || /\.d\.ts$/.test(entry.name)) continue;
      keys.push(routeContextKey(path.relative(directory, full)));
    }
  };
  walk(directory);
  return keys.sort();
}

/** Locate hermesc for the bytecode-dump fallback; null when unavailable. */
function findHermesc() {
  const platformDir =
    process.platform === "darwin"
      ? "osx-bin"
      : process.platform === "win32"
        ? "win64-bin"
        : "linux64-bin";
  const exe = process.platform === "win32" ? "hermesc.exe" : "hermesc";
  const relative = path.join("hermes-compiler", "hermesc", platformDir, exe);
  const direct = [
    path.join(root, "node_modules", relative),
    path.resolve(root, "..", "..", "node_modules", relative),
  ].find((candidate) => fs.existsSync(candidate));
  if (direct) return direct;
  try {
    const require = createRequire(path.join(root, "package.json"));
    const packageRoot = path.dirname(require.resolve("hermes-compiler/package.json"));
    const candidate = path.join(packageRoot, "hermesc", platformDir, exe);
    if (fs.existsSync(candidate)) return candidate;
  } catch {
    // hermes-compiler is optional.
  }
  return null;
}

function dumpHermesBytecode(bundlePath) {
  const hermesc = findHermesc();
  if (!hermesc) return null;
  try {
    return execFileSync(hermesc, ["-dump-bytecode", bundlePath], {
      cwd: root,
      encoding: "latin1",
      maxBuffer: 512 * 1024 * 1024,
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    return null;
  }
}

/**
 * Fail before the manifest is written when the exported bytes do not contain
 * every route context key and feature marker. Raw bytecode grep is the fast
 * primary path; on a miss, retry against a hermesc textual dump in case a
 * future Hermes encoding stops storing strings contiguously.
 */
function validateExportedBundle(bundlePath) {
  const routes = collectRouteKeys(appDir);
  if (routes.length === 0) {
    throw new Error(`no route files found under ${appDir}`);
  }
  const binary = fs.readFileSync(bundlePath);
  const containsRaw = (needle) => binary.includes(Buffer.from(needle, "utf8"));
  try {
    const result = validateBundleStrings({
      requiredRoutes: routes,
      requiredMarkers: FEATURE_MARKERS,
      contains: containsRaw,
      source: "exported bundle",
    });
    console.log(
      `bundle validation passed: ${result.routes} routes and ${result.markers} feature markers present`,
    );
    return;
  } catch (error) {
    const dumped = dumpHermesBytecode(bundlePath);
    if (!dumped) throw error;
    const result = validateBundleStrings({
      requiredRoutes: routes,
      requiredMarkers: FEATURE_MARKERS,
      contains: (needle) => dumped.includes(needle),
      source: "exported bundle (hermesc dump)",
    });
    console.log(
      `bundle validation passed via hermesc dump: ${result.routes} routes and ${result.markers} feature markers present`,
    );
  }
}

function loadAppConfig() {
  // Resolve the same public config the embedded build used (scheme, android
  // package, ios bundle identifier, sdkVersion, runtimeVersion, ...).
  const raw = execFileSync("npx", ["expo", "config", "--type", "public", "--json"], {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  });
  return JSON.parse(raw);
}

const app = loadAppConfig();
const platform = process.env.OTA_PLATFORM ?? "android";
const runtime = process.env.OTA_RUNTIME ?? app.runtimeVersion;
if (!runtime) {
  console.error("app.json has no expo.runtimeVersion; refusing to publish.");
  process.exit(1);
}
const publicUrl = (process.env.PUBLIC_URL ?? "https://ppipac.solta.tech").replace(/\/+$/, "");
const downloadDir = path.resolve(
  process.env.DOWNLOAD_DIR ?? path.join(root, "../../downloads"),
);
const outDir = path.join(downloadDir, "ota", runtime, platform);
// Keep both the exported output and the per-run temp directory (Metro cache
// and haste map live under TMPDIR) inside one disposable directory so a stale
// /tmp/metro-cache or shared worktree cache can never leak into a publish.
const exportTmp = fs.mkdtempSync(path.join(os.tmpdir(), "ppipac-ota-export-"));
const exportDir = path.join(exportTmp, "export");
const exportCacheTmp = path.join(exportTmp, "tmp");
fs.mkdirSync(exportCacheTmp, { recursive: true });
const cleanupExport = () => fs.rmSync(exportTmp, { recursive: true, force: true });

const types = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  ttf: "font/ttf",
  otf: "font/otf",
  woff: "font/woff",
  woff2: "font/woff2",
  json: "application/json",
  xml: "application/xml",
  hbc: "application/javascript",
  js: "application/javascript",
};

function hash(file) {
  const data = fs.readFileSync(file);
  return {
    hash: crypto.createHash("sha256").update(data).digest("base64url"),
    key: crypto.createHash("md5").update(data).digest("hex"),
    bytes: data.length,
  };
}

function copyFile(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to);
}

function urlFor(relative) {
  return `${publicUrl}/downloads/ota/${runtime}/${platform}/${relative
    .split("/")
    .map(encodeURIComponent)
    .join("/")}`;
}

function assetEntry(relative, extension) {
  const source = path.join(exportDir, relative);
  const destination = extension ? `${relative}.${extension}` : relative;
  copyFile(source, path.join(outDir, destination));
  const { hash: digest, key } = hash(source);
  const contentType =
    (extension && types[extension]) || types[path.extname(relative).slice(1)] || "application/octet-stream";
  return {
    hash: digest,
    key,
    contentType,
    url: urlFor(destination),
    ...(extension ? { fileExtension: `.${extension}` } : {}),
  };
}

console.log(`exporting ${platform} bundle for runtime ${runtime} from ${root} (fresh Metro cache)…`);
const exportStartedAt = Date.now();
try {
  execFileSync(
    "npx",
    ["expo", "export", "--platform", platform, "--output-dir", exportDir, "--clear"],
    {
      cwd: root,
      env: {
        ...process.env,
        TMPDIR: exportCacheTmp,
        TMP: exportCacheTmp,
        TEMP: exportCacheTmp,
      },
      stdio: "inherit",
    },
  );
} catch (error) {
  cleanupExport();
  throw error;
}
console.log(`export finished in ${((Date.now() - exportStartedAt) / 1000).toFixed(1)}s`);

const metadata = JSON.parse(fs.readFileSync(path.join(exportDir, "metadata.json"), "utf8"));
const exported = metadata.fileMetadata[platform];
if (!exported || typeof exported.bundle !== "string") {
  cleanupExport();
  console.error(`metadata.json has no ${platform} bundle`);
  process.exit(1);
}

const exportedBundlePath = path.join(exportDir, exported.bundle);
if (!fs.existsSync(exportedBundlePath)) {
  cleanupExport();
  console.error(`metadata.json points at a missing bundle: ${exported.bundle}`);
  process.exit(1);
}
try {
  validateExportedBundle(exportedBundlePath);
} catch (error) {
  cleanupExport();
  console.error(error?.message ?? String(error));
  console.error("refusing to publish an incomplete or stale OTA bundle.");
  process.exit(1);
}

const manifestPath = path.join(outDir, "manifest.json");
let previousManifest = null;
try {
  previousManifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
} catch {
  // First publish, or the old manifest is unreadable: start fresh.
}

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });

const launchAsset = assetEntry(exported.bundle, null);
const assets = exported.assets.map((asset) => assetEntry(asset.path, asset.ext));
const localFiles = [
  path.join(outDir, exported.bundle),
  ...exported.assets.map((asset) =>
    path.join(outDir, `${asset.path}.${asset.ext}`),
  ),
];

const id = contentManifestId({ launchAsset, assets });
// Keep the publish time fixed while the content is byte-identical so the
// manifest stays the same release; a real change starts a new one.
const createdAt =
  previousManifest &&
  previousManifest.id === id &&
  typeof previousManifest.createdAt === "string"
    ? previousManifest.createdAt
    : new Date().toISOString();

const expoClient = buildExpoClient(app);
validateExpoClient(app, expoClient);

const manifest = {
  id,
  createdAt,
  runtimeVersion: runtime,
  launchAsset,
  assets,
  metadata: {},
  extra: {
    scopeKey: new URL(publicUrl).origin,
    expoClient,
  },
};

fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);

const bundleSize = fs.statSync(localFiles[0]).size;
const assetSize = localFiles
  .slice(1)
  .reduce((total, file) => total + fs.statSync(file).size, 0);
console.log(`\nupdate ${manifest.id}`);
console.log(`manifest  ${manifestPath}`);
console.log(`bundle    ${(bundleSize / 1e6).toFixed(2)} MB  ${launchAsset.url}`);
console.log(`assets    ${(assetSize / 1e6).toFixed(2)} MB  (${assets.length} files)`);
console.log(`total     ${((bundleSize + assetSize) / 1e6).toFixed(2)} MB`);
console.log(`\ncheck it with:`);
console.log(`  curl -s -D- -H 'expo-platform: ${platform}' -H 'expo-runtime-version: ${runtime}' \\`);
console.log(`    -H 'expo-protocol-version: 1' ${publicUrl}/api/v1/updates/manifest | head -30`);
cleanupExport();
