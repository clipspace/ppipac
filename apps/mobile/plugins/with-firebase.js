//Co-created by ai DeepSeek V4.1 Flash 1017
// Expo SDK 58 ships the GoogleServices config mods but prebuild did not apply
// them for this project. This plugin is idempotent: it copies
// google-services.json, adds the Gradle classpath and applies the plugin only
// when a previous run left them out.
const fs = require("node:fs");
const path = require("node:path");
const {
  withAppBuildGradle,
  withDangerousMod,
  withProjectBuildGradle,
} = require("@expo/config-plugins");

const VERSION = "4.4.4";
const CLASSPATH = "com.google.gms:google-services";
const PLUGIN = "com.google.gms.google-services";

function withFirebase(config) {
  if (!config.android?.googleServicesFile) return config;

  config = withProjectBuildGradle(config, (mod) => {
    if (mod.modResults.language !== "groovy") return mod;
    if (mod.modResults.contents.includes(CLASSPATH)) return mod;
    mod.modResults.contents = mod.modResults.contents.replace(
      /dependencies\s?{/,
      `dependencies {\n        classpath '${CLASSPATH}:${VERSION}'`,
    );
    return mod;
  });

  config = withAppBuildGradle(config, (mod) => {
    if (mod.modResults.language !== "groovy") return mod;
    if (mod.modResults.contents.includes(PLUGIN)) return mod;
    mod.modResults.contents += `\napply plugin: '${PLUGIN}'\n`;
    return mod;
  });

  config = withDangerousMod(config, [
    "android",
    async (mod) => {
      const source = path.resolve(
        mod.modRequest.projectRoot,
        mod.android?.googleServicesFile ?? "./google-services.json",
      );
      const target = path.join(
        mod.modRequest.projectRoot,
        "android",
        "app",
        "google-services.json",
      );
      if (fs.existsSync(source)) {
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.copyFileSync(source, target);
      }
      return mod;
    },
  ]);

  return config;
}

module.exports = withFirebase;
