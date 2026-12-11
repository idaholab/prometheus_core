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

import { SettingsCard } from "./SettingsCard";

/**
 * Holds the Theme section's place until its card is built (PPLT-619), so On
 * this page has a Theme to jump to. PPLT-619 deletes this file and puts its
 * ThemeCard in BRANDING_SECTIONS in its place.
 */
export function ThemeCardPlaceholder({ id }: { id: string }) {
  return <SettingsCard id={id} title="Theme" help="The project's colors. This section isn't built yet." />;
}
