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

import { useState } from "react";
import { FileText } from "lucide-react";
import { artifactContentUrl } from "@/lib/api/client";
import type { ArtifactMeta } from "@/lib/api/types";

/** The 64x40 thumbnail of an uploaded image, or the file icon for any other file. An
 * image that fails to load (an expired file, a 404) falls back to the icon too. Shared by
 * the upload line under the message and the "Uploaded by you" card in the panel. */
export function UploadThumb({ artifact }: { artifact: ArtifactMeta | null }) {
  const [failed, setFailed] = useState(false);
  if (artifact?.render_hint === "image" && !failed) {
    return (
      <img
        src={artifactContentUrl(artifact)}
        alt=""
        loading="lazy"
        onError={() => setFailed(true)}
        className="h-10 w-16 shrink-0 rounded border border-base-300 object-cover"
      />
    );
  }
  return (
    <span className="flex h-10 w-16 shrink-0 items-center justify-center text-base-content/60">
      <FileText size={20} />
    </span>
  );
}
