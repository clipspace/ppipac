//Co-created by ai DeepSeek V4.1 Flash 1017
// The banner has to be built on the phone: FCM's declarative `image` is a
// single bitmap (the Firebase SDK paints it as both the large icon and the
// expanded picture), so the chat photo and the attachment cannot both be
// declarative. This plugin prebuilds everything the native builder needs:
//
//   * `dev/ppipac/mobile/push/MessageNotificationService.kt` and its two
//     receivers, and
//   * a manifest that gives that service the MESSAGING_EVENT intent filter
//     instead of expo-notifications' service.
//
// It is idempotent: prebuild can run as often as needed.
const fs = require("node:fs");
const path = require("node:path");

const {
  withAndroidManifest,
  withAppBuildGradle,
  withDangerousMod,
} = require("@expo/config-plugins");

const SERVICE = "dev.ppipac.mobile.push.MessageNotificationService";
const RECEIVER = "dev.ppipac.mobile.push.NotificationDeleteReceiver";
const ACTION_RECEIVER = "dev.ppipac.mobile.push.NotificationActionReceiver";
const EXPO_SERVICE = "expo.modules.notifications.service.ExpoFirebaseMessagingService";
// FileProvider that hands SystemUI the downscaled media thumbnail shown inside
// a MessagingStyle conversation notification. The authority is expanded by the
// manifest merger and must match `notificationPreviewUri` in Kotlin.
const FILE_PROVIDER = "androidx.core.content.FileProvider";
const NOTIFICATION_MEDIA_AUTHORITY = "${applicationId}.notificationmedia";
const NOTIFICATION_MEDIA_PATHS = "ppipac_notification_media";
const NOTIFICATION_MEDIA_XML = `<?xml version="1.0" encoding="utf-8"?>
<paths xmlns:android="http://schemas.android.com/apk/res/android">
    <!-- Only the notification preview cache; no files/ or external storage. -->
    <cache-path name="notification_media" path="notifications/" />
</paths>
`;
const SOUND = "blub.mp3";
const MESSAGING_EVENT = "com.google.firebase.MESSAGING_EVENT";
const TOOLS_NS = "http://schemas.android.com/tools";
// expo-notifications already ships this at runtime (`implementation`, so app
// code cannot see it). The service below needs the Firebase classes to
// compile against; keep the version in step with expo-notifications'
// android/build.gradle.
const FIREBASE_MESSAGING = "com.google.firebase:firebase-messaging:25.0.1";
// Beeper's icon-only "Open" smart action glyph: a rounded window with an
// arrow entering it and a dot outside the bottom-right corner (24dp, tinted
// by SystemUI / MIUI's smart-action row).
const OPEN_ICON_XML = `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24">
    <path
        android:fillColor="#00000000"
        android:strokeColor="#FFFFFFFF"
        android:strokeWidth="1.8"
        android:strokeLineCap="round"
        android:strokeLineJoin="round"
        android:pathData="M14.5,19H7a2,2 0 0 1 -2,-2V7a2,2 0 0 1 2,-2H17a2,2 0 0 1 2,2v4" />
    <path
        android:fillColor="#00000000"
        android:strokeColor="#FFFFFFFF"
        android:strokeWidth="1.8"
        android:strokeLineCap="round"
        android:strokeLineJoin="round"
        android:pathData="M10.2,10.2L14,14M14,10.8V14H10.8" />
    <path
        android:fillColor="#FFFFFFFF"
        android:pathData="M18.5,16.4a2.2,2.2 0 1 1 0,4.4a2.2,2.2 0 1 1 0,-4.4z" />
</vector>
`;

// The Instagram corner badge for chat avatars and shortcuts: the camera mark
// is white on the Instagram gradient circle, like the real app icon.
const INSTAGRAM_ICON_XML = `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24">
    <path
        android:fillColor="#00000000"
        android:strokeColor="#FFFFFFFF"
        android:strokeWidth="1.8"
        android:strokeLineCap="round"
        android:strokeLineJoin="round"
        android:pathData="M7,3h10a4,4 0 0 1 4,4v10a4,4 0 0 1 -4,4H7a4,4 0 0 1 -4,-4V7a4,4 0 0 1 4,-4z" />
    <path
        android:fillColor="#00000000"
        android:strokeColor="#FFFFFFFF"
        android:strokeWidth="1.8"
        android:strokeLineCap="round"
        android:strokeLineJoin="round"
        android:pathData="M16,12a4,4 0 1 1 -8,0a4,4 0 1 1 8,0z" />
    <path
        android:fillColor="#FFFFFFFF"
        android:pathData="M18.2,6.8a1.1,1.1 0 1 1 -2.2,0a1.1,1.1 0 1 1 2.2,0z" />
</vector>
`;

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
      // The message channel uses the system notification sound now; remove the
      // custom one a previous prebuild copied.
      fs.rmSync(path.join(rawDir, SOUND), { force: true });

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
      writeFile(
        path.join(
          root,
          "android",
          "app",
          "src",
          "main",
          "res",
          "drawable",
          "ic_notification_open.xml",
        ),
        OPEN_ICON_XML,
      );
      writeFile(
        path.join(
          root,
          "android",
          "app",
          "src",
          "main",
          "res",
          "drawable",
          "ic_notification_instagram.xml",
        ),
        INSTAGRAM_ICON_XML,
      );
      writeFile(
        path.join(
          root,
          "android",
          "app",
          "src",
          "main",
          "res",
          "xml",
          `${NOTIFICATION_MEDIA_PATHS}.xml`,
        ),
        NOTIFICATION_MEDIA_XML,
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
      (receiver) =>
        receiver.$?.["android:name"] !== RECEIVER &&
        receiver.$?.["android:name"] !== ACTION_RECEIVER,
    );
    receivers.push({
      $: { "android:name": RECEIVER, "android:exported": "false" },
    });
    // Reply / Mark as Read / Mute: the receiver cancels the banner (ending the
    // system's reply spinner) and forwards the action to expo's response
    // listener. Explicit broadcast intents, so no intent filter.
    receivers.push({
      $: { "android:name": ACTION_RECEIVER, "android:exported": "false" },
    });
    application.receiver = receivers;

    // Private cache-only provider for MessagingStyle media thumbnails. The
    // URI is granted read-only to SystemUI per notification; no other app can
    // query it and exported=false keeps it unreachable.
    const providers = (application.provider ?? []).filter(
      (provider) =>
        provider.$?.["android:name"] !== FILE_PROVIDER ||
        provider.$?.["android:authorities"] !== NOTIFICATION_MEDIA_AUTHORITY,
    );
    providers.push({
      $: {
        "android:name": FILE_PROVIDER,
        "android:authorities": NOTIFICATION_MEDIA_AUTHORITY,
        "android:exported": "false",
        "android:grantUriPermissions": "true",
      },
      "meta-data": [
        {
          $: {
            "android:name": "android.support.FILE_PROVIDER_PATHS",
            "android:resource": `@xml/${NOTIFICATION_MEDIA_PATHS}`,
          },
        },
      ],
    });
    application.provider = providers;
    return mod;
  });

  return config;
}

module.exports = withMessageNotifications;
