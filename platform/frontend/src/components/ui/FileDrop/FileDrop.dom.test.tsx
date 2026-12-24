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

/* FileDrop: a file chosen by clicking or dropped on it reaches the caller, a
 * file of the wrong type gets an inline error instead, and the keyboard opens
 * the picker. FileDrop.browser.test.tsx covers how each state looks. */
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";
import { FileDrop } from "./FileDrop.tsx";

const ACCEPT = [".svg", ".png", "image/svg+xml", "image/png"];
const svg = () => new File(["<svg/>"], "logo.svg", { type: "image/svg+xml" });
const jpg = () => new File(["jpg"], "photo.jpg", { type: "image/jpeg" });

function renderDrop(onFile = vi.fn()) {
  render(
    <FileDrop
      accept={ACCEPT}
      label="or drop an SVG or PNG"
      hint="Square, at least 64 × 64. Shown at 32 px in the sidebar."
      onFile={onFile}
    />,
  );
  return onFile;
}

/** A drag's data while a file is held: its types include "Files". */
const holding = (...types: string[]) => ({
  dataTransfer: { files: [], types: types.length ? types : ["Files"] },
});

const upload = () => screen.getByRole("button", { name: "Upload" });
const input = () => screen.getByLabelText<HTMLInputElement>("Choose a file");
const zone = () => upload().closest("[data-state]")!;

// Behavior: the Upload button is described by the line and hint, so a screen
// reader hears what to upload and what size, and the picker only offers the
// allowed types.
test("names what to upload and limits the picker to the allowed types", () => {
  renderDrop();

  expect(upload()).toHaveAccessibleDescription(
    "or drop an SVG or PNG Square, at least 64 × 64. Shown at 32 px in the sidebar.",
  );
  expect(input()).toHaveAttribute("accept", ".svg,.png,image/svg+xml,image/png");
  expect(screen.queryByRole("alert")).toBeEmptyDOMElement();
});

// Behavior: clicking Upload, or anywhere in the dashed area, opens the file
// picker; a file chosen there is handed to the caller.
test("clicking Upload or the area opens the picker, and the chosen file reaches the caller", async () => {
  const user = userEvent.setup();
  const onFile = renderDrop();
  const pick = vi.spyOn(input(), "click");

  await user.click(upload());
  expect(pick).toHaveBeenCalledTimes(1);
  await user.click(screen.getByText("Square, at least 64 × 64. Shown at 32 px in the sidebar."));
  expect(pick).toHaveBeenCalledTimes(2);

  await user.upload(input(), svg());
  expect(onFile).toHaveBeenCalledWith(expect.objectContaining({ name: "logo.svg" }));
  // Cleared, so choosing the same file again still counts
  expect(input().value).toBe("");
});

// Behavior: the keyboard gets there too: Tab reaches Upload, and Enter or
// Space opens the picker.
test("Tab reaches Upload, and Enter or Space opens the picker", async () => {
  const user = userEvent.setup();
  renderDrop();
  const pick = vi.spyOn(input(), "click");

  await user.tab();
  expect(upload()).toHaveFocus();
  await user.keyboard("{Enter}");
  await user.keyboard(" ");
  expect(pick).toHaveBeenCalledTimes(2);
});

// Behavior: holding a file over the area shows the drag-over state, which
// stays while the pointer crosses the text inside and ends when it leaves;
// dropping an allowed file hands it to the caller.
test("dragging over shows the drag-over state, and a dropped file reaches the caller", () => {
  const onFile = renderDrop();

  fireEvent.dragEnter(zone(), holding());
  expect(zone()).toHaveAttribute("data-state", "dragging");
  // Over the text inside: an enter on it, then a leave from the zone
  fireEvent.dragEnter(upload(), holding());
  fireEvent.dragLeave(zone());
  expect(zone()).toHaveAttribute("data-state", "dragging");
  fireEvent.dragLeave(upload());
  expect(zone()).toHaveAttribute("data-state", "idle");
  // A stray leave never counts below zero
  fireEvent.dragLeave(zone());
  fireEvent.dragEnter(zone(), holding());
  expect(zone()).toHaveAttribute("data-state", "dragging");

  fireEvent.dragOver(zone(), holding());
  fireEvent.drop(zone(), { dataTransfer: { files: [svg()] } });
  expect(zone()).toHaveAttribute("data-state", "idle");
  expect(onFile).toHaveBeenCalledWith(expect.objectContaining({ name: "logo.svg" }));
});

// Behavior: dragging text or a link over the area isn't a file drag: it
// shows no drag-over state and isn't taken as a drop.
test("dragging text or a link shows no drag-over state", () => {
  renderDrop();

  const enter = fireEvent.dragEnter(zone(), holding("text/plain", "text/uri-list"));
  expect(zone()).toHaveAttribute("data-state", "idle");
  expect(enter).toBe(true);
  expect(fireEvent.dragOver(zone(), holding("text/plain"))).toBe(true);
  expect(fireEvent.dragOver(zone(), holding())).toBe(false);
});

// Behavior: a file of another type, dropped or chosen, isn't handed on: an
// inline error names it and the allowed types, and Upload is described by
// it. An allowed file afterwards clears the error.
test("a file of another type gets an inline error, and an allowed one clears it", async () => {
  const user = userEvent.setup({ applyAccept: false });
  const onFile = renderDrop();

  fireEvent.drop(zone(), { dataTransfer: { files: [jpg()] } });
  expect(onFile).not.toHaveBeenCalled();
  expect(screen.getByRole("alert")).toHaveTextContent("photo.jpg can't be used. Choose SVG or PNG.");
  expect(zone()).toHaveAttribute("data-state", "rejected");
  expect(upload()).toHaveAccessibleDescription(expect.stringContaining("photo.jpg can't be used."));

  await user.upload(input(), jpg());
  expect(onFile).not.toHaveBeenCalled();

  await user.upload(input(), svg());
  expect(onFile).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("alert")).toBeEmptyDOMElement();
  expect(zone()).toHaveAttribute("data-state", "idle");
});

// Behavior: turning the same file away twice puts a new message in the live
// region, so it's announced again rather than left as unchanged text.
test("the same file turned away twice is announced again", () => {
  renderDrop();

  fireEvent.drop(zone(), { dataTransfer: { files: [jpg()] } });
  const first = screen.getByText("photo.jpg can't be used. Choose SVG or PNG.");
  fireEvent.drop(zone(), { dataTransfer: { files: [jpg()] } });
  const second = screen.getByText("photo.jpg can't be used. Choose SVG or PNG.");

  expect(second).not.toBe(first);
  expect(first).not.toBeInTheDocument();
  expect(screen.getByRole("alert")).toContainElement(second);
});

// Behavior: a drop with no file in it (text, or a cancelled picker) does nothing.
test("a drop or pick with no file does nothing", () => {
  const onFile = renderDrop();

  fireEvent.drop(zone(), { dataTransfer: { files: [] } });
  fireEvent.change(input(), { target: { files: [] } });
  expect(onFile).not.toHaveBeenCalled();
  expect(zone()).toHaveAttribute("data-state", "idle");
});

// Behavior: MIME types in the allowed list are named in the error too, and
// with none it can name, the error still says what to do.
test("the error names MIME types, or asks for another file when it can't", () => {
  const notes = () => new File([""], "notes.txt", { type: "text/plain" });
  const { unmount } = render(<FileDrop accept={["image/*"]} label="or drop an image" onFile={vi.fn()} />);
  fireEvent.drop(zone(), { dataTransfer: { files: [notes()] } });
  expect(screen.getByRole("alert")).toHaveTextContent("notes.txt can't be used. Choose any image.");
  unmount();

  render(<FileDrop accept={["application/vnd.ms-excel"]} label="or drop a sheet" onFile={vi.fn()} />);
  fireEvent.drop(zone(), { dataTransfer: { files: [notes()] } });
  expect(screen.getByRole("alert")).toHaveTextContent("notes.txt can't be used. Choose another file.");
});

// Behavior: without a hint, only the line shows, and Upload is described by it alone.
test("the hint is optional", () => {
  render(<FileDrop accept={[".csv"]} label="or drop a CSV" onFile={vi.fn()} />);

  expect(upload()).toHaveAccessibleDescription("or drop a CSV");
});
