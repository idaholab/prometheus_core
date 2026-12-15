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

import { useEffect, useId, useRef, type CSSProperties } from "react";
import { Check } from "lucide-react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { ColorField } from "@/components/ui/ColorField";
import { ListCard } from "@/components/ui/ListCard";
import { SectionLabel } from "@/components/ui/SectionLabel";
import { SegmentedChoice, type SegmentedChoiceOption } from "@/components/ui/SegmentedChoice";
import { Toggle } from "@/components/ui/Toggle";
import { StepBar } from "@/features/jobs";
import { readableTextOn, THEME_COLOR_NAMES, themeTextColors } from "./contrast";
import { FIXABLE_NAMES } from "./appColorPairs";
import { problemMessage, type ThemeProblem } from "./themeCheck";
import { isLocked, STATUS_TONES, workedOutColors } from "./themeColors";
import type {
  StatusTone,
  ThemeColors,
  ThemeMode,
  ThemePreset,
  ThemePreviewJob,
  ThemeStatusColors,
} from "./themeTypes";

const MODES: SegmentedChoiceOption<ThemeMode>[] = [
  { value: "dark", label: "Dark" },
  { value: "light", label: "Light" },
];

/** The contrast warning's id, so a turned-away Save can move focus to it. */
export const THEME_CONTRAST_WARNING_ID = "branding-theme-contrast";

/* Help under Secondary and Accent. G′.6 only has Primary's, so these follow its pattern. */
export const SECONDARY_HELP = "Secondary buttons and highlights. Text on it is set for you.";
export const ACCENT_HELP = "Small touches, like the icon beside a heading.";

/** Says what the preview is for: until the server keeps a theme, the preview is all that changes. */
export const THEME_APPLIES_NOTE = "The preview shows how saved colors will look across this project.";

/**
 * Tops both Branding tabs until the branding API (PPLT-623..628) stores
 * saves, so a demo doesn't promise more than it keeps: saves are kept in
 * this browser (lib/brandingStorage), not shared yet, and not at all where
 * the browser blocks site storage (a private window, say).
 */
export const BRANDING_NOT_STORED_NOTE =
  "Saved branding is kept in this browser only, where it allows site storage. Other people and devices see it once the server can store it.";

/**
 * The color check's two results. Both name it, so "Passes color check" on a
 * status color points somewhere: this line, or the warning's title.
 */
export const COLOR_CHECK_PASSED = "Color check passed. Every color meets WCAG AA in light and dark.";
export const COLOR_CHECK_FAILED = "Color check failed";

/** The four status tones, in Figma's order. */
const STATUS_ORDER: readonly StatusTone[] = ["success", "warning", "error", "info"];

/** Under a locked status color: the app picks it so it passes the color check. */
export const STATUS_LOCKED_NOTE = "Passes color check";

/**
 * Under a locked status color when a surface stops every color of its hue:
 * names that surface. With one such surface the color is worked out for the
 * others; with more, the tone keeps its own color. Either way it keeps its hue.
 */
export const STATUS_BLOCKED_NOTE = "Fails color check: {surface}";

/** What each status's lock switch is called. */
const STATUS_LOCK_LABELS: Record<StatusTone, string> = {
  info: "Set Info myself",
  success: "Set Success myself",
  warning: "Set Warning myself",
  error: "Set Error myself",
};

/** When no color of the hue passes, so there's nothing to suggest. */
export const NO_SUGGESTION_NOTE = "No color of this hue passes here. Pick another, or reset to the preset.";

/**
 * The project's colors as the app's theme variables, set on the preview so
 * the shared Button, ListCard and StepBar inside it paint in them. These are
 * the project's data, not app styling. Text on each color is black or white,
 * whichever reads better, as "Text on it is set for you" says, and the three
 * surfaces share one, as base-content is shared in the app. Each tone's text
 * and mark colors are the ones the contrast check tested (themeColors.ts),
 * so the preview shows exactly what was checked.
 */
function previewStyle(colors: ThemeColors, mode: ThemeMode, status?: ThemeStatusColors): CSSProperties {
  const text = themeTextColors(colors);
  const worked = workedOutColors(colors, mode, status);
  const brandText = worked.ink;
  const statusVars = Object.fromEntries(
    STATUS_TONES.flatMap((tone) => [
      [`--color-${tone}`, worked.tone[tone]],
      [`--color-${tone}-content`, readableTextOn(worked.tone[tone])],
      [`--color-${tone}-ink`, worked.ink[tone]],
      [`--color-${tone}-mark`, worked.ink[tone]],
    ]),
  );
  return {
    ...statusVars,
    "--color-base-100": colors.page,
    "--color-base-200": colors.panels,
    "--color-base-300": colors.lines,
    "--color-base-content": text.page,
    "--color-primary": colors.primary,
    "--color-primary-content": text.primary,
    "--color-primary-ink": brandText.primary,
    "--color-primary-mark": brandText.primary,
    "--color-secondary": colors.secondary,
    "--color-secondary-content": text.secondary,
    "--color-secondary-ink": brandText.secondary,
    "--color-secondary-mark": brandText.secondary,
    "--color-accent": colors.accent,
    "--color-accent-content": text.accent,
  } as CSSProperties;
}

export interface ThemeEditorProps {
  /** The preset chips, each with its color dots. */
  presets: ThemePreset[];
  /** The selected preset's value. */
  preset: string;
  onPresetChange: (preset: string) => void;
  /** Which set of colors is shown and edited. */
  mode: ThemeMode;
  onModeChange: (mode: ThemeMode) => void;
  /** The colors for `mode`. */
  colors: ThemeColors;
  onColorChange: (key: keyof ThemeColors, value: string) => void;
  /** Linked: Panels and Lines step from Page, so only Page can be set. */
  linked: boolean;
  onLinkedChange: (linked: boolean) => void;
  /** The status colors unlocked and set in `mode`. A tone that isn't here is locked. */
  status?: ThemeStatusColors;
  /** Locks a status color (back to the worked-out one) or unlocks it to set by hand. */
  onStatusLockChange?: (tone: StatusTone, locked: boolean) => void;
  onStatusChange?: (tone: StatusTone, value: string) => void;
  /**
   * The contrast check's problems, one per color to change, grouping the
   * pairs it fails, each with a suggested color when one works. Empty or left
   * out when every pair passes. Each becomes a line in the warning.
   */
  problems?: ThemeProblem[];
  onApplySuggestion?: (problem: ThemeProblem) => void;
  /** The sample job in the preview. */
  previewJob: ThemePreviewJob;
  /** "Reset to preset" beside the contrast warning: back to colors that pass. */
  onResetToPreset: () => void;
  /** The contrast warning's id, so a turned-away Save can move focus to it. */
  warningId?: string;
  /**
   * Draw the preset row. Off for a page that has its own (Org settings'
   * Default theme card, whose Custom… chip opens this editor).
   */
  showPresets?: boolean;
}

export interface ThemeCardProps extends ThemeEditorProps {
  /** The section's id, for the On this page list. */
  id?: string;
  onUseOrgTheme: () => void;
}

/**
 * The color editor (Figma G′.6's Theme card, and F′.4's "Custom…", which
 * opens the same editor for the org default): the preset row, the Dark |
 * Light switch, the brand and surface colors, the status colors (locked to
 * the worked-out color, each with a switch to set it by hand), a preview in
 * the theme's colors, the contrast warning with a suggested color for each
 * problem and "Reset to preset", and a line on when a saved theme applies. Props only: the page holds the
 * theme (useThemeDraft) and decides what each control does. It has no card
 * of its own, so a page puts it in its own.
 */
export function ThemeEditor({
  presets,
  preset,
  onPresetChange,
  mode,
  onModeChange,
  colors,
  onColorChange,
  linked,
  onLinkedChange,
  status = {},
  onStatusLockChange,
  onStatusChange,
  problems = [],
  onApplySuggestion,
  previewJob,
  onResetToPreset,
  warningId = THEME_CONTRAST_WARNING_ID,
  showPresets = true,
}: ThemeEditorProps) {
  const modeName = mode === "dark" ? "dark" : "light";
  // Applying a suggestion removes the button that was clicked (its problem
  // is fixed), so focus moves to what's there after: the warning while
  // problems remain, or the pass line once none do. Otherwise a keyboard or
  // screen reader user is left on nothing.
  const warningRef = useRef<HTMLDivElement>(null);
  const passRef = useRef<HTMLParagraphElement>(null);
  const applied = useRef(false);
  useEffect(() => {
    if (!applied.current) return;
    applied.current = false;
    (warningRef.current ?? passRef.current)?.focus();
  });
  const applySuggestion = (problem: ThemeProblem) => {
    applied.current = true;
    onApplySuggestion?.(problem);
  };

  return (
    <>
      {showPresets && (
        <div className="flex flex-col gap-2">
          <p className="m-0 text-[13px] leading-[17px] font-medium text-base-content">Preset</p>
          <SegmentedChoice label="Preset" options={presets} value={preset} onChange={onPresetChange} />
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <p className="m-0 text-[13px] leading-[17px] font-medium text-base-content">Colors for</p>
        <SegmentedChoice
          label="Colors for"
          variant="segmented"
          options={MODES}
          value={mode}
          onChange={onModeChange}
        />
        <p className="m-0 text-xs leading-4 text-content-subtle">Light and dark each get their own set.</p>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-2.5">
          <SectionLabel as="h3">Brand</SectionLabel>
          <ColorField
            label="Primary"
            value={colors.primary}
            onChange={(value) => onColorChange("primary", value)}
            description="Buttons, links, selection. Text on it is set for you."
          />
          <ColorField
            label="Secondary"
            value={colors.secondary}
            onChange={(value) => onColorChange("secondary", value)}
            description={SECONDARY_HELP}
          />
          <ColorField
            label="Accent"
            value={colors.accent}
            onChange={(value) => onColorChange("accent", value)}
            description={ACCENT_HELP}
          />
        </div>

        <div className="flex min-w-0 flex-col gap-2.5">
          <SectionLabel as="h3">Surface</SectionLabel>
          <div className="flex items-center justify-between gap-2">
            <h4 className="m-0 text-[13px] leading-[17px] font-medium text-base-content">Base colors</h4>
            <Toggle
              label="Linked"
              checked={linked}
              onChange={(event) => onLinkedChange(event.target.checked)}
            />
          </div>
          <div className="flex gap-1.5">
            <ColorField
              layout="tile"
              label="Page"
              value={colors.page}
              onChange={(value) => onColorChange("page", value)}
            />
            <ColorField
              layout="tile"
              label="Panels"
              value={colors.panels}
              onChange={(value) => onColorChange("panels", value)}
              disabled={linked}
            />
            <ColorField
              layout="tile"
              label="Lines"
              value={colors.lines}
              onChange={(value) => onColorChange("lines", value)}
              disabled={linked}
            />
          </div>
          <p className="m-0 text-[11px] leading-3.5 text-content-subtle">
            Linked: set Page, and the panel and border shades step from it. Turn off Linked to set all three.
            Text color is always worked out for you.
          </p>
          <StatusColors
            colors={colors}
            mode={mode}
            status={status}
            onLockChange={onStatusLockChange}
            onChange={onStatusChange}
          />
        </div>
      </div>

      <div className="flex flex-col gap-2.5">
        <SectionLabel as="h3">Preview</SectionLabel>
        {/* A picture of the theme, so it's one image to assistive tech, and
            the sample card and buttons inside are inert: they look like the
            real thing but aren't controls. */}
        <div
          role="img"
          aria-label={`Preview of the ${modeName} colors: a job card and the Primary, Secondary and Outline buttons`}
        >
          <div
            inert
            data-theme={mode}
            style={previewStyle(colors, mode, status)}
            className="flex flex-col gap-3 rounded-lg border border-base-300 bg-base-100 p-4 sm:flex-row sm:items-center"
          >
            <div className="min-w-0 flex-1">
              <ListCard itemId={previewJob.id} title={previewJob.title} selected onSelect={() => {}}>
                <StepBar segments={previewJob.segments} />
              </ListCard>
            </div>
            <div className="flex shrink-0 flex-col gap-2 sm:w-30">
              <Button label="Primary" variant="primary" size="sm" wide />
              <Button label="Secondary" variant="secondary" size="sm" wide />
              <Button label="Outline" outline subtle size="sm" wide />
            </div>
          </div>
        </div>
        {/* It appears after an edit, so it's announced (Alert's default for a warning) */}
        {problems.length > 0 ? (
          // Focusable from script only, so a turned-away Save can land on it
          <div
            ref={warningRef}
            id={warningId}
            tabIndex={-1}
            className="rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-mark"
          >
            <Alert
              tone="warning"
              title={COLOR_CHECK_FAILED}
              action={{ label: "Reset to preset", onClick: onResetToPreset }}
            >
              <ul className="m-0 flex list-none flex-col gap-2 p-0">
                {problems.map((problem) => (
                  <li key={`${problem.mode}-${problem.color}`} className="flex flex-col items-start gap-1.5">
                    <p className="m-0">{problemMessage(problem, mode)}</p>
                    {problem.suggestion ? (
                      <Button
                        label={`Use ${problem.suggestion} for ${FIXABLE_NAMES[problem.color]}`}
                        size="sm"
                        soft
                        onClick={() => applySuggestion(problem)}
                        icon={
                          <span
                            aria-hidden="true"
                            className="block size-3 rounded-sm border border-line-strong"
                            style={{ backgroundColor: problem.suggestion }}
                          />
                        }
                      />
                    ) : (
                      <p className="m-0 text-xs leading-4 text-content-muted">{NO_SUGGESTION_NOTE}</p>
                    )}
                  </li>
                ))}
              </ul>
            </Alert>
          </div>
        ) : (
          // Focusable from script only, so applying the last suggestion can land here
          <p
            ref={passRef}
            tabIndex={-1}
            className="m-0 flex items-center gap-2 rounded text-xs leading-4 text-base-content focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-mark"
          >
            <Check size={14} aria-hidden="true" className="shrink-0 text-success-ink" />
            {COLOR_CHECK_PASSED}
          </p>
        )}
      </div>

      <p className="m-0 text-xs leading-4 text-content-subtle">{THEME_APPLIES_NOTE}</p>
    </>
  );
}

interface StatusColorsProps {
  colors: ThemeColors;
  mode: ThemeMode;
  status: ThemeStatusColors;
  onLockChange?: (tone: StatusTone, locked: boolean) => void;
  onChange?: (tone: StatusTone, value: string) => void;
}

/**
 * The status colors (success, warning, error, info). Each is locked by
 * default and worked out for the theme's surfaces, so it reads and keeps its
 * meaning. When one surface stops every color of its hue, it is worked out
 * for the other surfaces and names that one; when more than one stops it, it
 * keeps its own color. Its switch unlocks it to set by hand, and the contrast
 * check then covers it like any other color.
 */
function StatusColors({ colors, mode, status, onLockChange, onChange }: StatusColorsProps) {
  const worked = workedOutColors(colors, mode, status);
  const headingId = useId();
  return (
    <div className="mt-1 flex flex-col gap-2">
      <div className="flex flex-col gap-0.5">
        <h4 id={headingId} className="m-0 text-[13px] leading-[17px] font-medium text-base-content">
          Status colors
        </h4>
        <p className="m-0 text-[11px] leading-3.5 text-content-subtle">
          Picked for you to keep their meaning and pass the color check where possible. Set one yourself if
          you need to.
        </p>
      </div>
      <ul aria-labelledby={headingId} className="m-0 flex list-none flex-col gap-2 p-0">
        {STATUS_ORDER.map((tone) => {
          const locked = isLocked(status, tone);
          return (
            <li key={tone} className="flex flex-col gap-1.5">
              {locked ? (
                <div className="flex items-center gap-2">
                  <span
                    aria-hidden="true"
                    className="size-6 shrink-0 rounded border border-line-strong"
                    style={{ backgroundColor: worked.ink[tone] }}
                  />
                  <div className="flex min-w-0 flex-col">
                    <span className="text-[13px] leading-[17px] text-base-content">
                      {FIXABLE_NAMES[tone]}
                    </span>
                    {/* The note is its own column, so a long one wraps under itself, not under the hex */}
                    <span className="flex gap-1">
                      <span className="shrink-0 text-[11px] leading-4 text-content-subtle">
                        {/* Sized itself: index.css gives every span 14px, so it wouldn't inherit 11px */}
                        <span className="font-mono text-[11px] leading-4">{worked.ink[tone]}</span> ·
                      </span>
                      {worked.blockedBy[tone] ? (
                        <span className="min-w-0 text-[11px] leading-4 text-error-ink">
                          {STATUS_BLOCKED_NOTE.replaceAll(
                            "{surface}",
                            THEME_COLOR_NAMES[worked.blockedBy[tone]],
                          )}
                        </span>
                      ) : (
                        <span className="min-w-0 text-[11px] leading-4 text-content-subtle">
                          {STATUS_LOCKED_NOTE}
                        </span>
                      )}
                    </span>
                  </div>
                </div>
              ) : (
                <ColorField
                  label={FIXABLE_NAMES[tone]}
                  value={status[tone]!}
                  onChange={(value) => onChange?.(tone, value)}
                />
              )}
              <Toggle
                label={STATUS_LOCK_LABELS[tone]}
                checked={!locked}
                onChange={(event) => onLockChange?.(tone, !event.target.checked)}
                disabled={!onLockChange}
              />
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/**
 * Project settings' Theme card (Figma G′.6): the color editor in a settings
 * card, then "Use the org theme". Props only: the page holds the theme.
 */
export function ThemeCard({ id, onUseOrgTheme, ...editor }: ThemeCardProps) {
  const titleId = useId();
  return (
    <section
      id={id}
      aria-labelledby={titleId}
      className="flex flex-col gap-[18px] rounded-xl border border-line bg-base-200 p-5"
    >
      <div className="flex flex-col gap-1">
        <h2 id={titleId} className="m-0 text-base leading-5 font-semibold text-base-content">
          Theme
        </h2>
        <p className="m-0 text-xs leading-4 text-content-muted">
          The colors for this project. It starts from the org theme; pick a preset or set your own. People
          still choose System, Light or Dark for themselves.
        </p>
      </div>
      <ThemeEditor {...editor} />
      {/* A quiet per-item action, so a small ghost Button (settings-page pattern) */}
      <Button
        label="Use the org theme"
        variant="ghost"
        size="xs"
        onClick={onUseOrgTheme}
        className="self-start"
      />
    </section>
  );
}
