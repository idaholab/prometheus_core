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
      "Lighter text is this color made partly see-through (the app uses 40–80% strength, most often 50–60%). Thin borders use 10%.",
  },
  "--color-primary": {
    use: "The main action and the selected state: primary buttons, links, the active tab and nav item, focus.",
    detail: "Indigo, the same in both themes.",
  },
  "--color-secondary": {
    use: "Not used by the app yet.",
    detail: "A spare color from the component library. Too light for text in the light theme.",
  },
  "--color-accent": {
    use: "Not used by the app yet.",
    detail: "Nearly the same as base-100 in dark, so it can't be told apart there.",
  },
  "--color-neutral": {
    use: "Dark, quiet fills: the neutral button and badge.",
    detail: "Barely used. Same value in both themes.",
  },
  "--color-info": {
    use: "Informational states: invited, notices, tips. Cyan.",
    detail: "One of the status pill colors. As small text in the light theme, it's a little too light.",
  },
  "--color-success": {
    use: "Something worked: active, online, finished.",
    detail: "One of the status pill colors. Too light as text or a dot in the light theme.",
  },
  "--color-warning": {
    use: "Needs attention but isn't broken: inactive keys, warnings.",
    detail: "One of the status pill colors. Too light as text or a dot in the light theme.",
  },
  "--color-error": {
    use: "Something failed or is destructive: errors, Delete, disconnected.",
    detail: "Darker red in light and brighter in dark, so red text stays readable in both.",
  },
  "--color-primary-text": {
    use: "Primary as text on the page: outline and soft primary buttons, links.",
    detail:
      "Lighter indigo in dark, where the indigo itself is too dark to read; the indigo stays for fills.",
  },
  "--color-secondary-text": {
    use: "Secondary as text on the page.",
    detail: "Darker in light, where secondary is too light to read.",
  },
  "--color-accent-text": {
    use: "Accent as text on the page.",
    detail: "Lighter in dark, where accent is nearly the page color.",
  },
  "--color-neutral-text": {
    use: "Neutral as text on the page: outline neutral buttons.",
    detail: "Lighter in dark, where neutral is too dark to read.",
  },
  "--color-info-text": {
    use: "Info as text on the page: outline and soft info buttons, small labels.",
    detail: "Darker in light, where info is too light to read as text.",
  },
  "--color-success-text": {
    use: "Success as text on the page.",
    detail: "Darker in light, where success is too light to read.",
  },
  "--color-warning-text": {
    use: "Warning as text on the page.",
    detail: "Darker in light, where warning is too light to read.",
  },
  "--color-error-text": {
    use: "Error as text on the page: outline and soft error buttons.",
    detail: "The same as error in both themes, which already reads as text.",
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
