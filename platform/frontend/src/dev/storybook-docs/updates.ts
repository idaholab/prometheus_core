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

/* What changed in the shared components, tokens and patterns, for Storybook's
 * Updates page. A change to a shared component or token adds an entry here in
 * the same PR, with no date or PR number: Storybook takes both from the devel
 * merge that first added it (PPLT-694, .storybook/updateDates.ts) and shows
 * "In review" until then. The ticket and title are how it finds the entry, so
 * changing a merged entry's title dates it from the merge that changed it.
 * The page sorts by date, newest first; new entries go at the top. */

/** One entry, as written here. */
export interface UpdateNote {
  title: string;
  ticket: string;
  /** What changed, in a sentence or two. */
  summary: string;
  /** What someone building on Prometheus has to change, or "Nothing." */
  action: string;
}

/** Where an entry merged to devel, from git. */
export interface Merge {
  /** The day, YYYY-MM-DD, in Mountain time. */
  day: string;
  /** The PR's number; null for a commit pushed straight to devel. */
  pr: number | null;
}

/** An entry with its merge day, YYYY-MM-DD, and PR; both null while it's in review. */
export interface Update extends UpdateNote {
  date: string | null;
  pr: number | null;
}

export const UPDATES: UpdateNote[] = [
  {
    title: "StepIcon label",
    ticket: "PPLT-377",
    summary:
      'StepIcon takes an optional label that replaces the spoken word for its state, for a list that draws a state with an existing icon but means something else by it. The plan card\'s task list draws a skipped or removed task as stopped and reads it out as "Skipped" or "Removed".',
    action: "Pass label when the icon's state word isn't what the step means.",
  },
  {
    title: "StepIcon",
    ticket: "PPLT-377",
    summary:
      "StepIcon, the Jobs Console's icon for a step's state, moved from the jobs feature to UI: a dashed circle for not started, a loader for running that spins unless the user asks for reduced motion, and icons for done, paused, failed and stopped, each with its state spoken for screen readers. It draws each state with its own shape, so color is never the only signal.",
    action: "Use StepIcon for step or task progress instead of drawing your own circles.",
  },
  {
    title: "MenuButton",
    ticket: "PPLT-502",
    summary:
      "New MenuButton is a WAI-ARIA menu button: an icon button that opens a menu of items, labeled groups of items, dividers and a group status such as \"Loading workflows...\". The arrow keys, Home and End move between the enabled items, Escape closes the menu back to the button, and the menu opens above or to the left of the button when there's no room below or to the right. The chat composer's add button uses it.",
    action:
      "Use MenuButton for a button that opens a list of choices. Keep SplitButton for a primary action with a menu of alternatives.",
  },
  {
    title: "FormFieldControl",
    ticket: "PPLT-501",
    summary:
      "New FormFieldControl draws the input for one form field by its input type: text, number, email, password, date, a textarea, a select or a checkbox, marked invalid and described by its error when the form says so. initialValues gives each field's starting value. The chat follow-up form and the Workflow Console's run form share it. It stands in for the shared Field (PPLT-578) until that lands.",
    action:
      "Use FormFieldControl, with your own label and error, for a form built from FormField data. Move to Field once PPLT-578 lands.",
  },
  {
    title: "Stories for every shared component",
    ticket: "PPLT-509",
    summary:
      "Every component in UI now has stories for the states a screen can put it in: Count, ErrorToast, FilterChips, ListCard, ListDetailLayout, SearchInput, SectionLabel, Select, SplitButton (with its menu open), StatusPill, StatusStrip and Tag are new, EmptyState adds a no-matches state and a page without actions, and Button adds its sizes, icon-only, loading, disabled, active, wide and subtle states. Each fails the build on an accessibility problem in either theme.",
    action: "Nothing. Look a component up here before building one like it.",
  },
  {
    title: "EmptyState's page title is semibold",
    ticket: "PPLT-547",
    summary:
      'With `size="page"`, the title ("No jobs yet", "No artifacts yet") is now 18px semibold, the Heading/H2 text style in Figma, instead of bold.',
    action: 'Nothing to change. Use `size="page"` as before.',
  },
  {
    title: "CopyButton, and Button's tooltip={false}",
    ticket: "PPLT-586",
    summary:
      "New CopyButton copies the text it's given, shows a check for two seconds (an X if the copy fails) and announces the result. It comes icon-only, with its name as a tooltip, or with a label that reads Copied or Couldn't copy for that time. Both take Button's `srLabel` for what they copy, so a labelled Copy is heard as \"Copy JSON\". An icon-only Button (and CopyButton) takes `tooltip={false}` to drop its tooltip.",
    action:
      "Use CopyButton instead of a hand-built clipboard button. In a row, pass the row's name as srLabel. Pass `tooltip={false}` when it sits beside the value it copies.",
  },
  {
    title: "Button's download mode",
    ticket: "PPLT-546",
    summary:
      "Button takes `download={{ href, filename }}`. It renders a real link with the `download` attribute that looks like the same Button, so a file downloads rather than opening.",
    action:
      "Use `<Button download={{ href, filename }}>` for a download, not a raw `<a download>` styled with `btn` classes.",
  },
  {
    title: "DataTable",
    ticket: "PPLT-291",
    summary:
      "DataTable now draws with DaisyUI's table classes (`table table-{size}`, `table-zebra`, `table-pin-rows`) and keeps its own classes only where DaisyUI can't match F.1 or the named tokens. It takes six new props: `size` (xs to lg, default md), `zebra`, `pinRows` (default on), `framed` (default on; off inside a card), `maxRows` (drawn after sort and filter) and `uppercaseHeaders` (default on). A column with `wrap` lets long text wrap instead of staying on one line, and a column with `compare(a, b)` sorts by that ascending comparator, reversed for descending, with undefined values last. `dataTableClasses()` hands out the same classes, so chat's Markdown tables match.",
    action:
      "A hand-drawn table moves onto DataTable. DataTable calls a column's `cell` as a plain function, so a cell renderer must not call hooks: put a cell that needs one in a component of its own.",
  },
  {
    title: "Button: srLabel",
    ticket: "PPLT-291",
    summary:
      'Button takes `srLabel`, context read after its name by screen readers only. A text button still shows its label, so a row\'s Edit is heard as "Edit a.vance". An icon button is named `ariaLabel` then `srLabel`, while its tooltip still shows `ariaLabel` alone, so "Copy key" is heard as "Copy key 9f3c2a71".',
    action: "A row button passes the row's name as srLabel.",
  },
  {
    title: "Drawer, and Button's aria-expanded",
    ticket: "PPLT-484",
    summary:
      "New Drawer for side panels below lg: a full-screen sheet on a phone and a fixed-width panel over a backdrop from md, as a modal dialog that traps focus, closes on Escape and returns focus to its toggle. Button takes ariaExpanded and ariaControls for the button that opens it.",
    action:
      "A side panel that should float over the page on small screens can use Drawer instead of its own overlay. Give its toggle ariaExpanded and ariaControls.",
  },
  {
    title: "The Theme card checks every color the app draws",
    ticket: "PPLT-645",
    summary:
      "The Theme card's contrast check now covers every color token the app draws from a project's theme: gray text at each level, each tone's `-ink` and `-mark` on every surface and its tint, and text on the buttons. Status colors are worked out for the theme and locked, with a switch to set one by hand. Each failure suggests the nearest passing color of the same hue, and Save stays blocked until every pair passes.",
    action:
      "Nothing, unless you add a color token to index.css: give it an entry in `TOKEN_CHECKS` (`features/branding/appColorPairs.ts`) saying how it's checked or why it's exempt, or `appColorPairs.test.ts` fails.",
  },
  {
    title: "Color tokens: -text is now -ink",
    ticket: "PPLT-644",
    summary:
      "Each tone's text color is renamed from -text to -ink, so text-primary-text is now text-primary-ink and --color-primary-text is --color-primary-ink. -mark doesn't change. Accent no longer has an -ink or -mark of its own: it's decorative. A tint's -strong is now only for a selected or hovered control, or a decorative brand fill in primary such as the default logo mark. So the error toast, the approval metric's warning pill, StatusPill's progress tone (Running, syncing) and the workflow history's change markers use the plain tint, and tint-success-strong is gone. Every tone stays.",
    action:
      "Rename every -text tone class or variable to -ink (text-error-text to text-error-ink). Use primary-ink where you used accent-text or accent-mark. Use bg-tint-<tone>, not -strong, for a status at rest.",
  },
  {
    title: "SaveBar says why a Save was turned away",
    ticket: "PPLT-622",
    summary:
      'SaveBar takes an optional `problem`, such as "Fix the Theme colors to save." While it\'s set, the bar shows it in the error color in place of the changed fields, with the error dot, and screen readers hear it. A failed save\'s message still wins, and so do a save in flight and "Changes saved" after a save goes through.',
    action:
      "Nothing for existing pages. When your Save refuses to go through, pass the reason as `problem` and move focus to what needs fixing.",
  },
  {
    title: "Toggle",
    ticket: "PPLT-583",
    summary:
      "A new shared component: an on/off switch for a setting that takes effect right away, with on, off and disabled states. It's a native checkbox with the switch role, and its label can be hidden where the row already names it. The Data Management source switches and the builder's skip switch use it.",
    action:
      "Use it instead of DaisyUI's toggle class. For a choice in a form that's saved later, use a checkbox instead.",
  },
  {
    title: "ColorField",
    ticket: "PPLT-612",
    summary:
      "A new shared component for setting a color: a swatch with its label and hex value, as a row or a tile. Clicking it opens the browser's color picker and a hex field. A valid hex applies as it's typed, and an invalid one shows an error and isn't applied. It can be disabled, for a color worked out from another one.",
    action: "Use it instead of a color input of your own.",
  },
  {
    title: "Alert",
    ticket: "PPLT-584",
    summary:
      "A new shared component: an inline message that stays on the page, in info, success, warning and error, each with its own icon (error is a circled X, so it doesn't look like Dismiss). It takes a title, a message, an optional action button and an optional Dismiss. A message of null, false or an empty string draws no empty row. Errors and warnings are announced to screen readers when they appear. The app's own alerts now use it instead of DaisyUI's alert class.",
    action:
      "Use Alert instead of DaisyUI's alert class for a message on the page. A floating message is still ErrorToast. Pass announce={false} for an error that's on the page from the start.",
  },
  {
    title: "Named borders, fills, tints and shadows",
    ticket: "PPLT-629",
    summary:
      "Borders, fills, tone tints and shadows have named tokens: line and line-strong, fill-hover and fill-selected, a tint and tint-strong per tone, a soft line per tone, overlay, and the shadows raised, overlay and dock. Every screen uses them, so a few levels moved a little: selected chips are 15%, status strip borders 50%, the menu border 10%, and viewer cards are solid.",
    action:
      "Use border-line, bg-fill-hover, bg-tint-<tone>, shadow-overlay and the rest instead of an opacity, opacity-N, color-mix or a Tailwind shadow size. If none fits, add a token to index.css in its own change.",
  },
  {
    title: "SaveBar",
    ticket: "PPLT-588",
    summary:
      'A new shared component: the one save bar a settings page has, docked to the bottom of the content area, with a border-line divider on top. It shows "Unsaved changes" and the changed fields with Discard changes and Save, a busy Save while saving, and Try again with the changes kept if the save fails. Focus on Save stays in the bar while saving and moves to Try again when the save fails. A save that goes through shows "Changes saved" without buttons for 1.5 seconds, then the bar hides and focus goes back to where it was before Save. useUnsavedChangesGuard, beside it, asks before the user leaves the page or reloads with unsaved changes.',
    action:
      "On a settings page, use SaveBar and useUnsavedChangesGuard instead of a Save button per card or a Cancel button. Actions on one item, such as deleting a row, stay with that item.",
  },
  {
    title: "Gray text levels",
    ticket: "PPLT-607",
    summary:
      "Gray text has two named levels: content-muted (70%) for body text, and content-subtle (60%) for labels, timestamps and hints, the lightest that passes contrast on every surface in both themes. Every screen uses them, so labels that were 30–50% read a little stronger.",
    action:
      "Use text-content-muted or text-content-subtle instead of an opacity of base-content of your own. Lighter is only for a disabled or hidden item.",
  },
  {
    title: "Avatar: default atom mark",
    ticket: "PPLT-592",
    summary:
      "Avatar can show the Prometheus atom mark instead of initials when there's no logo or the logo fails to load, with fallback=\"mark\". It's drawn like the sidebar's default mark, the accent atom on the strong primary tint, at every size. The avatar is still named by the org or project.",
    action:
      'Nothing. Initials stay the default. Pass fallback="mark" for an org or project whose default logo is the Prometheus mark.',
  },
  {
    title: "Avatar",
    ticket: "PPLT-592",
    summary:
      "A new shared component: the small mark beside an org, project or person's name. It shows their logo or photo, or the name's initials when there's none (an empty src counts as none) or the image fails to load. Square for orgs and projects, round for people, in 28, 32, 36 and 48.",
    action:
      "Use it instead of a hand-made initials circle or logo box. Pass decorative when the name is shown next to it, so screen readers read the name once.",
  },
  {
    title: "Text colors for each tone",
    ticket: "PPLT-602",
    summary:
      "Each color has a -text version for text on the page, such as text-primary-text, that passes contrast on every surface in both themes. Outline and soft buttons and every screen use it: in dark, primary as text is a lighter indigo, and in light, status text is darker. Status dots, step bars and progress bars use each color's -mark, which passes 3:1 in both themes, and the Color page shows the -text and -mark hex for each theme. Accent is now an alias of primary, the brand indigo, for decorative icons. Button's stories now fail the build on an accessibility problem.",
    action:
      "For a color as text on the page (a link, a label, an outline) or an icon that means something on its own, use its -text class instead of text-primary or text-success. A decorative icon beside its label uses text-accent. Fills and their -content text don't change.",
  },
  {
    title: "FileDrop",
    ticket: "PPLT-611",
    summary:
      'A new shared component: a dashed area that takes one file, by clicking "Upload" or dropping a file on it, as in the Logo section of Org and Project settings. It takes the allowed types and a hint line, turns away other types with an inline error, and hands the file to you. It doesn\'t upload or check size.',
    action: "Use it instead of a file input of your own for a click-or-drop upload.",
  },
  {
    title: "DetailsPopover",
    ticket: "PPLT-554",
    summary:
      "A new shared component: a link such as Details or View error that opens the full explanation in place, so a status strip stays one line. It shows a body with up to three label and value rows, or who reported an error and the message.",
    action: "Use it instead of a popover of your own for an explanation behind a link.",
  },
  {
    title: "OnThisPage",
    ticket: "PPLT-610",
    summary:
      "A new shared component: the \"On this page\" column beside a long settings page. It lists the page's sections and highlights the section in view as the page scrolls, including a short last section. Clicking a section jumps to it and moves focus to its heading, which draws no focus ring since it isn't a control. It's hidden below 1024px.",
    action:
      "Give each section an id and a heading, pass the sections to OnThisPage beside the form, and don't build a section list of your own.",
  },
  {
    title: "Geist and Geist Mono",
    ticket: "PPLT-561",
    summary:
      "All text is now Geist, as in Figma, and font-mono (IDs, code, raw values) is Geist Mono. Roboto is gone. An element with its own data-theme now keeps the app font instead of falling back to the system's.",
    action:
      "A sub-app or viewer that loads its own fonts should load Geist and Geist Mono. Use font-sans and font-mono, not a font family name.",
  },
  {
    title: "Unselected chip borders",
    ticket: "PPLT-613",
    summary:
      "Unselected chips in FilterChips have a line-strong border, as other control outlines and the new SegmentedChoice's chips do, instead of base-300, which disappeared on a base-300 surface in the light theme. The selected chip keeps its primary-mark border and tint.",
    action: "Nothing.",
  },
  {
    title: "SegmentedChoice",
    ticket: "PPLT-613",
    summary:
      "A new shared component for picking one option from a short row. The chips look shows named choices, each with optional color dots, such as theme presets. The segmented look is a compact track for two or three short choices, such as Dark | Light. It's a radio group, so the arrow keys move the selection and screen readers announce it, and the selected option has an outline or raised fill plus bolder text, not just a color change.",
    action:
      "Use it for a single choice in a form or settings page. Use Tabs to switch panels and FilterChips to filter a list.",
  },
  {
    title: "Storybook",
    ticket: "PPLT-506",
    summary:
      "The shared components and design tokens now have this Storybook, with an accessibility check on every story in both themes.",
    action: "Look here before you build a component of your own.",
  },
  {
    title: "Tabs focus ring",
    ticket: "PPLT-615",
    summary:
      "A tab reached with the keyboard shows the shared focus ring, 2px primary-mark with rounded corners and room around the label, like ListCard and DetailsPopover, instead of the browser's default box. Underline and pill tabs both get it, and the tabs don't move. Tabs has stories now, which fail the build on an accessibility problem.",
    action: "Nothing.",
  },
  {
    title: "Tabs: dividers",
    ticket: "PPLT-614",
    summary:
      "A tab can start a labeled group with the new divider prop, which draws a thin rule and a small-caps label before it, as in Org settings' PLATFORM tabs. The label isn't a tab, so the arrow keys skip it, and each tab in the group is described by it (aria-describedby), so a screen reader hears the group. The WithDivider story shows it.",
    action: "Nothing. Pass divider on the first tab of a group when you want one.",
  },
  {
    title: "ListCard and ListDetailLayout",
    ticket: "PPLT-551",
    summary:
      "New shared components for list/detail screens: a list of cards on the left and the selected item's detail on the right, as in the Jobs Console.",
    action: "If your screen hand-rolls this list/detail pattern, move it to these components.",
  },
  {
    title: "React 19",
    ticket: "PPLT-325",
    summary: "The app moved from React 18 to React 19.",
    action: "A sub-app or viewer that shares the app's components needs React 19 too.",
  },
];

/** What finds an entry in git: its ticket and title, never its place in the file. */
export function updateKey(update: Pick<UpdateNote, "ticket" | "title">): string {
  return `${update.ticket} ${update.title}`;
}

/** Each entry with its git merge (day and PR), by key, newest first with
 * entries in review on top. Entries on the same day, or both in review, keep
 * the file's order. */
export function datedUpdates(notes: UpdateNote[], merges: Readonly<Record<string, Merge>>): Update[] {
  const dated = notes.map((note) => {
    const merge = merges[updateKey(note)];
    return { ...note, date: merge?.day ?? null, pr: merge?.pr ?? null };
  });
  const rank = (u: Update) => u.date ?? "9999-99-99";
  return dated.sort((a, b) => rank(b).localeCompare(rank(a)));
}

/** A PR's page on GitHub. */
export function prUrl(pr: number): string {
  return `https://github.com/idaholab/prometheus_core/pull/${pr}`;
}

/** "Dec 8, 2026", or "In review" for an entry whose PR hasn't merged. */
export function formatUpdateDate(date: string | null): string {
  if (date === null) return "In review";
  const [year, month, day] = date.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString("en-US", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}
