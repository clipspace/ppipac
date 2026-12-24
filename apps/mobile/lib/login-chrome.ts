/**
 * Shared chrome visibility rules for the fullscreen sign-in WebView sheets
 * (Slack, Discord). The header and hint block above the WebView can be hidden
 * so the provider's own page fills the sheet; the floating controls keep
 * cancel, manual fallback and restore reachable without remounting the browser.
 */

export type LoginChromePhase = "workspace" | "signingIn" | "detected";

/** Whether the header and notes above the WebView are shown. */
export function loginChromeVisible(chromeHidden: boolean): boolean {
  return !chromeHidden;
}

/**
 * Floating controls (back, manual fallback, restore chrome) only belong to the
 * signing-in browser; the detected confirmation panel has its own actions.
 */
export function loginFloatingControlsVisible(
  chromeHidden: boolean,
  phase: LoginChromePhase,
): boolean {
  return chromeHidden && phase === "signingIn";
}

/** Floating error/timeout notice only shows over the hidden signing-in browser. */
export function loginFloatingIssueVisible(
  chromeHidden: boolean,
  phase: LoginChromePhase,
  hasIssue: boolean,
): boolean {
  return chromeHidden && phase === "signingIn" && hasIssue;
}
