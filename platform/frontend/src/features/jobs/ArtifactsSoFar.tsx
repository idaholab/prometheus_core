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

import { File } from "lucide-react";
import { Tag } from "@/components/ui/Tag";
import type { JobArtifact } from "./types";

/** The files a job has made so far, each with its type and the step that made it (Figma J.1). */
export function ArtifactsSoFar({ artifacts }: { artifacts: readonly JobArtifact[] }) {
  if (artifacts.length === 0) return null;
  return (
    <section aria-labelledby="artifacts-so-far" className="flex flex-col gap-2">
      <h3
        id="artifacts-so-far"
        className="m-0 font-mono text-[11px] font-normal uppercase text-base-content/70"
      >
        Artifacts so far
      </h3>
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {artifacts.map((artifact) => (
          <li
            key={artifact.name}
            className="flex items-center gap-2.5 rounded-md border border-base-content/10 bg-base-200 px-3 py-2.5"
          >
            <File aria-hidden="true" size={16} className="shrink-0 text-base-content/70" />
            <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-base-content">
              {artifact.name}
            </span>
            <Tag label={artifact.type} mono />
            <span className="shrink-0 text-[11px] text-base-content/50">Step {artifact.step}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
