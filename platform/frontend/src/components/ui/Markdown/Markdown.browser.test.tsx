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

/* Markdown in a real browser, with the app's CSS: the code block's copy
 * button, hidden until you hover the block, shows when the keyboard reaches
 * it. Markdown.dom.test.tsx covers what the button copies and announces. */
import { render, screen } from "@testing-library/react";
import { describe, expect, test } from "vitest";
// The real keyboard (Playwright), so CSS :focus-within applies;
// @testing-library/user-event only fires events
import { userEvent } from "vitest/browser";
import { Markdown } from "./Markdown.tsx";

// The copy button's wrapper, which fades: the element around the button and
// its status region
const copyWrapper = () => screen.getByRole("status").parentElement!;
const opacity = () => getComputedStyle(copyWrapper()).opacity;

describe("markdown_code_copy", () => {
  // Behavior: a code block's copy button is invisible at rest and shows once
  // Tab moves focus to it, so a keyboard user can see what they reached.
  test("the code block's copy button shows when the keyboard focuses it", async () => {
    render(<Markdown>{"```bash\nmake check\n```"}</Markdown>);
    expect(opacity()).toBe("0");

    await userEvent.tab();
    expect(screen.getByRole("button", { name: "Copy code" })).toHaveFocus();
    await expect.poll(opacity).toBe("1");
  });
});
