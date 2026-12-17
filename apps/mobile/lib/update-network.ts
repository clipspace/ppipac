/**
 * Wi-Fi-only update rules, kept pure so they can be tested in Node without
 * `expo-network` or React Native.
 *
 * Jachym's rule: updates (the APK and the JavaScript bundle) download only on
 * Wi-Fi/ethernet. Automatic checks and the 15-minute background task stay quiet
 * on mobile data and wait for Wi-Fi; a manual check in Settings may still ask
 * once and, if the person confirms, download on the current connection.
 *
 * `offline` is never overridden: a manual override skips the Wi-Fi preference,
 * not the need for a connection.
 */

export type UpdateNetwork =
  | "wifi"
  | "ethernet"
  | "cellular"
  | "vpn"
  | "bluetooth"
  | "other"
  | "offline"
  | "unknown";

/** The shape `expo-network` returns (and what a test can build by hand). */
export interface UpdateNetworkState {
  type?: string | null;
  isConnected?: boolean | null;
  isInternetReachable?: boolean | null;
}

/**
 * Translate an `expo-network` snapshot into the small set of states the
 * updater cares about. Anything unrecognised is `unknown`, never `wifi`.
 */
export function normalizeUpdateNetwork(
  state: UpdateNetworkState | null | undefined,
): UpdateNetwork {
  if (!state) return "unknown";
  if (state.isConnected === false || state.isInternetReachable === false) {
    return "offline";
  }
  const raw =
    typeof state.type === "string" ? state.type.trim().toUpperCase() : "";
  switch (raw) {
    case "WIFI":
      return "wifi";
    case "ETHERNET":
      return "ethernet";
    case "CELLULAR":
      return "cellular";
    case "VPN":
      return "vpn";
    case "BLUETOOTH":
      return "bluetooth";
    case "OTHER":
    case "WIMAX":
      return "other";
    case "NONE":
      return "offline";
    case "":
    case "UNKNOWN":
    default:
      return "unknown";
  }
}

/** Wi-Fi and wired ethernet are the only connections that download automatically. */
export function isAllowedUpdateNetwork(network: UpdateNetwork): boolean {
  return network === "wifi" || network === "ethernet";
}

/** Connections that are definitely metered / not free for a large update. */
export function isMeteredUpdateNetwork(network: UpdateNetwork): boolean {
  return (
    network === "cellular" ||
    network === "vpn" ||
    network === "bluetooth" ||
    network === "other"
  );
}

/**
 * - `allow`: download now (Wi-Fi/ethernet, or a confirmed manual override).
 * - `confirm`: a manual check on a non-Wi-Fi, non-offline connection may ask.
 * - `block`: stay quiet / do not download.
 */
export type UpdateDownloadDecision = "allow" | "confirm" | "block";

export function decideUpdateDownload(
  network: UpdateNetwork,
  options: { manual?: boolean; manualOverride?: boolean } = {},
): UpdateDownloadDecision {
  if (isAllowedUpdateNetwork(network)) return "allow";
  if (network === "offline") return "block";
  if (options.manualOverride) return "allow";
  if (options.manual) return "confirm";
  return "block";
}

/**
 * Whether an update may download on the current connection. Automatic paths
 * call this without an override; a manual Settings check passes the person's
 * confirmation as `manualOverride`.
 */
export function canDownloadOnCurrentNetwork(
  network: UpdateNetwork,
  options: { manualOverride?: boolean } = {},
): boolean {
  return (
    decideUpdateDownload(network, {
      manual: true,
      manualOverride: options.manualOverride,
    }) === "allow"
  );
}

export const UPDATE_WIFI_ONLY_COPY =
  "Updates download on Wi-Fi only. Automatic checks wait for Wi-Fi.";

export const UPDATE_WIFI_DECLINED_COPY =
  "Updates download on Wi-Fi only. Nothing was downloaded.";

export const UPDATE_MOBILE_DATA_PROMPT =
  "Updates download on Wi-Fi only — update now on mobile data?";

export const UPDATE_UNKNOWN_NETWORK_PROMPT =
  "Updates download on Wi-Fi only — download now on this connection?";

export function updateNetworkPrompt(network: UpdateNetwork): string {
  return network === "cellular"
    ? UPDATE_MOBILE_DATA_PROMPT
    : UPDATE_UNKNOWN_NETWORK_PROMPT;
}

export function isUpdateWiFiNotice(text: string | null | undefined): boolean {
  return text === UPDATE_WIFI_ONLY_COPY || text === UPDATE_WIFI_DECLINED_COPY;
}
