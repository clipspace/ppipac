// Co-created by ai DeepSeek V4.1 Flash 1017
/**
 * A deliberately small Markdown parser for the legal pages.
 *
 * It supports the subset used by docs/legal: headings, paragraphs, lists,
 * blockquotes, fenced code, horizontal rules, GFM tables, and inline code,
 * emphasis, and links. It returns plain data so the React renderer never needs
 * `dangerouslySetInnerHTML`. Unsupported syntax is rendered as text.
 */

import { resolveLinkTarget } from "@/lib/link-preview";

export type InlineNode =
  | { type: "text"; value: string }
  | { type: "code"; value: string }
  | { type: "strong"; children: InlineNode[] }
  | { type: "em"; children: InlineNode[] }
  | { type: "link"; href: string; children: InlineNode[] };

export type BlockNode =
  | { type: "heading"; level: number; text: string }
  | { type: "paragraph"; text: string }
  | { type: "list"; ordered: boolean; items: string[] }
  | { type: "quote"; text: string }
  | { type: "code"; language: string; code: string }
  | { type: "table"; head: string[]; rows: string[][] }
  | { type: "hr" };

const LIST_ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
const HEADING = /^(#{1,6})\s+(.*)$/;
const FENCE = /^\s*(```|~~~)\s*([\w-]*)\s*$/;
const HR = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/;
const TABLE_SEPARATOR =
  /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/;

function isBlank(line: string): boolean {
  return line.trim().length === 0;
}

function splitTableRow(line: string): string[] {
  let value = line.trim();
  if (value.startsWith("|")) value = value.slice(1);
  if (value.endsWith("|")) value = value.slice(0, -1);
  const cells: string[] = [];
  let current = "";
  let escaped = false;
  for (const character of value) {
    if (escaped) {
      current += character;
      escaped = false;
    } else if (character === "\\") {
      escaped = true;
    } else if (character === "|") {
      cells.push(current.trim());
      current = "";
    } else {
      current += character;
    }
  }
  cells.push(current.trim());
  return cells;
}

function isTableStart(lines: string[], index: number): boolean {
  const header = lines[index];
  const separator = lines[index + 1];
  if (!header || !separator) return false;
  if (!header.includes("|")) return false;
  return TABLE_SEPARATOR.test(separator);
}

function startsBlock(lines: string[], index: number): boolean {
  const line = lines[index];
  if (!line || isBlank(line)) return true;
  return (
    HEADING.test(line) ||
    FENCE.test(line) ||
    HR.test(line) ||
    line.startsWith(">") ||
    LIST_ITEM.test(line) ||
    isTableStart(lines, index)
  );
}

/** Parse inline Markdown into a small tree. */
export function parseInline(input: string): InlineNode[] {
  const output: InlineNode[] = [];
  let text = "";

  const flush = () => {
    if (text) {
      output.push({ type: "text", value: text });
      text = "";
    }
  };

  for (let index = 0; index < input.length; ) {
    const character = input[index]!;

    if (character === "\\" && index + 1 < input.length) {
      text += input[index + 1];
      index += 2;
      continue;
    }

    if (character === "`") {
      const end = input.indexOf("`", index + 1);
      if (end !== -1) {
        flush();
        output.push({ type: "code", value: input.slice(index + 1, end) });
        index = end + 1;
        continue;
      }
    }

    if (character === "*" && input[index + 1] === "*") {
      const end = input.indexOf("**", index + 2);
      if (end !== -1) {
        flush();
        output.push({
          type: "strong",
          children: parseInline(input.slice(index + 2, end)),
        });
        index = end + 2;
        continue;
      }
    }

    if (character === "_" && input[index + 1] === "_") {
      const end = input.indexOf("__", index + 2);
      if (end !== -1) {
        flush();
        output.push({
          type: "strong",
          children: parseInline(input.slice(index + 2, end)),
        });
        index = end + 2;
        continue;
      }
    }

    if (character === "*") {
      const end = input.indexOf("*", index + 1);
      if (end > index + 1) {
        flush();
        output.push({
          type: "em",
          children: parseInline(input.slice(index + 1, end)),
        });
        index = end + 1;
        continue;
      }
    }

    if (character === "_") {
      const previous = input[index - 1];
      const next = input[index + 1];
      const insideWord =
        previous !== undefined &&
        next !== undefined &&
        /[A-Za-z0-9]/.test(previous) &&
        /[A-Za-z0-9]/.test(next);
      const end = input.indexOf("_", index + 1);
      if (!insideWord && end > index + 1) {
        flush();
        output.push({
          type: "em",
          children: parseInline(input.slice(index + 1, end)),
        });
        index = end + 1;
        continue;
      }
    }

    if (character === "[") {
      const closeBracket = input.indexOf("]", index + 1);
      if (closeBracket !== -1 && input[closeBracket + 1] === "(") {
        const closeParen = input.indexOf(")", closeBracket + 2);
        if (closeParen !== -1) {
          flush();
          output.push({
            type: "link",
            href: input.slice(closeBracket + 2, closeParen).trim(),
            children: parseInline(input.slice(index + 1, closeBracket)),
          });
          index = closeParen + 1;
          continue;
        }
      }
    }

    text += character;
    index += 1;
  }

  flush();
  return output;
}

/** Parse a Markdown document into block nodes. */
export function parseMarkdown(source: string): BlockNode[] {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const blocks: BlockNode[] = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index]!;

    if (isBlank(line)) {
      index += 1;
      continue;
    }

    // Documentation files carry a build-tool comment header. Do not render it.
    if (/^\s*<!--.*-->\s*$/.test(line)) {
      index += 1;
      continue;
    }

    const fence = line.match(FENCE);
    if (fence) {
      const marker = fence[1]!;
      const language = fence[2] ?? "";
      const code: string[] = [];
      index += 1;
      while (index < lines.length) {
        const current = lines[index]!;
        if (current.trim().startsWith(marker)) {
          index += 1;
          break;
        }
        code.push(current);
        index += 1;
      }
      blocks.push({ type: "code", language, code: code.join("\n") });
      continue;
    }

    const heading = line.match(HEADING);
    if (heading) {
      blocks.push({
        type: "heading",
        level: heading[1]!.length,
        text: heading[2]!.trim(),
      });
      index += 1;
      continue;
    }

    if (HR.test(line)) {
      blocks.push({ type: "hr" });
      index += 1;
      continue;
    }

    if (line.startsWith(">")) {
      const quote: string[] = [];
      while (index < lines.length && lines[index]!.startsWith(">")) {
        quote.push(lines[index]!.replace(/^>\s?/, ""));
        index += 1;
      }
      blocks.push({ type: "quote", text: quote.join(" ").trim() });
      continue;
    }

    if (isTableStart(lines, index)) {
      const head = splitTableRow(line);
      index += 2;
      const rows: string[][] = [];
      while (index < lines.length) {
        const current = lines[index]!;
        if (isBlank(current) || !current.includes("|")) break;
        rows.push(splitTableRow(current));
        index += 1;
      }
      blocks.push({ type: "table", head, rows });
      continue;
    }

    const listItem = line.match(LIST_ITEM);
    if (listItem) {
      const ordered = /\d/.test(listItem[2]!);
      const items: string[] = [];
      while (index < lines.length) {
        const current = lines[index]!;
        const match = current.match(LIST_ITEM);
        if (match) {
          items.push(match[3]!.trim());
          index += 1;
          continue;
        }
        if (isBlank(current)) break;
        // An indented continuation of the previous item.
        if (/^\s{2,}/.test(current) && items.length > 0) {
          items[items.length - 1] += ` ${current.trim()}`;
          index += 1;
          continue;
        }
        break;
      }
      blocks.push({ type: "list", ordered, items });
      continue;
    }

    const paragraph: string[] = [line.trim()];
    index += 1;
    while (index < lines.length && !startsBlock(lines, index)) {
      paragraph.push(lines[index]!.trim());
      index += 1;
    }
    blocks.push({ type: "paragraph", text: paragraph.join(" ") });
  }

  return blocks;
}

/** Allow only safe link targets. Everything else renders as text. */
export function safeHref(href: string): string | null {
  const value = href.trim();
  if (!value || /[\u0000-\u001f\u007f]/.test(value)) return null;
  if (value.startsWith("#")) return value;
  if (value.startsWith("/")) {
    if (value.startsWith("//") || value.includes("\\")) return null;
    try {
      const base = "https://ppipac.invalid";
      const url = new URL(value, base);
      return url.origin === base && url.pathname.startsWith("/") ? value : null;
    } catch {
      return null;
    }
  }
  if (/^https?:\/\//i.test(value)) {
    return resolveLinkTarget(value)?.href ?? null;
  }
  if (/^mailto:/i.test(value)) {
    if (/[\s<>"'\x60]/.test(value)) return null;
    return value;
  }
  return null;
}
