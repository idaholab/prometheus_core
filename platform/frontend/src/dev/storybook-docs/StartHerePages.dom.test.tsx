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

import { render, screen, within } from "@testing-library/react";
import { expect, test } from "vitest";
import { UpdatesPage, WelcomePage } from "./StartHerePages";

test("Welcome names what's in Storybook and the rules for following Prometheus", () => {
  render(<WelcomePage />);
  expect(screen.getByRole("heading", { level: 1, name: "Prometheus UI" })).toBeInTheDocument();
  for (const name of ["Design tokens", "UI", "Updates"]) {
    expect(screen.getByRole("heading", { level: 3, name })).toBeInTheDocument();
  }
  expect(screen.getByText("Use a shared component when one fits.")).toBeInTheDocument();
  // One logo per theme; the theme's CSS hides the other
  expect(screen.getAllByRole("img", { name: "Prometheus" }).map((img) => img.getAttribute("src"))).toEqual([
    "/logo_light.png",
    "/logo_dark.png",
  ]);
});

test("each card on Welcome opens its section of Storybook in the top window", () => {
  render(<WelcomePage />);
  const links = screen.getAllByRole("link").filter((a) => a.getAttribute("target") === "_top");
  expect(links.map((a) => a.getAttribute("href"))).toEqual([
    "/?path=/story/design-tokens--color",
    "/?path=/story/ui-button--primary",
    "/?path=/story/start-here--updates",
  ]);
  expect(screen.getByRole("link", { name: /Design tokens/ })).toBeInTheDocument();
});

test("Welcome names Tailwind and DaisyUI, links their docs in a new tab, and asks new components to use them", () => {
  render(<WelcomePage />);
  const tailwind = screen.getByRole("link", { name: /Tailwind CSS/ });
  expect(tailwind).toHaveAttribute("href", "https://tailwindcss.com/docs");
  expect(tailwind).toHaveAttribute("target", "_blank");
  expect(tailwind).toHaveAccessibleName(expect.stringContaining("opens in a new tab"));
  expect(screen.getByRole("link", { name: /DaisyUI/ })).toHaveAttribute(
    "href",
    "https://daisyui.com/components/",
  );
  expect(screen.getByText("Build new components with DaisyUI and Tailwind.")).toBeInTheDocument();
});

test("Updates has no logo", () => {
  render(<UpdatesPage updates={[]} />);
  expect(screen.queryByRole("img")).not.toBeInTheDocument();
});

test("an update shows its date, ticket, PR and what to do", () => {
  render(
    <UpdatesPage
      updates={[
        {
          date: "2026-12-08",
          pr: 598,
          title: "New thing",
          ticket: "PPLT-1",
          summary: "It changed.",
          action: "Nothing.",
        },
      ]}
    />,
  );
  const entry = within(screen.getByRole("list", { name: "Updates" })).getByRole("listitem");
  expect(within(entry).getByRole("heading", { name: "New thing" })).toBeInTheDocument();
  expect(within(entry).getByText("PPLT-1")).toBeInTheDocument();
  expect(within(entry).getByRole("link", { name: "PR #598 (opens in a new tab)" })).toHaveAttribute(
    "href",
    "https://github.com/idaholab/prometheus_core/pull/598",
  );
  expect(within(entry).getByText("Dec 8, 2026")).toHaveAttribute("dateTime", "2026-12-08");
  expect(within(entry).getByText("Nothing.")).toBeInTheDocument();
});

test("an update pushed straight to devel has a date but no PR link", () => {
  render(
    <UpdatesPage
      updates={[
        {
          date: "2026-12-08",
          pr: null,
          title: "Direct",
          ticket: "PPLT-3",
          summary: "Pushed.",
          action: "Nothing.",
        },
      ]}
    />,
  );
  expect(screen.getByText("Dec 8, 2026")).toBeInTheDocument();
  expect(screen.queryByRole("link")).not.toBeInTheDocument();
});

test("an update whose PR hasn't merged says it's in review instead of a date", () => {
  render(
    <UpdatesPage
      updates={[
        { date: null, pr: null, title: "Pending", ticket: "PPLT-2", summary: "Soon.", action: "Wait." },
      ]}
    />,
  );
  expect(screen.getByText("In review")).toBeInTheDocument();
  expect(screen.queryByRole("time")).not.toBeInTheDocument();
  expect(screen.queryByRole("link")).not.toBeInTheDocument();
});
