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
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { expect, test, vi } from "vitest";
import { ListCard, type ListCardTone } from "./ListCard.tsx";

const ITEMS: { id: string; title: string; tone: ListCardTone }[] = [
  { id: "JOB-1", title: "Mesh validation", tone: "warning" },
  { id: "JOB-2", title: "Thermal solve", tone: "neutral" },
];

/** A list of cards with the selection held in state, as a page would hold it. */
function Harness() {
  const [selected, setSelected] = useState("JOB-2");
  return (
    <ul>
      {ITEMS.map((item) => (
        <li key={item.id}>
          <ListCard
            itemId={item.id}
            title={item.title}
            tone={item.tone}
            selected={item.id === selected}
            onSelect={() => setSelected(item.id)}
          />
        </li>
      ))}
    </ul>
  );
}

test("clicking a card makes it the current one", async () => {
  const user = userEvent.setup();
  render(<Harness />);

  const mesh = screen.getByRole("button", { name: /Mesh validation/ });
  const thermal = screen.getByRole("button", { name: /Thermal solve/ });
  expect(thermal).toHaveAttribute("aria-current", "true");
  expect(mesh).not.toHaveAttribute("aria-current");

  await user.click(mesh);

  expect(mesh).toHaveAttribute("aria-current", "true");
  expect(thermal).not.toHaveAttribute("aria-current");
});

test("Enter and Space select a focused card", async () => {
  const user = userEvent.setup();
  const onSelect = vi.fn();
  render(<ListCard title="Thermal solve" onSelect={onSelect} />);

  await user.tab();
  expect(screen.getByRole("button", { name: "Thermal solve" })).toHaveFocus();
  await user.keyboard("{Enter}");
  await user.keyboard(" ");

  expect(onSelect).toHaveBeenCalledTimes(2);
});

test("selected wins over the tone, and the tone shows otherwise", () => {
  const { rerender } = render(<ListCard title="Failed job" tone="error" selected onSelect={() => {}} />);
  expect(screen.getByRole("button")).toHaveAttribute("data-state", "selected");

  rerender(<ListCard title="Failed job" tone="error" onSelect={() => {}} />);
  expect(screen.getByRole("button")).toHaveAttribute("data-state", "error");

  rerender(<ListCard title="Plain job" onSelect={() => {}} />);
  expect(screen.getByRole("button")).toHaveAttribute("data-state", "neutral");
});

test("shows the top row, meta line and extra content only when given", () => {
  const { rerender } = render(
    <ListCard
      title="Thermal solve"
      itemId="JOB-4029"
      icon={<svg role="img" aria-label="Job icon" />}
      status={{ label: "Running", tone: "progress" }}
      meta="TH-COUPLED-RC7 · Thermal-Hydraulic Modeler v2.4"
      onSelect={() => {}}
    >
      <span>Step 3 of 4</span>
    </ListCard>,
  );

  expect(screen.getByText("JOB-4029")).toBeInTheDocument();
  // The icon wrapper is aria-hidden, so the icon is found with hidden: true.
  expect(screen.getByRole("img", { name: "Job icon", hidden: true })).toBeInTheDocument();
  expect(screen.getByText("Running")).toBeInTheDocument();
  expect(screen.getByText("TH-COUPLED-RC7 · Thermal-Hydraulic Modeler v2.4")).toBeInTheDocument();
  expect(screen.getByText("Step 3 of 4")).toBeInTheDocument();

  rerender(<ListCard title="Thermal solve" onSelect={() => {}} />);

  expect(screen.getByRole("button")).toHaveTextContent(/^Thermal solve$/);
  expect(screen.queryByRole("img", { hidden: true })).not.toBeInTheDocument();
});
