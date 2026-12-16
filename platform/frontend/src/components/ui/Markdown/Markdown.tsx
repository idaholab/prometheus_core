// This file is part of Prometheus
// https://inl.gov/super-intelligence/prometheus/
//
// Copyright 2026 Battelle Energy Alliance, LLC
// All rights reserved, see NOTICE.txt for full restrictions
// https://github.com/idaholab/prometheus_core/blob/main/NOTICE.txt
//
// Licensed under the MIT License, please see LICENSE for details
// https://github.com/idaholab/prometheus_core/blob/main/LICENSE
//
// SPDX-License-Identifier: MIT

/**
 * Shared GitHub-flavored-markdown renderer.
 *
 * Extracted from Chat.tsx so the assistant bubbles and the ReportElement viewer
 * (Step 05 artifact adapter) render markdown identically — same code fences with
 * copy buttons, same table/heading styling.
 */

import { type ReactElement, type ReactNode } from "react";
import ReactMarkdown, { type ExtraProps } from "react-markdown";
import remarkGfm from "remark-gfm";
import { CopyButton } from "@/components/ui/CopyButton";
import { dataTableClasses } from "@/components/ui/DataTable/dataTableStyle";

type CodeProps = { children?: ReactNode; className?: string };

/**
 * A fenced block. react-markdown wraps every fence, even a one-line one, in
 * <pre><code>, so the block is decided here, at the <pre>, and not by whether
 * the code has a newline. Inline `code` never reaches this. The code is read
 * from that inner <code>; an empty fence has no text in it.
 */
function CodeBlock({ children }: { children: ReactElement<CodeProps> }) {
  const { className, children: text } = children.props;
  const code = String(text ?? "").replace(/\n$/, "");

  return (
    <div className="relative group my-2">
      <CopyButton
        text={code}
        ariaLabel="Copy code"
        // Its tooltip opens to the left, so it never covers the first line of code
        tooltipPlacement="left"
        // Shown on hover and focus, always on a touch screen (no hover), and while
        // a result shows, so moving the pointer away never hides the check or the X
        className="absolute top-2 right-2 rounded bg-base-300 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100 data-[state=copied]:opacity-100 data-[state=failed]:opacity-100 [@media(hover:none)]:opacity-100"
      />
      <pre className="bg-base-300 rounded p-3 overflow-x-auto text-sm leading-5">
        <code className={className}>{code}</code>
      </pre>
    </div>
  );
}

type CellProps = { children?: ReactNode; style?: React.CSSProperties };

/* A chat table is drawn with DataTable's classes, not with DataTable itself:
 * react-markdown hands over finished cells (inline code, links) as React
 * children, not rows and columns, so there is nothing to sort or search.
 * Headers keep their case, and `style` carries GFM column alignment. */
const tableClasses = dataTableClasses("sm", { uppercaseHeaders: false });

const markdownComponents = {
  // react-markdown only makes a <pre> for a code block, always with one <code>
  // inside (raw HTML in the text stays text), so the child is that element.
  pre: ({ children }: { children?: ReactNode }) => (
    <CodeBlock>{children as ReactElement<CodeProps>}</CodeBlock>
  ),
  // Inline code. Inside a fence, CodeBlock reads this element's own props and
  // draws the code itself, so this styling never applies there.
  code: ({ children, className }: CodeProps) => (
    <code className={`px-1 py-0.5 rounded bg-base-300 text-sm ${className ?? ""}`}>{children}</code>
  ),
  table: ({ children }: { children?: React.ReactNode }) => (
    <div className={`${tableClasses.frame} my-2 overflow-x-auto`}>
      <table className={tableClasses.table}>{children}</table>
    </div>
  ),
  th: ({ children, style }: CellProps) => (
    <th className={tableClasses.th} style={style}>
      {children}
    </th>
  ),
  // Only body rows hover, as in DataTable. GFM's header row is the one row of
  // <th> cells, so a row decides from its own cells and needs no parent.
  tr: ({ children, node }: { children?: ReactNode } & ExtraProps) => {
    const isHeader = node?.children.some((cell) => cell.type === "element" && cell.tagName === "th");
    return <tr className={isHeader ? undefined : tableClasses.tr}>{children}</tr>;
  },
  td: ({ children, style }: CellProps) => (
    <td className={tableClasses.td} style={style}>
      {children}
    </td>
  ),
  h1: ({ children }: { children?: React.ReactNode }) => (
    <h1 className="text-xl font-bold mt-4 mb-2">{children}</h1>
  ),
  h2: ({ children }: { children?: React.ReactNode }) => (
    <h2 className="text-lg font-semibold mt-3 mb-1">{children}</h2>
  ),
  h3: ({ children }: { children?: React.ReactNode }) => (
    <h3 className="text-base font-semibold mt-2 mb-1">{children}</h3>
  ),
  hr: () => <hr className="border-base-300 my-3" />,
  a: ({ href, children }: { href?: string; children?: React.ReactNode }) => (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  ),
};

/** For text an agent shows the user to act on (approval prompts): remote images are
 * not loaded (no tracking pixels), and every link shows where it really goes, so
 * `[the docs](https://evil.example)` can't pass for something else. */
const untrustedComponents = {
  ...markdownComponents,
  img: ({ alt }: { alt?: string }) => <span>[image{alt ? `: ${alt}` : ""}]</span>,
  a: ({ href, children }: { href?: string; children?: React.ReactNode }) => (
    <a href={href} target="_blank" rel="noopener noreferrer nofollow">
      {children}
      {href && String(children) !== href && <span className="text-content-subtle"> ({href})</span>}
    </a>
  ),
};

export function Markdown({ children, untrusted = false }: { children: string; untrusted?: boolean }) {
  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      components={untrusted ? untrustedComponents : markdownComponents}
    >
      {children}
    </ReactMarkdown>
  );
}
