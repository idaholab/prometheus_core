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

// Test plan: team_registry_wires_controls.

import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";
import type { Role, TeamMember } from "./store/projectManagementModel";
import { TeamMembersRegistry } from "./TeamMembersRegistry.tsx";

const ROLES: Role[] = [
  { id: "platform-admin", name: "Platform Admin", permissions: [] },
  { id: "sme-reviewer", name: "SME Reviewer", permissions: [] },
];

const MEMBERS: TeamMember[] = [
  {
    id: "m-1",
    name: "Ada Example",
    email: "ada@example.test",
    role: "platform-admin",
    department: "Ops",
    status: "active",
    lastActive: "today",
  },
  {
    id: "m-2",
    name: "Ben Sample",
    email: "ben@example.test",
    role: "sme-reviewer",
    department: "Review",
    status: "invited",
    lastActive: "yesterday",
  },
];

test("team registry shows query and role in its controls, reports edits, and swaps the table for the no-match state", async () => {
  const user = userEvent.setup();
  const onQueryChange = vi.fn();
  const onRoleChange = vi.fn();
  const props = {
    members: MEMBERS,
    roles: ROLES,
    query: "x",
    onQueryChange,
    role: "sme-reviewer",
    onRoleChange,
  };
  const { rerender } = render(<TeamMembersRegistry {...props} noMatches={false} />);

  const search = screen.getByRole("searchbox", { name: "Search team" });
  expect(search).toHaveValue("x");

  await user.type(search, "y");
  expect(onQueryChange).toHaveBeenLastCalledWith("xy");

  const roleSelect = screen.getByRole("combobox", { name: "Filter by role" });
  expect(roleSelect).toHaveValue("sme-reviewer");

  await user.selectOptions(roleSelect, "All Roles");
  expect(onRoleChange).toHaveBeenLastCalledWith("all");

  const table = screen.getByRole("table", { name: "Team members" });
  const rowNames = within(table)
    .getAllByRole("row")
    .slice(1)
    .map((row) => within(row).getAllByRole("cell")[0].textContent);
  expect(rowNames).toEqual(["Ada Example", "Ben Sample"]);
  expect(screen.queryByText("No matching team members")).not.toBeInTheDocument();

  rerender(<TeamMembersRegistry {...props} noMatches />);

  expect(screen.queryByRole("table", { name: "Team members" })).not.toBeInTheDocument();
  expect(screen.getByText("No matching team members")).toBeInTheDocument();
  expect(screen.getByText("Try another search or role")).toBeInTheDocument();
  expect(screen.getByRole("searchbox", { name: "Search team" })).toBeInTheDocument();
});

test("each team row shows Edit and Revoke as shared Buttons named for the member, with Revoke in the error variant", () => {
  render(
    <TeamMembersRegistry
      members={MEMBERS}
      roles={ROLES}
      query=""
      onQueryChange={vi.fn()}
      role="all"
      onRoleChange={vi.fn()}
      noMatches={false}
    />,
  );

  const table = screen.getByRole("table", { name: "Team members" });
  for (const member of MEMBERS) {
    for (const action of ["Edit", "Revoke"]) {
      const button = within(table).getByRole("button", { name: `${action} ${member.name}` });
      // The visible label is a bare text node; the member's name is in an
      // sr-only span (Button's srLabel), not in an aria-label
      const label = [...button.childNodes].find((node) => node.nodeType === Node.TEXT_NODE);
      expect(label?.textContent).toBe(action);
      expect(button).not.toHaveAttribute("aria-label");
      expect(within(button).getByText(member.name)).toHaveClass("sr-only");
    }
    expect(within(table).getByRole("button", { name: `Revoke ${member.name}` })).toHaveClass("btn-error");
    expect(within(table).getByRole("button", { name: `Edit ${member.name}` })).not.toHaveClass("btn-error");
  }

  // Each row holds exactly these buttons, in this order. screen.getByRole
  // throws unless the name is unique on the page, so no two rows share a button name
  for (const row of within(table).getAllByRole("row").slice(1)) {
    const member = within(row).getAllByRole("cell")[0].textContent;
    expect(within(row).getAllByRole("button")).toEqual(
      ["Edit", "Revoke"].map((label) => screen.getByRole("button", { name: `${label} ${member}` })),
    );
  }
});
