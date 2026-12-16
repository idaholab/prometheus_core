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

/* The HTML viewer fetches an agent's page from its content URL and shows it in a sandboxed
 * frame: the frame's attributes and its `srcdoc` need a live React tree to check. */
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, test, vi } from "vitest";
import { FRAME_SANDBOX, HtmlViewerElement, MAX_PREVIEW_CHARS } from "./HtmlViewerElement.tsx";
import { HTML_FRAME_CSP } from "./htmlSrcDoc.ts";

/** Render the viewer for the element the artifact adapter builds for an `html` artifact. */
const renderHtmlViewer = (props: Record<string, unknown>) =>
  render(<HtmlViewerElement element={{ type: "custom", name: "HtmlViewer", props }} />);

/** Stub `fetch` with a call that stays pending until the test answers it. */
function stubFetch() {
  let answer: (res: Response) => void = () => {};
  const fetchMock = vi.fn<typeof fetch>(
    () =>
      new Promise<Response>((resolve) => {
        answer = resolve;
      }),
  );
  vi.stubGlobal("fetch", fetchMock);
  return { fetchMock, respond: (body: string, init?: ResponseInit) => answer(new Response(body, init)) };
}

const SVG_NS = "http://www.w3.org/2000/svg";
const XLINK_NS = "http://www.w3.org/1999/xlink";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("html_viewer_renders_sandboxed", () => {
  const CONTENT_URL = "/api/artifacts/X/content";
  const NAME = "Findings brief";
  const PAGE = [
    "<!doctype html><html><head><title>Brief</title><style>h1 { color: teal; }</style></head>",
    '<body><h1>Reactor findings</h1><a href="https://example.com">Example</a> <a href="#findings">Jump</a>',
    '<h2 id="findings">Findings</h2></body></html>',
  ].join("");

  test("a fetched page shows Loading… first, then a sandboxed frame with the CSP meta first and external links in a new tab", async () => {
    const { fetchMock, respond } = stubFetch();
    renderHtmlViewer({ title: NAME, url: CONTENT_URL });

    expect(screen.getByText("Loading…")).toBeInTheDocument();
    expect(screen.queryByTitle(NAME)).not.toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(CONTENT_URL, expect.objectContaining({ credentials: "include" }));

    respond(PAGE);
    const frame = await screen.findByTitle(NAME);
    expect(screen.queryByText("Loading…")).not.toBeInTheDocument();
    expect(frame.tagName).toBe("IFRAME");

    expect(frame).toHaveAttribute("sandbox", FRAME_SANDBOX);
    const grants = (frame.getAttribute("sandbox") ?? "").split(/\s+/);
    expect(grants).toEqual(["allow-popups", "allow-popups-to-escape-sandbox"]);
    expect(grants).not.toContain("allow-scripts");
    expect(grants).not.toContain("allow-same-origin");
    expect(frame).toHaveAttribute("referrerpolicy", "no-referrer");

    const srcdoc = frame.getAttribute("srcdoc") ?? "";
    // The parsed srcdoc is another document, which jest-dom's element matchers reject.
    const doc = new DOMParser().parseFromString(srcdoc, "text/html");
    const first = doc.head.firstElementChild;
    expect(first?.tagName).toBe("META");
    expect(first?.getAttribute("http-equiv")).toBe("Content-Security-Policy");
    expect(first?.getAttribute("content")).toBe(HTML_FRAME_CSP);
    // `#findings` must resolve inside the frame, not against the app URL.
    const base = first?.nextElementSibling;
    expect(base?.tagName).toBe("BASE");
    expect(base?.getAttribute("href")).toBe("about:srcdoc");
    expect(doc.querySelectorAll("base")).toHaveLength(1);
    expect(doc.head.querySelector("title")?.textContent).toBe("Brief");
    expect(srcdoc.indexOf("Content-Security-Policy")).toBeGreaterThan(-1);
    expect(srcdoc.indexOf("Content-Security-Policy")).toBeLessThan(srcdoc.indexOf("Reactor findings"));

    const external = doc.querySelector('a[href="https://example.com"]');
    expect(external?.getAttribute("target")).toBe("_blank");
    expect(external?.getAttribute("rel")).toBe("noopener noreferrer");
    const anchor = doc.querySelector('a[href="#findings"]');
    expect(anchor).not.toBeNull();
    expect(anchor?.hasAttribute("target")).toBe(false);

    const open = screen.getByRole("link", { name: `Open ${NAME} in a new tab` });
    expect(open).toHaveAttribute("href", CONTENT_URL);
    expect(open).toHaveAttribute("target", "_blank");
    expect(open).toHaveAttribute("rel", "noopener noreferrer");
    expect(screen.getByRole("link", { name: `Download ${NAME}` })).toHaveAttribute("href", CONTENT_URL);
  });

  test("image-map areas and SVG links open in a new tab; an SVG # link stays in the frame", async () => {
    const { respond } = stubFetch();
    renderHtmlViewer({ title: NAME, url: CONTENT_URL });

    respond(
      PAGE.replace(
        "</body>",
        [
          '<img src="data:image/png;base64,AA==" alt="Plant map" usemap="#plant">',
          '<map name="plant"><area shape="rect" coords="0,0,10,10" href="https://example.com/area" alt="Area"></map>',
          '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">',
          '<a xlink:href="https://example.com/svgx"><text>X</text></a>',
          '<a href="https://example.com/svgh"><text>H</text></a>',
          '<a href="#findings"><text>Jump</text></a>',
          "</svg></body>",
        ].join(""),
      ),
    );
    const frame = await screen.findByTitle(NAME);
    const doc = new DOMParser().parseFromString(frame.getAttribute("srcdoc") ?? "", "text/html");

    const area = doc.querySelector("area");
    expect(area?.getAttribute("href")).toBe("https://example.com/area");
    expect(area?.getAttribute("target")).toBe("_blank");
    expect(area?.getAttribute("rel")).toBe("noopener noreferrer");

    // DOMParser puts an inline SVG's <a> in the SVG namespace, and xlink:href in the XLink one.
    const svgLinks = [...doc.getElementsByTagNameNS(SVG_NS, "a")];
    expect(svgLinks).toHaveLength(3);
    const [xlinked, plain, inPage] = svgLinks;
    expect(xlinked.getAttributeNS(XLINK_NS, "href")).toBe("https://example.com/svgx");
    expect(plain.getAttribute("href")).toBe("https://example.com/svgh");
    expect(inPage.getAttribute("href")).toBe("#findings");
    for (const link of [xlinked, plain]) {
      expect(link.getAttribute("target")).toBe("_blank");
      expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    }
    expect(inPage.hasAttribute("target")).toBe(false);
  });

  test("a page's own <base> is dropped, so the about:srcdoc base after the CSP meta is the only one", async () => {
    const { respond } = stubFetch();
    renderHtmlViewer({ title: NAME, url: CONTENT_URL });

    respond(PAGE.replace("<head>", '<head><base href="https://evil.example/">'));
    const frame = await screen.findByTitle(NAME);
    const srcdoc = frame.getAttribute("srcdoc") ?? "";
    expect(srcdoc).not.toContain("evil.example");

    const doc = new DOMParser().parseFromString(srcdoc, "text/html");
    const bases = doc.querySelectorAll("base");
    expect(bases).toHaveLength(1);
    expect(bases[0].getAttribute("href")).toBe("about:srcdoc");
    expect(doc.head.firstElementChild?.getAttribute("http-equiv")).toBe("Content-Security-Policy");
    expect(doc.head.firstElementChild?.nextElementSibling).toBe(bases[0]);
  });

  test.each([
    [{ type: "custom", name: "brief.html" }, "brief.html"],
    [{ type: "custom" }, "Page"],
  ])("with no props and no title, the card is named from the element, else 'Page'", (element, label) => {
    const fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", fetchMock);
    render(<HtmlViewerElement element={element} />);

    expect(screen.getByText(label)).toBeInTheDocument();
    expect(screen.getByText("Empty file")).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test.each([
    ["javascript:", "javascript:alert(1)"],
    ["javascript: hidden by a tab and spaces", "  java\tscript:alert(1)"],
    ["data:", "data:text/html,<script>alert(1)</script>"],
    ["vbscript:", "vbscript:msgbox(1)"],
    ["file:", "file:///etc/passwd"],
    ["a relative path", "./other.html"],
    ["an empty href", ""],
  ])("a %s link loses its href and opens nothing", async (_label, href) => {
    const { respond } = stubFetch();
    renderHtmlViewer({ title: NAME, url: CONTENT_URL });

    respond(
      PAGE.replace(
        "</body>",
        `<a id="bad" href="${href}">Bad</a><svg xmlns="${SVG_NS}" xmlns:xlink="${XLINK_NS}">` +
          `<a id="badsvg" xlink:href="${href}"><text>B</text></a></svg>` +
          `<map name="m"><area id="badarea" href="${href}" alt="B"></map></body>`,
      ),
    );
    const doc = new DOMParser().parseFromString(
      (await screen.findByTitle(NAME)).getAttribute("srcdoc") ?? "",
      "text/html",
    );

    for (const id of ["bad", "badsvg", "badarea"]) {
      const link = doc.getElementById(id);
      expect(link, id).not.toBeNull();
      expect(link?.hasAttribute("href"), id).toBe(false);
      expect(link?.getAttributeNS(XLINK_NS, "href"), id).toBeNull();
      expect(link?.hasAttribute("target"), id).toBe(false);
    }
    expect(doc.getElementById("bad")?.textContent).toBe("Bad");
  });

  test("an about:srcdoc# link is in-page: it keeps its href and gets no new-tab target", async () => {
    const { respond } = stubFetch();
    renderHtmlViewer({ title: NAME, url: CONTENT_URL });

    respond(PAGE.replace("</body>", '<a id="self" href="about:srcdoc#findings">Back</a></body>'));
    const doc = new DOMParser().parseFromString(
      (await screen.findByTitle(NAME)).getAttribute("srcdoc") ?? "",
      "text/html",
    );

    const self = doc.getElementById("self");
    expect(self?.getAttribute("href")).toBe("about:srcdoc#findings");
    expect(self?.hasAttribute("target")).toBe(false);
  });

  test("http, https and mailto links still open in a new tab, whatever their case", async () => {
    const { respond } = stubFetch();
    renderHtmlViewer({ title: NAME, url: CONTENT_URL });

    respond(
      PAGE.replace(
        "</body>",
        '<a id="h" href="HTTP://example.com/x">H</a><a id="m" href="mailto:ops@example.com">M</a></body>',
      ),
    );
    const doc = new DOMParser().parseFromString(
      (await screen.findByTitle(NAME)).getAttribute("srcdoc") ?? "",
      "text/html",
    );

    expect(doc.getElementById("h")?.getAttribute("href")).toBe("HTTP://example.com/x");
    expect(doc.getElementById("m")?.getAttribute("href")).toBe("mailto:ops@example.com");
    for (const id of ["h", "m"]) expect(doc.getElementById(id)?.getAttribute("target")).toBe("_blank");
  });

  test("refresh metas and connection hints are removed, so the page cannot redirect or reach the network", async () => {
    const { respond } = stubFetch();
    renderHtmlViewer({ title: NAME, url: CONTENT_URL });

    respond(
      PAGE.replace(
        "<head>",
        [
          "<head>",
          '<meta http-equiv="Refresh" content="0; url=https://evil.example/">',
          '<link rel="prefetch" href="https://evil.example/a">',
          '<link rel="DNS-Prefetch" href="https://evil.example">',
          '<link rel="preconnect" href="https://evil.example">',
          '<link rel="prerender" href="https://evil.example/b">',
          '<meta name="description" content="kept">',
        ].join(""),
      ),
    );
    const srcdoc = (await screen.findByTitle(NAME)).getAttribute("srcdoc") ?? "";
    expect(srcdoc).not.toContain("evil.example");

    const doc = new DOMParser().parseFromString(srcdoc, "text/html");
    expect(doc.querySelectorAll("link")).toHaveLength(0);
    expect(doc.querySelector('meta[name="description"]')?.getAttribute("content")).toBe("kept");
  });

  test("Expand is a keyboard toggle that makes the frame 85vh tall and back", async () => {
    const user = userEvent.setup();
    const { respond } = stubFetch();
    renderHtmlViewer({ title: NAME, url: CONTENT_URL });

    respond(PAGE);
    const box = (await screen.findByTitle(NAME)).parentElement!;
    const expand = screen.getByRole("button", { name: `Expand ${NAME}` });
    expect(expand).toHaveAttribute("aria-pressed", "false");
    expect(box).toHaveClass("h-[600px]");

    expand.focus();
    await user.keyboard("{Enter}");
    // A toggle keeps its name; aria-pressed carries the state.
    expect(expand).toHaveAttribute("aria-pressed", "true");
    expect(expand).toHaveAccessibleName(`Expand ${NAME}`);
    expect(box).toHaveClass("h-[85vh]");
    expect(box).not.toHaveClass("h-[600px]");

    await user.keyboard(" ");
    expect(expand).toHaveAttribute("aria-pressed", "false");
    expect(box).toHaveClass("h-[600px]");
  });

  test("a 500 shows the error row with Download still offered, and no frame", async () => {
    const { respond } = stubFetch();
    renderHtmlViewer({ title: NAME, url: CONTENT_URL });

    respond("server error", { status: 500 });
    expect(await screen.findByText("Couldn't load this file.")).toBeInTheDocument();
    expect(screen.queryByText("Loading…")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: `Download ${NAME}` })).toHaveAttribute("href", CONTENT_URL);
    expect(screen.queryByTitle(NAME)).not.toBeInTheDocument();
  });

  test("a 5 MB body under MAX_PREVIEW_CHARS renders in the frame", async () => {
    const { respond } = stubFetch();
    renderHtmlViewer({ title: NAME, url: CONTENT_URL });

    respond("a".repeat(5 * 1024 * 1024));
    expect((await screen.findByTitle(NAME)).tagName).toBe("IFRAME");
    expect(screen.queryByText(/This page is too large to preview/)).not.toBeInTheDocument();
  });

  test("a body one character over MAX_PREVIEW_CHARS shows the too-large row, no frame, and keeps Open and Download", async () => {
    const { respond } = stubFetch();
    renderHtmlViewer({ title: NAME, url: CONTENT_URL });

    respond("a".repeat(MAX_PREVIEW_CHARS + 1));
    expect(await screen.findByText(/This page is too large to preview \(20\.0 MB\)/)).toBeInTheDocument();
    expect(screen.queryByTitle(NAME)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: `Expand ${NAME}` })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: `Open ${NAME} in a new tab` })).toHaveAttribute(
      "href",
      CONTENT_URL,
    );
    expect(screen.getByRole("link", { name: `Download ${NAME}` })).toHaveAttribute("href", CONTENT_URL);
  });
});
