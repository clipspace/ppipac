// Co-created by ai DeepSeek V4.1 Flash 1017
import { describe, expect, it } from "vitest";

import { parseInline, parseMarkdown, safeHref } from "./legal-markdown";

describe("parseMarkdown", () => {
  it("parses headings, paragraphs, and horizontal rules", () => {
    const blocks = parseMarkdown("# Title\n\nA paragraph\nwith two lines.\n\n---\n\n## Next");
    expect(blocks[0]).toEqual({ type: "heading", level: 1, text: "Title" });
    expect(blocks[1]).toEqual({
      type: "paragraph",
      text: "A paragraph with two lines.",
    });
    expect(blocks[2]).toEqual({ type: "hr" });
    expect(blocks[3]).toEqual({ type: "heading", level: 2, text: "Next" });
  });

  it("does not render an HTML comment header", () => {
    const blocks = parseMarkdown(
      "<!-- Co-created by ai DeepSeek V4.1 Flash 1017 -->\n\n# Title",
    );
    expect(blocks).toEqual([{ type: "heading", level: 1, text: "Title" }]);
  });

  it("parses unordered and ordered lists", () => {
    const blocks = parseMarkdown("- one\n- two\n\n1. first\n2. second");
    expect(blocks).toEqual([
      { type: "list", ordered: false, items: ["one", "two"] },
      { type: "list", ordered: true, items: ["first", "second"] },
    ]);
  });

  it("parses blockquotes and fenced code", () => {
    const blocks = parseMarkdown("> quote line\n> second line\n\n```ts\nconst x = 1;\n```");
    expect(blocks[0]).toEqual({ type: "quote", text: "quote line second line" });
    expect(blocks[1]).toEqual({
      type: "code",
      language: "ts",
      code: "const x = 1;",
    });
  });

  it("parses GFM tables", () => {
    const blocks = parseMarkdown(
      "| Package | Licence |\n| --- | --- |\n| `next` | MIT |\n| `libsignal` | GPL-3.0 |",
    );
    expect(blocks).toEqual([
      {
        type: "table",
        head: ["Package", "Licence"],
        rows: [
          ["`next`", "MIT"],
          ["`libsignal`", "GPL-3.0"],
        ],
      },
    ]);
  });

  it("does not treat a horizontal rule as a table separator", () => {
    const blocks = parseMarkdown("Text\n\n---\n\nMore");
    expect(blocks.map((block) => block.type)).toEqual([
      "paragraph",
      "hr",
      "paragraph",
    ]);
  });
});

describe("parseInline", () => {
  it("parses code, bold, italic, and links", () => {
    const nodes = parseInline("Use `npm` and **bold** plus *italic* [docs](/legal).");
    expect(nodes).toEqual([
      { type: "text", value: "Use " },
      { type: "code", value: "npm" },
      { type: "text", value: " and " },
      { type: "strong", children: [{ type: "text", value: "bold" }] },
      { type: "text", value: " plus " },
      { type: "em", children: [{ type: "text", value: "italic" }] },
      { type: "text", value: " " },
      {
        type: "link",
        href: "/legal",
        children: [{ type: "text", value: "docs" }],
      },
      { type: "text", value: "." },
    ]);
  });

  it("leaves intraword underscores alone", () => {
    expect(parseInline("snake_case_name")).toEqual([
      { type: "text", value: "snake_case_name" },
    ]);
  });
});

describe("safeHref", () => {
  it("allows relative, http(s), and mailto links", () => {
    expect(safeHref("/legal/privacy")).toBe("/legal/privacy");
    expect(safeHref("#section")).toBe("#section");
    expect(safeHref("https://example.com")).toBe("https://example.com");
    expect(safeHref("mailto:privacy@example.invalid")).toBe(
      "mailto:privacy@example.invalid",
    );
  });

  it("rejects scripts and unknown protocols", () => {
    expect(safeHref("javascript:alert(1)")).toBeNull();
    expect(safeHref("data:text/html,hi")).toBeNull();
    expect(safeHref("")).toBeNull();
  });

  it("rejects protocol-relative, backslash, credentialed and private links", () => {
    for (const href of [
      "//evil.com",
      "/\\evil.com",
      "https://user:pass@example.com/",
      "https://paypal.com@evil.com/login",
      "http://127.0.0.1:8080/",
      "http://localhost:3000/",
      "/legal\n/evil",
      "mailto:privacy@example.invalid\nBcc: x@y.invalid",
    ]) {
      expect(safeHref(href), href).toBeNull();
    }
    expect(safeHref("/legal/privacy?lang=en#top")).toBe(
      "/legal/privacy?lang=en#top",
    );
  });
});
