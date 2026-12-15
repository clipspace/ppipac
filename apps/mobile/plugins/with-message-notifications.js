//Co-created by ai DeepSeek V4.1 Flash 1017
// The banner has to be built on the phone: FCM's declarative `image` is a
// single bitmap (the Firebase SDK paints it as both the large icon and the
// expanded picture), so the chat photo and the attachment cannot both be
// declarative. This plugin prebuilds everything the native builder needs:
//
//   * `res/raw/blub.mp3` for the message channel sound,
//   * `dev/ppipac/mobile/push/MessageNotificationService.kt`, and
//   * a manifest that gives that service the MESSAGING_EVENT intent filter
//     instead of expo-notifications' service.
//
// It is idempotent: prebuild can run as often as needed, and a missing sound
// file only removes the stale copy (the channel then uses the default sound).
const fs = require("node:fs");
const path = require("node:path");

const {
  withAndroidManifest,
  withAppBuildGradle,
  withDangerousMod,
} = require("@expo/config-plugins");

const SERVICE = "dev.ppipac.mobile.push.MessageNotificationService";
const RECEIVER = "dev.ppipac.mobile.push.NotificationDeleteReceiver";
const EXPO_SERVICE = "expo.modules.notifications.service.ExpoFirebaseMessagingService";
const SOUND = "blub.mp3";
const MESSAGING_EVENT = "com.google.firebase.MESSAGING_EVENT";
const TOOLS_NS = "http://schemas.android.com/tools";
// expo-notifications already ships this at runtime (`implementation`, so app
// code cannot see it). The service below needs the Firebase classes to
// compile against; keep the version in step with expo-notifications'
// android/build.gradle.
const FIREBASE_MESSAGING = "com.google.firebase:firebase-messaging:25.0.1";

function writeFile(target, contents) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const current = fs.existsSync(target) ? fs.readFileSync(target, "utf8") : null;
  if (current !== contents) fs.writeFileSync(target, contents);
}

function withMessageNotifications(config) {
  config = withAppBuildGradle(config, (mod) => {
    if (mod.modResults.language !== "groovy") return mod;
    if (mod.modResults.contents.includes(FIREBASE_MESSAGING)) return mod;
    mod.modResults.contents = mod.modResults.contents.replace(
      /dependencies\s?{/,
      `dependencies {\n    implementation '${FIREBASE_MESSAGING}'`,
    );
    return mod;
  });

  config = withDangerousMod(config, [
    "android",
    async (mod) => {
      const root = mod.modRequest.projectRoot;

      const rawDir = path.join(root, "android", "app", "src", "main", "res", "raw");
      const sound = path.join(rawDir, SOUND);
      const source = path.join(root, "assets", "sounds", SOUND);
      if (fs.existsSync(source)) {
        fs.mkdirSync(rawDir, { recursive: true });
        fs.copyFileSync(source, sound);
      } else {
        fs.rmSync(sound, { force: true });
      }

      const kotlin = fs.readFileSync(
        path.join(__dirname, "android", "MessageNotificationService.kt"),
        "utf8",
      );
      writeFile(
        path.join(
          root,
          "android",
          "app",
          "src",
          "main",
          "java",
          ...SERVICE.split("."),
        ) + ".kt",
        kotlin,
      );

      return mod;
    },
  ]);

  config = withAndroidManifest(config, (mod) => {
    const manifest = mod.modResults.manifest;
    manifest.$ = manifest.$ ?? {};
    if (!manifest.$["xmlns:tools"]) manifest.$["xmlns:tools"] = TOOLS_NS;

    const application = manifest.application?.[0];
    if (!application) return mod;
    const services = (application.service ?? []).filter(
      (service) => service.$?.["android:name"] !== SERVICE,
    );

    // expo-notifications registers a FirebaseMessagingService of its own, and
    // only one service can receive MESSAGING_EVENT. Removing it from the app
    // manifest wins over the library manifest's entry.
    if (!services.some((s) => s.$?.["android:name"] === EXPO_SERVICE)) {
      services.push({
        $: { "android:name": EXPO_SERVICE, "tools:node": "remove" },
      });
    }

    services.push({
      $: {
        "android:name": SERVICE,
        "android:exported": "false",
      },
      "intent-filter": [
        {
          $: { "android:priority": "1" },
          action: [{ $: { "android:name": MESSAGING_EVENT } }],
        },
      ],
    });

    application.service = services;

    // Swiping a banner away must also drop its line from the group summary.
    // The PendingIntent targets this receiver explicitly, so no intent filter.
    const receivers = (application.receiver ?? []).filter(
      (receiver) => receiver.$?.["android:name"] !== RECEIVER,
    );
    receivers.push({
      $: { "android:name": RECEIVER, "android:exported": "false" },
    });
    application.receiver = receivers;
    return mod;
  });

  return config;
}

module.exports = withMessageNotifications;
