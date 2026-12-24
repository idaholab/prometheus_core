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

/**
 * The CAD viewer's toolbar: camera views, the projection toggle, fullscreen and
 * the download. Data and callbacks only, no renderer.
 */
import { Button } from "@/components/ui/Button";

interface CadToolbarProps {
  onReset: () => void;
  onTop: () => void;
  onFront: () => void;
  onSide: () => void;
  /** Whether the camera is the perspective one; pressed while it is. */
  perspective: boolean;
  onToggleProjection: () => void;
  fullscreen: boolean;
  onToggleFullscreen: () => void;
  /** The format's name on the download, e.g. "STEP". */
  formatLabel: string;
  fileUrl: string;
  filename: string;
}

export function CadToolbar({
  onReset,
  onTop,
  onFront,
  onSide,
  perspective,
  onToggleProjection,
  fullscreen,
  onToggleFullscreen,
  formatLabel,
  fileUrl,
  filename,
}: CadToolbarProps) {
  return (
    <div className="flex flex-wrap justify-end gap-1">
      <Button label="Reset" size="xs" onClick={onReset} />
      <Button label="Top" size="xs" onClick={onTop} />
      <Button label="Front" size="xs" onClick={onFront} />
      <Button label="Side" size="xs" onClick={onSide} />
      <Button label="Perspective" size="xs" active={perspective} onClick={onToggleProjection} />
      <Button label="Fullscreen" size="xs" active={fullscreen} onClick={onToggleFullscreen} />
      <Button label={`Download ${formatLabel}`} size="xs" download={{ href: fileUrl, filename }} />
    </div>
  );
}
