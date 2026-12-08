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

/* The card the code and table viewers share: its copy button reports the result,
 * then goes back to "Copy source" a moment later. */

import { act, fireEvent, render, screen } from "@testing-library/react";
import { FileCode } from "lucide-react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { ArtifactTextCard } from "./ArtifactTextCard.tsx";

/** Stub `navigator.clipboard.writeText`, which jsdom does not provide. */
function stubClipboard(writeText: (text: string) => Promise<void>) {
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
}

afterEach(() => {
  Reflect.deleteProperty(navigator, "clipboard");
  vi.useRealTimers();
});

const renderCard = () =>
  render(
    <ArtifactTextCard
      name="main.py"
      icon={FileCode}
      url="/api/artifacts/a1/content"
      text="print(1)"
      loadState="idle"
    >
      <pre>print(1)</pre>
    </ArtifactTextCard>,
  );

describe("artifact_text_card_copy", () => {
  test("copying says Copied, then goes back to Copy source", async () => {
    vi.useFakeTimers();
    const writeText = vi.fn(() => Promise.resolve());
    stubClipboard(writeText);
    renderCard();

    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Copy source" })));
    expect(writeText).toHaveBeenCalledWith("print(1)");
    expect(screen.getByRole("button", { name: "Copied" })).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Copied");

    act(() => vi.advanceTimersByTime(2000));
    expect(screen.getByRole("button", { name: "Copy source" })).toBeInTheDocument();
  });

  test("a refused copy says Copy failed, then goes back to Copy source", async () => {
    vi.useFakeTimers();
    stubClipboard(() => Promise.reject(new Error("denied")));
    renderCard();

    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Copy source" })));
    expect(screen.getByRole("button", { name: "Copy failed" })).toBeInTheDocument();

    act(() => vi.advanceTimersByTime(2000));
    expect(screen.getByRole("button", { name: "Copy source" })).toBeInTheDocument();
  });

  test("with no clipboard (a non-secure page) the copy says Copy failed", async () => {
    vi.useFakeTimers();
    renderCard();

    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Copy source" })));
    expect(screen.getByRole("button", { name: "Copy failed" })).toBeInTheDocument();
  });

  test("unmounting while Copied cancels the reset", async () => {
    vi.useFakeTimers();
    stubClipboard(() => Promise.resolve());
    const { unmount } = renderCard();

    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Copy source" })));
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
