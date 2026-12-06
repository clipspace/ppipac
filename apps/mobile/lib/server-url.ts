//Co-created by ai DeepSeek V4.1 Flash 1017
/** Parsing for the server address a user types. Kept free of React Native
 * imports so it can be unit tested in Node. */

/** Hosts that are only reachable on a LAN and therefore use plain http. */
function isLocalHost(host: string): boolean {
  const name = host.toLowerCase();
  if (
    name === "localhost" ||
    name.endsWith(".local") ||
    name === "[::1]" ||
    name === "::1" ||
    name.startsWith("127.") ||
    name.startsWith("10.") ||
    name.startsWith("192.168.") ||
    name.startsWith("169.254.") ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(name) ||
    name.startsWith("[fc") ||
    name.startsWith("[fd") ||
    name.startsWith("[fe80")
  ) {
    return true;
  }
  return false;
}

export function normalizeServerUrl(raw: string): string {
  let value = raw.trim();
  if (!value) throw new Error("Enter the address of your ppipac server.");
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) {
    // Typing a public name such as ppipac.example.org should get https: plain
    // http there is almost always a mistake and fails on the default port.
    const bare = value.split(/[/?#]/, 1)[0] ?? value;
    const hostOnly = bare.replace(/:\d+$/, "");
    value = `${isLocalHost(hostOnly) ? "http" : "https"}://${value}`;
  }

  const match = value.match(/^(https?):\/\/([^/?#]+)(\/[^?#]*)?(?:[?#].*)?$/i);
  if (!match) {
    throw new Error("That is not a valid address. Try http://192.168.1.20:8080.");
  }
  let protocol = (match[1] ?? "http").toLowerCase();
  if (protocol !== "http" && protocol !== "https") {
    throw new Error("Use http:// or https://.");
  }

  const host = (match[2] ?? "").trim();
  if (!host || /\s/.test(host) || host.includes("@")) {
    throw new Error("That is not a valid address. Try http://192.168.1.20:8080.");
  }
  if (!host.includes(".") && !host.includes(":") && host !== "localhost") {
    // A single-label host is only useful with an explicit port.
    throw new Error("Add a port, for example http://myserver:8080.");
  }

  // A public host typed with http:// (or pasted from a browser) is almost
  // always a mistake: public ppipac instances terminate TLS and redirect, and
  // the app's own test request fails on the redirect. Upgrade it unless the
  // user explicitly kept a non-standard port for a private deployment.
  const explicitPort = host.startsWith("[")
    ? /^\[[^\]]+\]:\d+$/.test(host)
    : /:\d+$/.test(host);
  const hostOnly = host.startsWith("[")
    ? host.replace(/\]:\d+$/, "]")
    : host.replace(/:\d+$/, "");
  if (protocol === "http" && !explicitPort && !isLocalHost(hostOnly)) {
    protocol = "https";
  }

  let path = (match[3] ?? "").replace(/\/+$/, "");
  path = path.replace(/\/api\/v1$/i, "");
  return `${protocol}://${host}${path}`;
}
