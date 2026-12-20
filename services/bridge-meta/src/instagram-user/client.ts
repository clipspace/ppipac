//Co-created by ai DeepSeek V4.1 Flash 1214
import { IgApiClient } from "instagram-private-api";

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

/**
 * Read the signed-in account. `/api/v1/users/<id>/info/` answers a browser
 * session imported through IGT:2, while the legacy `current_user` endpoint is
 * rejected with the generic "We're sorry" error.
 */
export async function instagramSelfUser(
  ig: InstagramClient,
  userId?: string,
): Promise<{ pk: number; username: string; full_name: string }> {
  const id = userId ?? ig.state.extractCookieValue("ds_user_id");
  return ig.user.info(id);
}

export function defaultInstagramClientFactory(): InstagramClient {
  return new IgApiClient();
}
