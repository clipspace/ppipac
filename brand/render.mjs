#!/usr/bin/env node
//Co-created by ai DeepSeek V4.1 Flash 1017
//
// Regenerate every raster brand asset from the SVGs in brand/logo and
// brand/social, then copy the public mirror into apps/web and apps/mobile.
//
// Usage: node brand/render.mjs
//
// Requires sharp (already a repo dependency). The sheet and OG images use
// Familjen Grotesk and Literata for a few live text labels; this script points
// fontconfig at the self-hosted fonts in apps/desktop/assets/fonts so the
// renders are reproducible off the repo.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");

const dirs = {
  logo: path.join(root, "brand/logo"),
  app: path.join(root, "brand/app"),
  social: path.join(root, "brand/social"),
  webApp: path.join(root, "apps/web/public/brand/app"),
  webLogo: path.join(root, "apps/web/public/brand/logo"),
  webSocial: path.join(root, "apps/web/public/brand/social"),
  mobile: path.join(root, "apps/mobile/assets"),
  desktop: path.join(root, "apps/desktop/assets"),
};

for (const dir of Object.values(dirs)) fs.mkdirSync(dir, { recursive: true });

// Give librsvg the self-hosted fonts through a throwaway fontconfig file.
const fontDir = path.join(root, "apps/desktop/assets/fonts");
const fontTmp = fs.mkdtempSync(path.join(os.tmpdir(), "ppipac-fonts-"));
const fontConfig = path.join(fontTmp, "fonts.conf");
const xmlEscape = (value) =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
fs.writeFileSync(
  fontConfig,
  `<?xml version="1.0"?>
<!DOCTYPE fontconfig SYSTEM "urn:fontconfig:fonts.dtd">
<fontconfig>
  <dir>${xmlEscape(fontDir)}</dir>
  <cachedir>${xmlEscape(path.join(fontTmp, "cache"))}</cachedir>
</fontconfig>
`,
);
process.env.FONTCONFIG_FILE = fontConfig;

let sharp;
try {
  sharp = (await import("sharp")).default;
} catch (error) {
  console.error("sharp is not available. Install it at the repo root first.");
  console.error(error.message);
  process.exit(1);
}

const sources = {
  mark: "ppipac-mark.svg",
  markLight: "ppipac-mark-light.svg",
  markMono: "ppipac-mark-mono.svg",
  appIcon: "ppipac-app-icon.svg",
  appIconSquare: "ppipac-app-icon-square.svg",
  appIconLight: "ppipac-app-icon-light.svg",
  appIconMaskable: "ppipac-app-icon-maskable.svg",
  appIconMono: "ppipac-app-icon-mono.svg",
  favicon: "favicon.svg",
  adaptiveBackground: "android-adaptive-background.svg",
  adaptiveForeground: "android-adaptive-foreground.svg",
  lockup: "ppipac-lockup.svg",
  lockupLight: "ppipac-lockup-light.svg",
  lockupStacked: "ppipac-lockup-stacked.svg",
  wordmark: "ppipac-wordmark.svg",
  wordmarkLight: "ppipac-wordmark-light.svg",
  wordmarkMono: "ppipac-wordmark-mono.svg",
  construction: "ppipac-mark-construction.svg",
};

const paper = "#F2EDE0";
const spine = "#131F1A";

function viewBoxWidth(file) {
  const svg = fs.readFileSync(file, "utf8");
  const match = /viewBox="([^"]+)"/.exec(svg);
  if (!match) return null;
  const parts = match[1].trim().split(/[ ,]+/).map(Number);
  return parts.length === 4 ? parts[2] : null;
}

function densityFor(file, targetWidth) {
  const width = viewBoxWidth(file) ?? targetWidth;
  return Math.min(2400, Math.max(72, Math.ceil((72 * targetWidth * 2) / width)));
}

async function raster(file, target, width, height = width, options = {}) {
  const { alpha = false, background = paper } = options;
  let image = sharp(file, { density: densityFor(file, width) }).resize(width, height, {
    fit: "fill",
  });
  if (!alpha) image = image.flatten({ background });
  await image.png({ compressionLevel: 9 }).toFile(target);
  console.log(
    `${path.relative(root, target)}  ${width}x${height}  ${alpha ? "RGBA" : "RGB"}`,
  );
}

async function render(name, target, width, height = width, options = {}) {
  const file = path.join(dirs.logo, sources[name]);
  await raster(file, target, width, height, options);
}

const app = (name) => path.join(dirs.app, name);
const social = (name) => path.join(dirs.social, name);

// App icons, favicons, adaptive layers.
await render("favicon", app("favicon-16.png"), 16, 16, { alpha: true });
await render("favicon", app("favicon-32.png"), 32, 32, { alpha: true });
await render("appIconSquare", app("apple-touch-icon-180.png"), 180, 180);
await render("appIconSquare", app("icon-192.png"), 192, 192);
await render("appIconSquare", app("icon-512.png"), 512, 512);
await render("appIconMaskable", app("maskable-512.png"), 512, 512);
await render("appIconSquare", app("ios-1024.png"), 1024, 1024);
await render("adaptiveForeground", app("android-adaptive-foreground-432.png"), 432, 432, {
  alpha: true,
});
await render("adaptiveBackground", app("android-adaptive-background-432.png"), 432, 432, {
  background: spine,
});
await render("appIconMono", app("android-monochrome-432.png"), 432, 432, { alpha: true });

// Social and reference sheets.
await raster(
  path.join(dirs.social, "og-1200x630.svg"),
  social("og-1200x630.png"),
  1200,
  630,
);
await raster(
  path.join(root, "brand/brand-sheet.svg"),
  path.join(root, "brand/brand-sheet.png"),
  3200,
  2840,
);

// The mobile app consumes the square, full-bleed icon; the splash is the mark
// alone on the paper splash background.
await render("appIconSquare", path.join(dirs.mobile, "icon.png"), 1024, 1024);
await render("adaptiveForeground", path.join(dirs.mobile, "android-icon-foreground.png"), 1024, 1024, {
  alpha: true,
});
await render("appIconMono", path.join(dirs.mobile, "android-icon-monochrome.png"), 1024, 1024, {
  alpha: true,
});
await render("markLight", path.join(dirs.mobile, "splash-icon.png"), 512, 512, { alpha: true });
await render("favicon", path.join(dirs.mobile, "favicon.png"), 48, 48, { alpha: true });

// Desktop packaging sources.
await render("appIconSquare", path.join(dirs.desktop, "icon-512.png"), 512, 512);
await render("appIconSquare", path.join(dirs.desktop, "icon-192.png"), 192, 192);

// One source of truth: copy the generated PNGs and public SVGs into the web app.
const webPngs = [
  "favicon-16.png",
  "favicon-32.png",
  "apple-touch-icon-180.png",
  "icon-192.png",
  "icon-512.png",
  "maskable-512.png",
  "ios-1024.png",
  "android-adaptive-foreground-432.png",
  "android-adaptive-background-432.png",
  "android-monochrome-432.png",
];
for (const name of webPngs) {
  fs.copyFileSync(app(name), path.join(dirs.webApp, name));
  console.log(`apps/web/public/brand/app/${name}`);
}

const webSvgNames = [
  sources.mark,
  sources.markLight,
  sources.markMono,
  sources.appIcon,
  sources.appIconSquare,
  sources.appIconLight,
  sources.appIconMono,
  sources.lockup,
  sources.lockupLight,
  sources.lockupStacked,
  sources.wordmark,
  sources.wordmarkLight,
  sources.wordmarkMono,
  sources.adaptiveBackground,
  sources.adaptiveForeground,
];
for (const name of webSvgNames) {
  fs.copyFileSync(path.join(dirs.logo, name), path.join(dirs.webLogo, name));
  console.log(`apps/web/public/brand/logo/${name}`);
}
fs.copyFileSync(path.join(dirs.logo, sources.favicon), path.join(root, "apps/web/public/brand/favicon.svg"));
console.log("apps/web/public/brand/favicon.svg");

for (const name of ["og-1200x630.svg", "og-1200x630.png"]) {
  fs.copyFileSync(social(name), path.join(dirs.webSocial, name));
  console.log(`apps/web/public/brand/social/${name}`);
}

fs.rmSync(fontTmp, { recursive: true, force: true });
console.log("done");
