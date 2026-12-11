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

import { Fragment, type ReactNode } from "react";
import { Alert } from "@/components/ui/Alert";
import { OnThisPage } from "@/components/ui/OnThisPage";
import { SaveBar } from "@/components/ui/SaveBar";
import type { Branding } from "@/features/shell";
import { BRANDING_NOT_STORED_NOTE, ThemeCard, type ThemeCardProps } from "@/features/branding";
import { LogoCard } from "./LogoCard";
import { NameCard } from "./NameCard";
import type { ProjectBrandingErrors, ProjectBrandingTextField } from "./useProjectBrandingDraft";

/** What the Branding & customization tab shows, all from the page. */
export interface BrandingTabProps {
  /** The draft branding: what the fields, the preview and the logo show. */
  branding: Branding;
  /** What's wrong with the name or short name, after a Save was turned away. */
  errors: ProjectBrandingErrors;
  /** Typing in a Name card field. */
  onChange: (field: ProjectBrandingTextField, value: string) => void;
  /** A logo file chosen or dropped in the Logo card. */
  onLogoFile: (file: File) => void;
  /** "Use the org logo" in the Logo card. */
  onUseOrgLogo: () => void;
  /** Everything the Theme card shows and reports, from useProjectThemeDraft. */
  theme: Omit<ThemeCardProps, "id">;
  /** The save bar's: the labels of the fields changed since the last save, on every card. Empty hides it. */
  changedFields: string[];
  /** Why the last Save was turned away, for the save bar. */
  saveProblem?: string;
  onDiscard: () => void;
  onSave: () => void;
}

interface BrandingSection {
  /** The card's element id, which On this page links to. */
  id: string;
  /** Its label in On this page: the card's heading. */
  label: string;
  render: (props: BrandingTabProps & { id: string }) => ReactNode;
}

/**
 * The tab's cards, top to bottom. On this page lists them in the same order.
 * Each card is one component that takes its section's id.
 */
const BRANDING_SECTIONS: BrandingSection[] = [
  {
    id: "branding-name",
    label: "Name",
    render: ({ id, branding, errors, onChange }) => (
      <NameCard id={id} branding={branding} errors={errors} onChange={onChange} />
    ),
  },
  { id: "branding-logo", label: "Logo", render: (p) => <LogoCard {...p} /> },
  { id: "branding-theme", label: "Theme", render: ({ id, theme }) => <ThemeCard id={id} {...theme} /> },
];

/**
 * Project settings › Branding & customization (Figma G′.6): the Name, Logo
 * and Theme cards in a column, On this page beside them, and the save bar
 * docked at the bottom of the scrolling panel: one bar for all three cards.
 * It shows only while `changedFields` has any. Presentational:
 * ProjectBrandingTab holds the edit state and passes it in.
 */
export function BrandingTab(props: BrandingTabProps) {
  const { changedFields, saveProblem, onDiscard, onSave } = props;
  return (
    <>
      <div className="flex flex-1 items-start gap-10 p-6">
        <div className="flex w-full max-w-180 min-w-0 flex-col gap-5">
          <Alert tone="info" announce={false}>
            {BRANDING_NOT_STORED_NOTE}
          </Alert>
          {BRANDING_SECTIONS.map((section) => (
            <Fragment key={section.id}>{section.render({ ...props, id: section.id })}</Fragment>
          ))}
        </div>
        <OnThisPage sections={BRANDING_SECTIONS} className="sticky top-6" />
      </div>
      <SaveBar changedFields={changedFields} problem={saveProblem} onDiscard={onDiscard} onSave={onSave} />
    </>
  );
}
