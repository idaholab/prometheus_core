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

/* StatusStrip: the selected item's one-line status, read out as a status. */
import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { StatusStrip } from "./StatusStrip.tsx";

// Behavior: the strip is a status region, so a screen reader announces it when
// it changes; its icon is decorative, and its text, trailing content and
// action all show.
test("is a status with its text, trailing content and action", () => {
  render(
    <StatusStrip
      tone="warning"
      text="Paused at step 2 · waiting on a review · 4m"
      icon={<svg role="img" aria-label="Paused" />}
      trailing={<a href="#details">Details</a>}
      action={<button type="button">Review in Approval Queue</button>}
    />,
  );

  expect(screen.getByRole("status")).toHaveTextContent("Paused at step 2 · waiting on a review · 4m");
  // The icon sits in an aria-hidden wrapper, so it's only found with `hidden`.
  expect(screen.queryByRole("img", { name: "Paused" })).not.toBeInTheDocument();
  expect(screen.getByRole("img", { name: "Paused", hidden: true }).parentElement).toHaveAttribute(
    "aria-hidden",
    "true",
  );
  expect(screen.getByRole("link", { name: "Details" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Review in Approval Queue" })).toBeInTheDocument();
});

// Behavior: with no trailing content or action, only the icon and text show.
test("shows only the text when there is nothing else", () => {
  render(<StatusStrip tone="success" text="4 of 4 steps · Finished" icon={<svg />} />);

  expect(screen.getByRole("status")).toHaveTextContent(/^4 of 4 steps · Finished$/);
  expect(screen.queryByRole("button")).not.toBeInTheDocument();
});
