/**
 * Public entry point for the desktop installer.
 *
 * `https://<host>/i` (and `/i.sh`) answers with a short-lived redirect to the
 * shell script that the Rust server serves out of `DOWNLOAD_DIR`
 * (`/downloads/i.sh`); `/i.ps1` redirects to the Windows PowerShell installer
 * (`/downloads/i.ps1`). The redirect keeps one copy of each installer on disk
 * instead of duplicating it in the web bundle, and `curl -fsSL` / `irm` follow
 * it, so
 *
 *     curl -fsSL https://<host>/i | sh
 *     irm https://<host>/i.ps1 | iex
 *
 * still pipe the right script. A 302 (not 301) keeps the target free to move
 * between releases without a permanently cached redirect.
 */

/** Where the Rust download route serves the shell installer script. */
export const INSTALLER_PATH = "/downloads/i.sh";

/** Where the Rust download route serves the PowerShell installer script. */
export const INSTALLER_PS1_PATH = "/downloads/i.ps1";

/**
 * Short cache: the script changes with a release, not with a request, so an
 * edge cache may hold it briefly without pinning an outdated installer.
 */
export const INSTALLER_CACHE_CONTROL = "public, max-age=300";

export function installerResponse(
  path: string = INSTALLER_PATH,
): Response {
  return new Response(null, {
    status: 302,
    headers: {
      Location: path,
      "Cache-Control": INSTALLER_CACHE_CONTROL,
    },
  });
}
