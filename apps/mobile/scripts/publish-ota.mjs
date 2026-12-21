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
import os from "node:os";
import path from "node:path";

import {
  buildExpoClient,
  manifestId as contentManifestId,
  validateExpoClient,
} from "./ota-manifest.mjs";

const root = path.resolve(import.meta.dirname, "..");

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
const exportDir = fs.mkdtempSync(path.join(os.tmpdir(), "ppipac-ota-"));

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

console.log(`exporting ${platform} bundle for runtime ${runtime}…`);
execFileSync("npx", ["expo", "export", "--platform", platform, "--output-dir", exportDir], {
  cwd: root,
  stdio: "inherit",
});

const metadata = JSON.parse(fs.readFileSync(path.join(exportDir, "metadata.json"), "utf8"));
const exported = metadata.fileMetadata[platform];
if (!exported || typeof exported.bundle !== "string") {
  console.error(`metadata.json has no ${platform} bundle`);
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
