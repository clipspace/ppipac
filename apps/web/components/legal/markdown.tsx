// Co-created by ai DeepSeek V4.1 Flash 1017
import Link from "next/link";
import type { ReactNode } from "react";

import {
  parseInline,
  parseMarkdown,
  safeHref,
  type BlockNode,
  type InlineNode,
} from "@/lib/legal-markdown";

const LEGAL_FILES: Record<string, string> = {
  "PRIVACY.MD": "privacy",
  "TERMS.MD": "terms",
  "THIRD-PARTY.MD": "third-party",
  "STORAGE.MD": "storage",
  "FSL.MD": "fsl",
};

const FOCUS_RING =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper";

const LINK_CLASS = [
  "rounded-[2px] text-ink underline decoration-edge underline-offset-[0.18em] transition-colors",
  "hover:text-signal hover:decoration-signal",
  FOCUS_RING,
].join(" ");

function legalHref(href: string): string | null {
  const value = href.trim();
  const file = value.match(/^(?:\.\/)?([A-Za-z-]+\.md)(#.*)?$/);
  if (file) {
    const slug = LEGAL_FILES[file[1]!.toUpperCase()];
    if (slug) return `/legal/${slug}${file[2] ?? ""}`;
  }
  if (value === "../../LICENSE") {
    return "https://github.com/clipspace/ppipac/blob/HEAD/LICENSE";
  }
  return safeHref(value);
}

function renderInline(nodes: InlineNode[], keyPrefix: string): ReactNode[] {
  return nodes.map((node, index) => {
    const key = `${keyPrefix}-${index}`;
    switch (node.type) {
      case "text":
        return <span key={key}>{node.value}</span>;
      case "code":
        return (
          <code
            key={key}
            className="rounded-[var(--radius-compact)] border border-rule bg-paper-sunk px-1.5 py-0.5 font-mono text-[0.85em] text-ink"
          >
            {node.value}
          </code>
        );
      case "strong":
        return (
          <strong key={key} className="font-semibold text-ink">
            {renderInline(node.children, key)}
          </strong>
        );
      case "em":
        return <em key={key}>{renderInline(node.children, key)}</em>;
      case "link": {
        const href = legalHref(node.href);
        if (!href) return <span key={key}>{renderInline(node.children, key)}</span>;
        if (/^https?:\/\//i.test(href)) {
          return (
            <a
              key={key}
              href={href}
              target="_blank"
              rel="noreferrer"
              className={LINK_CLASS}
            >
              {renderInline(node.children, key)}
            </a>
          );
        }
        return (
          <Link key={key} href={href} className={LINK_CLASS}>
            {renderInline(node.children, key)}
          </Link>
        );
      }
    }
  });
}

function headingClass(level: number): string {
  if (level === 1) {
    return "yord-title text-[26px] leading-[1.15] sm:text-[34px] sm:leading-[1.05]";
  }
  if (level === 2) {
    return "yord-section mt-10 border-t border-rule pt-6";
  }
  return "mt-7 text-[16px] leading-[21px] font-semibold text-ink";
}

function renderBlock(block: BlockNode, index: number): ReactNode {
  const key = `block-${index}`;
  switch (block.type) {
    case "heading": {
      const content = renderInline(parseInline(block.text), key);
      if (block.level === 1) {
        return (
          <h1 key={key} className={headingClass(block.level)}>
            {content}
          </h1>
        );
      }
      if (block.level === 2) {
        return (
          <h2 key={key} className={headingClass(block.level)}>
            {content}
          </h2>
        );
      }
      return (
        <h3 key={key} className={headingClass(block.level)}>
          {content}
        </h3>
      );
    }
    case "paragraph":
      return (
        <p
          key={key}
          className="mt-4 max-w-[68ch] text-[16px] leading-[25.6px] text-moss"
        >
          {renderInline(parseInline(block.text), key)}
        </p>
      );
    case "list": {
      const Tag = block.ordered ? "ol" : "ul";
      return (
        <Tag
          key={key}
          className={`mt-4 max-w-[68ch] space-y-1.5 pl-5 text-[16px] leading-[25.6px] text-moss marker:text-faint ${
            block.ordered ? "list-decimal" : "list-disc"
          }`}
        >
          {block.items.map((item, itemIndex) => (
            <li key={`${key}-${itemIndex}`} className="pl-0.5">
              {renderInline(parseInline(item), `${key}-${itemIndex}`)}
            </li>
          ))}
        </Tag>
      );
    }
    case "quote":
      return (
        <blockquote
          key={key}
          className="mt-5 max-w-[68ch] rounded-r-[var(--radius-card)] border-l-2 border-signal bg-wash px-4 py-3 text-[15px] leading-[24px] text-moss"
        >
          {renderInline(parseInline(block.text), key)}
        </blockquote>
      );
    case "code":
      return (
        <pre
          key={key}
          className="mt-5 overflow-x-auto rounded-[var(--radius-card)] border border-rule bg-paper-sunk p-4 font-mono text-[13px] leading-[20px] text-ink"
        >
          <code className="font-mono">{block.code}</code>
        </pre>
      );
    case "table":
      return (
        <div
          key={key}
          className="mt-5 overflow-x-auto rounded-[var(--radius-card)] border border-rule bg-paper-raised"
        >
          <table className="w-full min-w-[34rem] border-collapse text-left text-[13px] leading-[18px] text-moss">
            <thead className="border-b border-rule bg-paper-sunk">
              <tr>
                {block.head.map((cell, cellIndex) => (
                  <th
                    key={`${key}-h-${cellIndex}`}
                    scope="col"
                    className="px-3 py-2.5 align-bottom font-semibold text-ink first:pl-4 last:pr-4"
                  >
                    {renderInline(parseInline(cell), `${key}-h-${cellIndex}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, rowIndex) => (
                <tr
                  key={`${key}-r-${rowIndex}`}
                  className="border-b border-rule align-top last:border-b-0"
                >
                  {row.map((cell, cellIndex) => (
                    <td
                      key={`${key}-r-${rowIndex}-${cellIndex}`}
                      className="px-3 py-2.5 first:pl-4 last:pr-4"
                    >
                      {renderInline(
                        parseInline(cell),
                        `${key}-r-${rowIndex}-${cellIndex}`,
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case "hr":
      return <hr key={key} className="my-8 h-px border-0 bg-rule" />;
  }
}

export function LegalMarkdown({ source }: { source: string }) {
  return <div>{parseMarkdown(source).map(renderBlock)}</div>;
}
