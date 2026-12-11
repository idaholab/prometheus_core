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

import { useId, type ReactNode } from "react";

interface SettingsCardProps {
  /** The section's element id, which On this page links to. */
  id: string;
  /** The card's heading, e.g. "Name". On this page lists it by the same words. */
  title: string;
  /** One or two lines under the heading: what the setting does. */
  help: string;
  children?: ReactNode;
}

/**
 * One card of a settings form (Figma G′.6, section Name / Logo / Theme): a
 * heading with a line of help under it, then the card's fields. A section
 * named by its heading, so screen readers can jump between cards.
 */
export function SettingsCard({ id, title, help, children }: SettingsCardProps) {
  const titleId = useId();
  return (
    <section
      id={id}
      aria-labelledby={titleId}
      className="flex flex-col gap-4 rounded-xl border border-base-300 bg-base-200 p-5"
    >
      <div className="flex flex-col gap-1">
        <h2 id={titleId} className="m-0 text-base leading-5 font-semibold text-base-content">
          {title}
        </h2>
        <p className="m-0 text-xs leading-4 text-neutral-text">{help}</p>
      </div>
      {children}
    </section>
  );
}
