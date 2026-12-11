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
 * The letters an Avatar shows for a name: the first letter of each of its
 * first two words ("Research & Development" → "RD", "Elena Voss" → "EV"). A
 * single word of up to three characters is shown as it is, upper-cased
 * ("INL"), and a longer single word gives its first letter ("Prometheus" →
 * "P"). An email address counts only the part before the @, split at dots,
 * dashes and underscores ("elena.voss@example.com" → "EV"). A name with no
 * letters or digits gives "?".
 */
export function initials(name: string): string {
  const words = name
    .split("@")[0]
    .split(/[\s._-]+/)
    .map((word) => word.replace(/[^\p{L}\p{N}]/gu, ""))
    .filter(Boolean);
  if (words.length === 0) return "?";
  if (words.length === 1) {
    const [word] = words;
    return (word.length <= 3 ? word : word[0]).toUpperCase();
  }
  return (words[0][0] + words[1][0]).toUpperCase();
}
