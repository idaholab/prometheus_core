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

import type { ReactNode } from "react";
import { Atom } from "lucide-react";
import { Alert } from "@/components/ui/Alert";
import { Avatar } from "@/components/ui/Avatar";
import { FileDrop } from "@/components/ui/FileDrop";
import { OnThisPage, type OnThisPageSection } from "@/components/ui/OnThisPage";
import { SaveBar } from "@/components/ui/SaveBar";
import { SegmentedChoice } from "@/components/ui/SegmentedChoice";
import { BRANDING_NOT_STORED_NOTE, ThemeEditor, type ThemeEditorProps } from "@/features/branding";
import type { OrgBrandingContent, OrgThemePreset } from "./orgBrandingPlaceholders";

/** The cards, top to bottom, as On this page lists them. */
const ORG_BRANDING_SECTIONS: OnThisPageSection[] = [
  { id: "org-branding-name", label: "Org name" },
  { id: "org-branding-logo", label: "Org logo" },
  { id: "org-branding-theme", label: "Default theme" },
];

const [NAME, LOGO, THEME] = ORG_BRANDING_SECTIONS;

/** The name input's id, so a turned-away Save can move focus to it. */
export const ORG_NAME_INPUT_ID = "org-branding-name-input";

/** The Custom… editor's contrast warning id, so a turned-away Save can move focus to it. */
export const ORG_THEME_WARNING_ID = "org-branding-theme-contrast";

/** The logo types the upload area takes. */
const LOGO_TYPES = [".svg", ".png", "image/svg+xml", "image/png"];

/* A card's help text under its title, and the smaller hint under a field. */
const HELP = "m-0 text-xs leading-4 text-content-muted";
const HINT = "m-0 text-xs leading-4 text-content-subtle";

/* Field labels: sentence case, Body/Small-Medium (12 medium). Until the
 * shared Field (PPLT-578) is built. */
const FIELD_LABEL = "text-xs leading-4 font-medium text-base-content";

/** One settings card: its title and help text, then its fields. */
function Section({
  section,
  help,
  children,
}: {
  section: OnThisPageSection;
  help: string;
  children: ReactNode;
}) {
  const titleId = `${section.id}-title`;
  return (
    <section
      id={section.id}
      aria-labelledby={titleId}
      className="flex scroll-mt-6 flex-col gap-4 rounded-xl border border-line bg-base-200 p-5"
    >
      <div className="flex flex-col gap-1">
        <h2 id={titleId} className="m-0 text-base leading-5 font-semibold text-base-content">
          {section.label}
        </h2>
        <p className={HELP}>{help}</p>
      </div>
      {children}
    </section>
  );
}

/**
 * The Prometheus logo, shown while the org has no logo of its own: the same
 * atom mark the sidebar falls back to, at the settings size (Figma F′.4).
 */
function DefaultLogo() {
  return (
    <span
      role="img"
      aria-label="Prometheus logo"
      className="flex size-12 shrink-0 items-center justify-center rounded-[10px] border border-primary-mark bg-base-100 text-accent"
    >
      <Atom size={24} aria-hidden="true" />
    </span>
  );
}

export interface OrgBrandingProps {
  content: OrgBrandingContent;
  /** Labels of the fields changed since the last save. Empty keeps the save bar hidden. */
  changedFields: string[];
  /** Why the name can't be saved, shown under the field. Undefined while it's fine. */
  nameError?: string;
  onNameChange: (name: string) => void;
  /** A logo file the upload area accepted. Nothing is uploaded here. */
  onLogoFile: (file: File) => void;
  /** "Use the Prometheus logo": back to the default mark. */
  onUseDefaultLogo: () => void;
  onPresetChange: (preset: OrgThemePreset) => void;
  /**
   * The color editor's state, while Custom… is the preset: it opens under the
   * preset row (Figma F′.4). Left out for any other preset.
   */
  theme?: ThemeEditorProps;
  /** Why the last Save was turned away, for the save bar. */
  saveProblem?: string;
  onDiscard: () => void;
  onSave: () => void;
}

/**
 * Org settings › Branding & customization (Figma F′.4): the Org name, Org logo
 * and Default theme cards, On this page beside them, and the save bar docked
 * at the bottom. Props only: what it shows and what each control reports.
 */
export function OrgBranding({
  content,
  changedFields,
  nameError,
  onNameChange,
  onLogoFile,
  onUseDefaultLogo,
  onPresetChange,
  theme,
  saveProblem,
  onDiscard,
  onSave,
}: OrgBrandingProps) {
  const nameId = ORG_NAME_INPUT_ID;
  const nameErrorId = `${nameId}-error`;

  return (
    <div data-testid="org-branding" className="flex flex-1 flex-col overflow-y-auto">
      <div className="flex flex-1 items-start gap-10 p-6">
        <div className="flex max-w-180 min-w-0 flex-1 flex-col gap-5">
          <Alert tone="info" announce={false}>
            {BRANDING_NOT_STORED_NOTE}
          </Alert>
          <Section
            section={NAME}
            help="Shown on sign-in, in emails and in the org switcher. Each project shows its own name in the sidebar."
          >
            {/* A plain labeled input until Field (PPLT-578) and TextInput (PPLT-580) are built */}
            <div className="flex flex-col gap-1.5">
              <label htmlFor={nameId} className={FIELD_LABEL}>
                Name
              </label>
              <input
                id={nameId}
                type="text"
                className={`input w-full text-[13px] ${nameError ? "input-error" : ""}`}
                value={content.name}
                aria-invalid={nameError ? true : undefined}
                aria-describedby={nameError ? nameErrorId : undefined}
                onChange={(event) => onNameChange(event.target.value)}
              />
              {nameError && (
                <p id={nameErrorId} role="alert" className="m-0 text-xs leading-4 text-error-text">
                  {nameError}
                </p>
              )}
            </div>
          </Section>

          <Section
            section={LOGO}
            help="Used on sign-in and in every project that doesn't set its own logo. A project logo replaces it inside that project."
          >
            <div className="flex items-center gap-3">
              {content.logoUrl ? (
                <Avatar name={content.name} src={content.logoUrl} size={48} />
              ) : (
                <DefaultLogo />
              )}
              <FileDrop
                accept={LOGO_TYPES}
                label="or drop an SVG or PNG"
                hint="Square, at least 64 × 64. Shown at 32 px in the sidebar."
                onFile={onLogoFile}
              />
            </div>
            {/* A quiet per-item action, so it stays with the logo and not in the save bar */}
            <button
              type="button"
              onClick={onUseDefaultLogo}
              className="cursor-pointer self-start rounded-sm text-xs leading-4 font-medium text-primary-text hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-mark"
            >
              Use the Prometheus logo
            </button>
          </Section>

          <Section
            section={THEME}
            help="What projects start with. Each project can keep it or set its own colors in Project settings › Branding & customization."
          >
            <div className="flex flex-col gap-2">
              {/* Seen, not read: the radio group carries the same name */}
              <p aria-hidden="true" className={`m-0 ${FIELD_LABEL}`}>
                Preset
              </p>
              <SegmentedChoice
                label="Preset"
                options={content.presets}
                value={content.preset}
                onChange={onPresetChange}
              />
            </div>
            <p className={HINT}>Custom… opens the same color editor as a project, for the org default.</p>
            {theme && <ThemeEditor {...theme} showPresets={false} warningId={ORG_THEME_WARNING_ID} />}
          </Section>
        </div>
        <OnThisPage sections={ORG_BRANDING_SECTIONS} className="sticky top-6" />
      </div>
      <SaveBar changedFields={changedFields} problem={saveProblem} onDiscard={onDiscard} onSave={onSave} />
    </div>
  );
}
