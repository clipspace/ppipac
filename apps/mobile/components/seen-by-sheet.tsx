import { useRef } from "react";
import { StyleSheet, View } from "react-native";

import { useI18n } from "@/lib/i18n";
import { formatFullTimestamp } from "@/lib/format";
import { normalizeReaders, readerLabel } from "@/lib/seen-by";
import { createStyles, useThemeVersion, colors } from "@/lib/theme";
import type { BetaMessage } from "@/lib/types";
import { AppText } from "./ui/app-text";
import { IconButton } from "./ui/button";
import { SenderAvatar } from "./chat-avatar";
import { Rule } from "./ui/rule";
import { Sheet } from "./ui/sheet";

/**
 * Who read one outgoing group message: avatar, resolved name and the time each
 * person read it. Opened from the bubble footer or by tapping the ticks.
 */
export function SeenBySheet({
  message,
  onClose,
  selfIds,
  names,
  phones,
}: {
  message: BetaMessage | null;
  onClose: () => void;
  /** Own account ids; never listed as readers. */
  selfIds?: readonly string[];
  /** Participant/contact lookup for readers without a server name. */
  names?: ReadonlyMap<string, string>;
  phones?: ReadonlyMap<string, string>;
}) {
  useThemeVersion();
  const { t } = useI18n();
  // The Sheet animates out after `message` is cleared, so the last list stays
  // on screen for that frame instead of flashing an empty sheet.
  const last = useRef<BetaMessage | null>(null);
  if (message) last.current = message;
  const active = message ?? last.current;
  if (!active) return null;

  const ownIds = active.sender_id
    ? [...(selfIds ?? []), active.sender_id]
    : selfIds;
  const readers = normalizeReaders(active.reads, { selfIds: ownIds });
  const lookup = { names, phones };
  return (
    <Sheet visible={message !== null} onClose={onClose} maxHeightRatio={0.72}>
      <View style={styles.topBar}>
        <View style={styles.titleBlock}>
          <AppText variant="title">{t("seen.title")}</AppText>
          <AppText variant="micro" color={colors.mutedStrong}>
            {readers.length === 1
              ? t("seen.countOne")
              : t("seen.countOther", { count: readers.length })}
          </AppText>
        </View>
        <IconButton
          icon="close"
          label={t("seen.close")}
          color={colors.mutedStrong}
          onPress={onClose}
        />
      </View>
      {readers.length === 0 ? (
        <AppText variant="body" color={colors.mutedStrong} style={styles.empty}>
          {t("seen.empty")}
        </AppText>
      ) : null}
      {readers.map((reader) => (
        <View key={reader.remote_id}>
          <View style={styles.row}>
            <SenderAvatar
              chatId={active.chat_id}
              senderId={reader.remote_id}
              title={readerLabel(reader, lookup)}
              size={38}
              enlarge={false}
            />
            <View style={styles.body}>
              <AppText variant="body" numberOfLines={1}>
                {readerLabel(reader, lookup)}
              </AppText>
              <AppText variant="micro" color={colors.mutedStrong}>
                {formatFullTimestamp(reader.read_at)}
              </AppText>
            </View>
          </View>
          <Rule />
        </View>
      ))}
    </Sheet>
  );
}

const styles = createStyles(() => ({
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    paddingHorizontal: 16,
    paddingBottom: 8,
  },
  titleBlock: {
    flex: 1,
    gap: 2,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  body: {
    flex: 1,
    gap: 2,
  },
  empty: {
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
}));
