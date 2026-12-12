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

/* Project branding's logo previews in a real browser, with real object URLs:
 * one the sidebar still shows keeps loading, and one nothing shows is freed.
 * ProjectBrandingTab.dom.test.tsx covers the same rules with a stubbed URL. */
import { render, screen, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import { setBranding } from "@/features/shell";
import { ProjectBrandingTab } from "./ProjectBrandingTab";

afterEach(() => {
  setBranding({ projectName: "Reactor Design", projectLogoUrl: null });
});

function renderTab() {
  const router = createMemoryRouter([{ path: "/", element: <ProjectBrandingTab /> }]);
  return render(<RouterProvider router={router} />);
}

/** Whether an object URL still loads. A freed one fails to fetch. */
async function loads(url: string): Promise<boolean> {
  try {
    await (await fetch(url)).text();
    return true;
  } catch {
    return false;
  }
}

const svg = (name: string) =>
  new File([`<svg xmlns="http://www.w3.org/2000/svg" id="${name}"/>`], `${name}.svg`, {
    type: "image/svg+xml",
  });

const logoSrc = () =>
  within(screen.getByRole("region", { name: "Logo" }))
    .getByRole("img", { name: "Reactor Design" })
    .getAttribute("src");

// Behavior: a Save turned away by an error, then Discard changes, frees the
// unsaved logo but keeps the saved one, which the sidebar still shows.
test("Discard after a blocked Save keeps the saved logo loading and frees the unsaved one", async () => {
  renderTab();
  const input = screen.getByLabelText("Choose a file");

  await userEvent.upload(input, svg("saved"));
  const saved = logoSrc()!;
  await userEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(saved).toMatch(/^blob:/);

  await userEvent.upload(input, svg("unsaved"));
  const unsaved = logoSrc()!;
  await userEvent.clear(screen.getByRole("textbox", { name: "Project name" }));
  await userEvent.click(screen.getByRole("button", { name: "Save" }));
  // Turned away: the name is empty
  expect(screen.getByRole("textbox", { name: "Project name" })).toHaveAttribute("aria-invalid", "true");

  await userEvent.click(screen.getByRole("button", { name: "Discard changes" }));
  await expect.poll(() => logoSrc()).toBe(saved);
  expect(await loads(saved)).toBe(true);
  await expect.poll(() => loads(unsaved)).toBe(false);
});
