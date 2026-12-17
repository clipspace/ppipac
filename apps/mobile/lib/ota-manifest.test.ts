import { describe, expect, it } from "vitest";

import { manifestId } from "../scripts/ota-manifest.mjs";

const bundle = { hash: "bundle-hash-1" };
const assets = [{ hash: "asset-b" }, { hash: "asset-a" }];

describe("manifestId", () => {
  it("is identical for a byte-identical republish", () => {
    expect(manifestId({ launchAsset: bundle, assets })).toBe(
      manifestId({ launchAsset: { hash: "bundle-hash-1" }, assets: [...assets].reverse() }),
    );
  });

  it("changes when the launch bundle changes", () => {
    expect(manifestId({ launchAsset: bundle, assets })).not.toBe(
      manifestId({ launchAsset: { hash: "bundle-hash-2" }, assets }),
    );
  });

  it("changes when an asset changes", () => {
    expect(manifestId({ launchAsset: bundle, assets })).not.toBe(
      manifestId({ launchAsset: bundle, assets: [{ hash: "asset-b" }, { hash: "asset-c" }] }),
    );
  });

  it("is a UUID-shaped update id", () => {
    expect(manifestId({ launchAsset: bundle, assets })).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/,
    );
  });
});
