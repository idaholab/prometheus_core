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

import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { AuthError } from "./LayoutAuth.tsx";

// Behavior: a sign-in error is announced when it appears, and an empty one
// draws nothing.
test("AuthError announces its message and hides when empty", () => {
  const { rerender } = render(<AuthError message="Wrong username or password" />);
  expect(screen.getByRole("alert")).toHaveTextContent("Wrong username or password");

  rerender(<AuthError message="" />);
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});
