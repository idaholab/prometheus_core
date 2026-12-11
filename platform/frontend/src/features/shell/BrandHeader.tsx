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

import { useState } from "react";
import { Atom } from "lucide-react";
import { logoCandidates, useBranding, useBrandingDocumentTitle } from "./store/branding";

/**
 * The logo: the project's, else the org's, else the default mark. A logo that
 * fails to load falls through to the next one. Decorative, since the project
 * name is always beside it (visible, or for screen readers on the rail).
 * PPLT-592's Avatar replaces the plain img once it's built.
 */
function BrandLogo({ candidates }: { candidates: string[] }) {
  const [failed, setFailed] = useState<string[]>([]);
  const src = candidates.find((url) => !failed.includes(url));

  if (src) {
    return (
      <img
        src={src}
        alt=""
        data-testid="brand-logo"
        className="size-8 shrink-0 rounded-md object-contain"
        onError={() => setFailed((f) => [...f, src])}
      />
    );
  }
  return (
    <div
      data-testid="brand-default-mark"
      className="flex size-8 shrink-0 items-center justify-center rounded-md border border-primary bg-tint-primary-strong text-accent"
    >
      <Atom size={18} aria-hidden="true" />
    </div>
  );
}

/**
 * The top of the sidebar (Figma G′.6): logo, org name, project name and
 * tagline, all from the branding store. The collapsed rail shows only the
 * logo and keeps the name for screen readers. Also keeps the browser tab's
 * title in step with the branding.
 */
export function BrandHeader({ collapsed }: { collapsed: boolean }) {
  const branding = useBranding();
  useBrandingDocumentTitle();
  const candidates = logoCandidates(branding);

  return (
    <>
      <div className={`flex items-center gap-2.5 p-3 ${collapsed ? "justify-center" : ""}`}>
        {/* Keyed by the logo list so a new logo gets a fresh try after an earlier one failed. */}
        <BrandLogo key={candidates.join("\n")} candidates={candidates} />
        <div className={collapsed ? "sr-only" : "min-w-0"}>
          <p className="m-0 truncate text-[10px] font-bold tracking-widest text-content-subtle">
            {branding.orgName}
          </p>
          <h2 className="m-0 truncate text-base font-bold leading-tight text-base-content">
            {branding.projectName}
          </h2>
        </div>
      </div>
      {!collapsed && branding.projectTagline.trim() && (
        // Indented to start under the name, as in Figma (12px padding + 32px logo + 10px gap).
        <p className="m-0 truncate pr-3 pb-1 pl-[54px] text-[10px] font-medium text-primary-text">
          {branding.projectTagline}
        </p>
      )}
    </>
  );
}
