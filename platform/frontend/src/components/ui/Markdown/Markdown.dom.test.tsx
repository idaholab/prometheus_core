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

/* Markdown renders assistant replies and reports: headings, tables, links that
 * open safely in a new tab, and code blocks with a copy button. Agent output
 * reaches it, so raw HTML in the text must never become markup. */
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, test, vi } from "vitest";
import { dataTableClasses } from "@/components/ui/DataTable/dataTableStyle";
import { Markdown } from "./Markdown.tsx";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

// Behavior: headings keep their level, so the reply has a real outline, and a
// "---" line becomes a separator between sections.
test("headings keep their level, and --- becomes a separator", () => {
  render(<Markdown>{"# Summary\n\n## Results\n\n---\n\n### Notes"}</Markdown>);

  expect(screen.getByRole("heading", { level: 1, name: "Summary" })).toBeInTheDocument();
  expect(screen.getByRole("heading", { level: 2, name: "Results" })).toBeInTheDocument();
  expect(screen.getByRole("heading", { level: 3, name: "Notes" })).toBeInTheDocument();
  expect(screen.getByRole("separator")).toBeInTheDocument();
});

// Behavior: a GitHub-style table becomes a real table, with header cells.
test("a GitHub-style table becomes a table with column headers", () => {
  render(<Markdown>{"| Alloy | Rate |\n| --- | --- |\n| 316L | 0.2 |"}</Markdown>);

  const table = screen.getByRole("table");
  expect(
    within(table)
      .getAllByRole("columnheader")
      .map((th) => th.textContent),
  ).toEqual(["Alloy", "Rate"]);
  expect(within(table).getByRole("cell", { name: "316L" })).toBeInTheDocument();
});

// Behavior: a chat table is drawn with DataTable's small classes (its frame,
// rules, body-row hover and header type), headers keep their case, and a cell
// keeps its inline Markdown. Approval prompts (untrusted) draw the same table.
test.each([
  ["a trusted", false],
  ["an untrusted", true],
])("%s Markdown table draws with DataTable's sm classes", (_, untrusted) => {
  const shared = dataTableClasses("sm", { uppercaseHeaders: false });
  const tokens = (classes: string) => classes.split(" ");
  render(<Markdown untrusted={untrusted}>{"| Alloy | Rate |\n| --- | --- |\n| `316L` | 0.2 |"}</Markdown>);

  const table = screen.getByRole("table");
  expect(table.className).toBe(dataTableClasses("sm").table);
  expect(table.parentElement).toHaveClass(...tokens(shared.frame));

  const [thead, tbody] = within(table).getAllByRole("rowgroup");
  expect(thead).not.toHaveClass("bg-base-300");
  // Only body rows hover, as in DataTable.
  expect(within(thead).getByRole("row")).not.toHaveClass("hover:bg-fill-hover");
  for (const row of within(tbody).getAllByRole("row")) {
    expect(row).toHaveClass(...tokens(shared.tr));
  }
  // Headers keep their case and read stronger than the muted body text.
  for (const th of within(table).getAllByRole("columnheader")) {
    expect(th).toHaveClass(...tokens(shared.th), "font-semibold", "text-base-content");
    expect(th).not.toHaveClass("uppercase");
  }

  const cell = within(table).getByRole("cell", { name: "316L" });
  expect(cell).toHaveClass(...tokens(shared.td));
  expect(within(cell).getByText("316L").tagName).toBe("CODE");
});

// Behavior: a column aligned in the GFM delimiter row (:- left, -: right) is
// aligned in its header and body cells, and only the body row hovers.
test("a Markdown table keeps GFM column alignment and hovers only body rows", () => {
  render(<Markdown>{"|a|b|\n|:-|-:|\n|1|2|"}</Markdown>);

  const table = screen.getByRole("table");
  const [headerRow, bodyRow] = within(table).getAllByRole("row");
  expect(headerRow).not.toHaveClass("hover:bg-fill-hover");
  expect(bodyRow).toHaveClass("hover:bg-fill-hover");

  const columns = [
    ["a", "1", "left"],
    ["b", "2", "right"],
  ];
  for (const [header, value, align] of columns) {
    expect(within(table).getByRole("columnheader", { name: header }).style.textAlign).toBe(align);
    expect(within(table).getByRole("cell", { name: value }).style.textAlign).toBe(align);
  }
});

// Behavior: a link opens in a new tab without giving that page access back to
// this one (noopener) or telling it where the user came from (noreferrer).
test("links open in a new tab, with noopener and noreferrer", () => {
  render(<Markdown>{"See [the report](https://example.com/report)."}</Markdown>);

  const link = screen.getByRole("link", { name: "the report" });
  expect(link).toHaveAttribute("href", "https://example.com/report");
  expect(link).toHaveAttribute("target", "_blank");
  expect(link).toHaveAttribute("rel", "noopener noreferrer");
});

// Behavior: raw HTML in the text is shown as text, never run or rendered, so a
// reply can't inject markup or script into the page, and nothing the agent
// wrote is silently dropped.
test("raw HTML in the text is shown as text, not rendered as markup", () => {
  const { container } = render(
    <Markdown>{'Hi <img src="x" onerror="alert(1)"> and <b>bold</b><script>alert(2)</script>'}</Markdown>,
  );

  expect(screen.queryByRole("img")).toBeNull();
  expect(container.querySelector("b, script")).toBeNull();
  expect(container).toHaveTextContent('<img src="x" onerror="alert(1)">');
  expect(container).toHaveTextContent("<b>bold</b>");
});

// Behavior: a javascript: link is never clickable as script; the link text
// stays, but its address is emptied.
test("a javascript: link loses its address", () => {
  render(<Markdown>{"Click [here](javascript:alert(1))"}</Markdown>);

  const link = screen.getByText("here").closest("a");
  expect(link?.getAttribute("href") ?? "").not.toMatch(/javascript:/i);
});

// Behavior: inline code stays in the sentence with no copy button.
test("inline code has no copy button", () => {
  render(<Markdown>{"Run `make check` first."}</Markdown>);
  expect(screen.getByText("make check").tagName).toBe("CODE");
  expect(screen.queryByRole("button", { name: "Copy code" })).toBeNull();
});

// Behavior: any fenced block is a code block with a copy button, even one line
// long (a one-line command is the most common thing to copy), and it renders
// one code area, not one nested in another.
test.each([
  ["one line", "```bash\nmake check\n```", "make check"],
  ["two lines", "```bash\nnpm ci\nmake check\n```", "npm ci\nmake check"],
  ["no language", "```\nmake check\n```", "make check"],
])("a fenced block of %s gets a copy button", async (_, source, code) => {
  const user = userEvent.setup();
  const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
  const { container } = render(<Markdown>{source}</Markdown>);

  expect(container.querySelectorAll("pre")).toHaveLength(1);
  await user.click(screen.getByRole("button", { name: "Copy code" }));
  expect(writeText).toHaveBeenCalledWith(code);
});

// Behavior: an empty fenced block draws an empty code block, never stray text
// such as "[object Object]".
test.each(["```\n```", "```bash\n```"])("an empty fenced block %j shows no text", (source) => {
  const { container } = render(<Markdown>{source}</Markdown>);
  expect(container.querySelector("pre")).toHaveTextContent(/^$/);
});

describe("markdown_code_copy", () => {
  // Behavior: the copy button puts the block's code on the clipboard (without
  // the trailing newline) and announces "Copied" for two seconds. Its name
  // stays "Copy code", so the result is read from the status region.
  test("copying a code block puts its code on the clipboard and confirms briefly", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    render(<Markdown>{"```bash\nnpm ci\nmake check\n```"}</Markdown>);

    await user.click(screen.getByRole("button", { name: "Copy code" }));
    expect(writeText).toHaveBeenCalledWith("npm ci\nmake check");
    await vi.waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Copied"));
    expect(screen.getByRole("button", { name: "Copy code" })).toBeInTheDocument();
    expect(copyWrapper()).toHaveAttribute("data-state", "copied");

    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(screen.getByRole("status")).toHaveTextContent(/^$/);
    expect(screen.getByRole("button", { name: "Copy code" })).toBeInTheDocument();
    expect(copyWrapper()).toHaveAttribute("data-state", "idle");
  });

  // Behavior: the button hides until hover or focus, but stays shown while a
  // result shows (the pointer may have left) and always on a touch screen.
  test("the copy button stays shown while its result shows, and on a touch screen", () => {
    render(<Markdown>{"```bash\nmake check\n```"}</Markdown>);
    const wrapper = copyWrapper();
    expect(wrapper).toHaveClass("opacity-0", "group-hover:opacity-100", "focus-within:opacity-100");
    expect(wrapper).toHaveClass(
      "data-[state=copied]:opacity-100",
      "data-[state=failed]:opacity-100",
      "[@media(hover:none)]:opacity-100",
    );
  });

  // Behavior: a refused copy says "Couldn't copy" instead of failing silently,
  // and the rejection is caught, never left unhandled.
  test("a refused copy says it couldn't copy", async () => {
    const user = userEvent.setup();
    const writeText = vi
      .spyOn(navigator.clipboard, "writeText")
      .mockRejectedValue(new DOMException("Write permission denied.", "NotAllowedError"));
    render(<Markdown>{"```bash\nmake check\n```"}</Markdown>);

    await user.click(screen.getByRole("button", { name: "Copy code" }));
    expect(writeText).toHaveBeenCalledWith("make check");
    await vi.waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Couldn't copy"));
    expect(screen.getByRole("button", { name: "Copy code" })).toBeInTheDocument();
    expect(copyWrapper()).toHaveAttribute("data-state", "failed");
  });
});

// Behavior: the copy button's tooltip opens to the left, so it never covers
// the first line of the code it sits on.
test("the code block's copy tooltip opens to the left", () => {
  render(<Markdown>{"```bash\nmake check\n```"}</Markdown>);
  const tooltip = screen.getByRole("button", { name: "Copy code" }).closest("[data-tip]");
  expect(tooltip).toHaveAttribute("data-tip", "Copy code");
  expect(tooltip).toHaveClass("tooltip-left");
});

/** The CopyButton wrapper of the one code block, which carries its state and its show/hide classes. */
function copyWrapper(): HTMLElement {
  const wrapper = screen.getByRole("button", { name: "Copy code" }).closest<HTMLElement>("[data-state]");
  if (!wrapper) throw new Error("no CopyButton wrapper with data-state");
  return wrapper;
}
