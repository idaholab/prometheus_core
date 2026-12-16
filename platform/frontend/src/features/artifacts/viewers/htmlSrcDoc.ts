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
 * src/features/artifacts/viewers/htmlSrcDoc.ts
 *
 * Builds the `srcdoc` of `HtmlViewerElement`'s sandboxed frame from an agent's HTML page.
 * The text is parsed with `DOMParser`, whose document runs no script and loads nothing.
 * A CSP `<meta>` goes first in `<head>`, so the framed page loads nothing from the network,
 * and every link that is not an in-page anchor opens in a new tab with
 * `rel="noopener noreferrer"`; `#` and `about:srcdoc#` links still scroll inside the frame. Only `http:`,
 * `https:` and `mailto:` links navigate; any other target (`javascript:`, `data:`, a relative
 * path) loses its `href` and stays as plain text, so the boundary does not rest on how each
 * browser treats a popup that escapes the sandbox. "Every link" is each
 * element that navigates on a click: HTML `<a href>` and `<area href>`, and SVG `<a>` (inline
 * `<svg>` parses into the SVG namespace) with `href` or `xlink:href`; SVG `<a>` takes `target`
 * and `rel` as plain attributes too. A form cannot navigate: the CSP's `form-action 'none'`
 * blocks every submission.
 *
 * A `srcdoc` document's base URL is the embedding page's URL, so without help `#findings`
 * resolves to the app's own URL and the click navigates the frame away (to an app page that
 * cannot load in the opaque-origin sandbox, leaving it blank). `<base href="about:srcdoc">`,
 * right after the CSP meta, makes `#id` resolve to `about:srcdoc#id`, a same-document
 * fragment scroll. Any `<base>` the page brings is removed first: the first `<base href>`
 * wins, and an agent's base could otherwise point relative and `#` links at another site.
 * Absolute links and `data:` URLs do not depend on the base.
 *
 * The CSP cannot stop everything a parsed page can ask for, so the elements that navigate or
 * reach the network on their own are removed: `<meta http-equiv="refresh">` (a timed
 * redirect of the frame) and `<link rel>` hints that open connections (`prefetch`,
 * `dns-prefetch`, `preconnect`, `prerender`). Browsers differ on whether the CSP covers them.
 *
 * The work is one parse, a few queries and one serialization, so it stays linear in the page
 * size.
 */

/** The frame's CSP: no network loads; inline styles and `data:` images and fonts only. */
export const HTML_FRAME_CSP =
  "default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:; form-action 'none'";

const XLINK_NS = "http://www.w3.org/1999/xlink";

/** Elements that navigate or open a connection by themselves, whatever the CSP says. */
const SELF_ACTING = [
  'meta[http-equiv="refresh" i]',
  'link[rel~="prefetch" i]',
  'link[rel~="dns-prefetch" i]',
  'link[rel~="preconnect" i]',
  'link[rel~="prerender" i]',
].join(", ");

/** Link targets that may leave the page; everything else is made inert. */
const NAVIGABLE = /^(?:https?|mailto):/i;

/** In-page links scroll the frame: `#id`, or the same anchor written against the srcdoc base. */
const IN_PAGE = /^(?:about:srcdoc)?#/i;

/** A URL as the browser reads it: tabs and newlines removed, spaces and controls trimmed. */
function normalizeUrl(value: string): string {
  // eslint-disable-next-line no-control-regex -- the URL parser strips exactly these
  return value.replace(/[\t\n\r]/g, "").replace(/^[\u0000-\u0020]+|[\u0000-\u0020]+$/g, "");
}

/** Remove each `href` / `xlink:href` that is neither in-page nor navigable; true if one survives. */
function keepNavigableHref(link: Element): boolean {
  let navigates = false;
  for (const [ns, name] of [
    [null, "href"],
    [XLINK_NS, "href"],
  ] as const) {
    const raw = link.getAttributeNS(ns, name);
    if (raw === null) continue;
    const href = normalizeUrl(raw);
    if (IN_PAGE.test(href)) continue;
    if (NAVIGABLE.test(href)) navigates = true;
    else link.removeAttributeNS(ns, name);
  }
  return navigates;
}

export function buildSrcDoc(html: string): string {
  const doc = new DOMParser().parseFromString(html, "text/html");

  const csp = doc.createElement("meta");
  csp.httpEquiv = "Content-Security-Policy";
  csp.content = HTML_FRAME_CSP;
  doc.head.prepend(csp);

  for (const selfActing of doc.querySelectorAll(SELF_ACTING)) selfActing.remove();
  for (const agentBase of doc.querySelectorAll("base")) agentBase.remove();
  const base = doc.createElement("base");
  base.href = "about:srcdoc";
  csp.after(base);

  // `a` matches both HTML and SVG `<a>`; the namespace-aware check finds `xlink:href`.
  for (const link of doc.querySelectorAll("a, area")) {
    if (!keepNavigableHref(link)) continue;
    link.setAttribute("target", "_blank");
    link.setAttribute("rel", "noopener noreferrer");
  }

  return "<!doctype html>" + doc.documentElement.outerHTML;
}
