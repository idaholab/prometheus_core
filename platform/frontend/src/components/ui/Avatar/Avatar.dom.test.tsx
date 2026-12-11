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

/* Avatar: a logo when there's one, the name's initials when there isn't. */
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { Avatar } from "./Avatar.tsx";

// Behavior: without a logo, the mark shows the initials and is named for
// screen readers by the whole name.
test("without a logo, it shows the initials, named by the whole name", () => {
  render(<Avatar name="Research & Development" />);

  const mark = screen.getByRole("img", { name: "Research & Development" });
  expect(mark).toHaveTextContent(/^RD$/);
});

// Behavior: with a logo, the image shows with the name as its alt text.
test("with a logo, it shows the image with the name as its alt text", () => {
  render(<Avatar name="Idaho National Laboratory" src="/logo.png" />);

  const image = screen.getByRole("img", { name: "Idaho National Laboratory" });
  expect(image.tagName).toBe("IMG");
  expect(image).toHaveAttribute("src", "/logo.png");
});

// Behavior: a logo that fails to load gives way to the initials, and a new
// logo gets its own try.
test("a logo that fails to load falls back to the initials, and a new logo is tried", () => {
  const { rerender } = render(<Avatar name="Elena Voss" src="/missing.png" shape="round" />);
  fireEvent.error(screen.getByRole("img"));

  expect(screen.getByRole("img", { name: "Elena Voss" })).toHaveTextContent(/^EV$/);

  rerender(<Avatar name="Elena Voss" src="/elena.png" shape="round" />);
  expect(screen.getByRole("img", { name: "Elena Voss" })).toHaveAttribute("src", "/elena.png");
});

// Behavior: an empty logo URL counts as no logo, so the initials show
// rather than an empty image.
test("an empty logo URL shows the initials, not an image", () => {
  render(<Avatar name="Idaho National Laboratory" src="" />);

  const mark = screen.getByRole("img", { name: "Idaho National Laboratory" });
  expect(mark.tagName).toBe("SPAN");
  expect(mark).toHaveTextContent(/^IN$/);
});

// Behavior: when the name is shown beside it, the mark is hidden from screen
// readers, with a logo or with initials, so the name isn't read twice.
test.each([
  ["initials", undefined],
  ["a logo", "/logo.png"],
])("a decorative mark with %s is hidden from screen readers", (_, src) => {
  const { container } = render(<Avatar name="Thermal Lab" src={src} decorative />);

  expect(screen.queryByRole("img")).not.toBeInTheDocument();
  expect(screen.queryByLabelText("Thermal Lab")).not.toBeInTheDocument();
  expect(container.firstElementChild).toBeInTheDocument();
});

// Behavior: with the mark fallback and no logo, it shows the atom mark, not
// initials, and is still named by the whole name. The atom itself is hidden.
test("with the mark fallback and no logo, it shows the atom, named by the whole name", () => {
  render(<Avatar name="Research & Development" fallback="mark" />);

  const mark = screen.getByRole("img", { name: "Research & Development" });
  expect(mark).toHaveTextContent(/^$/);
  const atom = mark.querySelector("svg");
  expect(atom).toHaveClass("lucide-atom");
  expect(atom).toHaveAttribute("aria-hidden", "true");
});

// Behavior: with the mark fallback, a logo shows when there's one, and the
// mark takes over when it fails to load.
test("with the mark fallback, a logo that fails to load gives way to the mark", () => {
  render(<Avatar name="Thermal Lab" src="/missing.png" fallback="mark" />);
  expect(screen.getByRole("img", { name: "Thermal Lab" }).tagName).toBe("IMG");

  fireEvent.error(screen.getByRole("img"));

  const mark = screen.getByRole("img", { name: "Thermal Lab" });
  expect(mark.tagName).toBe("SPAN");
  expect(mark.querySelector("svg")).toHaveClass("lucide-atom");
});

// Behavior: a decorative mark fallback is hidden from screen readers too.
test("a decorative mark fallback is hidden from screen readers", () => {
  const { container } = render(<Avatar name="Thermal Lab" fallback="mark" decorative />);

  expect(screen.queryByRole("img")).not.toBeInTheDocument();
  expect(container.firstElementChild).toHaveAttribute("aria-hidden", "true");
});
