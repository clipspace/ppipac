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

function withImagePaste(config) {
  return withMainApplication(config, (mod) => {
    const contents = mod.modResults.contents;
    if (contents.includes(PACKAGE_INSTANCE)) return mod;

    const match = /PackageList\(this\)\.packages\.apply\s*\{/.exec(contents);
    if (!match || match.index === undefined) {
      throw new Error(
        "[with-image-paste] PackageList(this).packages.apply block not found in MainApplication",
      );
    }
    const insertAt = match.index + match[0].length;
    mod.modResults.contents =
      contents.slice(0, insertAt) +
      `\n          // Image paste TextInput override must precede MainReactPackage.\n          add(0, ${PACKAGE_INSTANCE})` +
      contents.slice(insertAt);
    return mod;
  });
}

module.exports = withImagePaste;
