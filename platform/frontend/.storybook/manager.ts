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

/* Storybook's own UI around the stories. The reference pages (Start here,
 * Design tokens) are reading pages, not components to try out, so they're
 * tagged "page" and shown without the addons panel: no Controls to change and
 * no Accessibility tab over the page. `make test-storybook` still checks them
 * for accessibility problems in both themes, as it does every story.
 * Component stories keep the panel. */
import { addons } from "storybook/manager-api";
import { PAGE_TAG, showsPanel } from "./pageTag";

addons.setConfig({
  layoutCustomisations: {
    showPanel: (state, defaultValue) =>
      showsPanel(state.index?.[state.storyId]?.tags, defaultValue, PAGE_TAG),
  },
});
