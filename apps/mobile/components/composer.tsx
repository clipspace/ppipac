import { memo, useCallback, useEffect, useRef, useState } from "react";
import {
  AppState,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from "react-native";
import { Image } from "expo-image";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Animated, {
  FadeIn,
  FadeOut,
  LinearTransition,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import {
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
  useAudioRecorderState,
} from "expo-audio";
import type { ChatParticipant, MediaKind, MediaRef } from "@ppipac/contracts";

import { canCreatePoll, supports } from "@/lib/beta";
import type { Capabilities, UploadAsset } from "@/lib/types";
import {
  imageSource,
  kindForMime,
  pickAudio,
  pickCameraImage,
  pickDocument,
  uploadAsset,
} from "@/lib/media";
import { openGalleryPicker } from "@/lib/media-picker-route";
import { composerAction } from "@/lib/composer-action";
import { replyReducer } from "@/lib/composer-reply";
import {
  composerOwner,
  draftSeed,
  insertMentionText,
  sendText,
} from "@/lib/composer-draft";
import {
  clipboardOffer,
  pasteClipboardPhoto,
  probeClipboard,
  type ClipboardOffer,
} from "@/lib/clipboard-image";
import { formatBytes, formatDuration, messageSnippet } from "@/lib/format";
import { tapLight } from "@/lib/haptics";
import { useI18n } from "@/lib/i18n";
import { motion } from "@/lib/motion";
import { offlineCopy, isOfflineNotice } from "@/lib/offline";
import { initialUploadQueue, stagedGlyph } from "@/lib/share-intent";
import {
  isPreviewable,
  ringFraction,
  uploadReducer,
  UPLOAD_START,
  type UploadEvent,
  type UploadState,
} from "@/lib/upload-preview";
import { appearanceMode, chromeTokens, colors, fonts, radius, scheme, variant } from "@/lib/theme";
import { modeChromeOverrides } from "@/lib/variant-style";
import { AppText } from "./ui/app-text";
import { Checkbox } from "./ui/checkbox";
import { Icon, type IconName } from "./ui/icons";
import { IconButton, TextButton } from "./ui/button";
import { Notice } from "./ui/notice";
import { PressableScale } from "./ui/pressable-scale";
import { ProgressBar } from "./ui/progress-bar";
import { Sheet } from "./ui/sheet";
import { UploadPreview } from "./ui/upload-preview";
import { ScheduleSheet } from "./schedule-sheet";
import { MediaPicker } from "./media-picker";
import type { BetaMessage, BetaMessageCreate } from "@/lib/types";
import { useKeyboardCoveredInset } from "@/lib/use-keyboard";
import { useOffline } from "@/lib/use-offline";
import { usePreferences } from "@/lib/use-preferences";

/**
 * WhatsApp chrome over the measured tokens. Every other mode resolves to the
 * tokens it always used, so this is a no-op there.
 */
const modeChrome = modeChromeOverrides(appearanceMode.id, scheme);
const composerSurface = modeChrome.composerSurface ?? chromeTokens.composerColor;
const composerPlaceholder = modeChrome.composerPlaceholder ?? colors.muted;
const sendColor = modeChrome.sendColor ?? chromeTokens.sendColor;
const sendInk = modeChrome.sendInk ?? chromeTokens.sendInk;

interface ComposerProps {
  replyTo: BetaMessage | null;
  editing: BetaMessage | null;
  chatTitle: string;
  capabilities: Capabilities;
  /** Group members; empty for direct chats and sources without mentions. */
  participants?: ChatParticipant[];
  viewOnceAllowed: boolean;
  /** True for the instance-local ppipac room. */
  serverLocal?: boolean;
  onCancelReply: () => void;
  onCancelEdit: () => void;
  onSend: (body: BetaMessageCreate) => void | Promise<unknown>;
  /** Queue the same message for later; absent when scheduling is unavailable. */
  onSchedule?: (body: BetaMessageCreate, at: Date) => void | Promise<unknown>;
  onEditSubmit: (text: string) => void;
  onTyping: () => void;
  onCreatePoll: () => void;
  /** Device-local draft restored when the chat opens. */
  initialText?: string;
  /** Identity of that draft's owner (the chat); a change reseeds the field. */
  draftKey?: string;
  onTextChange?: (text: string) => void;
  /** Files handed over by the share sheet (or a parent), uploaded on mount. */
  initialAssets?: UploadAsset[];
}

interface Staged {
  /** Stable local key: a media id only exists once the upload has landed. */
  key: string;
  /** The uploaded media; null while the upload is still running. */
  media: MediaRef | null;
  name: string;
  /** Local asset URI so the preview appears before the upload finishes. */
  previewUri?: string;
  /** From the asset's MIME while uploading, from the media ref afterwards. */
  kind: MediaKind;
  /** The picker's byte count, shown while `media` is absent. */
  size?: number;
  upload: UploadState;
}

/** The same ceiling WhatsApp uses for one photo message. */
const MAX_PHOTOS = 10;

/** Air under the input row while the IME covers the screen (it is not a gap). */
const KEYBOARD_TAIL = 8;

/** The attach sheet's close animation; another modal waits it out. */
const SHEET_CLOSE_MS = 220;

/** The composer's small arrivals: a banner, a tray, the action swap. */
const FADE_IN_FAST = FadeIn.duration(motion.duration.press);
const FADE_OUT_FAST = FadeOut.duration(motion.duration.press);
const LAYOUT_SETTLE = LinearTransition.duration(motion.duration.quick);

/**
 * One square in the attachment sheet: a 48 dp raised tile with a glyph, and a
 * label under it. The sheet is a grid of these, not a wrapped row of text
 * buttons.
 */
function AttachTile({
  icon,
  label,
  onPress,
  disabled = false,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  return (
    <Pressable
      onPress={() => {
        if (disabled) return;
        tapLight();
        onPress();
      }}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      style={({ pressed }) => [
        styles.attachTileWrap,
        pressed ? { opacity: 0.7 } : null,
        disabled ? { opacity: 0.4 } : null,
      ]}
    >
      <View style={styles.attachTile}>
        <Icon name={icon} size={22} color={colors.text} />
      </View>
      <AppText variant="micro" numberOfLines={1} style={styles.attachTileLabel}>
        {label}
      </AppText>
    </Pressable>
  );
}

/**
 * Memoised because it is a sibling of the message list: every re-render of the
 * conversation screen (the "Latest" pill appearing, an IME inset, a typing
 * event) used to rebuild this whole subtree on the JS thread. Its own state
 * still re-renders it; only identical props bail out.
 */
export const Composer = memo(function Composer({
  replyTo,
  editing,
  chatTitle,
  capabilities,
  participants = [],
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
  draftKey = "",
  onTextChange,
  initialAssets,
}: ComposerProps) {
  const insets = useSafeAreaInsets();
  /**
   * Non-zero while Android's keyboard is up. The chat screen pads the whole
   * column (list and composer) by this, so the composer must not add it again —
   * it only swaps its own navigation-bar padding for a small tail above the IME.
   */
  const keyboardInset = useKeyboardCoveredInset(insets.bottom);
  /**
   * The bar's bottom air follows the keyboard instead of snapping: the IME
   * slides, so the padding eases to its new value. The measured height of the
   * composer itself is untouched.
   */
  const reduced = useReducedMotion();
  const bottomInset =
    keyboardInset > 0 ? KEYBOARD_TAIL : Math.max(insets.bottom, KEYBOARD_TAIL);
  const bottomPadding = useSharedValue(bottomInset);
  useEffect(() => {
    bottomPadding.value = reduced
      ? bottomInset
      : withTiming(bottomInset, { duration: motion.duration.base });
  }, [bottomInset, bottomPadding, reduced]);
  const rootStyle = useAnimatedStyle(() => ({
    paddingBottom: bottomPadding.value,
  }));
  const { t } = useI18n();
  const { offline } = useOffline();
  const preferences = usePreferences();
  const voiceNotesAllowed = preferences["messaging.send_voice_notes"] !== false;
  const [text, setText] = useState("");
  const [staged, setStaged] = useState<Staged[]>([]);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [uploadIndex, setUploadIndex] = useState(0);
  const [uploadTotal, setUploadTotal] = useState(0);
  const [viewOnce, setViewOnce] = useState(false);
  const [attachMenu, setAttachMenu] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);
  const [mentions, setMentions] = useState<string[]>([]);
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  /** What the clipboard currently offers; `none` hides the chip and disables the sheet row. */
  const [pasteOffer, setPasteOffer] = useState<ClipboardOffer>("none");
  /** The user closed the chip for this clipboard generation. */
  const [pasteDismissed, setPasteDismissed] = useState(false);
  /** Local keys for staged uploads; the server id is not known until they land. */
  const uploadSeq = useRef(0);

  // expo-audio records to the platform default container (m4a on Android and
  // iOS). The server accepts audio/mp4 for exactly this path.
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const recorderState = useAudioRecorderState(recorder, 200);

  useEffect(() => {
    if (editing) {
      setStaged([]);
      setViewOnce(false);
      setAttachMenu(false);
      setMentions([]);
      setMentionQuery(null);
    }
  }, [editing]);

  /**
   * Seeding the field from the draft — the one place that may overwrite what
   * the user sees.
   *
   * The field is fully controlled, so a reseed is a rollback: the draft store
   * lives one screen up, loads asynchronously and notifies on every change, so
   * an unguarded effect here used to replace `"ahoj "` with the stored
   * `"ahoj"`. `draftSeed` (lib/composer-draft.ts) only lets it through on a
   * new owner (another chat, another edit target) or before the first
   * keystroke; after that the live value wins.
   */
  const owner = composerOwner(draftKey, editing);
  const seededOwner = useRef<string | null>(null);
  const typedSinceSeed = useRef(false);
  const latestText = useRef(text);
  latestText.current = text;

  useEffect(() => {
    const seed = draftSeed({
      owner,
      draft: editing ? (editing.text ?? "") : initialText,
      text: latestText.current,
      touched: typedSinceSeed.current,
      seededOwner: seededOwner.current,
    });
    if (seed === null) return;
    seededOwner.current = owner;
    typedSinceSeed.current = false;
    setText(seed);
  }, [owner, editing, initialText]);

  /**
   * The staged items that hold real media, i.e. what a send can actually
   * carry. A failed upload stays in the strip (to retry or remove) but is not
   * content.
   */
  const stagedReady = staged.filter(
    (item): item is Staged & { media: MediaRef } => item.media !== null,
  );
  const canSend =
    !uploading &&
    !recording &&
    (text.trim().length > 0 || stagedReady.length > 0) &&
    !editing?.deleted;
  const canPhoto = supports(capabilities, "media");
  const canFile = supports(capabilities, "attachments");
  const canVoice = supports(capabilities, "voice") && voiceNotesAllowed;
  /**
   * The one round button beside the pill: a microphone on an empty field, send
   * (or the edit check) otherwise. A running take keeps it as the microphone so
   * a tap stops it; the recording bar carries discard and stop as well.
   */
  const action = composerAction({
    hasContent: text.trim().length > 0 || stagedReady.length > 0,
    canVoice,
    editing: Boolean(editing),
    recording,
  });
  /**
   * The mic and the send arrow share one slot and crossfade: the round button
   * never jumps to a different position when the field gains its first
   * character.
   */
  const sendProgress = useSharedValue(action === "send" ? 1 : 0);
  useEffect(() => {
    const target = action === "send" ? 1 : 0;
    sendProgress.value = reduced
      ? target
      : withTiming(target, { duration: motion.duration.press });
  }, [action, reduced, sendProgress]);
  const micStyle = useAnimatedStyle(() => ({ opacity: 1 - sendProgress.value }));
  const sendStyle = useAnimatedStyle(() => ({ opacity: sendProgress.value }));
  const canAttach = canPhoto || canFile || canVoice;
  const canPoll = canCreatePoll(capabilities) && !editing;
  /** WhatsApp leaves room for a caption beside ten photos; match that ceiling. */
  const photoRoom = Math.max(0, MAX_PHOTOS - staged.length);

  /**
   * Clipboard photo offer.
   *
   * Android's own paste gesture only works inside an `EditText` that advertises
   * `image/*`; a React Native `TextInput` advertises text only, so the system
   * draws its red "this app does not support pasting images here" toast before
   * any JS sees the paste. That toast cannot be removed from JS. What JS can do
   * is read the clipboard itself and offer the photo here, through the same
   * upload path the gallery uses.
   *
   * Probes are cheap — `hasImageAsync()` is a MIME check on the clip
   * description, no bytes are read — but they are not free, so they are
   * debounced and only run while the composer can actually take a photo.
   */
  const probeAt = useRef(0);
  const probeInFlight = useRef(false);

  const probePaste = useCallback(
    async (force = false) => {
      if (editing || uploading || recording || photoRoom <= 0) {
        setPasteOffer("none");
        return;
      }
      if (probeInFlight.current) return;
      const now = Date.now();
      if (!force && now - probeAt.current < 1200) return;
      probeAt.current = now;
      probeInFlight.current = true;
      try {
        const probe = await probeClipboard();
        setPasteOffer(
          clipboardOffer(probe, {
            room: photoRoom,
            editing: Boolean(editing),
            busy: uploading || recording,
          }),
        );
      } finally {
        probeInFlight.current = false;
      }
    },
    [editing, uploading, recording, photoRoom],
  );

  /** The listeners subscribe once; the ref keeps them on the latest probe. */
  const probeRef = useRef(probePaste);
  useEffect(() => {
    probeRef.current = probePaste;
  }, [probePaste]);

  useEffect(() => {
    void probeRef.current(true);
  }, []);

  // Opening the paperclip menu is another moment the row has to be truthful:
  // probe again so "Paste photo from clipboard" is enabled exactly when the
  // clipboard can deliver one.
  useEffect(() => {
    if (!attachMenu) return;
    void probeRef.current(true);
  }, [attachMenu]);

  // Returning to the app is when the clipboard may have changed under it.
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (next) => {
      if (next !== "active") return;
      setPasteDismissed(false);
      void probeRef.current(true);
    });
    return () => subscription.remove();
  }, []);

  // A copy made in another app re-arms the chip: the dismissal was about the
  // old clipboard, not about pasting in general.
  useEffect(() => {
    let cancelled = false;
    let subscription: { remove: () => void } | null = null;
    void import("expo-clipboard")
      .then((Clipboard) => {
        if (cancelled) return;
        try {
          subscription = Clipboard.addClipboardListener(() => {
            setPasteDismissed(false);
            void probeRef.current(true);
          });
        } catch {
          // Web has no clipboard listener; the offer simply stays as it is.
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      subscription?.remove();
    };
  }, []);

  /*
   * A file shared into this chat uploads once, through the same loop the
   * picker uses. The stash is taken here, not during render, so a re-render
   * cannot replay it; the ref guards a double effect in strict mode. While
   * offline nothing is taken: the stash waits for the chat to retry when the
   * connection returns.
   */
  const sharedUploaded = useRef(false);
  useEffect(() => {
    if (sharedUploaded.current || offline) return;
    const queued = initialUploadQueue(initialAssets, draftKey);
    if (queued.length === 0) return;
    sharedUploaded.current = true;
    void uploadPhotos(queued);
    // Mount, and again when connectivity returns.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [offline]);

  const canMention =
    supports(capabilities, "mentions") && participants.length > 0 && !editing;
  const namedParticipants = participants.filter(
    (participant): participant is ChatParticipant & { name: string } =>
      Boolean(participant.name && participant.name.trim()),
  );
  const mentionSuggestions =
    canMention && mentionQuery !== null
      ? namedParticipants
          .filter((participant) =>
            participant.name.toLowerCase().includes(mentionQuery.toLowerCase()),
          )
          .slice(0, 6)
      : [];

  /** Open the list only for an `@` that starts a word and has no space after it. */
  function trackMentionQuery(next: string) {
    if (!canMention) {
      setMentionQuery(null);
      return;
    }
    const at = next.lastIndexOf("@");
    if (at === -1) {
      setMentionQuery(null);
      return;
    }
    const before = at === 0 ? " " : next[at - 1] ?? "";
    const token = next.slice(at + 1);
    if (!/\s/.test(before) || /\s/.test(token) || token.length > 32) {
      setMentionQuery(null);
      return;
    }
    setMentionQuery(token);
  }

  function insertMention(participant: ChatParticipant & { name: string }) {
    const next = insertMentionText(text, participant.name);
    if (next === null) return;
    typedSinceSeed.current = true;
    setText(next);
    if (!editing) onTextChange?.(next);
    setMentions((current) =>
      current.includes(participant.id) ? current : [...current, participant.id],
    );
    setMentionQuery(null);
  }

  /** Mention only people the text still names; deleting `@Anna` drops it. */
  function activeMentions(nextText: string): string[] {
    return mentions.filter((id) => {
      const participant = participants.find((entry) => entry.id === id);
      const name = participant?.name?.trim();
      return Boolean(name && nextText.includes(`@${name}`));
    });
  }

  /** A fresh local key for one staged upload. */
  function nextUploadKey(): string {
    uploadSeq.current += 1;
    return `upload-${uploadSeq.current}`;
  }

  /**
   * Put an asset in the strip before its upload starts, so the thumbnail and
   * its ring are visible for the whole transfer instead of appearing at the
   * end. Returns the key the progress events address.
   */
  function stageUpload(asset: UploadAsset, kind: MediaKind): string {
    const key = nextUploadKey();
    const next: Staged = {
      key,
      media: null,
      name: asset.name,
      ...(isPreviewable(asset.type) ? { previewUri: asset.uri } : {}),
      kind,
      ...(asset.size !== undefined ? { size: asset.size } : {}),
      upload: UPLOAD_START,
    };
    setStaged((current) => [...current, next].slice(0, MAX_PHOTOS));
    return key;
  }

  /**
   * Feed one event to a staged item through the reducer. The functional
   * update sees the item's latest state, so a failure keeps the last progress
   * even when progress events were still queued. A removed item is simply not
   * found: a finished upload never resurrects it.
   */
  function applyUpload(key: string, event: UploadEvent, media?: MediaRef) {
    setStaged((current) =>
      current.map((item) =>
        item.key === key
          ? {
              ...item,
              upload: uploadReducer(item.upload, event),
              ...(media ? { media } : {}),
            }
          : item,
      ),
    );
  }

  /** Upload photos one by one so every ring reports real, per-file progress. */
  async function uploadPhotos(assets: UploadAsset[]) {
    if (assets.length === 0) return;
    if (offline) {
      setError(offlineCopy("send-media"));
      return;
    }
    const room = Math.max(0, MAX_PHOTOS - staged.length);
    const batch = assets.slice(0, room);
    if (batch.length === 0) return;
    setError(null);
    setUploading(true);
    setUploadTotal(batch.length);
    setUploadIndex(1);
    setProgress(0);
    const entries = batch.map((asset) => ({
      asset,
      key: stageUpload(asset, kindForMime(asset.type)),
    }));
    try {
      for (const [index, { asset, key }] of entries.entries()) {
        setUploadIndex(index + 1);
        setProgress(0);
        try {
          const media = await uploadAsset(asset, {
            viewOnce,
            onProgress: (percent) => {
              setProgress(percent);
              applyUpload(key, { type: "progress", percent });
            },
          });
          applyUpload(key, { type: "done" }, media);
        } catch (cause) {
          const message =
            cause instanceof Error ? cause.message : t("composer.attachFailed");
          applyUpload(key, { type: "failed", error: message });
          setError(message);
        }
      }
    } finally {
      setUploading(false);
      setProgress(0);
      setUploadIndex(0);
      setUploadTotal(0);
    }
  }

  async function attach(source: "photo" | "file" | "voice") {
    setAttachMenu(false);
    setError(null);
    if (source === "photo") {
      // The picker holds both sources: the camera, this phone's gallery, and
      // the photos that already live in ppipac. Wait for the attach sheet to
      // finish closing so two modals are never on screen at once.
      setTimeout(() => setPickerOpen(true), SHEET_CLOSE_MS);
      return;
    }
    if (offline) {
      // A file or a voice note has to be uploaded before it can be sent, so
      // say it here rather than after the picker has already cost a detour.
      setError(offlineCopy("send-media"));
      return;
    }
    setUploading(true);
    setProgress(0);
    let key: string | null = null;
    try {
      const asset = source === "voice" ? await pickAudio() : await pickDocument();
      if (!asset) return;
      const kind: MediaKind = source === "voice" ? "audio" : kindForMime(asset.type);
      const uploadKey = stageUpload(asset, kind);
      key = uploadKey;
      const media = await uploadAsset(asset, {
        ...(source === "voice" ? { kind: "audio" as const } : {}),
        viewOnce,
        onProgress: (percent) => {
          setProgress(percent);
          applyUpload(uploadKey, { type: "progress", percent });
        },
      });
      applyUpload(key, { type: "done" }, media);
      // A non-photo attachment is one per message: it replaces the strip once
      // it lands, exactly as before. If it was removed mid-flight, keep the
      // rest untouched.
      setStaged((current) => {
        const uploaded = current.find((item) => item.key === key);
        return uploaded ? [uploaded] : current;
      });
    } catch (cause) {
      const message =
        cause instanceof Error ? cause.message : t("composer.attachFailed");
      if (key) applyUpload(key, { type: "failed", error: message });
      setError(message);
    } finally {
      setUploading(false);
      setProgress(0);
    }
  }

  /** Several photos from the gallery, uploaded in order. */
  async function attachDevicePhotos() {
    setPickerOpen(false);
    setError(null);
    if (photoRoom <= 0) return;
    if (offline) {
      setError(offlineCopy("send-media"));
      return;
    }
    try {
      const assets = await openGalleryPicker(photoRoom);
      await uploadPhotos(assets);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("composer.attachFailed"));
    }
  }

  /** One photo straight from the camera. */
  async function attachCameraPhoto() {
    setPickerOpen(false);
    setError(null);
    if (photoRoom <= 0) return;
    if (offline) {
      setError(offlineCopy("send-media"));
      return;
    }
    try {
      const asset = await pickCameraImage();
      if (!asset) return;
      await uploadPhotos([asset]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("composer.attachFailed"));
    }
  }

  /**
   * Stage whatever photo the clipboard holds.
   *
   * `pasteClipboardPhoto` hands back exactly the `UploadAsset` the gallery
   * picker would have produced, and `uploadPhotos` is the only uploader — so a
   * pasted photo gets the same preview, progress bar, cancel and send as a
   * picked one. Every failure lands as one short line; nothing here is a
   * silent no-op.
   */
  async function pasteFromClipboard() {
    setAttachMenu(false);
    setError(null);
    if (editing) return;
    if (photoRoom <= 0) {
      setError("This message already has ten photos. Send them or remove one first.");
      return;
    }
    try {
      const result = await pasteClipboardPhoto();
      if (result.kind === "refuse") {
        setError(result.message);
        setPasteOffer("none");
        return;
      }
      setPasteOffer("none");
      setPasteDismissed(false);
      await uploadPhotos([result.asset]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("composer.attachFailed"));
    }
  }

  /** Photos that already live in ppipac; no upload, just reference them. */
  function attachExistingPhotos(media: MediaRef[]) {
    setError(null);
    setStaged((current) => {
      const next = [...current];
      const seen = new Set(
        next.flatMap((entry) => (entry.media ? [entry.media.id] : [])),
      );
      for (const item of media) {
        if (next.length >= MAX_PHOTOS) break;
        if (seen.has(item.id)) continue;
        seen.add(item.id);
        next.push({
          key: `media:${item.id}`,
          media: item,
          name: item.file_name ?? "photo",
          kind: item.kind,
          upload: { phase: "done", progress: 1 },
        });
      }
      return next;
    });
  }

  function removeStaged(index: number) {
    setStaged((current) => current.filter((_, at) => at !== index));
  }

  async function startRecording() {
    setAttachMenu(false);
    setError(null);
    if (offline) {
      // Recording is local, but the note cannot leave the phone; better to say
      // so now than to discard a take that cannot be sent.
      setError(offlineCopy("send-media"));
      return;
    }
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
      const uploadKey = stageUpload(asset, "audio");
      try {
        const media = await uploadAsset(asset, {
          kind: "audio",
          viewOnce,
          onProgress: (percent) => {
            setProgress(percent);
            applyUpload(uploadKey, { type: "progress", percent });
          },
        });
        applyUpload(uploadKey, { type: "done" }, media);
        // One voice note per message, like a document: it takes the strip.
        setStaged((current) => {
          const uploaded = current.find((item) => item.key === uploadKey);
          return uploaded ? [uploaded] : current;
        });
      } catch (cause) {
        const message =
          cause instanceof Error ? cause.message : t("composer.recordingFailed");
        applyUpload(uploadKey, { type: "failed", error: message });
        setError(message);
      } finally {
        setUploading(false);
        setProgress(0);
      }
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : t("composer.recordingFailed"),
      );
    }
  }

  /**
   * One body per photo. The server and WhatsApp both take a single media id
   * per message, so a batch becomes a short run of messages: the caption and
   * the reply belong to the first one, the rest follow in the order they were
   * picked.
   */
  function buildBodies(): BetaMessageCreate[] {
    const trimmed = sendText(text);
    const mentioned = activeMentions(text);
    const base = {
      ...(replyTo ? { reply_to: replyTo.id } : {}),
      ...(viewOnce && viewOnceAllowed ? { view_once: true } : {}),
      ...(mentioned.length > 0 ? { mentions: mentioned } : {}),
    };
    if (stagedReady.length === 0) {
      return [
        {
          ...(trimmed ? { text: trimmed } : {}),
          ...base,
        } as BetaMessageCreate,
      ];
    }
    return stagedReady.map((item, index) => ({
      ...(index === 0 && trimmed ? { text: trimmed } : {}),
      media_ids: [item.media.id],
      ...(index === 0 ? base : viewOnce && viewOnceAllowed ? { view_once: true } : {}),
    } as BetaMessageCreate));
  }

  function clearDraft() {
    // Sending is still "the user has typed here": an emptied field must stay
    // empty even if the store echoes something back a tick later.
    typedSinceSeed.current = true;
    setText("");
    onTextChange?.("");
    setStaged([]);
    setViewOnce(false);
    setError(null);
    setMentions([]);
    setMentionQuery(null);
  }

  async function submit() {
    if (!canSend) return;
    /*
     * Keeping the draft is the point: nothing is cleared and nothing is queued
     * for later. A queued send would need conflict handling (the message may
     * be edited or deleted before it ever leaves), which is deliberately out of
     * scope — the text simply stays in the composer where it was typed.
     */
    if (offline) {
      setError(offlineCopy(editing ? "edit-message" : "send-message"));
      return;
    }
    const trimmed = sendText(text);
    if (editing) {
      if (!trimmed) return;
      onEditSubmit(trimmed);
      typedSinceSeed.current = true;
      setText("");
      return;
    }

    const bodies = buildBodies();
    clearDraft();
    /*
     * The reply is spent the moment its message exists (the optimistic insert
     * happens synchronously inside `onSend`), not when the network settles: a
     * later failure leaves the bubble to retry, and that retry carries its own
     * `reply_to`. Releasing it here also drops the banner's height from the
     * measured dock in the same frame as the draft. A rejected send never gets
     * this far, so it keeps the banner.
     */
    if (
      replyReducer({ target: replyTo }, { type: "send", created: bodies.length > 0 })
        .target === null
    ) {
      onCancelReply();
    }
    for (const body of bodies) {
      // Await each send so a batch keeps the order it was picked in.
      await onSend(body);
    }
  }

  async function schedule(at: Date) {
    if (!canSend || !onSchedule) return;
    if (offline) {
      setError(offlineCopy("send-message"));
      return;
    }
    const bodies = buildBodies();
    clearDraft();
    for (const body of bodies) {
      await onSchedule(body, at);
    }
  }

  /** The clipboard chip lives in the staged strip, as Android's own preview does. */
  const showPasteChip =
    pasteOffer === "paste" && !pasteDismissed && !editing && photoRoom > 0;

  return (
    <Animated.View style={[styles.root, rootStyle]}>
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
        <Animated.View
          layout={reduced ? undefined : LAYOUT_SETTLE}
          entering={reduced ? undefined : FADE_IN_FAST}
          exiting={reduced ? undefined : FADE_OUT_FAST}
        >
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
        </Animated.View>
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

      {staged.length > 0 || showPasteChip ? (
        <Animated.View
          layout={reduced ? undefined : LAYOUT_SETTLE}
          entering={reduced ? undefined : FADE_IN_FAST}
          exiting={reduced ? undefined : FADE_OUT_FAST}
        >
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.stagedRow}
            style={styles.stagedScroll}
          >
          {showPasteChip ? (
            <View style={styles.pasteTile}>
              <Pressable
                onPress={() => {
                  tapLight();
                  void pasteFromClipboard();
                }}
                accessibilityRole="button"
                accessibilityLabel="Paste photo from clipboard"
                style={({ pressed }) => [
                  styles.pasteTileBody,
                  pressed ? { opacity: 0.7 } : null,
                ]}
              >
                <Icon name="image" size={18} color={colors.text} />
                <AppText variant="micro" color={colors.text}>
                  Paste photo
                </AppText>
              </Pressable>
              <Pressable
                onPress={() => {
                  tapLight();
                  setPasteDismissed(true);
                }}
                accessibilityRole="button"
                accessibilityLabel="Dismiss the clipboard photo"
                hitSlop={12}
                style={styles.pasteDismiss}
              >
                <Icon name="close" size={10} color={colors.muted} />
              </Pressable>
            </View>
          ) : null}
          {staged.map((item, index) => {
            const visual = item.previewUri
              ? { uri: item.previewUri }
              : item.kind === "image" && item.media
                ? imageSource(item.media.id, { thumbnail: true })
                : null;
            const busy = item.upload.phase === "uploading";
            const failed = item.upload.phase === "failed";
            /** Only files that went through this composer get an outcome badge. */
            const fresh = item.previewUri !== undefined;
            return visual ? (
              <View key={item.key} style={styles.stagedThumb}>
                <Image
                  source={visual}
                  style={styles.stagedImage}
                  contentFit="cover"
                  accessibilityIgnoresInvertColors
                />
                {/* pointerEvents none: remove stays tappable under the ring. */}
                {busy || failed || fresh ? (
                  <UploadPreview size={44} state={item.upload} />
                ) : null}
                <Pressable
                  onPress={() => {
                    tapLight();
                    removeStaged(index);
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={t("composer.removeAttachment")}
                  hitSlop={12}
                  style={styles.stagedRemove}
                >
                  <Icon name="close" size={11} color={colors.text} />
                </Pressable>
                {viewOnce && index === 0 ? (
                  <View style={styles.onceChip}>
                    <AppText variant="micro" color={colors.accent}>
                      1×
                    </AppText>
                  </View>
                ) : null}
              </View>
            ) : (
              <View key={item.key} style={styles.stagedChip}>
                <View style={styles.stagedTile}>
                  <Icon name={stagedGlyph(item.kind)} size={18} color={colors.text} />
                </View>
                <View style={styles.stagedBody}>
                  <AppText variant="micro" color={colors.text} numberOfLines={1}>
                    {item.name}
                  </AppText>
                  {busy ? (
                    <ProgressBar
                      value={ringFraction(item.upload)}
                      height={3}
                      live
                      label={`Uploading ${item.name}`}
                    />
                  ) : failed ? (
                    <AppText variant="micro" color={colors.danger}>
                      Upload failed
                    </AppText>
                  ) : (
                    <AppText variant="micro">
                      {formatBytes(item.media?.size_bytes ?? item.size ?? 0)}
                    </AppText>
                  )}
                </View>
                {failed ? (
                  <Icon name="alert" size={14} color={colors.danger} />
                ) : null}
                <IconButton
                  icon="close"
                  label={t("composer.removeAttachment")}
                  size={14}
                  color={colors.muted}
                  onPress={() => removeStaged(index)}
                />
              </View>
            );
          })}
          {canPhoto && photoRoom > 0 && !uploading ? (
            <Pressable
              onPress={() => {
                tapLight();
                setPickerOpen(true);
              }}
              accessibilityRole="button"
              accessibilityLabel="Add more photos"
              style={({ pressed }) => [
                styles.addTile,
                pressed ? { opacity: 0.7 } : null,
              ]}
            >
              <Icon name="image" size={20} color={colors.mutedStrong} />
            </Pressable>
          ) : null}
          </ScrollView>
        </Animated.View>
      ) : null}

      {uploading ? (
        <View style={styles.upload}>
          <ProgressBar
            value={progress / 100}
            height={4}
            live
            label="Uploading attachment"
          />
          <AppText variant="micro">
            {uploadTotal > 1
              ? `Uploading ${uploadIndex} of ${uploadTotal} · ${progress}%`
              : `Uploading ${progress}%`}
          </AppText>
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

      <Sheet visible={attachMenu} onClose={() => setAttachMenu(false)}>
        <View style={styles.attachSheet}>
          <AppText variant="section">Attach</AppText>
          <View style={styles.attachGrid}>
            {canPhoto ? (
              <AttachTile
                icon="image"
                label="Photo"
                onPress={() => void attach("photo")}
              />
            ) : null}
            {canFile ? (
              <AttachTile
                icon="document"
                label="File"
                onPress={() => void attach("file")}
              />
            ) : null}
            {canVoice ? (
              <AttachTile
                icon="mic"
                label={t("composer.voiceNote")}
                onPress={() => void startRecording()}
              />
            ) : null}
            {canVoice ? (
              <AttachTile
                icon="audio"
                label={t("composer.audioFile")}
                onPress={() => void attach("voice")}
              />
            ) : null}
            {canPhoto && pasteOffer === "paste" && photoRoom > 0 ? (
              <AttachTile
                icon="copy"
                label="Paste photo"
                onPress={() => void pasteFromClipboard()}
              />
            ) : null}
            {canPoll ? (
              <AttachTile
                icon="poll"
                label={t("composer.poll")}
                onPress={() => {
                  setAttachMenu(false);
                  setTimeout(onCreatePoll, SHEET_CLOSE_MS);
                }}
              />
            ) : null}
            {onSchedule && !editing ? (
              <AttachTile
                icon="clock"
                label={t("composer.sendLater")}
                disabled={!canSend}
                onPress={() => {
                  setAttachMenu(false);
                  setTimeout(() => setScheduleOpen(true), SHEET_CLOSE_MS);
                }}
              />
            ) : null}
          </View>
        </View>
      </Sheet>

      {mentionSuggestions.length > 0 ? (
        <View style={styles.mentions}>
          {mentionSuggestions.map((participant) => (
            <Pressable
              key={participant.id}
              onPress={() => {
                tapLight();
                insertMention(participant);
              }}
              accessibilityRole="button"
              accessibilityLabel={`Mention ${participant.name}`}
              style={({ pressed }) => [
                styles.mentionChip,
                pressed ? { opacity: 0.7 } : null,
              ]}
            >
              <AppText variant="micro" color={colors.text}>
                {participant.name}
              </AppText>
            </Pressable>
          ))}
        </View>
      ) : null}

      <View style={styles.inputRow}>
        {/*
         * One capsule, full remaining width, holding the field and — at its own
         * right edge — the paperclip and the camera. Nothing sits left of it.
         * The glyph boxes are a full 44 pt so the touch target stays legal
         * while the drawing inside them stays small; they are plain siblings of
         * the field (no absolute layer, no hitSlop), so a tap on the middle of
         * the pill always reaches the TextInput.
         */}
        <View style={styles.inputPill}>
          <TextInput
            value={text}
            onChangeText={(next) => {
              typedSinceSeed.current = true;
              setText(next);
              if (!editing) onTextChange?.(next);
              if (next.length > 0) onTyping();
              trackMentionQuery(next);
            }}
            placeholder={
              editing
                ? t("composer.editMessage")
                : staged.length > 0
                  ? t("composer.caption")
                  : t("composer.writeMessage")
            }
            placeholderTextColor={composerPlaceholder}
            accessibilityLabel={
              editing ? t("composer.editMessageText") : t("composer.messageText")
            }
            multiline
            maxLength={8000}
            style={styles.input}
            textAlignVertical="top"
            selectionColor={colors.accent}
            onFocus={() => void probeRef.current(true)}
            editable={!uploading && !recording}
          />
          {canAttach ? (
            <Pressable
              onPress={() => {
                if (uploading || editing) return;
                tapLight();
                setAttachMenu((value) => !value);
              }}
              disabled={uploading || Boolean(editing)}
              accessibilityRole="button"
              accessibilityLabel={t("composer.attachFile")}
              accessibilityState={{ disabled: uploading || Boolean(editing) }}
              style={({ pressed }) => [
                styles.pillGlyph,
                pressed ? { opacity: 0.6 } : null,
                uploading || editing ? { opacity: 0.35 } : null,
              ]}
            >
              <Icon name="attach" size={20} color={colors.mutedStrong} />
            </Pressable>
          ) : null}
          {canPhoto ? (
            <Pressable
              onPress={() => {
                if (uploading || editing || photoRoom <= 0) return;
                tapLight();
                void attachCameraPhoto();
              }}
              disabled={uploading || Boolean(editing) || photoRoom <= 0}
              accessibilityRole="button"
              accessibilityLabel="Camera"
              accessibilityState={{
                disabled: uploading || Boolean(editing) || photoRoom <= 0,
              }}
              style={({ pressed }) => [
                styles.pillGlyph,
                pressed ? { opacity: 0.6 } : null,
                uploading || editing || photoRoom <= 0 ? { opacity: 0.35 } : null,
              ]}
            >
              <Icon name="camera" size={20} color={colors.mutedStrong} />
            </Pressable>
          ) : null}
        </View>

        <View style={styles.actionSlot}>
          <Animated.View
            style={[styles.actionLayer, micStyle]}
            pointerEvents={action === "mic" ? "auto" : "none"}
            accessibilityElementsHidden={action !== "mic"}
            importantForAccessibility={
              action === "mic" ? "auto" : "no-hide-descendants"
            }
          >
            <Pressable
              onPress={() => {
                if (uploading) return;
                tapLight();
                if (recording) void stopRecording(false);
                else void startRecording();
              }}
              disabled={uploading}
              accessibilityRole="button"
              accessibilityLabel={
                recording ? t("composer.stopRecording") : t("composer.voiceNote")
              }
              accessibilityState={{ disabled: uploading }}
              style={({ pressed }) => [
                styles.action,
                uploading ? styles.actionIdle : styles.actionLive,
                pressed ? { opacity: 0.8 } : null,
              ]}
            >
              <Icon
                name="mic"
                size={19}
                color={uploading ? colors.muted : sendInk}
              />
            </Pressable>
          </Animated.View>
          <Animated.View
            style={[styles.actionLayer, sendStyle]}
            pointerEvents={action === "send" ? "auto" : "none"}
            accessibilityElementsHidden={action !== "send"}
            importantForAccessibility={
              action === "send" ? "auto" : "no-hide-descendants"
            }
          >
            <PressableScale
              onPress={submit}
              disabled={!canSend}
              accessibilityRole="button"
              accessibilityLabel={
                editing ? t("composer.saveEdit") : t("composer.sendMessage")
              }
              accessibilityState={{ disabled: !canSend }}
              hitSlop={4}
              pressedScale={0.88}
              style={[
                styles.action,
                canSend ? styles.actionLive : styles.actionIdle,
              ]}
            >
              <Icon
                name={editing ? "check" : "arrowUp"}
                size={19}
                color={canSend ? sendInk : colors.muted}
              />
            </PressableScale>
          </Animated.View>
        </View>
      </View>

      {staged.length > 0 && !editing && viewOnceAllowed ? (
        <Checkbox
          checked={viewOnce}
          onChange={setViewOnce}
          label="Send as view once"
          style={styles.onceRow}
        >
          <AppText variant="micro">
            View once · the server keeps an archived copy
          </AppText>
        </Checkbox>
      ) : null}

      {error ? (
        <View style={styles.error}>
          <Notice tone={isOfflineNotice(error) ? "offline" : "danger"}>{error}</Notice>
        </View>
      ) : null}

      <MediaPicker
        visible={pickerOpen}
        limit={photoRoom}
        onClose={() => setPickerOpen(false)}
        onAdd={attachExistingPhotos}
        onCamera={() => void attachCameraPhoto()}
        onPhone={() => void attachDevicePhotos()}
      />

      <ScheduleSheet
        visible={scheduleOpen}
        onClose={() => setScheduleOpen(false)}
        title="Send later"
        subtitle={`${chatTitle} · the message stays encrypted until it is due.`}
        onPick={schedule}
      />
    </Animated.View>
  );
});

const styles = StyleSheet.create({
  /**
   * The bar sits on the thread's own plane: no lighter strip and no hairline
   * above it, because the chrome tokens describe no composer background
   * separate from the wall. The pill is the only lifted surface here.
   */
  root: {
    backgroundColor: colors.ground,
    paddingTop: 0,
    gap: 4,
  },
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
  stagedRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  stagedScroll: { flexGrow: 0 },
  addTile: {
    width: 60,
    height: 60,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.ruleStrong,
    backgroundColor: colors.raised,
  },
  stagedThumb: { width: 60, height: 60 },
  /** The clipboard offer, sized like a thumb so the strip keeps one line. */
  pasteTile: {
    height: 60,
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.ruleStrong,
    backgroundColor: colors.raised,
    paddingLeft: 12,
    paddingRight: 14,
  },
  pasteTileBody: {
    height: 60,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  pasteDismiss: {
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
  stagedImage: {
    width: 60,
    height: 60,
    borderRadius: 12,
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
    borderRadius: radius.pill,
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
    borderRadius: radius.control,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255,255,255,0.06)",
  },
  stagedBody: { flex: 1, minWidth: 0, gap: 1 },
  upload: { paddingHorizontal: 20, gap: 4, paddingTop: 4 },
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
  attachSheet: { gap: 14 },
  attachGrid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  attachTileWrap: { width: "22%", alignItems: "center", gap: 6 },
  attachTile: {
    width: 48,
    height: 48,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.raised,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.ruleStrong,
  },
  attachTileLabel: { color: colors.moss, textAlign: "center" },
  mentions: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
    paddingHorizontal: 16,
    paddingTop: 6,
  },
  mentionChip: {
    minHeight: 30,
    paddingHorizontal: 10,
    borderRadius: 15,
    justifyContent: "center",
    backgroundColor: colors.raised,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.ruleStrong,
  },
  inputRow: {
    flexDirection: "row",
    // Anchored to the bottom: a growing field pushes the pill up and the round
    // action stays level with the pill's last line, never floating mid-bar.
    alignItems: "flex-end",
    gap: 8,
    paddingHorizontal: 8,
    paddingTop: 6,
  },
  inputPill: {
    flex: 1,
    flexDirection: "row",
    alignItems: "flex-end",
    minHeight: variant["composer.pillHeight"],
    // The mode's own capsule radius and input surface; no border (token).
    borderRadius:
      variant["composer.shape"] === "box" ? 12 : chromeTokens.composerRadius,
    backgroundColor: composerSurface,
    // Logical padding so RTL mirrors: the text keeps its air on the reading
    // edge and the glyphs stay flush against the pill's trailing edge.
    paddingStart: 12,
  },
  input: {
    flex: 1,
    minWidth: 0,
    minHeight: variant["composer.pillHeight"],
    maxHeight: 120,
    paddingHorizontal: 0,
    paddingTop:
      (variant["composer.pillHeight"] - variant["composer.lineHeight"]) / 2,
    paddingBottom:
      (variant["composer.pillHeight"] - variant["composer.lineHeight"]) / 2,
    color: colors.text,
    fontFamily: fonts.ui,
    fontSize: 16,
    lineHeight: variant["composer.lineHeight"],
  },
  /**
   * Paperclip and camera inside the pill: a full touch target around a 20 pt
   * glyph. Siblings of the field, never overlays, so they cannot eat a tap
   * meant for the text.
   */
  pillGlyph: {
    width: variant["composer.actionSize"],
    height: variant["composer.actionSize"],
    alignItems: "center",
    justifyContent: "center",
  },
  /** Same diameter as the pill's single-line height, so the bar reads level. */
  action: {
    width: variant["composer.actionSize"],
    height: variant["composer.actionSize"],
    borderRadius: variant["composer.actionSize"] / 2,
    alignItems: "center",
    justifyContent: "center",
  },
  /** One round slot; the mic and the send arrow crossfade inside it. */
  actionSlot: {
    width: variant["composer.actionSize"],
    height: variant["composer.actionSize"],
  },
  actionLayer: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  /** The active mode's accent, never a hard-coded network green. */
  actionLive: { backgroundColor: sendColor },
  actionIdle: { backgroundColor: colors.raised },
  onceRow: {
    alignItems: "center",
    minHeight: 40,
    paddingLeft: 16,
    paddingRight: 16,
  },
  error: { paddingHorizontal: 20, paddingBottom: 4 },
});
