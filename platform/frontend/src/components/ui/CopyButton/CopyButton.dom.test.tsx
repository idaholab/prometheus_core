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

/* CopyButton writes its text to the clipboard, announces the result through its
 * status region for COPY_FEEDBACK_MS, then goes back to idle. The icon-only size
 * keeps its name throughout; the labelled size is named by its result text while
 * that shows. The real clipboard in Chromium is in CopyButton.browser.test.tsx. */

import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, test, vi } from "vitest";
import { COPY_FEEDBACK_MS, CopyButton } from "./CopyButton.tsx";

type Clipboard = { writeText: (text: string) => Promise<void> };

/**
 * Fake timers, a user-event user that advances them, then a stubbed
 * `navigator.clipboard` (after setup, which installs its own); `undefined`
 * stands for a non-secure page, which has none.
 */
function setup(clipboard: Clipboard | undefined) {
  vi.useFakeTimers();
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  Object.defineProperty(navigator, "clipboard", { value: clipboard, configurable: true });
  return user;
}

/** A write that settles when the test says so. */
function pendingWrite() {
  let resolve: () => void = () => {};
  let reject: (error: Error) => void = () => {};
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

afterEach(() => {
  Reflect.deleteProperty(navigator, "clipboard");
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const status = () => screen.getByRole("status");
/** Let a pending clipboard promise settle, without moving the clock. */
const settle = () => act(() => vi.advanceTimersByTimeAsync(0));
/**
 * Click, and run the 0 ms timeout that Testing Library's async wrapper waits on
 * after the click, which fake timers hold until advanced. Then settle the copy
 * itself: under load its clipboard promise can still be pending after the click.
 */
const click = async (user: ReturnType<typeof userEvent.setup>, name: string) => {
  const clicked = user.click(screen.getByRole("button", { name }));
  await vi.advanceTimersByTimeAsync(0);
  await clicked;
  await settle();
};
const advance = (ms: number) => act(() => vi.advanceTimersByTime(ms));

describe("copy_button_states", () => {
  test("copy_button_states: a copy writes the text, announces Copied and keeps its name, then goes idle", async () => {
    const writeText = vi.fn(() => Promise.resolve());
    const user = setup({ writeText });
    render(<CopyButton text="9f3c1a" ariaLabel="Copy key ID" />);
    expect(status()).toHaveTextContent(/^$/);

    await click(user, "Copy key ID");
    expect(writeText).toHaveBeenCalledWith("9f3c1a");
    expect(screen.getByRole("button", { name: "Copy key ID" })).toBeInTheDocument();
    expect(status()).toHaveTextContent(/^Copied$/);

    advance(COPY_FEEDBACK_MS);
    expect(status()).toHaveTextContent(/^$/);
    expect(screen.getByRole("button", { name: "Copy key ID" })).toBeInTheDocument();
  });

  test("copy_button_states: a second click restarts the timer, so Copied lasts until 2000 ms after it", async () => {
    const user = setup({ writeText: () => Promise.resolve() });
    render(<CopyButton text="9f3c1a" ariaLabel="Copy key ID" />);

    advance(1000);
    await click(user, "Copy key ID");
    advance(500);
    await click(user, "Copy key ID");

    // 3499 ms: past the first click's 3000 ms, so only a cleared timer keeps Copied here
    advance(1999);
    expect(status()).toHaveTextContent(/^Copied$/);

    advance(1);
    expect(status()).toHaveTextContent(/^$/);
  });

  test("copy_button_states: a second copy within 2 s announces again, as a new node in the status region", async () => {
    const user = setup({ writeText: () => Promise.resolve() });
    render(<CopyButton text="9f3c1a" ariaLabel="Copy key ID" />);

    await click(user, "Copy key ID");
    const first = status().firstElementChild;
    expect(first).toHaveTextContent(/^Copied$/);

    advance(500);
    await click(user, "Copy key ID");
    const second = status().firstElementChild;
    expect(second).not.toBe(first);
    expect(second).toHaveTextContent(/^Copied$/);
  });

  test("copy_button_states: a slow first copy that fails after a second one succeeded does not replace Copied", async () => {
    const slow = pendingWrite();
    const writeText = vi.fn<Clipboard["writeText"]>();
    writeText.mockReturnValueOnce(slow.promise).mockResolvedValueOnce();
    const user = setup({ writeText });
    render(<CopyButton text="9f3c1a" ariaLabel="Copy key ID" />);

    await click(user, "Copy key ID");
    expect(status()).toHaveTextContent(/^$/);
    await click(user, "Copy key ID");
    expect(status()).toHaveTextContent(/^Copied$/);

    slow.reject(new Error("denied"));
    await settle();
    expect(status()).toHaveTextContent(/^Copied$/);
  });

  test.each([
    ["a rejected write", { writeText: () => Promise.reject(new Error("denied")) }],
    ["no clipboard (a non-secure page)", undefined],
  ])(
    "copy_button_states: %s announces Couldn't copy and keeps its name, then goes idle",
    async (_case, clipboard) => {
      const user = setup(clipboard);
      render(<CopyButton text="9f3c1a" ariaLabel="Copy key ID" />);

      await click(user, "Copy key ID");
      expect(screen.getByRole("button", { name: "Copy key ID" })).toBeInTheDocument();
      expect(status()).toHaveTextContent(/^Couldn't copy\. Select the text and copy it yourself\.$/);

      advance(COPY_FEEDBACK_MS);
      expect(status()).toHaveTextContent(/^$/);
    },
  );

  test("copy_button_states: the labelled size shows Copy, Copied and Couldn't copy, each starting its name before the srLabel", async () => {
    const writeText = vi.fn<Clipboard["writeText"]>(() => Promise.resolve());
    const user = setup({ writeText });
    render(<CopyButton text='{"id": "9f3c1a"}' label="Copy" srLabel="JSON" />);
    const button = (name: string) => screen.getByRole("button", { name });
    /** The button's visible text: its own text, without the sr-only srLabel. */
    const visible = (name: string) =>
      [...button(name).childNodes]
        .filter((node) => node.nodeType === Node.TEXT_NODE)
        .map((node) => node.textContent)
        .join("");
    expect(visible("Copy JSON")).toBe("Copy");

    await click(user, "Copy JSON");
    expect(writeText).toHaveBeenCalledWith('{"id": "9f3c1a"}');
    expect(visible("Copied JSON")).toBe("Copied");
    expect(screen.queryByRole("button", { name: "Copy JSON" })).toBeNull();

    advance(COPY_FEEDBACK_MS);
    expect(visible("Copy JSON")).toBe("Copy");

    writeText.mockRejectedValue(new Error("denied"));
    await click(user, "Copy JSON");
    expect(visible("Couldn't copy JSON")).toBe("Couldn't copy");
    expect(screen.queryByRole("button", { name: "Copy JSON" })).toBeNull();
    // The button shows only "Couldn't copy"; the status adds what to do instead
    expect(status()).toHaveTextContent(/^Couldn't copy\. Select the text and copy it yourself\.$/);

    advance(COPY_FEEDBACK_MS);
    expect(visible("Copy JSON")).toBe("Copy");
  });

  test("copy_button_states: the icon-only tooltip shows ariaLabel, srLabel follows it in the name only, and tooltip={false} drops it", () => {
    const { rerender } = render(<CopyButton text="9f3c1a" ariaLabel="Copy key ID" />);
    expect(screen.getByRole("button", { name: "Copy key ID" }).parentElement).toHaveAttribute(
      "data-tip",
      "Copy key ID",
    );

    rerender(<CopyButton text="9f3c1a" ariaLabel="Copy key" srLabel="9f3c1a" />);
    expect(screen.getByRole("button", { name: "Copy key 9f3c1a" }).parentElement).toHaveAttribute(
      "data-tip",
      "Copy key",
    );

    rerender(<CopyButton text="9f3c1a" ariaLabel="Copy key" srLabel="9f3c1a" tooltip={false} />);
    expect(screen.getByRole("button", { name: "Copy key 9f3c1a" }).closest("[data-tip]")).toBeNull();
  });

  test("copy_button_states: unmounting while Copied leaves no pending timer", async () => {
    const user = setup({ writeText: () => Promise.resolve() });
    const { unmount } = render(<CopyButton text="9f3c1a" ariaLabel="Copy key ID" />);

    await click(user, "Copy key ID");
    advance(500);
    expect(vi.getTimerCount()).toBe(1);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  test("copy_button_states: a copy that finishes after unmount starts no timer and sets no state", async () => {
    const consoleError = vi.spyOn(console, "error");
    const slow = pendingWrite();
    const user = setup({ writeText: () => slow.promise });
    const { unmount } = render(<CopyButton text="9f3c1a" ariaLabel="Copy key ID" />);

    await click(user, "Copy key ID");
    unmount();
    slow.resolve();
    await settle();
    expect(vi.getTimerCount()).toBe(0);
    expect(consoleError).not.toHaveBeenCalled();
  });
});
