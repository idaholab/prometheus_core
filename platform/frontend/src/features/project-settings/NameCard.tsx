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

interface NameCardProps {
  id: string;
  branding: Branding;
}

/**
 * The Name card (Figma G′.6): project name, short name and tagline, then a
 * preview of the sidebar header. The preview is the shell's own header view,
 * so it shows exactly what the sidebar will.
 */
export function NameCard({ id, branding }: NameCardProps) {
  return (
    <SettingsCard
      id={id}
      title="Name"
      help="Shown at the top of the sidebar and in the browser tab, inside this project."
    >
      <TextField label="Project name" defaultValue={branding.projectName} />
      <TextField
        label="Short name"
        defaultValue={branding.projectShortName}
        hint="Used where space is tight: the collapsed rail and the browser tab."
      />
      <TextField
        label="Tagline"
        defaultValue={branding.projectTagline}
        hint="One line under the name in the sidebar. Leave empty to hide it."
      />
      <figure className="m-0 flex flex-col gap-2">
        <figcaption className="text-[10px] leading-[13px] font-semibold tracking-[0.15em] text-neutral-text uppercase">
          Preview
        </figcaption>
        {/* The sidebar header at the sidebar's width (208px inside its 16px padding) */}
        <div data-testid="name-preview" className="w-56 rounded-lg border border-base-300 bg-base-100 p-1">
          <BrandHeaderView branding={branding} nameAs="p" />
        </div>
      </figure>
    </SettingsCard>
  );
}
