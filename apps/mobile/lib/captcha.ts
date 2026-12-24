/**
 * Pure decisions for the in-app captcha.
 *
 * Discord can answer a sign-in with an hCaptcha challenge instead of a code.
 * The app renders that challenge in its own WebView, so the rules that matter
 * live here, away from the native widget: which hosts the browser may visit,
 * what a challenge looks like, which token counts as real, and the exact page
 * the widget runs in. The WebView itself needs a device; everything below is
 * testable in node.
 */

import { translate, translateCurrent } from "./i18n/locales";
import { m3Colors } from "./m3";
import type { AccountLoginCaptcha } from "./types";

/**
 * Hosts the captcha browser may navigate to, subdomains included. hCaptcha
 * loads its challenge from hcaptcha.com; Discord and Instagram are the
 * sign-in pages this captcha belongs to. Nothing else is reachable, so a
 * challenge cannot turn the sheet into a general-purpose browser.
 */
export const CAPTCHA_ALLOWED_HOSTS = [
  "hcaptcha.com",
  "discord.com",
  "instagram.com",
] as const;

/** The server rejects longer captcha tokens; keep the app from sending one. */
export const CAPTCHA_TOKEN_MAX_LENGTH = 16_384;

export type CaptchaMessage =
  | { kind: "token"; token: string }
  | { kind: "error"; message: string };

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

/**
 * Whether a navigation inside the captcha browser is allowed.
 *
 * Only https on an allow-listed host (or its subdomains) passes. The blank
 * documents are the WebView's own initial page, not something a person can
 * type into. Parsing is done by hand instead of with `URL`: React Native ships
 * a partial polyfill, and the check must behave exactly the same in tests.
 */
export function captchaHostAllowed(rawUrl: string): boolean {
  const url = rawUrl.trim();
  if (url === "about:blank" || url === "about:srcdoc") return true;
  const match = /^https:\/\/([^/?#:@]+)(?:[:/?#]|$)/i.exec(url);
  if (!match) return false;
  const host = (match[1] ?? "").toLowerCase().replace(/\.$/, "");
  if (!host) return false;
  return CAPTCHA_ALLOWED_HOSTS.some(
    (allowed) => host === allowed || host.endsWith(`.${allowed}`),
  );
}

/** The server's captcha challenge, or null when it cannot be rendered. */
export function normalizeCaptchaChallenge(
  raw: unknown,
): AccountLoginCaptcha | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const sitekey = stringOrNull(record.sitekey);
  if (!sitekey) return null;
  return {
    sitekey,
    service: stringOrNull(record.service) ?? "hcaptcha",
    session_id: stringOrNull(record.session_id) ?? stringOrNull(record.sessionId),
    rqdata: stringOrNull(record.rqdata),
    rqtoken: stringOrNull(record.rqtoken),
  };
}

/** The widget can only render hCaptcha; another service gets an honest note. */
export function captchaWidgetSupported(
  challenge: AccountLoginCaptcha | null | undefined,
): boolean {
  if (!challenge?.sitekey) return false;
  return (challenge.service || "hcaptcha").toLowerCase() === "hcaptcha";
}

/**
 * A token from the widget. hCaptcha tokens are opaque printable ASCII; the
 * shape check only rejects what cannot be a token (empty, whitespace, control
 * characters, absurd length), so a valid but unusual token is never dropped.
 */
export function validCaptchaToken(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const token = raw.trim();
  if (token.length < 8 || token.length > CAPTCHA_TOKEN_MAX_LENGTH) return null;
  if (!/^[\x21-\x7e]+$/.test(token)) return null;
  return token;
}

/** Shown when Discord asks for a fresh captcha after refusing the last one. */
export const CAPTCHA_REJECTED_MESSAGE = translate("en", "captcha.rejected");
/** The bridge's first challenge sentence; not an error by itself. */
export const CAPTCHA_CHALLENGE_MESSAGE = translate("en", "captcha.challenge");
/** Shown inside the captcha sheet if hCaptcha posted nothing usable. */
export const CAPTCHA_INVALID_MESSAGE = translate("en", "captcha.invalid");

export type CaptchaSubmitPhase =
  | "start"
  | "code"
  | "password"
  | "captcha"
  | "connected"
  | "error";

export interface CaptchaSubmitFeedback {
  /** Red notice for the login panel, or null when the step moved on. */
  error: string | null;
  /** The pending challenge is gone; offer a fresh login/start. */
  restart: boolean;
  /** A code step was rejected and the input should be cleared. */
  clearCode: boolean;
}

/** True when the bridge no longer holds the Discord challenge for this login. */
export function captchaPendingGone(detail: string | null | undefined): boolean {
  return /no discord login is in progress/i.test(detail ?? "");
}

/**
 * What the panel should say after the captcha token was posted. A
 * `captcha_required` answer to a solved token is a rejection even if an older
 * bridge repeats the first challenge sentence, so the person always gets
 * feedback and can tap "Solve captcha" again.
 */
export function captchaSubmitFeedback(
  result: { state: string; detail?: string | null; code?: string | null },
  nextPhase: CaptchaSubmitPhase,
  fallback: { failed: string; codeInvalid: string },
): CaptchaSubmitFeedback {
  const detail = result.detail?.trim() || null;
  const code = typeof result.code === "string" ? result.code.trim().toLowerCase() : "";
  if (nextPhase === "connected") {
    return { error: null, restart: false, clearCode: false };
  }
  if (code === "verification_required") {
    return {
      error: translateCurrent("discord.verificationRequired"),
      restart: false,
      clearCode: false,
    };
  }
  if (code === "login_rejected") {
    return {
      error: translateCurrent("discord.loginRejected"),
      restart: false,
      clearCode: false,
    };
  }
  if (code === "captcha_rejected") {
    return {
      error: translateCurrent("captcha.rejected"),
      restart: false,
      clearCode: false,
    };
  }
  if (result.state === "code_invalid") {
    return {
      error: detail ?? fallback.codeInvalid,
      restart: false,
      clearCode: true,
    };
  }
  if (nextPhase === "error") {
    return {
      error: detail ?? fallback.failed,
      restart: captchaPendingGone(detail),
      clearCode: false,
    };
  }
  if (result.state === "captcha_required" || nextPhase === "captcha") {
    const message =
      detail && detail !== CAPTCHA_CHALLENGE_MESSAGE
        ? detail
        : translateCurrent("captcha.rejected");
    return { error: message, restart: false, clearCode: false };
  }
  return { error: null, restart: false, clearCode: false };
}

/** Read one `postMessage` payload from the captcha page. */
export function parseCaptchaMessage(raw: unknown): CaptchaMessage | null {
  if (typeof raw !== "string") return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const record = parsed as Record<string, unknown>;
  if ("token" in record) {
    const token = validCaptchaToken(record.token);
    if (token) return { kind: "token", token };
    return { kind: "error", message: translateCurrent("captcha.invalid") };
  }
  const message = stringOrNull(record.error);
  if (message) return { kind: "error", message: message.slice(0, 300) };
  return null;
}

/** JSON that is safe inside an inline `<script>` (no closing tag, no U+2028). */
function inlineJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

/**
 * The page the WebView loads: hCaptcha with this challenge's sitekey and
 * rqdata, posting the solved token (or an error) back to React Native.
 *
 * It is deliberately self-contained: no input fields, no password prompt, no
 * links to arbitrary URLs. The only external resource is hCaptcha's own
 * script, and `session_id`/`rqtoken` are not handed to the page because the
 * widget does not need them.
 */
export function captchaHtml(challenge: AccountLoginCaptcha): string {
  const sitekey = inlineJson(challenge.sitekey);
  const rqdata = challenge.rqdata ? inlineJson(challenge.rqdata) : "null";
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no">
<style>
  html, body { margin: 0; padding: 0; background: ${m3Colors.light.surface}; }
  body {
    min-height: 100vh; box-sizing: border-box; padding: 24px 16px;
    display: flex; flex-direction: column; align-items: center; justify-content: center;
    font-family: -apple-system, Roboto, "Segoe UI", sans-serif; color: ${m3Colors.light.onSurface};
  }
  p { margin: 0 0 20px; font-size: 15px; line-height: 1.45; text-align: center; }
  #captcha { max-width: 100%; }
  #status { margin-top: 16px; font-size: 13px; color: ${m3Colors.light.error}; text-align: center; }
</style>
<script src="https://js.hcaptcha.com/1/api.js?render=explicit&onload=hcaptchaReady&recaptchacompat=off&host=discord.com" async defer></script>
</head>
<body>
<p>Verify you are human to continue signing in.</p>
<div id="captcha"></div>
<div id="status" role="status"></div>
<script>
(function () {
  var sitekey = ${sitekey};
  var rqdata = ${rqdata};
  var sent = false;
  function post(message) {
    if (window.ReactNativeWebView) {
      window.ReactNativeWebView.postMessage(JSON.stringify(message));
    }
  }
  function fail(message) {
    document.getElementById("status").textContent = message;
    post({ error: message });
  }
  window.hcaptchaReady = function () {
    try {
      var widgetId = window.hcaptcha.render("captcha", {
        sitekey: sitekey,
        theme: "light",
        callback: function (token) {
          if (sent) return;
          sent = true;
          post({ token: token });
        },
        "expired-callback": function () {
          fail("The captcha expired. Close this and try again.");
        },
        "error-callback": function (code) {
          fail(
            "hCaptcha could not load" +
              (code ? " (" + code + ")" : "") +
              ". Check the connection and try again.",
          );
        }
      });
      // Discord's hCaptcha sitekey is Enterprise: rqdata has to be set on the
      // rendered widget, and host=discord.com tells hCaptcha the same.
      if (rqdata) {
        window.hcaptcha.setData(widgetId, { rqdata: rqdata });
      }
    } catch (error) {
      fail(String((error && error.message) || error));
    }
  };
})();
</script>
</body>
</html>`;
}
