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
 * The STEP, IGES and BREP loader: occt-import-js (OpenCascade compiled to wasm) reads
 * the file in a Web Worker. Its files are served unmodified under /vendor/occt/ and
 * never enter a Vite chunk, so this module only names their URLs.
 *
 * The worker reads inside an `async onmessage`, so a failure there (the wasm not
 * loading, `ReadFile` throwing on a truncated file) posts nothing and fires no `error`
 * event. The loader therefore checks the wasm is served before it starts a worker, and
 * stops a worker that has not replied in time.
 */
import { normalizeMime } from "@/lib/mime";
import {
  CadParseError,
  CadParseTimeoutError,
  type CadFormat,
  type CadLoader,
  type CadMesh,
  type CadModel,
  type CadNode,
} from "./cadModel";

/** A plain string, so Vite leaves the worker out of the bundle. */
export const OCCT_WORKER_URL = "/vendor/occt/occt-import-js-worker.js";

/** The wasm the worker loads. */
export const OCCT_WASM_URL = "/vendor/occt/occt-import-js.wasm";

/** The wait for the worker's reply: this much for any file, plus `OCCT_PARSE_MS_PER_MB`
 * per MB of it, at most `OCCT_PARSE_TIMEOUT_MAX_MS`. */
export const OCCT_PARSE_TIMEOUT_BASE_MS = 30_000;
// Measured: a 230 MB STEP assembly took 454 s (about 2 s per MB) on a fast machine; 3x for slower ones.
export const OCCT_PARSE_MS_PER_MB = 6_000;
export const OCCT_PARSE_TIMEOUT_MAX_MS = 30 * 60_000;

/** How long a worker may take to read a file of `byteLength` bytes before it is stopped. */
export function occtParseTimeoutMs(byteLength: number): number {
  const megabytes = byteLength / (1024 * 1024);
  return Math.min(OCCT_PARSE_TIMEOUT_BASE_MS + megabytes * OCCT_PARSE_MS_PER_MB, OCCT_PARSE_TIMEOUT_MAX_MS);
}

/** Set once the wasm answered; a failed check is never kept, so the next load asks again. */
let occtReachable = false;

/** A test's fixed wait for the worker's reply, in place of `occtParseTimeoutMs`. */
let parseTimeoutForTestsMs: number | null = null;

/** Forgets a successful wasm check, so each test starts unchecked. */
export function resetOcctProbeForTests(): void {
  occtReachable = false;
}

/** Makes every parse wait `ms` for the worker's reply; null restores the size rule. */
export function setOcctParseTimeoutForTests(ms: number | null): void {
  parseTimeoutForTestsMs = ms;
}

interface OcctMesh {
  name: string;
  color?: [number, number, number];
  attributes: { position: { array: ArrayLike<number> }; normal?: { array: ArrayLike<number> } };
  index: { array: ArrayLike<number> };
}

interface OcctNode {
  name: string;
  meshes: number[];
  children: OcctNode[];
}

/** What the occt-import-js worker posts back: `ReadFile`'s result. */
interface OcctResult {
  success: boolean;
  root: OcctNode;
  meshes?: OcctMesh[];
}

function toCadMesh(mesh: OcctMesh): CadMesh {
  const normal = mesh.attributes.normal;
  return {
    name: mesh.name,
    color: mesh.color ?? null,
    positions: new Float32Array(mesh.attributes.position.array),
    normals: normal ? new Float32Array(normal.array) : null,
    indices: new Uint32Array(mesh.index.array),
  };
}

function toCadNode(node: OcctNode): CadNode {
  return { name: node.name, meshes: node.meshes, children: node.children.map(toCadNode) };
}

/**
 * The `CadModel` of an occt-import-js result. An unnamed root takes `fileName`.
 * Throws a `CadParseError` when `success` is false or the `meshes` array or the root is
 * missing; an empty `meshes` array gives a model with no meshes.
 */
export function toCadModel(result: unknown, format: CadFormat, fileName = ""): CadModel {
  const occt = result as Partial<OcctResult> | null;
  if (!occt?.success || !Array.isArray(occt.meshes) || !occt.root) throw new CadParseError();
  const root = toCadNode(occt.root);
  return { format, root: { ...root, name: root.name || fileName }, meshes: occt.meshes.map(toCadMesh) };
}

/** Checks the wasm is served, so a missing file ends in a `CadParseError` instead of a
 * worker that never replies. A page in its place (a server's fallback to index.html
 * answers 200) fails on its type. Rejects with an `AbortError` when `signal` aborts. */
async function probeOcct(signal?: AbortSignal): Promise<void> {
  if (occtReachable) return;
  let response: Response;
  try {
    response = await fetch(OCCT_WASM_URL, { method: "HEAD", signal });
  } catch {
    if (signal?.aborted) throw new DOMException("aborted", "AbortError");
    throw new CadParseError("The CAD reader could not be loaded");
  }
  if (!response.ok || normalizeMime(response.headers.get("Content-Type")) !== "application/wasm") {
    throw new CadParseError("The CAD reader could not be loaded");
  }
  occtReachable = true;
}

/** Reads one file in a worker of its own, terminated once the parse settles: on the
 * reply, on a worker error, on abort, or when the reply is late. */
function parseInWorker(
  bytes: ArrayBuffer,
  format: CadFormat,
  signal?: AbortSignal,
  fileName?: string,
): Promise<CadModel> {
  return new Promise<CadModel>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("aborted", "AbortError"));
      return;
    }
    // Measured before the transfer below detaches `bytes`.
    const timeoutMs = parseTimeoutForTestsMs ?? occtParseTimeoutMs(bytes.byteLength);
    const worker = new Worker(OCCT_WORKER_URL);
    let settled = false;
    const settle = (finish: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(watchdog);
      worker.terminate();
      signal?.removeEventListener("abort", onAbort);
      finish();
    };
    const watchdog = setTimeout(() => settle(() => reject(new CadParseTimeoutError())), timeoutMs);
    const onAbort = () => settle(() => reject(new DOMException("aborted", "AbortError")));
    signal?.addEventListener("abort", onAbort);
    worker.onmessage = (event: MessageEvent<unknown>) =>
      settle(() => {
        try {
          resolve(toCadModel(event.data, format, fileName));
        } catch (error) {
          reject(error);
        }
      });
    worker.onerror = () => settle(() => reject(new CadParseError()));
    // ReadFile needs a Uint8Array, and the worker passes `buffer` on as it is. The bytes
    // move to the worker; the caller's copy is detached.
    worker.postMessage({ format, buffer: new Uint8Array(bytes), params: null }, [bytes]);
  });
}

/** Checks the reader is served, then parses the file in a worker. */
export const occtLoader: CadLoader = {
  async load(bytes, format, signal, fileName) {
    await probeOcct(signal);
    return parseInWorker(bytes, format, signal, fileName);
  },
};
