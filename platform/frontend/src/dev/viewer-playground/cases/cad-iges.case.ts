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

import partIges from "@viewer-samples/cad/part.igs?url";
import type { ViewerCase } from "@/dev/viewer-playground/viewerCase";

const cadIgesCase: ViewerCase = {
  title: "CAD part (IGES)",
  note: "A stored IGES file with one block; CadViewer fetches it from the content URL and parses it with occt-import-js.",
  viewer: "CadViewer",
  artifact: {
    artifact_id: "sample-cad-iges",
    name: "part.igs",
    mime_type: "model/iges",
    description: "Sample part (IGES)",
    tags: ["cad", "iges"],
    json_body: null,
    render_hint: "cad",
  },
  files: {
    "/api/artifacts/sample-cad-iges/content": partIges,
  },
};

export default cadIgesCase;
