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

/* What each design token is for, shown beside it on the Storybook token pages.
 * The values still come from index.css; this file only explains them. A token
 * with no note here still shows, with a line saying it needs one, and
 * tokenNotes.test.ts fails until it gets one. Written from how the app used the
 * tokens on 2026-12-08. */

export interface TokenNote {
  /** One line: what it's for. */
  use: string;
  /** Where the app uses it, or a rule for using it. */
  detail?: string;
}

export const COLOR_NOTES: Record<string, TokenNote> = {
  "--color-base-100": {
    use: "Page background: the main content area, cards, inputs.",
    detail: "The lightest surface in both themes; base-200 and base-300 are each a step darker.",
  },
  "--color-base-200": {
    use: "Raised surfaces: the header, the sidebar, panels, the sign-in card.",
    detail: "One step off base-100, so a panel reads as separate from the page.",
  },
  "--color-base-300": {
    use: "Borders and the third surface: dividers, hover fills, segmented controls.",
    detail: "Most often used as border-base-300, not as a background.",
  },
  "--color-base-content": {
    use: "Text and icons on any base surface.",
    detail:
      "Full-strength text: headings and values. For lighter text use content-muted or content-subtle, and for a border use line, never an opacity of your own.",
  },
  "--color-content-muted": {
    use: "Body and secondary text: descriptions, card summaries, helper text.",
    detail: "base-content at 70%. Passes 4.5:1 on every surface in both themes.",
  },
  "--color-content-subtle": {
    use: "The lightest text: labels, timestamps, hints, captions.",
    detail:
      "base-content at 60%, the lowest that passes 4.5:1 on base-100, base-200, base-300 and a menu in both themes. Lighter only for disabled text, or a hidden item shown struck through.",
  },
  "--color-line": {
    use: "The default border or divider: cards, tables, tabs, tags.",
    detail:
      "base-content at 10%, so it reads on every surface. Figma tint/base-content-a100. Use border-line, never border-base-content/N.",
  },
  "--color-line-strong": {
    use: "A hovered or emphasized border: a hovered card or outline button, a dashed drop area.",
    detail: "base-content at 20%. Figma tint/base-content-a200.",
  },
  "--color-fill-hover": {
    use: "The faintest fill: a hovered row or tab, an inset panel, a card's header strip.",
    detail: "base-content at 5%. Figma tint/base-content-a050.",
  },
  "--color-fill-selected": {
    use: "A neutral selected or counted state: a selected pill tab, a neutral status pill, a count, a hovered menu item.",
    detail: "base-content at 10%. Gray text passes 4.5:1 on it over every surface.",
  },
  "--color-overlay": {
    use: "A frosted control over a 3D view or canvas, and a drag preview.",
    detail: "base-100 at 90%, usually with backdrop-blur.",
  },
  "--color-tint-primary": {
    use: "The primary tint: the fill behind a selected card or version, a drop target, an icon tile.",
    detail:
      "primary at 10%. Gray text passes on it over every surface. primary-ink passes over base-100 and base-200, not over light base-300.",
  },
  "--color-tint-primary-strong": {
    use: "A selected or hovered control in primary: an active nav item, a selected chip or tab count, an active icon button.",
    detail: "primary at 15%.",
  },
  "--color-line-primary": {
    use: "A soft border in primary: a primary notice, or a hover in the tone.",
    detail:
      "primary at 50%. A border that means something on its own, such as a selected card's, uses primary-mark.",
  },
  "--color-tint-info": {
    use: "The info tint: the fill behind an informational notice or pill.",
    detail:
      "info at 10%. Gray text passes on it over every surface. info-ink passes over base-100 and base-200, not over light base-300.",
  },
  "--color-tint-info-strong": {
    use: "A selected or hovered control in info: a hovered info card or badge, a stronger info marker.",
    detail: "info at 15%.",
  },
  "--color-line-info": {
    use: "A soft border in info: an info notice, or a hover in the tone.",
    detail:
      "info at 50%. A border that means something on its own, such as a selected card's, uses info-mark.",
  },
  "--color-tint-success": {
    use: "The success tint: the fill behind a passed or done state.",
    detail:
      "success at 10%. Gray text passes on it over every surface. success-ink passes over base-100 and base-200, not over light base-300.",
  },
  "--color-tint-success-strong": {
    use: "A selected or hovered control in success: a hovered success card or badge, a stronger success marker.",
    detail: "success at 15%.",
  },
  "--color-line-success": {
    use: "A soft border in success: a success notice, or a hover in the tone.",
    detail:
      "success at 50%. A border that means something on its own, such as a selected card's, uses success-mark.",
  },
  "--color-tint-warning": {
    use: "The warning tint: the fill behind a state that needs attention.",
    detail:
      "warning at 10%. Gray text passes on it over every surface. warning-ink passes over base-100 and base-200, not over light base-300.",
  },
  "--color-tint-warning-strong": {
    use: "A selected or hovered control in warning: a hovered warning card or badge, a stronger warning marker.",
    detail: "warning at 15%.",
  },
  "--color-line-warning": {
    use: "A soft border in warning: a warning notice, or a hover in the tone.",
    detail:
      "warning at 50%. A border that means something on its own, such as a selected card's, uses warning-mark.",
  },
  "--color-tint-error": {
    use: "The error tint: the fill behind a failed state or an error notice.",
    detail:
      "error at 10%. Gray text passes on it over every surface. error-ink passes over base-100 and base-200, not over light base-300.",
  },
  "--color-tint-error-strong": {
    use: "A selected or hovered control in error: a hovered error card or badge, a stronger error marker.",
    detail: "error at 15%.",
  },
  "--color-line-error": {
    use: "A soft border in error: an error notice, or a hover in the tone.",
    detail:
      "error at 50%. A border that means something on its own, such as a selected card's, uses error-mark.",
  },
  "--color-primary": {
    use: "The main action and the selected state: primary buttons, links, the active tab and nav item, focus.",
    detail:
      "Indigo, the same in both themes. For text, use primary-ink, a lighter indigo in dark, where this one is too dark to read; for a dot or progress bar, primary-mark.",
  },
  "--color-secondary": {
    use: "Not used by the app yet.",
    detail:
      "A spare color from the component library. Too light for text in the light theme; use secondary-ink.",
  },
  "--color-accent": {
    use: "Decorative accents: an icon beside its label, the logo mark.",
    detail:
      "An alias of primary (the brand indigo), so a theme can give accents their own color in one place. It has no -ink or -mark of its own: text or an icon that means something on its own uses primary-ink.",
  },
  "--color-neutral": {
    use: "Dark, quiet fills: the neutral button and badge.",
    detail: "Barely used. Same value in both themes. For text, use neutral-ink.",
  },
  "--color-info": {
    use: "Informational states: invited, notices, tips. Cyan.",
    detail:
      "One of the status pill colors. A little too light for small text or a dot in the light theme; use info-ink for text and info-mark for a dot.",
  },
  "--color-success": {
    use: "Something worked: active, online, finished.",
    detail:
      "One of the status pill colors. Too light as text or a dot in the light theme; use success-ink for text and success-mark for a dot or bar.",
  },
  "--color-warning": {
    use: "Needs attention but isn't broken: inactive keys, warnings.",
    detail:
      "One of the status pill colors. Too light as text or a dot in the light theme; use warning-ink for text and warning-mark for a dot or bar.",
  },
  "--color-error": {
    use: "Something failed or is destructive: errors, Delete, disconnected.",
    detail:
      "Darker red in the light theme and brighter in dark, so red text stays readable in both. error-ink is the same color.",
  },
};

export const SHAPE_NOTES: Record<string, TokenNote> = {
  "--radius-selector": {
    use: "Corner radius of small controls: checkboxes, toggles, badges.",
  },
  "--radius-field": {
    use: "Corner radius of fields: buttons, inputs, selects, tabs, tooltips.",
  },
  "--radius-box": {
    use: "Corner radius of containers: cards, modals, alerts, tables, menus.",
    detail:
      "The app also uses Tailwind's rounded-lg (8px) directly in many places, so this isn't the only card radius.",
  },
  "--size-selector": {
    use: "Base unit for small controls.",
    detail: "× 6 is a checkbox, radio or toggle; it also sizes badges and loading spinners.",
  },
  "--size-field": {
    use: "Base unit for fields.",
    detail: "× 10 is the height of a medium button or input (40px). Smaller sizes use fewer units.",
  },
  "--border": {
    use: "Border width of DaisyUI components: buttons, inputs, cards, tables, tabs.",
  },
  "--depth": {
    use: "Whether DaisyUI adds its shading: 1 turns on the slight shadow and darker border on buttons, inputs and toggles; 0 makes them flat.",
  },
  "--noise": {
    use: "Whether DaisyUI adds a grain texture to buttons, badges and alerts. 0 is off.",
  },
};

/** The Tailwind text sizes, and what the app uses each for. */
export const TEXT_SIZE_NOTES: Record<string, TokenNote> = {
  body: {
    use: "Default for all text (set on body). Paragraphs, table cells, form text.",
    detail: "Most text in the app is this size; text-sm is the same size, written out.",
  },
  "text-xs": {
    use: "Small supporting text: loading and empty messages, metadata, hints.",
  },
  "text-sm": {
    use: "Same size as body (14px), written out where the class makes the size explicit.",
  },
  "text-base": {
    use: "16px: section titles inside panels, such as the Execution Plan heading and dialog titles.",
  },
  "text-lg": {
    use: "The page title in the header, and most screen and empty-state headings.",
  },
  "text-xl": { use: "Big numbers on stat cards, and the sign-in title." },
  "text-2xl": { use: "Only the welcome screen's title." },
};

/** Hand-written pixel sizes in the app, outside the scale (2026-12-08 count). */
export const OFF_SCALE_NOTE: TokenNote = {
  use: "Off the scale: about 75 places write a pixel size instead (text-[9px] to text-[15px]), mostly 10 and 11px labels.",
  detail:
    "Figma's Label styles are 11 and 10px. Prefer text-xs, or a named size if 10/11px labels become a rule.",
};

export const HEADING_NOTE: TokenNote = {
  use: "Headings and body text are both Geist; headings are semibold.",
  detail:
    "Figma's heading styles are H1 22, H2 18, H3 16, H4 14. The app's are still 24, 20, 18 and 16 until the type scale is matched to Figma.",
};

export const SPACING_NOTE: TokenNote = {
  use: "One step is 4px (Tailwind's --spacing). Every padding, gap and margin is a multiple: p-2 is 8px, gap-3 is 12px.",
  detail: "The app mostly uses 1, 2, 3 and 4 (4–16px). Stay on these steps rather than writing pixel values.",
};

/** The spacing steps the app uses most (2026-12-08 count), marked "most used" on the page. */
export const SPACING_COMMON = new Set([1, 2, 3, 4]);

export const MISSING_NOTE: TokenNote = {
  use: "No note yet: add one in src/dev/design-tokens/tokenNotes.ts.",
};
