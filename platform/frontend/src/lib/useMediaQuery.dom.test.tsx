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

/* useMediaQuery on a stubbed matchMedia (jsdom has none): it reads the query,
 * follows its change events, and stops listening on unmount. */
import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { LG_QUERY, MD_QUERY, useMediaQuery } from "./useMediaQuery";

/** A matchMedia whose min-width queries match `width`, and that records its listeners. */
function stubMatchMedia(width: number) {
  const listeners = new Map<string, Set<() => void>>();
  const state = { width };
  vi.stubGlobal("matchMedia", (query: string) => {
    const min = Number(/min-width:\s*(\d+)px/.exec(query)?.[1]);
    const own = listeners.get(query) ?? new Set<() => void>();
    listeners.set(query, own);
    return {
      matches: state.width >= min,
      media: query,
      addEventListener: (_: string, l: () => void) => own.add(l),
      removeEventListener: (_: string, l: () => void) => own.delete(l),
    };
  });
  return {
    resize(next: number) {
      state.width = next;
      act(() => listeners.forEach((set) => set.forEach((l) => l())));
    },
    listening: (query: string) => listeners.get(query)?.size ?? 0,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

test("the breakpoints are Tailwind's md and lg", () => {
  expect(MD_QUERY).toBe("(min-width: 768px)");
  expect(LG_QUERY).toBe("(min-width: 1024px)");
});

test("it reads whether the query matches now", () => {
  stubMatchMedia(1280);
  expect(renderHook(() => useMediaQuery(LG_QUERY)).result.current).toBe(true);
  expect(renderHook(() => useMediaQuery("(min-width: 1440px)")).result.current).toBe(false);
});

test("it follows the window across the breakpoint, both ways", () => {
  const media = stubMatchMedia(768);
  const { result } = renderHook(() => useMediaQuery(LG_QUERY));
  expect(result.current).toBe(false);

  media.resize(1024);
  expect(result.current).toBe(true);
  media.resize(1023);
  expect(result.current).toBe(false);
});

test("it stops listening on unmount, and moves its listener when the query changes", () => {
  const media = stubMatchMedia(800);
  const { rerender, unmount } = renderHook(({ query }) => useMediaQuery(query), {
    initialProps: { query: MD_QUERY },
  });
  expect(media.listening(MD_QUERY)).toBe(1);

  rerender({ query: LG_QUERY });
  expect(media.listening(MD_QUERY)).toBe(0);
  expect(media.listening(LG_QUERY)).toBe(1);

  unmount();
  expect(media.listening(LG_QUERY)).toBe(0);
});
