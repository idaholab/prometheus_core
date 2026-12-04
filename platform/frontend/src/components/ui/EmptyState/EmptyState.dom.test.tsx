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

/* EmptyState: what a user sees in a list or panel with nothing in it. */
import { render, screen } from "@testing-library/react";
import { Inbox } from "lucide-react";
import { expect, test } from "vitest";
import { EmptyState } from "./EmptyState.tsx";

// Behavior: given an icon, a title and a hint, all three show, so the user
// knows the list is empty on purpose and what to do next.
test("shows its icon, title and hint", () => {
  render(
    <EmptyState
      icon={<Inbox data-testid="icon" />}
      title="No approvals waiting"
      hint="New requests appear here."
    />,
  );

  expect(screen.getByText("No approvals waiting")).toBeInTheDocument();
  expect(screen.getByText("New requests appear here.")).toBeInTheDocument();
  expect(screen.getByTestId("icon")).toBeInTheDocument();
});
