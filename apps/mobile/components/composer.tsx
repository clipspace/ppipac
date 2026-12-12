import { useEffect, useState } from "react";
import {
  Pressable,
  StyleSheet,
  TextInput,
  View,
} from "react-native";
import { Image } from "expo-image";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
  useAudioRecorderState,
} from "expo-audio";
import type { MediaRef } from "@ppipac/contracts";

import { canCreatePoll, supports } from "@/lib/beta";
import type { Capabilities } from "@/lib/types";
import { imageSource, pickAudio, pickDocument, pickImage, uploadAsset } from "@/lib/media";
import { formatBytes, formatDuration, messageSnippet } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { colors, fonts, layout } from "@/lib/theme";
import { AppText } from "./ui/app-text";
import { Icon, type IconName } from "./ui/icons";
import { IconButton, TextButton } from "./ui/button";
import { Notice } from "./ui/notice";
import { ScheduleSheet } from "./schedule-sheet";
import { GallerySheet } from "./gallery-sheet";
import type { BetaMessage, BetaMessageCreate } from "@/lib/types";
import { useKeyboardInset } from "@/lib/use-keyboard";
import { usePreferences } from "@/lib/use-preferences";

interface ComposerProps {
  replyTo: BetaMessage | null;
  editing: BetaMessage | null;
  chatTitle: string;
  capabilities: Capabilities;
  viewOnceAllowed: boolean;
  /** True for the instance-local ppipac room. */
  serverLocal?: boolean;
  onCancelReply: () => void;
  onCancelEdit: () => void;
  onSend: (body: BetaMessageCreate) => void;
  /** Queue the same message for later; absent when scheduling is unavailable. */
  onSchedule?: (body: BetaMessageCreate, at: Date) => void;
  onEditSubmit: (text: string) => void;
  onTyping: () => void;
  onCreatePoll: () => void;
  /** Device-local draft restored when the chat opens. */
  initialText?: string;
  onTextChange?: (text: string) => void;
}

interface Staged {
  media: MediaRef;
  name: string;
  /** Local asset URI so the preview appears before the upload finishes. */
  previewUri?: string;
}

export function Composer({
  replyTo,
  editing,
  chatTitle,
  capabilities,
  viewOnceAllowed,
  serverLocal = false,
  onCancelReply,
  onCancelEdit,
  onSend,
  onSchedule,
  onEditSubmit,
  onTyping,
  onCreatePoll,
  initialText = "",
  onTextChange,
}: ComposerProps) {
  const insets = useSafeAreaInsets();
  /** Non-zero while Android's keyboard is up; the screen already pads for it. */
  const keyboardInset = useKeyboardInset();
  const { t } = useI18n();
  const preferences = usePreferences();
  const voiceNotesAllowed = preferences["messaging.send_voice_notes"] !== false;
  const [text, setText] = useState("");
  const [staged, setStaged] = useState<Staged | null>(null);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [viewOnce, setViewOnce] = useState(false);
  const [attachMenu, setAttachMenu] = useState(false);
  const [galleryOpen, setGalleryOpen] = useState(false);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);

  // expo-audio records to the platform default container (m4a on Android and
  // iOS). The server accepts audio/mp4 for exactly this path.
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const recorderState = useAudioRecorderState(recorder, 200);

  useEffect(() => {
    if (editing) {
      setText(editing.text ?? "");
      setStaged(null);
      setViewOnce(false);
      setAttachMenu(false);
    }
  }, [editing]);

  useEffect(() => {
    if (editing) return;
    setText(initialText);
  }, [editing, initialText]);

  const canSend =
    !uploading &&
    !recording &&
    (text.trim().length > 0 || staged !== null) &&
    !editing?.deleted;
  const canPhoto = supports(capabilities, "media");
  const canFile = supports(capabilities, "attachments");
  const canVoice = supports(capabilities, "voice") && voiceNotesAllowed;
  const canAttach = canPhoto || canFile || canVoice;
  const canPoll = canCreatePoll(capabilities) && !editing;

  async function attach(source: "photo" | "file" | "voice") {
    setAttachMenu(false);
    setError(null);
    if (source === "photo") {
      // Photos come from ppipac's own gallery: a picture received in one chat
      // can be forwarded without saving it to the phone first.
      setGalleryOpen(true);
      return;
    }
    setUploading(true);
    setProgress(0);
    try {
      const asset = source === "voice" ? await pickAudio() : await pickDocument();
      if (!asset) return;
      const media = await uploadAsset(asset, {
        ...(source === "voice" ? { kind: "audio" as const } : {}),
        viewOnce,
        onProgress: setProgress,
      });
      setStaged({ media, name: asset.name });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("composer.attachFailed"));
    } finally {
      setUploading(false);
      setProgress(0);
    }
  }

  /** Explicit "phone" choice inside the gallery sheet. */
  async function attachDevicePhoto() {
    setError(null);
    setUploading(true);
    setProgress(0);
    try {
      const asset = await pickImage();
      if (!asset) return;
      const media = await uploadAsset(asset, { viewOnce, onProgress: setProgress });
      setStaged({ media, name: asset.name, previewUri: asset.uri });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("composer.attachFailed"));
    } finally {
      setUploading(false);
      setProgress(0);
    }
  }

  /** A photo that already lives in ppipac; no upload, just reference it. */
  function attachExistingPhoto(media: MediaRef) {
    setError(null);
    setStaged({ media, name: media.file_name ?? "photo" });
  }

  async function startRecording() {
    setAttachMenu(false);
    setError(null);
    try {
      const permission = await requestRecordingPermissionsAsync();
      if (!permission.granted) {
        setError(t("composer.micDenied"));
        return;
      }
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await recorder.prepareToRecordAsync();
      recorder.record();
      setRecording(true);
    } catch {
      setError(t("composer.recordingFailed"));
      setRecording(false);
    }
  }

  async function stopRecording(discard: boolean) {
    if (!recording) return;
    setRecording(false);
    try {
      await recorder.stop();
      const uri = recorder.uri;
      await setAudioModeAsync({ allowsRecording: false });
      if (discard || !uri) return;
      const asset = {
        uri,
        name: `voice-note-${Date.now()}.m4a`,
        type: "audio/mp4",
      };
      setUploading(true);
      setProgress(0);
      const media = await uploadAsset(asset, {
        kind: "audio",
        viewOnce,
        onProgress: setProgress,
      });
      setStaged({ media, name: asset.name });
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : t("composer.recordingFailed"),
      );
    } finally {
      setUploading(false);
      setProgress(0);
    }
  }

  function buildBody(): BetaMessageCreate {
    const trimmed = text.trim();
    return {
      ...(trimmed ? { text: trimmed } : {}),
      ...(staged ? { media_ids: [staged.media.id] } : {}),
      ...(replyTo ? { reply_to: replyTo.id } : {}),
      ...(viewOnce && viewOnceAllowed ? { view_once: true } : {}),
    } as BetaMessageCreate;
  }

  function clearDraft() {
    setText("");
    onTextChange?.("");
    setStaged(null);
    setViewOnce(false);
    setError(null);
  }

  function submit() {
    if (!canSend) return;
    const trimmed = text.trim();
    if (editing) {
      if (!trimmed) return;
      onEditSubmit(trimmed);
      setText("");
      return;
    }

    onSend(buildBody());
    clearDraft();
  }

  function schedule(at: Date) {
    if (!canSend || !onSchedule) return;
    onSchedule(buildBody(), at);
    clearDraft();
  }

  const stagedIcon: IconName = staged?.media.kind === "video" ? "video" : "image";

  return (
    <View
      style={[
        styles.root,
        // While the keyboard is up the screen pads by its height, so the nav
        // bar inset would just be a gap between the field and the keys.
        { paddingBottom: keyboardInset > 0 ? 8 : Math.max(insets.bottom, 8) },
      ]}
    >
      <View style={styles.rule} />

      {serverLocal ? (
        <View style={styles.localNote}>
          <AppText variant="micro">
            <AppText variant="micro" color={colors.ink} style={styles.localTitle}>
              Stays on this server.
            </AppText>{" "}
            Text only: attachments are not copied to other accounts.
          </AppText>
        </View>
      ) : null}

      {replyTo ? (
        <View style={styles.context}>
          <View style={styles.contextBody}>
            <AppText variant="micro" color={colors.ink} style={styles.contextTitle}>
              Reply to {replyTo.direction === "outgoing" ? "your message" : chatTitle}
            </AppText>
            <AppText variant="micro" numberOfLines={1}>
              {messageSnippet(replyTo)}
            </AppText>
          </View>
          <IconButton
            icon="close"
            label={t("composer.cancelReply")}
            size={16}
            color={colors.moss}
            onPress={onCancelReply}
          />
        </View>
      ) : null}

      {editing ? (
        <View style={styles.context}>
          <View style={styles.contextBody}>
            <AppText variant="micro" color={colors.ink} style={styles.contextTitle}>
              Editing message
            </AppText>
            <AppText variant="micro" numberOfLines={1}>
              {editing.text ?? ""}
            </AppText>
          </View>
          <IconButton
            icon="close"
            label={t("composer.cancelEdit")}
            size={16}
            color={colors.moss}
            onPress={() => {
              onCancelEdit();
              setText("");
            }}
          />
        </View>
      ) : null}

      {staged ? (
        <View style={styles.staged}>
          {staged.previewUri || staged.media.kind === "image" ? (
            <View style={styles.stagedThumb}>
              <Image
                source={
                  staged.previewUri
                    ? { uri: staged.previewUri }
                    : imageSource(staged.media.id, { thumbnail: true })
                }
                style={styles.stagedImage}
                contentFit="cover"
                accessibilityIgnoresInvertColors
              />
              <Pressable
                onPress={() => {
                  setStaged(null);
                  setViewOnce(false);
                }}
                accessibilityRole="button"
                accessibilityLabel={t("composer.removeAttachment")}
                hitSlop={12}
                style={styles.stagedRemove}
              >
                <Icon name="close" size={11} color={colors.text} />
              </Pressable>
              {viewOnce ? (
                <View style={styles.onceChip}>
                  <AppText variant="micro" color={colors.accent}>
                    1×
                  </AppText>
                </View>
              ) : null}
            </View>
          ) : (
            <View style={styles.stagedChip}>
              <View style={styles.stagedTile}>
                <Icon name={stagedIcon} size={18} color={colors.text} />
              </View>
              <View style={styles.stagedBody}>
                <AppText variant="micro" color={colors.text} numberOfLines={1}>
                  {staged.name}
                </AppText>
                <AppText variant="micro">
                  {formatBytes(staged.media.size_bytes)}
                </AppText>
              </View>
              <IconButton
                icon="close"
                label={t("composer.removeAttachment")}
                size={14}
                color={colors.muted}
                onPress={() => {
                  setStaged(null);
                  setViewOnce(false);
                }}
              />
            </View>
          )}
        </View>
      ) : null}

      {uploading ? (
        <View style={styles.upload}>
          <View style={styles.uploadTrack}>
            <View style={[styles.uploadFill, { width: `${Math.max(4, progress)}%` }]} />
          </View>
          <AppText variant="micro">Uploading {progress}%</AppText>
        </View>
      ) : null}

      {recording ? (
        <View style={styles.recordingBar}>
          <View style={styles.recordingDot} />
          <AppText variant="micro" color={colors.ink} style={styles.recordingClock}>
            {t("composer.recording")} {formatDuration(recorderState.durationMillis)}
          </AppText>
          <View style={styles.recordingSpacer} />
          <TextButton onPress={() => void stopRecording(true)} color={colors.moss}>
            {t("composer.cancelRecording")}
          </TextButton>
          <TextButton onPress={() => void stopRecording(false)}>
            {t("composer.stopRecording")}
          </TextButton>
        </View>
      ) : null}

      {attachMenu ? (
        <View style={styles.attachMenu}>
          {canPhoto ? (
            <TextButton onPress={() => void attach("photo")}>Photo</TextButton>
          ) : null}
          {canFile ? (
            <TextButton onPress={() => void attach("file")}>File</TextButton>
          ) : null}
          {canVoice ? (
            <TextButton onPress={() => void attach("voice")}>
              {t("composer.audioFile")}
            </TextButton>
          ) : null}
          {canPoll ? (
            <TextButton
              onPress={() => {
                setAttachMenu(false);
                onCreatePoll();
              }}
              color={colors.muted}
            >
              {t("composer.poll")}
            </TextButton>
          ) : null}
          {onSchedule && !editing ? (
            <TextButton
              onPress={() => {
                setAttachMenu(false);
                setScheduleOpen(true);
              }}
              color={colors.muted}
              disabled={!canSend}
            >
              {t("composer.sendLater")}
            </TextButton>
          ) : null}
          <TextButton onPress={() => setAttachMenu(false)} color={colors.moss}>
            Close
          </TextButton>
        </View>
      ) : null}

      <View style={styles.inputRow}>
        {canAttach ? (
          <IconButton
            icon="attach"
            label={t("composer.attachFile")}
            color={colors.mutedStrong}
            disabled={uploading || Boolean(editing)}
            onPress={() => setAttachMenu((value) => !value)}
          />
        ) : null}
        <View style={styles.inputPill}>
          <TextInput
            value={text}
            onChangeText={(next) => {
              setText(next);
              if (!editing) onTextChange?.(next);
              if (next.length > 0) onTyping();
            }}
            placeholder={
              editing
                ? t("composer.editMessage")
                : staged
                  ? t("composer.caption")
                  : t("composer.writeMessage")
            }
            placeholderTextColor={colors.muted}
            accessibilityLabel={
              editing ? t("composer.editMessageText") : t("composer.messageText")
            }
            multiline
            maxLength={8000}
            style={styles.input}
            textAlignVertical="top"
            selectionColor={colors.accent}
            editable={!uploading && !recording}
          />
        </View>
        {canVoice && !canSend && !editing ? (
          <Pressable
            onPress={() =>
              recording ? void stopRecording(false) : void startRecording()
            }
            disabled={uploading}
            accessibilityRole="button"
            accessibilityLabel={
              recording ? t("composer.stopRecording") : t("composer.voiceNote")
            }
            style={({ pressed }) => [
              styles.send,
              recording ? styles.sendRecording : styles.sendIdle,
              pressed ? { opacity: 0.8 } : null,
            ]}
          >
            <Icon
              name="mic"
              size={19}
              color={recording ? colors.accentInk : colors.muted}
            />
          </Pressable>
        ) : (
          <Pressable
            onPress={submit}
            disabled={!canSend}
            accessibilityRole="button"
            accessibilityLabel={
              editing ? t("composer.saveEdit") : t("composer.sendMessage")
            }
            accessibilityState={{ disabled: !canSend }}
            hitSlop={4}
            style={({ pressed }) => [
              styles.send,
              canSend ? styles.sendEnabled : styles.sendIdle,
              pressed && canSend ? { opacity: 0.85 } : null,
            ]}
          >
            <Icon
              name={editing ? "check" : "arrowUp"}
              size={19}
              color={canSend ? colors.accentInk : colors.muted}
            />
          </Pressable>
        )}
      </View>

      {staged && !editing && viewOnceAllowed ? (
        <Pressable
          onPress={() => setViewOnce((value) => !value)}
          accessibilityRole="checkbox"
          accessibilityState={{ checked: viewOnce }}
          accessibilityLabel="Send as view once"
          style={styles.onceRow}
        >
          <View style={[styles.checkbox, viewOnce ? styles.checkboxOn : null]}>
            {viewOnce ? <Icon name="check" size={11} color={colors.paper} /> : null}
          </View>
          <AppText variant="micro">
            View once · the server keeps an archived copy
          </AppText>
        </Pressable>
      ) : null}

      {error ? (
        <View style={styles.error}>
          <Notice tone="danger">{error}</Notice>
        </View>
      ) : null}

      <GallerySheet
        visible={galleryOpen}
        onClose={() => setGalleryOpen(false)}
        onSelect={attachExistingPhoto}
        onPickDevice={() => void attachDevicePhoto()}
      />

      <ScheduleSheet
        visible={scheduleOpen}
        onClose={() => setScheduleOpen(false)}
        title="Send later"
        subtitle={`${chatTitle} · the message stays encrypted until it is due.`}
        onPick={schedule}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    backgroundColor: colors.surface,
    paddingTop: 0,
    gap: 4,
  },
  rule: { height: StyleSheet.hairlineWidth, backgroundColor: colors.rule },
  localNote: { paddingHorizontal: 20, paddingTop: 7 },
  localTitle: { fontFamily: fonts.uiMedium },
  context: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingLeft: 20,
    paddingRight: 8,
    paddingTop: 8,
  },
  contextBody: {
    flex: 1,
    borderLeftWidth: 2,
    borderLeftColor: colors.signal,
    paddingLeft: 8,
    gap: 1,
  },
  contextTitle: { fontFamily: fonts.uiMedium },
  staged: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 14,
    paddingTop: 8,
  },
  stagedThumb: { width: 60, height: 60 },
  stagedImage: {
    width: 60,
    height: 60,
    borderRadius: 10,
    backgroundColor: colors.raised,
  },
  stagedRemove: {
    position: "absolute",
    top: -6,
    right: -6,
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: colors.scrim,
    alignItems: "center",
    justifyContent: "center",
  },
  onceChip: {
    position: "absolute",
    left: 4,
    bottom: 4,
    paddingHorizontal: 5,
    borderRadius: 6,
    backgroundColor: colors.scrim,
  },
  stagedChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    height: 44,
    maxWidth: 260,
    paddingLeft: 6,
    paddingRight: 2,
    borderRadius: 12,
    backgroundColor: colors.raised,
  },
  stagedTile: {
    width: 32,
    height: 32,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255,255,255,0.06)",
  },
  stagedBody: { flex: 1, minWidth: 0, gap: 1 },
  upload: { paddingHorizontal: 20, gap: 4, paddingTop: 4 },
  uploadTrack: { height: 2, backgroundColor: colors.rule },
  uploadFill: { height: 2, backgroundColor: colors.signal },
  recordingBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 20,
    paddingTop: 8,
  },
  recordingDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.danger ?? "#e8897d",
  },
  recordingClock: { fontFamily: fonts.uiMedium, fontVariant: ["tabular-nums"] },
  recordingSpacer: { flex: 1 },
  attachMenu: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 18,
    paddingHorizontal: 16,
    paddingTop: 6,
    paddingBottom: 2,
  },
  inputRow: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 6,
    paddingLeft: 8,
    paddingRight: 10,
    paddingTop: 6,
  },
  inputPill: {
    flex: 1,
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.ruleStrong,
    backgroundColor: colors.bubbleIn,
    paddingHorizontal: 14,
    minHeight: layout.touch,
    justifyContent: "center",
  },
  input: {
    minHeight: 42,
    maxHeight: 120,
    paddingTop: 11,
    paddingBottom: 10,
    color: colors.text,
    fontFamily: fonts.ui,
    fontSize: 16,
    lineHeight: 22,
  },
  send: {
    width: layout.touch,
    height: layout.touch,
    borderRadius: layout.touch / 2,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 2,
  },
  sendEnabled: { backgroundColor: colors.accent },
  sendIdle: { backgroundColor: colors.raised },
  sendRecording: { backgroundColor: colors.accent },
  onceRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minHeight: 40,
    paddingLeft: 16,
    paddingRight: 16,
  },
  checkbox: {
    width: 15,
    height: 15,
    borderWidth: 1,
    borderColor: colors.edge,
    borderRadius: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  checkboxOn: { backgroundColor: colors.ink, borderColor: colors.ink },
  error: { paddingHorizontal: 20, paddingBottom: 4 },
});
