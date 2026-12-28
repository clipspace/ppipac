export {
  ApiClient,
  ApiError,
  isApiError,
  serializeQuery,
} from "./api.js";
export type {
  ApiClientOptions,
  QueryParams,
  QueryValue,
  RequestOptions,
  UploadOptions,
} from "./api.js";

export {
  HEARTBEAT_INTERVAL_MS,
  RECONNECT_MAX_MS,
  RECONNECT_MIN_MS,
  RealtimeClient,
  deriveWebSocketUrl,
  nextReconnectDelay,
} from "./realtime.js";
export type {
  RealtimeEvent,
  RealtimeOptions,
  RealtimeStatus,
} from "./realtime.js";

export {
  DEFAULT_KDF,
  DEK_BYTES,
  NONCE_BYTES,
  PIN_MIN_LENGTH,
  QUICK_PIN_MIN_LENGTH,
  QUICK_WRAP_VERSION,
  SALT_BYTES,
  TAG_BYTES,
  VaultUnlockError,
  base64ToBytes,
  bytesToBase64,
  computeVerifier,
  constantTimeEqual,
  createVault,
  kdfNeedsRefresh,
  pinMeetsMinimum,
  pinStrength,
  changeVaultSecret,
  rewrapVault,
  unlockVault,
  vaultAad,
  vaultKekSource,
  verifyDek,
  verifierMessage,
  wrapDekForPin,
  unwrapDekWithPin,
  zeroize,
} from "./vault.js";
export type {
  CreatedVault,
  KdfCost,
  LocalKeyWrap,
  PinStrength,
  VaultUnlockErrorCode,
} from "./vault.js";

export { applyMessagePatch, mergeById } from "./sync.js";
