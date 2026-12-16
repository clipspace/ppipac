//Co-created by ai DeepSeek V4.1 Flash 1017
//
// Launcher icon aliases for the App icon setting.
//
// Android cannot repoint `android:icon` of a running app, but it can enable one
// `activity-alias` and disable the others. This plugin makes prebuild emit one
// alias per choice (default / brass / mono) and moves the MAIN/LAUNCHER intent
// filter off MainActivity onto the aliases, so exactly one launcher entry is
// enabled. `modules/app-icon` does the runtime switch with
// PackageManager.setComponentEnabledSetting.
//
// The alternate mipmaps are written by scripts/sync-android-icons.mjs, which the
// release steps already run after prebuild.
const { withAndroidManifest } = require("@expo/config-plugins");

/** Must stay in step with modules/app-icon/.../AppIconModule.kt. */
const ALIASES = [
  {
    suffix: "MainActivityDefault",
    icon: "@mipmap/ic_launcher",
    roundIcon: "@mipmap/ic_launcher_round",
    enabled: true,
  },
  {
    suffix: "MainActivityBrass",
    icon: "@mipmap/ic_launcher_brass",
    roundIcon: "@mipmap/ic_launcher_brass_round",
    enabled: false,
  },
  {
    suffix: "MainActivityMono",
    icon: "@mipmap/ic_launcher_mono",
    roundIcon: "@mipmap/ic_launcher_mono_round",
    enabled: false,
  },
];

function isLauncherFilter(filter) {
  const actions = (filter.action ?? []).map((action) => action.$?.["android:name"]);
  const categories = (filter.category ?? []).map(
    (category) => category.$?.["android:name"],
  );
  return (
    actions.includes("android.intent.action.MAIN") &&
    categories.includes("android.intent.category.LAUNCHER")
  );
}

function withAppIcons(config) {
  return withAndroidManifest(config, (mod) => {
    const application = mod.modResults.manifest.application?.[0];
    if (!application) return mod;

    const activities = application.activity ?? [];
    const main = activities.find((activity) =>
      String(activity.$?.["android:name"] ?? "").endsWith("MainActivity"),
    );
    if (!main) return mod;

    // The aliases own the launcher entry now; leaving this filter in place
    // would show two icons for the same app.
    main["intent-filter"] = (main["intent-filter"] ?? []).filter(
      (filter) => !isLauncherFilter(filter),
    );

    const target = main.$?.["android:name"] ?? ".MainActivity";
    // Idempotent: prebuild may run over an existing manifest.
    const aliases = (application["activity-alias"] ?? []).filter(
      (alias) =>
        !ALIASES.some((spec) =>
          String(alias.$?.["android:name"] ?? "").endsWith(spec.suffix),
        ),
    );

    for (const spec of ALIASES) {
      aliases.push({
        $: {
          "android:name": `.${spec.suffix}`,
          "android:targetActivity": target,
          "android:enabled": spec.enabled ? "true" : "false",
          "android:exported": "true",
          "android:icon": spec.icon,
          "android:roundIcon": spec.roundIcon,
          "android:label": "@string/app_name",
        },
        "intent-filter": [
          {
            action: [
              { $: { "android:name": "android.intent.action.MAIN" } },
            ],
            category: [
              { $: { "android:name": "android.intent.category.LAUNCHER" } },
            ],
          },
        ],
      });
    }

    application["activity-alias"] = aliases;
    return mod;
  });
}

module.exports = withAppIcons;
