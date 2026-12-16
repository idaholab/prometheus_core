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

import { useMemo, useState } from "react";
import { AlertCircle, ChevronDown, ChevronRight, FileJson } from "lucide-react";
import { CopyButton } from "@/components/ui/CopyButton";
import { toPrettyJson, tokenizeJsonLine, type JsonToken } from "./jsonSyntax";
import type { ViewerProps } from "@/features/artifacts/elements";
import { useArtifactText } from "./useArtifactText";

// Above this size the lines render as plain text: tokenizing every line of a very large
// body would stall the UI thread.
const MAX_HIGHLIGHT_CHARS = 1_000_000;

const TOKEN_CLASS: Record<JsonToken["type"], string> = {
  key: "text-primary-ink",
  string: "text-success-ink",
  number: "text-info-ink",
  boolean: "text-warning-ink",
  null: "text-content-subtle italic",
  punct: "text-content-subtle",
  space: "",
  text: "text-base-content",
};

export function JSONViewer({ element }: ViewerProps) {
  // TODO: confirm the actual prop key the backend sends for the
  // `CollapsibleJson` element in the Agent Output Contract — this assumes
  // `data`, matching the pattern used elsewhere in elements.ts. Same
  // unconfirmed-name situation as IFCViewer. Adjust the fallback chain below
  // once confirmed instead of guessing multiple keys indefinitely.
  const props = element.props ?? {};
  const data = props.data ?? props.json ?? props.content;
  const name = element.name ?? "JSON";
  const defaultCollapsed = Boolean(props.defaultCollapsed);
  const maxHeight = typeof props.maxHeight === "number" ? props.maxHeight : 400;
  const url = typeof props.url === "string" ? props.url : "";

  // A file-backed JSON artifact carries no inline body, only the content proxy URL:
  // fetch it then, and only then, so the inline path makes no network call.
  const hasInline = data !== undefined && data !== null;
  const { text: fetched, loadState } = useArtifactText("", hasInline ? "" : url);
  const source = hasInline ? data : fetched;

  const [expanded, setExpanded] = useState(!defaultCollapsed);

  const { text, valid } = useMemo(() => toPrettyJson(source), [source]);
  const ready = loadState === "idle" && text !== "";
  const lines = useMemo(() => text.split("\n"), [text]);
  const lineTokens = useMemo(
    () => (valid && text.length <= MAX_HIGHLIGHT_CHARS ? lines.map((line) => tokenizeJsonLine(line)) : null),
    [lines, valid, text],
  );

  return (
    <div className="rounded-box border border-base-300 bg-base-200 overflow-hidden text-sm">
      <div className="flex items-center justify-between gap-2 px-3 py-2 bg-base-300">
        <button
          type="button"
          onClick={() => setExpanded((e) => !e)}
          aria-expanded={expanded}
          className="flex min-w-0 items-center gap-1.5 text-base-content focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-primary-mark rounded"
        >
          {expanded ? (
            <ChevronDown size={14} className="shrink-0" />
          ) : (
            <ChevronRight size={14} className="shrink-0" />
          )}
          <FileJson size={14} className="text-content-subtle shrink-0" />
          <span className="font-medium truncate">{name}</span>
          {ready && <span className="badge badge-sm badge-ghost">{lines.length} lines</span>}
          {ready && !valid && <span className="badge badge-sm badge-warning badge-outline">unparsed</span>}
        </button>
        {ready && <CopyButton text={text} label="Copy" ariaLabel="Copy JSON" className="shrink-0" />}
      </div>

      {expanded && loadState === "loading" && (
        <div className="bg-base-100 px-4 py-3 text-sm">
          <span className="text-xs text-content-subtle">Loading…</span>
        </div>
      )}
      {expanded && loadState === "error" && (
        <div className="bg-base-100 px-4 py-3 text-sm">
          <span className="text-xs text-error inline-flex items-center gap-1.5">
            <AlertCircle size={13} />
            Couldn't load this file.
          </span>
        </div>
      )}
      {expanded && loadState === "idle" && text === "" && (
        <div className="bg-base-100 px-4 py-3 text-sm">
          <span className="text-xs text-content-subtle">Empty file</span>
        </div>
      )}
      {expanded && ready && (
        <div className="overflow-y-auto overflow-x-hidden font-mono leading-relaxed" style={{ maxHeight }}>
          {lines.map((line, i) => (
            <div key={i} className="flex items-start px-3 hover:bg-fill-hover">
              <span className="w-8 shrink-0 text-right pr-3 pt-px text-content-subtle select-none">
                {i + 1}
              </span>
              <span className="whitespace-pre-wrap wrap-break-word min-w-0">
                {lineTokens
                  ? lineTokens[i].map((tok, j) => (
                      <span key={j} className={TOKEN_CLASS[tok.type]}>
                        {tok.value}
                      </span>
                    ))
                  : line}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
