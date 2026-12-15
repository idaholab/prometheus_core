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

/* Storybook's "Start here" pages. They're stories, not MDX docs, so they use
 * the app's CSS, fonts and theme like everything else in Storybook, follow the
 * toolbar's theme switch, and get the same accessibility checks. */
import type { LucideIcon } from "lucide-react";
import { ArrowRight, ArrowUpRight, Blocks, History, Palette } from "lucide-react";
import type { ReactNode } from "react";
import { StatusPill } from "@/components/ui/StatusPill";
import { Tag } from "@/components/ui/Tag";
import { Code, DocPage, DocSection } from "./DocPage";
import { formatUpdateDate, prUrl, type Update } from "./updates";

/** The logo files the app serves from public/: gray letters for the light
 * theme, white for dark. CSS picks one, so it follows the toolbar. It keys off
 * data-theme="light" because dark is the default: with no data-theme at all
 * (as Storybook leaves it for the default theme) the page is dark, and
 * Tailwind's dark: variant wouldn't match. */
function Logo() {
  return (
    <div className="mx-auto mb-6 w-80 max-w-full">
      <img src="/logo_light.png" alt="Prometheus" className="hidden w-full [[data-theme=light]_&]:block" />
      <img src="/logo_dark.png" alt="Prometheus" className="block w-full [[data-theme=light]_&]:hidden" />
    </div>
  );
}

/** A link to another page of this Storybook. Stories render in an iframe, so
 * it opens in the top window, where Storybook reads ?path=. */
function storyHref(storyId: string): string {
  return `/?path=/story/${storyId}`;
}

const SECTIONS: { icon: LucideIcon; name: string; storyId: string; body: ReactNode }[] = [
  {
    icon: Palette,
    name: "Design tokens",
    storyId: "design-tokens--color",
    body: (
      <>
        Colors, type, spacing and shapes, in both themes. Use the token names (<Code>bg-base-200</Code>,{" "}
        <Code>text-error</Code>), never a raw color or pixel value.
      </>
    ),
  },
  {
    icon: Blocks,
    name: "UI",
    storyId: "ui-button--primary",
    body: (
      <>
        The shared components from <Code>components/ui</Code>, with a story for each state. Switch the theme
        in the toolbar to see each one in light and dark.
      </>
    ),
  },
  {
    icon: History,
    name: "Updates",
    storyId: "start-here--updates",
    body: "What changed in the components and tokens, and what you need to change because of it.",
  },
];

/** What the app's styling is built on, for anyone building a component of their own. */
const BUILT_WITH: { name: string; version: string; href: string; body: ReactNode }[] = [
  {
    name: "Tailwind CSS",
    version: "v4",
    href: "https://tailwindcss.com/docs",
    body: (
      <>
        Utility classes for layout, spacing and type (<Code>flex</Code>, <Code>gap-3</Code>,{" "}
        <Code>text-sm</Code>). No separate stylesheets or inline styles.
      </>
    ),
  },
  {
    name: "DaisyUI",
    version: "v5",
    href: "https://daisyui.com/components/",
    body: (
      <>
        Component classes on top of Tailwind (<Code>btn</Code>, <Code>input</Code>, <Code>card</Code>), and
        the light and dark themes the color tokens come from.
      </>
    ),
  },
];

const RULES: { rule: string; why: ReactNode }[] = [
  {
    rule: "Use a shared component when one fits.",
    why: "If it nearly fits, ask for a new variant instead of building your own. A copy drifts the first time the original changes. Tables, dialogs and other building blocks every screen uses are always shared: if one is missing, add it to the shared components rather than writing it in your screen.",
  },
  {
    rule: "Build new components with DaisyUI and Tailwind.",
    why: "Start from a DaisyUI class when one fits, and add Tailwind utilities for the rest, so a new component picks up the themes and shape tokens like everything else. Don't add another component library or CSS framework.",
  },
  {
    rule: "Use the tokens.",
    why: "A color or size picked by eye won't follow the theme or the next design change.",
  },
  { rule: "Check both themes.", why: "Contrast that passes in dark can fail in light." },
  {
    rule: "Meet WCAG 2.1 AA.",
    why: (
      <>
        Each story's <b>Accessibility</b> tab lists what axe finds for the theme you're viewing. A problem in
        a shared component's story fails the build; elsewhere it's a warning. For a color as text, use its
        -ink class, such as text-primary-ink, and for a status dot or bar its -mark class; a decorative icon
        beside its label uses text-accent. Gray text is text-content-muted or text-content-subtle, and a
        border, fill, tint or shadow is a named token such as border-line, bg-tint-warning or shadow-overlay,
        never an opacity of your own. Automated checks catch only some problems, so also try your screen with
        only a keyboard.
      </>
    ),
  },
  {
    rule: "Use plain words.",
    why: "Short, everyday words in sentence case, and the same word the app already uses for the same thing. The app's text is English for now, so write whole sentences rather than pieces joined together, which can't be translated later.",
  },
];

export function WelcomePage() {
  return (
    <DocPage
      header={<Logo />}
      title="Prometheus UI"
      lead="How Prometheus looks and behaves: its shared components, its design tokens and the rules for using them. It's for anyone building on Prometheus. If you're building a sub-app, a viewer or an agent's output that shows up in Prometheus, use what's here instead of building your own, so everything looks and works like one product."
    >
      <DocSection title="What's here">
        <ul className="m-0 grid list-none gap-3 p-0 sm:grid-cols-3">
          {SECTIONS.map(({ icon: Icon, name, storyId, body }) => (
            <li key={name} className="grid">
              <a
                href={storyHref(storyId)}
                target="_top"
                className="group grid content-start gap-2 rounded-box border border-line p-4 text-base-content no-underline transition-colors hover:border-line-primary hover:bg-base-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-mark"
              >
                <span className="flex items-center justify-between">
                  <Icon aria-hidden="true" size={18} className="text-accent" />
                  <ArrowRight
                    aria-hidden="true"
                    size={16}
                    className="text-content-subtle transition-transform group-hover:translate-x-0.5 group-hover:text-primary-ink"
                  />
                </span>
                <h3 className="m-0 text-base">{name}</h3>
                <p className="m-0 text-sm text-content-muted">{body}</p>
              </a>
            </li>
          ))}
        </ul>
      </DocSection>

      <DocSection title="Built with">
        <ul className="m-0 grid list-none gap-3 p-0 sm:grid-cols-2">
          {BUILT_WITH.map(({ name, version, href, body }) => (
            <li key={name} className="grid">
              <a
                href={href}
                target="_blank"
                rel="noreferrer"
                className="group grid content-start gap-2 rounded-box border border-line p-4 text-base-content no-underline transition-colors hover:border-line-primary hover:bg-base-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-mark"
              >
                <span className="flex items-center justify-between gap-2">
                  <span className="flex items-baseline gap-2">
                    <h3 className="m-0 text-base">{name}</h3>
                    <Tag label={version} mono />
                  </span>
                  <ArrowUpRight
                    aria-hidden="true"
                    size={16}
                    className="text-content-subtle transition-colors group-hover:text-primary-ink"
                  />
                </span>
                <p className="m-0 text-sm text-content-muted">{body}</p>
                <span className="sr-only">(opens in a new tab)</span>
              </a>
            </li>
          ))}
        </ul>
      </DocSection>

      <DocSection title="Following Prometheus">
        <ol className="m-0 grid list-none gap-0 rounded-box border border-line p-0">
          {RULES.map(({ rule, why }, i) => (
            <li key={rule} className="flex gap-4 border-line px-4 py-3 [&:not(:first-child)]:border-t">
              <span aria-hidden="true" className="w-4 shrink-0 font-mono text-sm text-content-subtle">
                {i + 1}
              </span>
              <span className="grid gap-0.5">
                <span className="text-sm font-semibold">{rule}</span>
                <span className="text-sm text-content-muted">{why}</span>
              </span>
            </li>
          ))}
        </ol>
      </DocSection>

      <DocSection title="Adding to it">
        <p className="m-0 text-sm text-content-muted">
          A new or changed shared component gets a story in the same pull request, and a change to a shared
          component or token adds an entry to Updates. "Adding a story" in{" "}
          <Code>platform/frontend/README.md</Code> says how to write one, and "Accessibility checks" says how
          to read what the checks find.
        </p>
      </DocSection>
    </DocPage>
  );
}

/** "Jira:" and "GitHub:" before an entry's ticket and PR. */
const SOURCE_LABEL = "text-xs leading-4 font-medium text-content-muted";

function UpdateEntry({ update }: { update: Update }) {
  return (
    <li className="grid gap-3 border-line p-5 sm:grid-cols-[8rem_1fr] [&:not(:first-child)]:border-t">
      {/* When it merged and where: the date, then its Jira ticket and GitHub PR,
       * one per line in the left column from sm. On a phone they sit above the
       * entry, the ticket and PR side by side under the date */}
      <div className="flex flex-col items-start gap-2 sm:pt-0.5">
        {update.date === null ? (
          <StatusPill label={formatUpdateDate(null)} tone="info" />
        ) : (
          <time dateTime={update.date} className="text-sm leading-5 text-content-muted">
            {formatUpdateDate(update.date)}
          </time>
        )}
        <div className="flex flex-wrap gap-x-4 gap-y-2 sm:flex-col">
          <span className="flex items-center gap-1.5">
            <span className={SOURCE_LABEL}>Jira:</span>
            <Tag label={update.ticket} mono />
          </span>
          {update.pr !== null && (
            <span className="flex items-center gap-1.5">
              <span className={SOURCE_LABEL}>GitHub:</span>
              <a
                href={prUrl(update.pr)}
                target="_blank"
                rel="noreferrer"
                className="group inline-flex items-center gap-1 rounded text-primary-ink no-underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-mark"
              >
                <span className="sr-only">PR </span>
                <Tag label={`#${update.pr}`} mono className="group-hover:border-line-primary" />
                <ArrowUpRight aria-hidden="true" size={12} />
                <span className="sr-only"> (opens in a new tab)</span>
              </a>
            </span>
          )}
        </div>
      </div>
      <div className="grid gap-2">
        <h2 className="m-0 text-base">{update.title}</h2>
        <p className="m-0 text-sm text-content-muted">{update.summary}</p>
        <p className="m-0 text-sm">
          <span className="font-semibold">What to do: </span>
          {update.action}
        </p>
      </div>
    </li>
  );
}

/** The Updates page; the story passes the entries, dated from git. */
export function UpdatesPage({ updates }: { updates: Update[] }) {
  return (
    <DocPage
      title="Updates"
      lead="What changed in the shared components, design tokens and patterns, newest first, and what you need to change in your own app or viewer."
    >
      <ol className="m-0 list-none rounded-box border border-line p-0" aria-label="Updates">
        {updates.map((update) => (
          <UpdateEntry key={`${update.ticket}-${update.title}`} update={update} />
        ))}
      </ol>
      <p className="m-0 text-sm text-content-subtle">
        Changing a shared component or token? Add an entry at the top of{" "}
        <Code>src/dev/storybook-docs/updates.ts</Code> in the same pull request, with no date or PR number. It
        shows In review until it merges to devel, then the day it merged and its PR.
      </p>
    </DocPage>
  );
}
