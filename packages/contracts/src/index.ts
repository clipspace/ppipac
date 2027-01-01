/**
 * ppipac public API types.
 *
 * Hand-maintained mirror of `openapi.yaml`. The spec is the source of truth:
 * change the spec first, then these types. All field names use the wire format
 * (snake_case) so objects can be used without transformation.
 */

export const API_VERSION = "v1" as const;
export const API_BASE_PATH = "/api/v1" as const;
export const WS_PROTOCOL_VERSION = 1 as const;
export const DEFAULT_PAGE_LIMIT = 50;
export const MAX_PAGE_LIMIT = 200;

/* ------------------------------------------------------------------------- */
/* Errors                                                                    */
/* ------------------------------------------------------------------------- */

export type ErrorCode =
  | "bad_request"
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "conflict"
  | "index_building"
  | "locked"
  | "gone"
  | "payload_too_large"
  | "not_implemented"
  | "bad_gateway"
  | "internal_error"
  | "encrypted_required"
  | "plain_migration_required"
  | "drive_not_configured"
  | "drive_not_connected"
  | "invalid_oauth_state"
  | "invalid_return_to"
  | "drive_unavailable"
  | "reconnect_required"
  | "drive_auth_failed"
  | "drive_rate_limited"
  | "drive_folder_failed"
  | "drive_upload_failed"
  | "drive_delete_failed"
  | "drive_list_failed"
  | "drive_malformed_response"
  | "archive_failed"
  | "vault_locked"
  | "no_pending_backup"
  | "upload_failed"
  | "verify_failed"
  | "confirm_required"
  | "server_backup_pending";

export interface ApiError {
  code: ErrorCode | (string & {});
  message: string;
  /** Present on `409 index_building`; clients should retry after this delay. */
  retry_after_ms?: number;
}

export interface ErrorEnvelope {
  error: ApiError;
}

/* ------------------------------------------------------------------------- */
/* System                                                                    */
/* ------------------------------------------------------------------------- */

export interface Health {
  status: "ok";
  version: string;
}

/** First-run state of a self-hosted instance. Contains no secrets. */
export interface InstanceResponse {
  setup_complete: boolean;
  public_url: string;
  /** Account cap; `0` means unlimited. */
  max_users: number;
  user_count: number;
  registration_open: boolean;
  version: string;
}

/** Owner-only instance settings update. Omitted fields keep their value. */
export interface InstancePatch {
  public_url?: string;
  /** Account cap; `0` lifts the cap (unlimited); omitted/null keeps the current value. */
  max_users?: number | null;
}

/**
 * Per-user feature preferences, mirrored from `apps/server/src/prefs.rs`.
 *
 * The flat map is the wire format (`GET/PATCH /api/v1/preferences`); a missing
 * key always means the default, so clients must merge rather than assume.
 */
export const PREFERENCE_KEYS = [
  "privacy.read_receipts",
  "privacy.whatsapp_read_receipts",
  "privacy.typing_indicators",
  "privacy.incognito",
  "archive.keep_deleted",
  "archive.keep_view_once",
  "archive.confirm_reveal",
  "media.auto_download",
  "media.save_to_device",
  "messaging.send_voice_notes",
  "messaging.local_polls",
  "messaging.scheduler",
  "messaging.rules",
  "messaging.gen_z_mode",
  "messaging.custom_emoji_palette",
  "notifications.mode",
  "notifications.sound",
  "notifications.vibration",
  "system.auto_lock_minutes",
  "system.auto_update",
  "system.update_channel",
] as const;

export type PreferenceKey = (typeof PREFERENCE_KEYS)[number];
export type PreferenceValue = boolean | number | string;
export type UserPreferences = Record<PreferenceKey, PreferenceValue>;
export type PreferencePatch = Partial<UserPreferences>;

export const PREFERENCE_DEFAULTS: UserPreferences = {
  "privacy.read_receipts": true,
  "privacy.whatsapp_read_receipts": false,
  "privacy.typing_indicators": true,
  "privacy.incognito": false,
  "archive.keep_deleted": true,
  "archive.keep_view_once": true,
  "archive.confirm_reveal": true,
  "media.auto_download": "wifi",
  "media.save_to_device": false,
  "messaging.send_voice_notes": true,
  "messaging.local_polls": true,
  "messaging.scheduler": true,
  "messaging.rules": true,
  "messaging.gen_z_mode": false,
  /**
   * Custom emoji reaction palette, stored as JSON text (a string on the wire):
   * `{"enabled":boolean,"quick":string[],"emojis":string[]}` with at most
   * 6 `quick` entries, 120 `emojis` entries, each entry non-empty and up to
   * 64 bytes without control characters, and the whole string at most
   * 8192 bytes. `""` means no custom palette.
   */
  "messaging.custom_emoji_palette": "",
  "notifications.mode": "all",
  "notifications.sound": true,
  "notifications.vibration": true,
  "system.auto_lock_minutes": 15,
  "system.auto_update": true,
  "system.update_channel": "beta",
};

/**
 * Keys the server accepts, validates and stores, but that no layer enforces
 * yet. Clients must render these as disabled controls with a visible
 * "later release" note instead of a working switch: a toggle that silently
 * does nothing is worse than no toggle. See `docs/BEEPER-FEATURE-INVENTORY.md`
 * for the enforcement plan of each entry.
 */
export const PREFERENCE_PENDING = [
  "archive.keep_deleted",
  "archive.keep_view_once",
  "media.auto_download",
  "media.save_to_device",
  "notifications.sound",
  "notifications.vibration",
  "system.auto_update",
  "system.update_channel",
] as const satisfies readonly PreferenceKey[];

/**
 * Enforced today: receipts/typing/incognito, polls, scheduler, rules, the
 * voice-note gate in the web and mobile composers, the reveal confirmation in
 * the web, mobile and desktop clients, `notifications.mode` (the server gates
 * ntfy push, the web client gates its in-app toast), and
 * `system.auto_lock_minutes` (all three clients lock an encrypted vault after
 * that much idle time; 0 disables it).
 */
export const PREFERENCE_ENFORCED: readonly PreferenceKey[] = PREFERENCE_KEYS.filter(
  (key) => !(PREFERENCE_PENDING as readonly PreferenceKey[]).includes(key),
);

export function isPreferencePending(key: PreferenceKey): boolean {
  return (PREFERENCE_PENDING as readonly PreferenceKey[]).includes(key);
}

/* ------------------------------------------------------------------------- */
/* Auth and vault                                                            */
/* ------------------------------------------------------------------------- */

/** Storage is always encrypted; plain storage mode has been removed. */
export type StorageMode = "encrypted";

/** The first account on an instance is its owner. */
export type UserRole = "owner" | "user";

export interface User {
  id: string;
  /** Permanent login name. Never changes. */
  username: string;
  /** Name shown to other people; `null` (or absent on older servers) means the username. */
  display_name?: string | null;
  storage_mode: StorageMode;
  /** Optional in client fixtures; the server always returns it. */
  role?: UserRole;
  created_at: string;
}

/** Body of `PATCH /auth/profile`. `null` or blank text clears the name. */
export interface UpdateProfileRequest {
  display_name: string | null;
}

export interface UpdateProfileResponse {
  user: User;
}

/** Longest `display_name`, counted in Unicode characters. */
export const DISPLAY_NAME_MAX_LENGTH = 40;

/** The name to show for an account. */
export function shownName(user: Pick<User, "username" | "display_name">): string {
  return user.display_name?.trim() || user.username;
}

export type KekSource = "pin" | "password";

export interface VaultKdf {
  algo: "argon2id";
  /**
   * Secret the wrapping key is derived from. Older vaults omit this and are
   * treated as `pin`. `password` vaults are unlocked with the account password
   * so people do not have to remember a second secret.
   */
  kek_source?: KekSource;
  /** Base64-encoded Argon2id salt. */
  salt_b64: string;
  /** Memory cost in KiB. */
  m_cost: number;
  /** Iterations. */
  t_cost: number;
  /** Parallelism. */
  p_cost: number;
}

/** Client-generated vault for encrypted storage. The server never sees the PIN. */
export interface EncryptedVault {
  version: 1;
  mode: "encrypted";
  kdf: VaultKdf;
  /** 32-byte DEK wrapped with the PIN-derived KEK, base64. */
  wrapped_dek_b64: string;
  /** Client-generated verifier used by the server to check a submitted DEK. */
  verifier_b64: string;
}

/** The only vault format; plain vaults are rejected with `400 encrypted_required`. */
export type Vault = EncryptedVault;

export interface RegisterRequestEncrypted {
  username: string;
  password: string;
  storage_mode: "encrypted";
  vault: EncryptedVault;
}

export type RegisterRequest = RegisterRequestEncrypted;

/** Answer to the register form's "is this name free?" pre-check. */
export interface UsernameCheckRequest {
  username: string;
}

export interface UsernameCheckResponse {
  available: boolean;
  /**
   * False only when an explicit cap is set and `user_count >= max_users`;
   * always true when `max_users` is `0` (unlimited).
   */
  registration_open: boolean;
}

interface SetupRequestBase {
  /** Public web origin, absolute http(s), no trailing slash. */
  public_url: string;
  /**
   * Optional account cap; omitted/null keeps the seeded value (default `0`,
   * unlimited); `0` sets unlimited; a positive value sets a cap.
   */
  max_users?: number | null;
  username: string;
  password: string;
}

/** First-run setup. The created account is the instance owner. */
export type SetupRequest = SetupRequestBase & {
  storage_mode: "encrypted";
  vault: EncryptedVault;
};

/**
 * Body of `POST /auth/migrate-storage`: one-time conversion of a legacy plain
 * account. The caller supplies a new encrypted vault and the raw DEK; only
 * accounts flagged legacy plain are accepted, and the server encrypts existing
 * plaintext storage with that DEK before clearing the flag.
 */
export interface MigrateStorageRequest {
  username: string;
  password: string;
  storage_mode: "encrypted";
  vault: EncryptedVault;
  dek_b64: string;
}

export interface LoginRequest {
  username: string;
  password: string;
}

export interface AuthResponse {
  user: User;
  token: string;
}

export interface LoginResponse extends AuthResponse {
  vault: Vault;
}

export interface UnlockRequest {
  /** Base64 of the raw 32-byte DEK. TLS only. */
  dek_b64: string;
}

export interface UnlockResponse {
  unlocked: true;
}

export interface LockResponse {
  locked: true;
}

export interface OkResponse {
  ok: true;
}

export interface SessionResponse {
  user: User;
  expires_at: string;
  locked: boolean;
}

/* ------------------------------------------------------------------------- */
/* Chats and messages                                                        */
/* ------------------------------------------------------------------------- */

export type ChatKind = "direct" | "group" | "channel" | "unknown";

/**
 * Networks a chat or bridge account can belong to.
 *
 * A bridge source is a remote network that ppipac connects to. It is *not* the
 * same thing as a chat source: a chat may also be server-local or SMS, and
 * `sms` is server-owned (the paired Android phone is the gateway, there is no
 * bridge account).
 */
export type Source =
  | "whatsapp"
  | "telegram"
  | "discord"
  | "slack"
  | "matrix"
  | "instagram"
  | "facebook"
  | "snapchat"
  | "sms";

/**
 * Where a chat or message originated.
 *
 * `local` is an instance-local ppipac room. It never touches a bridge or the
 * public internet; the server fans copies out to accounts on this instance
 * only. The server identifies these chats by a null `account_id` and an
 * internal `remote_id` starting with `ppipac:`. See `docs/LOCAL-MESSAGING.md`.
 * `sms` chats are relayed through the user's paired Android phone; they also
 * have `account_id: null` and the peer E.164 phone as `remote_id`.
 */
export type ChatSource = Source | "local";

/** Stable id of the server-owned SMS chat source. */
export const SMS_SOURCE_ID = "sms" as const satisfies ChatSource;

/** All bridge sources. `local` and server-owned `sms` are deliberately absent. */
export const BRIDGE_SOURCES = [
  "whatsapp",
  "telegram",
  "discord",
  "slack",
  "matrix",
  "instagram",
  "facebook",
  "snapchat",
] as const satisfies readonly Source[];

/** Stable id of the instance-local room source. */
export const LOCAL_SOURCE_ID = "local" as const satisfies ChatSource;

export type AccountStatus =
  | "disconnected"
  | "connecting"
  | "connected"
  | "error";

/**
 * Feature flags advertised by a source, bridge account, or local room.
 *
 * Clients must render an action only when its flag is `true`. `false` means
 * "not available end to end", not "the button will fail". Server-local rooms
 * currently advertise text only: copies are plain text (attachments become an
 * `[attachment]` placeholder), so media, reactions, replies, edits and receipts
 * must stay off until fan-out is implemented.
 */
export interface Capabilities {
  /** Send and receive readable text. */
  text: boolean;
  /** Send images/video/audio and have the recipient receive the file. */
  media: boolean;
  /** Send arbitrary documents and have the recipient receive the file. */
  attachments: boolean;
  /** Add and remove reactions that other participants can see. */
  reactions: boolean;
  /** Quote a message in a reply. */
  replies: boolean;
  /** Reply inside a network thread. */
  threads: boolean;
  /** Edit a message after it was delivered. */
  edits: boolean;
  /** Delete/revoke a message after it was delivered. */
  deletes: boolean;
  /**
   * Whether the remote network exposes polls that clients can display and
   * vote in (a native poll card). For Instagram user sessions this is true
   * even though `native_poll_create` is false: the account can read and vote
   * in existing Instagram DM polls. Instagram/Facebook Graph/Page accounts
   * report `native_polls: false` and `native_poll_create: false` (they create
   * `local_polls` instead); WhatsApp paired devices have `native_polls: true`
   * and `native_poll_create: true`, while sources without a poll API keep it
   * false and use `local_polls`.
   */
  native_polls: boolean;
  /**
   * Whether the network accepts creating a native poll from this account.
   * When absent, clients should fall back to `native_polls` (older servers).
   * Instagram user sessions can read and vote in native polls but return
   * `false` here; `POST /chats/:id/polls` rejects creation with
   * `unsupported_capability` unless `local_polls` is also true.
   */
  native_poll_create?: boolean;
  /** Create a ppipac-owned poll card. */
  local_polls: boolean;
  /**
   * Whether media and text travel in one network message. When `false`
   * (Instagram personal/user-session accounts, private mobile API), the
   * server splits a media+caption send into two linked message rows: first the
   * media row (`kind` image/video/voice, no text, `raw_metadata.media_group_role
   * === "media"`), then a text row (`raw_metadata.media_group_role ===
   * "caption"` and `caption_of` pointing at the media row id). Both share a
   * `media_group_id`; the media row keeps reply/thread metadata and the caption
   * row carries mentions. When absent from an older server, treat it as `true`.
   */
  media_captions?: boolean;
  /** Receive read receipts from other participants. */
  read_receipts: boolean;
  /** Send and receive live typing state. */
  typing: boolean;
  /** Receive online/offline presence. */
  presence: boolean;
  /** Record and deliver voice notes. */
  voice: boolean;
  /** Send stickers. */
  stickers: boolean;
  /** Mention other participants. */
  mentions: boolean;
  /**
   * Open or reuse a 1:1 direct chat with another member from a message in a
   * group chat (`POST /chats/direct/from-message`). False means the source
   * cannot address that peer as a direct chat, so clients must hide the action.
   */
  private_reply: boolean;
  /**
   * Pin a message to the top of the chat with a timed expiry. Only WhatsApp
   * advertises this end to end; other sources and local rooms report false.
   */
  pin: boolean;
}

/** One field in a source's credential form; values are never returned. */
export type SignInMode = "bot" | "user";

export interface CredentialField {
  name: string;
  label: string;
  /** `string`, `secret`, or `url`. */
  kind: "string" | "secret" | "url";
  required: boolean;
  secret: boolean;
  help: string | null;
  /**
   * Sign-in mode this field belongs to. `null`/absent means the field applies
   * to every mode. Clients filter the credential form by the selected `mode`.
   */
  when?: SignInMode | null;
}

/**
 * Secret-free metadata for a source or a server-local room.
 *
 * `GET /sources` returns bridge sources only; the `local` entry is a built-in
 * client fallback so local rooms behave consistently across web, mobile and
 * desktop.
 */
export interface SourceMetadata {
  id: ChatSource;
  label: string;
  capabilities: Capabilities;
  credential_fields: CredentialField[];
  docs_url: string;
}

const NO_CAPABILITIES: Capabilities = {
  text: false,
  media: false,
  attachments: false,
  reactions: false,
  replies: false,
  threads: false,
  edits: false,
  deletes: false,
  native_polls: false,
  local_polls: false,
  read_receipts: false,
  typing: false,
  presence: false,
  voice: false,
  stickers: false,
  mentions: false,
  private_reply: false,
  pin: false,
};

const FULL_CAPABILITIES: Capabilities = {
  ...NO_CAPABILITIES,
  text: true,
  media: true,
  attachments: true,
  reactions: true,
  replies: true,
  threads: true,
  edits: true,
  deletes: true,
  native_polls: true,
  local_polls: true,
  read_receipts: true,
  typing: true,
  presence: true,
  voice: true,
  stickers: true,
  mentions: true,
  private_reply: true,
  pin: true,
};

function sourceCapabilities(
  overrides: Partial<Capabilities> = {},
): Capabilities {
  return { ...FULL_CAPABILITIES, ...overrides };
}

/**
 * The shared instance-local ppipac lobby.
 *
 * The static `local` source matrix is the lobby shape: copies are per-account
 * text, and attachments are reduced to `[attachment]` placeholders. A 1:1
 * local room is resolved per chat by the server and clients
 * (`Capabilities::local_dm()` / `capabilitiesForChat`) and additionally
 * mirrors receipts, edits, deletes, reactions, mentions, typing and attached
 * media copied into the peer's vault. Keep this matrix honest: enabling a flag
 * here promises the feature end to end across every local room.
 */
export const LOCAL_SOURCE_METADATA: SourceMetadata = {
  id: "local",
  label: "ppipac",
  capabilities: {
    ...NO_CAPABILITIES,
    text: true,
  },
  credential_fields: [],
  docs_url: "https://ppipac.dev/docs/local-messaging",
};

/**
 * Capability-level fallback metadata, including the server-local `local` room.
 *
 * This is *not* the connect catalog: `GET /sources` is authoritative and never
 * includes `local`. Credential fields are intentionally empty here; clients
 * that need them must use the live response.
 */
export const SMS_SOURCE_METADATA: SourceMetadata = {
  id: "sms",
  label: "SMS",
  capabilities: {
    ...NO_CAPABILITIES,
    text: true,
  },
  credential_fields: [],
  docs_url: "https://ppipac.dev/docs/sms",
};

export const SOURCE_METADATA: Readonly<Record<ChatSource, SourceMetadata>> = {
  local: LOCAL_SOURCE_METADATA,
  sms: SMS_SOURCE_METADATA,
  whatsapp: {
    id: "whatsapp",
    label: "WhatsApp",
    capabilities: sourceCapabilities({ threads: false }),
    credential_fields: [],
    docs_url: "https://ppipac.dev/docs/bridges#whatsapp",
  },
  telegram: {
    id: "telegram",
    label: "Telegram",
    capabilities: sourceCapabilities({
      threads: false,
      read_receipts: false,
      presence: false,
      private_reply: false,
      pin: false,
    }),
    credential_fields: [],
    docs_url: "https://ppipac.dev/docs/bridges#telegram",
  },
  discord: {
    id: "discord",
    label: "Discord",
    capabilities: sourceCapabilities({ private_reply: false, pin: false }),
    credential_fields: [],
    docs_url: "https://ppipac.dev/docs/bridges#discord",
  },
  slack: {
    id: "slack",
    label: "Slack",
    capabilities: sourceCapabilities({
      native_polls: false,
      typing: false,
      stickers: false,
      private_reply: false,
      pin: false,
    }),
    credential_fields: [],
    docs_url: "https://ppipac.dev/docs/bridges#slack",
  },
  matrix: {
    id: "matrix",
    label: "Matrix",
    capabilities: sourceCapabilities({ private_reply: false, pin: false }),
    credential_fields: [],
    docs_url: "https://ppipac.dev/docs/bridges#matrix",
  },
  instagram: {
    id: "instagram",
    label: "Instagram",
    capabilities: sourceCapabilities({
      threads: false,
      edits: false,
      native_polls: false,
      presence: false,
      stickers: false,
      private_reply: false,
      pin: false,
    }),
    credential_fields: [],
    docs_url: "https://ppipac.dev/docs/bridges#instagram",
  },
  facebook: {
    id: "facebook",
    label: "Facebook",
    capabilities: sourceCapabilities({
      threads: false,
      edits: false,
      native_polls: false,
      presence: false,
      stickers: false,
      private_reply: false,
      pin: false,
    }),
    credential_fields: [],
    docs_url: "https://ppipac.dev/docs/bridges#facebook",
  },
  snapchat: {
    id: "snapchat",
    label: "Snapchat",
    capabilities: sourceCapabilities({
      attachments: false,
      reactions: false,
      threads: false,
      edits: false,
      deletes: false,
      native_polls: false,
      native_poll_create: false,
      local_polls: false,
      read_receipts: false,
      typing: false,
      presence: false,
      voice: false,
      stickers: false,
      mentions: false,
      private_reply: false,
      pin: false,
    }),
    credential_fields: [],
    docs_url: "https://ppipac.dev/docs/bridges#snapchat",
  },
};

/** A bridge account. Credentials are never part of this payload. */
export interface BridgeAccount {
  id: string;
  source: Source;
  display_name: string;
  remote_account_id: string | null;
  status: AccountStatus;
  last_error: string | null;
  /** Stable machine reason for `last_error` (`login_required`, `checkpoint_required`, ...). */
  last_error_code?: string | null;
  /**
   * Monotonic generation of the account's stored credentials. Incremented on
   * Instagram re-login and rotated session updates; 0/absent on older servers
   * or sources without credentials versioning.
   */
  credentials_version?: number;
  capabilities: Capabilities;
  created_at: string;
  updated_at: string;
}

export interface AccountsResponse {
  accounts: BridgeAccount[];
}

/**
 * Cookies from an Instagram sign-in in the app's browser. The bridge turns
 * them into a serialized session, so they are never stored or returned as-is.
 * Treat them like a password.
 */
export interface InstagramWebSession {
  sessionid: string;
  ds_user_id: string;
  csrftoken: string;
  mid?: string;
  ig_did?: string;
  rur?: string;
}

export interface CreateAccountRequest {
  source: Source;
  display_name: string;
  /**
   * Plain credential fields, plus Instagram's nested `web_session` cookie
   * object when the account was signed in through the in-app browser.
   */
  credentials: Record<string, string | InstagramWebSession>;
}

export interface UpdateAccountRequest {
  display_name?: string;
}

/** Per-chat notification level: every message, mentions only, or nothing. */
export type NotificationLevel = "all" | "mentions" | "none";

/**
 * Result of propagating a chat's notification level to its source bridge.
 * `applied: false` means ppipac kept the level locally (the bridge could not
 * apply it or was unreachable); `reason` is a stable machine-readable code
 * such as `unsupported_source`, `mentions_only_unsupported`, or `bridge_error`.
 */
export interface MuteResult {
  applied: boolean;
  /** What the platform actually applied; `none` is muted, `all` is unmuted. */
  platform_mode?: NotificationLevel;
  reason?: string;
}

/** Body for PATCH /chats/{id}. `notification_level` wins over legacy `muted`. */
export interface ChatPatch {
  title?: string;
  archived?: boolean;
  /**
   * Legacy ppipac mute flag: `true` means `none`, `false` unmutes to `all`
   * unless the chat is on `mentions` (which is not clobbered). Prefer
   * `notification_level`.
   */
  muted?: boolean;
  notification_level?: NotificationLevel;
  pinned?: boolean;
  labels?: string[];
  draft?: string | null;
}

/** One active pinned message summarized on the chat DTO (newest first, max 3). */
export interface PinnedMessageSummary {
  id: string;
  sender_id?: string | null;
  sender_name?: string | null;
  /** Text/caption truncated to ~120 characters, or a media kind label. */
  snippet: string | null;
  kind: MessageKind;
  pinned_at: string;
  pinned_until: string | null;
  pinned_by?: string | null;
}

/** Response of PATCH /chats/{id}: the updated chat plus propagation result. */
export interface PatchChatResponse extends Chat {
  mute_result: MuteResult | null;
}

/**
 * Public chat shape. The server tracks an internal `updated_at` column for
 * `/sync`, but it is not part of this payload; use the sync `cursor`.
 */
export interface Chat {
  id: string;
  title: string;
  kind: ChatKind;
  avatar_url: string | null;
  last_message_at: string | null;
  unread_count: number;
  archived: boolean;
  muted: boolean;
  /**
   * Per-chat notification level. `none` is a full mute (`muted` is true);
   * `mentions` only delivers pushes when the message mentions you, DMs you,
   * or @all (it does NOT set `muted`, so unread/previews stay visible); `all`
   * delivers everything. Older servers omit it; treat it as `all`.
   */
  notification_level?: NotificationLevel;
  /**
   * The network's (WhatsApp) mute instant, or null when it has none. Separate
   * from `muted` on purpose: ppipac's own mute is the boolean above and the
   * bridge only ever writes this, so a sync from the phone cannot clear a mute
   * set here. `muted` is the effective mute of the two.
   */
  muted_until?: string | null;
  /** Where the chat originated; `local` is a server-local room, `sms` is server-owned. */
  source: ChatSource;
  /** Bridge account that owns the chat; null for legacy, local and SMS chats. */
  account_id?: string | null;
  /** Peer network id when the server exposes it (E.164 phone for SMS chats). */
  remote_id?: string | null;
  /**
   * True when a poll created here is sent to the network as a native poll.
   * The server already applies its account fallback, so clients should trust
   * this instead of re-deriving it from `account_id`. Older servers omit it.
   */
  native_polls?: boolean;
  /** Product state independent of the network. */
  pinned?: boolean;
  labels?: string[];
  draft?: string | null;
  /**
   * When set and in the future, the chat is hidden from the default inbox
   * (`GET /chats`); `include_snoozed=1` and `/bootstrap` still return it.
   */
  snoozed_until?: string | null;
  /**
   * When set, the user left this group (or hid a local room). The server omits
   * left chats from the inbox, bootstrap and `/sync`, and a later bridge event
   * cannot resurrect one. Older servers omit the field.
   */
  left_at?: string | null;
  /**
   * Short preview of the newest message. Deleted messages render as
   * `Message deleted`; media without a caption renders as `Photo`, `Video`,
   * `Audio`, `Document`, or `Sticker`.
   */
  last_message_preview: string | null;
  /** Active pinned messages in this chat, newest first (at most 3). */
  pinned_messages?: PinnedMessageSummary[];
}

/** Result of leaving a group chat; the chat is tombstoned locally. */
export interface LeaveChatResponse {
  ok: true;
  chat_id: string;
}

/**
 * One member of a group chat.
 *
 * `id` is the network id inside that chat (a WhatsApp JID, a Telegram user id).
 * It is what the composer sends back in `mentions`, not a ppipac UUID.
 */
export interface ChatParticipant {
  id: string;
  name: string | null;
  phone_number: string | null;
  /** `null` for a normal member. */
  admin: "admin" | "superadmin" | null;
}

export interface ChatParticipantsResponse {
  participants: ChatParticipant[];
}

export interface ChatsResponse {
  chats: Chat[];
  /** Present when `limit` was supplied and more chats remain. */
  has_more?: boolean;
  /** Opaque cursor to pass as `cursor` with the same filters/limit. */
  next_cursor?: string | null;
}

/** Open (or reuse) a 1:1 ppipac room with another account on this instance. */
export interface OpenDirectChatRequest {
  username: string;
}

/**
 * Body for `POST /chats/direct/from-message`.
 *
 * `message_id` is an incoming message from another member of a group chat in
 * the caller's own vault. The server resolves that sender into a 1:1 direct
 * chat on the same source/account, reusing an existing chat (including LID/PN
 * aliases) or creating one. Only sources with `private_reply: true` (WhatsApp)
 * support this.
 */
export interface OpenDirectChatFromMessageRequest {
  message_id: string;
}

/**
 * One result from `GET /api/v1/directory/search` ("New chat").
 *
 * `action` tells the client what a tap does:
 * - `open`: a local direct chat already exists; open `chat_id` directly.
 * - `create`: call `POST /api/v1/chats/direct/start` with `source`,
 *   `account_id` (when present) and the contact's identifier.
 * - `existing_only`: the source can open an existing chat but cannot create a
 *   new one (for example Facebook Graph, a stored WhatsApp contact with no
 *   connected WhatsApp route, or ambiguous/multiple WhatsApp accounts).
 *
 * Stored WhatsApp contacts carry `account_id` and `action: "create"` only
 * when exactly one WhatsApp route is connected and unambiguous (one bridge
 * account, or the legacy session alone). With no connection, multiple
 * bridge accounts, or bridge + legacy both connected they stay
 * `existing_only` without an `account_id`; existing local chats still merge
 * into an `open` row with `chat_id`.
 *
 * `remote_id` is a send-ready chat target when the source knows one (WhatsApp
 * JID, Discord/Slack DM channel id, Matrix room id, Telegram user id, Meta
 * peer pk with `thread_id` when known, or the SMS E.164 number). `user_id`,
 * `username`, and `phone` are alternative identifiers accepted by direct start.
 */
export interface DirectoryContact {
  source: Source;
  account_id?: string;
  remote_id?: string;
  user_id?: string;
  thread_id?: string;
  title: string;
  username?: string;
  phone?: string;
  avatar_url?: string;
  existing_chat: boolean;
  action: "open" | "create" | "existing_only";
  chat_id?: string;
}

/** Response of `GET /api/v1/directory/search`. */
export interface DirectorySearchResponse {
  status: "ok";
  /** Echo of the trimmed query (`""` for the recent-chats view). */
  query: string;
  /**
   * True when at least one bridge directory call failed or timed out and the
   * response is a partial local/other-bridge result.
   */
  partial: boolean;
  contacts: DirectoryContact[];
}

/** Query parameters for `GET /api/v1/directory/search`. */
export interface DirectorySearchQuery {
  /** Empty/omitted returns recent direct chats only and makes no bridge calls. */
  q?: string;
  source?: Source;
  /** Default 20, clamped to 1..50. */
  limit?: number;
}

/**
 * Body for `POST /api/v1/chats/direct/start`.
 *
 * `source` is required. At least one of `thread_id`, `remote_id`, `user_id`,
 * `username`, or `phone` is required, except for `sms` which requires `phone`
 * only. `phone` cannot be combined with the other identifiers. For non-SMS
 * sources `account_id` may be omitted only when exactly one account exists for
 * the source; otherwise it must identify one of the caller's accounts.
 *
 * `thread_id` is a Meta thread id hint matched against existing local direct
 * chats before any bridge call (together with `remote_id`/`user_id`). It is
 * not forwarded to the bridge on its own; if it matches no chat, another
 * identifier is required.
 */
export interface DirectStartRequest {
  source: Source;
  account_id?: string;
  remote_id?: string;
  user_id?: string;
  thread_id?: string;
  username?: string;
  phone?: string;
  title?: string;
}

/** Response of `POST /api/v1/chats/direct/start`. */
export interface DirectStartResponse {
  status: "ok";
  chat: Chat;
  chat_id: string;
  /** True when this call created the local chat row. */
  created: boolean;
  /**
   * Meta Instagram/Facebook only: the network thread does not exist yet and
   * the first message send will create it. The chat's `remote_id` is the peer
   * pk. Also returned when an existing pending pk chat (still without any
   * message) is reused; omitted once a message exists or the thread is real.
   */
  needs_send?: boolean;
}

/**
 * Body for `POST /chats/read` ("Mark all as read").
 *
 * Omit `source` (or send `{}`) to clear every chat. Unknown sources are
 * rejected, and no read receipt is ever sent to a network.
 */
export interface MarkAllReadRequest {
  source?: Source;
}

/** Chats whose unread counter was cleared by `POST /chats/read`. */
export type MarkAllReadResponse = ChatsResponse;

/** Bootstrap chat entry; `chat` is the public chat shape. */
export interface ChatWithLastMessage {
  chat: Chat;
  last_message: Message | null;
}

/** Lifecycle of a scheduled message. */
export type ScheduledStatus =
  | "pending"
  | "sending"
  | "blocked_locked"
  | "sent"
  | "failed"
  | "canceled";

/**
 * A message queued for later delivery. `text` is decrypted for the owner's
 * authenticated responses; WebSocket events never carry it.
 */
export interface ScheduledMessage {
  id: string;
  chat_id: string;
  text: string | null;
  media_ids: string[];
  reply_to: string | null;
  /** Source group message id for a scheduled native private reply, if any. */
  private_reply_message_id?: string | null;
  thread_id: string | null;
  send_at: string;
  status: ScheduledStatus;
  attempts: number;
  idempotency_key: string | null;
  message_id: string | null;
  last_error: string | null;
  created_at: string;
  sent_at: string | null;
}

export interface ScheduledMessagesResponse {
  scheduled: ScheduledMessage[];
}

/** A reminder about one message; never sends anything by itself. */
export interface Reminder {
  id: string;
  message_id: string;
  chat_id: string;
  note: string | null;
  due_at: string;
  done_at: string | null;
  fired_at: string | null;
  created_at: string;
}

export interface RemindersResponse {
  reminders: Reminder[];
}

/**
 * Internal sync cursor column (`chats.updated_at`, `messages.updated_at`).
 *
 * Not part of the public `Chat` or `Message` payloads. Clients page with the
 * `cursor` fields on `BootstrapResponse` and `SyncResponse` instead.
 */
export type InternalUpdatedAt = string;

/** One-request client bootstrap. `chats` holds at most `chat_limit` entries (default/max 500). */
export interface BootstrapResponse {
  user: User;
  chats: ChatWithLastMessage[];
  contacts: Contact[];
  whatsapp: WhatsAppStatus;
  /** RFC 3339 with milliseconds; pass as `since` to `/sync`. */
  cursor: string;
  server_time: string;
  /** True when more chats exist beyond `chat_limit`; page with `/chats`. */
  has_more?: boolean;
  /** True when more contacts exist beyond `contacts_limit`. */
  contacts_has_more?: boolean;
}

/** Query parameters for `GET /api/v1/bootstrap`. */
export interface BootstrapQuery {
  /** Clamped to 1..500; default 500. */
  chat_limit?: number;
  /** Clamped to 1..5000; default 5000. */
  contacts_limit?: number;
  /**
   * `1` strips provider-specific `raw_metadata` keys from each nested last
   * message, keeping only {@link COMPACT_RAW_METADATA_KEYS} (`null` when none
   * remain), and drops its `reads` and `reactions` (inbox preview fields stay).
   */
  compact?: boolean | 0 | 1 | "0" | "1";
}

/**
 * Delta sync result.
 *
 * Each collection is ordered by `(updated_at, id)` and paginated with an
 * opaque per-stream cursor, so rows sharing a millisecond timestamp cannot
 * stall small limits. A legacy RFC 3339 `since` still uses
 * `updated_at >= since` until rows advance that stream's cursor. Merge
 * idempotently by `id`.
 */
export interface SyncResponse {
  chats: Chat[];
  messages: Message[];
  contacts: Contact[];
  whatsapp: WhatsAppStatus;
  /**
   * Opaque cursor for the next `/sync` page; pass it back as `since`. Also
   * accepts a legacy RFC 3339 timestamp on input.
   */
  cursor: string;
  /** True when any collection was truncated; page with `cursor`. */
  has_more: boolean;
  /**
   * Chats that no longer exist (merged LID aliases, deleted accounts). They
   * cannot be represented as a row update, so clients drop them locally.
   * Absent on older servers.
   */
  deleted_chat_ids?: string[];
}

export interface SyncQuery {
  /** Opaque cursor from the previous response, or an RFC 3339 timestamp. */
  since: string;
  /** Max rows per collection per page; clamped to 1..500 (default 500). */
  limit?: number;
  /**
   * `1` strips provider-specific `raw_metadata` keys, keeping only
   * {@link COMPACT_RAW_METADATA_KEYS}; `raw_metadata` is `null` if none remain.
   */
  compact?: boolean | 0 | 1 | "0" | "1";
  /** `messages=0` returns chats/contacts/deletions only. */
  messages?: boolean | 0 | 1 | "0" | "1";
  /** Comma-separated chat UUIDs (max 100) for targeted sync. */
  chat_ids?: string;
}

/** Query parameters for `GET /api/v1/chats` pagination. */
export interface ChatsQuery {
  source?: string;
  account_id?: string;
  include_snoozed?: boolean | 0 | 1 | "0" | "1";
  /** Clamped to 1..500; omit to keep the legacy full list. */
  limit?: number;
  /** Opaque cursor from a previous `next_cursor`. */
  cursor?: string;
}

export type Direction = "incoming" | "outgoing";

export type MessageKind =
  | "text"
  | "image"
  | "video"
  | "audio"
  | "document"
  | "sticker"
  | "system"
  | "poll"
  | "voice"
  | "call";

/**
 * Lifecycle of a `kind: "call"` message's `raw_metadata.status`.
 * WhatsApp emits `missed`/`declined`/`answered`; Instagram emits `started`
 * and `ended` for its video-call log events alongside the shared states.
 */
export type CallMessageStatus =
  | "started"
  | "answered"
  | "ended"
  | "missed"
  | "declined";

export type MediaKind = "image" | "video" | "audio" | "document" | "sticker";

export type DeliveryStatus =
  | "pending"
  | "sent"
  | "delivered"
  | "read"
  | "failed";

export interface MediaRef {
  id: string;
  kind: MediaKind;
  mime_type: string;
  file_name: string | null;
  size_bytes: number;
  width: number | null;
  height: number | null;
  duration_ms: number | null;
  thumbnail_available: boolean;
  /** Ephemeral media expires from the UI at this time. */
  expires_at?: string | null;
  view_once?: boolean;
  viewed_at?: string | null;
  revealed_at?: string | null;
  ephemeral?: boolean;
  /** True when an audio attachment is a push-to-talk voice note. */
  voice_note?: boolean;
  /** Voice-note peaks, normalized 0-100. */
  waveform?: number[] | null;
  transcription?: string | null;
  /** `none`, `pending`, `ready`, `failed`, or `unavailable`. */
  transcription_status?: string | null;
  /** Detected or configured language hint when ready. */
  transcription_language?: string | null;
  /** Friendly failure code when transcription failed or is unavailable. */
  transcription_error?: string | null;
}

export type TranscriptStatus =
  | "none"
  | "pending"
  | "ready"
  | "failed"
  | "unavailable";

/**
 * Answer of `POST /api/v1/messages/{id}/transcribe` and
 * `GET /api/v1/messages/{id}/transcript`.
 */
export interface TranscriptResponse {
  message_id: string;
  status: TranscriptStatus;
  text?: string | null;
  language?: string | null;
  error?: string | null;
}

export interface Reaction {
  emoji: string;
  sender_id: string;
  timestamp: string;
}

/**
 * One resolved `@` mention stored with a message. `token` is the network
 * user part (`125413296730353` from `125413296730353@lid` or a username) and
 * `name` is the display name known when the message was ingested.
 */
export interface MentionRef {
  token: string;
  name: string;
}

/**
 * Canonical allowlist of `Message.raw_metadata` keys kept by server
 * `compact=1` responses and compact WebSocket events. Provider-specific keys
 * are stripped; if none of these keys remain, `raw_metadata` is `null` (the
 * key is still present). This list is canonical: the server constant in
 * `apps/server/src/models/mod.rs` and the mobile reader whitelist mirror it.
 */
export const COMPACT_RAW_METADATA_KEYS = [
  "transcript",
  "ephemeral",
  "expires_at",
  "disappearing",
  "media_group_id",
  "media_group_role",
  "caption_of",
  "send_error",
  "sms_error",
  "media_unavailable_reason",
  "media_unavailable_size",
  "media_unavailable",
  "forwarded_from",
  "mention_jids",
  "mention_all",
  "mentions",
  "view_once",
  "call",
  "call_id",
  "status",
  "is_video",
  "is_group",
  "caller_phone_number",
  "instagram_post_url",
  "instagram_shortcode",
  "quoted_snapshot",
  "reply_to_remote_id",
] as const;

/**
 * Known keys stored in `Message.raw_metadata`. Unknown keys remain opaque and
 * must be preserved by clients; all fields are optional. Compact responses
 * keep only {@link COMPACT_RAW_METADATA_KEYS}.
 */
export interface MessageRawMetadata {
  [key: string]: unknown;
  /**
   * Groups the two linked rows of a split media+caption send. Present on both
   * the media row and its caption row (Instagram user sessions where
   * `Capabilities.media_captions === false`).
   */
  media_group_id?: string;
  /**
   * `"media"` on the visual row of a split send (has `media`, no caption text);
   * `"caption"` on the linked text row.
   */
  media_group_role?: "media" | "caption";
  /** Local message id of the media row this caption row belongs to. */
  caption_of?: string;
  /**
   * Structured send failure detail. `code` is the bridge error code (or
   * `http_<status>`), `unconfirmed` when the bridge never returned a response
   * for the send, `message` is a short human-readable detail and `at` is an
   * RFC 3339 timestamp. Cleared when an echo/receipt or retry reconciles it.
   */
  send_error?: {
    code: string;
    message: string;
    at: string;
  };
  /** Canonical Instagram post URL when the message is a shared post. */
  instagram_post_url?: string;
  /** Instagram post shortcode for the same post media. */
  instagram_shortcode?: string;
  /** Local id of the message this row was forwarded from. */
  forwarded_from?: string;
  /** Mention JIDs forwarded with a caption send, kept for caption retries. */
  mention_jids?: string[];
  /** Whether the caption send mentioned every group member. */
  mention_all?: boolean;
  /** Call identifier for `kind: "call"` messages (WhatsApp and Instagram). */
  call_id?: string;
  /**
   * Call lifecycle state for `kind: "call"` messages. Instagram emits
   * `started`/`ended` log events; both bridges can report `missed`,
   * `declined` and `answered`.
   */
  status?: CallMessageStatus | (string & {});
  /** True for a video call, false for an audio/voice call. */
  is_video?: boolean;
  /** True when the call happened in a group thread. */
  is_group?: boolean;
  /** E.164 caller number when the bridge knows it (WhatsApp). */
  caller_phone_number?: string;
  /**
   * Bounded snapshot of the quoted message reported by the bridge, kept as a
   * fallback preview when the quoted target row was never stored.
   */
  quoted_snapshot?: QuotedMessageSnapshot;
  /** Network id of the quoted target when its local row was not stored yet. */
  reply_to_remote_id?: string;
}

/** Bridge snapshot of a quoted message (no media bytes, bounded text). */
export interface QuotedMessageSnapshot {
  remote_id?: string;
  sender_remote_id?: string;
  sender_name?: string;
  kind?: MessageKind;
  text_snippet?: string;
  media_kind?: MediaKind;
  media_mime_type?: string;
  view_once?: boolean;
  deleted?: boolean;
  /**
   * True for a native private reply quoting a group message into a DM. The
   * source_* fields identify the group chat/sender/message for the quote card
   * and tap-jump; source_text_snapshot is bounded and redacted for view-once
   * or deleted content.
   */
  private_reply?: boolean;
  source_chat_id?: string;
  source_chat_title?: string;
  source_sender_name?: string;
  source_sender_id?: string;
  source_message_id?: string;
  source_remote_id?: string;
  source_kind?: MessageKind;
  source_text_snapshot?: string;
  source_media_kind?: MediaKind;
  source_view_once?: boolean;
  source_deleted?: boolean;
}

/** Metadata-only media reference on a reply preview; never carries bytes. */
export interface MessageReplyMedia {
  kind: MediaKind;
  mime_type?: string | null;
  width?: number | null;
  height?: number | null;
}

/**
 * Hydrated preview of the message a reply points at. `id` is the local target
 * id when stored, or `null` for a bridge-snapshot-only preview. Deleted targets
 * carry only `id`/`created_at` and `deleted: true`; view-once targets expose
 * only a neutral label and no media.
 */
export interface MessageReplyPreview {
  id: string | null;
  direction?: Direction | null;
  sender_id?: string | null;
  sender_name?: string | null;
  kind?: MessageKind | null;
  /** Bounded text snippet, omitted for deleted content. */
  text?: string | null;
  media?: MessageReplyMedia | null;
  deleted: boolean;
  created_at?: string | null;
  /** True when this quotes a group message as a native private reply in a DM. */
  private_reply?: boolean;
  /** Group chat that contains the quoted source message (tap-jump target). */
  source_chat_id?: string | null;
  source_chat_title?: string | null;
  source_sender_id?: string | null;
  source_sender_name?: string | null;
  /** Local id of the quoted source message in `source_chat_id`. */
  source_message_id?: string | null;
  source_remote_id?: string | null;
  source_kind?: MessageKind | null;
  /** Bounded, redacted source text snapshot. */
  source_text_snapshot?: string | null;
  source_media_kind?: MediaKind | null;
  source_view_once?: boolean;
  source_deleted?: boolean;
}

export interface Message {
  id: string;
  chat_id: string;
  /**
   * Client-generated idempotency key echoed from the send request. Clients
   * use it to reconcile an optimistic bubble with the saved row and the WS
   * echo; absent on messages from bridges or older servers.
   */
  client_id?: string | null;
  sender_id: string;
  /** Display name the bridge reported for this sender, when it did. */
  sender_name?: string | null;
  /** Sender profile photo URL reported by the bridge (Instagram, Messenger). */
  sender_avatar?: string | null;
  direction: Direction;
  kind: MessageKind;
  /** Null when deleted/hidden, or for media-only messages. */
  text: string | null;
  /**
   * Resolved `@` mentions stored with the message: the raw network token and
   * the display name the server knew at ingest. Clients use it to render
   * `@Jakub Sixta` without loading the member list.
   */
  mentions?: MentionRef[] | null;
  media: MediaRef | null;
  timestamp: string;
  edited_at: string | null;
  /** Derived flag: true whenever `deleted_at` is set. */
  deleted: boolean;
  deleted_at: string | null;
  deleted_reason: string | null;
  view_once: boolean;
  viewed_at: string | null;
  reply_to: string | null;
  /**
   * Hydrated preview of the replied-to message (or bridge snapshot fallback),
   * hydrated server-side in bulk so replies to messages outside the loaded page
   * still render. Absent when the message is not a reply or the preview cannot
   * be resolved.
   */
  reply?: MessageReplyPreview | null;
  reactions: Reaction[];
  status: DeliveryStatus;
  /**
   * Derived flag on outgoing bridge rows without a bridge id: true while
   * `pending` (the dispatch never confirmed) or `failed` with
   * `raw_metadata.send_error.code === "unconfirmed"`. Clients should keep the
   * outbox entry and retry the same `client_id`; the server reclaims and
   * resends that row idempotently. Omitted when false.
   */
  dispatch_uncertain?: boolean;
  /**
   * Bridge-specific metadata. Known keys (linked caption rows, send errors,
   * Instagram post links, forwards) are typed on {@link MessageRawMetadata};
   * unknown keys remain opaque. With `compact=1` only
   * {@link COMPACT_RAW_METADATA_KEYS} survive and the field is `null` when
   * none remain.
   */
  raw_metadata: MessageRawMetadata | null;
  /** Set when the owner explicitly reveals deleted or view-once content. */
  revealed_at?: string | null;
  starred?: boolean;
  /** RFC 3339 time this message was pinned, or null when not pinned. */
  pinned_at?: string | null;
  /** RFC 3339 instant the pin expires; null when unpinned. */
  pinned_until?: string | null;
  /** Local user id or network actor id that pinned the message. */
  pinned_by?: string | null;
  /** Poll state when `kind == "poll"`. */
  poll?: Poll | null;
  /** Network thread id (Discord/Slack/Matrix). */
  thread_id?: string | null;
  /** Denormalized source for capability-aware UI. */
  source?: ChatSource;
  /** Bridge account that owns the message; null for legacy rows. */
  account_id?: string | null;
}

export interface PollOption {
  id: string;
  text: string;
}

export interface PollVote {
  option_id: string;
  voter_id: string;
  voter_name?: string | null;
  at: string;
}

export interface PollTotal {
  option_id: string;
  count: number;
}

/**
 * One person's ballot on a native poll, as far as the server could see.
 *
 * `id` is the network id (a WhatsApp JID, not a ppipac user id) and `options`
 * are stable option ids. `name` is the bridge's push name/contact when known,
 * otherwise a name the server resolved; it may be missing for a voter nothing
 * knows. Anonymous polls carry these too: `anonymous` only changes what a UI
 * chooses to show.
 */
export interface PollVoter {
  id: string;
  name?: string | null;
  options: string[];
}

export interface Poll {
  id: string;
  question: string;
  options: PollOption[];
  multiple: boolean;
  anonymous: boolean;
  expires_at: string | null;
  closed: boolean;
  /** True when the network owns the poll; false for local ppipac polls. */
  native: boolean;
  votes: PollVote[];
  /** Who voted for what on a native poll, named when a name is known. */
  voters?: PollVoter[];
  totals: PollTotal[];
  /**
   * True when `totals` only cover votes this device has seen (native
   * WhatsApp): votes cast while the bridge was offline, or before it was
   * linked, are unrecoverable. False or absent means the tally is complete;
   * local polls are always complete.
   *
   * A partial tally with every count at zero is *unknown*, not "no votes": the
   * network's own tally may be anything. Clients must render a dash or
   * "No votes seen on this device" for it and never claim `0 votes`.
   */
  counts_partial?: boolean;
}

export interface PollCreateRequest {
  question: string;
  options: string[];
  multiple: boolean;
  anonymous: boolean;
  expires_at?: string;
}

export interface VoteRequest {
  option_ids: string[];
}

export interface ReactRequest {
  emoji: string;
  remove?: boolean;
}

export type ReactResponse = Message;

export interface MessagePage {
  messages: Message[];
  has_more: boolean;
  /** Pass as `before` for the next page. */
  next_cursor: string | null;
}

export interface SavedMessages {
  messages: Message[];
  has_more: boolean;
  /** Pass as `offset` for the next page. */
  next_offset: number | null;
}

export interface SavedMessagesQuery {
  limit?: number;
  offset?: number;
  include_deleted?: boolean;
  /**
   * `1` strips provider-specific `raw_metadata` keys, keeping only
   * {@link COMPACT_RAW_METADATA_KEYS}; `null` when none remain.
   */
  compact?: boolean | 0 | 1 | "0" | "1";
}

/* ------------------------------------------------------------------------- */
/* Rules engine                                                              */
/* ------------------------------------------------------------------------- */

/** Version of the condition/action JSON stored by the server. */
export const RULES_SCHEMA_VERSION = 1 as const;

export type RuleField =
  | "source"
  | "account_id"
  | "chat_id"
  | "sender"
  | "text"
  | "kind"
  | "has_media"
  | "is_group"
  | "time_window";

export type RuleOperator =
  | "eq"
  | "neq"
  | "contains"
  | "prefix"
  | "in"
  | "gt"
  | "lt";

/** One condition row. `value` must match the field/operator pair. */
export interface RuleCondition {
  field: RuleField;
  op: RuleOperator;
  value: string | boolean | string[] | boolean[];
}

/**
 * A condition group. Exactly one of `all` / `any` is present. `not` negates a
 * nested group.
 */
export interface RuleConditionGroup {
  version?: typeof RULES_SCHEMA_VERSION;
  all?: RuleCondition[];
  any?: RuleCondition[];
  not?: RuleConditionGroup;
}

export type RuleAction =
  | { type: "add_label"; label: string }
  | { type: "remove_label"; label: string }
  | { type: "archive" }
  | { type: "mute" }
  | { type: "pin" }
  | { type: "star" }
  | { type: "mark_read" }
  | { type: "forward"; chat_id: string }
  | { type: "webhook"; url: string; secret: string }
  | { type: "supersede"; label: string };

export interface RuleActionSet {
  version?: typeof RULES_SCHEMA_VERSION;
  actions: RuleAction[];
}

export interface Rule {
  id: string;
  name: string;
  enabled: boolean;
  position: number;
  conditions: RuleConditionGroup;
  actions: RuleActionSet;
  created_at: string;
  updated_at: string;
}

export interface RulesResponse {
  rules: Rule[];
}

export interface RuleInput {
  name: string;
  enabled?: boolean;
  position?: number;
  conditions: RuleConditionGroup;
  actions: RuleActionSet;
}

export interface RulePatch {
  name?: string;
  enabled?: boolean;
  position?: number;
  conditions?: RuleConditionGroup;
  actions?: RuleActionSet;
}

export interface EnableRuleRequest {
  enabled: boolean;
}

export interface ReorderRulesRequest {
  ids: string[];
}

export interface RulePreviewRequest {
  conditions: RuleConditionGroup;
  actions?: RuleActionSet;
  /** Defaults to 50; the server caps it at 200. */
  limit?: number;
}

export interface RulePreviewSample {
  message_id: string;
  chat_id: string;
  chat_title: string;
  sender: string;
  preview: string;
  timestamp: string;
  /** Audit descriptions such as `add_label:Finance`. */
  actions: string[];
}

export interface RulePreviewResponse {
  sampled: number;
  matched: number;
  samples: RulePreviewSample[];
}

export interface RuleRun {
  id: string;
  rule_id: string;
  message_id: string;
  matched: boolean;
  /** Audit descriptions only; never message text. */
  actions: string[];
  /** Stable action failure code, if any. */
  error: string | null;
  at: string;
}

export interface RuleRunsResponse {
  runs: RuleRun[];
}

interface MessageCreateBase {
  /**
   * Optional client-generated idempotency key. Retrying a send with the same
   * key returns the original message instead of creating a duplicate; the
   * server echoes it on the response and the `message.new` broadcast.
   */
  client_id?: string;
  /** Id of a message in the same chat to quote. */
  reply_to?: string;
  /**
   * Id of a group message in another group chat to quote natively as a
   * private reply in this direct chat. Mutually exclusive with `reply_to`.
   * WhatsApp only; other sources reject with 409 `private_reply_unsupported`
   * so clients fall back to a plain text quote prefix.
   */
  private_reply_message_id?: string;
  view_once?: boolean;
  /**
   * Network ids (`ChatParticipant.id`) the text mentions. The server rewrites
   * `@Name` into the token each network understands.
   */
  mentions?: string[];
  /**
   * Mention every member of a WhatsApp group. The server resolves the member
   * list and sends the mention ids; the text may also contain a literal `@all`.
   * Only supported in WhatsApp groups.
   */
  mention_all?: boolean;
}

export type MessageCreate = MessageCreateBase &
  (
    | { text: string; media_ids?: string[] }
    | { text?: string; media_ids: string[] }
  );

export interface MessagePatch {
  text: string;
}

export interface ViewedResponse {
  viewed: true;
}

export type MessageListQuery = {
  before?: string;
  limit?: number;
  include_deleted?: "1";
  thread_id?: string;
  /**
   * `1` strips provider-specific `raw_metadata` keys, keeping only
   * {@link COMPACT_RAW_METADATA_KEYS}; `null` when none remain.
   */
  compact?: boolean | 0 | 1 | "0" | "1";
};

/** Chat metadata attached to search results so they render without a chat list. */
export interface SearchChatRef {
  id: string;
  title: string;
  kind: ChatKind;
  source: ChatSource | (string & {});
  account_id: string | null;
}

/** Which chat or contact field matched a chat search hit. */
export type SearchChatHitField =
  | "title"
  | "contact_name"
  | "nickname"
  | "username"
  | "phone"
  | "participant"
  | "alias";

/** A chat/contact identity hit, shown ahead of message results. */
export interface SearchChatHit {
  chat_id: string;
  title: string;
  source: ChatSource | (string & {});
  account_id: string | null;
  matched_field: SearchChatHitField;
  /** The matched value when it adds context beyond the title. */
  subtitle: string | null;
}

/**
 * Search response. `messages` is the backwards-compatible list; `snippets`
 * are keyed by message id and `chat_refs` holds chat metadata keyed by chat
 * id. `snippets` contain `\u0001`/`\u0002` markers around the match, not HTML.
 * `chats` lists chat/contact identity hits on the first page.
 */
export interface SearchResponse {
  messages: Message[];
  snippets: Record<string, string>;
  chats: SearchChatHit[];
  chat_refs: Record<string, SearchChatRef>;
  mode: "index" | "scan";
  indexed_messages: number;
  has_more: boolean;
  next_offset: number | null;
}

export interface SearchQuery {
  q: string;
  source?: string;
  account_id?: string;
  chat_id?: string;
  kind?: MessageKind;
  has_media?: boolean;
  starred?: boolean;
  is_group?: boolean;
  /** RFC 3339 timestamp or epoch milliseconds. */
  since?: string | number;
  /** RFC 3339 timestamp or epoch milliseconds. */
  until?: string | number;
  limit?: number;
  offset?: number;
  include_deleted?: boolean;
  /**
   * `1` strips provider-specific `raw_metadata` keys, keeping only
   * {@link COMPACT_RAW_METADATA_KEYS}; `null` when none remain.
   */
  compact?: boolean | 0 | 1 | "0" | "1";
}

/** A message plus its nearest neighbours in the same chat. */
export interface MessageContext {
  message: Message;
  /** Oldest first. */
  before: Message[];
  /** Oldest first. */
  after: Message[];
  has_more_before: boolean;
  has_more_after: boolean;
}

/* ------------------------------------------------------------------------- */
/* Chat media tab                                                            */
/* ------------------------------------------------------------------------- */

/** The kinds a chat's media tab can filter on. `all` is the unfiltered view. */
export type ChatMediaItemKind =
  | "photo"
  | "video"
  | "sticker"
  | "link"
  | "file"
  | "audio";

export type ChatMediaFilter = "all" | ChatMediaItemKind;

/**
 * One row in a chat's media tab: a media attachment (photo, video, sticker,
 * audio or file) or a URL extracted from a text message. Media items carry the
 * media metadata needed to render a thumbnail or download the bytes; link
 * items carry the extracted URL, its host label and the source message text.
 */
export interface ChatMediaItem {
  message_id: string;
  kind: ChatMediaItemKind;
  sender_id: string;
  sender_name: string | null;
  timestamp: string;
  media_id: string | null;
  media_kind: MediaKind | null;
  mime_type: string | null;
  file_name: string | null;
  size_bytes: number | null;
  duration_ms: number | null;
  thumbnail_available: boolean;
  /** Full message text; for links this is the message the URL came from. */
  text: string | null;
  /** Link item only: the extracted http(s) URL. */
  url: string | null;
  /** Link item only: the URL host, used as the row label. */
  label: string | null;
}

/** Whole-chat item counts per filter; independent of the current page. */
export interface ChatMediaCounts {
  all: number;
  photo: number;
  video: number;
  sticker: number;
  link: number;
  file: number;
  audio: number;
}

export interface ChatMediaPage {
  items: ChatMediaItem[];
  has_more: boolean;
  /** Opaque cursor to pass as `before` for the next page. */
  next_cursor: string | null;
  counts: ChatMediaCounts;
}

/**
 * Authenticated playback query for media byte routes. `w` on the thumbnail
 * route is one of 128/256/512 (default 512).
 */
export interface ThumbnailQuery {
  w?: 128 | 256 | 512;
}

/** Authenticated group-sender avatar route (`s` is 64/128/256). */
export interface SenderAvatarQuery {
  s?: 64 | 128 | 256;
  refresh?: boolean | 0 | 1 | "0" | "1";
}

export interface ChatMediaQuery {
  kind?: ChatMediaFilter;
  /** Cursor from a previous page, a message id, or a timestamp. */
  before?: string;
  limit?: number;
}

/* ------------------------------------------------------------------------- */
/* Media                                                                     */
/* ------------------------------------------------------------------------- */

export interface MediaResponse {
  media: MediaRef;
}

/* ------------------------------------------------------------------------- */
/* Link previews and Instagram browsing                                      */
/* ------------------------------------------------------------------------- */

export type LinkPreviewKind = "website" | "video" | "image" | "article";

export interface LinkPreview {
  url: string;
  final_url: string;
  title: string | null;
  description: string | null;
  site_name: string | null;
  image_url: string | null;
  favicon_url: string | null;
  kind: LinkPreviewKind;
}

export interface InstagramAuthor {
  /** Instagram user pk as a decimal string. */
  pk: string;
  username: string;
  full_name: string;
  avatar_url: string | null;
}

export interface InstagramFeedMedia {
  id: string;
  kind: string;
  url: string;
  width: number;
  height: number;
  video_url: string | null;
  duration_ms: number | null;
}

export interface InstagramFeedItem {
  id: string;
  kind: string;
  caption: string | null;
  author: InstagramAuthor;
  taken_at: number;
  like_count: number | null;
  comment_count: number | null;
  media: InstagramFeedMedia[];
}

export interface InstagramFeedPage {
  items: InstagramFeedItem[];
  next_cursor: string | null;
}

export interface InstagramPostMedia {
  type: "image" | "video";
  url: string;
  thumbnail_url?: string | null;
  width: number;
  height: number;
  duration_ms?: number | null;
}

export interface InstagramReelItem {
  id: string;
  /** `reel` for video posts/reels, `post` for photos and carousels. */
  kind?: "post" | "reel";
  shortcode?: string;
  media_id?: string;
  caption: string | null;
  author: InstagramAuthor;
  taken_at: number;
  /** Null when Instagram did not report a believable view count. */
  play_count: number | null;
  like_count: number | null;
  comment_count: number | null;
  /** First video URL (or `""` for a photo-only post). */
  video_url: string;
  thumbnail_url: string | null;
  width: number;
  height: number;
  duration_ms: number;
  /** Ordered photos/videos of a post or carousel. */
  media?: InstagramPostMedia[];
}

export interface InstagramReelsPage {
  items: InstagramReelItem[];
  next_cursor: string | null;
}

export type InstagramStoryMediaType = "image" | "video";

export interface InstagramStoryItem {
  /** Full Instagram story id (`pk_owner`) when present, otherwise the pk. */
  id: string;
  /** Numeric story media pk as a decimal string. */
  pk: string;
  media_type: InstagramStoryMediaType;
  /** Direct CDN URL (https only). */
  url: string;
  /** Poster frame for videos; null for images. */
  thumbnail_url: string | null;
  width: number;
  height: number;
  duration_ms: number | null;
  /** Unix timestamp in seconds. */
  taken_at: number;
  /** Unix timestamp in seconds when the story expires. */
  expiring_at: number | null;
  has_audio: boolean;
}

export interface InstagramStoryTrayItem {
  user: InstagramAuthor;
  /** Unix timestamp in seconds of the newest story item. */
  latest_taken_at: number;
  /** Unix timestamp in seconds when the reel expires. */
  expiring_at: number | null;
  media_count: number;
  /** Numeric `seen` state from Instagram (`reel.seen`). */
  seen_count: number;
  items: InstagramStoryItem[];
}

/** Response of `GET /api/v1/accounts/{id}/instagram/stories` (tray). */
export interface InstagramStoriesPage {
  status: "ok";
  tray: InstagramStoryTrayItem[];
  fetched_at: string;
}

/**
 * Response of `GET /api/v1/accounts/{id}/instagram/stories?user_pk=...`
 * (one user's active story reel).
 */
export interface InstagramUserStoryPage {
  status: "ok";
  reel: InstagramStoryTrayItem;
  fetched_at: string;
}

/** A single resolved Instagram media item; `items` has exactly one entry. */
export interface InstagramMediaResponse {
  items: InstagramReelItem[];
}

/** Body for `POST /api/v1/accounts/{id}/instagram/media/like`. */
export interface InstagramMediaLikeRequest {
  /** Media pk, full `pk_authorid` id, or URL shortcode; trimmed, 1..256 chars. */
  media_id: string;
  /** Defaults to true (like); false unlikes. */
  liked?: boolean;
}

/** Response of `POST /api/v1/accounts/{id}/instagram/media/like`. */
export interface InstagramMediaLikeResponse {
  status: "ok";
  /** Canonical numeric media pk resolved by the bridge. */
  media_id: string;
  liked: boolean;
}

/** One Instagram comment or reply. */
export interface InstagramComment {
  id: string;
  author: InstagramAuthor;
  text: string;
  /** GIF attached to the comment, proxied URL; omitted for text-only comments. */
  gif_url?: string | null;
  /** Unix timestamp in seconds. */
  created_at: number;
  like_count: number | null;
  reply_count: number;
  /** Comment this one replies to; null for top-level comments. */
  parent_id: string | null;
}

/** Response of `GET /api/v1/accounts/{id}/instagram/media/comments/replies`. */
export interface InstagramCommentRepliesPage {
  items: InstagramComment[];
  /** Opaque; pass back unchanged. */
  next_cursor: string | null;
}

/** Response of `GET /api/v1/accounts/{id}/instagram/media/comments`. */
export interface InstagramCommentsPage extends InstagramCommentRepliesPage {
  comment_count: number | null;
}

/** Body for `POST /api/v1/accounts/{id}/instagram/media/comments`. */
export interface InstagramCommentRequest {
  media_id: string;
  /** Trimmed, 1..2200 characters. */
  text: string;
  reply_to_comment_id?: string;
}

/** Response of `POST /api/v1/accounts/{id}/instagram/media/comments`. */
export interface InstagramCommentResponse {
  comment: InstagramComment;
}

/** Body for `POST /api/v1/accounts/{id}/instagram/media/seen`. */
export interface InstagramMediaSeenRequest {
  /** 1..50 media ids. */
  media_ids: string[];
}

/** Response of `POST /api/v1/accounts/{id}/instagram/media/seen`. */
export interface InstagramMediaSeenResponse {
  ok: true;
}

/** Body for `POST /api/v1/accounts/{id}/instagram/media/save`. */
export interface InstagramMediaSaveRequest {
  /** Media pk, full `pk_authorid` id, or URL shortcode; trimmed, 1..256 chars. */
  media_id: string;
  /** Defaults to true (save); false unsaves. */
  saved?: boolean;
}

/** Response of `POST /api/v1/accounts/{id}/instagram/media/save`. */
export interface InstagramMediaSaveResponse {
  status: "ok";
  saved: boolean;
}

/**
 * Response of `GET /api/v1/tiktok/oembed?url=...`. Undefined optional fields
 * are omitted by the server.
 */
export interface TiktokOEmbedResponse {
  status: "ok";
  /** Normalized validated TikTok video URL (query kept, fragment stripped). */
  url: string;
  title: string;
  author_name?: string;
  author_url?: string;
  thumbnail_url?: string;
  width?: number;
  height?: number;
  html?: string;
}

/* ------------------------------------------------------------------------- */
/* WhatsApp                                                                  */
/* ------------------------------------------------------------------------- */

export type WhatsAppConnectionState =
  | "disconnected"
  | "reconnecting"
  | "pairing"
  | "connected"
  | "error";

export interface WhatsAppStatus {
  state: WhatsAppConnectionState;
  connected: boolean;
  /** E.164 phone number once paired. */
  phone_number: string | null;
  last_error: string | null;
  /**
   * Stable reason for `last_error` when the bridge names one, so a screen can
   * map the failure to its own copy. Persisted for reloads; `logged_out` marks
   * an explicit unlink.
   */
  last_error_code?: string | null;
  /** Monotonic bridge status sequence used to discard out-of-order events. */
  sequence?: number;
  updated_at: string;
}

/** Recoverable per-user WhatsApp pairing lifecycle. */
export type WhatsAppPairingPhase =
  | "idle"
  | "starting"
  | "code_ready"
  | "qr"
  | "linked"
  | "expired"
  | "failed"
  | "abandoned"
  | "unavailable";

/**
 * Current pairing state/code for the authenticated user, returned by
 * `GET /api/v1/whatsapp/pairing` and replayed after `ready` on the WebSocket.
 * `code` is only present while `phase === "code_ready"` and `expires_at` is in
 * the future; it is never logged.
 */
export interface WhatsAppPairing {
  phase: WhatsAppPairingPhase;
  /** True while an attempt can still complete without starting over. */
  active: boolean;
  code: string | null;
  phone_number: string | null;
  expires_at: string | null;
  /** Whether a fresh attempt may be requested now. */
  retryable: boolean;
  error: string | null;
  /** Stable machine reason (`pairing_expired`, `pairing_timeout`, `already_linked`, `unsupported`, …). */
  error_code: string | null;
  device_name: string | null;
  linked_device_name: string | null;
  updated_at: string;
}

/** Response of `POST /api/v1/whatsapp/session`, `/pairing/refresh`, and `/whatsapp/stop`. */
export interface WhatsAppSessionResponse {
  status: WhatsAppStatus;
  pairing: WhatsAppPairing;
}

export interface Contact {
  /** WhatsApp JID or equivalent stable contact id. */
  id: string;
  name: string | null;
  /** Optional owner-set nickname, preserved across contact syncs. */
  nickname: string | null;
  phone_number: string | null;
  avatar_url: string | null;
  /** Known LID/PN aliases from `chat_aliases`; lets clients resolve raw LID senders. */
  alias_ids: string[];
}

export interface ContactNicknameUpdate {
  /** A trimmed nickname, or null/empty to clear it. */
  nickname: string | null;
}

export interface ContactNicknameResponse {
  contact: Contact;
}

export interface WhatsAppContactsResponse {
  contacts: Contact[];
}

/* ------------------------------------------------------------------------- */
/* Backup                                                                    */
/* ------------------------------------------------------------------------- */

/**
 * Per-user encrypted Google Drive vault backup status.
 *
 * `GET /api/v1/backup/drive/status`, `POST /api/v1/backup/drive/disconnect`,
 * `POST /api/v1/backup/drive/run` (202), and
 * `PATCH /api/v1/backup/drive/settings`. Encrypted vaults only.
 */
export interface DriveBackupStatus {
  /** True when the server has Google OAuth configured. */
  configured: boolean;
  /** True when this user has a stored, valid Drive refresh token. */
  connected: boolean;
  google_email: string | null;
  folder_id: string | null;
  last_backup_at: string | null;
  last_attempt_at: string | null;
  /** Stable error code from the last attempt, e.g. `reconnect_required`. */
  last_error_code: string | null;
  backup_count: number;
  last_backup_size: number | null;
  auto_enabled: boolean;
  include_media: boolean;
  retention_keep: number;
  /** True when local vault changes have not been backed up yet. */
  dirty: boolean;
}

/**
 * Body for `POST /api/v1/backup/drive/connect`. `return_to` is optional and
 * must be either the absolute settings URL `{PUBLIC_URL}/app/settings` or the
 * deep link `ppipac://settings` (relative paths are rejected); invalid values
 * return `400 invalid_return_to`. Omit it to return to the web settings page.
 */
export interface DriveConnectRequest {
  return_to?: string;
}

/**
 * Response of `POST /api/v1/backup/drive/connect`: Google OAuth URL to open.
 * Errors: `503 drive_not_configured`.
 */
export interface DriveConnectResponse {
  auth_url: string;
}

/** One encrypted vault backup file stored in the user's Drive folder. */
export interface DriveBackupFile {
  /** Google Drive file id. */
  id: string;
  name: string;
  size: number;
  sha256: string | null;
  created_at: string;
}

/**
 * Response of `GET /api/v1/backup/drive/backups`.
 * Errors: `502 drive_unavailable`, `503 drive_not_configured`.
 */
export interface DriveBackupList {
  backups: DriveBackupFile[];
}

/**
 * Body for `PATCH /api/v1/backup/drive/settings`. Omitted fields keep their
 * value; `retention_keep` is clamped/validated to 1..100.
 * Errors: `400`, `409 drive_not_connected`, `503 drive_not_configured`.
 */
export interface DriveSettingsPatch {
  auto_enabled?: boolean;
  include_media?: boolean;
  retention_keep?: number;
}

/** One legacy server-hosted message database snapshot. */
export interface ServerBackupFile {
  /** Exact legacy name, `messages.db.bak-<ms>`. */
  name: string;
  size_bytes: number;
  /** RFC 3339 modification time. */
  modified_at: string;
}

/**
 * Response of `GET /api/v1/backup/server/status`.
 *
 * Legacy server snapshots must be moved to Google Drive or explicitly deleted;
 * no new server-side snapshots are created. `vault_locked` reports why
 * `can_move` is false.
 */
export interface ServerBackupStatus {
  pending: boolean;
  files: ServerBackupFile[];
  total_bytes: number;
  drive_configured: boolean;
  drive_connected: boolean;
  /** True when configured, connected, encrypted and unlocked. */
  can_move: boolean;
  vault_locked?: boolean;
}

/**
 * Response of `POST /api/v1/backup/server/move`.
 * Errors: `409 vault_locked`, `409 drive_not_configured`,
 * `409 drive_not_connected`, `409 no_pending_backup`,
 * `502 upload_failed`, `502 verify_failed`.
 * Server snapshots are deleted only after a fresh Drive archive is verified.
 */
export interface ServerBackupMoveResult {
  moved_files: number;
  bytes: number;
  drive_backup_id?: string;
}

/**
 * Body for `POST /api/v1/backup/server/delete`; `confirm` must be `true`.
 * Errors: `400 confirm_required`.
 */
export interface ServerBackupDeleteRequest {
  confirm: boolean;
}

/**
 * Response of `POST /api/v1/backup/server/delete`.
 */
export interface ServerBackupDeleteResult {
  deleted_files: number;
  bytes: number;
}

/* ------------------------------------------------------------------------- */
/* WebSocket events                                                          */
/* ------------------------------------------------------------------------- */

export const WS_EVENT_TYPES = [
  "ready",
  "message.new",
  "message.updated",
  "message.deleted",
  "chat.updated",
  "chat.deleted",
  "contact.updated",
  "account.updated",
  "connection",
  "poll.updated",
  "receipt",
  "presence",
  "typing",
  "whatsapp.qr",
  "whatsapp.pairing_code",
  "whatsapp.pairing_state",
  "whatsapp.status",
  "vault.locked",
  "vault.unlocked",
  "scheduled.updated",
  "reminder.due",
  "user.updated",
  "error",
] as const;

export type WsEventType = (typeof WS_EVENT_TYPES)[number];

export interface ReadyEvent {
  type: "ready";
  data: {
    version: string;
    protocol: typeof WS_PROTOCOL_VERSION;
    user_id?: string | null;
  };
}

export interface MessageNewEvent {
  type: "message.new";
  data: { message: Message };
}

export interface MessageUpdatedEvent {
  type: "message.updated";
  data: { message: Message };
}

export interface MessageDeletedEvent {
  type: "message.deleted";
  data: {
    message_id: string;
    chat_id: string;
    deleted_at: string;
    deleted_reason: string | null;
  };
}

export interface ChatUpdatedEvent {
  type: "chat.updated";
  data: { chat: Chat };
}

export interface ContactUpdatedEvent {
  type: "contact.updated";
  data: { contact: Contact };
}

export interface ChatDeletedEvent {
  type: "chat.deleted";
  data: {
    chat_id: string;
    /**
     * The surviving chat when `chat_id` was merged into another (LID alias),
     * so an open client can move to it instead of falling back to the inbox.
     */
    canonical_chat_id?: string;
  };
}

export interface AccountUpdatedEvent {
  type: "account.updated";
  /** Newer servers send `account`; tolerant fields cover older deliveries. */
  data: {
    account?: BridgeAccount;
    account_id?: string;
    source?: Source;
    status?: AccountStatus;
    last_error?: string | null;
    last_error_code?: string | null;
    display_name?: string;
  };
}

export interface ConnectionEvent {
  type: "connection";
  data: {
    account_id?: string;
    source?: Source;
    status?: AccountStatus;
    connected?: boolean;
    last_error?: string | null;
    last_error_code?: string | null;
    remote_account_id?: string | null;
    qr?: string | null;
    expires_at?: string | null;
  };
}

export interface PollUpdatedEvent {
  type: "poll.updated";
  data: {
    message?: Message;
    chat_id?: string;
    message_id?: string;
    poll?: Poll;
  };
}

export interface ReceiptReaderNotice {
  message_id: string;
  remote_id: string;
  name?: string | null;
  read_at: string;
}

export interface ReceiptEvent {
  type: "receipt";
  data: {
    chat_id: string;
    message_ids: string[];
    status: "sent" | "delivered" | "read" | "failed";
    timestamp: string;
    /**
     * Per-reader identities for group read receipts. Older servers omit it.
     * A group may include readers here while `status` stays `"delivered"`
     * because not every participant has read the message yet.
     */
    reads?: ReceiptReaderNotice[];
  };
}

export interface PresenceEvent {
  type: "presence";
  data: {
    chat_id: string;
    user_id: string;
    status: "online" | "offline";
    timestamp: string;
  };
}

export interface TypingEvent {
  type: "typing";
  data: {
    chat_id: string;
    user_id: string;
    is_typing: boolean;
    timestamp: string;
  };
}

export interface WhatsAppQrEvent {
  type: "whatsapp.qr";
  data: {
    /** Raw pairing payload; render as a QR code client-side. */
    qr: string;
    expires_at: string;
  };
}

export interface WhatsAppStatusEvent {
  type: "whatsapp.status";
  data: WhatsAppStatus;
}

/** Short-lived pairing code for "Link with phone number". */
export interface WhatsAppPairingCodeEvent {
  type: "whatsapp.pairing_code";
  data: {
    code: string;
    phone_number: string;
    expires_at: string;
    phase?: WhatsAppPairingPhase;
    retryable?: boolean;
    device_name?: string | null;
    linked_device_name?: string | null;
  };
}

/** Current pairing state change or replay after WebSocket connect. */
export interface WhatsAppPairingStateEvent {
  type: "whatsapp.pairing_state";
  data: WhatsAppPairing;
}

export interface VaultLockedEvent {
  type: "vault.locked";
  data: Record<string, never>;
}

export interface VaultUnlockedEvent {
  type: "vault.unlocked";
  data: Record<string, never>;
}

/** Queue state changed. No message text or notes are ever included. */
export interface ScheduledUpdatedEvent {
  type: "scheduled.updated";
  data: {
    id: string;
    status: ScheduledStatus;
    send_at: string;
    last_error: string | null;
    message_id?: string | null;
  };
}

/** A reminder became due. The client shows a notice; nothing is sent. */
export interface ReminderDueEvent {
  type: "reminder.due";
  data: {
    id: string;
    message_id: string;
    chat_id: string;
    due_at: string;
  };
}

/**
 * Someone changed their display name. Sent to that user's own sessions and to
 * people who share a ppipac chat with them.
 */
export interface UserUpdatedEvent {
  type: "user.updated";
  data: {
    user_id: string;
    username: string;
    display_name: string | null;
  };
}

export interface WsErrorEvent {
  type: "error";
  data: {
    code: string;
    message: string;
    request_id: string | null;
  };
}

export type WsEvent =
  | ReadyEvent
  | MessageNewEvent
  | MessageUpdatedEvent
  | MessageDeletedEvent
  | ChatUpdatedEvent
  | ChatDeletedEvent
  | ContactUpdatedEvent
  | AccountUpdatedEvent
  | ConnectionEvent
  | PollUpdatedEvent
  | ReceiptEvent
  | PresenceEvent
  | TypingEvent
  | WhatsAppQrEvent
  | WhatsAppPairingCodeEvent
  | WhatsAppPairingStateEvent
  | WhatsAppStatusEvent
  | VaultLockedEvent
  | VaultUnlockedEvent
  | ScheduledUpdatedEvent
  | ReminderDueEvent
  | UserUpdatedEvent
  | WsErrorEvent;

/** Client-to-server WebSocket frame in the phase 0 protocol. */
export type WsClientEvent = { type: "ping" } | { type: "pong" };

export function isWsEventType(value: string): value is WsEventType {
  return (WS_EVENT_TYPES as readonly string[]).includes(value);
}
