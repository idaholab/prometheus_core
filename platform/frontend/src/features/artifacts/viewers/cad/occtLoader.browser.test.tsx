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

/* The CAD loader in Chromium with the real occt-import-js worker, which the
 * occtVendor plugin of vite.config.ts serves from /vendor/occt/: each committed
 * sample parses into a CadModel, and bytes that are no CAD file reject. */
import assemblyStep from "@viewer-samples/cad/assembly.step?url";
import partBrep from "@viewer-samples/cad/part.brep?url";
import partIges from "@viewer-samples/cad/part.igs?url";
import { afterEach, beforeEach, expect, test } from "vitest";
import { CadParseError, type CadFormat, type CadNode } from "./cadModel";
import { occtLoader, resetOcctProbeForTests, setOcctParseTimeoutForTests } from "./occtLoader";

/** Loading the wasm and starting a worker takes a while on a cold browser. */
const WASM_TIMEOUT = 60_000;

/** How long a truncated file's parse may wait for the worker's reply in these tests. */
const TRUNCATED_PARSE_BOUND = 5_000;

const bytesOf = async (url: string) => (await fetch(url)).arrayBuffer();

/** The first node named `name` in the tree under `node`. */
function findNode(node: CadNode, name: string): CadNode | undefined {
  if (node.name === name) return node;
  for (const child of node.children) {
    const found = findNode(child, name);
    if (found) return found;
  }
  return undefined;
}

/** The meshes of `node` and of every node under it. */
const subtreeMeshes = (node: CadNode): number =>
  node.meshes.length + node.children.reduce((sum, child) => sum + subtreeMeshes(child), 0);

// Each test checks that the reader is served again, so none relies on another's probe
beforeEach(() => resetOcctProbeForTests());
afterEach(() => setOcctParseTimeoutForTests(null));

test(
  "a STEP assembly parses into 6 meshes, 5 of them under its bracket",
  async () => {
    const model = await occtLoader.load(await bytesOf(assemblyStep), "step", undefined, "assembly.step");

    expect(model.format).toBe("step");
    expect(model.meshes).toHaveLength(6);
    const bracket = findNode(model.root, "bracket");
    expect(bracket, "the part tree has a bracket node").toBeDefined();
    expect(subtreeMeshes(bracket!)).toBe(5);
  },
  WASM_TIMEOUT,
);

test.each<[string, string, CadFormat]>([
  ["IGES", partIges, "iges"],
  ["BREP", partBrep, "brep"],
])(
  "a %s part parses into one mesh of 12 triangles",
  async (_label, url, format) => {
    const model = await occtLoader.load(await bytesOf(url), format);

    expect(model.format).toBe(format);
    expect(model.meshes).toHaveLength(1);
    expect(model.meshes[0].indices.length / 3).toBe(12);
  },
  WASM_TIMEOUT,
);

test(
  "bytes that are no STEP file reject with a CadParseError",
  async () => {
    const garbage = new TextEncoder().encode("this is not a STEP file").buffer;

    await expect(occtLoader.load(garbage, "step")).rejects.toBeInstanceOf(CadParseError);
  },
  WASM_TIMEOUT,
);

// The reader throws inside the worker on some truncated files and the worker then never
// replies, so the load ends on the loader's bound instead of hanging
test.each<[string, string, CadFormat]>([
  ["STEP", assemblyStep, "step"],
  ["BREP", partBrep, "brep"],
])(
  "a truncated %s file rejects with a CadParseError instead of hanging",
  async (_label, url, format) => {
    setOcctParseTimeoutForTests(TRUNCATED_PARSE_BOUND);
    const bytes = await bytesOf(url);
    const firstHalf = bytes.slice(0, Math.floor(bytes.byteLength / 2));

    await expect(occtLoader.load(firstHalf, format)).rejects.toBeInstanceOf(CadParseError);
  },
  WASM_TIMEOUT,
);
