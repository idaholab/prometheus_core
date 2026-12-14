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

import { Alert } from "@/components/ui/Alert";
import { Tag } from "@/components/ui/Tag";
import { BRANDING_NOT_STORED_NOTE } from "./ThemeCard";

/** The tag on both Branding tabs while they're ahead of what PPLT-608 asked for. */
export const ADVANCED_PREVIEW_LABEL = "Advanced preview";

/** What the tag means, in the info box under it. */
export const ADVANCED_PREVIEW_NOTE =
  "This page is an advanced preview and may change. To show another project's branding, pick the project at the top of the sidebar.";

/**
 * Tops both Branding & customization tabs (Org and Project settings): the
 * Advanced preview tag, then an info box that says what the tag means and
 * where saved branding is kept (PPLT-627). One component, so the two tabs
 * can't drift apart.
 */
export function BrandingPreviewNote() {
  return (
    <div className="flex flex-col items-start gap-2">
      <Tag label={ADVANCED_PREVIEW_LABEL} />
      <Alert tone="info" announce={false} className="w-full">
        <p className="m-0">{ADVANCED_PREVIEW_NOTE}</p>
        <p className="m-0 mt-1">{BRANDING_NOT_STORED_NOTE}</p>
      </Alert>
    </div>
  );
}
