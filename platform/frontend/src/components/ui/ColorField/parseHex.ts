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

/**
 * A hex color as "#RRGGBB", or null if the text isn't one. Takes six hex
 * digits with or without the "#", in either case. Three-digit shorthand isn't
 * taken: while someone types "#0E7490", "#0E7" would otherwise apply a
 * different color for a moment.
 */
export function parseHex(text: string): string | null {
  const match = /^#?([0-9a-f]{6})$/i.exec(text.trim());
  return match ? `#${match[1].toUpperCase()}` : null;
}
