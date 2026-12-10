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

/* Whether a CSS media query matches, kept current as the window resizes. For
 * layout that only CSS can't do (dialog roles, focus handling); prefer
 * Tailwind's responsive variants for anything that is only styling. */
import { useCallback, useSyncExternalStore } from "react";

/** Tailwind's lg breakpoint: the app shell docks its side panels from here up. */
export const LG_QUERY = "(min-width: 1024px)";

/** Tailwind's md breakpoint: below it the header moves the profile name into its menu. */
export const MD_QUERY = "(min-width: 768px)";

export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const media = window.matchMedia?.(query);
      media?.addEventListener?.("change", onChange);
      return () => media?.removeEventListener?.("change", onChange);
    },
    [query],
  );
  return useSyncExternalStore(subscribe, () => window.matchMedia?.(query).matches ?? false);
}
