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

/* The Storybook design token pages (PPLT-508): color, type and spacing. Color
 * shows each token's light and dark values side by side, to compare; type and
 * spacing don't change between themes, so they follow the toolbar's theme
 * switch instead. Theme tokens come from index.css
 * itself (themeTokens.ts); everything drawn uses the live CSS variables, and the
 * sizes shown are measured in the page, so nothing here can drift from the CSS.
 * tokenNotes.ts says what each token is for. */
import { useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Code, DocPage, DocSection, Panel } from "@/dev/storybook-docs/DocPage";
import { StatusPill } from "@/components/ui/StatusPill";
import {
  contentPair,
  isColor,
  isPairOf,
  markPair,
  textPair,
  tokenNames,
  tokenValue,
  type ThemeTokens,
} from "./themeTokens";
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
 * (it drops the quoted font name in index.css, PPLT-561), so each theme-scoped
 * swatch takes the page's font back from body. That keeps it the app's font
 * when it changes. */
const APP_FONT: CSSProperties = { fontFamily: "inherit" };

/** The CSS properties the pages measure: each reads as a string. */
type MeasuredProperty = "backgroundColor" | "color" | "fontSize" | "fontFamily" | "width";

/** A computed style of the element, read after render (it's empty in jsdom).
 * A layout effect runs after React sets refs; it reads nothing when the caller
 * didn't render the element (a color with no -text or -mark). */
function useComputed<T extends HTMLElement>(property: MeasuredProperty) {
  const ref = useRef<T>(null);
  const [value, setValue] = useState("");
  useLayoutEffect(() => {
    const measure = () => ref.current && setValue(getComputedStyle(ref.current)[property]);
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

/** The hex an element's background (or text) color renders as, for comparing with Figma. */
function useRenderedHex<T extends HTMLElement>(property: "backgroundColor" | "color" = "backgroundColor") {
  const [ref, color] = useComputed<T>(property);
  return [ref, color ? toHex(color) : ""] as const;
}

/** A token's name or value, as plain mono text. */
const Mono = ({ children }: { children: ReactNode }) => (
  <code className="font-mono text-xs text-content-muted">{children}</code>
);

/** What a token is for, in plain text under its name. */
function Note({ note }: { note: TokenNote | undefined }) {
  const shown = note ?? MISSING_NOTE;
  return (
    <span className={`grid gap-0.5 ${note ? "" : "text-warning-text"}`}>
      <span className="text-sm">{shown.use}</span>
      {shown.detail ? <span className="text-xs text-content-subtle">{shown.detail}</span> : null}
    </span>
  );
}

const SURFACES = [
  "--color-base-100",
  "--color-base-200",
  "--color-base-300",
  "--color-base-content",
  "--color-content-muted",
  "--color-content-subtle",
];

/** The see-through lines, fills and tints, shown in their own group. */
const isLineOrFill = (name: string) => /^--color-(line|fill-|tint-|overlay)/.test(name);

/** One theme's value of a color: its swatch, scoped to that theme, with its
 * -content text on it when it has one, and its -text color as text and its
 * -mark color as a dot on the page when it has them; its value as index.css
 * writes it; and each one's hex as rendered, to compare with Figma. */
function Swatch({
  theme,
  name,
  value,
  content,
  text,
  mark,
}: {
  theme: string;
  name: string;
  value: string | undefined;
  content: string | null;
  text: string | null;
  mark: string | null;
}) {
  const [swatch, hex] = useRenderedHex<HTMLSpanElement>();
  const [textRef, textHex] = useRenderedHex<HTMLSpanElement>("color");
  const [markRef, markHex] = useRenderedHex<HTMLSpanElement>();
  return (
    <div className="grid min-w-0 gap-1.5" aria-label={`${theme}: ${value ?? "not set"}`} role="group">
      <span
        data-theme={theme}
        style={APP_FONT}
        className="flex h-14 items-center justify-center rounded-field border border-base-content/25 bg-base-100"
      >
        <span
          ref={swatch}
          className="flex size-full items-center justify-center rounded-field text-sm font-semibold"
          style={{ background: `var(${name})`, color: content ? `var(${content})` : undefined }}
          aria-hidden
        >
          {content ? "Aa" : null}
        </span>
        {text ? (
          <span
            ref={textRef}
            className="flex h-full shrink-0 items-center pl-3 text-sm font-semibold"
            style={{ color: `var(${text})` }}
            aria-hidden
          >
            Aa
          </span>
        ) : null}
        {mark ? (
          <span className="flex h-full shrink-0 items-center px-3" aria-hidden>
            <span ref={markRef} className="size-2 rounded-full" style={{ background: `var(${mark})` }} />
          </span>
        ) : null}
      </span>
      <span className="grid gap-0.5">
        <span className="text-[10px] tracking-wide text-content-muted uppercase">{theme}</span>
        {/* Skipped when index.css already writes the hex */}
        {hex && hex !== value?.toLowerCase() ? <Mono>{hex}</Mono> : null}
        {textHex ? <Mono>text {textHex}</Mono> : null}
        {/* The mark is an alias of -text today, so its hex shows only once they differ */}
        {markHex && markHex !== textHex ? <Mono>mark {markHex}</Mono> : null}
        <span className={`break-all ${value ? "" : "text-warning-text"}`}>
          <Mono>{value ?? "not set in this theme"}</Mono>
        </span>
      </span>
    </div>
  );
}

/** One color token: what it's for, then its light and dark values side by side. */
function ColorRow({
  name,
  tokens,
  content,
  text,
  mark,
}: {
  name: string;
  tokens: ThemeTokens;
  content: string | null;
  text: string | null;
  mark: string | null;
}) {
  const nameId = useId();
  // The group sits inside the li, so the list keeps its items; it's named by the token
  return (
    <li className="p-4">
      <div
        role="group"
        aria-labelledby={nameId}
        className="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]"
      >
        <div className="grid content-start gap-1.5">
          <span className="flex flex-wrap items-center gap-2">
            <span id={nameId} className="font-mono text-sm font-semibold">
              {name.replace("--color-", "")}
            </span>
            {content ? <Mono>+ {content.replace("--color-", "")}</Mono> : null}
            {text ? <Mono>+ {text.replace("--color-", "")}</Mono> : null}
            {mark ? <Mono>+ {mark.replace("--color-", "")}</Mono> : null}
          </span>
          <Note note={COLOR_NOTES[name]} />
        </div>
        <div className="grid grid-cols-2 gap-3">
          {THEMES.map((theme) => (
            <Swatch
              key={theme}
              theme={theme}
              name={name}
              value={tokenValue(tokens, theme, name)}
              content={content}
              text={text}
              mark={mark}
            />
          ))}
        </div>
      </div>
    </li>
  );
}

export function ColorTokens({ tokens }: { tokens: ThemeTokens }) {
  const colors = tokenNames(tokens, isColor);
  // A -content, -text or -mark color is shown on its base color's row, not as its own
  const rows = colors.filter((name) => !isPairOf(colors, name));
  const groups = [
    { title: "Surfaces and text", names: rows.filter((name) => SURFACES.includes(name)) },
    { title: "Lines, fills and tints", names: rows.filter(isLineOrFill) },
    {
      title: "Brand and status",
      names: rows.filter((name) => !SURFACES.includes(name) && !isLineOrFill(name)),
    },
  ];
  return (
    <DocPage
      wide
      title="Color"
      lead={
        <>
          <p>
            Both themes have the same colors under the same names; each row shows a color's light and dark
            values side by side. In code, use the color's class, such as <Code>bg-base-200</Code> or{" "}
            <Code>text-error</Code>, never its value, so it changes with the theme.
          </p>
        </>
      }
    >
      <ul className="m-0 grid list-none gap-3 p-0 md:grid-cols-3">
        <Rule title="Pairs">
          A fill and the text color made for it, shown as "Aa" on the swatch. Use the two together, as a
          filled button or badge does. The "Aa" beside it is the color's -text, for the color as text on the
          page: links, outline and soft buttons. The dot after it is the color's -mark, for a status dot or
          progress bar.
        </Rule>
        <Rule title="Surfaces stack">
          The page is base-100, a panel on it base-200, and base-300 is mostly for borders. Text is
          base-content, content-muted for body text, or content-subtle for labels and hints. Borders, fills
          and tints are line, fill-hover, fill-selected or a tone's tint. Never an opacity of your own.
        </Rule>
        <Rule title="Status colors carry meaning">
          As text they need 4.5:1 contrast, as a dot or bar 3:1. For text, use the color's -text, such as{" "}
          <Code>text-success-text</Code>; for a dot or bar, its -mark, such as <Code>bg-success-mark</Code>.
          Both pass on every surface in both themes.
        </Rule>
      </ul>
      {groups.map((group) => (
        <DocSection key={group.title} title={group.title}>
          <Panel label={group.title}>
            {group.names.map((name) => (
              <ColorRow
                key={name}
                name={name}
                tokens={tokens}
                content={colors.includes(contentPair(name)) ? contentPair(name) : null}
                text={colors.includes(textPair(name)) ? textPair(name) : null}
                mark={colors.includes(markPair(name)) ? markPair(name) : null}
              />
            ))}
          </Panel>
        </DocSection>
      ))}
    </DocPage>
  );
}

/** One short rule for reading a page, as a card. */
function Rule({ title, children }: { title: string; children: ReactNode }) {
  return (
    <li className="grid content-start gap-1 rounded-box border border-base-content/10 bg-base-200/50 p-4">
      <span className="text-sm font-semibold">{title}</span>
      <span className="text-sm text-content-muted">{children}</span>
    </li>
  );
}

/** A size label and its measured value, as "text-sm · 14px". */
function SizeLabel({ label, size }: { label: string; size: string }) {
  return (
    <Mono>
      {label}
      {size ? ` · ${size}` : ""}
    </Mono>
  );
}

function TypeRow({ label, className, children }: { label: string; className?: string; children: ReactNode }) {
  const [ref, size] = useComputed<HTMLSpanElement>("fontSize");
  return (
    <li className="grid gap-3 p-4 md:grid-cols-[9rem_minmax(0,1fr)_minmax(0,1fr)] md:items-baseline">
      <SizeLabel label={label} size={size} />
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
    <li className="grid gap-2 p-4 md:grid-cols-[9rem_minmax(0,1fr)] md:items-baseline">
      <SizeLabel label={Tag} size={size} />
      {/* role="presentation": a sample, not part of the page's outline */}
      <Tag ref={ref} role="presentation" className="m-0">
        Jobs Console
      </Tag>
    </li>
  );
}

/** A font family, shown in itself, with what it's for. */
function FontCard({
  name,
  sample,
  use,
  mono = false,
}: {
  name: string;
  sample: string;
  use: string;
  mono?: boolean;
}) {
  return (
    <li className="grid content-start gap-3 rounded-box border border-base-content/10 p-5">
      <span className={`text-4xl leading-none ${mono ? "font-mono" : ""}`} aria-hidden>
        {sample}
      </span>
      <span className="grid gap-0.5">
        <span className="text-sm font-semibold">{name}</span>
        <span className="text-sm text-content-muted">{use}</span>
      </span>
    </li>
  );
}

/** Tailwind's text sizes the app uses. */
const TEXT_SIZES = ["text-xs", "text-sm", "text-base", "text-lg", "text-xl", "text-2xl"] as const;

export function TypeTokens() {
  const [headingRef, headingFamily] = useComputed<HTMLHeadingElement>("fontFamily");
  const [bodyRef, bodyFamily] = useComputed<HTMLSpanElement>("fontFamily");
  const heading = firstFamily(headingFamily) || "the heading font";
  const body = firstFamily(bodyFamily) || "the body font";
  return (
    <DocPage
      wide
      title="Type"
      titleRef={headingRef}
      lead={
        <>
          <p>
            Headings (<Code>h1</Code>–<Code>h6</Code>) are in <b>{heading}</b>; everything else is in{" "}
            <b ref={bodyRef}>{body}</b>. Font names and sizes are measured in the page, so they're what the
            app renders today.
          </p>
          <p>
            <b>Use a real heading element</b> (<Code>h1</Code>–<Code>h6</Code>) for a heading, not a styled{" "}
            <Code>div</Code>, so screen readers can move between headings. Give it a text class below if its
            default size doesn't fit, as the header's page title does with <Code>text-lg</Code>.
          </p>
          <p>{HEADING_NOTE.detail}</p>
        </>
      }
    >
      <DocSection title="Fonts">
        <ul className="m-0 grid list-none gap-3 p-0 md:grid-cols-3">
          <FontCard name={heading} sample="Ag" use="Headings, h1 to h6." />
          <FontCard name={body} sample="Ag" use="Everything else: body text, labels, statuses, numbers." />
          <FontCard
            name="Mono (font-mono)"
            sample="0O"
            mono
            use="Only for text someone might copy or compare character by character: IDs, versions, code, raw field names."
          />
        </ul>
        <p className="m-0 font-mono text-xs text-content-muted">JOB-4829 · v1.4 · S3_BUCKET</p>
      </DocSection>
      <DocSection title="Headings">
        <Panel label="Headings">
          {([1, 2, 3, 4, 5, 6] as const).map((level) => (
            <HeadingRow key={level} level={level} />
          ))}
        </Panel>
      </DocSection>
      <DocSection title="Text sizes">
        <Panel label="Text sizes">
          <TypeRow label="body">The thermal analysis finished in 4 minutes.</TypeRow>
          {TEXT_SIZES.map((size) => (
            <TypeRow key={size} label={size} className={size}>
              The thermal analysis finished in 4 minutes.
            </TypeRow>
          ))}
        </Panel>
        <Note note={OFF_SCALE_NOTE} />
      </DocSection>
    </DocPage>
  );
}

/** Multiples of Tailwind's --spacing step that the app uses (p-2, gap-3, ...). */
const SPACING_STEPS = [0.5, 1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10, 12] as const;

function SpacingRow({ step }: { step: number }) {
  const [ref, width] = useComputed<HTMLSpanElement>("width");
  const style: CSSProperties = { width: `calc(var(--spacing) * ${step})` };
  const common = SPACING_COMMON.has(step);
  return (
    <li className="flex items-center gap-4 px-4 py-2.5">
      <span className="w-28 shrink-0">
        <SizeLabel label={String(step)} size={width} />
      </span>
      <span ref={ref} className="h-4 rounded-sm bg-primary" style={style} aria-hidden />
      {common ? <StatusPill label="Most used" tone="info" /> : null}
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
    <DocPage
      wide
      title="Spacing and shape"
      lead={
        <>
          <p>{SPACING_NOTE.use}</p>
          <p>{SPACING_NOTE.detail}</p>
        </>
      }
    >
      <div className="grid gap-10 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <DocSection title="Spacing steps">
          <Panel label="Spacing steps">
            {SPACING_STEPS.map((step) => (
              <SpacingRow key={step} step={step} />
            ))}
          </Panel>
        </DocSection>
        <div className="grid content-start gap-10">
          <DocSection title="In use">
            <div className="rounded-box border border-base-content/10 p-5">
              <ShapeExamples />
            </div>
          </DocSection>
          <DocSection title="Shape tokens">
            <p className="m-0 text-sm text-content-muted">
              These are DaisyUI's: they set the corner radius, size, border and shading of its components (
              <Code>btn</Code>, <Code>input</Code>, <Code>card</Code>, ...), so changing one changes every
              component that reads it. Each row says which, with its light and dark values.
            </p>
            <Panel label="Shape tokens">
              {shape.map((name) => {
                const sample = SHAPE_SAMPLES.find((s) => s.match(name));
                return (
                  <li key={name} className="flex items-start gap-4 p-4">
                    <span className="flex size-10 shrink-0 items-center justify-center" aria-hidden>
                      {sample ? (
                        <span
                          className="block border-base-content/40 bg-base-200"
                          style={sample.style(name)}
                        />
                      ) : null}
                    </span>
                    <span className="grid min-w-0 gap-1.5">
                      <span className="font-mono text-sm font-semibold">{name}</span>
                      <Note note={SHAPE_NOTES[name]} />
                      <span className="flex flex-wrap gap-x-4 gap-y-1">
                        {THEMES.map((theme) => {
                          const value = tokenValue(tokens, theme, name);
                          return (
                            <span key={theme} className={value ? "" : "text-warning-text"}>
                              <span className="text-[10px] tracking-wide text-content-muted uppercase">
                                {theme}{" "}
                              </span>
                              <Mono>{value ?? "not set in this theme"}</Mono>
                            </span>
                          );
                        })}
                      </span>
                    </span>
                  </li>
                );
              })}
            </Panel>
          </DocSection>
        </div>
      </div>
    </DocPage>
  );
}
