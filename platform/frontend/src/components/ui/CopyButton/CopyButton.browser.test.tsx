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

/* CopyButton in Chromium with the real clipboard, no stub: a real click is the
 * user gesture the Clipboard API asks for. CopyButton.dom.test.tsx covers the
 * states, names and timers with a stubbed clipboard. */
import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
// The real pointer (Playwright), so the click counts as a user gesture;
// @testing-library/user-event only fires events
import { userEvent } from "vitest/browser";
import { CopyButton } from "./CopyButton.tsx";

test("copy_button_states: real clipboard: a click writes the text and announces Copied", async () => {
  render(<CopyButton text="9f3c1a" ariaLabel="Copy key ID" />);

  await userEvent.click(screen.getByRole("button", { name: "Copy key ID" }));
  await expect.poll(() => screen.getByRole("status").textContent).toBe("Copied");
  expect(await navigator.clipboard.readText()).toBe("9f3c1a");
});
