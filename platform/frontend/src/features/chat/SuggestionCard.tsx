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

import type { ReactNode } from "react";

interface Props {
  /** Optional: config-driven suggestions are plain strings with no icon. */
  icon?: ReactNode;
  title: string;
  /** Optional: omitted when the suggestion is a bare prompt string. */
  description?: string;
  onClick?: () => void;
}

/**
 * A single action suggestion on the welcome panel: an icon pill, a title, and
 * an optional one-line description. DaisyUI `card` rendered as a button so the
 * whole card is the click target.
 */
export function SuggestionCard({ icon, title, description, onClick }: Props) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="card w-full bg-base-200 border border-base-300 text-left transition-colors hover:border-primary/40 hover:bg-base-300 cursor-pointer"
    >
      <div className="card-body gap-2.5 p-4">
        <div className="flex items-center gap-2.5">
          {icon && (
            <span className="flex items-center justify-center rounded-md bg-primary/10 p-1.5 text-primary-text">
              {icon}
            </span>
          )}
          <span className="font-semibold text-base-content">{title}</span>
        </div>
        {description && <p className="m-0 text-xs leading-snug text-base-content/60">{description}</p>}
      </div>
    </button>
  );
}
