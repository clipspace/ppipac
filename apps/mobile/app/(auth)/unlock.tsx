import { useEffect, useRef, useState, type ComponentRef } from "react";
import { Pressable, StyleSheet, TextInput, View } from "react-native";
import { VaultUnlockError } from "@ppipac/client-core";

import { AuthShell } from "@/components/auth-shell";
import { AppText } from "@/components/ui/app-text";
import { Button, TextButton } from "@/components/ui/button";
import { useDialog } from "@/components/ui/dialog";
import { Icon } from "@/components/ui/icons";
import { Field } from "@/components/ui/field";
import { Notice } from "@/components/ui/notice";
import { getConnectivity } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useI18n, type I18nValue } from "@/lib/i18n";
import { offlineCopy } from "@/lib/offline";
import { pendingShareNotice } from "@/lib/share-intent";
import { useShareIntentValue } from "@/lib/share-intent-native";
import {
  QuickUnlockError,
  deviceUnlock,
  QUICK_PIN_PATTERN,
} from "@/lib/quick-unlock";
import { radius, createStyles, useThemeVersion, colors } from "@/lib/theme";
import { useOffline } from "@/lib/use-offline";

type Mode = "quick" | "vault";

export default function UnlockScreen() {
  useThemeVersion();
  const auth = useAuth();
  const { t } = useI18n();
  const dialog = useDialog();
  const { offline } = useOffline();
  const shareIntent = useShareIntentValue();
  const shareNotice = shareIntent.hasShareIntent
    ? pendingShareNotice(auth.status)
    : null;
  const [secret, setSecret] = useState("");
  const [mode, setMode] = useState<Mode>(() =>
    auth.quickUnlock?.pin || auth.quickUnlock?.bio ? "quick" : "vault",
  );
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [bioBusy, setBioBusy] = useState(false);
  const [hintVisible, setHintVisible] = useState(false);
  const [deviceLabelState, setDeviceLabelState] = useState<string | null>(null);
  const deviceLabel = deviceLabelState ?? t("auth.deviceUnlock");
  const inputRef = useRef<ComponentRef<typeof TextInput>>(null);

  const quick = auth.quickUnlock;
  const quickReady = Boolean(quick?.pin || quick?.bio);
  const usesPassword = auth.kekSource === "password";

  useEffect(() => {
    void deviceUnlock().then((result) => {
      if (result.available) setDeviceLabelState(result.label);
    });
  }, []);

  // Prefer the saved device unlock, but never hide the vault secret entirely.
  useEffect(() => {
    if (quick?.pin || quick?.bio) setMode("quick");
    else if (mode === "quick") setMode("vault");
  }, [quick?.pin, quick?.bio, mode]);

  const inQuickMode = mode === "quick" && quickReady;
  const secretLabel = inQuickMode
    ? t("auth.quickPin")
    : usesPassword
      ? t("auth.accountPassword")
      : t("auth.vaultPin");

  async function submit() {
    if (busy) return;
    if (getConnectivity().state === "offline") {
      setError(offlineCopy("unlock"));
      return;
    }
    if (!secret) {
      setError(
        inQuickMode
          ? t("auth.enterPin")
          : usesPassword
            ? t("auth.enterPasswordError")
            : t("auth.enterPin"),
      );
      return;
    }
    if (inQuickMode && !QUICK_PIN_PATTERN.test(secret)) {
      setError(t("auth.pinLength"));
      return;
    }

    setBusy(true);
    setError(null);
    setHintVisible(false);
    try {
      if (inQuickMode) await auth.unlockWithQuickPin(secret);
      else await auth.unlock(secret);
      setSecret("");
    } catch (cause) {
      setError(describeUnlockError(cause, inQuickMode, usesPassword, t));
      setHintVisible(true);
    } finally {
      setBusy(false);
    }
  }

  async function unlockWithDevice() {
    if (bioBusy || busy) return;
    if (getConnectivity().state === "offline") {
      setError(offlineCopy("unlock"));
      return;
    }
    setBioBusy(true);
    setError(null);
    setHintVisible(false);
    try {
      await auth.unlockWithQuickBio();
      setSecret("");
    } catch (cause) {
      if (cause instanceof QuickUnlockError && cause.code === "canceled") {
        // Backing out of the OS prompt is not an error worth a red line.
        return;
      }
      setError(describeUnlockError(cause, true, usesPassword, t));
      setHintVisible(
        !(cause instanceof QuickUnlockError && cause.code === "timeout"),
      );
    } finally {
      setBioBusy(false);
    }
  }

  function confirmSignOut() {
    dialog.show({
      title: t("auth.signOutConfirmTitle"),
      message: t("auth.signOutConfirmMessage"),
      actions: [
        { label: t("auth.stay"), cancel: true },
        {
          label: t("auth.signOut"),
          destructive: true,
          onPress: () => void auth.logout(),
        },
      ],
    });
  }

  return (
    <AuthShell
      animate={false}
      title={
        inQuickMode
          ? quick?.bio
            ? t("auth.unlock")
            : t("auth.enterQuickPin")
          : usesPassword
            ? t("auth.enterPassword")
            : t("auth.enterVaultPin")
      }
      letterhead={false}
      aside={
        <View style={styles.aside}>
          <View style={styles.userRow}>
            <AppText variant="body">{auth.user?.username ?? t("auth.yourAccount")}</AppText>
            <AppText variant="micro">
              {auth.storageMode === "encrypted" ? t("auth.encrypted") : t("auth.plain")}
            </AppText>
          </View>
          <TextButton onPress={confirmSignOut} color={colors.moss}>
            {t("auth.signOutInstead")}
          </TextButton>
        </View>
      }
    >
      {inQuickMode ? (
        <AppText variant="meta" color={colors.moss}>
          {quick?.bio && quick?.pin
            ? t("auth.quickHintBoth")
            : quick?.bio
              ? t("auth.quickHintBio")
              : t("auth.quickHintPin")}
        </AppText>
      ) : (
        <AppText variant="micro" color={colors.moss}>
          {usesPassword
            ? quick?.auto
              ? t("auth.keyDerivedKept")
              : t("auth.keyDerivedOnDevice")
            : t("auth.keyDerivedOnDevice")}
        </AppText>
      )}

      {shareNotice ? <Notice tone="plain">{shareNotice}</Notice> : null}

      {inQuickMode && quick?.bio ? (
        <Pressable
          onPress={() => void unlockWithDevice()}
          disabled={busy || bioBusy || offline}
          accessibilityRole="button"
          accessibilityLabel={t("auth.unlockWithDevice", { device: deviceLabel })}
          accessibilityHint={t("auth.devicePromptHint")}
          style={({ pressed }) => [
            styles.bio,
            pressed ? { opacity: 0.72 } : null,
            busy || bioBusy || offline ? { opacity: 0.6 } : null,
          ]}
        >
          <View style={styles.bioRing}>
            <Icon name="fingerprint" size={46} color={colors.signal} strokeWidth={1.4} />
          </View>
          <AppText variant="meta" color={colors.moss}>
            {bioBusy ? t("auth.waitingForDevice") : t("auth.tapFingerprint")}
          </AppText>
        </Pressable>
      ) : null}

      {inQuickMode && quick?.bio && !quick?.pin && error ? (
        <AppText
          variant="micro"
          color={colors.danger}
          accessibilityLiveRegion="polite"
        >
          {error}
        </AppText>
      ) : null}

      {inQuickMode && quick?.pin ? (
        <>
          <Field
            ref={inputRef}
            label={secretLabel}
            value={secret}
            onChangeText={setSecret}
            secureTextEntry
            keyboardType="number-pad"
            autoFocus={!quick?.bio}
            maxLength={12}
            autoComplete="off"
            textContentType="none"
            returnKeyType="go"
            onSubmitEditing={() => void submit()}
            editable={!busy && !bioBusy && !offline}
            error={error}
          />
          <Button
            variant={quick?.bio ? "outline" : "signal"}
            onPress={() => void submit()}
            loading={busy}
            disabled={bioBusy || offline}
          >
            {t("auth.unlockWithPin")}
          </Button>
          {typeof quick?.attemptsLeft === "number" && quick.attemptsLeft < 5 ? (
            <AppText variant="micro" color={colors.signal}>
              {quick.attemptsLeft === 1
                ? t("auth.pinTriesLeftOne")
                : t("auth.pinTriesLeftOther", { count: quick.attemptsLeft })}
            </AppText>
          ) : null}
        </>
      ) : null}

      {!inQuickMode ? (
        <Field
          ref={inputRef}
          label={secretLabel}
          value={secret}
          onChangeText={setSecret}
          secureTextEntry
          autoFocus
          autoCapitalize="none"
          autoComplete="current-password"
          textContentType="password"
          returnKeyType="go"
          onSubmitEditing={() => void submit()}
          editable={!busy && !offline}
          error={error}
        />
      ) : null}

      {!inQuickMode ? (
        <Button
          variant="signal"
          onPress={() => void submit()}
          loading={busy}
          disabled={offline}
        >
          {t("auth.unlock")}
        </Button>
      ) : null}

      {offline ? (
        <Notice tone="plain">{offlineCopy("unlock")}</Notice>
      ) : busy ? (
        <AppText variant="meta" color={colors.moss}>
          {t("auth.unlocking")}
        </AppText>
      ) : hintVisible && error ? (
        <Notice tone="plain">
          {t("auth.lockHint")}
        </Notice>
      ) : null}

      {quickReady ? (
        <TextButton
          onPress={() => {
            setMode(inQuickMode ? "vault" : "quick");
            setSecret("");
            setError(null);
            setHintVisible(false);
          }}
          color={colors.moss}
        >
          {inQuickMode
            ? usesPassword
              ? t("auth.usePasswordInstead")
              : t("auth.useVaultPinInstead")
            : t("auth.useQuickUnlock")}
        </TextButton>
      ) : null}
    </AuthShell>
  );
}

function describeUnlockError(
  cause: unknown,
  quickMode: boolean,
  usesPassword: boolean,
  t: I18nValue["t"],
): string {
  if (cause instanceof QuickUnlockError) {
    if (cause.code === "wiped") return cause.message;
    if (cause.code === "stale") return cause.message;
    if (cause.code === "missing") return cause.message;
    if (cause.code === "wrong_pin") {
      return cause.attemptsLeft === null || cause.attemptsLeft === undefined
        ? t("auth.wrongPinShort")
        : cause.attemptsLeft === 1
          ? t("auth.wrongPinTriesOne")
          : t("auth.wrongPinTriesOther", { count: cause.attemptsLeft });
    }
    return cause.message;
  }
  if (cause instanceof VaultUnlockError) {
    if (cause.code === "wrong_pin" || cause.code === "verifier_mismatch") {
      return quickMode
        ? t("auth.wrongPinShort")
        : usesPassword
          ? t("auth.wrongPassword")
          : t("auth.wrongPinShort");
    }
    return t("auth.vaultUnreadableSignIn");
  }
  return cause instanceof Error
    ? cause.message
    : t("auth.serverDidNotAnswer");
}

const styles = createStyles(() => ({
  aside: { gap: 6 },
  userRow: { gap: 2 },
  bio: {
    alignItems: "center",
    gap: 10,
    paddingVertical: 10,
  },
  bioRing: {
    width: 84,
    height: 84,
    borderRadius: radius.full,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: colors.signal,
    backgroundColor: colors.highlight,
  },
}));
