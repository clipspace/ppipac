//Co-created by ai DeepSeek V4.1 Flash 1017
//
// Regenerate the Android launcher and splash resources from the brand PNGs in
// apps/mobile/assets, including the alternate launcher icons the App icon
// setting switches between.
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
const splashMarkDark = path.join(assets, "splash-icon-dark.png");

/** YORD's canvas tokens: the default look owns the screen before JS boots,
 * so the native splash and launcher field match YORD instead of the old
 * ppipac graphite ground. */
const YORD_DARK_CANVAS = "#000000";
const YORD_LIGHT_CANVAS = "#f5f4f5";

const webp = { lossless: true };

/**
 * The alternate icons are recolours of the existing mark, never new artwork:
 * the same paperclip, a different field. `brass` inverts the default (brass
 * field, dark mark); `mono` is the cream monochrome mark on charcoal.
 */
const VARIANTS = {
  brass: {
    background: "#D9A441",
    mark: "#131F1A",
    monochrome: "#131F1A",
    colorName: "iconBackgroundBrass",
  },
  mono: {
    background: "#0E0E0E",
    mark: "#F2EDE0",
    monochrome: "#F2EDE0",
    colorName: "iconBackgroundMono",
  },
};

/** The two colours the shipped icon is made of. */
const SOURCE_BACKGROUND = [19, 31, 26];
const SOURCE_MARK = [217, 164, 65];

function hexToRgb(hex) {
  const value = hex.replace("#", "");
  return [
    Number.parseInt(value.slice(0, 2), 16),
    Number.parseInt(value.slice(2, 4), 16),
    Number.parseInt(value.slice(4, 6), 16),
  ];
}

function distanceSquared(data, offset, rgb) {
  const dr = data[offset] - rgb[0];
  const dg = data[offset + 1] - rgb[1];
  const db = data[offset + 2] - rgb[2];
  return dr * dr + dg * dg + db * db;
}

/** Map the icon's two source colours onto a variant's field and mark. */
async function recolorFullIcon(background, mark) {
  const field = hexToRgb(background);
  const glyph = hexToRgb(mark);
  const { data, info } = await sharp(fullIcon)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  for (let offset = 0; offset < data.length; offset += 4) {
    if (data[offset + 3] === 0) continue;
    const target =
      distanceSquared(data, offset, SOURCE_BACKGROUND) <=
      distanceSquared(data, offset, SOURCE_MARK)
        ? field
        : glyph;
    data[offset] = target[0];
    data[offset + 1] = target[1];
    data[offset + 2] = target[2];
  }
  return sharp(data, {
    raw: { width: info.width, height: info.height, channels: 4 },
  })
    .png()
    .toBuffer();
}

/** Recolour a transparent mark, keeping its alpha (the shape stays exact). */
async function recolorMark(file, hex) {
  const rgb = hexToRgb(hex);
  const { data, info } = await sharp(file)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  for (let offset = 0; offset < data.length; offset += 4) {
    if (data[offset + 3] === 0) continue;
    data[offset] = rgb[0];
    data[offset + 1] = rgb[1];
    data[offset + 2] = rgb[2];
  }
  return sharp(data, {
    raw: { width: info.width, height: info.height, channels: 4 },
  })
    .png()
    .toBuffer();
}

/** A circular copy for the legacy `roundIcon` slots. Android does not mask it. */
async function roundIconFrom(source, size) {
  const mask = Buffer.from(
    `<svg width="${size}" height="${size}" xmlns="http://www.w3.org/2000/svg">` +
      `<circle cx="${size / 2}" cy="${size / 2}" r="${size / 2}" fill="#fff"/></svg>`,
  );
  return sharp(source)
    .resize(size, size)
    .composite([{ input: mask, blend: "dest-in" }])
    .webp(webp)
    .toBuffer();
}

async function roundIcon(size) {
  return roundIconFrom(fullIcon, size);
}

/** Transparent splash canvas with the mark centred, like Expo's own output. */
async function splash(size, source = splashMark) {
  const mark = await sharp(source)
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

const variantSources = {};
for (const [name, variant] of Object.entries(VARIANTS)) {
  const full = await recolorFullIcon(variant.background, variant.mark);
  const adaptiveForeground = await recolorMark(foreground, variant.mark);
  const adaptiveMonochrome = await recolorMark(monochrome, variant.monochrome);
  variantSources[name] = { full, adaptiveForeground, adaptiveMonochrome };

  // Metro needs a real file to show the preview in Settings → This device.
  fs.writeFileSync(path.join(assets, `icon-${name}.png`), full);

  const xml = (foregroundName) =>
    `<?xml version="1.0" encoding="utf-8"?>\n` +
    `<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n` +
    `    <background android:drawable="@color/${variant.colorName}"/>\n` +
    `    <foreground android:drawable="@mipmap/${foregroundName}"/>\n` +
    `    <monochrome android:drawable="@mipmap/ic_launcher_${name}_monochrome"/>\n` +
    `</adaptive-icon>\n`;
  fs.mkdirSync(path.join(res, "mipmap-anydpi-v26"), { recursive: true });
  fs.writeFileSync(
    path.join(res, `mipmap-anydpi-v26/ic_launcher_${name}.xml`),
    xml(`ic_launcher_${name}_foreground`),
  );
  fs.writeFileSync(
    path.join(res, `mipmap-anydpi-v26/ic_launcher_${name}_round.xml`),
    xml(`ic_launcher_${name}_foreground`),
  );
}

for (const [density, factor, adaptiveSize] of DENSITIES) {
  const legacy = Math.round(48 * factor);
  const mipmap = path.join(res, `mipmap-${density}`);
  const drawable = path.join(res, `drawable-${density}`);
  const nightDrawable = path.join(res, `drawable-night-${density}`);
  fs.mkdirSync(mipmap, { recursive: true });
  fs.mkdirSync(drawable, { recursive: true });
  fs.mkdirSync(nightDrawable, { recursive: true });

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
  // Same mark, opposite ink: the light splash is dark glasses on the YORD
  // light canvas and the dark one is cream glasses on the YORD dark canvas.
  fs.writeFileSync(
    path.join(nightDrawable, "splashscreen_logo.png"),
    await splash(Math.round(288 * factor), splashMarkDark),
  );

  for (const [name, source] of Object.entries(variantSources)) {
    await sharp(source.full)
      .resize(legacy, legacy)
      .webp(webp)
      .toFile(path.join(mipmap, `ic_launcher_${name}.webp`));
    fs.writeFileSync(
      path.join(mipmap, `ic_launcher_${name}_round.webp`),
      await roundIconFrom(source.full, legacy),
    );
    await sharp(source.adaptiveForeground)
      .resize(adaptiveSize, adaptiveSize)
      .webp(webp)
      .toFile(path.join(mipmap, `ic_launcher_${name}_foreground.webp`));
    await sharp(source.adaptiveMonochrome)
      .resize(adaptiveSize, adaptiveSize)
      .webp(webp)
      .toFile(path.join(mipmap, `ic_launcher_${name}_monochrome.webp`));
  }

  console.log(`${density}: launcher ${legacy}px, adaptive ${adaptiveSize}px, splash ${Math.round(288 * factor)}px`);
}

// The YORD canvas replaces the old graphite neutral ground, and each
// alternate icon gets its own field colour for the adaptive XML above. The
// splash keeps the YORD light canvas for the light theme and the YORD dark
// canvas for the dark one.
const colorsPath = path.join(res, "values/colors.xml");
let colors = fs.readFileSync(colorsPath, "utf8");
colors = colors
  .replace(/(<color name="iconBackground">)[^<]*(<\/color>)/, `$1${YORD_DARK_CANVAS}$2`)
  .replace(/(<color name="splashscreen_background">)[^<]*(<\/color>)/, `$1${YORD_LIGHT_CANVAS}$2`)
  .replace(/(<color name="activityBackground">)[^<]*(<\/color>)/, `$1${YORD_DARK_CANVAS}$2`);
for (const variant of Object.values(VARIANTS)) {
  if (colors.includes(`name="${variant.colorName}"`)) {
    colors = colors.replace(
      new RegExp(`(<color name="${variant.colorName}">)[^<]*(</color>)`),
      `$1${variant.background}$2`,
    );
  } else {
    colors = colors.replace(
      "</resources>",
      `  <color name="${variant.colorName}">${variant.background}</color>\n</resources>`,
    );
  }
}
fs.writeFileSync(colorsPath, colors);

// expo-splash-screen writes the night colour during prebuild; keep it in step
// when the script is re-run over an existing android/ tree.
const nightColorsPath = path.join(res, "values-night/colors.xml");
if (fs.existsSync(nightColorsPath)) {
  let night = fs.readFileSync(nightColorsPath, "utf8");
  if (night.includes('name="splashscreen_background"')) {
    night = night.replace(
      /(<color name="splashscreen_background">)[^<]*(<\/color>)/,
      `$1${YORD_DARK_CANVAS}$2`,
    );
  } else if (night.includes("</resources>")) {
    night = night.replace(
      "</resources>",
      `  <color name="splashscreen_background">${YORD_DARK_CANVAS}</color>\n</resources>`,
    );
  }
  fs.writeFileSync(nightColorsPath, night);
}

console.log("colors.xml: YORD icon and splash canvases, alternate icon fields");
