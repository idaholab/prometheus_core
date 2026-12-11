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

/* Which files a FileDrop takes, and how it names them in its error. */

/** Whether a file matches one of the accepted extensions or MIME types. */
export function isAccepted(file: File, accept: string[]): boolean {
  const name = file.name.toLowerCase();
  const type = file.type.toLowerCase();
  return accept.some((raw) => {
    const entry = raw.trim().toLowerCase();
    if (entry.startsWith(".")) return name.endsWith(entry);
    if (entry.endsWith("/*")) return type.startsWith(entry.slice(0, -1));
    return type === entry;
  });
}

/** How one `accept` entry reads: ".svg" and "image/svg+xml" are "SVG", and
 * "image/*" is "any image". A vendor type such as "application/vnd.ms-excel"
 * has no short name, so it reads as nothing. */
function typeName(raw: string): string | null {
  const entry = raw.trim().toLowerCase();
  if (entry.startsWith(".")) return entry.slice(1).toUpperCase();
  const [family, subtype = ""] = entry.split("/");
  if (subtype === "*") return `any ${family}`;
  const name = subtype.split("+")[0];
  return name && !name.includes(".") ? name.toUpperCase() : null;
}

/** The accepted types as words, e.g. "SVG or PNG", from the extensions and MIME types in `accept`. */
export function typeList(accept: string[]): string {
  const names = [...new Set(accept.map(typeName).filter((name) => name !== null))];
  if (names.length <= 2) return names.join(" or ");
  return `${names.slice(0, -1).join(", ")}, or ${names[names.length - 1]}`;
}
