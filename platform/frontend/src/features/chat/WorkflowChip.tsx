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

import { Workflow, X } from "lucide-react";
import { versionLabel } from "./composerWorkflow";

/**
 * A workflow attached to a message (Figma B′.12, B′.13): its icon, name (cut
 * off with an ellipsis), version and, in the composer, a remove button. A
 * primary outline sets it apart from the gray file chips.
 */
export function WorkflowChip({
  name,
  version,
  onRemove,
}: {
  name: string;
  version: string;
  /** Shows the remove button; left out on a sent message. */
  onRemove?: () => void;
}) {
  return (
    <span
      className={`flex max-w-full items-center gap-1.5 rounded-full border border-line-primary bg-tint-primary py-0.5 pl-2 text-xs text-base-content ${onRemove ? "pr-1" : "pr-2.5"}`}
      title={`${name} ${versionLabel(version)}`}
    >
      <Workflow size={12} className="shrink-0 text-primary-ink" aria-hidden />
      <span className="sr-only">Workflow: </span>
      <span className="min-w-0 max-w-56 truncate">{name}</span>
      <span className="shrink-0 text-content-subtle">{versionLabel(version)}</span>
      {onRemove && (
        <button
          type="button"
          onClick={onRemove}
          className="shrink-0 rounded-full p-0.5 hover:bg-fill-hover"
          aria-label={`Remove workflow ${name}`}
        >
          <X size={12} aria-hidden />
        </button>
      )}
    </span>
  );
}
