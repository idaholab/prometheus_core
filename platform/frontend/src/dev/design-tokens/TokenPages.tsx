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

/* The Storybook design token pages (PPLT-508): color, type and spacing, each in
 * the light and dark themes side by side. Theme tokens come from index.css
 * itself (themeTokens.ts); everything drawn uses the live CSS variables, and the
 * sizes shown are measured in the page, so nothing here can drift from the CSS. */
import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { contentPair, isColor, tokenNames, tokenValue, type ThemeTokens } from "./themeTokens";

const THEMES = ["light", "dark"] as const;

/** DaisyUI's theme rule sets a bare `sans-serif` on any [data-theme] element
 * (it drops the quoted font name in index.css, PPLT-561), so each column takes
 * the page's font back from body. That keeps it the app's font when it changes. */
const APP_FONT: CSSProperties = { fontFamily: "inherit" };

/** One column per theme, each scoped with data-theme, as DaisyUI themes any element. */
function ThemeColumns({ children }: { children: (theme: string) => ReactNode }) {
  return (
    <div className="grid gap-4 p-4 md:grid-cols-2">
      {THEMES.map((theme) => (
        <section
          key={theme}
          data-theme={theme}
          aria-label={`${theme} theme`}
          style={APP_FONT}
          className="rounded-box border border-base-content/10 bg-base-100 p-4 text-base-content"
        >
          <h2 className="mb-3 capitalize">{theme}</h2>
          {children(theme)}
        </section>
      ))}
    </div>
  );
}

/** A computed style of the element, read after render (it's empty in jsdom). */
function useComputed<T extends HTMLElement>(property: keyof CSSStyleDeclaration) {
  const ref = useRef<T>(null);
  const [value, setValue] = useState("");
  useLayoutEffect(() => {
    if (ref.current) setValue(String(getComputedStyle(ref.current)[property] ?? ""));
  }, [property]);
  return [ref, value] as const;
}

const Code = ({ children }: { children: ReactNode }) => (
  <code className="font-mono text-xs text-base-content/70">{children}</code>
);

export function ColorTokens({ tokens }: { tokens: ThemeTokens }) {
  const colors = tokenNames(tokens, isColor);
  // A -content color is shown on its base color, not as its own row
  const rows = colors.filter((name) => !colors.some((base) => contentPair(base) === name));
  return (
    <ThemeColumns>
      {(theme) => (
        <ul className="grid gap-2">
          {rows.map((name) => {
            const content = colors.includes(contentPair(name)) ? contentPair(name) : null;
            return (
              <li key={name} className="flex items-center gap-3">
                <span
                  className="flex size-12 shrink-0 items-center justify-center rounded-field border border-base-content/10 text-sm font-semibold"
                  style={{ background: `var(${name})`, color: content ? `var(${content})` : undefined }}
                  aria-hidden
                >
                  {content ? "Aa" : null}
                </span>
                <span className="grid min-w-0">
                  <Code>{name}</Code>
                  <Code>{tokenValue(tokens, theme, name) ?? "not set in this theme"}</Code>
                  {content ? <Code>text: {content}</Code> : null}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </ThemeColumns>
  );
}

function TypeRow({ label, className, children }: { label: string; className?: string; children: ReactNode }) {
  const [ref, size] = useComputed<HTMLSpanElement>("fontSize");
  return (
    <li className="grid gap-0.5">
      <Code>
        {label}
        {size ? ` · ${size}` : ""}
      </Code>
      <span ref={ref} className={className}>
        {children}
      </span>
    </li>
  );
}

function HeadingRow({ level }: { level: 1 | 2 | 3 | 4 | 5 | 6 }) {
  const Tag = `h${level}` as const;
  const [ref, size] = useComputed<HTMLHeadingElement>("fontSize");
  return (
    <li className="grid gap-0.5">
      <Code>
        {Tag}
        {size ? ` · ${size}` : ""}
      </Code>
      {/* role="presentation": a sample, not part of the page's outline */}
      <Tag ref={ref} role="presentation" className="m-0">
        Jobs Console
      </Tag>
    </li>
  );
}

/** Tailwind's text sizes the app uses. */
const TEXT_SIZES = ["text-xs", "text-sm", "text-base", "text-lg", "text-xl", "text-2xl"] as const;

export function TypeTokens() {
  return (
    <ThemeColumns>
      {() => (
        <div className="grid gap-6">
          <ul className="grid gap-3" aria-label="Headings (Geist)">
            {([1, 2, 3, 4, 5, 6] as const).map((level) => (
              <HeadingRow key={level} level={level} />
            ))}
          </ul>
          <ul className="grid gap-3" aria-label="Text sizes (Roboto)">
            <TypeRow label="body">The thermal analysis finished in 4 minutes.</TypeRow>
            {TEXT_SIZES.map((size) => (
              <TypeRow key={size} label={size} className={size}>
                The thermal analysis finished in 4 minutes.
              </TypeRow>
            ))}
          </ul>
        </div>
      )}
    </ThemeColumns>
  );
}

/** Multiples of Tailwind's --spacing step that the app uses (p-2, gap-3, ...). */
const SPACING_STEPS = [0.5, 1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10, 12] as const;

function SpacingRow({ step }: { step: number }) {
  const [ref, width] = useComputed<HTMLSpanElement>("width");
  const style: CSSProperties = { width: `calc(var(--spacing) * ${step})` };
  return (
    <li className="flex items-center gap-3">
      <span className="w-24 shrink-0">
        <Code>
          {step}
          {width ? ` · ${width}` : ""}
        </Code>
      </span>
      <span ref={ref} className="h-3 bg-primary" style={style} aria-hidden />
    </li>
  );
}

/** How each DaisyUI shape token is drawn: the multiples are DaisyUI's own
 * (a field is 10 × --size-field tall, a checkbox 6 × --size-selector). */
const SHAPE_SAMPLES: {
  match: (name: string) => boolean;
  note: string;
  style: (name: string) => CSSProperties;
}[] = [
  {
    match: (name) => name.startsWith("--radius-"),
    note: "corner radius",
    style: (name) => ({ width: 40, height: 40, borderWidth: 1, borderRadius: `var(${name})` }),
  },
  {
    match: (name) => name === "--border",
    note: "border width",
    style: () => ({ width: 40, height: 40, borderStyle: "solid", borderWidth: "var(--border)" }),
  },
  {
    match: (name) => name === "--size-field",
    note: "× 10 = input and button height",
    style: (name) => ({ width: 12, height: `calc(var(${name}) * 10)`, borderWidth: 1 }),
  },
  {
    match: (name) => name === "--size-selector",
    note: "× 6 = checkbox and radio size",
    style: (name) => ({
      width: `calc(var(${name}) * 6)`,
      height: `calc(var(${name}) * 6)`,
      borderWidth: 1,
      borderRadius: "var(--radius-selector)",
    }),
  },
];

export function SpacingTokens({ tokens }: { tokens: ThemeTokens }) {
  const shape = tokenNames(tokens, (name) => !isColor(name));
  return (
    <ThemeColumns>
      {(theme) => (
        <div className="grid gap-6">
          <ul className="grid gap-2" aria-label="Spacing steps">
            {SPACING_STEPS.map((step) => (
              <SpacingRow key={step} step={step} />
            ))}
          </ul>
          <ul className="grid gap-2" aria-label="Shape tokens">
            {shape.map((name) => {
              const sample = SHAPE_SAMPLES.find((s) => s.match(name));
              return (
                <li key={name} className="flex items-center gap-3">
                  <span className="flex size-10 shrink-0 items-center justify-center" aria-hidden>
                    {sample ? (
                      <span className="block border-base-content/40 bg-base-200" style={sample.style(name)} />
                    ) : null}
                  </span>
                  <span className="grid">
                    <Code>{name}</Code>
                    <Code>{tokenValue(tokens, theme, name) ?? "not set in this theme"}</Code>
                    <Code>{sample?.note ?? "used inside DaisyUI's components"}</Code>
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </ThemeColumns>
  );
}
