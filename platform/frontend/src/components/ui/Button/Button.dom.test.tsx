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

/* Button as a user meets it: its name, its state, what a click does, and the
 * tooltip that names an icon-only button. How each variant looks, and the
 * tooltip showing on hover and focus, are in Button.browser.test.tsx. */
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Bell, Copy } from "lucide-react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { expect, test, vi } from "vitest";
import { Button } from "./Button.tsx";

// Behavior: a text button is named by its label; an icon-only button is named
// by its ariaLabel. The icon is hidden from screen readers either way, even
// one that doesn't hide itself (lucide icons do; a plain <svg> with a <title>
// doesn't), so the name is never read twice.
test("a text button is named by its label, an icon-only one by ariaLabel, and icons are hidden", () => {
  const icon = (
    <svg>
      <title>bell</title>
    </svg>
  );
  render(
    <>
      <Button label="Save" icon={icon} />
      <Button icon={icon} ariaLabel="Notifications" />
    </>,
  );

  expect(screen.getByRole("button", { name: "Save" })).not.toHaveAttribute("aria-label");
  expect(screen.getByRole("button", { name: "Notifications" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /bell/ })).toBeNull();
});

// Behavior: an icon sits before the label unless iconPosition is right.
test.each([
  ["left", Node.DOCUMENT_POSITION_PRECEDING],
  ["right", Node.DOCUMENT_POSITION_FOLLOWING],
] as const)("with iconPosition %s, the icon comes on that side of the label", (iconPosition, side) => {
  render(<Button label="Go" icon={<Bell data-testid="icon" />} iconPosition={iconPosition} />);

  // The label is a bare text node, so find it among the button's children
  const label = [...screen.getByRole("button", { name: "Go" }).childNodes].find(
    (node) => node.nodeType === Node.TEXT_NODE,
  );
  expect(label?.compareDocumentPosition(screen.getByTestId("icon"))).toBe(side);
});

// Behavior: an icon-only button's tooltip repeats its name, so sighted users
// see what it does; text buttons need none. DaisyUI draws the tooltip from the
// wrapper's data-tip, so that attribute is what there is to check here; whether
// it shows on hover and focus is in Button.browser.test.tsx.
test("an icon-only button's tooltip repeats its name", () => {
  render(
    <>
      <Button icon={<Bell />} ariaLabel="Notifications" tooltipPlacement="bottom" />
      <Button label="Save" />
    </>,
  );

  expect(screen.getByRole("button", { name: "Notifications" }).parentElement).toHaveAttribute(
    "data-tip",
    "Notifications",
  );
  expect(screen.getByRole("button", { name: "Save" }).parentElement).not.toHaveAttribute("data-tip");
});

// Behavior: srLabel is read after the label by screen readers only, so a row's
// "Edit" button is named for its row while sighted users see just "Edit".
test("srLabel follows the label in the accessible name, and only the label is visible", () => {
  render(<Button label="Edit" srLabel="a.vance" />);

  const edit = screen.getByRole("button", { name: "Edit a.vance" });
  // The label is a bare text node; the srLabel sits in a visually hidden span
  const label = [...edit.childNodes].find((node) => node.nodeType === Node.TEXT_NODE);
  expect(label?.textContent).toBe("Edit");
  const hidden = within(edit).getByText("a.vance");
  expect(hidden).toHaveClass("sr-only");
  expect(hidden.textContent).toBe(" a.vance");
});

// Behavior: on an icon-only button, srLabel follows ariaLabel in the name,
// while the tooltip still shows ariaLabel alone.
test("an icon-only button's srLabel follows ariaLabel in its name, and the tooltip stays ariaLabel", () => {
  render(
    <>
      <Button icon={<Bell />} ariaLabel="Copy key" srLabel="9f3c2a71" />
      <Button icon={<Bell />} ariaLabel="Notifications" />
    </>,
  );

  expect(screen.getByRole("button", { name: "Copy key 9f3c2a71" }).closest("[data-tip]")).toHaveAttribute(
    "data-tip",
    "Copy key",
  );
  expect(screen.getByRole("button", { name: "Notifications" }).closest("[data-tip]")).toHaveAttribute(
    "data-tip",
    "Notifications",
  );
});

// Behavior (button_tooltip_off): tooltip={false} drops the tooltip of an
// icon-only button that sits beside the value it acts on; leaving it out keeps
// the tooltip. The name stays ariaLabel either way.
test("button_tooltip_off: an icon-only button with tooltip={false} has no tooltip, one without keeps it", () => {
  const { rerender } = render(
    <Button variant="ghost" icon={<Copy />} ariaLabel="Copy key ID" tooltip={false} />,
  );
  expect(screen.getByRole("button", { name: "Copy key ID" }).closest("[data-tip]")).toBeNull();

  rerender(<Button variant="ghost" icon={<Copy />} ariaLabel="Copy key ID" />);
  expect(screen.getByRole("button", { name: "Copy key ID" }).parentElement).toHaveAttribute(
    "data-tip",
    "Copy key ID",
  );
});

// Behavior (button_tooltip_off): ariaLabel on a text button names it in place
// of its label, while the label stays the visible text; without ariaLabel the
// label is the name.
test("button_tooltip_off: a text button with ariaLabel takes that name and still shows its label", () => {
  render(
    <>
      <Button outline label="Copy" ariaLabel="Copy JSON" />
      <Button outline label="Copy" />
    </>,
  );

  expect(screen.getByRole("button", { name: "Copy JSON" })).toHaveTextContent(/^Copy$/);
  expect(screen.getByRole("button", { name: "Copy" })).toHaveTextContent(/^Copy$/);
});

// Behavior: a button is type="button" unless told otherwise, so it never
// submits a form by accident.
test("is type button by default, and takes another type when given", () => {
  render(
    <>
      <Button label="Cancel" />
      <Button label="Sign in" type="submit" />
    </>,
  );

  expect(screen.getByRole("button", { name: "Cancel" })).toHaveAttribute("type", "button");
  expect(screen.getByRole("button", { name: "Sign in" })).toHaveAttribute("type", "submit");
});

// Behavior: active marks the button pressed; loading marks it busy, disables
// it and shows a spinner that screen readers skip.
test("active marks it pressed; loading marks it busy and disabled", () => {
  render(
    <>
      <Button label="Bold" active />
      <Button label="Italic" />
      <Button label="Send" loading />
    </>,
  );

  expect(screen.getByRole("button", { name: "Bold" })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("button", { name: "Italic" })).not.toHaveAttribute("aria-pressed");
  const send = screen.getByRole("button", { name: "Send" });
  expect(send).toHaveTextContent(/^Send$/);
  expect(send).toBeDisabled();
  expect(send).toHaveAttribute("aria-busy", "true");
  expect(send.querySelector('[aria-hidden="true"]')).not.toBeNull();
});

test("a click calls onClick, for text and icon-only buttons", async () => {
  const user = userEvent.setup();
  const save = vi.fn();
  const notify = vi.fn();
  render(
    <>
      <Button label="Save" onClick={save} />
      <Button icon={<Bell />} ariaLabel="Notifications" onClick={notify} />
    </>,
  );

  await user.click(screen.getByRole("button", { name: "Save" }));
  await user.click(screen.getByRole("button", { name: "Notifications" }));
  expect(save).toHaveBeenCalledOnce();
  expect(notify).toHaveBeenCalledOnce();
});

test("a disabled or loading button ignores clicks", async () => {
  const user = userEvent.setup();
  const onClick = vi.fn();
  render(
    <>
      <Button label="Save" onClick={onClick} disabled />
      <Button label="Send" onClick={onClick} loading />
    </>,
  );

  await user.click(screen.getByRole("button", { name: "Save" }));
  await user.click(screen.getByRole("button", { name: "Send" }));
  expect(onClick).not.toHaveBeenCalled();
});

test("a button with no onClick can be clicked without error", async () => {
  const user = userEvent.setup();
  render(<Button label="Later" />);
  await user.click(screen.getByRole("button", { name: "Later" }));
  expect(screen.getByRole("button", { name: "Later" })).toBeEnabled();
});

test("navTo opens the route after onClick runs", async () => {
  const user = userEvent.setup();
  const onClick = vi.fn();
  const router = createMemoryRouter(
    [
      { path: "/", element: <Button label="Open workflows" navTo="/workflows" onClick={onClick} /> },
      { path: "/workflows", element: <p>Workflows</p> },
    ],
    { initialEntries: ["/"] },
  );
  render(<RouterProvider router={router} />);

  await user.click(screen.getByRole("button", { name: "Open workflows" }));
  expect(onClick).toHaveBeenCalledOnce();
  expect(await screen.findByText("Workflows")).toBeInTheDocument();
  expect(router.state.location.pathname).toBe("/workflows");
});

// Behavior: a download is a real link, so the browser saves the file under its
// name and offers its own link actions; it still reads like the button, and
// a click still reaches onClick.
test("with download, it is a link that saves the file, named like the button", async () => {
  const user = userEvent.setup();
  const onClick = vi.fn();
  render(
    <>
      <Button
        label="Download"
        icon={<Bell />}
        outline
        onClick={onClick}
        download={{ href: "/files/plant.ifc", filename: "plant_rc7.ifc" }}
      />
      <Button icon={<Bell />} ariaLabel="Download model" download={{ href: "/m.ifc", filename: "m.ifc" }} />
    </>,
  );

  const link = screen.getByRole("link", { name: "Download" });
  expect(link).toHaveAttribute("href", "/files/plant.ifc");
  expect(link).toHaveAttribute("download", "plant_rc7.ifc");
  expect(screen.queryByRole("button")).toBeNull();

  // jsdom doesn't navigate, so the click only has to reach onClick.
  await user.click(link);
  expect(onClick).toHaveBeenCalledOnce();

  const iconOnly = screen.getByRole("link", { name: "Download model" });
  expect(iconOnly.parentElement).toHaveAttribute("data-tip", "Download model");
});
