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

/* The sidebar header and browser tab show the project's branding (PPLT-621):
 * name, org and tagline, from the one branding store the settings pages
 * write to. BrandHeader.browser.test.tsx covers the logo and how the rail
 * hides the name from sight. */
import { act, render, screen } from "@testing-library/react";
import { beforeEach, expect, test } from "vitest";
import { BrandHeader } from "./BrandHeader";
import { resetSessionState } from "@/lib/sessionState";
import { setBranding } from "./store/branding";

beforeEach(() => {
  document.title = "Prometheus";
});

// Behavior: with the placeholder branding, the expanded sidebar shows the org,
// the project name and the tagline, and the tab shows the short name.
test("the expanded header shows the placeholder project, org and tagline", () => {
  render(<BrandHeader collapsed={false} />);

  expect(screen.getByRole("heading", { level: 2, name: "Reactor Design" })).toBeVisible();
  expect(screen.getByText("Demo Lab")).toBeInTheDocument();
  expect(screen.getByText("Core and plant design, microreactor")).toBeInTheDocument();
  expect(screen.queryByText(/Prometheus/)).not.toBeInTheDocument();
  expect(document.title).toBe("RD");
});

// Behavior: on the collapsed rail the name stays for screen readers and the
// tagline goes. The browser test checks the name is visually hidden.
test("the collapsed rail keeps the name for screen readers", () => {
  render(<BrandHeader collapsed />);

  expect(screen.getByRole("heading", { level: 2, name: "Reactor Design" })).toBeInTheDocument();
  expect(screen.queryByText("Core and plant design, microreactor")).not.toBeInTheDocument();
});

// Behavior: when a settings page changes the branding, the header and the tab
// follow it, and an empty tagline is hidden.
test("the header and tab follow setBranding", () => {
  render(<BrandHeader collapsed={false} />);

  act(() =>
    setBranding({
      projectName: "Safety Analysis",
      projectShortName: "SA",
      projectTagline: "",
      orgName: "Example Lab",
    }),
  );

  expect(screen.getByRole("heading", { level: 2, name: "Safety Analysis" })).toBeInTheDocument();
  expect(screen.getByText("Example Lab")).toBeInTheDocument();
  expect(screen.queryByText("Core and plant design, microreactor")).not.toBeInTheDocument();
  expect(document.title).toBe("SA");
});

// Behavior: leaving the app (the shell unmounts, as on sign-out) puts the
// tab back to the title it had before.
test("unmounting puts the previous tab title back", () => {
  const { unmount } = render(<BrandHeader collapsed={false} />);
  expect(document.title).toBe("RD");

  unmount();
  expect(document.title).toBe("Prometheus");
});

// Behavior: when the session ends, the header goes back to the placeholder
// branding, so the next person in this tab doesn't see the last one's saved
// name. (The shared test setup resets the session after each test too, which
// is why this file needs no reset of its own.)
test("ending the session puts the header back to the placeholder branding", () => {
  render(<BrandHeader collapsed={false} />);
  act(() => setBranding({ projectName: "Core Physics" }));
  expect(screen.getByRole("heading", { level: 2, name: "Core Physics" })).toBeVisible();

  act(() => resetSessionState());
  expect(screen.getByRole("heading", { level: 2, name: "Reactor Design" })).toBeVisible();
});
