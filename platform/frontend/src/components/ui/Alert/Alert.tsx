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

import { Check, CircleX, Info, TriangleAlert, X } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/Button";

/**
 * - `info`: something changed or is worth knowing, nothing to fix.
 * - `success`: something finished as asked, e.g. a source connected.
 * - `warning`: needs attention soon, e.g. storage almost full.
 * - `error`: something failed, e.g. a list that couldn't load.
 */
export type AlertTone = "info" | "success" | "warning" | "error";

/** A faint tint and border of the tone, and the status icon and title in its
 * -text (4.5:1), as every status icon is. The border is decorative: the icon
 * and title already say which tone it is. The tint sits on a solid base-100 layer, so
 * it reads the same on any page surface (straight over light base-300 it
 * drops the title below 4.5:1). The tint is tint-<tone> and the border
 * line-<tone>, the named tokens for a notice. */
const TONE_CLASSES: Record<AlertTone, { box: string; icon: string; title: string }> = {
  info: { box: "border-line-info bg-tint-info", icon: "text-info-text", title: "text-info-text" },
  success: {
    box: "border-line-success bg-tint-success",
    icon: "text-success-text",
    title: "text-success-text",
  },
  warning: {
    box: "border-line-warning bg-tint-warning",
    icon: "text-warning-text",
    title: "text-warning-text",
  },
  error: { box: "border-line-error bg-tint-error", icon: "text-error-text", title: "text-error-text" },
};

/** Each tone has its own icon, so color is never the only signal. Error is
 * the circled X, so it doesn't look like the plain X of the Dismiss button. */
const TONE_ICONS: Record<AlertTone, typeof Info> = {
  info: Info,
  success: Check,
  warning: TriangleAlert,
  error: CircleX,
};

export interface AlertAction {
  label: string;
  onClick: () => void;
}

interface AlertProps {
  tone: AlertTone;
  /** Short summary in the tone's color, e.g. "Couldn't load users". */
  title?: string;
  /** The detail under the title, or the whole message when there's no title. Nothing (`null`, `false` or `""`) draws no message row. */
  children?: ReactNode;
  /** One button at the right, e.g. Try again or View. */
  action?: AlertAction;
  /** Shows a Dismiss button. The caller removes the alert when it's called. */
  onDismiss?: () => void;
  /**
   * Announce it to screen readers when it appears (`role="alert"`). On by
   * default for warning and error, which appear after the page loads. Pass
   * `false` for one that's on the page from the start.
   */
  announce?: boolean;
  /** Layout only (margins, width); styling comes from `tone`. */
  className?: string;
}

/**
 * Inline message that stays on the page (Figma Components "Alert"), unlike
 * ErrorToast, which floats. A tone icon, an optional title, the message, and
 * an optional action and dismiss.
 */
export function Alert({
  tone,
  title,
  children,
  action,
  onDismiss,
  announce = tone === "error" || tone === "warning",
  className = "",
}: AlertProps) {
  const classes = TONE_CLASSES[tone];
  const Icon = TONE_ICONS[tone];
  // React draws nothing for these, so neither does the message row
  const hasMessage = children !== undefined && children !== null && children !== false && children !== "";
  return (
    <div role={announce ? "alert" : undefined} className={`rounded-lg bg-base-100 ${className}`}>
      <div
        className={`flex items-start gap-2.5 rounded-lg border px-3.5 py-3 text-[13px] leading-[17px] ${classes.box}`}
      >
        <Icon size={16} aria-hidden="true" className={`shrink-0 ${classes.icon}`} />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5 break-words">
          {title && <p className={`m-0 font-semibold ${classes.title}`}>{title}</p>}
          {hasMessage && <div className="text-base-content">{children}</div>}
        </div>
        {action && (
          <Button
            label={action.label}
            onClick={action.onClick}
            size="sm"
            outline
            subtle
            className="-my-1.5 shrink-0"
          />
        )}
        {onDismiss && (
          <Button
            icon={<X />}
            ariaLabel="Dismiss"
            onClick={onDismiss}
            variant="ghost"
            size="xs"
            tooltipPlacement="left"
            className="-my-1"
          />
        )}
      </div>
    </div>
  );
}
