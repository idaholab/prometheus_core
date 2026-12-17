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

/* The inputs the chat follow-up form and the Workflow Console's run form share: one per
 * input type, its starting value, and what a change gives back. */
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";
import type { FormField } from "@/lib/api/types";
import { FollowupForm } from "./FollowupForm";
import { FormFieldControl } from "./FormFieldControl";
import { initialValues } from "./formValues";

const field = (over: Partial<FormField>): FormField => ({
  id: "f",
  label: "Field",
  input_type: "text",
  required: false,
  ...over,
});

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

test("the follow-up form draws every input type and sends what was entered", async () => {
  const user = userEvent.setup();
  const onSubmit = vi.fn();
  render(
    <FollowupForm
      fields={[
        field({ id: "notes", label: "Notes", input_type: "textarea", placeholder: "Anything else", rows: 2 }),
        field({
          id: "grade",
          label: "Grade",
          input_type: "select",
          options: [
            { label: "SS316", value: "ss316" },
            { label: "SS304", value: "ss304" },
          ],
        }),
        field({ id: "irradiated", label: "Irradiated", input_type: "checkbox" }),
        field({ id: "temp", label: "Temperature", input_type: "number", min: 0, max: 900, step: 1 }),
        field({ id: "email", label: "Email", input_type: "email" }),
        field({ id: "secret", label: "Secret", input_type: "password" }),
        field({ id: "day", label: "Day", input_type: "date" }),
        field({ id: "when", label: "When", input_type: "datetime" }),
        field({ id: "name", label: "Name", required: true }),
      ]}
      onSubmit={onSubmit}
    />,
  );

  expect(screen.getByLabelText("Notes")).toHaveAttribute("rows", "2");
  expect(screen.getByLabelText("Notes")).toHaveAttribute("placeholder", "Anything else");
  expect(screen.getByLabelText("Email")).toHaveAttribute("type", "email");
  expect(screen.getByLabelText("Secret")).toHaveAttribute("type", "password");
  expect(screen.getByLabelText("Day")).toHaveAttribute("type", "date");
  expect(screen.getByLabelText("When")).toHaveAttribute("type", "datetime-local");
  expect(screen.getByLabelText("Temperature")).toHaveAttribute("max", "900");
  expect(screen.getByLabelText(/Name/)).toHaveAttribute("aria-required", "true");

  await user.type(screen.getByLabelText("Notes"), "fresh sample");
  await user.selectOptions(screen.getByLabelText("Grade"), "ss304");
  await user.click(screen.getByLabelText("Irradiated"));
  await user.type(screen.getByLabelText("Temperature"), "350");
  await user.type(screen.getByLabelText(/Name/), "run 1");
  await user.click(screen.getByRole("button", { name: "Submit" }));

  expect(onSubmit).toHaveBeenCalledWith(
    expect.objectContaining({
      notes: "fresh sample",
      grade: "ss304",
      irradiated: true,
      temp: 350,
      name: "run 1",
    }),
  );
});

test("an emptied number is empty again, not zero", async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  render(<FormFieldControl field={field({ input_type: "number" })} value={4} onChange={onChange} />);
  await user.clear(screen.getByRole("spinbutton"));
  expect(onChange).toHaveBeenLastCalledWith("");
});

test("an invalid field is marked and styled as wrong in every input type, and starts empty with no value", () => {
  const types = ["textarea", "select", "checkbox", "text"] as const;
  for (const input_type of types) {
    const { container, unmount } = render(
      <FormFieldControl
        field={field({ id: input_type, input_type })}
        value={undefined}
        invalid
        describedBy="why"
        onChange={() => {}}
      />,
    );
    const control = container.querySelector("textarea, select, input")!;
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

test("a textarea is three rows unless the field says otherwise", () => {
  render(<FormFieldControl field={field({ input_type: "textarea" })} value="" onChange={() => {}} />);
  expect(screen.getByRole("textbox")).toHaveAttribute("rows", "3");
});
