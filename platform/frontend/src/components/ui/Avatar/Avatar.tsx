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
import { initials } from "./initials";

export type AvatarSize = 28 | 32 | 36 | 48;
export type AvatarShape = "square" | "round";

interface AvatarProps {
  /** The org's, project's or person's name: the image's alt text, and where the initials come from. */
  name: string;
  /** The uploaded logo or photo. Without one, or if it fails to load, the initials show. */
  src?: string;
  /** Square for an org or project, round for a person. */
  shape?: AvatarShape;
  /** In px, the sizes Figma uses: 28 and 32 in rows and menus, 36 in the switcher, 48 in settings. */
  size?: AvatarSize;
  /** The name is shown next to the mark, so screen readers skip the mark rather than read the name twice. */
  decorative?: boolean;
  /** Layout only (margins, alignment); styling is fixed. */
  className?: string;
}

/** Box size and initials type for each size: Label/Strong, Body/UI-Strong and H4 (Figma Avatar). */
const SIZES: Record<AvatarSize, string> = {
  28: "size-7 text-[11px] leading-[14px]",
  32: "size-8 text-[11px] leading-[14px]",
  36: "size-9 text-[13px] leading-[17px]",
  48: "size-12 text-sm leading-[18px]",
};

/** The square's corner radius grows with its size (Figma Avatar). */
const SQUARE_RADIUS: Record<AvatarSize, string> = {
  28: "rounded-md",
  32: "rounded-md",
  36: "rounded-lg",
  48: "rounded-[10px]",
};

/**
 * The small mark beside an org, project or person's name: their logo or
 * photo when there's one, or the name's initials on a faint indigo tint when
 * there isn't. A logo that fails to load falls back to the initials.
 */
export function Avatar({
  name,
  src,
  shape = "square",
  size = 28,
  decorative = false,
  className = "",
}: AvatarProps) {
  // The src that failed, rather than a flag, so a new src gets its own try
  const [failedSrc, setFailedSrc] = useState<string>();
  const showImage = src !== undefined && src !== failedSrc;
  const box = `inline-flex shrink-0 items-center justify-center overflow-hidden ${SIZES[size]} ${
    shape === "round" ? "rounded-full" : SQUARE_RADIUS[size]
  } ${className}`;

  if (showImage) {
    return (
      <img
        src={src}
        alt={decorative ? "" : name}
        onError={() => setFailedSrc(src)}
        className={`${box} object-cover`}
      />
    );
  }

  // Figma: tint/accent-indigo-a100 fill (tint-primary), tint/base-content-a120 border (line), base-content text
  return (
    <span
      {...(decorative ? { "aria-hidden": true } : { role: "img", "aria-label": name })}
      className={`${box} border border-line bg-tint-primary font-semibold text-base-content select-none`}
    >
      {initials(name)}
    </span>
  );
}
