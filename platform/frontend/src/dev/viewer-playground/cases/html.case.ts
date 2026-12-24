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

import report from "@viewer-samples/report.html?url";
import type { ViewerCase } from "@/dev/viewer-playground/viewerCase";

const htmlCase: ViewerCase = {
  title: "HTML (sandboxed frame, fetched from the content URL)",
  note: 'A stored HTML report; HtmlViewer fetches it and shows it in a sandboxed frame, so its script probe must read "Scripts are off.".',
  viewer: "HtmlViewer",
  artifact: {
    artifact_id: "sample-html",
    name: "report.html",
    mime_type: "text/html",
    description: "Sample analysis report",
    tags: ["html", "report"],
    json_body: null,
    render_hint: "html",
  },
  files: {
    "/api/artifacts/sample-html/content": report,
  },
};

export default htmlCase;
