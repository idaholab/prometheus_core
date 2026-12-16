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

/* The card the code and table viewers share: its copy button keeps the name
 * "Copy source", announces the result, then goes back to idle a moment later. */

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

describe("viewer_copy_sites: artifact text card", () => {
  test("viewer_copy_sites: copying announces Copied and keeps the name Copy source, then goes idle", async () => {
    vi.useFakeTimers();
    const writeText = vi.fn(() => Promise.resolve());
    stubClipboard(writeText);
    renderCard();

    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Copy source" })));
    expect(writeText).toHaveBeenCalledWith("print(1)");
    expect(screen.getByRole("button", { name: "Copy source" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Copied" })).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Copied");

    act(() => vi.advanceTimersByTime(2000));
    expect(screen.getByRole("button", { name: "Copy source" })).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("");
  });

  test("viewer_copy_sites: a refused copy announces Couldn't copy, then goes idle", async () => {
    vi.useFakeTimers();
    stubClipboard(() => Promise.reject(new Error("denied")));
    renderCard();

    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Copy source" })));
    expect(screen.getByRole("status")).toHaveTextContent("Couldn't copy");
    expect(screen.getByRole("button", { name: "Copy source" })).toBeInTheDocument();

    act(() => vi.advanceTimersByTime(2000));
    expect(screen.getByRole("button", { name: "Copy source" })).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("");
  });

  test("viewer_copy_sites: with no clipboard (a non-secure page) the copy announces Couldn't copy", async () => {
    vi.useFakeTimers();
    renderCard();

    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Copy source" })));
    expect(screen.getByRole("status")).toHaveTextContent("Couldn't copy");
  });

  test("viewer_copy_sites: unmounting while Copied cancels the reset", async () => {
    vi.useFakeTimers();
    stubClipboard(() => Promise.resolve());
    const { unmount } = renderCard();

    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Copy source" })));
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
