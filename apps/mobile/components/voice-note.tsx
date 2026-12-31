import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  type LayoutChangeEvent,
} from "react-native";
import * as Clipboard from "expo-clipboard";
import { useAudioPlayer, useAudioPlayerStatus } from "expo-audio";

import { api } from "@/lib/api";
import type {
  BetaMessage,
  ChatRow,
  MessageTranscription,
  TranscriptionStatus,
} from "@/lib/types";
import { voiceNoteBars } from "@/lib/beta";
import { formatDuration } from "@/lib/format";
import { success as successHaptic, tapLight, warn as warnHaptic } from "@/lib/haptics";
import { useI18n } from "@/lib/i18n";
import {
  insertMessage,
  readMessagePages,
} from "@/lib/message-cache";
import { queryClient, queryKeys, scheduleQueryCacheSave } from "@/lib/query";
import { seekSecondsFromTap } from "@/lib/recording";
import { colors, fonts, layout } from "@/lib/theme";
import {
  buildTranscriptSharePayload,
  shareMediaWithFallback,
  shareText,
} from "@/lib/share";
import {
  TRANSCRIPTION_POLL_INTERVAL_MS,
  TRANSCRIPTION_POLL_TIMEOUT_MS,
  applyTranscriptionToMessage,
  shouldPollTranscription,
  transcriptionErrorMessageKey,
  transcriptionErrorKind,
  transcriptionResultErrorKind,
  transcriptionView,
  type TranscriptionErrorKind,
} from "@/lib/transcription";
import { useOffline } from "@/lib/use-offline";
import { AppText } from "./ui/app-text";
import { IconButton, TextButton } from "./ui/button";
import { Icon } from "./ui/icons";

/**
 * Voice-note card.
 *
 * `expo-audio` is a real dependency (the composer records with it), so an
 * ordinary voice note plays inline: the first tap downloads the authenticated
 * bytes through `onPrepare`, hands them to a local player, and the waveform
 * becomes the progress track. A view-once clip has no `onPrepare` on purpose
 * (playing it would spend the one view behind the confirmation) and keeps the
 * honest external card instead of a play button that does nothing.
 *
 * Transcription is separate from playback: a saved server audio note can be
 * transcribed inline, polls only while pending/visible, and updates the same
 * message cache the WebSocket patches so the bubble settles live.
 */
export function VoiceNote({
  message,
  downloading,
  onOpen,
  onLongPress,
  onPrepare,
  retrySignal = 0,
  senderLabel,
}: {
  message: BetaMessage;
  downloading: boolean;
  onOpen: () => void;
  /** Forward the bubble's long-press so actions still open on the play button. */
  onLongPress?: () => void;
  /** Downloads the clip and returns its local URI; absent for view-once. */
  onPrepare?: () => Promise<string | null>;
  /** A new value starts a failed clip again, like another tap on play. */
  retrySignal?: number;
  /** Optional sender/chat context for the shared transcript header. */
  senderLabel?: string;
}) {
  const { t } = useI18n();
  const offline = useOffline().offline;
  const [showTranscript, setShowTranscript] = useState(false);
  const [localUri, setLocalUri] = useState<string | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [waveWidth, setWaveWidth] = useState(0);
  const [requesting, setRequesting] = useState(false);
  const [errorKind, setErrorKind] = useState<TranscriptionErrorKind | null>(null);
  const [pollTimedOut, setPollTimedOut] = useState(false);
  const [copied, setCopied] = useState(false);
  const [sharingAudio, setSharingAudio] = useState(false);
  const [shareError, setShareError] = useState<string | null>(null);
  const [local, setLocal] = useState<{
    id: string;
    status?: TranscriptionStatus;
    text?: string | null;
    language?: string | null;
  }>({ id: message.id });
  const player = useAudioPlayer(null, { updateInterval: 250 });
  const status = useAudioPlayerStatus(player);

  const mountedRef = useRef(true);
  const requestSeq = useRef(0);
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const previousTranscriptRef = useRef<string | null>(null);
  const mountedOnceRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (copiedTimer.current) clearTimeout(copiedTimer.current);
    };
  }, []);

  useEffect(() => {
    setLocal({ id: message.id });
    setRequesting(false);
    setErrorKind(null);
    setPollTimedOut(false);
    setShowTranscript(false);
    setCopied(false);
    setSharingAudio(false);
    setShareError(null);
    if (copiedTimer.current) {
      clearTimeout(copiedTimer.current);
      copiedTimer.current = null;
    }
  }, [message.id]);

  useEffect(() => {
    if (!status.didJustFinish) return;
    player.pause();
    void player.seekTo(0);
  }, [player, status.didJustFinish]);

  const toggleRef = useRef<(() => Promise<void>) | null>(null);
  useEffect(() => {
    if (retrySignal > 0) void toggleRef.current?.();
  }, [retrySignal]);

  const localMatches = local.id === message.id;
  const localResult: MessageTranscription | null =
    localMatches && (local.status || local.text)
      ? {
          message_id: message.id,
          status:
            local.status ?? (local.text ? "ready" : "pending"),
          text: local.text ?? null,
          language: local.language ?? null,
          error: null,
        }
      : null;
  const displayMessage = localResult
    ? applyTranscriptionToMessage(message, localResult)
    : message;
  const view = transcriptionView(displayMessage, {
    requesting,
    errorKind,
    pollTimedOut,
  });
  const transcript = view.transcript;

  useEffect(() => {
    const current = transcript;
    if (!mountedOnceRef.current) {
      mountedOnceRef.current = true;
      previousTranscriptRef.current = current;
      return;
    }
    if (current && current !== previousTranscriptRef.current) {
      setShowTranscript(true);
    }
    previousTranscriptRef.current = current;
  }, [transcript]);

  function cacheResult(result: MessageTranscription) {
    const targetId = message.id;
    const chatId = message.chat_id;
    const pages = readMessagePages(
      queryClient.getQueryData(queryKeys.messages(chatId)),
    );
    let changed = false;
    if (pages) {
      const current =
        pages.pages
          .flatMap((page) => page.messages)
          .find((item) => item.id === targetId) ?? message;
      queryClient.setQueryData(
        queryKeys.messages(chatId),
        insertMessage(pages, applyTranscriptionToMessage(current, result)),
      );
      changed = true;
    }
    const rows = queryClient.getQueryData<ChatRow[]>(queryKeys.chats);
    if (rows) {
      let rowsChanged = false;
      const next = rows.map((row) => {
        if (row.last_message?.id !== targetId) return row;
        rowsChanged = true;
        return {
          ...row,
          last_message: applyTranscriptionToMessage(row.last_message, result),
        };
      });
      if (rowsChanged) {
        queryClient.setQueryData(queryKeys.chats, next);
        changed = true;
      }
    }
    if (changed) scheduleQueryCacheSave();
  }

  function adoptResult(result: MessageTranscription) {
    cacheResult(result);
    setLocal((current) => {
      const base = current.id === message.id ? current : { id: message.id };
      return {
        ...base,
        status: result.status,
        text:
          result.status === "ready"
            ? result.text
            : result.text ?? base.text ?? null,
        language: result.language ?? base.language ?? null,
      };
    });
  }

  const shouldPoll =
    view.state === "pending" &&
    !requesting &&
    !errorKind &&
    !pollTimedOut;

  useEffect(() => {
    if (!shouldPoll) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let active = AppState.currentState === "active";
    let accumulatedMs = 0;
    let activeSince = active ? Date.now() : 0;
    const clear = () => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    };
    const pauseClock = () => {
      if (activeSince) {
        accumulatedMs += Date.now() - activeSince;
        activeSince = 0;
      }
    };
    const elapsedMs = () =>
      accumulatedMs + (activeSince ? Date.now() - activeSince : 0);
    const schedule = () => {
      clear();
      if (cancelled || !active) return;
      timer = setTimeout(() => {
        void tick();
      }, TRANSCRIPTION_POLL_INTERVAL_MS);
    };
    const tick = async () => {
      timer = null;
      if (cancelled || !active) return;
      if (
        !shouldPollTranscription({
          status: "pending",
          hasTranscript: false,
          active,
          elapsedMs: elapsedMs(),
        })
      ) {
        if (elapsedMs() >= TRANSCRIPTION_POLL_TIMEOUT_MS) {
          setPollTimedOut(true);
          setErrorKind("timeout");
        }
        return;
      }
      try {
        const result = await api.getTranscript(message.id);
        if (cancelled) return;
        adoptResult(result);
        if (
          result.status === "pending" ||
          (result.status === "ready" && !result.text)
        ) {
          schedule();
          return;
        }
        if (result.status === "failed") {
          setErrorKind(transcriptionResultErrorKind(result));
          warnHaptic();
        }
      } catch (error) {
        if (cancelled) return;
        setErrorKind(transcriptionErrorKind(error));
      }
    };
    const subscription = AppState.addEventListener("change", (nextState) => {
      const nextActive = nextState === "active";
      if (nextActive === active) return;
      active = nextActive;
      if (active) {
        activeSince = Date.now();
        schedule();
      } else {
        pauseClock();
        clear();
      }
    });
    schedule();
    return () => {
      cancelled = true;
      clear();
      pauseClock();
      subscription.remove();
    };
    // Adopt/cache helpers read the current cache; id + chat identity define
    // which note this poll belongs to.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shouldPoll, message.id, message.chat_id]);

  const media = message.media;
  if (!media) return null;
  // Real peaks from the server when the note has them; older notes fall back
  // to the deterministic rhythm derived from the media id.
  const bars = voiceNoteBars(media.waveform, media.id, 24);
  const duration = formatDuration(media.duration_ms);
  const inline = Boolean(onPrepare);
  const busy = downloading || preparing;
  const progress =
    status.duration > 0
      ? Math.min(1, Math.max(0, status.currentTime / status.duration))
      : 0;
  const playedBars = Math.round(progress * bars.length);
  const elapsed = formatDuration(Math.round(status.currentTime * 1000));
  const timeLabel =
    status.currentTime > 0 ? elapsed : duration || t("media.kind.audio");

  async function startTranscription() {
    if (requesting || !view.canStart) return;
    tapLight();
    setErrorKind(null);
    setPollTimedOut(false);
    if (offline) {
      setErrorKind("offline");
      return;
    }
    const requestId = ++requestSeq.current;
    setRequesting(true);
    try {
      const result = await api.transcribeMessage(message.id);
      if (!mountedRef.current || requestSeq.current !== requestId) return;
      adoptResult(result);
      if (result.status === "failed") {
        setErrorKind(transcriptionResultErrorKind(result));
        warnHaptic();
      } else if (result.status === "ready" && result.text) {
        setShowTranscript(true);
        successHaptic();
      }
    } catch (error) {
      if (!mountedRef.current || requestSeq.current !== requestId) return;
      const kind = transcriptionErrorKind(error);
      setErrorKind(kind);
      if (kind !== "offline") warnHaptic();
    } finally {
      if (mountedRef.current && requestSeq.current === requestId) {
        setRequesting(false);
      }
    }
  }

  async function copyTranscript() {
    if (!transcript) return;
    try {
      await Clipboard.setStringAsync(transcript);
      setCopied(true);
      tapLight();
      if (copiedTimer.current) clearTimeout(copiedTimer.current);
      copiedTimer.current = setTimeout(() => {
        if (mountedRef.current) setCopied(false);
      }, 2200);
    } catch {
      // Clipboard refusal is silent; the transcript stays selectable.
    }
  }

  async function shareTranscript() {
    if (!transcript) return;
    const payload = buildTranscriptSharePayload(transcript, {
      header: t("voice.transcriptShareHeader"),
      context: senderLabel,
    });
    if (!payload) return;
    try {
      const outcome = await shareText(payload);
      if (outcome === "shared") tapLight();
    } catch {
      await copyTranscript();
    }
  }

  async function shareAudio() {
    if (!message.media || sharingAudio || !onPrepare) return;
    setSharingAudio(true);
    setShareError(null);
    try {
      const uri = localUri ?? (await onPrepare());
      if (!uri) {
        setShareError(t("voice.shareAudioFailed"));
        return;
      }
      const transcriptFallback = buildTranscriptSharePayload(transcript, {
        header: t("voice.transcriptShareHeader"),
        context: senderLabel,
      });
      const kind = t("media.kind.audio").toLowerCase();
      await shareMediaWithFallback({
        media: message.media,
        localUri: uri,
        dialogTitle: t("media.shareKind", { kind }),
        mimeType: message.media.mime_type,
        fallback: transcriptFallback,
      });
      tapLight();
    } catch {
      setShareError(t("voice.shareAudioFailed"));
    } finally {
      setSharingAudio(false);
    }
  }

  async function toggle() {
    if (!onPrepare) {
      onOpen();
      return;
    }
    if (status.playing) {
      player.pause();
      return;
    }
    if (localUri) {
      player.play();
      return;
    }
    if (busy) return;
    setPreparing(true);
    const uri = await onPrepare();
    setPreparing(false);
    if (!uri) return;
    setLocalUri(uri);
    player.replace({ uri });
    player.play();
  }
  toggleRef.current = toggle;

  function seekAt(locationX: number) {
    if (!inline || busy || status.duration <= 0 || waveWidth <= 0) return;
    const target = seekSecondsFromTap(locationX, waveWidth, status.duration);
    void player.seekTo(target);
  }

  return (
    <View style={styles.card}>
      <View style={styles.row}>
        <Pressable
          onPress={() => void toggle()}
          onLongPress={onLongPress}
          delayLongPress={350}
          disabled={busy}
          accessibilityRole="button"
          accessibilityLabel={
            inline
              ? t("voice.messagePlaying", {
                  duration: duration ? `, ${duration}` : "",
                  action: status.playing ? t("voice.playing") : t("voice.tapToPlay"),
                })
              : t("voice.messageOpens", {
                  duration: duration ? `, ${duration}` : "",
                })
          }
          style={({ pressed }) => [
            styles.play,
            pressed ? { opacity: 0.7 } : null,
          ]}
        >
          {busy ? (
            <ActivityIndicator size="small" color={colors.accentInk} />
          ) : status.playing ? (
            <View style={styles.pauseGlyph}>
              <View style={styles.pauseBar} />
              <View style={styles.pauseBar} />
            </View>
          ) : (
            // A play triangle promises playback; without a player the tap
            // hands the file to the audio app, so show the audio glyph.
            <Icon
              name={inline ? "play" : "audio"}
              size={15}
              color={colors.accentInk}
            />
          )}
        </Pressable>

        {inline ? (
          <Pressable
            onPress={(event) => seekAt(event.nativeEvent.locationX)}
            onLongPress={onLongPress}
            delayLongPress={350}
            disabled={busy}
            onLayout={(event: LayoutChangeEvent) =>
              setWaveWidth(event.nativeEvent.layout.width)
            }
            style={styles.wave}
            accessibilityLabel={t("a11y.playbackProgress")}
            accessibilityElementsHidden
            importantForAccessibility="no"
          >
            {bars.map((height, index) => {
              const played = index < playedBars;
              return (
                <View
                  key={index}
                  style={[
                    styles.bar,
                    {
                      height: Math.max(3, Math.round(height * 26)),
                      backgroundColor: played ? colors.accent : colors.muted,
                      opacity: played ? 1 : 0.45,
                    },
                  ]}
                />
              );
            })}
          </Pressable>
        ) : (
          // No player: say what the tap actually does instead of drawing a
          // waveform and a play triangle that never play anything.
          <View style={styles.openBody}>
            <AppText variant="body" color={colors.text} numberOfLines={1}>
              {t("voice.messageLabel")}
            </AppText>
            <AppText variant="micro">
              {t("voice.openInAudioApp")}
              {duration ? ` · ${duration}` : ""}
            </AppText>
          </View>
        )}

        <AppText variant="micro" color={colors.mutedStrong} style={styles.duration}>
          {timeLabel}
        </AppText>
        {onPrepare ? (
          <IconButton
            icon="share"
            label={t("voice.shareAudio")}
            size={15}
            color={colors.muted}
            disabled={sharingAudio || busy}
            onPress={() => void shareAudio()}
            style={styles.audioShare}
          />
        ) : null}
      </View>
      {shareError ? (
        <AppText
          variant="micro"
          color={colors.danger}
          accessibilityLiveRegion="polite"
        >
          {shareError}
        </AppText>
      ) : null}

      {transcript ? (
        <>
          <View style={styles.footer}>
            <TextButton
              onPress={() => setShowTranscript((value) => !value)}
              color={colors.muted}
              style={styles.transcriptToggle}
              accessibilityLabel={
                showTranscript
                  ? t("voice.hideTranscript")
                  : t("voice.showTranscript")
              }
            >
              {showTranscript
                ? t("voice.hideTranscript")
                : t("voice.showTranscript")}
            </TextButton>
          </View>

          {showTranscript ? (
            <View style={styles.transcript}>
              <View style={styles.transcriptHeader}>
                <View style={styles.transcriptHeading}>
                  <AppText
                    variant="micro"
                    color={colors.ink}
                    style={styles.transcriptLabel}
                  >
                    {t("voice.transcript")}
                  </AppText>
                  <AppText
                    variant="micro"
                    color={colors.mutedStrong}
                    style={styles.transcriptSubLabel}
                  >
                    {t("voice.transcriptLabel")}
                  </AppText>
                </View>
                <View style={styles.transcriptActions}>
                  <IconButton
                    icon="copy"
                    label={t("voice.copyTranscript")}
                    size={15}
                    color={colors.muted}
                    onPress={() => void copyTranscript()}
                    style={styles.transcriptAction}
                  />
                  <IconButton
                    icon="share"
                    label={t("voice.shareTranscript")}
                    size={15}
                    color={colors.muted}
                    onPress={() => void shareTranscript()}
                    style={styles.transcriptAction}
                  />
                </View>
              </View>
              {copied ? (
                <AppText
                  variant="micro"
                  color={colors.accent}
                  accessibilityLiveRegion="polite"
                >
                  {t("voice.transcriptCopied")}
                </AppText>
              ) : null}
              <ScrollView
                style={styles.transcriptScroll}
                nestedScrollEnabled
                showsVerticalScrollIndicator={false}
                accessibilityLabel={t("voice.transcript")}
              >
                <AppText
                  variant="reading"
                  selectable
                  style={styles.transcriptText}
                >
                  {transcript}
                </AppText>
              </ScrollView>
            </View>
          ) : null}
        </>
      ) : view.state === "pending" ? (
        <View
          style={styles.footer}
          accessibilityRole="progressbar"
          accessibilityLabel={t("voice.transcribing")}
          accessibilityState={{ busy: true }}
        >
          <View style={styles.statusRow}>
            <ActivityIndicator size="small" color={colors.mutedStrong} />
            <AppText variant="micro" color={colors.mutedStrong}>
              {t("voice.transcribing")}
            </AppText>
          </View>
        </View>
      ) : view.state === "failed" ? (
        <View style={styles.footer}>
          <View style={styles.statusRow}>
            <AppText
              variant="micro"
              color={colors.danger}
              accessibilityLiveRegion="polite"
              style={styles.statusText}
            >
              {t(transcriptionErrorMessageKey(view.errorKind))}
            </AppText>
            {view.canStart ? (
              <TextButton
                onPress={() => void startTranscription()}
                color={colors.accent}
                style={styles.retryButton}
                accessibilityLabel={t("voice.transcriptionRetry")}
              >
                {t("voice.transcriptionRetry")}
              </TextButton>
            ) : null}
          </View>
        </View>
      ) : view.state === "unavailable" ? (
        <View style={styles.footer}>
          <AppText
            variant="micro"
            color={colors.mutedStrong}
            accessibilityLiveRegion="polite"
          >
            {t(
              view.errorKind
                ? transcriptionErrorMessageKey(view.errorKind)
                : "voice.transcriptionUnavailable",
            )}
          </AppText>
        </View>
      ) : view.state === "idle" ? (
        <View style={styles.footer}>
          <Pressable
            onPress={() => void startTranscription()}
            accessibilityRole="button"
            accessibilityLabel={t("voice.transcribe")}
            accessibilityHint={offline ? t("offline.transcribe") : undefined}
            accessibilityState={{ disabled: requesting }}
            hitSlop={4}
            style={({ pressed }) => [
              styles.transcribeButton,
              pressed ? { opacity: 0.65 } : null,
            ]}
          >
            <Icon name="mic" size={14} color={colors.accent} />
            <AppText
              variant="micro"
              color={colors.accent}
              style={styles.transcribeLabel}
            >
              {t("voice.transcribe")}
            </AppText>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: 4,
    paddingHorizontal: 2,
    paddingVertical: 1,
    maxWidth: 280,
  },
  row: { flexDirection: "row", alignItems: "center", gap: 8 },
  play: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: colors.accent,
    alignItems: "center",
    justifyContent: "center",
  },
  pauseGlyph: { flexDirection: "row", gap: 3 },
  pauseBar: {
    width: 3,
    height: 12,
    borderRadius: 1,
    backgroundColor: colors.accentInk,
  },
  wave: {
    flex: 1,
    minWidth: 60,
    height: 30,
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
    overflow: "hidden",
  },
  bar: { width: 2, borderRadius: 1, backgroundColor: colors.muted },
  openBody: { flex: 1, minWidth: 60, gap: 1 },
  audioShare: {
    width: 30,
    height: 30,
    marginVertical: -8,
    marginRight: -6,
  },
  duration: {
    fontFamily: fonts.uiMedium,
    minWidth: 34,
    textAlign: "right",
    fontVariant: ["tabular-nums"],
  },
  footer: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: layout.touch,
  },
  transcriptToggle: { minHeight: layout.touch, paddingLeft: 2 },
  statusRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flex: 1,
    flexWrap: "wrap",
  },
  statusText: { flexShrink: 1 },
  retryButton: {
    minHeight: layout.touch,
    paddingHorizontal: 4,
  },
  transcribeButton: {
    minHeight: layout.touch,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 2,
  },
  transcribeLabel: { fontFamily: fonts.uiMedium },
  transcript: {
    gap: 2,
    paddingTop: 4,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.rule,
  },
  transcriptHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  transcriptHeading: { flex: 1, flexShrink: 1 },
  transcriptLabel: { fontFamily: fonts.uiMedium },
  transcriptSubLabel: { fontFamily: fonts.ui },
  transcriptActions: { flexDirection: "row", alignItems: "center" },
  transcriptAction: {
    width: layout.touch,
    height: layout.touch,
    borderRadius: layout.touch / 2,
  },
  transcriptScroll: { maxHeight: 220 },
  transcriptText: {
    fontSize: 15,
    lineHeight: 22,
    writingDirection: "auto",
    textAlign: "auto",
  },
});
