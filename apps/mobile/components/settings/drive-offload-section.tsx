import { StyleSheet, View } from "react-native";

import { AppText } from "@/components/ui/app-text";
import { Button } from "@/components/ui/button";
import { useDialog } from "@/components/ui/dialog";
import { Notice } from "@/components/ui/notice";
import { ProgressBar } from "@/components/ui/progress-bar";
import { RowList, SettingsSwitchRow } from "@/components/ui/settings-row";
import {
  formatDriveRetryTime,
  formatDriveSize,
  type DriveFetchBack,
  type DriveOffload,
} from "@/lib/drive-media";
import {
  canFetchBack,
  fetchBackEndKey,
  fetchBackMessage,
  fetchBackPercent,
  fetchBackProgressText,
  filesAndSize,
  offloadMessage,
  type OffloadMessage,
} from "@/lib/drive-offload";
import { useI18n } from "@/lib/i18n";

interface OffloadHandlers {
  onReconnect: () => void;
  onResume: () => void;
  /** Files are neither here nor on Drive: the way out is to give them up. */
  onGiveUp: () => void;
}

/** The switch for old files that stay only on Drive, and how it is going. */
export function DriveOffloadSection({
  offload,
  disabled,
  connectBusy,
  onToggle,
  onFetchBack,
  onStop,
  ...handlers
}: OffloadHandlers & {
  offload: DriveOffload;
  disabled: boolean;
  connectBusy: boolean;
  onToggle: (on: boolean) => void;
  onFetchBack: () => void;
  onStop: () => void;
}) {
  const { t, locale } = useI18n();
  const dialog = useDialog();
  const days = offload.older_than_days;
  const back = offload.fetch_back;
  const message = back ? null : offloadMessage(offload);
  const amount = filesAndSize(offload.files, offload.bytes, locale);
  const filled = offload.files > 0 || message || back || offload.lost_files > 0;

  function askOn() {
    dialog.show({
      title: t("settings.backupDrive.offload.confirm.title"),
      message: [
        t("settings.backupDrive.offload.confirm.body", { days }),
        t("settings.backupDrive.offload.confirm.open"),
        t("settings.backupDrive.offload.confirm.risk"),
      ].join("\n\n"),
      actions: [
        {
          label: t("settings.backupDrive.offload.confirm.action"),
          onPress: () => onToggle(true),
        },
        { label: t("common.cancel"), cancel: true },
      ],
    });
  }

  function askBack() {
    dialog.show({
      title: t("settings.backupDrive.offload.back.title"),
      message: t("settings.backupDrive.offload.back.body", amount),
      actions: [
        {
          label: t("settings.backupDrive.offload.back.action"),
          onPress: onFetchBack,
        },
        ...(offload.enabled
          ? [
              {
                label: t("settings.backupDrive.offload.back.leave"),
                onPress: () => onToggle(false),
              },
            ]
          : []),
        { label: t("common.cancel"), cancel: true },
      ],
    });
  }

  return (
    <View>
      <RowList>
        <SettingsSwitchRow
          label={t("settings.backupDrive.offload.title")}
          hint={t("settings.backupDrive.offload.hint", { days })}
          value={offload.enabled}
          onValueChange={(on) => {
            if (on) askOn();
            else if (canFetchBack(offload)) askBack();
            else onToggle(false);
          }}
          disabled={disabled || back !== null}
        />
      </RowList>
      {filled ? (
        <View style={styles.panel}>
          {offload.files > 0 && !back ? (
            <>
              <AppText variant="body">
                {t("settings.backupDrive.offload.summary", amount)}
              </AppText>
              {offload.enabled ? null : (
                <View style={styles.row}>
                  <Button
                    variant="outline"
                    size="sm"
                    onPress={askBack}
                    disabled={disabled}
                  >
                    {t("settings.backupDrive.offload.back.action")}
                  </Button>
                </View>
              )}
            </>
          ) : null}
          {message ? (
            <OffloadLine
              message={message}
              text={t(message.key)}
              disabled={disabled}
              connectBusy={connectBusy}
              {...handlers}
            />
          ) : null}
          {back ? (
            <FetchBackProgress
              back={back}
              lostFiles={offload.lost_files}
              disabled={disabled}
              connectBusy={connectBusy}
              onStop={onStop}
              {...handlers}
            />
          ) : null}
          <DriveLostFiles offload={offload} />
        </View>
      ) : null}
    </View>
  );
}

function OffloadLine({
  message,
  text,
  disabled,
  connectBusy,
  onReconnect,
  onResume,
  onGiveUp,
}: OffloadHandlers & {
  message: OffloadMessage;
  text: string;
  disabled: boolean;
  connectBusy: boolean;
}) {
  const { t } = useI18n();
  return (
    <>
      <View accessibilityLiveRegion="polite">
        <Notice tone={message.tone === "warn" ? "warn" : "plain"}>{text}</Notice>
      </View>
      {message.action === "reconnect" ? (
        <View style={styles.row}>
          <Button
            variant="solid"
            size="sm"
            onPress={onReconnect}
            loading={connectBusy}
          >
            {t("settings.backupDrive.reconnect")}
          </Button>
        </View>
      ) : message.action === "resume" ? (
        <View style={styles.row}>
          <Button
            variant="outline"
            size="sm"
            icon="retry"
            onPress={onResume}
            disabled={disabled}
          >
            {t("common.tryAgain")}
          </Button>
        </View>
      ) : message.action === "disconnect" ? (
        <View style={styles.row}>
          <Button
            variant="danger"
            size="sm"
            onPress={onGiveUp}
            disabled={disabled}
          >
            {t("settings.backupDrive.offload.disconnect.without")}
          </Button>
        </View>
      ) : null}
    </>
  );
}

function FetchBackProgress({
  back,
  lostFiles,
  disabled,
  connectBusy,
  onStop,
  ...handlers
}: OffloadHandlers & {
  back: DriveFetchBack;
  lostFiles: number;
  disabled: boolean;
  connectBusy: boolean;
  onStop: () => void;
}) {
  const { t, locale } = useI18n();
  const message = fetchBackMessage(back);
  const progress = fetchBackProgressText(back, locale, t);
  const nextTry = formatDriveRetryTime(back, new Date(), locale);
  const endKey = fetchBackEndKey(back);
  const text = [
    t(message.key, filesAndSize(lostFiles, 0, locale)),
    back.reason === "server_disk_full"
      ? t("settings.backupDrive.offload.back.diskNumbers", {
          needed: formatDriveSize(back.needed_bytes, locale),
          free: formatDriveSize(back.free_bytes, locale),
        })
      : null,
    nextTry
      ? t("settings.backupDrive.media.nextTry", { time: nextTry })
      : null,
    endKey && back.state !== "blocked" ? t(endKey) : null,
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <>
      <View style={styles.progress}>
        <AppText variant="body">{progress}</AppText>
        <ProgressBar
          value={fetchBackPercent(back) / 100}
          label={`${t("settings.backupDrive.offload.back.running")}: ${progress}`}
          live={back.state === "running"}
        />
      </View>
      <OffloadLine
        message={message}
        text={text}
        disabled={disabled}
        connectBusy={connectBusy}
        {...handlers}
      />
      <View style={styles.row}>
        <Button variant="quiet" size="sm" onPress={onStop} disabled={disabled}>
          {t("settings.backupDrive.restore.stop")}
        </Button>
      </View>
    </>
  );
}

function DriveLostFiles({ offload }: { offload: DriveOffload }) {
  const { t, locale } = useI18n();
  if (offload.lost_files === 0) return null;
  return (
    <Notice tone="danger">
      {t(
        "settings.backupDrive.offload.lost",
        filesAndSize(offload.lost_files, offload.lost_bytes, locale),
      )}
    </Notice>
  );
}

/** Without a connection: which files wait for the same Google account. */
export function DriveUnlinkedFiles({ offload }: { offload: DriveOffload }) {
  const { t, locale } = useI18n();
  return (
    <>
      {offload.files > 0 ? (
        <Notice tone="warn">
          {t(
            "settings.backupDrive.offload.unlinked",
            filesAndSize(offload.files, offload.bytes, locale),
          )}
        </Notice>
      ) : null}
      <DriveLostFiles offload={offload} />
    </>
  );
}

const styles = StyleSheet.create({
  panel: { paddingHorizontal: 16, paddingBottom: 16, gap: 12 },
  progress: { gap: 8 },
  row: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 8,
  },
});
