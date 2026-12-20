// Registers the image-paste-aware AndroidTextInput manager before
// MainReactPackage. RN resolves AndroidTextInput lazily from packages in order
// and MainReactPackage exposes ReactTextInputManager on demand, so simply
// appending a package would never win; inserting at index 0 makes the
// ViewManagerOnDemandReactPackage in ImagePastePackage answer first.
//
// The Kotlin classes live in the autolinked modules/clipboard-paste project
// (already part of the app module's dependencies), so only MainApplication's
// package list needs this code mod. Idempotent for repeated prebuilds.
const { withMainApplication } = require("@expo/config-plugins");

const PACKAGE_INSTANCE = "dev.ppipac.mobile.clipboard.ImagePastePackage()";
const AT_ZERO = new RegExp(
  `^\\s*add\\(0,\\s*${PACKAGE_INSTANCE.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\)\\s*;?\\s*$`,
  "m",
);
const ANY_ADD = new RegExp(
  `^\\s*add\\(\\d+,\\s*${PACKAGE_INSTANCE.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\)\\s*;?\\s*\\r?\\n`,
  "gm",
);

function withImagePaste(config) {
  return withMainApplication(config, (mod) => {
    let contents = mod.modResults.contents;

    const match = /PackageList\(this\)\.packages\.apply\s*\{/.exec(contents);
    if (!match || match.index === undefined) {
      throw new Error(
        "[with-image-paste] PackageList(this).packages.apply block not found in MainApplication",
      );
    }

    const blockStart = match.index + match[0].length;
    const blockEnd = contents.indexOf("}", blockStart);
    const block = blockEnd === -1 ? "" : contents.slice(blockStart, blockEnd);
    if (AT_ZERO.test(block)) return mod;

    // Repair a stale manual/old-index insertion before adding the index-0 one.
    contents = contents.replace(ANY_ADD, "");
    contents = contents.replace(
      /^\s*\/\/ Image paste TextInput override must precede MainReactPackage\.\r?\n/gm,
      "",
    );
    const refreshed = /PackageList\(this\)\.packages\.apply\s*\{/.exec(contents);
    const insertAt = refreshed.index + refreshed[0].length;
    mod.modResults.contents =
      contents.slice(0, insertAt) +
      `\n          // Image paste TextInput override must precede MainReactPackage.\n          add(0, ${PACKAGE_INSTANCE})` +
      contents.slice(insertAt);
    return mod;
  });
}

module.exports = withImagePaste;
