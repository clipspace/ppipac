import { useEffect, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { useDriveRestore } from "@/components/drive-restore-provider";
import { AppText } from "@/components/ui/app-text";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Notice } from "@/components/ui/notice";
import { Sheet } from "@/components/ui/sheet";
import { SkeletonBlock } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatDriveSize } from "@/lib/drive-media";
import {
  backupProblemKey,
  formatBackupDate,
  restoreCountsText,
  secretKind,
  type RestoreBackup,
} from "@/lib/drive-restore";
import { useI18n, type TranslationKey } from "@/lib/i18n";
import { colors, radius } from "@/lib/theme";
import { useRestoreFlow } from "@/lib/use-restore-flow";

/** Choose a backup, open it on this phone, confirm what it replaces. */
export function DriveRestoreSheet({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { user } = useAuth();
  const { t, locale } = useI18n();
  const { start } = useDriveRestore();
  const flow = useRestoreFlow({
    open,
    username: user?.username ?? "",
    loadBackups: api.driveRestoreBackups,
    start,
    onStarted: onClose,
  });
  const [secret, setSecret] = useState("");
  const { step, list, selected, busy, error } = flow;

  // Whatever was typed belongs to one step of one visit only.
  useEffect(() => setSecret(""), [open, step]);

  const date = selected
    ? (formatBackupDate(selected.created_at, locale) ?? "—")
    : "";
  const asksCurrent = step === "current";
  const vault = asksCurrent ? list?.current_vault : selected?.vault;
  const kind = vault ? secretKind(vault) : "password";
  const currentKind = list ? secretKind(list.current_vault) : "password";

  const submit = () => {
    if (busy || !secret) return;
    const typed = secret;
    setSecret("");
    void flow.submitSecret(typed);
  };

  const cancel = (
    <Button variant="outline" onPress={onClose} disabled={busy}>
      {t("common.cancel")}
    </Button>
  );

  return (
    <Sheet
      visible={open}
      onClose={() => (busy ? undefined : onClose())}
      dismissible={!busy}
      header={
        <AppText variant="section">
          {t(
            step === "confirm"
              ? "settings.backupDrive.restore.confirm.title"
              : step === "list"
                ? "settings.backupDrive.restore.choose"
                : "settings.backupDrive.restore.title",
          )}
        </AppText>
      }
    >
      {step === "list" ? (
        <>
          {error ? (
            <View style={styles.stack} accessibilityLiveRegion="polite">
              <Notice tone="danger">{t(error)}</Notice>
              {list ? null : (
                <Button
                  variant="outline"
                  size="sm"
                  icon="retry"
                  onPress={() => void flow.reload()}
                >
                  {t("common.tryAgain")}
                </Button>
              )}
            </View>
          ) : null}
          {flow.loading ? (
            <View
              style={styles.stack}
              accessibilityLabel={t("settings.backupDrive.loadingBackups")}
              accessibilityLiveRegion="polite"
            >
              <SkeletonBlock style={styles.skeleton} />
              <SkeletonBlock style={styles.skeleton} delay={50} />
            </View>
          ) : list ? (
            <BackupChoice
              backups={list.backups}
              selectedId={selected?.id ?? null}
              onSelect={flow.select}
            />
          ) : null}
          <Button
            onPress={() => flow.goTo("secret")}
            disabled={flow.loading || !selected}
          >
            {t("settings.backupDrive.restore.continue")}
          </Button>
          {cancel}
        </>
      ) : step === "confirm" && list ? (
        <>
          <AppText variant="body">
            {t("settings.backupDrive.restore.confirm.body", { date })}
          </AppText>
          <Notice tone="danger">
            {restoreCountsText(list.account, locale, t)}
          </Notice>
          <AppText variant="meta" color={colors.moss}>
            {t("settings.backupDrive.restore.confirm.devices")}
          </AppText>
          {cancel}
          <Button
            variant="danger"
            onPress={() => void flow.confirmReplace()}
            loading={busy}
          >
            {t("settings.backupDrive.restore.confirm.action")}
          </Button>
        </>
      ) : (
        <>
          <AppText variant="body">
            {asksCurrent
              ? t("settings.backupDrive.restore.secret.currentHint")
              : `${date} · ${formatDriveSize(selected?.size ?? 0, locale)}`}
          </AppText>
          <Field
            key={step}
            label={t(secretLabelKey(asksCurrent, kind))}
            hint={
              asksCurrent
                ? undefined
                : t(
                    kind === "password"
                      ? "settings.backupDrive.restore.secret.passwordHint"
                      : "settings.backupDrive.restore.secret.pinHint",
                  )
            }
            error={
              error ? t(error, { username: selected?.username ?? "" }) : null
            }
            value={secret}
            onChangeText={setSecret}
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="off"
            importantForAutofill="no"
            autoFocus
            editable={!busy}
            returnKeyType="done"
            onSubmitEditing={submit}
          />
          <View style={styles.notes}>
            <AppText variant="meta" color={colors.moss}>
              {t(
                currentKind === "password"
                  ? "settings.backupDrive.restore.secret.afterPassword"
                  : "settings.backupDrive.restore.secret.afterPin",
              )}
            </AppText>
            <AppText variant="meta" color={colors.moss}>
              {t("settings.backupDrive.restore.secret.local")}
            </AppText>
            {list?.account.empty ? (
              <AppText variant="meta" color={colors.moss}>
                {t("settings.backupDrive.restore.confirm.devices")}
              </AppText>
            ) : null}
          </View>
          <Button onPress={submit} loading={busy} disabled={!secret}>
            {t(
              list && !list.account.empty
                ? "settings.backupDrive.restore.continue"
                : "settings.backupDrive.restore.start",
            )}
          </Button>
          {cancel}
        </>
      )}
    </Sheet>
  );
}

function secretLabelKey(
  current: boolean,
  kind: "password" | "pin",
): TranslationKey {
  if (current) {
    return kind === "password"
      ? "settings.backupDrive.restore.secret.currentPassword"
      : "settings.backupDrive.restore.secret.currentPin";
  }
  return kind === "password"
    ? "settings.backupDrive.restore.secret.password"
    : "settings.backupDrive.restore.secret.pin";
}

function BackupChoice({
  backups,
  selectedId,
  onSelect,
}: {
  backups: readonly RestoreBackup[];
  selectedId: string | null;
  onSelect: (backup: RestoreBackup) => void;
}) {
  const { t, locale } = useI18n();
  if (backups.length === 0) {
    return (
      <View style={styles.notes}>
        <AppText variant="label">
          {t("settings.backupDrive.restore.empty")}
        </AppText>
        <AppText variant="meta" color={colors.moss}>
          {t("settings.backupDrive.restore.emptyHint")}
        </AppText>
      </View>
    );
  }
  return (
    <View style={styles.stack} accessibilityRole="radiogroup">
      {backups.map((entry) => {
        const usable = !entry.problem;
        const chosen = entry.id === selectedId;
        return (
          <Pressable
            key={entry.id}
            accessibilityRole="radio"
            accessibilityState={{ checked: chosen, disabled: !usable }}
            disabled={!usable}
            onPress={() => onSelect(entry)}
            style={[styles.choice, chosen ? styles.chosen : null]}
          >
            <View style={[styles.radio, chosen ? styles.radioOn : null]}>
              {chosen ? <View style={styles.radioDot} /> : null}
            </View>
            <View style={styles.choiceCopy}>
              <AppText
                variant="label"
                color={usable ? colors.ink : colors.moss}
              >
                {formatBackupDate(entry.created_at, locale) ?? "—"}
              </AppText>
              <AppText variant="meta" color={colors.moss}>
                {[
                  formatDriveSize(entry.size, locale),
                  entry.made_by_current_vault
                    ? t("settings.backupDrive.restore.madeHere")
                    : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </AppText>
              {entry.problem ? (
                <AppText variant="meta" color={colors.danger}>
                  {t(backupProblemKey(entry.problem), {
                    username: entry.username ?? "—",
                  })}
                </AppText>
              ) : null}
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: 8 },
  notes: { gap: 6 },
  skeleton: { height: 56, width: "100%" },
  choice: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: colors.rule,
    borderRadius: radius.control,
  },
  chosen: { borderColor: colors.ink },
  choiceCopy: { flex: 1, gap: 2 },
  radio: {
    width: 20,
    height: 20,
    marginTop: 1,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: colors.edge,
    alignItems: "center",
    justifyContent: "center",
  },
  radioOn: { borderColor: colors.ink },
  radioDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: colors.ink,
  },
});
