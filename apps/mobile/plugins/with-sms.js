// Native SMS permissions and receivers for the `modules/sms` Expo module.
//
// The receivers' classes live in the autolinked :sms library; the app manifest
// still has to declare them (with the right exported/permission attributes)
// and request the dangerous SMS/phone-state permissions. This mod is
// idempotent: prebuild can run as often as needed.
const { withAndroidManifest } = require("@expo/config-plugins");

const PERMISSIONS = [
  "android.permission.SEND_SMS",
  "android.permission.RECEIVE_SMS",
  "android.permission.READ_SMS",
  "android.permission.READ_PHONE_STATE",
  "android.permission.RECEIVE_BOOT_COMPLETED",
];

const SMS_RECEIVER = "dev.ppipac.mobile.sms.SmsReceiver";
const SENT_RECEIVER = "dev.ppipac.mobile.sms.SmsSentReceiver";
const DELIVERED_RECEIVER = "dev.ppipac.mobile.sms.SmsDeliveredReceiver";
const RETRY_RECEIVER = "dev.ppipac.mobile.sms.SmsRetryReceiver";
const BOOT_RECEIVER = "dev.ppipac.mobile.sms.SmsBootReceiver";

const RECEIVERS = [
  {
    $: {
      "android:name": SMS_RECEIVER,
      "android:enabled": "true",
      "android:exported": "true",
      "android:permission": "android.permission.BROADCAST_SMS",
    },
    "intent-filter": [
      {
        $: { "android:priority": "999" },
        action: [{ $: { "android:name": "android.provider.Telephony.SMS_RECEIVED" } }],
      },
    ],
  },
  {
    $: {
      "android:name": SENT_RECEIVER,
      "android:enabled": "true",
      "android:exported": "false",
    },
  },
  {
    $: {
      "android:name": DELIVERED_RECEIVER,
      "android:enabled": "true",
      "android:exported": "false",
    },
  },
  {
    $: {
      "android:name": RETRY_RECEIVER,
      "android:enabled": "true",
      "android:exported": "false",
    },
  },
  {
    $: {
      "android:name": BOOT_RECEIVER,
      "android:enabled": "true",
      "android:exported": "true",
    },
    "intent-filter": [
      {
        action: [{ $: { "android:name": "android.intent.action.BOOT_COMPLETED" } }],
      },
      {
        action: [{ $: { "android:name": "android.intent.action.MY_PACKAGE_REPLACED" } }],
      },
    ],
  },
];

const RECEIVER_NAMES = new Set(
  RECEIVERS.map((receiver) => receiver.$["android:name"]),
);

function withSms(config) {
  return withAndroidManifest(config, (mod) => {
    const manifest = mod.modResults.manifest;

    const permissions = manifest["uses-permission"] ?? [];
    for (const permission of PERMISSIONS) {
      if (!permissions.some((entry) => entry.$?.["android:name"] === permission)) {
        permissions.push({ $: { "android:name": permission } });
      }
    }
    manifest["uses-permission"] = permissions;

    const application = manifest.application?.[0];
    if (!application) return mod;

    // Rebuild our entries every prebuild so stale priority/exported flags
    // from an older APK cannot linger. Everything else is left untouched.
    const receivers = (application.receiver ?? []).filter(
      (receiver) => !RECEIVER_NAMES.has(receiver.$?.["android:name"]),
    );
    receivers.push(...RECEIVERS.map((receiver) => JSON.parse(JSON.stringify(receiver))));
    application.receiver = receivers;
    return mod;
  });
}

module.exports = withSms;
