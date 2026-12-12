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

import { useId, type CSSProperties } from "react";
import { Check } from "lucide-react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { ColorField } from "@/components/ui/ColorField";
import { ListCard } from "@/components/ui/ListCard";
import { SectionLabel } from "@/components/ui/SectionLabel";
import { SegmentedChoice, type SegmentedChoiceOption } from "@/components/ui/SegmentedChoice";
import { Toggle } from "@/components/ui/Toggle";
import { StepBar } from "@/features/jobs";
import { brandTextColors, themeTextColors } from "./contrast";
import type { ThemeColors, ThemeMode, ThemePreset, ThemePreviewJob } from "./themeTypes";

const MODES: SegmentedChoiceOption<ThemeMode>[] = [
  { value: "dark", label: "Dark" },
  { value: "light", label: "Light" },
];

/** The contrast warning's id, so a turned-away Save can move focus to it. */
export const THEME_CONTRAST_WARNING_ID = "branding-theme-contrast";

/* Help under Secondary and Accent. G′.6 only has Primary's, so these follow its pattern. */
export const SECONDARY_HELP = "Second buttons and highlights. Text on it is set for you.";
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

/** The four status tones, in Figma's order. Their -mark colors pass 3:1 on the card. */
const STATUS_DOTS = ["bg-success-mark", "bg-warning-mark", "bg-error-mark", "bg-info-mark"];

/**
 * The project's colors as the app's theme variables, set on the preview so
 * the shared Button, ListCard and StepBar inside it paint in them. These are
 * the project's data, not app styling. Text on each color is black or white,
 * whichever reads better, as "Text on it is set for you" says, and the three
 * surfaces share one, as base-content is shared in the app. Primary and
 * Secondary as text (links, the selected card's title) are worked out from
 * the brand colors so they read on Page and Panels, as the app's -text
 * colors do (contrast.ts).
 */
function previewStyle(colors: ThemeColors, mode: ThemeMode): CSSProperties {
  const text = themeTextColors(colors);
  const brandText = brandTextColors(colors, mode);
  return {
    "--color-base-100": colors.page,
    "--color-base-200": colors.panels,
    "--color-base-300": colors.lines,
    "--color-base-content": text.page,
    "--color-primary": colors.primary,
    "--color-primary-content": text.primary,
    "--color-primary-text": brandText.primary,
    "--color-primary-mark": brandText.primary,
    "--color-secondary": colors.secondary,
    "--color-secondary-content": text.secondary,
    "--color-secondary-text": brandText.secondary,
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
  /** The sample job in the preview. */
  previewJob: ThemePreviewJob;
  /**
   * One line per text-on-color pair that fails WCAG AA, naming the color and
   * the ratio. Empty or left out when everything passes.
   */
  contrastProblems?: string[];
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
 * Light switch, the brand and surface colors, the fixed status colors, a
 * preview in the theme's colors, the contrast result with "Reset to preset",
 * and a line on when a saved theme applies. Props only: the page holds the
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
  previewJob,
  contrastProblems = [],
  onResetToPreset,
  warningId = THEME_CONTRAST_WARNING_ID,
  showPresets = true,
}: ThemeEditorProps) {
  const modeName = mode === "dark" ? "dark" : "light";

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
            Linked: set Page and the panel and border shades step from it. Turn off Linked to set all three.
            Text color is always worked out for you.
          </p>
          <div className="mt-1 flex flex-col gap-1.5">
            <div className="flex items-center gap-1.5">
              <span aria-hidden="true" className="flex gap-1.5" data-testid="status-dots">
                {STATUS_DOTS.map((dot) => (
                  <span key={dot} className={`size-3 rounded-full ${dot}`} />
                ))}
              </span>
              <p className="m-0 text-xs leading-4 text-base-content">Status colors are fixed</p>
            </div>
            <p className="m-0 text-[11px] leading-3.5 text-content-subtle">
              Success, warning, error and info keep their meaning everywhere, so they can’t be changed.
            </p>
          </div>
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
            data-testid="theme-preview"
            style={previewStyle(colors, mode)}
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
        {contrastProblems.length > 0 ? (
          // Focusable from script only, so a turned-away Save can land on it
          <div
            id={warningId}
            tabIndex={-1}
            className="rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-mark"
          >
            <Alert tone="warning" action={{ label: "Reset to preset", onClick: onResetToPreset }}>
              {contrastProblems.map((problem) => (
                <p key={problem} className="m-0">
                  {problem}
                </p>
              ))}
            </Alert>
          </div>
        ) : (
          <p className="m-0 flex items-center gap-2 text-xs leading-4 text-base-content">
            <Check size={14} aria-hidden="true" className="shrink-0 text-success-text" />
            Text passes WCAG AA on every surface and button
          </p>
        )}
      </div>

      <p className="m-0 text-xs leading-4 text-content-subtle">{THEME_APPLIES_NOTE}</p>
    </>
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
