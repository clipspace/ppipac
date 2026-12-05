import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";

import { useAuth } from "@/lib/auth";
import { formatPhone } from "@/lib/format";
import { useRealtime } from "@/lib/realtime";
import { useCachedAccounts } from "@/lib/use-beta";
import { colors } from "@/lib/theme";
import type { SyncPhase } from "@/lib/types";
import { AppText } from "./ui/app-text";
import { Icon } from "./ui/icons";
import { Rule } from "./ui/rule";
import { Notice } from "./ui/notice";
import { TextButton } from "./ui/button";
import { Sheet } from "./ui/sheet";

function Shape({ filled, attention }: { filled: "full" | "half" | "none"; attention?: boolean }) {
  return (
    <View
      style={[
        styles.shape,
        { borderColor: attention ? colors.signal : colors.ink },
        filled === "full" ? { backgroundColor: attention ? colors.signal : colors.ink } : null,
      ]}
    >
      {filled === "half" ? (
        <View style={[styles.halfFill, { backgroundColor: colors.ink }]} />
      ) : null}
    </View>
  );
}

function syncLabel(phase: SyncPhase): string {
  switch (phase) {
    case "live":
      return "Live";
    case "syncing":
      return "Syncing";
    case "offline":
      return "Offline";
    default:
      return "Idle";
  }
}

export function StatusStrip({ compact = false }: { compact?: boolean }) {
  const auth = useAuth();
  const realtime = useRealtime();
  const router = useRouter();
  const { accounts } = useCachedAccounts();
  const [open, setOpen] = useState(false);
  const [locking, setLocking] = useState(false);

  const vault = auth.storageMode === "plain" ? "Plain" : auth.status === "unlocked" ? "Open" : "Locked";
  const whatsapp =
    realtime.whatsapp?.state === "connected"
      ? "Connected"
      : realtime.whatsapp?.state === "pairing"
        ? "Pairing"
        : realtime.whatsapp?.state === "error"
          ? "Error"
          : "Offline";
  const sync = syncLabel(realtime.phase);
  const connectedAccounts = accounts.filter(
    (account) => account.status === "connected",
  ).length;
  const bridgeLabel =
    accounts.length > 0
      ? `${connectedAccounts}/${accounts.length} accounts`
      : `WhatsApp ${whatsapp.toLowerCase()}`;
  const bridgeFilled =
    accounts.length > 0
      ? connectedAccounts === accounts.length
        ? "full"
        : connectedAccounts > 0
          ? "half"
          : "none"
      : realtime.whatsapp?.state === "connected"
        ? "full"
        : realtime.whatsapp?.state === "pairing"
          ? "half"
          : "none";
  const bridgeAttention =
    accounts.length > 0
      ? accounts.some((account) => account.status === "error" || account.status === "connecting")
      : realtime.whatsapp?.state === "pairing" || realtime.whatsapp?.state === "error";

  const close = () => setOpen(false);

  async function lockNow() {
    setLocking(true);
    try {
      await auth.lock();
      close();
      router.replace("/(auth)/unlock");
    } finally {
      setLocking(false);
    }
  }

  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Connection status. Vault ${vault}. ${bridgeLabel}. Sync ${sync}.`}
        accessibilityHint="Opens the status panel"
        onPress={() => setOpen(true)}
        style={({ pressed }) => [styles.strip, pressed ? { opacity: 0.65 } : null]}
      >
        <View style={styles.segment}>
          <Shape filled={auth.status === "unlocked" ? "full" : "none"} />
          <AppText variant="micro" style={styles.segmentText} numberOfLines={1}>
            Vault {vault.toLowerCase()}
          </AppText>
        </View>
        <View style={styles.segment}>
          <Shape filled={bridgeFilled} attention={bridgeAttention} />
          <AppText variant="micro" style={styles.segmentText} numberOfLines={1}>
            {bridgeLabel}
          </AppText>
        </View>
        <View style={styles.segment}>
          <Shape
            filled={realtime.phase === "live" ? "full" : realtime.phase === "syncing" ? "half" : "none"}
            attention={realtime.phase === "offline"}
          />
          <AppText variant="micro" style={styles.segmentText} numberOfLines={1}>
            {compact ? sync : `Sync ${sync.toLowerCase()}`}
          </AppText>
        </View>
        <Icon name="chevronRight" size={13} color={colors.moss} />
      </Pressable>

      <Sheet visible={open} onClose={close} maxHeightRatio={0.8}>
        <View style={styles.sheetContent}>
          <View style={styles.sheetHeader}>
            <View>
              <AppText variant="section">Status</AppText>
              <AppText variant="micro" style={{ marginTop: 2 }}>
                {auth.serverUrl ?? "No server configured"}
              </AppText>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close status"
              onPress={close}
              hitSlop={10}
              style={styles.close}
            >
              <Icon name="close" size={20} />
            </Pressable>
          </View>

          <Rule />

          <View style={styles.circuit}>
            <View style={styles.circuitTop}>
              <Shape filled={auth.status === "unlocked" ? "full" : "none"} />
              <AppText variant="body">Vault</AppText>
              <AppText variant="meta" color={colors.moss}>
                {auth.storageMode === "plain" ? "Plain storage" : vault}
              </AppText>
            </View>
            <AppText variant="meta">
              {auth.storageMode === "plain"
                ? "Messages are stored without encryption. Anyone who can read the server files can read them."
                : auth.status === "unlocked"
                  ? "The server holds the key while the vault is unlocked. Lock it when you leave."
                  : "Locked. Unlock to read and send messages."}
            </AppText>
            {auth.storageMode === "encrypted" ? (
              auth.status === "unlocked" ? (
                <TextButton onPress={lockNow} disabled={locking}>
                  {locking ? "Locking…" : "Lock now"}
                </TextButton>
              ) : (
                <TextButton
                  onPress={() => {
                    close();
                    router.replace("/(auth)/unlock");
                  }}
                >
                  Unlock
                </TextButton>
              )
            ) : null}
          </View>

          <Rule />

          {accounts.length > 0 ? (
            <>
              <View style={styles.circuit}>
                <View style={styles.circuitTop}>
                  <Shape
                    filled={connectedAccounts === accounts.length ? "full" : "half"}
                    attention={bridgeAttention}
                  />
                  <AppText variant="body">Sources</AppText>
                  <AppText variant="meta" color={colors.moss}>
                    {connectedAccounts} of {accounts.length} connected
                  </AppText>
                </View>
                {accounts.map((account) => (
                  <AppText key={account.id} variant="micro">
                    {account.display_name} · {account.status}
                    {account.last_error ? ` · ${account.last_error}` : ""}
                  </AppText>
                ))}
                <TextButton
                  onPress={() => {
                    close();
                    router.push("/(app)/accounts");
                  }}
                >
                  Manage accounts &amp; sources
                </TextButton>
              </View>
              <Rule />
            </>
          ) : null}

          <View style={styles.circuit}>
            <View style={styles.circuitTop}>
              <Shape
                filled={realtime.whatsapp?.state === "connected" ? "full" : "none"}
                attention={realtime.whatsapp?.state === "error"}
              />
              <AppText variant="body">WhatsApp</AppText>
              <AppText variant="meta" color={colors.moss}>
                {whatsapp}
                {realtime.whatsapp?.phone_number
                  ? ` · ${formatPhone(realtime.whatsapp.phone_number)}`
                  : ""}
              </AppText>
            </View>
            <AppText variant="meta">
              {realtime.whatsapp?.state === "connected"
                ? "Messages arrive through your bridge and sync here."
                : realtime.whatsapp?.state === "error"
                  ? (realtime.whatsapp.last_error ?? "The bridge reported an error.")
                  : "WhatsApp is disconnected. Messages sync when it reconnects."}
            </AppText>
            <TextButton
              onPress={() => {
                close();
                router.push("/(app)/connect");
              }}
            >
              {realtime.whatsapp?.state === "connected" ? "Manage WhatsApp" : "Connect WhatsApp"}
            </TextButton>
          </View>

          <Rule />

          <View style={styles.circuit}>
            <View style={styles.circuitTop}>
              <Shape
                filled={realtime.phase === "live" ? "full" : realtime.phase === "syncing" ? "half" : "none"}
                attention={realtime.phase === "offline"}
              />
              <AppText variant="body">Sync</AppText>
              <AppText variant="meta" color={colors.moss}>
                {sync}
              </AppText>
            </View>
            <AppText variant="meta">
              {realtime.phase === "live"
                ? "Connected to your server. Changes arrive as they happen."
                : realtime.phase === "syncing"
                  ? "Catching up with the server."
                  : "The socket is down. Cached conversations stay readable; sends will fail until it returns."}
            </AppText>
            <TextButton onPress={() => void realtime.syncNow()}>Sync now</TextButton>
          </View>

          {realtime.lastError ? (
            <Notice tone="warn">{realtime.lastError}</Notice>
          ) : null}

          <Rule />

          <View style={styles.footer}>
            <TextButton
              onPress={() => {
                close();
                router.push("/(app)/settings");
              }}
            >
              Settings
            </TextButton>
            <AppText variant="micro">
              {auth.user ? `Signed in as ${auth.user.username}` : ""}
            </AppText>
          </View>
        </View>
      </Sheet>
    </>
  );
}

const styles = StyleSheet.create({
  strip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: 44,
    paddingHorizontal: 20,
  },
  segment: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    flexShrink: 1,
  },
  segmentText: { flexShrink: 1 },
  shape: {
    width: 6,
    height: 6,
    borderWidth: 1,
    borderRadius: 0.5,
    overflow: "hidden",
  },
  halfFill: {
    position: "absolute",
    left: 0,
    top: 0,
    bottom: 0,
    width: 3,
  },
  sheetContent: {
    gap: 18,
    paddingBottom: 8,
  },
  sheetHeader: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    paddingTop: 4,
  },
  close: {
    width: 44,
    height: 44,
    alignItems: "flex-end",
    justifyContent: "center",
  },
  circuit: { gap: 7 },
  circuitTop: { flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" },
  footer: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
});
