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

/* A story that asks for a file that isn't there, so every story test run takes
 * Vite's SPA fallback (PPLT-630). Vite answers the missing file with the app's
 * index.html, which pulls in src/main.tsx and the whole app. If one of the
 * app's packages isn't in optimizeDeps.include in .storybook/main.ts, Vite
 * bundles it mid-run and reloads, and CI fails the "Story accessibility checks"
 * step on that reload. Without this story, a run only hits the fallback when
 * some other story happens to load a missing file. It's hidden from the
 * Storybook sidebar (!dev) and runs in both theme runs like any story. */
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, waitFor, within } from "storybook/test";

/** Long enough for Vite to find and bundle late packages after the fallback. */
const SETTLE_MS = 4000;

const meta = {
  title: "Test fixtures/Missing file",
  tags: ["!dev", "!autodocs"],
  parameters: { a11y: { test: "error" } },
} satisfies Meta;

export default meta;

export const MissingImage: StoryObj = {
  render: () => (
    <img src="/no-such-file-for-the-fallback.png" alt="A file that isn't there" width={16} height={16} />
  ),
  // Waits for the browser to give up on the image, then a few seconds more:
  // Vite finds late packages a moment after the fallback, and the run must
  // still be going when it re-bundles, or the reload never shows in the log
  play: async ({ canvasElement }) => {
    const image = within(canvasElement).getByRole<HTMLImageElement>("img");
    await waitFor(() => expect(image.complete).toBe(true));
    await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
  },
};
