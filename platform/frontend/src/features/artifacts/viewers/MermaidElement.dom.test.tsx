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

/* The Mermaid viewer draws with the app theme and draws again when the theme
 * switches; mermaid itself is replaced by a stub, since jsdom has no SVG layout. */
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const mermaid = vi.hoisted(() => ({
  initialize: vi.fn(),
  render: vi.fn(async () => ({ svg: "<svg><text>drawn</text></svg>", bindFunctions: undefined })),
}));
vi.mock("mermaid", () => ({ default: mermaid }));

// jsdom has no matchMedia; useTheme reads it when data-theme is unset.
vi.stubGlobal("matchMedia", (query: string) => ({
  matches: false,
  media: query,
  addEventListener() {},
  removeEventListener() {},
}));

import { MermaidElement } from "./MermaidElement.tsx";

const renderDiagram = (diagram = "graph TD\n  A-->B") =>
  render(
    <MermaidElement
      element={{
        type: "custom",
        name: "MermaidViewer",
        props: { diagram, title: "flow" },
      }}
    />,
  );

const themesInitialized = () => mermaid.initialize.mock.calls.map(([config]) => config.theme);

beforeEach(() => {
  mermaid.initialize.mockClear();
  mermaid.render.mockClear();
});

afterEach(() => {
  document.documentElement.removeAttribute("data-theme");
  Reflect.deleteProperty(navigator, "clipboard");
  vi.useRealTimers();
});

/** Stub `navigator.clipboard.writeText`, which jsdom does not provide. */
function stubClipboard(writeText: (text: string) => Promise<void>) {
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
}

test("the diagram is drawn with the dark mermaid theme under the dark app theme", async () => {
  document.documentElement.setAttribute("data-theme", "dark");
  renderDiagram();
  await screen.findByText("drawn");
  expect(themesInitialized()).toEqual(["dark"]);
});

test("the diagram is drawn with the default mermaid theme under the light app theme", async () => {
  document.documentElement.setAttribute("data-theme", "light");
  renderDiagram();
  await screen.findByText("drawn");
  expect(themesInitialized()).toEqual(["default"]);
});

test("a switch of the app theme draws the diagram again in the new theme", async () => {
  document.documentElement.setAttribute("data-theme", "dark");
  renderDiagram();
  await screen.findByText("drawn");

  await act(async () => {
    document.documentElement.setAttribute("data-theme", "light");
  });

  await waitFor(() => expect(themesInitialized()).toEqual(["dark", "default"]));
  expect(mermaid.render).toHaveBeenCalledTimes(2);
});

describe("viewer_copy_sites: Mermaid code view", () => {
  /**
   * Once the diagram is drawn: fake timers, then the user, then the clipboard stub
   * (`userEvent.setup` installs its own clipboard); open the code view and click its copy button.
   */
  async function copyFromCodeView(writeText: (text: string) => Promise<void>) {
    renderDiagram();
    await screen.findByText("drawn");
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    stubClipboard(writeText);
    await user.click(screen.getByRole("tab", { name: "Code" }));
    await user.click(screen.getByRole("button", { name: "Copy diagram source" }));
  }

  test("viewer_copy_sites: Copy diagram source writes the diagram source, is named and announces Copied, then is Copy diagram source again", async () => {
    const writeText = vi.fn(() => Promise.resolve());
    await copyFromCodeView(writeText);

    expect(writeText).toHaveBeenCalledWith("graph TD\n  A-->B");
    await vi.waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Copied"));
    expect(screen.getByRole("button", { name: "Copied diagram source" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Copy diagram source" })).not.toBeInTheDocument();

    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(screen.getByRole("button", { name: "Copy diagram source" })).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(/^$/);
  });

  test("viewer_copy_sites: a refused copy is named and announces Couldn't copy, then is Copy diagram source again", async () => {
    await copyFromCodeView(() => Promise.reject(new Error("denied")));

    await vi.waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Couldn't copy"));
    expect(screen.getByRole("button", { name: "Couldn't copy diagram source" })).toBeInTheDocument();

    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(screen.getByRole("button", { name: "Copy diagram source" })).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(/^$/);
  });

  test("viewer_copy_sites: an empty diagram source gives the code view no Copy diagram source button", async () => {
    const user = userEvent.setup();
    renderDiagram("");
    expect(await screen.findByText(/No Mermaid diagram provided/)).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "Code" }));
    expect(screen.queryByRole("button", { name: "Copy diagram source" })).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
  });
});
