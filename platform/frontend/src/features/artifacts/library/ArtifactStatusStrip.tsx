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

import { ArrowRight, CircleCheck, ShieldAlert, Upload } from "lucide-react";
import { Link } from "react-router";
import { Button } from "@/components/ui/Button";
import { DetailsPopover } from "@/components/ui/DetailsPopover";
import { StatusStrip } from "@/components/ui/StatusStrip";
import { pendingDetails, reviewStripText } from "./artifactLibrary";
import type { LibraryArtifact } from "./types";

/**
 * The selected artifact's review status, one line under its header (Figma
 * K.1, K.3, K.7). Pending: the wait, a Details popover and Review in Approval
 * Queue. Approved: who and when, with a link to the decision. Uploaded: who
 * uploaded it. Decisions themselves stay in the Approval Queue.
 */
export function ArtifactStatusStrip({
  artifact,
  now,
  approvalQueuePath,
}: {
  artifact: LibraryArtifact;
  /** The time the wait counts back from. */
  now: number;
  approvalQueuePath: string;
}) {
  const { review } = artifact;
  const text = reviewStripText(artifact, now);

  switch (review.status) {
    case "pending":
      return (
        <StatusStrip
          tone="warning"
          text={text}
          icon={<ShieldAlert size={16} className="text-warning-ink" />}
          trailing={<DetailsPopover label="Details" content={pendingDetails(review, now)} />}
          action={
            <Button
              label="Review in Approval Queue"
              size="sm"
              variant="warning"
              icon={<ArrowRight size={14} />}
              navTo={approvalQueuePath}
            />
          }
        />
      );
    case "approved":
      return (
        <StatusStrip
          tone="success"
          text={text}
          icon={<CircleCheck size={16} className="text-success-ink" />}
          trailing={
            <Link
              to={approvalQueuePath}
              className="text-xs font-semibold text-primary-ink hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-mark"
            >
              View decision
            </Link>
          }
        />
      );
    case "uploaded":
      return (
        <StatusStrip tone="neutral" text={text} icon={<Upload size={16} className="text-content-muted" />} />
      );
  }
}
