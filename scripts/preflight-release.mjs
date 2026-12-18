#!/usr/bin/env node
/**
 * Release preflight: refuse a mobile version or versionCode that collides
 * with anything already published.
 *
 *   node scripts/preflight-release.mjs
 *
 * Reads apps/mobile/app.json and checks it against the local and public
 * latest.json plus existing GitHub releases and tags. Exits 0 only when the
 * version and versionCode are strictly newer than everything published.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");

function fail(message) {
  console.error(`release preflight failed: ${message}`);
  process.exit(1);
}

function envValue(name) {
  if (process.env[name]) return process.env[name];
  const envFile = path.join(root, "deploy/.env");
  if (!fs.existsSync(envFile)) return null;
  for (const line of fs.readFileSync(envFile, "utf8").split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z0-9_]+)=(.*?)\s*$/);
    if (match && match[1] === name) {
      return match[2].replace(/^(['"])(.*)\1$/, "$2");
    }
  }
  return null;
}

function parseVersion(raw, label) {
  const match = String(raw ?? "").trim().match(/^(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/);
  if (!match) fail(`invalid ${label} version ${JSON.stringify(raw)}`);
  return match.slice(1, 4).map(Number);
}

function compareVersions(a, b) {
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] > b[i] ? 1 : -1;
  }
  return 0;
}

function containsVersion(text, version) {
  const escaped = version.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?:^|[^0-9.])${escaped}(?:[^0-9.]|$)`).test(text);
}

const appPath = path.join(root, "apps/mobile/app.json");
let app;
try {
  app = JSON.parse(fs.readFileSync(appPath, "utf8")).expo;
} catch (error) {
  fail(`cannot read ${appPath}: ${error.message}`);
}
const version = app?.version;
const versionCode = app?.android?.versionCode;
if (typeof version !== "string" || !version) fail("apps/mobile/app.json has no expo.version");
if (!Number.isInteger(versionCode)) fail("apps/mobile/app.json has no integer expo.android.versionCode");
const currentVersion = parseVersion(version, "app.json");

const downloadDir = path.resolve(root, envValue("DOWNLOAD_DIR") ?? "../downloads");
const localPath = path.join(downloadDir, "latest.json");
let localLatest;
try {
  localLatest = JSON.parse(fs.readFileSync(localPath, "utf8"));
} catch (error) {
  fail(`cannot read local latest.json at ${localPath}: ${error.message}`);
}

const publicBase = String(envValue("PUBLIC_URL") ?? "https://ppipac.solta.tech").replace(/\/+$/, "");
const publicUrl = `${publicBase}/downloads/latest.json`;
let publicLatest;
try {
  const response = await fetch(publicUrl, {
    headers: { "user-agent": "ppipac-preflight-release" },
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  publicLatest = await response.json();
} catch (error) {
  fail(`cannot read public latest.json at ${publicUrl}: ${error.message}`);
}

const violations = [];
for (const [label, latest] of [
  ["local", localLatest],
  ["public", publicLatest],
]) {
  const latestVersion = parseVersion(latest?.version, `${label} latest.json`);
  if (compareVersions(currentVersion, latestVersion) <= 0) {
    violations.push(
      `version ${version} is not strictly greater than ${label} latest.json version ${latest?.version}`,
    );
  }
  if (!Number.isInteger(latest?.versionCode)) {
    violations.push(`${label} latest.json has no integer versionCode`);
  } else if (versionCode <= latest.versionCode) {
    violations.push(
      `versionCode ${versionCode} is not strictly greater than ${label} latest.json versionCode ${latest.versionCode}`,
    );
  }
}

let releases = [];
try {
  const raw = execFileSync(
    "gh",
    ["api", "--paginate", "--slurp", "repos/{owner}/{repo}/releases?per_page=100"],
    { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  );
  releases = JSON.parse(raw).flat(Infinity);
} catch (error) {
  violations.push(`cannot list GitHub releases: ${error.message.split("\n")[0]}`);
}

const tags = new Set();
try {
  const raw = execFileSync("git", ["ls-remote", "--tags", "origin"], {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  for (const line of raw.split("\n")) {
    const ref = line.split("\t")[1];
    if (ref && !ref.endsWith("^{}")) tags.add(ref.replace(/^refs\/tags\//, ""));
  }
} catch (error) {
  violations.push(`cannot list GitHub tags: ${error.message.split("\n")[0]}`);
}
try {
  const localTags = execFileSync("git", ["tag", "--list"], { cwd: root, encoding: "utf8" });
  for (const tag of localTags.split("\n").filter(Boolean)) tags.add(tag);
} catch {
  // Local tags are a best-effort extra check; remote covers GitHub.
}

for (const tag of tags) {
  if (containsVersion(tag, version)) {
    violations.push(`git tag ${tag} already uses version ${version}`);
  }
}

for (const release of releases) {
  const tag = release.tag_name ?? "";
  const name = release.name ?? "";
  const body = release.body ?? "";
  if (containsVersion(tag, version) || containsVersion(name, version)) {
    violations.push(
      `GitHub release ${tag || name} already uses version ${version}`,
    );
  }
  const codes = new Set();
  for (const text of [tag, name, body]) {
    for (const match of text.matchAll(/\bversionCode\s+(\d+)\b/gi)) codes.add(Number(match[1]));
    for (const match of text.matchAll(/\bAPK\s+(\d+)\b/gi)) codes.add(Number(match[1]));
  }
  if (codes.has(versionCode)) {
    violations.push(
      `GitHub release ${tag || name} already uses versionCode ${versionCode}`,
    );
  }
}

if (violations.length > 0) {
  console.error(`❌ release preflight failed for ${version} / versionCode ${versionCode}:`);
  for (const violation of [...new Set(violations)]) console.error(`  - ${violation}`);
  console.error("Bump apps/mobile/app.json version and versionCode before publishing; never reuse a versionCode.");
  process.exit(1);
}

console.log(
  `✅ release preflight ok: ${version} / versionCode ${versionCode} is newer than local+public latest ` +
    `(${localLatest.version} / ${localLatest.versionCode}, ${publicLatest.version} / ${publicLatest.versionCode}) ` +
    "and no GitHub release or tag collides.",
);
