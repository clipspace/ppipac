//Co-created by ai DeepSeek V4.1 Flash 1214
import { createHash } from "node:crypto";

import { IgApiClient } from "instagram-private-api";

import { webSessionAuthorization } from "./web-session.js";

/**
 * The private Instagram mobile API client. Kept behind a factory so tests can
 * drive the session and sign-in flows without a network or a real account.
 */
export type InstagramClient = IgApiClient;
export type InstagramClientFactory = () => InstagramClient;

/**
 * Current Android app profile for the private API. The client library pins a
 * 2021 build (222.0.0.13.114); Instagram now rejects it with
 * `checkpoint_required` + `/web/unsupported_version/` before checking the
 * session. These values track the installed Play Store app so browser sessions
 * imported with IGT:2 can use the private API.
 */
export const INSTAGRAM_ANDROID_PROFILE = {
  appVersion: "449.0.0.52.84",
  appVersionCode: "1079242191",
  bloksVersionId: "799db3e387d7a21a19c72918b8698b6cd28a1516ade363792c100ed45a0f9f0b",
  /** `<android>/<release>; dpi; resolution; manufacturer; model; device; cpu` */
  deviceString: "34/14; 480dpi; 1344x2992; Google/google; Pixel 8 Pro; husky; husky",
} as const;

/**
 * Override the library's stale app version, bloks id and device profile on a
 * client. Call after `generateDevice` (which would otherwise pick an old
 * sample device) and after `deserialize` for sessions saved by an older build.
 */
export function applyInstagramAndroidProfile(ig: InstagramClient): void {
  const state = ig.state as unknown as {
    constants?: Record<string, unknown>;
    deviceString?: string;
  };
  if (state.constants !== undefined) {
    state.constants = {
      ...state.constants,
      APP_VERSION: INSTAGRAM_ANDROID_PROFILE.appVersion,
      APP_VERSION_CODE: INSTAGRAM_ANDROID_PROFILE.appVersionCode,
      BLOKS_VERSION_ID: INSTAGRAM_ANDROID_PROFILE.bloksVersionId,
    };
  }
  state.deviceString = INSTAGRAM_ANDROID_PROFILE.deviceString;
}

/**
 * Bound every private-API request made by this client. `instagram-private-api`
 * merges `request.defaults` into each request (via `defaultsDeep`), so setting
 * `timeout` here caps login and inbox calls without patching node_modules.
 */
export function applyInstagramRequestTimeout(
  ig: InstagramClient,
  timeoutMs: number,
): void {
  const request = ig.request as unknown as {
    defaults?: { timeout?: number };
  };
  if (request.defaults !== undefined && request.defaults !== null) {
    request.defaults.timeout = timeoutMs;
  }
}

interface InstagramStateLike {
  authorization?: string;
  extractCookieValue?: (key: string) => string;
  cookieJar?: unknown;
}

/**
 * Keep the `Authorization: IGT:2` header in step with the current cookie jar.
 * Instagram rotates `sessionid`/`ds_user_id` cookies during requests; a stored
 * static header would otherwise keep authenticating the old session forever.
 * Returns true when the header was rebuilt.
 */
export function syncInstagramAuthorizationFromCookies(ig: InstagramClient): boolean {
  const state = ig.state as unknown as InstagramStateLike;
  if (typeof state.extractCookieValue !== "function") return false;
  let dsUserId: string;
  let sessionid: string;
  try {
    dsUserId = state.extractCookieValue("ds_user_id");
    sessionid = state.extractCookieValue("sessionid");
  } catch {
    return false;
  }
  if (dsUserId.trim() === "" || sessionid.trim() === "") return false;
  if (authorizationMatchesCookies(state.authorization, dsUserId, sessionid)) {
    return false;
  }
  state.authorization = webSessionAuthorization({
    ds_user_id: dsUserId,
    sessionid,
  });
  return true;
}

function authorizationMatchesCookies(
  authorization: string | undefined,
  dsUserId: string,
  sessionid: string,
): boolean {
  if (authorization === undefined || !authorization.startsWith("Bearer IGT:2:")) {
    return false;
  }
  try {
    const payload = JSON.parse(
      Buffer.from(authorization.slice("Bearer IGT:2:".length), "base64").toString(
        "utf8",
      ),
    ) as {
      ds_user_id?: unknown;
      sessionid?: unknown;
      should_use_header_over_cookies?: unknown;
    };
    return (
      payload.ds_user_id === dsUserId &&
      payload.sessionid === sessionid &&
      payload.should_use_header_over_cookies === true
    );
  } catch {
    return false;
  }
}

/**
 * Hashed cookie identity (never logged) so the session can notice rotation
 * without keeping or exposing raw cookie values.
 */
export function instagramCookieSignature(ig: InstagramClient): string | null {
  const state = ig.state as unknown as InstagramStateLike;
  if (typeof state.extractCookieValue !== "function") return null;
  const read = (key: string): string => {
    try {
      return state.extractCookieValue!(key);
    } catch {
      return "";
    }
  };
  const dsUserId = read("ds_user_id");
  const sessionid = read("sessionid");
  if (dsUserId === "" || sessionid === "") return null;
  const csrftoken = read("csrftoken");
  return createHash("sha256")
    .update(`${dsUserId}\0${sessionid}\0${csrftoken}`)
    .digest("hex");
}

/**
 * Prove the stored session still authenticates before reporting connected.
 * The public profile endpoint answers even for logged-out requests, so it
 * cannot validate a session; the direct inbox requires a real signed-in
 * private-API session.
 */
export async function instagramValidateSession(ig: InstagramClient): Promise<void> {
  syncInstagramAuthorizationFromCookies(ig);
  await ig.request.send({
    url: "/api/v1/direct_v2/inbox/",
    method: "GET",
    qs: {
      visual_message_return_type: "unseen",
      thread_message_limit: 1,
      persistentBadging: true,
      limit: 1,
    },
  });
}

/**
 * Read the signed-in account profile for display. Callers must validate the
 * session first (`instagramValidateSession`): this endpoint can answer from
 * public data even when the stored session is dead.
 */
export async function instagramSelfUser(
  ig: InstagramClient,
  userId?: string,
): Promise<{ pk: number; username: string; full_name: string }> {
  const id = userId ?? ig.state.extractCookieValue("ds_user_id");
  return ig.user.info(id);
}

interface TrackedRequest {
  send?: (options: unknown) => Promise<unknown>;
  __ppipacSessionTracked?: boolean;
}

/**
 * Wrap the private-API request sender so every request refreshes the IGT
 * header from the current cookie jar and reports completion (which may have
 * rotated cookies or authorization headers).
 */
export function trackInstagramRequests(
  ig: InstagramClient,
  onChange: () => void,
): void {
  const request = ig.request as unknown as TrackedRequest;
  if (typeof request.send !== "function" || request.__ppipacSessionTracked) {
    return;
  }
  const original = request.send;
  const state = ig.state as unknown as InstagramStateLike;
  request.send = async (options: unknown) => {
    syncInstagramAuthorizationFromCookies(ig);
    const beforeAuthorization = state.authorization;
    const beforeSignature = instagramCookieSignature(ig);
    try {
      return await original.call(request, options);
    } finally {
      const afterSignature = instagramCookieSignature(ig);
      const serverIssuedHeader =
        state.authorization !== beforeAuthorization &&
        afterSignature === beforeSignature;
      if (!serverIssuedHeader) {
        syncInstagramAuthorizationFromCookies(ig);
      }
      onChange();
    }
  };
  request.__ppipacSessionTracked = true;
}

export function defaultInstagramClientFactory(): InstagramClient {
  return new IgApiClient();
}
