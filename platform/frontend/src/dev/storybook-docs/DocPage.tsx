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

/* The frame every Storybook page that isn't a single component shares (Start
 * here, the design tokens): the theme's page color, a readable column, a title
 * with a lead paragraph, and labelled sections. */
import type { ReactNode, Ref } from "react";
import { SectionLabel } from "@/components/ui/SectionLabel";

export function DocPage({
  title,
  titleRef,
  lead,
  header,
  wide = false,
  children,
}: {
  title: string;
  /** For a page that measures its own title (the type page reads its font). */
  titleRef?: Ref<HTMLHeadingElement>;
  lead: ReactNode;
  /** Above the title, such as Welcome's logo. */
  header?: ReactNode;
  /** A wider column, for pages that lay out tables or swatches. */
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <main className="min-h-screen bg-base-100 px-6 py-12 text-base-content sm:px-10">
      <div className={`mx-auto grid gap-10 ${wide ? "max-w-5xl" : "max-w-3xl"}`}>
        <header className="grid gap-3">
          {header}
          <h1 ref={titleRef} className="m-0 text-3xl">
            {title}
          </h1>
          <div className="grid max-w-3xl gap-2 text-base text-base-content/70 [&_p]:m-0">{lead}</div>
        </header>
        {children}
      </div>
    </main>
  );
}

export function DocSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="grid content-start gap-4">
      <SectionLabel>{title}</SectionLabel>
      {children}
    </section>
  );
}

/** Inline code, such as a class or token name. */
export function Code({ children }: { children: ReactNode }) {
  return <code className="rounded bg-base-200 px-1 py-0.5 font-mono text-xs">{children}</code>;
}

/** A bordered panel whose rows are divided by lines, as the app's lists are. */
export function Panel({ label, children }: { label?: string; children: ReactNode }) {
  return (
    <ul
      aria-label={label}
      className="m-0 list-none rounded-box border border-base-content/10 p-0 [&>li:not(:first-child)]:border-t [&>li]:border-base-content/10"
    >
      {children}
    </ul>
  );
}
