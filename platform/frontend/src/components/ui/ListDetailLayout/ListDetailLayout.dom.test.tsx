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
import { ListDetailLayout } from "./ListDetailLayout.tsx";

test("names both regions and sets the list column width", () => {
  render(
    <ListDetailLayout
      list={<p>The list</p>}
      detail={<p>The detail</p>}
      listLabel="Jobs"
      detailLabel="Job details"
      listWidth={560}
    />,
  );

  const list = screen.getByRole("region", { name: "Jobs" });
  expect(list).toHaveTextContent("The list");
  expect(list.style.getPropertyValue("--list-width")).toBe("560px");
  expect(screen.getByRole("region", { name: "Job details" })).toHaveTextContent("The detail");
});

// Behavior: a toolbar shows inside the list column, above the list.
test("shows a toolbar above the list", () => {
  render(
    <ListDetailLayout
      toolbar={<input aria-label="Search jobs" />}
      list={<p>The list</p>}
      listLabel="Jobs"
      detailLabel="Job details"
      listWidth={560}
    />,
  );
  const column = screen.getByRole("region", { name: "Jobs" });
  const search = screen.getByRole("textbox", { name: "Search jobs" });

  expect(column).toContainElement(search);
  expect(
    search.compareDocumentPosition(screen.getByText("The list")) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
});

test("shows the default empty state when nothing is selected", () => {
  render(<ListDetailLayout list={null} listLabel="Jobs" detailLabel="Job details" listWidth={560} />);

  expect(screen.getByText("Nothing selected")).toBeInTheDocument();
  expect(screen.getByText("Select an item to see its details.")).toBeInTheDocument();
});

test("shows the page's own empty state when given one", () => {
  render(
    <ListDetailLayout
      list={null}
      listLabel="Artifacts"
      detailLabel="Artifact details"
      listWidth={420}
      empty={{
        title: "No artifact selected",
        hint: "Pick one from the list.",
        icon: <svg role="img" aria-label="Artifact icon" />,
      }}
    />,
  );

  expect(screen.getByText("No artifact selected")).toBeInTheDocument();
  expect(screen.getByText("Pick one from the list.")).toBeInTheDocument();
  expect(screen.getByRole("img", { name: "Artifact icon" })).toBeInTheDocument();
});
