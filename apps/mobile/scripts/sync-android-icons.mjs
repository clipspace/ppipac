//Co-created by ai DeepSeek V4.1 Flash 1017
//
// Regenerate the Android launcher and splash resources from the brand PNGs in
// apps/mobile/assets.
//
// `apps/mobile/android/` is a gitignored prebuild artifact. Expo only writes
// these mipmaps during `expo prebuild`, so a rebrand in brand/ never reached
// an already-generated android/ tree: release APKs up to 0.4.9 still shipped
// the old light "pp" icon and splash even though the source assets had been
// the brass paperclip spectacles for days.
//
// Usage (after changing assets, before assembleRelease):
//   node apps/mobile/scripts/sync-android-icons.mjs
//
// Requires sharp (a repo dependency).

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(here, "..");
const res = path.join(appRoot, "android/app/src/main/res");
const assets = path.join(appRoot, "assets");

const sharp = (await import("sharp")).default;

if (!fs.existsSync(res)) {
  console.error(`No generated resources at ${res}. Run expo prebuild first.`);
  process.exit(1);
}

const DENSITIES = [
  ["mdpi", 1, 108],
  ["hdpi", 1.5, 162],
  ["xhdpi", 2, 216],
  ["xxhdpi", 3, 324],
  ["xxxhdpi", 4, 432],
];

const fullIcon = path.join(assets, "icon.png");
const foreground = path.join(assets, "android-icon-foreground.png");
const monochrome = path.join(assets, "android-icon-monochrome.png");
const splashMark = path.join(assets, "splash-icon.png");

const webp = { lossless: true };

/** A circular copy for the legacy `roundIcon` slots. Android does not mask it. */
async function roundIcon(size) {
  const mask = Buffer.from(
    `<svg width="${size}" height="${size}" xmlns="http://www.w3.org/2000/svg">` +
      `<circle cx="${size / 2}" cy="${size / 2}" r="${size / 2}" fill="#fff"/></svg>`,
  );
  return sharp(fullIcon)
    .resize(size, size)
    .composite([{ input: mask, blend: "dest-in" }])
    .webp(webp)
    .toBuffer();
}

/** Transparent splash canvas with the mark centred, like Expo's own output. */
async function splash(size) {
  const mark = await sharp(splashMark)
    .resize(Math.round(size * 0.6), Math.round(size * 0.6), { fit: "inside" })
    .png()
    .toBuffer();
  return sharp({
    create: {
      width: size,
      height: size,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    },
  })
    .composite([{ input: mark, gravity: "center" }])
    .png()
    .toBuffer();
}

for (const [density, factor, adaptiveSize] of DENSITIES) {
  const legacy = Math.round(48 * factor);
  const mipmap = path.join(res, `mipmap-${density}`);
  const drawable = path.join(res, `drawable-${density}`);
  fs.mkdirSync(mipmap, { recursive: true });
  fs.mkdirSync(drawable, { recursive: true });

  await sharp(fullIcon).resize(legacy, legacy).webp(webp).toFile(path.join(mipmap, "ic_launcher.webp"));
  fs.writeFileSync(path.join(mipmap, "ic_launcher_round.webp"), await roundIcon(legacy));
  await sharp(foreground)
    .resize(adaptiveSize, adaptiveSize)
    .webp(webp)
    .toFile(path.join(mipmap, "ic_launcher_foreground.webp"));
  await sharp(monochrome)
    .resize(adaptiveSize, adaptiveSize)
    .webp(webp)
    .toFile(path.join(mipmap, "ic_launcher_monochrome.webp"));
  fs.writeFileSync(
    path.join(drawable, "splashscreen_logo.png"),
    await splash(Math.round(288 * factor)),
  );
  console.log(`${density}: launcher ${legacy}px, adaptive ${adaptiveSize}px, splash ${Math.round(288 * factor)}px`);
}

// The dark brand field replaces the old light template colours.
const colorsPath = path.join(res, "values/colors.xml");
const colors = fs.readFileSync(colorsPath, "utf8");
fs.writeFileSync(
  colorsPath,
  colors
    .replace(/(<color name="iconBackground">)[^<]*(<\/color>)/, "$1#131F1A$2")
    .replace(/(<color name="splashscreen_background">)[^<]*(<\/color>)/, "$1#131F1A$2")
    .replace(/(<color name="activityBackground">)[^<]*(<\/color>)/, "$1#131F1A$2"),
);
console.log("colors.xml: dark icon and splash backgrounds");
