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

/* The faded gray text of inactive states, which WCAG exempts from contrast.
 * grayText.test.ts and surfaceTokens.test.ts both allow them, so they're
 * named once here and the two guards can't disagree. */

/** A focused disabled menu option, in SplitButton. */
export const DISABLED_MENU_OPTION = "focus-visible:text-base-content/20";
/** A hidden item in the IFC viewer, faded and struck through (HIDDEN there). */
export const HIDDEN_ITEM = "text-base-content/40";

/** Where each one is used. */
export const INACTIVE_GRAY_TEXT: Record<string, string> = {
  "components/ui/SplitButton/SplitButton.tsx": DISABLED_MENU_OPTION,
  "features/artifacts/viewers/ifc/ViewerOverlayPanels.tsx": HIDDEN_ITEM,
};
