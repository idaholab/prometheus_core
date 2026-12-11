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

/* Toggle's names, states and clicks. How it looks is in Toggle.browser.test.tsx. */
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRef, useState } from "react";
import { expect, test, vi } from "vitest";
import { Toggle } from "./Toggle.tsx";

/** A Toggle with its state held the way a page would hold it. */
function Harness() {
  const [on, setOn] = useState(false);
  return <Toggle label="Linked" checked={on} onChange={(event) => setOn(event.target.checked)} />;
}

// Behavior: a toggle is a switch named by its visible label, and clicking the
// label or pressing Space flips it.
test("is a switch named by its label, flipped by a click on the label or Space", async () => {
  const user = userEvent.setup();
  render(<Harness />);
  const toggle = screen.getByRole("switch", { name: "Linked" });
  expect(toggle).not.toBeChecked();

  await user.click(screen.getByText("Linked"));
  expect(toggle).toBeChecked();

  await user.keyboard(" ");
  expect(toggle).not.toBeChecked();
});

// Behavior: with the label hidden, the switch is still named by it, and the
// text isn't shown.
test("a hidden label still names the switch", () => {
  render(<Toggle label="Enable MCNP Input Deck Repository" hideLabel defaultChecked />);
  expect(screen.getByRole("switch", { name: "Enable MCNP Input Deck Repository" })).toBeChecked();
  expect(screen.queryByText("Enable MCNP Input Deck Repository")).not.toBeInTheDocument();
});

// Behavior: with no label, a <label htmlFor> elsewhere names it, and the id
// and other native props reach the input.
test("with no label, a label elsewhere names it through the id", () => {
  render(
    <>
      <label htmlFor="skip">Skip this step for this run</label>
      <Toggle id="skip" />
    </>,
  );
  expect(screen.getByRole("switch", { name: "Skip this step for this run" })).not.toBeChecked();
});

// Behavior: a disabled toggle can't be flipped, and says it's disabled.
test("a disabled toggle doesn't flip", async () => {
  const onChange = vi.fn();
  const user = userEvent.setup();
  render(<Toggle label="Linked" checked disabled onChange={onChange} />);
  const toggle = screen.getByRole("switch", { name: "Linked" });

  await user.click(toggle);
  expect(toggle).toBeDisabled();
  expect(toggle).toBeChecked();
  expect(onChange).not.toHaveBeenCalled();
});

// Behavior: the ref reaches the input, with or without a visible label.
test("passes the ref to the input", () => {
  const shown = createRef<HTMLInputElement>();
  const hidden = createRef<HTMLInputElement>();
  render(
    <>
      <Toggle ref={shown} label="Linked" />
      <Toggle ref={hidden} label="Enable" hideLabel />
    </>,
  );
  expect(shown.current).toBe(screen.getByRole("switch", { name: "Linked" }));
  expect(hidden.current).toBe(screen.getByRole("switch", { name: "Enable" }));
});
