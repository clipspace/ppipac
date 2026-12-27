import crypto from "node:crypto";

/**
 * Deterministic manifest id for an OTA publish.
 *
 * expo-updates decides whether to download by comparing the manifest id with
 * the update it is running. A random UUID on every publish forced a re-download
 * even when the exported JS and assets were byte-identical, so the id is
 * derived from the launch asset hash (and the asset hashes) instead.
 */
export function manifestId({ launchAsset, assets = [] }) {
  const digest = crypto.createHash("sha256");
  digest.update("ppipac-ota-v1\0");
  digest.update(String(launchAsset?.hash ?? ""));
  const hashes = assets.map((asset) => String(asset?.hash ?? "")).sort();
  for (const value of hashes) {
    digest.update("\0");
    digest.update(value);
  }
  const hex = digest.digest("hex");
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `5${hex.slice(13, 16)}`,
    `a${hex.slice(17, 20)}`,
    hex.slice(20, 32),
  ].join("-");
}

/**
 * Expo Router stores a file-based route in the bundle by its context key:
 * the path relative to the `app` directory, prefixed with `./` and using
 * forward slashes (e.g. `app/(app)/settings.tsx` -> `./(app)/settings.tsx`).
 * Normalizing the separator keeps output identical across platforms.
 */
export function routeContextKey(relativePath) {
  const normalized = String(relativePath).replace(/\\/g, "/").replace(/^\.?\//, "");
  return `./${normalized}`;
}

/**
 * Fail when the exported bundle is missing any required route or feature
 * marker. `contains` is injected so the check is pure and testable without
 * reading a multi-megabyte binary in unit tests.
 */
export function validateBundleStrings({
  requiredRoutes = [],
  requiredMarkers = [],
  contains,
  source = "bundle",
}) {
  if (typeof contains !== "function") {
    throw new TypeError("validateBundleStrings requires a contains(string) function");
  }
  const missingRoutes = requiredRoutes.filter((route) => !contains(route));
  const missingMarkers = requiredMarkers.filter((marker) => !contains(marker));
  if (missingRoutes.length > 0 || missingMarkers.length > 0) {
    const parts = [];
    if (missingRoutes.length > 0) {
      parts.push(`missing routes: ${missingRoutes.join(", ")}`);
    }
    if (missingMarkers.length > 0) {
      parts.push(`missing feature markers: ${missingMarkers.join(", ")}`);
    }
    throw new Error(`OTA ${source} failed validation: ${parts.join("; ")}`);
  }
  return { routes: requiredRoutes.length, markers: requiredMarkers.length };
}

const EXPO_CLIENT_FIELDS = [
  "name",
  "slug",
  "version",
  "sdkVersion",
  "runtimeVersion",
  "scheme",
  "orientation",
  "platforms",
];

function pickDefined(source, keys) {
  const output = {};
  if (!source || typeof source !== "object") return output;
  for (const key of keys) {
    if (source[key] !== undefined) output[key] = source[key];
  }
  return output;
}

/**
 * The subset of the resolved Expo config that expo-constants exposes as
 * Constants.expoConfig inside an OTA-updated bundle. Only public, whitelisted
 * fields are copied so tokens or local file paths never land in the manifest.
 */
export function buildExpoClient(config) {
  const client = pickDefined(config, EXPO_CLIENT_FIELDS);
  const android = pickDefined(config?.android, [
    "package",
    "versionCode",
    "permissions",
    "blockedPermissions",
    "predictiveBackGestureEnabled",
  ]);
  if (Object.keys(android).length > 0) client.android = android;
  const ios = pickDefined(config?.ios, [
    "bundleIdentifier",
    "supportsTablet",
    "infoPlist",
  ]);
  if (Object.keys(ios).length > 0) client.ios = ios;
  return client;
}

function hasSameSchemes(declared, emitted) {
  const declaredList = (Array.isArray(declared) ? declared : [declared]).filter(
    (value) => typeof value === "string",
  );
  if (declaredList.length === 0) return true;
  const emittedList = (Array.isArray(emitted) ? emitted : [emitted]).filter(
    (value) => typeof value === "string",
  );
  return (
    emittedList.length === declaredList.length &&
    declaredList.every((value) => emittedList.includes(value))
  );
}

/**
 * Refuse to publish a manifest whose expoClient disagrees with the resolved
 * app config; otherwise an OTA update can silently break deep linking.
 */
export function validateExpoClient(config, expoClient) {
  if (!hasSameSchemes(config?.scheme, expoClient?.scheme)) {
    throw new Error(
      `OTA manifest expoClient.scheme ${JSON.stringify(expoClient?.scheme)} ` +
        `does not match app config scheme ${JSON.stringify(config?.scheme)}`,
    );
  }
  const androidPackage = config?.android?.package;
  if (
    typeof androidPackage === "string" &&
    androidPackage.length > 0 &&
    expoClient?.android?.package !== androidPackage
  ) {
    throw new Error(
      `OTA manifest expoClient.android.package ${JSON.stringify(expoClient?.android?.package)} ` +
        `does not match app config android.package ${JSON.stringify(androidPackage)}`,
    );
  }
  const bundleIdentifier = config?.ios?.bundleIdentifier;
  if (
    typeof bundleIdentifier === "string" &&
    bundleIdentifier.length > 0 &&
    expoClient?.ios?.bundleIdentifier !== bundleIdentifier
  ) {
    throw new Error(
      `OTA manifest expoClient.ios.bundleIdentifier ${JSON.stringify(expoClient?.ios?.bundleIdentifier)} ` +
        `does not match app config ios.bundleIdentifier ${JSON.stringify(bundleIdentifier)}`,
    );
  }
}
