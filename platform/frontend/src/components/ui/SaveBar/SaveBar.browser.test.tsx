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

/* SaveBar in a real browser, with the app's CSS: its colors in each theme
 * (Figma SaveBar), and that it docks to the bottom of a scrolling content
 * area without covering the last field. SaveBar.dom.test.tsx covers what it
 * says and does. */
import { render, screen, within } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { setTheme, THEMES, token } from "@/test/browserColors";
import { SAVED_DURATION_MS, SaveBar } from "./SaveBar.tsx";

const noop = () => {};
const style = (element: Element) => getComputedStyle(element);
/** What shadow-dock, the token for a bar docked to the bottom, resolves to. */
function dockShadow() {
  const probe = document.createElement("div");
  probe.className = "shadow-dock";
  document.body.append(probe);
  const shadow = getComputedStyle(probe).boxShadow;
  probe.remove();
  return shadow;
}
const dot = () => screen.getByRole("region", { name: "Save changes" }).querySelector("span[aria-hidden]")!;

for (const theme of THEMES) {
  // Behavior: the bar is a raised panel (base-200) with a divider line on
  // top and the dock shadow, a warning dot and the message in base-content,
  // as in Figma.
  test(`an unsaved bar is a raised panel with a warning dot (${theme} theme)`, () => {
    setTheme(theme);
    render(<SaveBar changedFields={["Org logo"]} onDiscard={noop} onSave={noop} />);
    const bar = style(screen.getByRole("region", { name: "Save changes" }));

    expect(bar.backgroundColor).toBe(token("base-200"));
    expect(bar.borderTopColor).toBe(token("line"));
    expect(bar.borderTopWidth).toBe("1px");
    expect(bar.boxShadow).not.toBe("none");
    expect(bar.boxShadow).toBe(dockShadow());
    expect(style(dot()).backgroundColor).toBe(token("warning-mark"));
    expect(style(screen.getByText("Unsaved changes · Org logo")).color).toBe(token("base-content"));
    expect(style(screen.getByRole("button", { name: "Save" })).backgroundColor).toBe(token("primary"));
  });

  // Behavior: a failed save turns the dot and the message to the error color
  // that reads on the panel.
  test(`a failed bar shows its message in the error text color (${theme} theme)`, () => {
    setTheme(theme);
    render(<SaveBar changedFields={["Org logo"]} onDiscard={noop} onSave={noop} status="failed" />);

    expect(style(dot()).backgroundColor).toBe(token("error-mark"));
    // Scoped to the bar: the status region repeats the message for screen readers
    const message = within(screen.getByRole("region", { name: "Save changes" })).getByText(
      "Couldn't save. Your changes are still here.",
    );
    expect(style(message).color).toBe(token("error-text"));
  });

  // Behavior: a turned-away Save's reason reads in the error text color, with
  // the error dot, like a failed save.
  test(`a turned-away Save shows its reason in the error text color (${theme} theme)`, () => {
    setTheme(theme);
    render(
      <SaveBar
        changedFields={["Org name"]}
        onDiscard={noop}
        onSave={noop}
        problem="Fix the Org name to save."
      />,
    );

    expect(style(dot()).backgroundColor).toBe(token("error-mark"));
    const message = within(screen.getByRole("region", { name: "Save changes" })).getByText(
      "Fix the Org name to save.",
    );
    expect(style(message).color).toBe(token("error-text"));
  });
}

// Behavior: last in a scrolling content area, the bar stays at its bottom
// edge while the form scrolls, and scrolled to the end, the last field sits
// above the bar rather than behind it.
test("docks to the bottom of the content area without covering the last field", () => {
  render(
    <div data-testid="content" style={{ height: 300, overflowY: "auto" }}>
      <div style={{ height: 800 }}>Form</div>
      <p>Last field</p>
      <SaveBar changedFields={["Org logo"]} onDiscard={noop} onSave={noop} />
    </div>,
  );
  const content = screen.getByTestId("content");
  const bar = () => screen.getByRole("region", { name: "Save changes" }).getBoundingClientRect();

  expect(bar().bottom).toBeCloseTo(content.getBoundingClientRect().bottom, 0);

  content.scrollTop = content.scrollHeight;
  expect(bar().bottom).toBeCloseTo(content.getBoundingClientRect().bottom, 0);
  expect(screen.getByText("Last field").getBoundingClientRect().bottom).toBeLessThanOrEqual(bar().top);
});

// Behavior: in a real browser, which drops focus from a button that becomes
// disabled, focus on Save stays in the bar while saving, and a failed save
// puts it on Try again.
test("focus on Save stays in the bar while saving, then moves to Try again", async () => {
  const { rerender } = render(<SaveBar changedFields={["Org logo"]} onDiscard={noop} onSave={noop} />);
  screen.getByRole("button", { name: "Save" }).focus();

  rerender(<SaveBar changedFields={["Org logo"]} onDiscard={noop} onSave={noop} status="saving" />);
  await new Promise(requestAnimationFrame);
  expect(screen.getByRole("region", { name: "Save changes" })).toHaveFocus();

  rerender(<SaveBar changedFields={["Org logo"]} onDiscard={noop} onSave={noop} status="failed" />);
  expect(screen.getByRole("button", { name: "Try again" })).toHaveFocus();
});

// Behavior: in a real browser, a save that goes through shows "Changes saved"
// with a success dot and no buttons, then the bar hides and focus goes back
// to the field the user was in before pressing Save.
test("a save that goes through says Changes saved, then hides and returns focus", async () => {
  const page = (changedFields: string[], status: "idle" | "saving" = "idle") => (
    <main>
      <h1>Branding &amp; customization</h1>
      <input aria-label="Org name" />
      <SaveBar changedFields={changedFields} onDiscard={noop} onSave={noop} status={status} />
    </main>
  );
  const { rerender } = render(page(["Org name"]));
  screen.getByRole("textbox", { name: "Org name" }).focus();
  screen.getByRole("button", { name: "Save" }).focus();
  rerender(page(["Org name"], "saving"));
  rerender(page([]));

  const bar = screen.getByRole("region", { name: "Save changes" });
  expect(bar).toHaveFocus();
  expect(screen.getByRole("status")).toHaveTextContent("Changes saved");
  expect(within(bar).queryByRole("button")).not.toBeInTheDocument();
  expect(style(dot()).backgroundColor).toBe(token("success-mark"));
  expect(style(within(bar).getByText("Changes saved")).color).toBe(token("success-text"));

  await vi.waitFor(
    () => expect(screen.queryByRole("region", { name: "Save changes" })).not.toBeInTheDocument(),
    { timeout: SAVED_DURATION_MS * 2 },
  );
  expect(screen.getByRole("textbox", { name: "Org name" })).toHaveFocus();
});

// Behavior: in a real browser, with the app's layout (page title in the
// header, outside <main>, and the Home pane hidden by class inside it), when
// the field that had focus is gone, focus goes to the page title, not to an
// h1 in the hidden pane or the top of the page.
test("after a save, focus goes to the header's page title if the field is gone", async () => {
  const page = (changedFields: string[], status: "idle" | "saving" = "idle", field = true) => (
    <>
      <header>
        <h1>Branding &amp; customization</h1>
      </header>
      <main>
        <div className="hidden">
          <h1>A heading in a chat reply</h1>
        </div>
        {field && <input aria-label="Org name" />}
        <SaveBar changedFields={changedFields} onDiscard={noop} onSave={noop} status={status} />
      </main>
    </>
  );
  const { rerender } = render(page(["Org name"]));
  screen.getByRole("textbox", { name: "Org name" }).focus();
  screen.getByRole("button", { name: "Save" }).focus();
  rerender(page(["Org name"], "saving"));
  rerender(page([], "idle", false));

  await vi.waitFor(
    () => expect(screen.queryByRole("region", { name: "Save changes" })).not.toBeInTheDocument(),
    { timeout: SAVED_DURATION_MS * 2 },
  );
  expect(screen.getByRole("heading", { name: "Branding & customization" })).toHaveFocus();
});

// Behavior: an h1 that can't take focus, such as one in a pane hidden by
// class, is skipped even when it comes first in the page, and left as it was
// rather than made focusable.
test("after a save, focus skips an h1 that can't take focus", async () => {
  const page = (changedFields: string[], status: "idle" | "saving" = "idle") => (
    <>
      <div className="hidden">
        <h1>A heading in a chat reply</h1>
      </div>
      <h1>Branding &amp; customization</h1>
      <SaveBar changedFields={changedFields} onDiscard={noop} onSave={noop} status={status} />
    </>
  );
  const { rerender } = render(page(["Org name"]));
  screen.getByRole("button", { name: "Save" }).focus();
  rerender(page(["Org name"], "saving"));
  rerender(page([]));

  await vi.waitFor(
    () => expect(screen.queryByRole("region", { name: "Save changes" })).not.toBeInTheDocument(),
    { timeout: SAVED_DURATION_MS * 2 },
  );
  expect(screen.getByRole("heading", { name: "Branding & customization" })).toHaveFocus();
  expect(screen.getByText("A heading in a chat reply")).not.toHaveAttribute("tabindex");
});
