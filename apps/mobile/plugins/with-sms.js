// Native SMS permissions and receivers for the `modules/sms` Expo module.
//
// The receivers' classes live in the autolinked :sms library; the app manifest
// still has to declare them (with the right exported/permission attributes)
// and request the dangerous SMS/phone-state permissions. This mod is
// idempotent: prebuild can run as often as needed.
const fs = require("node:fs");
const path = require("node:path");

const {
  withAndroidManifest,
  withDangerousMod,
} = require("@expo/config-plugins");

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

// The SMS preferences hold the gateway device token (keystore-encrypted) and
// queued message bodies. Auto Backup and device transfer must never carry
// them to another device or a cloud copy. These files mirror expo-secure-store's
// rules (which we replace) and add the SMS exclusion.
const BACKUP_RULES = `<?xml version="1.0" encoding="utf-8"?>

<!--  Auto Backup configuration for Android 11 and lower -->
<full-backup-content>
  <include domain="sharedpref" path="."/>
  <exclude domain="sharedpref" path="SecureStore"/>
  <exclude domain="sharedpref" path="ppipac.sms"/>
</full-backup-content>
`;
const DATA_EXTRACTION_RULES = `<?xml version="1.0" encoding="utf-8"?>

<!--  Auto Backup configuration for Android 12 and higher -->
<data-extraction-rules>
  <cloud-backup>
    <include domain="sharedpref" path="."/>
    <exclude domain="sharedpref" path="SecureStore"/>
    <exclude domain="sharedpref" path="ppipac.sms"/>
  </cloud-backup>
  <device-transfer>
    <include domain="sharedpref" path="."/>
    <exclude domain="sharedpref" path="SecureStore"/>
    <exclude domain="sharedpref" path="ppipac.sms"/>
  </device-transfer>
</data-extraction-rules>
`;
const BACKUP_RULES_NAME = "ppipac_backup_rules";
const DATA_EXTRACTION_RULES_NAME = "ppipac_data_extraction_rules";

function writeIfChanged(target, contents) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const current = fs.existsSync(target) ? fs.readFileSync(target, "utf8") : null;
  if (current !== contents) fs.writeFileSync(target, contents);
}

function withSms(config) {
  config = withDangerousMod(config, [
    "android",
    async (mod) => {
      const xmlDir = path.join(
        mod.modRequest.projectRoot,
        "android",
        "app",
        "src",
        "main",
        "res",
        "xml",
      );
      writeIfChanged(
        path.join(xmlDir, `${BACKUP_RULES_NAME}.xml`),
        BACKUP_RULES,
      );
      writeIfChanged(
        path.join(xmlDir, `${DATA_EXTRACTION_RULES_NAME}.xml`),
        DATA_EXTRACTION_RULES,
      );
      return mod;
    },
  ]);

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

    // Replace expo-secure-store's default rules with ours, which add the SMS
    // preferences to the exclusion list (and keep SecureStore excluded).
    application.$ = application.$ ?? {};
    application.$["android:fullBackupContent"] = `@xml/${BACKUP_RULES_NAME}`;
    application.$["android:dataExtractionRules"] = `@xml/${DATA_EXTRACTION_RULES_NAME}`;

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
