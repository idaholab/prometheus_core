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
import { expect, test, vi } from "vitest";
import type { FormField } from "@/lib/api/types";
import { FollowupForm } from "./FollowupForm";

const field = (over: Partial<FormField>): FormField => ({
  id: "f",
  label: "Field",
  input_type: "text",
  required: false,
  ...over,
});

test("the follow-up form sends what was entered in each field, once its required ones are filled", async () => {
  const user = userEvent.setup();
  const onSubmit = vi.fn();
  render(
    <FollowupForm
      fields={[
        field({ id: "notes", label: "Notes", input_type: "textarea" }),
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
        field({ id: "temp", label: "Temperature", input_type: "number" }),
        field({ id: "name", label: "Name", required: true }),
      ]}
      onSubmit={onSubmit}
    />,
  );
  const submit = screen.getByRole("button", { name: "Submit" });
  expect(submit).toBeDisabled();

  await user.type(screen.getByRole("textbox", { name: "Notes" }), "fresh sample");
  await user.selectOptions(screen.getByRole("combobox", { name: "Grade" }), "ss304");
  await user.click(screen.getByRole("checkbox", { name: "Irradiated" }));
  await user.type(screen.getByRole("spinbutton", { name: "Temperature" }), "350");
  await user.type(screen.getByRole("textbox", { name: /Name/ }), "run 1");
  await user.click(submit);

  expect(onSubmit).toHaveBeenCalledWith({
    notes: "fresh sample",
    grade: "ss304",
    irradiated: true,
    temp: 350,
    name: "run 1",
  });
});
