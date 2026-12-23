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

import assemblyStep from "@viewer-samples/cad/assembly.step?url";
import type { ViewerCase } from "@/dev/viewer-playground/viewerCase";

const cadStepCase: ViewerCase = {
  title: "CAD assembly (STEP)",
  note: "A stored STEP AP214 assembly with names, colours and a sub-assembly; CadViewer fetches it from the content URL and parses it with occt-import-js.",
  viewer: "CadViewer",
  artifact: {
    artifact_id: "sample-cad-step",
    name: "assembly.step",
    mime_type: "model/step",
    description: "Sample assembly (STEP)",
    tags: ["cad", "step"],
    json_body: null,
    render_hint: "cad",
  },
  files: {
    "/api/artifacts/sample-cad-step/content": assemblyStep,
  },
};

export default cadStepCase;
