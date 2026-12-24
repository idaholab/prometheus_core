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

/* The project switcher's brand block (the sidebar header) in a real browser, with the app's CSS: its small org
 * label and tagline pass WCAG AA on the sidebar in both themes, and the logo
 * falls back from project to org to the default mark, also when one fails to
 * load, and the collapsed rail hides the name from sight. The logo is decorative (alt=""), so these find it by test id.
 * ProjectSwitcher.dom.test.tsx covers the text and the tab title. */
import { act, render, screen, waitFor } from "@testing-library/react";
import { expect, test } from "vitest";
import { contrastRatio, setTheme, THEMES, token } from "@/test/browserColors";
import userEvent from "@testing-library/user-event";
import { ProjectSwitcher as BrandHeader, PROJECT_SWITCH_NOTE } from "./ProjectSwitcher";
import { selectProject, setBranding } from "./store/branding";

// Inline images, so no test fetches a file: two that load and one that can't.
const svgLogo = (fill: string) =>
  `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><rect width="1" height="1" fill="${fill}"/></svg>`)}`;
const PROJECT_LOGO = svgLogo("red");
const ORG_LOGO = svgLogo("blue");
const BROKEN_LOGO = "data:image/png;base64,bm90IGFuIGltYWdl";

const colorOf = (text: string) => getComputedStyle(screen.getByText(text)).color;

for (const theme of THEMES) {
  // Behavior: on the sidebar's base-200, the org label and the tagline both
  // read at 4.5:1 or better.
  test(`the org label and tagline pass AA on the sidebar (${theme} theme)`, () => {
    setTheme(theme);
    render(
      <div className="bg-base-200">
        <BrandHeader collapsed={false} />
      </div>,
    );

    expect(contrastRatio(colorOf("Demo Lab"), token("base-200"))).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(colorOf("Agentic engineering analysis"), token("base-200"))).toBeGreaterThanOrEqual(
      4.5,
    );
  });

  // Behavior: with no logo, the default mark sits on the strong primary tint.
  test(`the default mark is filled with the strong primary tint (${theme} theme)`, () => {
    setTheme(theme);
    render(<BrandHeader collapsed={false} />);
    expect(getComputedStyle(screen.getByTestId("brand-default-mark")).backgroundColor).toBe(
      token("tint-primary-strong"),
    );
  });
}

// Behavior: with the placeholder branding (no logos), the header shows the
// default mark.
test("the placeholder branding shows the default mark", () => {
  render(<BrandHeader collapsed={false} />);
  expect(screen.getByTestId("brand-default-mark")).toBeVisible();
  expect(screen.queryByTestId("brand-logo")).not.toBeInTheDocument();
});

// Behavior: on the collapsed rail, the logo still shows and the name is
// clipped to nothing, so it's hidden from sight but still read out.
test("the collapsed rail shows the logo and hides the name from sight", () => {
  render(<BrandHeader collapsed />);
  expect(screen.getByTestId("brand-default-mark")).toBeVisible();

  const nameBlock = getComputedStyle(screen.getByText("Prometheus").parentElement!);
  expect(nameBlock.position).toBe("absolute");
  expect(nameBlock.width).toBe("1px");
  expect(nameBlock.height).toBe("1px");
  expect(nameBlock.overflow).toBe("hidden");
  expect(nameBlock.clipPath).toBe("inset(50%)");
});

// Behavior: in the expanded header, the name is laid out in full.
test("the expanded header shows the name", () => {
  render(<BrandHeader collapsed={false} />);
  const name = screen.getByText("Prometheus");
  expect(getComputedStyle(name.parentElement!).position).not.toBe("absolute");
  expect(name.getBoundingClientRect().width).toBeGreaterThan(1);
});

// Behavior: a project with its own logo shows it; without one, the org logo;
// without either, the default mark.
test("the logo falls back from project to org to the default mark", () => {
  render(<BrandHeader collapsed={false} />);

  act(() => setBranding({ projectLogoUrl: PROJECT_LOGO, orgLogoUrl: ORG_LOGO }));
  expect(screen.getByTestId("brand-logo")).toHaveAttribute("src", PROJECT_LOGO);

  act(() => setBranding({ projectLogoUrl: null }));
  expect(screen.getByTestId("brand-logo")).toHaveAttribute("src", ORG_LOGO);

  act(() => setBranding({ orgLogoUrl: null }));
  expect(screen.queryByTestId("brand-logo")).not.toBeInTheDocument();
  expect(screen.getByTestId("brand-default-mark")).toBeVisible();
});

// Behavior: a logo that fails to load falls through to the next one, so a
// broken project logo shows the org logo and a broken org logo the default mark.
test("a broken project logo falls through to the org logo", async () => {
  render(<BrandHeader collapsed={false} />);
  act(() => setBranding({ projectLogoUrl: BROKEN_LOGO, orgLogoUrl: ORG_LOGO }));

  await waitFor(() => expect(screen.getByTestId("brand-logo")).toHaveAttribute("src", ORG_LOGO));
});

test("a broken org logo falls through to the default mark", async () => {
  render(<BrandHeader collapsed={false} />);
  act(() => setBranding({ projectLogoUrl: null, orgLogoUrl: BROKEN_LOGO }));

  expect(await screen.findByTestId("brand-default-mark")).toBeVisible();
  expect(screen.queryByTestId("brand-logo")).not.toBeInTheDocument();
});

// Behavior: a logo is only ever drawn as an image, so an SVG with a script
// in it, chosen as a logo or brought back from this browser's storage, is
// shown without the script running.
test("an SVG logo's script never runs", async () => {
  const flag = "__brandLogoScriptRan";
  const hostile = new Blob(
    [
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1" onload="parent.${flag}=1"><script>parent.${flag}=1</script><rect width="1" height="1" fill="red"/></svg>`,
    ],
    { type: "image/svg+xml" },
  );
  const url = URL.createObjectURL(hostile);
  const ran = () => (window as unknown as Record<string, unknown>)[flag] === 1;

  // The check works: opened as a page, the same file's script does run
  const frame = document.createElement("iframe");
  frame.src = url;
  document.body.append(frame);
  await waitFor(() => expect(ran()).toBe(true));
  frame.remove();
  delete (window as unknown as Record<string, unknown>)[flag];

  act(() => setBranding({ projectLogoUrl: url }));
  render(<BrandHeader collapsed={false} />);
  const logo = screen.getByTestId("brand-logo") as HTMLImageElement;
  await waitFor(() => expect(logo.complete && logo.naturalWidth > 0).toBe(true));
  // decode() settles once the browser has fully parsed and drawn the SVG,
  // which is when the root's onload would fire and after its script would
  // have run. An image never runs either, so there's nothing later to wait for
  await logo.decode();
  expect(ran()).toBe(false);
});

// Behavior: the tab's icon follows the picked project's logo: ONIQS's
// placeholder mark, and back to index.html's icon for Prometheus, which has
// none of its own. Unmounting puts index.html's icon back.
test("the tab icon follows the picked project", () => {
  // The page's own icon link, as index.html's is in the app
  const existing = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  const link =
    existing ?? document.head.appendChild(Object.assign(document.createElement("link"), { rel: "icon" }));
  const original = link.getAttribute("href");
  link.setAttribute("href", "/favicon.png");
  const { unmount } = render(<BrandHeader collapsed={false} />);
  expect(link.getAttribute("href")).toBe("/favicon.png");

  act(() => selectProject("oniqs"));
  expect(link.getAttribute("href")).toBe("/brands/oniqs-placeholder.svg");
  expect(screen.getByTestId("brand-logo")).toHaveAttribute("src", "/brands/oniqs-placeholder.svg");

  act(() => selectProject("prometheus"));
  expect(link.getAttribute("href")).toBe("/favicon.png");

  act(() => selectProject("oniqs"));
  unmount();
  expect(link.getAttribute("href")).toBe("/favicon.png");

  // An icon link with no href of its own goes back to having none
  link.removeAttribute("href");
  const again = render(<BrandHeader collapsed={false} />);
  expect(link.getAttribute("href")).toBe("/brands/oniqs-placeholder.svg");
  again.unmount();
  expect(link.hasAttribute("href")).toBe(false);
  if (existing) {
    if (original !== null) link.setAttribute("href", original);
  } else link.remove();
});

// Behavior: with no icon link on the page, switching changes nothing and
// doesn't throw.
test("no icon link on the page is fine", () => {
  const links = [...document.querySelectorAll('link[rel="icon"]')];
  for (const l of links) l.remove();
  render(<BrandHeader collapsed={false} />);
  expect(() => act(() => selectProject("oniqs"))).not.toThrow();
  document.head.append(...links);
});

// Behavior: the menu sits under the brand block in the sidebar, and beside
// the rail when it's collapsed, wider than the sidebar and not clipped by it.
test("the menu opens under the block, or beside the rail", async () => {
  const user = userEvent.setup();
  const { rerender } = render(
    <aside className="w-64 overflow-hidden">
      <BrandHeader collapsed={false} />
    </aside>,
  );
  const button = screen.getByRole("button", { name: /\bPrometheus\b.*Switch project$/ });
  await user.click(button);
  const panel = screen.getByRole("menu", { name: "Projects" }).parentElement!;
  const below = button.getBoundingClientRect();
  expect(panel.getBoundingClientRect().top).toBe(below.bottom + 8);
  expect(panel.getBoundingClientRect().width).toBe(320);

  await user.keyboard("{Escape}");
  rerender(
    <aside className="w-16">
      <BrandHeader collapsed />
    </aside>,
  );
  await user.click(button);
  const beside = button.getBoundingClientRect();
  expect(screen.getByRole("menu", { name: "Projects" }).parentElement!.getBoundingClientRect().left).toBe(
    beside.right + 8,
  );
});

for (const theme of THEMES) {
  // Behavior: the menu's text passes AA on the menu, and the picked row.
  test(`the menu's text passes AA (${theme} theme)`, async () => {
    setTheme(theme);
    const user = userEvent.setup();
    render(<BrandHeader collapsed={false} />);
    await user.click(screen.getByRole("button", { name: /\bPrometheus\b.*Switch project$/ }));
    const panel = getComputedStyle(
      screen.getByRole("menu", { name: "Projects" }).parentElement!,
    ).backgroundColor;
    for (const text of ["Projects", "Placeholder logo", PROJECT_SWITCH_NOTE]) {
      expect(contrastRatio(colorOf(text), panel)).toBeGreaterThanOrEqual(4.5);
    }
  });
}
