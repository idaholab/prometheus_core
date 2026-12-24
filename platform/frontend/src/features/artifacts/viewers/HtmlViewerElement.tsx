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
 * src/features/artifacts/viewers/HtmlViewerElement.tsx
 *
 * Renders an `html` artifact (render_hint === "html"), a self-contained HTML page, inline in
 * a sandboxed frame. Like `CodeElement`, it uses the inline `source` when present and
 * otherwise fetches the page from the content proxy (the artifact's `content_url`), and it
 * sits in `ArtifactTextCard`, so loading, error, empty, copy and Download come from there.
 *
 * Security: agent HTML is untrusted.
 * - The frame's `sandbox` grants no `allow-scripts`, so the page runs no script, and no
 *   `allow-same-origin`, so the document has an opaque origin and cannot reach the app's
 *   cookies, storage, DOM or API.
 * - `buildSrcDoc` puts a CSP `<meta>` (`HTML_FRAME_CSP`) first in `<head>`, so the page loads
 *   nothing from the network: only inline styles and `data:` images and fonts.
 * - Every link that is not an in-page anchor opens in a new tab with
 *   `rel="noopener noreferrer"`; popups may escape the sandbox, so the new tab is a normal page.
 *   `#` links scroll inside the frame because `buildSrcDoc` sets `<base href="about:srcdoc">`
 *   (a srcdoc page otherwise resolves them against the app's URL and navigates away).
 * - **Open** and Download go to the content route, which serves HTML with a
 *   `Content-Security-Policy: sandbox allow-popups; ...` header and `X-Content-Type-Options:
 *   nosniff`, so the page is sandboxed in a new tab as well, and a link clicked there opens
 *   in the same sandbox (only the frame lets its popups escape).
 *
 * The frame cannot fit its content's height (without `allow-same-origin` the host cannot
 * read the document), so it is 600 px high. The user drags it to resize, or presses
 * **Expand** (a toggle button, so the keyboard and screen readers reach it too) to make it
 * 85% of the window's height. A body over
 * `MAX_PREVIEW_CHARS` is never parsed; the card offers Open and Download instead.
 */

import { useMemo, useState } from "react";
import { ExternalLink, Globe, Maximize2, Minimize2 } from "lucide-react";
import { buttonClassName } from "@/components/ui/Button";
import type { ViewerProps } from "@/features/artifacts/elements";
import { ArtifactTextCard } from "./ArtifactTextCard";
import { buildSrcDoc } from "./htmlSrcDoc";
import { useArtifactText } from "./useArtifactText";

/** The frame's sandbox: popups only; no scripts and no same-origin access. */
export const FRAME_SANDBOX = "allow-popups allow-popups-to-escape-sandbox";

/** Pages longer than this are not previewed. It counts UTF-16 code units (`string.length`), not bytes. */
export const MAX_PREVIEW_CHARS = 20 * 1024 * 1024;

interface HtmlProps {
  source?: string;
  title?: string;
  url?: string;
}

export function HtmlViewerElement({ element }: ViewerProps) {
  const { source = "", title, url = "" } = (element.props ?? {}) as HtmlProps;
  const name = title || element.name || "Page";

  const { text, loadState } = useArtifactText(source, url);
  const tooLarge = text.length > MAX_PREVIEW_CHARS;
  const srcDoc = useMemo(() => (text && !tooLarge ? buildSrcDoc(text) : ""), [text, tooLarge]);

  const [tall, setTall] = useState(false);

  const open = url ? (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className={buttonClassName({ variant: "ghost", size: "xs" })}
      aria-label={`Open ${name} in a new tab`}
    >
      <ExternalLink size={13} />
      Open
    </a>
  ) : null;

  const actions = (
    <>
      {!tooLarge && (
        <button
          type="button"
          onClick={() => setTall((t) => !t)}
          className={buttonClassName({ variant: "ghost", size: "xs" })}
          aria-pressed={tall}
          aria-label={`Expand ${name}`}
        >
          {tall ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
          Expand
        </button>
      )}
      {open}
    </>
  );

  return (
    <ArtifactTextCard name={name} icon={Globe} url={url} text={text} loadState={loadState} actions={actions}>
      {tooLarge ? (
        <div className="bg-base-100 px-4 py-3 text-sm">
          <span className="text-xs text-content-subtle">
            This page is too large to preview ({(text.length / (1024 * 1024)).toFixed(1)} MB). Download it to
            view.
          </span>
        </div>
      ) : (
        <div className={`resize-y overflow-hidden ${tall ? "h-[85vh]" : "h-[600px]"} min-h-48 bg-white`}>
          <iframe
            title={name}
            sandbox={FRAME_SANDBOX}
            referrerPolicy="no-referrer"
            srcDoc={srcDoc}
            className="block w-full h-full border-0"
          />
        </div>
      )}
    </ArtifactTextCard>
  );
}

export default HtmlViewerElement;
