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

import partBrep from "@viewer-samples/cad/part.brep?url";
import type { ViewerCase } from "@/dev/viewer-playground/viewerCase";

const cadBrepCase: ViewerCase = {
  title: "CAD part (BREP)",
  note: "A stored OpenCascade BREP file with one block; CadViewer fetches it from the content URL and parses it with occt-import-js.",
  viewer: "CadViewer",
  artifact: {
    artifact_id: "sample-cad-brep",
    name: "part.brep",
    mime_type: "model/x-brep",
    description: "Sample part (BREP)",
    tags: ["cad", "brep"],
    json_body: null,
    render_hint: "cad",
  },
  files: {
    "/api/artifacts/sample-cad-brep/content": partBrep,
  },
};

export default cadBrepCase;
