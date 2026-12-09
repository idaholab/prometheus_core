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
 * sizes shown are measured in the page, so nothing here can drift from the CSS.
 * tokenNotes.ts says what each token is for. */
import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type Ref } from "react";
import { contentPair, isColor, tokenNames, tokenValue, type ThemeTokens } from "./themeTokens";
import {
  COLOR_NOTES,
  HEADING_NOTE,
  MISSING_NOTE,
  OFF_SCALE_NOTE,
  SHAPE_NOTES,
  SPACING_COMMON,
  SPACING_NOTE,
  TEXT_SIZE_NOTES,
  type TokenNote,
} from "./tokenNotes";

const THEMES = ["light", "dark"] as const;

/** DaisyUI's theme rule sets a bare `sans-serif` on any [data-theme] element
 * (it drops the quoted font name in index.css, PPLT-561), so each column takes
 * the page's font back from body. That keeps it the app's font when it changes. */
const APP_FONT: CSSProperties = { fontFamily: "inherit" };

/** The page's title and how to read it, as plain page text above the two theme cards. */
function Intro({
  title,
  titleRef,
  children,
}: {
  title: string;
  titleRef?: Ref<HTMLHeadingElement>;
  children: ReactNode;
}) {
  return (
    <header className="mx-4 mt-6 mb-2 max-w-3xl" style={APP_FONT}>
      <h1 ref={titleRef} className="m-0 mb-2">
        {title}
      </h1>
      <div className="grid gap-2 text-base-content/80 [&_p]:m-0">{children}</div>
    </header>
  );
}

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

/** The CSS properties the pages measure: each reads as a string. */
type MeasuredProperty = "backgroundColor" | "fontSize" | "fontFamily" | "width";

/** A computed style of the element, read after render (it's empty in jsdom).
 * The ref is always attached by then: a layout effect runs after React sets
 * refs, and every caller renders the element it measures. */
function useComputed<T extends HTMLElement>(property: MeasuredProperty) {
  const ref = useRef<T>(null);
  const [value, setValue] = useState("");
  useLayoutEffect(() => {
    const measure = () => setValue(getComputedStyle(ref.current!)[property]);
    measure();
    // A size or font read before the web fonts finish loading can be the
    // fallback font's, so measure again once they have. live stops a late
    // re-measure after unmount, when the ref is gone
    let live = true;
    document.fonts?.ready.then(() => live && measure());
    return () => {
      live = false;
    };
  }, [property]);
  return [ref, value] as const;
}

/** A CSS color as the browser renders it, as #rrggbb: painted onto a 1×1
 * canvas and read back, so it's exact for oklch() and color-mix() too. Empty
 * where there's no canvas (jsdom). */
function toHex(color: string): string {
  const context = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  if (!context || !color) return "";
  context.fillStyle = color;
  context.fillRect(0, 0, 1, 1);
  const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
  return `#${[r, g, b].map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
}

/** The hex of the color an element's background renders as, for comparing with Figma. */
function useRenderedHex<T extends HTMLElement>() {
  const [ref, background] = useComputed<T>("backgroundColor");
  return [ref, background ? toHex(background) : ""] as const;
}

const Code = ({ children }: { children: ReactNode }) => (
  <code className="font-mono text-xs text-base-content/70">{children}</code>
);

/** What a token is for, in plain text under its name. */
function Note({ note }: { note: TokenNote | undefined }) {
  const shown = note ?? MISSING_NOTE;
  return (
    <span className={`grid gap-0.5 ${note ? "" : "text-warning"}`}>
      <span className="text-sm">{shown.use}</span>
      {shown.detail ? <span className="text-xs text-base-content/60">{shown.detail}</span> : null}
    </span>
  );
}

const SectionTitle = ({ children }: { children: ReactNode }) => (
  <h3 className="m-0 mb-2 text-xs font-semibold tracking-wide text-base-content/60 uppercase">{children}</h3>
);

const SURFACES = ["--color-base-100", "--color-base-200", "--color-base-300", "--color-base-content"];

/** One color: its swatch, with its -content text on it when it has one; its
 * value as index.css writes it; and its hex as rendered, to compare with Figma. */
function ColorRow({
  name,
  value,
  content,
}: {
  name: string;
  value: string | undefined;
  content: string | null;
}) {
  const [swatch, hex] = useRenderedHex<HTMLSpanElement>();
  return (
    <li className="flex items-start gap-3">
      <span
        ref={swatch}
        className="flex size-12 shrink-0 items-center justify-center rounded-field border border-base-content/10 text-sm font-semibold"
        style={{ background: `var(${name})`, color: content ? `var(${content})` : undefined }}
        aria-hidden
      >
        {content ? "Aa" : null}
      </span>
      <span className="grid min-w-0 gap-1">
        <span className="flex flex-wrap items-baseline gap-x-2">
          <Code>{name.replace("--color-", "")}</Code>
          {/* Skipped when index.css already writes the hex */}
          {hex && hex !== value?.toLowerCase() ? <Code>{hex}</Code> : null}
          <Code>{value ?? "not set in this theme"}</Code>
        </span>
        <Note note={COLOR_NOTES[name]} />
        {content ? <Code>text on it: {content.replace("--color-", "")}</Code> : null}
      </span>
    </li>
  );
}

export function ColorTokens({ tokens }: { tokens: ThemeTokens }) {
  const colors = tokenNames(tokens, isColor);
  // A -content color is shown on its base color, not as its own row
  const rows = colors.filter((name) => !colors.some((base) => contentPair(base) === name));
  const groups = [
    { title: "Surfaces and text", names: rows.filter((name) => SURFACES.includes(name)) },
    { title: "Brand and status", names: rows.filter((name) => !SURFACES.includes(name)) },
  ];
  return (
    <>
      <Intro title="Color">
        <p>
          Both themes have the same set of colors, each with the same name. In code, use the color's class,
          such as <Code>bg-base-200</Code> or <Code>text-error</Code>, never the color value itself, so it
          changes with the theme.
        </p>
        <p>
          <b>Some colors come in pairs:</b> a fill color and the text color made to sit on it. The "Aa" on a
          swatch is that text color. Use the two together, as a filled button or badge does.
        </p>
        <p>
          <b>Surfaces stack:</b> the page is base-100, a panel on the page is base-200, and base-300 is mostly
          for borders. Text is base-content; lighter text is the same color made partly see-through.
        </p>
        <p>
          <b>Status colors</b> (info, success, warning, error) carry meaning. Used as text or a dot on the
          page, they need enough contrast to read: 4.5:1 for text, 3:1 for a dot. In the light theme, success,
          warning and secondary are too light for that, and new values are being picked.
        </p>
      </Intro>
      <ThemeColumns>
        {(theme) => (
          <div className="grid gap-6">
            {groups.map((group) => (
              <div key={group.title}>
                <SectionTitle>{group.title}</SectionTitle>
                <ul className="grid gap-4" aria-label={group.title}>
                  {group.names.map((name) => (
                    <ColorRow
                      key={name}
                      name={name}
                      value={tokenValue(tokens, theme, name)}
                      content={colors.includes(contentPair(name)) ? contentPair(name) : null}
                    />
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </ThemeColumns>
    </>
  );
}

function TypeRow({ label, className, children }: { label: string; className?: string; children: ReactNode }) {
  const [ref, size] = useComputed<HTMLSpanElement>("fontSize");
  return (
    <li className="grid gap-1">
      <Code>
        {label}
        {size ? ` · ${size}` : ""}
      </Code>
      <span ref={ref} className={className}>
        {children}
      </span>
      <Note note={TEXT_SIZE_NOTES[label]} />
    </li>
  );
}

/** The first name in a CSS font-family list, without quotes. */
const firstFamily = (family: string) => family.split(",")[0].replace(/["']/g, "").trim();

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
  const [headingRef, headingFamily] = useComputed<HTMLHeadingElement>("fontFamily");
  const [bodyRef, bodyFamily] = useComputed<HTMLParagraphElement>("fontFamily");
  return (
    <>
      <Intro title="Type" titleRef={headingRef}>
        <p ref={bodyRef}>
          Headings (<Code>h1</Code>–<Code>h6</Code>) are in{" "}
          <b>{firstFamily(headingFamily) || "the heading font"}</b>; everything else is in{" "}
          <b>{firstFamily(bodyFamily) || "the body font"}</b>. Font names and sizes are measured in the page,
          so they're what the app renders today.
        </p>
        <p>
          <b>Use a real heading element</b> (<Code>h1</Code>–<Code>h6</Code>) for a heading, not a styled{" "}
          <Code>div</Code>, so screen readers can move between headings. Give it a text class below if its
          default size doesn't fit, as the header's page title does with <Code>text-lg</Code>.
        </p>
        <p>{HEADING_NOTE.detail}</p>
      </Intro>
      <ThemeColumns>
        {() => (
          <div className="grid gap-6">
            <div>
              <SectionTitle>Headings</SectionTitle>
              <ul className="grid gap-3" aria-label="Headings">
                {([1, 2, 3, 4, 5, 6] as const).map((level) => (
                  <HeadingRow key={level} level={level} />
                ))}
              </ul>
            </div>
            <div>
              <SectionTitle>Text sizes</SectionTitle>
              <ul className="grid gap-4" aria-label="Text sizes">
                <TypeRow label="body">The thermal analysis finished in 4 minutes.</TypeRow>
                {TEXT_SIZES.map((size) => (
                  <TypeRow key={size} label={size} className={size}>
                    The thermal analysis finished in 4 minutes.
                  </TypeRow>
                ))}
              </ul>
              <div className="mt-4">
                <Note note={OFF_SCALE_NOTE} />
              </div>
            </div>
            <div>
              <SectionTitle>Mono</SectionTitle>
              <p className="m-0 font-mono text-xs">JOB-4829 · v1.4 · S3_BUCKET</p>
              <Note
                note={{
                  use: "Mono (font-mono) is only for text someone might copy or compare character by character: IDs, versions, code, raw field names.",
                  detail: "Labels, statuses and numbers use the body font.",
                }}
              />
            </div>
          </div>
        )}
      </ThemeColumns>
    </>
  );
}

/** Multiples of Tailwind's --spacing step that the app uses (p-2, gap-3, ...). */
const SPACING_STEPS = [0.5, 1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10, 12] as const;

function SpacingRow({ step }: { step: number }) {
  const [ref, width] = useComputed<HTMLSpanElement>("width");
  const style: CSSProperties = { width: `calc(var(--spacing) * ${step})` };
  const common = SPACING_COMMON.has(step);
  return (
    <li className="flex items-center gap-3">
      <span className="w-28 shrink-0">
        <Code>
          {step}
          {width ? ` · ${width}` : ""}
        </Code>
      </span>
      <span ref={ref} className="h-3 bg-primary" style={style} aria-hidden />
      {common ? <span className="text-xs text-base-content/60">most used</span> : null}
    </li>
  );
}

/** How each DaisyUI shape token is drawn: the multiples are DaisyUI's own
 * (a field is 10 × --size-field tall, a checkbox 6 × --size-selector). */
const SHAPE_SAMPLES: { match: (name: string) => boolean; style: (name: string) => CSSProperties }[] = [
  {
    match: (name) => name.startsWith("--radius-"),
    style: (name) => ({ width: 40, height: 40, borderWidth: 1, borderRadius: `var(${name})` }),
  },
  {
    match: (name) => name === "--border",
    style: () => ({ width: 40, height: 40, borderStyle: "solid", borderWidth: "var(--border)" }),
  },
  {
    match: (name) => name === "--size-field",
    style: (name) => ({ width: 12, height: `calc(var(${name}) * 10)`, borderWidth: 1 }),
  },
  {
    match: (name) => name === "--size-selector",
    style: (name) => ({
      width: `calc(var(${name}) * 6)`,
      height: `calc(var(${name}) * 6)`,
      borderWidth: 1,
      borderRadius: "var(--radius-selector)",
    }),
  },
];

/** Real DaisyUI controls, so the shape tokens can be seen working together. */
function ShapeExamples() {
  return (
    <div className="flex flex-wrap items-center gap-3" role="group" aria-label="Shape tokens in use">
      <button type="button" className="btn btn-primary" tabIndex={-1}>
        Button
      </button>
      <input className="input w-36" placeholder="Input" aria-label="Example input" tabIndex={-1} readOnly />
      <input
        type="checkbox"
        className="checkbox"
        defaultChecked
        aria-label="Example checkbox"
        tabIndex={-1}
      />
      <input type="checkbox" className="toggle" defaultChecked aria-label="Example toggle" tabIndex={-1} />
      <span className="badge">Badge</span>
    </div>
  );
}

export function SpacingTokens({ tokens }: { tokens: ThemeTokens }) {
  const shape = tokenNames(tokens, (name) => !isColor(name));
  return (
    <>
      <Intro title="Spacing and shape">
        <p>{SPACING_NOTE.use}</p>
        <p>{SPACING_NOTE.detail}</p>
        <p>
          <b>Shape tokens</b> are DaisyUI's: they set the corner radius, size, border and shading of its
          components (<Code>btn</Code>, <Code>input</Code>, <Code>card</Code>, ...), so changing one here
          changes every component that reads it. Each row says which components.
        </p>
      </Intro>
      <ThemeColumns>
        {(theme) => (
          <div className="grid gap-6">
            <div>
              <SectionTitle>Spacing steps</SectionTitle>
              <ul className="grid gap-2" aria-label="Spacing steps">
                {SPACING_STEPS.map((step) => (
                  <SpacingRow key={step} step={step} />
                ))}
              </ul>
            </div>
            <div>
              <SectionTitle>In use</SectionTitle>
              <ShapeExamples />
            </div>
            <div>
              <SectionTitle>Shape tokens</SectionTitle>
              <ul className="grid gap-4" aria-label="Shape tokens">
                {shape.map((name) => {
                  const sample = SHAPE_SAMPLES.find((s) => s.match(name));
                  return (
                    <li key={name} className="flex items-start gap-3">
                      <span className="flex size-10 shrink-0 items-center justify-center" aria-hidden>
                        {sample ? (
                          <span
                            className="block border-base-content/40 bg-base-200"
                            style={sample.style(name)}
                          />
                        ) : null}
                      </span>
                      <span className="grid min-w-0 gap-1">
                        <span className="flex flex-wrap items-baseline gap-x-2">
                          <Code>{name}</Code>
                          <Code>{tokenValue(tokens, theme, name) ?? "not set in this theme"}</Code>
                        </span>
                        <Note note={SHAPE_NOTES[name]} />
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
          </div>
        )}
      </ThemeColumns>
    </>
  );
}
