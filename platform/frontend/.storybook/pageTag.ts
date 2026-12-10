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

/** The tag a reading page's stories carry (Start here, Design tokens), so
 * manager.ts shows them without the addons panel. */
export const PAGE_TAG = "page";

/** Whether the addons panel shows for a story with these tags: never on a
 * page, otherwise as the user last left it. */
export function showsPanel(tags: readonly string[] | undefined, defaultValue: boolean, pageTag = PAGE_TAG) {
  return tags?.includes(pageTag) ? false : defaultValue;
}
