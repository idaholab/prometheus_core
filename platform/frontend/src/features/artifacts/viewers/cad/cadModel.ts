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
 * The model every CAD loader returns: the meshes of the parts and the part tree over
 * them. It is the CAD viewer's contract with its loaders, so it imports no renderer:
 * a later OBJ or glTF loader returns the same shape.
 */
import { normalizeMime } from "@/lib/mime";

/** A CAD format a loader reads. */
export type CadFormat = "step" | "iges" | "brep";

/** One triangulated part. */
export interface CadMesh {
  /** The part's name, "" when the file has none. */
  name: string;
  /** Linear RGB, each 0..1; null when the part is unstyled. */
  color: [number, number, number] | null;
  /** xyz per vertex. */
  positions: Float32Array;
  /** xyz per vertex; null when the file gives none. */
  normals: Float32Array | null;
  /** Three vertex indices per triangle. */
  indices: Uint32Array;
}

/** An assembly or a part in the part tree. */
export interface CadNode {
  name: string;
  /** Indices into `CadModel.meshes`. */
  meshes: number[];
  /** Any depth. */
  children: CadNode[];
}

export interface CadModel {
  format: CadFormat;
  root: CadNode;
  meshes: CadMesh[];
}

export interface CadLoader {
  /**
   * Reads `bytes` as `format`. Rejects with a `CadParseError` when the file cannot be
   * read (a `CadParseTimeoutError` when the read took too long), and with an
   * `AbortError` `DOMException` when `signal` aborts. `fileName`
   * names the root when the file leaves it unnamed.
   */
  load(bytes: ArrayBuffer, format: CadFormat, signal?: AbortSignal, fileName?: string): Promise<CadModel>;
}

/** A file the loader could not read: not the format it claims, truncated, or the
 * reader failed. */
export class CadParseError extends Error {
  constructor(message = "The CAD file could not be read") {
    super(message);
    this.name = "CadParseError";
  }
}

/** A read the loader stopped because it took too long: the file may be fine. */
export class CadParseTimeoutError extends CadParseError {
  constructor(message = "Reading the CAD file took too long") {
    super(message);
    this.name = "CadParseTimeoutError";
  }
}

const FORMAT_BY_MIME: Record<string, CadFormat> = {
  "model/step": "step",
  "application/step": "step",
  "application/x-step": "step",
  "model/iges": "iges",
  "application/iges": "iges",
  "model/x-brep": "brep",
};

const FORMAT_BY_EXTENSION: Record<string, CadFormat> = {
  stp: "step",
  step: "step",
  igs: "iges",
  iges: "iges",
  brep: "brep",
  brp: "brep",
};

/**
 * The format of a CAD file: by its media type first, the primary renderer key of the
 * format contract, then by the extension, case-insensitive, of the first of `filenames`
 * that has a CAD one (the artifact's URI, then its name, the backend's order), as the
 * fallback for a generic or missing media type. Null when none names one.
 */
export function cadFormatOf(
  mimeType: string | null,
  ...filenames: (string | null | undefined)[]
): CadFormat | null {
  const byMime = FORMAT_BY_MIME[normalizeMime(mimeType)];
  if (byMime) return byMime;
  for (const filename of filenames) {
    const extension = filename && /\.([^./\\]+)$/.exec(filename)?.[1].toLowerCase();
    const byExtension = extension && FORMAT_BY_EXTENSION[extension];
    if (byExtension) return byExtension;
  }
  return null;
}
