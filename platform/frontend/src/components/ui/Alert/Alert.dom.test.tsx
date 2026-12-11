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

/* What Alert shows and announces. How each tone looks is in Alert.browser.test.tsx. */
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";
import { Alert, type AlertTone } from "./Alert.tsx";

// Behavior: errors and warnings are announced when they appear; info and
// success sit quietly on the page.
test.each<[AlertTone, boolean]>([
  ["error", true],
  ["warning", true],
  ["info", false],
  ["success", false],
])("a %s alert is announced: %s", (tone, announced) => {
  render(<Alert tone={tone}>Message</Alert>);

  if (announced) expect(screen.getByRole("alert")).toHaveTextContent("Message");
  else expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(screen.getByText("Message")).toBeInTheDocument();
});

// Behavior: a caller can turn the announcement on or off, e.g. for an error
// that's on the page from the start.
test("announce overrides the tone's default", () => {
  const { rerender } = render(
    <Alert tone="error" announce={false}>
      Quiet
    </Alert>,
  );
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();

  rerender(
    <Alert tone="info" announce>
      Loud
    </Alert>,
  );
  expect(screen.getByRole("alert")).toHaveTextContent("Loud");
});

// Behavior: the title and the message both show, title first.
test("shows the title above the message", () => {
  render(
    <Alert tone="error" title="Couldn't load users">
      The server didn't respond.
    </Alert>,
  );

  expect(screen.getByRole("alert")).toHaveTextContent("Couldn't load users" + "The server didn't respond.");
});

// Behavior: a title on its own is enough; no empty message box is drawn.
test("a title without a message shows only the title", () => {
  render(<Alert tone="success" title="Source connected" />);

  const title = screen.getByText("Source connected");
  expect(title.parentElement!.children).toHaveLength(1);
});

// Behavior: a message that renders as nothing, such as a conditional that
// came out false, draws no empty message row under the title.
test.each([
  ["null", null],
  ["false", false],
  ["an empty string", ""],
])("a title with %s as the message shows only the title", (_, message) => {
  render(
    <Alert tone="error" title="Couldn't load users">
      {message}
    </Alert>,
  );

  const title = screen.getByText("Couldn't load users");
  expect(title.parentElement!.children).toHaveLength(1);
});

// Behavior: with no action or dismiss there are no buttons.
test("has no buttons unless asked", () => {
  render(<Alert tone="info">Message</Alert>);

  expect(screen.queryByRole("button")).not.toBeInTheDocument();
});

// Behavior: the action and dismiss are real buttons that call back.
test("the action and dismiss buttons call back", async () => {
  const user = userEvent.setup();
  const onAction = vi.fn();
  const onDismiss = vi.fn();
  render(
    <Alert
      tone="error"
      title="Couldn't load users"
      action={{ label: "Try again", onClick: onAction }}
      onDismiss={onDismiss}
    >
      The server didn't respond.
    </Alert>,
  );

  await user.click(screen.getByRole("button", { name: "Try again" }));
  expect(onAction).toHaveBeenCalledOnce();
  expect(onDismiss).not.toHaveBeenCalled();

  await user.click(screen.getByRole("button", { name: "Dismiss" }));
  expect(onDismiss).toHaveBeenCalledOnce();
});

// Behavior: the icon is decorative (the title or message says what happened),
// so screen readers skip it.
test("the tone icon is hidden from screen readers", () => {
  render(<Alert tone="warning">Message</Alert>);

  expect(screen.getByRole("alert").querySelector("svg")).toHaveAttribute("aria-hidden", "true");
});

// Behavior: the error icon is the circled X, so it can't be mistaken for the
// plain X of the Dismiss button beside it.
test("the error icon is a circled X, unlike the Dismiss X", () => {
  render(
    <Alert tone="error" onDismiss={() => {}}>
      Message
    </Alert>,
  );

  const [icon] = screen.getByRole("alert").querySelectorAll("svg");
  expect(icon).toHaveClass("lucide-circle-x");
  expect(screen.getByRole("button", { name: "Dismiss" }).querySelector("svg")).toHaveClass("lucide-x");
});
