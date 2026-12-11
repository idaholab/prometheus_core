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
 * name, org, tagline and logo, from the one branding store the settings pages
 * write to. */
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test } from "vitest";
import { BrandHeader } from "./BrandHeader";
import { resetBranding, setBranding } from "./store/branding";

beforeEach(() => {
  document.title = "Prometheus";
});

afterEach(() => {
  resetBranding();
});

// Behavior: with the placeholder branding, the expanded sidebar shows the org,
// the project name and the tagline, with the default mark, and the tab shows
// the short name.
test("the expanded header shows the placeholder project, org and tagline", () => {
  render(<BrandHeader collapsed={false} />);

  expect(screen.getByRole("heading", { level: 2, name: "Reactor Design" })).toBeVisible();
  expect(screen.getByText("INL")).toBeInTheDocument();
  expect(screen.getByText("Core and plant design, microreactor")).toBeInTheDocument();
  expect(screen.getByTestId("brand-default-mark")).toBeInTheDocument();
  expect(screen.queryByText(/Prometheus/)).not.toBeInTheDocument();
  expect(document.title).toBe("RD");
});

// Behavior: on the collapsed rail only the logo shows; the name stays for
// screen readers and the tagline goes.
test("the collapsed rail shows the logo and keeps the name for screen readers", () => {
  render(<BrandHeader collapsed />);

  expect(screen.getByRole("heading", { level: 2, name: "Reactor Design" }).parentElement).toHaveClass(
    "sr-only",
  );
  expect(screen.queryByText("Core and plant design, microreactor")).not.toBeInTheDocument();
  expect(screen.getByTestId("brand-default-mark")).toBeInTheDocument();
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
      orgName: "ORNL",
    }),
  );

  expect(screen.getByRole("heading", { level: 2, name: "Safety Analysis" })).toBeInTheDocument();
  expect(screen.getByText("ORNL")).toBeInTheDocument();
  expect(screen.queryByText("Core and plant design, microreactor")).not.toBeInTheDocument();
  expect(document.title).toBe("SA");
});

// Behavior: a project with its own logo shows it; without one, the org logo;
// without either, the default mark.
test("the logo falls back from project to org to the default mark", () => {
  render(<BrandHeader collapsed={false} />);

  act(() => setBranding({ projectLogoUrl: "/project.svg", orgLogoUrl: "/org.svg" }));
  expect(screen.getByTestId("brand-logo")).toHaveAttribute("src", "/project.svg");

  act(() => setBranding({ projectLogoUrl: null }));
  expect(screen.getByTestId("brand-logo")).toHaveAttribute("src", "/org.svg");

  act(() => setBranding({ orgLogoUrl: null }));
  expect(screen.queryByTestId("brand-logo")).not.toBeInTheDocument();
  expect(screen.getByTestId("brand-default-mark")).toBeInTheDocument();
});

// Behavior: a logo that fails to load falls through to the next one, so a
// broken project logo shows the org logo and a broken org logo the default mark.
test("a logo that fails to load falls through to the next one", () => {
  render(<BrandHeader collapsed={false} />);
  act(() => setBranding({ projectLogoUrl: "/broken.svg", orgLogoUrl: "/org.svg" }));

  fireEvent.error(screen.getByTestId("brand-logo"));
  expect(screen.getByTestId("brand-logo")).toHaveAttribute("src", "/org.svg");

  fireEvent.error(screen.getByTestId("brand-logo"));
  expect(screen.getByTestId("brand-default-mark")).toBeInTheDocument();
});

// Behavior: leaving the app (the shell unmounts, as on sign-out) puts the
// tab back to the title it had before.
test("unmounting puts the previous tab title back", () => {
  const { unmount } = render(<BrandHeader collapsed={false} />);
  expect(document.title).toBe("RD");

  unmount();
  expect(document.title).toBe("Prometheus");
});
