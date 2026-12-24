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

/* The chat's welcome screen (PPLT-640): suggestion cards show only when the
 * server sends some, and only for the Beginner chat type. There's no frontend
 * fallback list, so the shipped config shows none. */

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import type { ConfigResponse } from "@/lib/api/types";

const mocks = vi.hoisted(() => ({ config: null as ConfigResponse | null }));

vi.mock("./chatApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./chatApi")>()),
  useGetConfigQuery: () => ({ data: mocks.config ?? undefined }),
}));

const { WelcomeScreen } = await import("./WelcomeScreen");

const CONFIG: ConfigResponse = {
  profiles: [],
  chat_intro: "Welcome to the test deployment.",
  chat_suggestion_title: "",
  workflow_suggestions: [],
  auto_approve_steps: false,
  max_upload_bytes: 10,
};

afterEach(() => {
  mocks.config = null;
  localStorage.clear();
});

// Behavior: the shipped config sends no suggestions, so the welcome screen
// shows its intro and no cards or title line.
test("with no suggestions from the server it shows no cards and no title", () => {
  mocks.config = { ...CONFIG, chat_suggestion_title: "What would you like to do today?" };
  render(<WelcomeScreen onSelect={() => {}} />);
  expect(screen.getByRole("heading", { name: "Welcome to the test deployment." })).toBeInTheDocument();
  expect(screen.queryByText("What would you like to do today?")).not.toBeInTheDocument();
  expect(screen.queryAllByRole("button")).toHaveLength(0);
});

// Behavior: before the config loads it shows the fallback intro and no cards.
test("before the config loads it shows the fallback intro and no cards", () => {
  render(<WelcomeScreen onSelect={() => {}} />);
  expect(screen.getByRole("heading", { name: "Welcome to the Prometheus Platform." })).toBeInTheDocument();
  expect(screen.queryAllByRole("button")).toHaveLength(0);
});

// Behavior: a deployment that sets workflow-suggestions gets its cards and
// title for the Beginner chat type, and a card sends its prompt.
test("a deployment's suggestions show as cards, and a card sends its prompt", async () => {
  const user = userEvent.setup();
  const onSelect = vi.fn();
  mocks.config = {
    ...CONFIG,
    chat_suggestion_title: "Try one",
    workflow_suggestions: ["Mesh the bracket", "Run a study"],
  };
  render(<WelcomeScreen onSelect={onSelect} />);
  expect(screen.getByText("Try one")).toBeInTheDocument();
  expect(screen.getAllByRole("button")).toHaveLength(2);
  await user.click(screen.getByRole("button", { name: /Mesh the bracket/ }));
  expect(onSelect).toHaveBeenCalledWith("Mesh the bracket");
});

// Behavior: the Advanced chat type never shows cards, even when set.
test("the Advanced chat type shows no cards even when they're set", () => {
  localStorage.setItem("prometheus.chatType", "Advanced");
  mocks.config = { ...CONFIG, chat_suggestion_title: "Try one", workflow_suggestions: ["Mesh the bracket"] };
  render(<WelcomeScreen onSelect={() => {}} />);
  expect(screen.queryByText("Try one")).not.toBeInTheDocument();
  expect(screen.queryAllByRole("button")).toHaveLength(0);
});
