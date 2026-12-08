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
import { ArrowRight, Blocks, History, Palette } from "lucide-react";
import type { ReactNode } from "react";
import { SectionLabel } from "@/components/ui/SectionLabel";
import { StatusPill } from "@/components/ui/StatusPill";
import { Tag } from "@/components/ui/Tag";
import { formatUpdateDate, type Update, UPDATES } from "./updates";

/** The page frame: the theme's page color, and a readable column. */
function Page({
  title,
  lead,
  logo = false,
  children,
}: {
  title: string;
  lead: ReactNode;
  /** The Prometheus logo above the title, as on the sign-in screen. */
  logo?: boolean;
  children: ReactNode;
}) {
  return (
    <main className="min-h-screen bg-base-100 px-6 py-12 text-base-content sm:px-10">
      <div className="mx-auto grid max-w-3xl gap-10">
        <header className="grid gap-3">
          {logo ? <Logo /> : null}
          <h1 className="m-0 text-3xl">{title}</h1>
          <p className="m-0 text-base text-base-content/70">{lead}</p>
        </header>
        {children}
      </div>
    </main>
  );
}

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

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="grid gap-4">
      <SectionLabel>{title}</SectionLabel>
      {children}
    </section>
  );
}

function Code({ children }: { children: ReactNode }) {
  return <code className="rounded bg-base-200 px-1 py-0.5 font-mono text-xs">{children}</code>;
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

const RULES: { rule: string; why: ReactNode }[] = [
  {
    rule: "Use a shared component when one fits.",
    why: "If it nearly fits, ask for a new variant instead of building your own. A copy drifts the first time the original changes.",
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
        Each story's <b>Accessibility</b> tab lists what axe finds for the theme you're viewing. Automated
        checks catch only some problems, so also try your screen with only a keyboard.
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
    <Page
      logo
      title="Prometheus UI"
      lead="How Prometheus looks and behaves: its shared components, its design tokens and the rules for using them. It's for anyone building on Prometheus. If you're building a sub-app, a viewer or an agent's output that shows up in Prometheus, use what's here instead of building your own, so everything looks and works like one product."
    >
      <Section title="What's here">
        <ul className="m-0 grid list-none gap-3 p-0 sm:grid-cols-3">
          {SECTIONS.map(({ icon: Icon, name, storyId, body }) => (
            <li key={name} className="grid">
              <a
                href={storyHref(storyId)}
                target="_top"
                className="group grid content-start gap-2 rounded-box border border-base-content/10 p-4 text-base-content no-underline transition-colors hover:border-primary/50 hover:bg-base-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
              >
                <span className="flex items-center justify-between">
                  <Icon aria-hidden="true" size={18} className="text-primary" />
                  <ArrowRight
                    aria-hidden="true"
                    size={16}
                    className="text-base-content/40 transition-transform group-hover:translate-x-0.5 group-hover:text-primary"
                  />
                </span>
                <h2 className="m-0 text-base">{name}</h2>
                <p className="m-0 text-sm text-base-content/70">{body}</p>
              </a>
            </li>
          ))}
        </ul>
      </Section>

      <Section title="Following Prometheus">
        <ol className="m-0 grid list-none gap-0 rounded-box border border-base-content/10 p-0">
          {RULES.map(({ rule, why }, i) => (
            <li
              key={rule}
              className="flex gap-4 border-base-content/10 px-4 py-3 [&:not(:first-child)]:border-t"
            >
              <span aria-hidden="true" className="w-4 shrink-0 font-mono text-sm text-base-content/50">
                {i + 1}
              </span>
              <span className="grid gap-0.5">
                <span className="text-sm font-semibold">{rule}</span>
                <span className="text-sm text-base-content/70">{why}</span>
              </span>
            </li>
          ))}
        </ol>
      </Section>

      <Section title="Adding to it">
        <p className="m-0 text-sm text-base-content/70">
          A new or changed shared component gets a story in the same pull request, and a change to a shared
          component or token adds an entry to Updates. "Adding a story" in{" "}
          <Code>platform/frontend/README.md</Code> says how to write one, and "Accessibility checks" says how
          to read what the checks find.
        </p>
      </Section>
    </Page>
  );
}

function UpdateEntry({ update }: { update: Update }) {
  return (
    <li className="grid gap-3 border-base-content/10 p-5 sm:grid-cols-[8rem_1fr] [&:not(:first-child)]:border-t">
      <div className="flex items-start sm:pt-0.5">
        {update.date === null ? (
          <StatusPill label={formatUpdateDate(null)} tone="info" />
        ) : (
          <time dateTime={update.date} className="text-sm text-base-content/60">
            {formatUpdateDate(update.date)}
          </time>
        )}
      </div>
      <div className="grid gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="m-0 text-base">{update.title}</h2>
          <Tag label={update.ticket} mono />
        </div>
        <p className="m-0 text-sm text-base-content/70">{update.summary}</p>
        <p className="m-0 text-sm">
          <span className="font-semibold">What to do: </span>
          {update.action}
        </p>
      </div>
    </li>
  );
}

export function UpdatesPage({ updates = UPDATES }: { updates?: Update[] }) {
  return (
    <Page
      title="Updates"
      lead="What changed in the shared components, design tokens and patterns, newest first, and what you need to change in your own app or viewer."
    >
      <ol className="m-0 list-none rounded-box border border-base-content/10 p-0" aria-label="Updates">
        {updates.map((update) => (
          <UpdateEntry key={`${update.ticket}-${update.title}`} update={update} />
        ))}
      </ol>
      <p className="m-0 text-sm text-base-content/60">
        Changing a shared component or token? Add an entry in the same pull request, in{" "}
        <Code>src/dev/storybook-docs/updates.ts</Code>.
      </p>
    </Page>
  );
}
