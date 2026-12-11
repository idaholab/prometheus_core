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

import { Avatar } from "@/components/ui/Avatar";
import { FileDrop } from "@/components/ui/FileDrop";
import type { Branding } from "@/features/shell";
import { SettingsCard } from "./SettingsCard";

/** The logo types the sidebar can show. */
const LOGO_TYPES = [".svg", ".png", "image/svg+xml", "image/png"];

interface LogoCardProps {
  id: string;
  /** The draft: its logo is the one shown. */
  branding: Branding;
  /** A chosen or dropped SVG or PNG, which previews until Save or Discard. */
  onLogoFile: (file: File) => void;
  /** "Use the org logo": clears the project's own logo, so the org's shows. */
  onUseOrgLogo: () => void;
}

/**
 * The Logo card (Figma G′.6): the logo the draft shows (the project's own,
 * else the org's), the upload area, and "Use the org logo".
 */
export function LogoCard({ id, branding, onLogoFile, onUseOrgLogo }: LogoCardProps) {
  const current = branding.projectLogoUrl ?? branding.orgLogoUrl ?? undefined;
  return (
    <SettingsCard
      id={id}
      title="Logo"
      help="Replaces the org logo inside this project. Keep the org logo if the project doesn’t have its own."
    >
      <div className="flex items-center gap-3">
        <Avatar name={branding.projectName} src={current} size={48} />
        <FileDrop
          accept={LOGO_TYPES}
          label="or drop an SVG or PNG"
          hint="Square, at least 64 × 64. Shown at 32 px in the sidebar."
          onFile={onLogoFile}
        />
      </div>
      {/* A quiet per-item action, so a text button rather than a Button (settings-page pattern) */}
      <button
        type="button"
        onClick={onUseOrgLogo}
        className="cursor-pointer self-start rounded-sm text-xs leading-4 font-medium text-primary-text hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-mark"
      >
        Use the org logo
      </button>
    </SettingsCard>
  );
}
