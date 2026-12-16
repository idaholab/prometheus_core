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

/* The settings drawer's contents (PPLT-688): each control is named by its
 * label, and Reset, Cancel and Confirm keep or drop the choices. Whether the
 * drawer is open, and where focus goes, is LayoutApp's (LayoutApp.dom.test.tsx). */
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";
import { SettingsPanel } from "./SettingsPanel";

test("each dropdown and the chat type group is named by its label", () => {
  render(<SettingsPanel onClose={() => {}} />);
  expect(screen.getByRole("combobox", { name: "Model" })).toHaveValue("None");
  expect(screen.getByRole("combobox", { name: "Approval Type" })).toHaveValue("None");
  expect(screen.getByRole("radiogroup", { name: "Chat Type" })).toBeInTheDocument();
});

test("Confirm keeps the choices and Cancel puts back the last confirmed ones", async () => {
  const user = userEvent.setup();
  const onClose = vi.fn();
  render(<SettingsPanel onClose={onClose} />);
  const model = screen.getByRole("combobox", { name: "Model" });

  await user.selectOptions(model, "gpt-oss-120B (INL)");
  await user.click(screen.getByRole("button", { name: "Confirm" }));
  expect(onClose).toHaveBeenCalledTimes(1);

  await user.selectOptions(model, "None");
  await user.selectOptions(screen.getByRole("combobox", { name: "Approval Type" }), "Agent Level");
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  expect(onClose).toHaveBeenCalledTimes(2);
  expect(model).toHaveValue("gpt-oss-120B (INL)");
  expect(screen.getByRole("combobox", { name: "Approval Type" })).toHaveValue("None");
});

test("Reset goes back to the defaults without closing", async () => {
  const user = userEvent.setup();
  const onClose = vi.fn();
  render(<SettingsPanel onClose={onClose} />);
  await user.selectOptions(screen.getByRole("combobox", { name: "Model" }), "gpt-oss-120B (AmSC)");
  await user.selectOptions(screen.getByRole("combobox", { name: "Approval Type" }), "Workflow Level");

  await user.click(screen.getByRole("button", { name: "Reset" }));
  expect(screen.getByRole("combobox", { name: "Model" })).toHaveValue("None");
  expect(screen.getByRole("combobox", { name: "Approval Type" })).toHaveValue("None");
  expect(onClose).not.toHaveBeenCalled();
});
