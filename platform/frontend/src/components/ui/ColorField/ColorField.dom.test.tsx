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

/* ColorField: a swatch with its label and hex that opens a picker and a hex
 * field, applies valid hex and rejects invalid hex, and the ways it closes. */
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { expect, test, vi } from "vitest";
import { ColorField } from "./ColorField.tsx";
import { parseHex } from "./parseHex.ts";

/** ColorField with its value held in state, as a settings page would hold it. */
function Harness({ onChange = () => {} }: { onChange?: (value: string) => void }) {
  const [value, setValue] = useState("#0e7490");
  return (
    <>
      <ColorField
        label="Primary"
        value={value}
        onChange={(next) => {
          setValue(next);
          onChange(next);
        }}
        description="Buttons, links, selection."
      />
      <p>Elsewhere</p>
    </>
  );
}

const trigger = () => screen.getByRole("button", { name: /Primary/ });
const hexField = () => screen.getByRole("textbox", { name: "Hex value" });

// Behavior: six hex digits, with or without "#", in either case, become
// "#RRGGBB"; anything else, shorthand included, isn't a color.
test("parseHex takes six hex digits and nothing else", () => {
  expect(parseHex("#0e7490")).toBe("#0E7490");
  expect(parseHex(" 0E7490 ")).toBe("#0E7490");
  expect(parseHex("#0E7")).toBeNull();
  expect(parseHex("#0E749G")).toBeNull();
  expect(parseHex("")).toBeNull();
});

// Behavior: the row reads as text, not only as a swatch: the label and the
// hex in caps are in the button's name, and the description describes it.
test("shows the label, the hex value and the description", () => {
  render(<Harness />);

  expect(trigger()).toHaveAccessibleName("Primary #0E7490");
  expect(trigger()).toHaveAccessibleDescription("Buttons, links, selection.");
  expect(trigger()).toHaveAttribute("aria-expanded", "false");
  expect(screen.getByTestId("swatch")).toHaveStyle({ backgroundColor: "#0E7490" });
});

// Behavior: clicking opens a dialog with the picker and the hex field, focus
// goes to the hex field, and typing a valid hex applies it right away.
test("opens a picker and applies a typed hex", async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  render(<Harness onChange={onChange} />);

  await user.click(trigger());
  const dialog = screen.getByRole("dialog", { name: "Primary color" });
  expect(trigger()).toHaveAttribute("aria-expanded", "true");
  expect(trigger()).toHaveAttribute("aria-controls", dialog.id);
  expect(hexField()).toHaveFocus();
  expect(hexField()).toHaveValue("#0E7490");

  await user.clear(hexField());
  await user.type(hexField(), "f59e0b");
  expect(onChange).toHaveBeenLastCalledWith("#F59E0B");
  expect(trigger()).toHaveAccessibleName("Primary #F59E0B");
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

// Behavior: the browser's color picker applies its color, in caps.
test("the color picker applies its color", async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  render(<Harness onChange={onChange} />);

  await user.click(trigger());
  const picker = screen.getByLabelText("Pick Primary");
  expect(picker).toHaveValue("#0e7490");
  fireEvent.input(picker, { target: { value: "#164e63" } });

  expect(onChange).toHaveBeenCalledWith("#164E63");
  expect(hexField()).toHaveValue("#164E63");
});

// Behavior: an invalid hex isn't applied; Enter or leaving the field shows an
// inline error tied to the field; fixing it clears the error.
test("an invalid hex shows an error and isn't applied", async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  render(<Harness onChange={onChange} />);

  await user.click(trigger());
  await user.clear(hexField());
  await user.type(hexField(), "#12zz");
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  await user.keyboard("{Enter}");

  const error = screen.getByRole("alert");
  expect(error).toHaveTextContent("Enter six hex digits, like #0E7490.");
  expect(hexField()).toHaveAttribute("aria-invalid", "true");
  expect(hexField()).toHaveAccessibleDescription("Enter six hex digits, like #0E7490.");
  expect(onChange).not.toHaveBeenCalled();
  expect(trigger()).toHaveAccessibleName("Primary #0E7490");

  // Other keys in the field don't check it
  await user.keyboard("{ArrowLeft}");
  expect(screen.getByRole("alert")).toBeInTheDocument();

  await user.clear(hexField());
  await user.type(hexField(), "#0f172a");
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(onChange).toHaveBeenLastCalledWith("#0F172A");

  // Leaving the field with an invalid hex shows the error too
  await user.clear(hexField());
  await user.tab();
  expect(screen.getByRole("alert")).toBeInTheDocument();
});

// Behavior: Escape closes it and puts focus back on the trigger; reopening
// starts from the current color, dropping an invalid draft and its error.
test("Escape closes it, and reopening drops an invalid draft", async () => {
  const user = userEvent.setup();
  render(<Harness />);

  await user.keyboard("{Escape}");
  await user.click(trigger());
  await user.clear(hexField());
  await user.type(hexField(), "nope{Enter}");
  expect(screen.getByRole("alert")).toBeInTheDocument();

  // Other keys leave it open
  await user.keyboard("a");
  expect(screen.getByRole("dialog")).toBeInTheDocument();

  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(trigger()).toHaveFocus();

  // Escape with it closed does nothing
  await user.keyboard("{Escape}");
  expect(trigger()).toHaveFocus();

  await user.keyboard("{Enter}");
  expect(hexField()).toHaveValue("#0E7490");
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

// Behavior: a click outside closes it, a click inside doesn't, and the
// trigger again closes it.
test("closes on a click outside or on the trigger", async () => {
  const user = userEvent.setup();
  render(<Harness />);

  await user.click(trigger());
  await user.click(screen.getByRole("dialog"));
  expect(screen.getByRole("dialog")).toBeInTheDocument();
  await user.click(screen.getByText("Elsewhere"));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

  await user.click(trigger());
  await user.click(trigger());
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(trigger()).not.toHaveAttribute("aria-controls");
});

// Behavior: the tile shows the label and the hex without "#", and still
// names the button by both; disabled, it can't be opened.
test("the tile layout, and disabled can't be opened", async () => {
  const user = userEvent.setup();
  render(<ColorField layout="tile" label="Panels" value="#081012" onChange={() => {}} disabled />);
  const tile = screen.getByRole("button", { name: "Panels 081012" });

  expect(tile).toBeDisabled();
  expect(tile).not.toHaveAccessibleDescription();
  await user.click(tile);
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

// Behavior: an enabled tile opens its picker like a row does.
test("an enabled tile opens its picker", async () => {
  const user = userEvent.setup();
  render(<ColorField layout="tile" label="Page" value="#0B1416" onChange={() => {}} />);

  await user.click(screen.getByRole("button", { name: "Page 0B1416" }));
  expect(screen.getByRole("dialog", { name: "Page color" })).toBeInTheDocument();
});

// Behavior: Tab past the hex field moves focus out, which closes the panel,
// while Shift+Tab back to the trigger (inside the field) leaves it open.
test("closes when focus moves out of it", async () => {
  const user = userEvent.setup();
  render(
    <>
      <ColorField label="Primary" value="#0E7490" onChange={() => {}} />
      <button type="button">Next</button>
    </>,
  );

  await user.click(trigger());
  await user.tab({ shift: true });
  await user.tab({ shift: true });
  expect(trigger()).toHaveFocus();
  expect(screen.getByRole("dialog")).toBeInTheDocument();

  await user.click(hexField());
  await user.tab();
  expect(screen.getByRole("button", { name: "Next" })).toHaveFocus();
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(trigger()).toHaveAttribute("aria-expanded", "false");
});

// Behavior: turning disabled while the panel is open closes it, and it
// stays closed when enabled again.
test("closes when it turns disabled while open", async () => {
  const user = userEvent.setup();
  const { rerender } = render(<ColorField label="Primary" value="#0E7490" onChange={() => {}} />);

  await user.click(trigger());
  expect(screen.getByRole("dialog")).toBeInTheDocument();

  rerender(<ColorField label="Primary" value="#0E7490" onChange={() => {}} disabled />);
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(trigger()).toHaveAttribute("aria-expanded", "false");

  rerender(<ColorField label="Primary" value="#0E7490" onChange={() => {}} />);
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

// Behavior: a value changed from elsewhere while the panel is open shows in
// the hex field once it isn't focused, and doesn't overwrite typing.
test("the hex field follows a value changed while open", async () => {
  const user = userEvent.setup();
  const { rerender } = render(<ColorField label="Primary" value="#0E7490" onChange={() => {}} />);

  await user.click(trigger());
  await user.clear(hexField());
  await user.type(hexField(), "#12");
  rerender(<ColorField label="Primary" value="#164E63" onChange={() => {}} />);
  expect(hexField()).toHaveValue("#12");

  screen.getByLabelText("Pick Primary").focus();
  rerender(<ColorField label="Primary" value="#f59e0b" onChange={() => {}} />);
  expect(hexField()).toHaveValue("#F59E0B");
  expect(screen.getByLabelText("Pick Primary")).toHaveValue("#f59e0b");
});
