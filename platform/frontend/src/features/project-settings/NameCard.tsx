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

import { BrandHeaderView, type Branding } from "@/features/shell";
import { SettingsCard } from "./SettingsCard";
import { TextField } from "./TextField";
import {
  PROJECT_BRANDING_FIELD_IDS,
  SHORT_NAME_MAX,
  type ProjectBrandingErrors,
  type ProjectBrandingTextField,
} from "./useProjectBrandingDraft";

interface NameCardProps {
  id: string;
  /** The draft: what the fields and the preview show. */
  branding: Branding;
  /** What's wrong with the name or short name, shown under its field. */
  errors: ProjectBrandingErrors;
  onChange: (field: ProjectBrandingTextField, value: string) => void;
}

/**
 * The Name card (Figma G′.6): project name, short name and tagline, then a
 * preview of the sidebar header. The preview is the shell's own header view,
 * fed the draft at the sidebar's width, so it shows what the sidebar will after
 * Save, long names truncated in the same place.
 */
export function NameCard({ id, branding, errors, onChange }: NameCardProps) {
  return (
    <SettingsCard
      id={id}
      title="Name"
      help="Shown at the top of the sidebar and in the browser tab, inside this project."
    >
      <TextField
        id={PROJECT_BRANDING_FIELD_IDS.projectName}
        label="Project name"
        value={branding.projectName}
        onChange={(value) => onChange("projectName", value)}
        error={errors.projectName}
      />
      <TextField
        id={PROJECT_BRANDING_FIELD_IDS.projectShortName}
        label="Short name"
        value={branding.projectShortName}
        onChange={(value) => onChange("projectShortName", value)}
        hint={`Up to ${SHORT_NAME_MAX} characters. Used where space is tight: the collapsed rail and the browser tab.`}
        error={errors.projectShortName}
      />
      <TextField
        label="Tagline"
        value={branding.projectTagline}
        onChange={(value) => onChange("projectTagline", value)}
        hint="One line under the name in the sidebar. Leave empty to hide it."
      />
      <figure className="m-0 flex flex-col gap-2">
        <figcaption className="text-[10px] leading-[13px] font-semibold tracking-[0.15em] text-content-muted uppercase">
          Preview
        </figcaption>
        {/* The sidebar header at the sidebar's exact width: LeftPanel's w-64
            aside with its 1px right border, so a long name truncates where the
            sidebar's does */}
        <div className="w-fit max-w-full overflow-hidden rounded-lg border border-line bg-base-100">
          <div className="w-64 border-r border-transparent">
            <BrandHeaderView branding={branding} nameAs="p" />
          </div>
        </div>
      </figure>
    </SettingsCard>
  );
}
