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

/* SearchInput as a user meets it: a named search box that reports what's typed. */
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { expect, test, vi } from "vitest";
import { SearchInput } from "./SearchInput.tsx";

// Behavior: it's a search box named by its label, with its placeholder, and
// the search icon is hidden from screen readers.
test("is a search box named by its label, with a placeholder and a hidden icon", () => {
  const { container } = render(<SearchInput placeholder="Search files" label="Search the files" />);

  const box = screen.getByRole("searchbox", { name: "Search the files" });
  expect(box).toHaveAttribute("placeholder", "Search files");
  expect(container.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
});

// Behavior: without a value it keeps its own text as the user types.
test("uncontrolled, it keeps what the user types", async () => {
  const user = userEvent.setup();
  render(<SearchInput placeholder="p" label="Search" />);

  await user.type(screen.getByRole("searchbox", { name: "Search" }), "reactor");
  expect(screen.getByRole("searchbox", { name: "Search" })).toHaveValue("reactor");
});

// Behavior: controlled, it shows the value it's given and reports each change.
test("controlled, it shows its value and reports each change", async () => {
  const user = userEvent.setup();
  const seen = vi.fn();
  function Harness() {
    const [value, setValue] = useState("rea");
    return (
      <SearchInput
        placeholder="p"
        label="Search"
        value={value}
        onChange={(next) => {
          seen(next);
          setValue(next);
        }}
      />
    );
  }
  render(<Harness />);

  const box = screen.getByRole("searchbox", { name: "Search" });
  expect(box).toHaveValue("rea");
  await user.type(box, "ct");
  expect(box).toHaveValue("react");
  expect(seen.mock.calls.map(([v]) => v)).toEqual(["reac", "react"]);
});

// Never called: tsc fails here if a controlled value stops requiring onChange.
void (() =>
  // @ts-expect-error value requires onChange
  SearchInput({ placeholder: "p", label: "l", value: "x" }));
