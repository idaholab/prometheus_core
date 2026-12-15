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

/** The Updates page's merges (day and PR) by entry key, served by
 * updateDatesPlugin (.storybook/updateDates.ts) in Storybook only. */
declare module "virtual:update-dates" {
  import type { Merge } from "./updates";

  const merges: Readonly<Record<string, Merge>>;
  export default merges;
}
