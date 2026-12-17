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

/* The input for one FormField, which the chat follow-up form and the Workflow Console's
 * run form share: one per input type, its starting value, and what a change gives back. */
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { expect, test, vi } from "vitest";
import type { FormField } from "@/lib/api/types";
import { FormFieldControl } from "./FormFieldControl";
import { initialValues } from "./formValues";

const field = (over: Partial<FormField>): FormField => ({
  id: "f",
  label: "Field",
  input_type: "text",
  required: false,
  ...over,
});

/** The control with a label, holding its value, and reporting each change to `onChange`. */
function Labeled({ f, onChange }: { f: FormField; onChange: (value: unknown) => void }) {
  const [value, setValue] = useState(() => initialValues([f])[f.id]);
  return (
    <>
      <label htmlFor={f.id}>{f.label}</label>
      <FormFieldControl
        field={f}
        value={value}
        onChange={(next) => {
          setValue(next);
          onChange(next);
        }}
      />
    </>
  );
}

test("each field starts at its default, else unchecked, its first option, or empty", () => {
  expect(
    initialValues([
      field({ id: "given", default: 5 }),
      field({ id: "box", input_type: "checkbox" }),
      field({ id: "pick", input_type: "select", options: [{ label: "A", value: "a" }] }),
      field({ id: "none", input_type: "select" }),
      field({ id: "text" }),
    ]),
  ).toEqual({ given: 5, box: false, pick: "a", none: "", text: "" });
});

test("each input type gives back its kind of value", async () => {
  const user = userEvent.setup();
  const changes = vi.fn();
  const options = [
    { label: "SS316", value: "ss316" },
    { label: "SS304", value: "ss304" },
  ];
  render(
    <>
      <Labeled f={field({ id: "notes", label: "Notes", input_type: "textarea" })} onChange={changes} />
      <Labeled f={field({ id: "grade", label: "Grade", input_type: "select", options })} onChange={changes} />
      <Labeled f={field({ id: "hot", label: "Irradiated", input_type: "checkbox" })} onChange={changes} />
      <Labeled
        f={field({ id: "temp", label: "Temperature", input_type: "number", max: 900 })}
        onChange={changes}
      />
    </>,
  );

  await user.type(screen.getByRole("textbox", { name: "Notes" }), "x");
  await user.selectOptions(screen.getByRole("combobox", { name: "Grade" }), "ss304");
  await user.click(screen.getByRole("checkbox", { name: "Irradiated" }));
  await user.type(screen.getByRole("spinbutton", { name: "Temperature" }), "3");

  expect(changes.mock.calls.map(([value]) => value)).toEqual(["x", "ss304", true, 3]);
  expect(screen.getByRole("spinbutton", { name: "Temperature" })).toHaveAttribute("max", "900");
});

test.each([
  ["email", "email"],
  ["password", "password"],
  ["date", "date"],
  ["datetime", "datetime-local"],
  ["text", "text"],
] as const)("a %s field is an input of type %s", (input_type, type) => {
  const { container } = render(
    <FormFieldControl field={field({ input_type })} value="" onChange={() => {}} />,
  );
  // A password or date input has no role to find it by
  expect(container.querySelector("input")).toHaveAttribute("type", type);
});

test("an emptied number is empty again, not zero", async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  render(<FormFieldControl field={field({ input_type: "number" })} value={4} onChange={onChange} />);
  await user.clear(screen.getByRole("spinbutton"));
  expect(onChange).toHaveBeenLastCalledWith("");
});

test("a required field says so", () => {
  render(<FormFieldControl field={field({ required: true })} value="" onChange={() => {}} />);
  expect(screen.getByRole("textbox")).toHaveAttribute("aria-required", "true");
});

test("an invalid field is marked and styled as wrong in every input type, and starts empty with no value", () => {
  const types = ["textarea", "select", "checkbox", "text"] as const;
  for (const input_type of types) {
    const { unmount } = render(
      <FormFieldControl
        field={field({ id: input_type, input_type })}
        value={undefined}
        invalid
        describedBy="why"
        onChange={() => {}}
      />,
    );
    const role = { textarea: "textbox", select: "combobox", checkbox: "checkbox", text: "textbox" }[
      input_type
    ];
    const control = screen.getByRole(role);
    expect(control, input_type).toHaveAttribute("aria-invalid", "true");
    expect(control, input_type).toHaveAttribute("aria-describedby", "why");
    // A select with no options has no value at all
    if (input_type === "textarea" || input_type === "text") expect(control, input_type).toHaveValue("");
    if (input_type === "textarea") expect(control).toHaveClass("textarea-error");
    if (input_type === "select") expect(control).toHaveClass("select-error");
    if (input_type === "text") expect(control).toHaveClass("input-error");
    unmount();
  }
});

test("a textarea is three rows unless the field says otherwise, and shows its placeholder", () => {
  const { rerender } = render(
    <FormFieldControl field={field({ input_type: "textarea" })} value="" onChange={() => {}} />,
  );
  expect(screen.getByRole("textbox")).toHaveAttribute("rows", "3");
  rerender(
    <FormFieldControl
      field={field({ input_type: "textarea", rows: 2, placeholder: "Anything else" })}
      value=""
      onChange={() => {}}
    />,
  );
  expect(screen.getByRole("textbox")).toHaveAttribute("rows", "2");
  expect(screen.getByRole("textbox")).toHaveAttribute("placeholder", "Anything else");
});
