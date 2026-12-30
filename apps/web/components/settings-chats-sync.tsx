"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

import { useConnections } from "@/components/connections-provider";
import { useControlRoom } from "@/components/control-room";
import { useRealtime } from "@/components/realtime-provider";
import { SettingsActionRow, UserIcon } from "@/components/settings-hub";
import { BridgeIcon, SyncIcon } from "@/components/ui/icons";
import { formatFullTimestamp, formatPhone } from "@/lib/format";
import { useI18n } from "@/lib/i18n";

const LAST_SYNC_KEY = "ppipac.lastSyncAt.v1";

/**
 * Mobile's Chats section rows: WhatsApp link, linked account count, manual
 * sync and last-sync stamp, plus per-account errors. The full ConnectionsPanel
 * stays below this in the same settings cluster.
 */
export function SettingsChatsSyncSection() {
  const { t } = useI18n();
  const router = useRouter();
  const { openWhatsApp } = useControlRoom();
  const { accounts, loading, refresh } = useConnections();
  const { connection, bridgeStatus, readyCount, retryNow } = useRealtime();
  const [online, setOnline] = useState(true);
  const [lastSynced, setLastSynced] = useState<string | null>(null);
  const readyRef = useRef(readyCount);
  const mountedRef = useRef(false);

  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    try {
      setLastSynced(window.localStorage.getItem(LAST_SYNC_KEY));
    } catch {
      // Storage can be unavailable in private browsing.
    }
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const previous = readyRef.current;
    readyRef.current = readyCount;
    if (!mountedRef.current) return;
    if (connection !== "open" || readyCount === previous) return;
    const stamp = new Date().toISOString();
    setLastSynced(stamp);
    try {
      window.localStorage.setItem(LAST_SYNC_KEY, stamp);
    } catch {
      // The in-memory stamp still shows for this visit.
    }
  }, [connection, readyCount]);

  function syncWord(): string {
    if (!online) return t("settings.chats.syncOffline");
    switch (connection) {
      case "open":
        return t("settings.chats.syncLive");
      case "connecting":
      case "reconnecting":
        return t("settings.chats.syncCatchingUp");
      default:
        return t("settings.chats.syncIdle");
    }
  }

  const accountErrors = accounts.filter((account) => account.last_error);

  return (
    <div className="space-y-3">
      <div className="yord-row-list">
        <SettingsActionRow
          label={t("accounts.whatsapp")}
          value={
            bridgeStatus?.phone_number
              ? formatPhone(bridgeStatus.phone_number)
              : t("accounts.notLinked")
          }
          icon={<BridgeIcon className="h-5 w-5" />}
          onPress={openWhatsApp}
        />
        <SettingsActionRow
          label={t("chat.allAccounts")}
          value={
            accounts.length === 0
              ? t("prefs.option.none")
              : t("settings.chats.linkedCount", { count: accounts.length })
          }
          icon={<UserIcon className="h-5 w-5" />}
          onPress={() => router.push("/app/sources")}
        />
        <SettingsActionRow
          label={t("settings.chats.sync")}
          value={syncWord()}
          icon={<SyncIcon className="h-5 w-5" />}
          disabled={loading}
          onPress={() => {
            retryNow();
            void refresh();
          }}
        />
      </div>

      <p className="yord-meta" aria-live="polite">
        {lastSynced
          ? t("settings.chats.lastSync", {
              time: formatFullTimestamp(lastSynced),
            })
          : t("settings.chats.noSyncRecorded")}
      </p>

      {accountErrors.map((account) => (
        <p
          key={account.id}
          role="status"
          className="break-words text-micro leading-[0.95rem] text-danger"
        >
          {account.display_name}: {account.last_error}
        </p>
      ))}
    </div>
  );
}
