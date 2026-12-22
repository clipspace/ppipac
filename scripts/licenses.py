#!/usr/bin/env python3
# Co-created by ai DeepSeek V4.1 Flash 1017
"""Regenerate docs/legal/THIRD-PARTY.md from the repository lockfiles.

Usage:
    python3 scripts/licenses.py            # write the markdown
    python3 scripts/licenses.py --check    # fail if the file is out of date
    python3 scripts/licenses.py --include-dev

The script reads:
  * Cargo.lock via `cargo metadata --locked` (server workspace)
  * apps/desktop/Cargo.lock via `cargo metadata --locked` (desktop workspace)
  * package-lock.json (root workspace: web, mobile, WhatsApp bridge, packages)
  * services/bridge-chat/package-lock.json
  * services/bridge-meta/package-lock.json

Runtime dependencies are listed by default. Development/build dependencies are
summarised separately and omitted from the tables. Package licences come from
the installed package metadata; optional platform packages that are not
installed on this host are looked up from the npm registry, with an explicit
"not installed" fallback when the lookup fails.

This file is generated, not legal advice. Review the output before publishing.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import shutil
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUTPUT = ROOT / "docs" / "legal" / "THIRD-PARTY.md"
REGISTRY = "https://registry.npmjs.org"

STRONG_COPYLEFT = ("AGPL-", "GPL-", "CC-BY-SA")
WEAK_COPYLEFT = ("LGPL-", "MPL-", "EPL-", "CDDL-", "EUPL-")
NON_OSI = ("SSPL-", "BUSL-", "Commons-Clause", "Elastic-")
ATTRIBUTION = ("CC-BY-",)


def die(message: str) -> "NoReturn":  # type: ignore[name-defined]
    print(f"licenses: {message}", file=sys.stderr)
    raise SystemExit(1)


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()[:12]


def cargo_metadata(cwd: Path) -> dict:
    cargo = shutil.which("cargo")
    if not cargo:
        die("cargo is not installed; install Rust or generate this list on a build host")
    result = subprocess.run(
        [cargo, "metadata", "--format-version", "1", "--locked"],
        cwd=cwd,
        capture_output=True,
        text=True,
    )
    if result.returncode != 0:
        die(
            "cargo metadata failed. Run `cargo fetch --locked` first.\n"
            + result.stderr.strip()
        )
    return json.loads(result.stdout)


def rust_runtime_packages(metadata: dict) -> list[dict]:
    packages = {package["id"]: package for package in metadata["packages"]}
    nodes = {node["id"]: node for node in metadata["resolve"]["nodes"]}
    roots = [member for member in metadata["workspace_members"] if member in nodes]
    seen: set[str] = set()
    stack = list(roots)
    while stack:
        current = stack.pop()
        if current in seen:
            continue
        seen.add(current)
        node = nodes.get(current)
        if not node:
            continue
        for dep in node.get("deps", []):
            kinds = dep.get("dep_kinds") or []
            # `None` means a normal dependency. Dev and build dependencies are
            # not part of the runtime closure.
            if any(kind.get("kind") is None for kind in kinds):
                stack.append(dep["pkg"])
    result = []
    for package_id in seen:
        package = packages.get(package_id)
        if not package:
            continue
        license_value = package.get("license")
        license_file = package.get("license_file")
        if not license_value and license_file:
            license_value = f"SEE LICENSE FILE: {Path(license_file).name}"
        result.append(
            {
                "name": package["name"],
                "version": package["version"],
                "license": license_value or "UNKNOWN",
                "scope": "runtime",
            }
        )
    return result


def load_npm_lock(lock_path: Path, base: Path) -> list[dict]:
    try:
        data = json.loads(lock_path.read_text())
    except OSError as error:
        die(f"cannot read {lock_path}: {error}")
    entries = []
    for path, entry in data.get("packages", {}).items():
        if not path or not path.startswith("node_modules/"):
            continue
        if entry.get("link"):
            continue
        name = path.rsplit("node_modules/", 1)[-1]
        version = entry.get("version") or ""
        if not version:
            continue
        license_value = entry.get("license")
        package_json = base / path / "package.json"
        if not license_value and package_json.exists():
            try:
                package_data = json.loads(package_json.read_text())
            except (OSError, json.JSONDecodeError):
                package_data = {}
            license_value = package_data.get("license")
            if isinstance(license_value, dict):
                license_value = license_value.get("type")
        entries.append(
            {
                "name": name,
                "version": version,
                "license": license_value,
                "dev": bool(entry.get("dev")),
                "package_json": package_json,
            }
        )
    return entries


def registry_license(name: str, version: str) -> str | None:
    """Ask the npm registry for an optional package that is not installed."""
    encoded = urllib.parse.quote(name, safe="")
    url = f"{REGISTRY}/{encoded}/{urllib.parse.quote(version, safe='')}"
    try:
        with urllib.request.urlopen(url, timeout=8) as response:
            data = json.loads(response.read().decode("utf-8"))
    except (urllib.error.URLError, TimeoutError, ValueError, OSError):
        return None
    license_value = data.get("license")
    if isinstance(license_value, dict):
        license_value = license_value.get("type")
    return license_value if isinstance(license_value, str) else None


def resolve_js_license(entry: dict) -> str:
    license_value = entry["license"]
    if license_value:
        return license_value
    if entry["package_json"].exists():
        return "UNKNOWN (package.json has no license field)"
    license_value = registry_license(entry["name"], entry["version"])
    if license_value:
        return license_value
    return "UNKNOWN (optional package not installed)"


def js_packages(label: str, lock_path: Path, base: Path, include_dev: bool) -> list[dict]:
    entries = load_npm_lock(lock_path, base)
    result = []
    for entry in entries:
        if entry["dev"] and not include_dev:
            continue
        result.append(
            {
                "name": entry["name"],
                "version": entry["version"],
                "license": resolve_js_license(entry),
                "component": label,
            }
        )
    return result


def tokens(license_value: str) -> list[str]:
    return re.findall(r"[A-Za-z0-9.+-]+", license_value)


def classify(license_value: str) -> list[str]:
    """Return human-readable concerns. Empty means no flag from this heuristic."""
    if not license_value or "UNKNOWN" in license_value or "UNLICENSED" in license_value:
        return ["no usable licence metadata"]
    if not license_value.strip():
        return ["no usable licence metadata"]

    normalized = license_value.replace("/", " OR ")
    branches = re.split(r"\s+OR\s+", normalized)
    branch_flags = []
    for branch in branches:
        ids = tokens(branch)
        flags = []
        for identifier in ids:
            upper = identifier.upper()
            if upper.startswith(STRONG_COPYLEFT):
                flags.append("strong copyleft")
            elif upper.startswith(WEAK_COPYLEFT):
                flags.append("weak/file-level copyleft")
            elif upper.startswith(NON_OSI):
                flags.append("non-OSI/source-available terms")
            elif upper.startswith(ATTRIBUTION):
                flags.append("attribution required")
        branch_flags.append(flags)

    # A clean OR branch means the recipient can choose a permissive option.
    if any(not flags for flags in branch_flags):
        return []
    issues: list[str] = []
    for flags in branch_flags:
        for flag in flags:
            if flag not in issues:
                issues.append(flag)
    return issues


NOTES = [
    (
        "libsignal",
        "If present under GPL-3.0 (older Baileys/libsignal 6.x; 7.0.1 in the "
        "current lockfile is MIT): used by Baileys for the WhatsApp bridge. "
        "GPL-3.0 is compatible with AGPL-3.0 in a combined work under GPLv3 "
        "section 13, but the GPL part keeps its own source and notice "
        "obligations. The bridge is server-side and is the one "
        "AGPL-3.0-or-later part of ppipac (the rest is FSL-1.1-Apache-2.0, "
        "which is not GPL-compatible); it is not part of the web or mobile "
        "bundle. Do not relicense it.",
    ),
    (
        "@cryptography/aes",
        "GPL-3.0-or-later, pulled in by Baileys for the WhatsApp bridge. The "
        "bridge is the AGPL-3.0-or-later exception to ppipac's "
        "FSL-1.1-Apache-2.0 licence because the FSL is not GPL-compatible. "
        "GPLv3 section 13 permits combining it with the AGPL bridge, but the "
        "GPL-covered part keeps its own source and notice obligations. It is "
        "not part of the web or mobile bundle. Do not relicense it.",
    ),
    (
        "@img/sharp-libvips",
        "LGPL-3.0-or-later (libvips). Next.js uses sharp for image optimisation. "
        "If you distribute a runtime that includes it, provide the LGPL notice and "
        "a way to obtain/relink the library. Not part of the browser JavaScript bundle.",
    ),
    (
        "lightningcss",
        "MPL-2.0. Build-time CSS transformer. MPL obligations attach to modified "
        "MPL-covered files, not to your application code. Keep the notice if you "
        "distribute the modified library.",
    ),
    (
        "@img/sharp",
        "Apache-2.0, with LGPL-3.0-or-later in the libvips/WASM builds. Used by "
        "Next.js image optimisation. Keep the notices and the LGPL relink/source "
        "offer for the libvips part if you distribute the runtime.",
    ),
    (
        "option-ext",
        "MPL-2.0, pulled in by the desktop configuration/directory crates. "
        "File-level copyleft: keep the notice for the MPL-covered file; it does "
        "not relicense ppipac's own source.",
    ),
    (
        "node-forge",
        "Dual-licensed BSD-3-Clause OR GPL-2.0. Choose BSD-3-Clause.",
    ),
    (
        "caniuse-lite",
        "CC-BY-4.0 browser-support data used at build time. Attribution is required; "
        "keep the notice in distributions that include the data.",
    ),
    (
        "webpki-roots",
        "CDLA-Permissive-2.0 certificate-root data. Permissive, but keep the notice.",
    ),
    (
        "@expo-google-fonts",
        "MIT AND OFL-1.1. The font files are bundled into the mobile app under the "
        "SIL Open Font License; keep the OFL notice with the app.",
    ),
]


def note_for(name: str) -> str | None:
    for prefix, note in NOTES:
        if name == prefix or name.startswith(prefix + "-") or name.startswith(prefix):
            return note
    return None


def is_project_package(name: str) -> bool:
    """ppipac's own packages are FSL-1.1-Apache-2.0 (or AGPL for the bridge) by definition; do not flag them."""
    return name.startswith("ppipac-") or name.startswith("@ppipac/")


def markdown_table(rows: list[list[str]], headers: list[str]) -> list[str]:
    lines = ["| " + " | ".join(headers) + " |"]
    lines.append("| " + " | ".join("---" for _ in headers) + " |")
    for row in rows:
        lines.append("| " + " | ".join(cell.replace("|", "\\|") for cell in row) + " |")
    return lines


def license_summary(packages: list[dict]) -> list[tuple[str, int]]:
    counts = Counter(package["license"] for package in packages)
    return sorted(counts.items(), key=lambda item: (-item[1], item[0].lower()))


def render(
    include_dev: bool,
    rust_server: list[dict],
    rust_desktop: list[dict],
    js_root: list[dict],
    js_chat: list[dict],
    js_meta: list[dict],
    dev_counts: dict[str, dict[str, int]],
) -> str:
    all_runtime = rust_server + rust_desktop + js_root + js_chat + js_meta
    flagged = []
    seen_flags = set()
    for package in all_runtime:
        if is_project_package(package["name"]):
            continue
        issues = classify(package["license"])
        if not issues:
            continue
        key = (package["name"], package["version"], package["license"])
        if key in seen_flags:
            continue
        seen_flags.add(key)
        flagged.append((package, issues))
    flagged.sort(key=lambda item: (item[0]["name"].lower(), item[0]["version"]))

    lines: list[str] = []
    lines.append("<!-- Co-created by ai DeepSeek V4.1 Flash 1017 -->")
    lines.append("")
    lines.append("# Third-party licences")
    lines.append("")
    lines.append("> **Generated file — not legal advice.** This list is produced from")
    lines.append("> the repository lockfiles and installed package metadata. It is an")
    lines.append("> engineering inventory, not a legal opinion. Review it before you")
    lines.append("> distribute a build or publish an instance, and keep it current when")
    lines.append("> dependencies change.")
    lines.append("")
    lines.append("## How this list was generated")
    lines.append("")
    lines.append("```sh")
    lines.append("python3 scripts/licenses.py")
    lines.append("```")
    lines.append("")
    lines.append("The generator reads `Cargo.lock` and `apps/desktop/Cargo.lock`")
    lines.append("through `cargo metadata --locked`, and `package-lock.json`,")
    lines.append("`services/bridge-chat/package-lock.json`, and")
    lines.append("`services/bridge-meta/package-lock.json` directly. Package licences")
    lines.append("come from the package manifests. Optional platform packages that are")
    lines.append("not installed on the generating host are looked up from the npm")
    lines.append("registry; if that fails, the row says so explicitly.")
    lines.append("")
    lines.append("Lockfile fingerprints (first 12 hex characters of SHA-256):")
    lines.append("")
    lock_rows = []
    for label, path in [
        ("Cargo.lock", ROOT / "Cargo.lock"),
        ("apps/desktop/Cargo.lock", ROOT / "apps/desktop/Cargo.lock"),
        ("package-lock.json", ROOT / "package-lock.json"),
        ("services/bridge-chat/package-lock.json", ROOT / "services/bridge-chat/package-lock.json"),
        ("services/bridge-meta/package-lock.json", ROOT / "services/bridge-meta/package-lock.json"),
    ]:
        if path.exists():
            lock_rows.append([f"`{label}`", f"`{sha256_file(path)}`"])
        else:
            lock_rows.append([f"`{label}`", "missing"])
    lines.extend(markdown_table(lock_rows, ["Lockfile", "SHA-256 (first 12)"]))
    lines.append("")
    lines.append("**Runtime vs development.** The tables list runtime dependencies. Development")
    lines.append("and build-only packages (TypeScript, Vitest, Tailwind, esbuild, Rollup,")
    lines.append("Playwright, and similar) are excluded because they are not shipped in the")
    lines.append("web bundle, the apps, or the server runtime. The final section counts them")
    lines.append("so the omission is visible.")
    lines.append("")
    lines.append("**Scope.** The root `package-lock.json` covers the web client, the mobile")
    lines.append("client, the WhatsApp bridge, and the shared packages. A given deployment")
    lines.append("does not necessarily ship all of them; for example, a web-only deployment")
    lines.append("does not bundle Expo. The Rust server and desktop workspaces are listed")
    lines.append("separately.")
    lines.append("")
    lines.append("## Summary")
    lines.append("")
    lines.append("| Component | Runtime packages | Distinct licence strings | Flagged |")
    lines.append("| --- | ---: | ---: | ---: |")
    for label, packages in [
        ("Rust server", rust_server),
        ("Rust desktop", rust_desktop),
        ("Web / mobile / WhatsApp bridge", js_root),
        ("bridge-chat", js_chat),
        ("bridge-meta", js_meta),
    ]:
        component_flags = sum(
            1
            for package in packages
            if not is_project_package(package["name"]) and classify(package["license"])
        )
        lines.append(
            f"| {label} | {len(packages)} | {len(set(p['license'] for p in packages))} | {component_flags} |"
        )
    lines.append("")
    lines.append("## Licences that need attention")
    lines.append("")
    if flagged:
        lines.append(
            "These are the packages the generator flagged. Read the note before"
        )
        lines.append("deciding whether the obligation applies to your distribution.")
        lines.append("")
        rows = []
        for package, issues in flagged:
            note = note_for(package["name"]) or "Review the licence text and your distribution model."
            rows.append(
                [
                    f"`{package['name']}`",
                    package["version"],
                    package["license"],
                    ", ".join(issues),
                    note,
                ]
            )
        lines.extend(markdown_table(rows, ["Package", "Version", "Licence", "Why flagged", "What to do"]))
        lines.append("")
    else:
        lines.append("No runtime package was flagged by the heuristic.")
        lines.append("")
    lines.append("### Notes on specific findings")
    lines.append("")
    lines.append("- **`@cryptography/aes` (GPL-3.0-or-later, via Baileys).** This is the")
    lines.append("  one strong-copyleft runtime dependency. It is in the WhatsApp bridge, not in")
    lines.append("  the browser or mobile bundle. `services/whatsapp-bridge` is the one")
    lines.append("  AGPL-3.0-or-later part of ppipac; the rest is FSL-1.1-Apache-2.0, which is")
    lines.append("  not GPL-compatible. GPLv3 section 13 permits combining GPLv3 code with")
    lines.append("  AGPLv3 code inside the bridge; the GPL-covered part stays GPL-covered.")
    lines.append("  If you distribute the bridge, ship its source and notices. If that is")
    lines.append("  unacceptable, use a different WhatsApp transport or do not ship the bridge.")
    lines.append("- **`libsignal`.** Older Baileys/libsignal 6.x is GPL-3.0 (see above); the")
    lines.append("  current lockfile resolves `libsignal` 7.0.1, which is MIT.")
    lines.append("- **`@img/sharp-libvips` (LGPL-3.0-or-later).** Present through Next.js")
    lines.append("  image optimisation. A web deployment that uses the default Next.js image")
    lines.append("  optimiser may load it on the server. Provide the LGPL notice and a way to")
    lines.append("  obtain the library source if you distribute the runtime.")
    lines.append("- **`lightningcss` (MPL-2.0).** A build-time CSS tool. MPL is file-level")
    lines.append("  copyleft; it does not change the licence of ppipac's own source files.")
    lines.append("- **`option-ext` (MPL-2.0).** Pulled in by the desktop's directory/config")
    lines.append("  crates. File-level copyleft; keep the notice for the MPL-covered file.")
    lines.append("- **`node-forge` (BSD-3-Clause OR GPL-2.0).** Choose the BSD option.")
    lines.append("- **`caniuse-lite` (CC-BY-4.0).** Build-time data. Attribution is required.")
    lines.append("- **Dual-licensed Rust crates** such as `MIT OR Apache-2.0` are not flagged:")
    lines.append("  the recipient can choose a permissive option.")
    lines.append("")
    lines.append("## Fonts and bundled assets")
    lines.append("")
    lines.append("| Asset | Where | Licence | Notes |")
    lines.append("| --- | --- | --- | --- |")
    lines.append(
        "| Familjen Grotesk (WOFF2) | `apps/web/public/fonts/familjen-grotesk-latin.woff2` | SIL OFL-1.1 | "
        "Web client. The OFL text is in `apps/web/public/fonts/OFL-FamiljenGrotesk.txt`. |"
    )
    lines.append(
        "| Literata (WOFF2, regular + italic) | `apps/web/public/fonts/literata-latin.woff2`, `literata-italic-latin.woff2` | SIL OFL-1.1 | "
        "Web client. The OFL text is in `apps/web/public/fonts/OFL-Literata.txt`. |"
    )
    lines.append(
        "| `@expo-google-fonts/familjen-grotesk` 0.4.2 | mobile bundle | MIT AND OFL-1.1 | "
        "TTF files are bundled into the mobile app. The package ships `LICENSE_FONT`; keep the OFL notice. |"
    )
    lines.append(
        "| `@expo-google-fonts/literata` 0.4.3 | mobile bundle | MIT AND OFL-1.1 | "
        "TTF files are bundled into the mobile app. The package ships `LICENSE_FONT`; keep the OFL notice. |"
    )
    lines.append(
        "| ppipac name, logo, app icons, and UI icons | `brand/`, `apps/*/assets`, `apps/web/public/brand` | FSL-1.1-Apache-2.0 (project) | "
        "Project-owned assets; the brand README records the terms. Third-party marks remain with their owners. |"
    )
    lines.append("")
    lines.append("The stock clients do not load fonts, scripts, or images from a third-party")
    lines.append("CDN. All runtime assets are served by the instance or bundled in the app.")
    lines.append("")
    lines.append("## Rust runtime dependencies — server")
    lines.append("")
    lines.append("Generated from the root `Cargo.lock` (workspace member: `apps/server`).")
    lines.append("")
    lines.extend(
        markdown_table(
            [[f"`{p['name']}`", p["version"], p["license"]] for p in sorted(rust_server, key=lambda p: (p["name"].lower(), p["version"]))],
            ["Crate", "Version", "Licence"],
        )
    )
    lines.append("")
    lines.append("## Rust runtime dependencies — desktop")
    lines.append("")
    lines.append("Generated from `apps/desktop/Cargo.lock` (workspace members:")
    lines.append("`crates/core`, `crates/app`).")
    lines.append("")
    lines.extend(
        markdown_table(
            [[f"`{p['name']}`", p["version"], p["license"]] for p in sorted(rust_desktop, key=lambda p: (p["name"].lower(), p["version"]))],
            ["Crate", "Version", "Licence"],
        )
    )
    lines.append("")
    lines.append("## JavaScript runtime dependencies")
    lines.append("")
    lines.append("### Web, mobile, WhatsApp bridge, and shared packages")
    lines.append("")
    lines.append("Generated from the root `package-lock.json`.")
    lines.append("")
    lines.extend(
        markdown_table(
            [[f"`{p['name']}`", p["version"], p["license"]] for p in sorted(js_root, key=lambda p: (p["name"].lower(), p["version"]))],
            ["Package", "Version", "Licence"],
        )
    )
    lines.append("")
    lines.append("### bridge-chat")
    lines.append("")
    lines.append("Generated from `services/bridge-chat/package-lock.json`.")
    lines.append("")
    lines.extend(
        markdown_table(
            [[f"`{p['name']}`", p["version"], p["license"]] for p in sorted(js_chat, key=lambda p: (p["name"].lower(), p["version"]))],
            ["Package", "Version", "Licence"],
        )
    )
    lines.append("")
    lines.append("### bridge-meta")
    lines.append("")
    lines.append("Generated from `services/bridge-meta/package-lock.json`.")
    lines.append("")
    lines.extend(
        markdown_table(
            [[f"`{p['name']}`", p["version"], p["license"]] for p in sorted(js_meta, key=lambda p: (p["name"].lower(), p["version"]))],
            ["Package", "Version", "Licence"],
        )
    )
    lines.append("")
    lines.append("## Development and build dependencies (not listed above)")
    lines.append("")
    lines.append("The lockfiles also contain build and test tooling. These packages are not")
    lines.append("shipped in the browser bundle, the mobile app, or the server runtime, so they")
    lines.append("are outside the runtime inventory. Counts by component:")
    lines.append("")
    dev_rows = []
    for label, counts in dev_counts.items():
        total = sum(counts.values())
        top = ", ".join(f"{name} ({count})" for name, count in sorted(counts.items(), key=lambda item: (-item[1], item[0]))[:4])
        dev_rows.append([label, str(total), top])
    lines.extend(markdown_table(dev_rows, ["Component", "Dev/build packages", "Most common licences"]))
    lines.append("")
    lines.append("Run `python3 scripts/licenses.py --include-dev` if you need the full")
    lines.append("development inventory for a source distribution.")
    lines.append("")
    lines.append("## Limitations")
    lines.append("")
    lines.append("- The generator groups packages by lockfile, not by which optional feature a")
    lines.append("  particular deployment enables. A web-only build does not ship Expo; the")
    lines.append("  WhatsApp bridge is not part of the web bundle.")
    lines.append("- `cargo metadata` resolves target-specific dependencies for all targets,")
    lines.append("  so the Rust list can be slightly broader than a single-platform build.")
    lines.append("- Licence expressions are kept as published. `MIT OR Apache-2.0` means a")
    lines.append("  choice, not a combined obligation.")
    lines.append("- This file is not legal advice and does not replace reading the actual")
    lines.append("  licence texts in the packages you distribute.")
    lines.append("")
    return "\n".join(lines)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="fail if the generated file is stale")
    parser.add_argument("--include-dev", action="store_true", help="include dev/build dependencies in the tables")
    args = parser.parse_args()

    server_meta = cargo_metadata(ROOT)
    desktop_meta = cargo_metadata(ROOT / "apps" / "desktop")

    rust_server = rust_runtime_packages(server_meta)
    rust_desktop = rust_runtime_packages(desktop_meta)

    js_root = js_packages("web/mobile/whatsapp", ROOT / "package-lock.json", ROOT, args.include_dev)
    js_chat = js_packages(
        "bridge-chat",
        ROOT / "services" / "bridge-chat" / "package-lock.json",
        ROOT / "services" / "bridge-chat",
        args.include_dev,
    )
    js_meta = js_packages(
        "bridge-meta",
        ROOT / "services" / "bridge-meta" / "package-lock.json",
        ROOT / "services" / "bridge-meta",
        args.include_dev,
    )

    dev_counts: dict[str, dict[str, int]] = {}
    for label, lock_path, base in [
        ("Web / mobile / WhatsApp bridge", ROOT / "package-lock.json", ROOT),
        ("bridge-chat", ROOT / "services" / "bridge-chat" / "package-lock.json", ROOT / "services" / "bridge-chat"),
        ("bridge-meta", ROOT / "services" / "bridge-meta" / "package-lock.json", ROOT / "services" / "bridge-meta"),
    ]:
        counts: Counter[str] = Counter()
        for entry in load_npm_lock(lock_path, base):
            if not entry["dev"]:
                continue
            counts[resolve_js_license(entry)] += 1
        dev_counts[label] = dict(counts)

    content = render(
        args.include_dev,
        rust_server,
        rust_desktop,
        js_root,
        js_chat,
        js_meta,
        dev_counts,
    )

    if args.check:
        if not OUTPUT.exists() or OUTPUT.read_text() != content:
            print(
                "docs/legal/THIRD-PARTY.md is out of date; run python3 scripts/licenses.py",
                file=sys.stderr,
            )
            raise SystemExit(1)
        print("docs/legal/THIRD-PARTY.md is up to date")
        return

    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text(content)
    print(f"wrote {OUTPUT.relative_to(ROOT)} ({len(content.splitlines())} lines)")


if __name__ == "__main__":
    main()
