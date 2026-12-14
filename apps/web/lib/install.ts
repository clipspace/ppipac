/**
 * Public entry point for the desktop installer.
 *
 * `https://<host>/i` answers with a short-lived redirect to the copy of the
 * script that the Rust server serves out of `DOWNLOAD_DIR` (`/downloads/i.sh`).
 * The redirect keeps one copy of the installer on disk instead of duplicating
 * it in the web bundle, and `curl -fsSL` follows it, so
 *
 *     curl -fsSL https://<host>/i | sh
 *
 * still pipes a shell script into `sh`. A 302 (not 301) keeps the target free
 * to move between releases without a permanently cached redirect.
 */

/** Where the Rust download route serves the installer script. */
export const INSTALLER_PATH = "/downloads/i.sh";

/**
 * Short cache: the script changes with a release, not with a request, so an
 * edge cache may hold it briefly without pinning an outdated installer.
 */
export const INSTALLER_CACHE_CONTROL = "public, max-age=300";

export function installerResponse(): Response {
  return new Response(null, {
    status: 302,
    headers: {
      Location: INSTALLER_PATH,
      "Cache-Control": INSTALLER_CACHE_CONTROL,
    },
  });
}
