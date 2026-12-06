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
  "AGPL.MD": "agpl",
};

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
            className="rounded-[2px] bg-paper-sunk px-1 py-0.5 font-mono text-[0.8125rem] text-ink"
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
              className="underline decoration-edge underline-offset-[0.18em] hover:decoration-signal"
            >
              {renderInline(node.children, key)}
            </a>
          );
        }
        return (
          <Link
            key={key}
            href={href}
            className="underline decoration-edge underline-offset-[0.18em] hover:decoration-signal"
          >
            {renderInline(node.children, key)}
          </Link>
        );
      }
    }
  });
}

function headingClass(level: number): string {
  if (level === 1) return "text-3xl font-semibold tracking-[-0.03em] text-ink";
  if (level === 2)
    return "mt-10 border-t border-rule pt-7 text-xl font-semibold tracking-tight text-ink";
  return "mt-7 text-md font-semibold text-ink";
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
        <p key={key} className="mt-4 text-sm leading-6 text-moss">
          {renderInline(parseInline(block.text), key)}
        </p>
      );
    case "list": {
      const Tag = block.ordered ? "ol" : "ul";
      return (
        <Tag
          key={key}
          className={`mt-4 space-y-1.5 pl-5 text-sm leading-6 text-moss ${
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
          className="mt-4 border-l-2 border-signal pl-4 text-sm leading-6 text-moss"
        >
          {renderInline(parseInline(block.text), key)}
        </blockquote>
      );
    case "code":
      return (
        <pre
          key={key}
          className="mt-4 overflow-x-auto border border-rule bg-paper-sunk p-3 text-xs leading-5 text-ink"
        >
          <code>{block.code}</code>
        </pre>
      );
    case "table":
      return (
        <div key={key} className="mt-4 overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs leading-5 text-moss">
            <thead>
              <tr className="border-b border-edge">
                {block.head.map((cell, cellIndex) => (
                  <th
                    key={`${key}-h-${cellIndex}`}
                    className="px-2 py-2 align-bottom font-semibold text-ink first:pl-0"
                  >
                    {renderInline(parseInline(cell), `${key}-h-${cellIndex}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, rowIndex) => (
                <tr key={`${key}-r-${rowIndex}`} className="border-b border-rule align-top">
                  {row.map((cell, cellIndex) => (
                    <td
                      key={`${key}-r-${rowIndex}-${cellIndex}`}
                      className="px-2 py-2 first:pl-0"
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
      return <hr key={key} className="my-8 border-rule" />;
  }
}

export function LegalMarkdown({ source }: { source: string }) {
  return <div>{parseMarkdown(source).map(renderBlock)}</div>;
}
