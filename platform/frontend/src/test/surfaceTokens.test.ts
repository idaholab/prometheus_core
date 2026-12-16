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

/* No transparency in app code: borders, fills, tints and shadows use a named
 * token from index.css (border-line, bg-fill-hover, bg-tint-warning,
 * shadow-overlay and so on), never an opacity of a color, opacity-N,
 * color-mix, an rgba() or #rrggbbaa color, or a shadow of Tailwind's or your
 * own. That's how the same role ended up at several levels before. This
 * fails on any of them in any file under src that can style the app (tests,
 * stories, src/test and index.css itself, which defines the tokens, aside),
 * except the states listed below,
 * each with its reason. grayText.test.ts checks gray text the same way, and
 * surfaceTokens.browser.test.tsx checks text on every tint. */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "vitest";
import { DISABLED_MENU_OPTION, HIDDEN_ITEM } from "./inactiveStates";

const SRC_DIR = fileURLToPath(new URL("..", import.meta.url));

const COLOR_UTILITIES =
  "bg|text|border(?:-[trblxyse])?|ring|inset-ring|ring-offset|outline|divide|from|via|to|shadow|inset-shadow|drop-shadow|fill|stroke|caret|accent|decoration|placeholder";

/** What counts as transparency or a one-off shadow, each with a name for the failure message. */
const RAW_TRANSPARENCY: Record<string, RegExp> = {
  // bg-primary/10, hover:border-base-content/[0.03], bg-primary/(--x); not a text size's line height (text-sm/6)
  "a color with an opacity": new RegExp(
    `(?<![\\w/-])(?:[a-z-]+:)*(?:${COLOR_UTILITIES})-(?!(?:xs|sm|base|lg|\\d?xl)\\/)[a-z][\\w-]*\\/(?:\\d+|\\[[^\\]]+\\]|\\([^)]+\\))`,
    "g",
  ),
  // bg-(--color-primary)/10: a CSS variable's color with an opacity
  "a variable color with an opacity": new RegExp(
    `(?<![\\w/-])(?:[a-z-]+:)*(?:${COLOR_UTILITIES})-\\(--[\\w-]+\\)\\/[\\w.[\\]()-]+`,
    "g",
  ),
  // Tailwind 3's separate opacity utilities, which v4 dropped but a copied class could bring back
  "an opacity utility":
    /(?<![\w/-])(?:[a-z-]+:)*(?:bg|text|border|ring|divide|placeholder|backdrop)-opacity-[\w[\].]+/g,
  // A variant may be bracketed (data-[state=copied]:, [@media(hover:none)]:), so the match keeps it
  "opacity-N": /(?<![\w/-])(?:(?:[a-z-]+|[a-z-]*\[[^\]\s]+\]):)*opacity-(?:\d+|\[[^\]]+\])/g,
  // opacity: 0.5, opacity: faded; and SVG's fillOpacity, strokeOpacity and stopOpacity props or attributes
  "an opacity style": /(?<![\w-])opacity:\s*[\w.]+/g,
  "an SVG opacity": /\b(?:fill|stroke|stop)(?:Opacity|-opacity)\b/g,
  "color-mix": /color-mix\(/g,
  "an rgb() or hsl() color": /\b(?:rgba?|hsla?)\([^)]*\)/g,
  // oklch(0.5 0.1 200 / 0.5) and the other CSS color functions with an alpha
  "a color function with an alpha": /\b(?:ok)?(?:lch|lab)\([^)]*\/[^)]*\)|\bcolor\([^)]*\/[^)]*\)/g,
  "a #rrggbbaa or #rgba color": /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{4})\b/g,
  // Tailwind's own sizes and arbitrary shadows; shadow-raised, shadow-overlay and shadow-dock are the tokens
  "a shadow that isn't a token":
    /(?<![\w/])(?:[a-z-]+:)*(?:drop-|inset-)?shadow-(?:2xs|xs|sm|md|lg|xl|2xl|inner|\[[^\]]*\])(?![\w-])/g,
  // A bare `shadow` class, told apart from the word by the quote, backtick or space-separated classes around it
  "a bare shadow class":
    /(?<=["'`]|["'`][^"'`\n]*\s)(?:[a-z-]+:)*shadow(?=["'`]|\s[^"'`\n]*["'`])(?=[^.,;]*["'`])/g,
};

// Inactive states, which WCAG exempts from contrast. The faded gray text
// (DISABLED_MENU_OPTION, HIDDEN_ITEM) is shared with grayText.test.ts.
/** A disabled IFC viewer control or download button, faded. */
const DISABLED_CONTROL = ["disabled:opacity-50", "opacity-50"];
/** The Skill Library while the canvas is locked: inert, so it's disabled. */
const LOCKED_LIBRARY = "opacity-40";

// Motion, not color: a whole control fading in or out.
/** Chat's scroll-to-latest button, faded in when you scroll up. */
const SCROLL_BUTTON_FADE = ["opacity-0", "opacity-100"];
/** Markdown's copy button, faded in when you hover a code block or focus its button, while a result shows, and always on a touch screen. */
const COPY_BUTTON_FADE = [
  "opacity-0",
  "group-hover:opacity-100",
  "focus-within:opacity-100",
  "data-[state=copied]:opacity-100",
  "data-[state=failed]:opacity-100",
  "[@media(hover:none)]:opacity-100",
];
/** The ghost of a skill being dragged onto the canvas (D.4): its contents fade, so it reads as a preview. */
const DRAG_GHOST = "opacity-70";
/** A drawer's backdrop (bg-overlay), faded in as the drawer slides out and out as it closes. */
const DRAWER_BACKDROP_FADE = ["opacity-0", "opacity-100"];

// Colors that aren't the app's surfaces.
/** highlight.js syntax colors, blended toward base-content so they pass 4.5:1 on light base-300. */
const SYNTAX_COLORS = "color-mix(";
/** The mesh colorbar's gradient, built from a color map preset's data. */
const COLORBAR_STOP = "rgb(${Math.round(r * 255)";
/** The sign-in page's grid lines: a decorative background grid at 2%, kept in the base-content family. Decoration in the app's own colors may be exempt (frontend README). */
const SIGN_IN_GRID = "color-mix(";

/**
 * Each file's exemptions, with how many times each is used there. The count
 * keeps an exemption to the uses it was made for: a new `color-mix(` in
 * LayoutAuth.tsx, or a new `opacity-50` in the IFC viewer, fails like
 * anywhere else, and so does one that's gone.
 */
const ALLOWED: Record<string, Record<string, number>> = {
  "components/ui/SplitButton/SplitButton.tsx": { [DISABLED_MENU_OPTION]: 1 },
  "features/artifacts/viewers/ifc/ViewerOverlayPanels.tsx": {
    [HIDDEN_ITEM]: 1,
    [DISABLED_CONTROL[0]]: 4,
    [DISABLED_CONTROL[1]]: 1,
  },
  "features/workflows/builder/SkillLibrary.tsx": { [LOCKED_LIBRARY]: 1 },
  "features/chat/Chat.tsx": { [SCROLL_BUTTON_FADE[0]]: 1, [SCROLL_BUTTON_FADE[1]]: 1 },
  "components/ui/Markdown/Markdown.tsx": {
    [COPY_BUTTON_FADE[0]]: 1,
    [COPY_BUTTON_FADE[1]]: 1,
    [COPY_BUTTON_FADE[2]]: 1,
    [COPY_BUTTON_FADE[3]]: 1,
    [COPY_BUTTON_FADE[4]]: 1,
    [COPY_BUTTON_FADE[5]]: 1,
  },
  "features/workflows/graph/WorkflowGraphNodes.tsx": { [DRAG_GHOST]: 1 },
  "components/ui/Drawer/Drawer.tsx": { [DRAWER_BACKDROP_FADE[0]]: 1, [DRAWER_BACKDROP_FADE[1]]: 1 },
  // One per syntax color that's blended
  "features/artifacts/viewers/code.css": { [SYNTAX_COLORS]: 4 },
  "features/artifacts/viewers/mesh/MeshViewerControls.tsx": { [COLORBAR_STOP]: 1 },
  // The grid's two gradients, one per direction
  "layouts/LayoutAuth.tsx": { [SIGN_IN_GRID]: 2 },
};

/** How many times each match appears in a list of "kind: match" hits. */
function countMatches(hits: string[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const hit of hits) {
    const match = hit.slice(hit.indexOf(": ") + 2);
    counts[match] = (counts[match] ?? 0) + 1;
  }
  return counts;
}

/** Block comments and whole-line // comments, which can name a class without using it. */
const COMMENTS = /\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm;

/** Everything in a source text that the rule forbids, as "kind: match". */
function rawTransparency(source: string): string[] {
  const code = source.replace(COMMENTS, "");
  return Object.entries(RAW_TRANSPARENCY).flatMap(([kind, pattern]) =>
    [...code.matchAll(pattern)].map((match) => `${kind}: ${match[0]}`),
  );
}

/** Whether a file can style the app, so the rule reads it. Only these types are
 * read, so a data file kept under src, such as an IFC model in the viewer
 * playground, isn't mistaken for code: its #1064 entity references look like
 * #rgba colors (PPLT-727). Tests and stories are left out, as they aren't the app. */
function isStyleSource(name: string): boolean {
  return /\.(tsx?|jsx?|css|svg|mdx|html)$/.test(name) && !/\.(test|stories)\.(tsx?|mdx)$/.test(name);
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    const file = relative(SRC_DIR, path);
    if (entry.isDirectory()) return file === "test" ? [] : sourceFiles(path);
    return isStyleSource(entry.name) && file !== "index.css" ? [file] : [];
  });
}

test("app_code_uses_named_surface_tokens_not_transparency", () => {
  const found = sourceFiles(SRC_DIR).flatMap((file) => {
    const hits = rawTransparency(readFileSync(join(SRC_DIR, file), "utf8"));
    const allowed = ALLOWED[file] ?? {};
    // A match is allowed only if this file has an exemption for it and uses it exactly that many times
    const counts = countMatches(hits);
    return hits
      .filter((hit) => {
        const match = hit.slice(hit.indexOf(": ") + 2);
        return allowed[match] === undefined || counts[match] !== allowed[match];
      })
      .map((hit) => `${file}: ${hit}`);
  });
  assert.deepEqual(
    found,
    [],
    "use border-line, bg-fill-hover, bg-tint-<tone>, shadow-overlay and the other tokens in index.css instead",
  );
});

test("every_exemption_is_used_as_many_times_as_it_says", () => {
  const wrong = Object.entries(ALLOWED).flatMap(([file, allowed]) => {
    const counts = countMatches(rawTransparency(readFileSync(join(SRC_DIR, file), "utf8")));
    return Object.entries(allowed)
      .filter(([match, times]) => (counts[match] ?? 0) !== times)
      .map(([match, times]) => `${file}: ${match} is allowed ${times}, used ${counts[match] ?? 0}`);
  });
  assert.deepEqual(wrong, [], "update the counts in surfaceTokens.test.ts, or remove the exemption");
});

// The rule reads the files that can style the app and nothing else
test("the_rule_reads_style_files_and_skips_data_files_docs_tests_and_stories", () => {
  for (const name of [
    "Button.tsx",
    "paths.ts",
    "index.css",
    "logo.svg",
    "Intro.mdx",
    "page.html",
    "old.js",
    "Old.jsx",
  ]) {
    assert.equal(isStyleSource(name), true, `${name} should be read`);
  }
  for (const name of [
    "two-buildings.ifc",
    "model.json",
    "notes.md",
    "Button.test.tsx",
    "Button.browser.test.tsx",
    "Button.stories.tsx",
    "Intro.stories.mdx",
  ]) {
    assert.equal(isStyleSource(name), false, `${name} should be skipped`);
  }
});

// The patterns catch what they should, so an empty result above means
// nothing was found, not that nothing was looked for
test("the_rule_catches_each_kind_of_transparency_and_lets_tokens_through", () => {
  const sample = [
    "bg-primary/10 hover:border-base-content/[0.03] text-base-content/60",
    "opacity-40 group-hover:opacity-100 data-[state=copied]:opacity-100 [@media(hover:none)]:opacity-100",
    "style={{ opacity: 0.5 }}",
    "color-mix(in oklab, red 10%, transparent)",
    "rgba(0, 0, 0, 0.1) rgb(0 0 0 / 0.3)",
    "#4f46e526",
    'className="card shadow shadow-lg shadow-[0_-6px_10px_black] drop-shadow-md"',
    "bg-[#0003] bg-primary/(--x) inset-ring-primary/20 inset-shadow-sm",
    "bg-(--color-primary)/10 bg-opacity-50 backdrop-opacity-50",
    "style={{ opacity: faded }} fillOpacity={0.5} stroke-opacity",
    "oklch(0.5 0.1 200 / 0.5)",
  ].join("\n");
  // Grouped by kind, so compare as sets
  assert.deepEqual(
    rawTransparency(sample).sort(),
    [
      "a color with an opacity: bg-primary/10",
      "a color with an opacity: hover:border-base-content/[0.03]",
      "a color with an opacity: text-base-content/60",
      "opacity-N: opacity-40",
      "opacity-N: group-hover:opacity-100",
      "opacity-N: data-[state=copied]:opacity-100",
      "opacity-N: [@media(hover:none)]:opacity-100",
      "an opacity style: opacity: 0.5",
      "color-mix: color-mix(",
      "an rgb() or hsl() color: rgba(0, 0, 0, 0.1)",
      "an rgb() or hsl() color: rgb(0 0 0 / 0.3)",
      "a shadow that isn't a token: shadow-lg",
      "a shadow that isn't a token: shadow-[0_-6px_10px_black]",
      "a shadow that isn't a token: drop-shadow-md",
      "a bare shadow class: shadow",
      "a color with an opacity: bg-primary/(--x)",
      "a color with an opacity: inset-ring-primary/20",
      "a variable color with an opacity: bg-(--color-primary)/10",
      "an opacity utility: bg-opacity-50",
      "an opacity utility: backdrop-opacity-50",
      "an opacity style: opacity: faded",
      "an SVG opacity: fillOpacity",
      "an SVG opacity: stroke-opacity",
      "a color function with an alpha: oklch(0.5 0.1 200 / 0.5)",
      "a #rrggbbaa or #rgba color: #4f46e526",
      "a #rrggbbaa or #rgba color: #0003",
      "a shadow that isn't a token: inset-shadow-sm",
    ].sort(),
  );

  const tokens =
    '"border-line bg-fill-hover bg-tint-warning-strong border-line-error shadow-raised shadow-overlay shadow-dock shadow-none w-1/2 -translate-x-1/2 text-sm/6 transition-opacity" /* bg-primary/10 */ use: "Turns on the slight shadow and darker border on buttons, inputs and toggles; 0 makes them flat."';
  assert.deepEqual(rawTransparency(tokens), []);
});
