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

/* The HTML viewer with a full-size document brief, in a real browser: a 15 MB self-contained
 * page with PNG data-URI figures must parse, serialize and load in its sandboxed frame within
 * the budget. jsdom neither loads a frame nor decodes an image, so only Chromium can time it. */
import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { commands } from "vitest/browser";
import { FRAME_SANDBOX, HtmlViewerElement } from "./HtmlViewerElement";
import { buildSrcDoc } from "./htmlSrcDoc";

const NAME = "Document brief";
const BRIEF_CHARS = 15 * 1024 * 1024;
// A brief loads in well under a second on a laptop; shared CI runners are several times
// slower and noisy, so the budget is wide enough to fail only on a real regression (a
// quadratic parse, a main-thread stall), not on a busy runner.
const LOAD_BUDGET_MS = 15_000;

/** A seeded PRNG (mulberry32): the next byte, 0 to 255, the same sequence on every run. */
function seededBytes(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) & 0xff;
  };
}

/** A real PNG of seeded noise pixels as a data URI; noise does not compress, so it is about 1 MB. */
function noisePng(width: number, height: number): string {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d")!;
  const pixels = context.createImageData(width, height);
  const nextByte = seededBytes(0x5eed);
  for (let i = 0; i < pixels.data.length; i += 4) {
    pixels.data[i] = nextByte();
    pixels.data[i + 1] = nextByte();
    pixels.data[i + 2] = nextByte();
    pixels.data[i + 3] = 255;
  }
  context.putImageData(pixels, 0, 0);
  return canvas.toDataURL("image/png");
}

/** A synthetic brief of at least `minChars`: numbered sections, each with a #sec-N heading,
 * a table and a #fig-N figure, plus a contents list of in-page links. */
function buildBrief(minChars: number): string {
  const figure = noisePng(512, 384);
  const sections: string[] = [];
  let length = 0;
  for (let n = 1; length < minChars; n++) {
    const section = [
      `<section><h2 id="sec-${n}">${n}. Findings for loop ${n}</h2>`,
      `<p>Coolant flow in loop ${n} stayed within limits; see <a href="#fig-${n}">Figure ${n}</a>.</p>`,
      "<table><thead><tr><th>Sensor</th><th>Mean (K)</th><th>Peak (K)</th></tr></thead><tbody>",
      `<tr><td>T-${n}-A</td><td>551.${n}</td><td>563.${n}</td></tr>`,
      `<tr><td>T-${n}-B</td><td>548.${n}</td><td>560.${n}</td></tr></tbody></table>`,
      `<figure id="fig-${n}"><img src="${figure}" alt="Figure ${n}: temperature field of loop ${n}">`,
      `<figcaption>Figure ${n}. Temperature field of loop ${n}.</figcaption></figure></section>`,
    ].join("");
    sections.push(section);
    length += section.length;
  }
  const contents = sections.map((_, i) => `<li><a href="#sec-${i + 1}">Section ${i + 1}</a></li>`).join("");
  return [
    "<!doctype html><html><head><title>Brief</title><style>figure img { max-width: 100%; }</style></head>",
    `<body><h1>Loop performance brief</h1><nav><ol>${contents}</ol></nav>`,
    ...sections,
    "</body></html>",
  ].join("");
}

test("a 15 MB brief with PNG data-URI figures loads in its frame within 15 s", async () => {
  const brief = buildBrief(BRIEF_CHARS);
  expect(brief.length).toBeGreaterThanOrEqual(BRIEF_CHARS);

  // Listen before the frame exists: a frame's load event does not bubble, but it passes the
  // document in the capture phase, so the frame cannot load before the listener is attached.
  let onFrameLoad: (at: number) => void = () => {};
  const frameLoaded = new Promise<number>((resolve) => {
    onFrameLoad = resolve;
  });
  const listener = (event: Event) => {
    if (event.target instanceof HTMLIFrameElement && event.target.title === NAME)
      onFrameLoad(performance.now());
  };
  document.addEventListener("load", listener, true);

  try {
    const start = performance.now();
    render(
      <HtmlViewerElement
        element={{ type: "custom", name: "HtmlViewer", props: { title: NAME, source: brief } }}
      />,
    );
    const frame = screen.getByTitle(NAME);
    const elapsed = (await frameLoaded) - start;

    expect(elapsed, `the frame loaded in ${Math.round(elapsed)} ms`).toBeLessThan(LOAD_BUDGET_MS);
    expect(screen.queryByText(/too large to preview/)).not.toBeInTheDocument();
    expect(frame.tagName).toBe("IFRAME");
    expect((frame.getAttribute("srcdoc") ?? "").length).toBeGreaterThanOrEqual(brief.length);
  } finally {
    document.removeEventListener("load", listener, true);
  }
}, 60_000);

// Regression (B2-F1): a srcdoc document's base URL is the parent's, so `#findings` once
// resolved to the app URL and navigated the frame away, leaving it blank. The viewer's frame
// is sandboxed without allow-same-origin, so a test cannot read its location or scroll; this
// test renders `buildSrcDoc` output in its own unsandboxed, same-origin frame instead (the
// page carries no script), clicks the link through `contentDocument`, and reads the result.
// The sandbox attribute itself is covered by HtmlViewerElement.dom.test.tsx.
test("an in-page #id link in the srcdoc scrolls its own frame and keeps the page", async () => {
  const page = [
    "<!doctype html><html><head><title>Brief</title></head><body>",
    '<a href="#findings">Jump to findings</a>',
    '<div style="height: 3000px">Summary</div>',
    '<h2 id="findings">Findings</h2><p>Loop 2 ran hot.</p></body></html>',
  ].join("");
  let onLoad: () => void = () => {};
  const loaded = new Promise<void>((resolve) => {
    onLoad = resolve;
  });
  render(
    <iframe title="Anchor page" srcDoc={buildSrcDoc(page)} onLoad={() => onLoad()} style={{ height: 200 }} />,
  );
  await loaded;
  const frame = screen.getByTitle("Anchor page") as HTMLIFrameElement;
  const frameWindow = frame.contentWindow!;

  frame.contentDocument!.querySelector<HTMLAnchorElement>('a[href="#findings"]')!.click();

  await expect.poll(() => frameWindow.location.href).toBe("about:srcdoc#findings");
  expect(frameWindow.scrollY).toBeGreaterThan(0);
  expect(frame.contentDocument!.getElementById("findings")?.textContent).toBe("Findings");
  expect(frame.contentDocument!.body.textContent).toContain("Loop 2 ran hot.");
});

// The boundary itself (CI-1): the real viewer, with its real sandbox attribute, given a page
// that tries every way to act. The frame has an opaque origin, so nothing inside it can be
// read; the test watches for side effects instead. A script or handler that ran would post a
// message to the host; a navigation would fire the frame's load event a second time; a load
// that got through would reach the network. Playwright's request log sees a cross-origin
// frame's requests (the host's Performance timeline does not); a load the CSP refuses shows
// there as a request that failed with "csp", so only the others count.
const HOSTILE_ORIGIN = "https://hostile.example";
const HOSTILE = [
  "<!doctype html><html><head><title>Hostile</title>",
  `<meta http-equiv="refresh" content="0; url=${HOSTILE_ORIGIN}/refresh">`,
  `<link rel="prefetch" href="${HOSTILE_ORIGIN}/prefetch">`,
  `<link rel="stylesheet" href="${HOSTILE_ORIGIN}/style.css">`,
  `<script>parent.postMessage("script ran", "*");</script>`,
  `<script src="${HOSTILE_ORIGIN}/script.js"></script>`,
  "</head><body><h1>Static</h1>",
  `<img src="${HOSTILE_ORIGIN}/pixel.png" onerror="parent.postMessage('onerror ran', '*')">`,
  `<img src="data:image/png;base64,AA==" onerror="parent.postMessage('onerror ran', '*')">`,
  `<iframe src="${HOSTILE_ORIGIN}/frame"></iframe>`,
  "</body></html>",
].join("");

test("a hostile page in the viewer's sandboxed frame runs nothing, loads nothing and stays put", async () => {
  const messages: unknown[] = [];
  const onMessage = (event: MessageEvent) => messages.push(event.data);
  window.addEventListener("message", onMessage);

  let loads = 0;
  const listener = (event: Event) => {
    if (event.target instanceof HTMLIFrameElement && event.target.title === "Hostile page") loads += 1;
  };
  document.addEventListener("load", listener, true);
  await commands.startRequestLog(HOSTILE_ORIGIN);

  try {
    render(
      <HtmlViewerElement
        element={{ type: "custom", name: "HtmlViewer", props: { title: "Hostile page", source: HOSTILE } }}
      />,
    );
    const frame = screen.getByTitle("Hostile page") as HTMLIFrameElement;
    await expect.poll(() => loads).toBe(1);
    // The frame's document is cross-origin to the host: proof of the opaque origin.
    expect(frame.contentDocument).toBeNull();

    // Give a refresh, an image error or a late script time to act, then look for any trace.
    await new Promise((resolve) => setTimeout(resolve, 1500));
    expect(messages, "a script or handler posted from the frame").toEqual([]);
    expect(loads, "the frame navigated after its first load").toBe(1);
  } finally {
    const requests = await commands.stopRequestLog(HOSTILE_ORIGIN);
    window.removeEventListener("message", onMessage);
    document.removeEventListener("load", listener, true);
    expect(requests, "a request the CSP did not block").toEqual([]);
  }
}, 15_000);

// The sandbox attribute on its own: with no CSP at all, the viewer's frame must still run no
// script and keep its document out of the host's reach, so neither layer leans on the other.
test("the viewer's frame sandbox alone stops scripts and keeps the origin opaque", async () => {
  const messages: unknown[] = [];
  const onMessage = (event: MessageEvent) => messages.push(event.data);
  window.addEventListener("message", onMessage);
  let loaded = false;
  try {
    render(
      <iframe
        title="Sandbox only"
        sandbox={FRAME_SANDBOX}
        srcDoc={`<script>parent.postMessage("script ran", "*")</script><img src="data:," onerror="parent.postMessage('onerror ran', '*')">`}
        onLoad={() => (loaded = true)}
      />,
    );
    await expect.poll(() => loaded).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(messages, "a script ran in the sandboxed frame").toEqual([]);
    expect((screen.getByTitle("Sandbox only") as HTMLIFrameElement).contentDocument).toBeNull();
  } finally {
    window.removeEventListener("message", onMessage);
  }
});
