// Apply the service-local Baileys patch (Android companion pairing identity).
// patch-package at the repo root only reads root patches/, so this keeps the
// patch next to the bridge that depends on it. Pure Node (no external `patch`
// binary, so it also runs in the slim production image) and idempotent.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const serviceDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const patchFile = path.join(serviceDir, "patches", "baileys+7.2.3.patch");
if (!existsSync(patchFile)) {
  console.error(`missing Baileys patch: ${patchFile}`);
  process.exit(1);
}

const require = createRequire(path.join(serviceDir, "package.json"));
const baileysRoot = path.resolve(path.dirname(require.resolve("baileys")), "..");

function parsePatch(text) {
  const lines = text.split(/\r?\n/);
  const files = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    if (!line.startsWith("+++ ")) {
      index += 1;
      continue;
    }
    const target = line.slice(4).trim().replace(/^b\//, "");
    index += 1;
    const hunks = [];
    while (index < lines.length && lines[index].startsWith("@@")) {
      const header = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(
        lines[index],
      );
      if (header === null) throw new Error(`bad hunk header: ${lines[index]}`);
      const oldStart = Number(header[1]);
      const newStart = Number(header[3]);
      index += 1;
      const oldLines = [];
      const newLines = [];
      while (
        index < lines.length &&
        !lines[index].startsWith("@@") &&
        !lines[index].startsWith("diff --git") &&
        !lines[index].startsWith("--- ") &&
        !lines[index].startsWith("+++ ")
      ) {
        const hunkLine = lines[index];
        index += 1;
        if (hunkLine.startsWith("\\")) continue;
        if (hunkLine === "") break;
        const tag = hunkLine[0];
        const content = hunkLine.slice(1);
        if (tag === " ") {
          oldLines.push(content);
          newLines.push(content);
        } else if (tag === "-") {
          oldLines.push(content);
        } else if (tag === "+") {
          newLines.push(content);
        } else {
          throw new Error(`unsupported patch line: ${hunkLine}`);
        }
      }
      hunks.push({ oldStart, newStart, oldLines, newLines });
    }
    files.push({ target, hunks });
  }
  return files;
}

function sameLines(left, right) {
  return (
    left.length === right.length &&
    left.every((value, index) => value === right[index])
  );
}

function applyPatch(file, filePath) {
  const original = readFileSync(filePath, "utf8");
  const hadTrailingNewline = original.endsWith("\n");
  const lines = original.split("\n");
  if (hadTrailingNewline) lines.pop();
  let changed = false;
  let offset = 0;
  for (const hunk of file.hunks) {
    const oldAt = hunk.oldStart - 1 + offset;
    if (sameLines(lines.slice(oldAt, oldAt + hunk.oldLines.length), hunk.oldLines)) {
      lines.splice(oldAt, hunk.oldLines.length, ...hunk.newLines);
      offset += hunk.newLines.length - hunk.oldLines.length;
      changed = true;
      continue;
    }
    const newAt = hunk.newStart - 1;
    if (sameLines(lines.slice(newAt, newAt + hunk.newLines.length), hunk.newLines)) {
      continue; // already applied
    }
    throw new Error(`patch hunk does not match ${filePath}`);
  }
  if (changed) {
    writeFileSync(filePath, lines.join("\n") + (hadTrailingNewline ? "\n" : ""));
  }
}

try {
  for (const file of parsePatch(readFileSync(patchFile, "utf8"))) {
    const targetPath = path.join(baileysRoot, file.target);
    if (!existsSync(targetPath)) {
      throw new Error(`missing patched file: ${targetPath}`);
    }
    applyPatch(file, targetPath);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
