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

import assert from "node:assert/strict";
import { afterEach, beforeEach, test, vi } from "vitest";

import { CadParseError, CadParseTimeoutError, cadFormatOf } from "./cadModel.ts";
import {
  OCCT_WASM_URL,
  OCCT_WORKER_URL,
  occtLoader,
  occtParseTimeoutMs,
  resetOcctProbeForTests,
  setOcctParseTimeoutForTests,
} from "./occtLoader.ts";

// What occt-import-js 0.0.23 `ReadFile("step", <bytes>, null)` returns for
// platform/frontend/e2e/samples/cad/assembly.step, recorded in Node and trimmed. Plain number
// arrays, as the worker posts them. Each mesh keeps its real name, colour and first triangle
// (the first three vertices and normals); an index triple that pointed past them is reset to
// 0, 1, 2, and `brep_faces` keeps its first entry only.
const ASSEMBLY_STEP_RESULT = {
  success: true,
  root: {
    name: "",
    meshes: [],
    children: [
      {
        name: "sample-assembly",
        meshes: [],
        children: [
          { name: "base-plate", meshes: [0], children: [] },
          { name: "bracket", meshes: [1, 2, 3, 4, 5], children: [] },
        ],
      },
    ],
  },
  meshes: [
    {
      name: "base-plate",
      color: [0.550000011920929, 0.5699999928474426, 0.6000000238418579],
      attributes: {
        position: { array: [0, 0, 0, 0, 0, 8, 0, 80, 0] },
        normal: { array: [-1, 0, 0, -1, 0, 0, -1, 0, 0] },
      },
      index: { array: [1, 2, 0] },
      brep_faces: [{ first: 0, last: 1, color: null }],
    },
    {
      name: "upright",
      color: [0.1599999964237213, 0.41999998688697815, 0.7799999713897705],
      attributes: {
        position: { array: [0, 0, 8, 0, 0, 68, 0, 80, 8] },
        normal: { array: [-1, 0, 0, -1, 0, 0, -1, 0, 0] },
      },
      index: { array: [1, 2, 0] },
      brep_faces: [{ first: 0, last: 1, color: null }],
    },
    {
      name: "bolt",
      color: [0.800000011920929, 0.20000000298023224, 0.15000000596046448],
      attributes: {
        position: {
          array: [
            34, 20, 22, 33.88376726970421, 20.95726265715023, 22, 33.54182410261284, 21.858892688175075, 22,
          ],
        },
        normal: {
          array: [
            0.9927088742192477, 0.12053667925720311, 0, 0.9709418166215137, 0.23931566755169853, 0,
            0.8854560136909406, 0.4647231948359678, 0,
          ],
        },
      },
      index: { array: [0, 1, 2] },
      brep_faces: [{ first: 0, last: 51, color: null }],
    },
    {
      name: "washer",
      color: [0.8500000238418579, 0.75, 0.25],
      attributes: {
        position: {
          array: [
            37, 20, 9.5, 36.82449538527277, 21.5576465376942, 9.5, 36.30678207531693, 23.037186173822906, 9.5,
          ],
        },
        normal: {
          array: [
            0.9937122115951144, 0.11196446099877674, 0, 0.9825925091663702, 0.1857739511614496, 0,
            0.9166182823654707, 0.39976358567705284, 0,
          ],
        },
      },
      index: { array: [1, 0, 2] },
      brep_faces: [{ first: 0, last: 55, color: null }],
    },
    {
      name: "bolt",
      color: [0.800000011920929, 0.20000000298023224, 0.15000000596046448],
      attributes: {
        position: {
          array: [
            34, 60, 22, 33.88376726970421, 60.95726265715023, 22, 33.54182410261284, 61.858892688175075, 22,
          ],
        },
        normal: {
          array: [
            0.9927088742192477, 0.12053667925720311, 0, 0.9709418166215137, 0.23931566755169853, 0,
            0.8854560136909406, 0.4647231948359678, 0,
          ],
        },
      },
      index: { array: [0, 1, 2] },
      brep_faces: [{ first: 0, last: 51, color: null }],
    },
    {
      name: "washer",
      color: [0.8500000238418579, 0.75, 0.25],
      attributes: {
        position: {
          array: [
            37, 60, 9.5, 36.82449538527277, 61.5576465376942, 9.5, 36.30678207531693, 63.0371861738229, 9.5,
          ],
        },
        normal: {
          array: [
            0.9937122115951144, 0.11196446099877674, 0, 0.9825925091663702, 0.1857739511614496, 0,
            0.9166182823654707, 0.39976358567705284, 0,
          ],
        },
      },
      index: { array: [1, 0, 2] },
      brep_faces: [{ first: 0, last: 55, color: null }],
    },
  ],
};

/** What occt-import-js returns for a file it cannot read (recorded with a 3-byte "STEP" file). */
const FAILED_RESULT = { success: false };

/** A file that reads but holds no solids: no meshes and an empty root. */
const NO_SOLIDS_RESULT = { success: true, root: { name: "", meshes: [], children: [] }, meshes: [] };

/** How the fake worker answers a posted file: with a message, with `onerror`, or not at all. */
type WorkerAnswer = { message: unknown } | "error" | "silent";

/** A stand-in for the browser's `Worker`, recording each one the loader creates. */
class FakeWorker {
  static answer: WorkerAnswer = "silent";
  static created: FakeWorker[] = [];
  static onCreate: ((worker: FakeWorker) => void) | null = null;

  url: string;
  onmessage: ((event: MessageEvent<unknown>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  posted: { message: unknown; transfer: Transferable[] }[] = [];
  terminated = 0;

  constructor(url: string | URL) {
    this.url = String(url);
    FakeWorker.created.push(this);
    FakeWorker.onCreate?.(this);
  }

  postMessage(message: unknown, transfer: Transferable[]) {
    this.posted.push({ message, transfer });
    const answer = FakeWorker.answer;
    queueMicrotask(() => {
      if (answer === "silent") return;
      if (answer === "error") this.onerror?.({} as ErrorEvent);
      else this.onmessage?.({ data: answer.message } as MessageEvent<unknown>);
    });
  }

  terminate() {
    this.terminated += 1;
  }
}

/** The probe's requests; answers each with `status` and `contentType` (none when null), or
 * throws as a network failure. */
function stubFetch(status: number | "network-error", contentType: string | null = "application/wasm") {
  const calls: [string, RequestInit | undefined][] = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    calls.push([url, init]);
    if (status === "network-error") throw new TypeError("Failed to fetch");
    const headers = contentType === null ? undefined : new Headers({ "Content-Type": contentType });
    return new Response(null, { status, headers });
  });
  return calls;
}

beforeEach(() => {
  resetOcctProbeForTests();
  FakeWorker.answer = "silent";
  FakeWorker.created = [];
  FakeWorker.onCreate = null;
  vi.stubGlobal("Worker", FakeWorker);
});

afterEach(() => {
  setOcctParseTimeoutForTests(null);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** Resolves once the loader has created its worker (after the probe), with no timer involved. */
function nextWorker(): Promise<FakeWorker> {
  return new Promise((resolve) => {
    FakeWorker.onCreate = resolve;
  });
}

/** Lets every pending promise callback run. `setImmediate` is not among the faked timers. */
function flushPromises(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

/** Whether `promise` has settled yet, read after `flushPromises`. */
function settledFlag(promise: Promise<unknown>): { settled: boolean } {
  const flag = { settled: false };
  promise.then(
    () => (flag.settled = true),
    () => (flag.settled = true),
  );
  return flag;
}

test("a STEP assembly maps to a CadModel with typed arrays and the result's part tree", async () => {
  const probes = stubFetch(200);
  FakeWorker.answer = { message: ASSEMBLY_STEP_RESULT };
  const bytes = new ArrayBuffer(16);

  const model = await occtLoader.load(bytes, "step", undefined, "assembly.step");

  assert.equal(model.format, "step");
  assert.equal(model.meshes.length, 6);
  for (const mesh of model.meshes) {
    assert.ok(mesh.positions instanceof Float32Array, `${mesh.name} positions are a Float32Array`);
    assert.ok(mesh.normals instanceof Float32Array, `${mesh.name} normals are a Float32Array`);
    assert.ok(mesh.indices instanceof Uint32Array, `${mesh.name} indices are a Uint32Array`);
  }
  assert.deepEqual(
    model.meshes.map((mesh) => mesh.name),
    ["base-plate", "upright", "bolt", "washer", "bolt", "washer"],
  );
  assert.deepEqual(Array.from(model.meshes[0].positions), [0, 0, 0, 0, 0, 8, 0, 80, 0]);
  assert.deepEqual(Array.from(model.meshes[0].indices), [1, 2, 0]);
  assert.deepEqual(model.meshes[3].color, [0.8500000238418579, 0.75, 0.25]);

  assert.equal(model.root.name, "assembly.step", "the unnamed root takes the file name");
  assert.equal(model.root.children[0].name, "sample-assembly");
  assert.deepEqual(
    model.root.children[0].children.map((node) => [node.name, node.meshes]),
    [
      ["base-plate", [0]],
      ["bracket", [1, 2, 3, 4, 5]],
    ],
  );

  assert.deepEqual(probes, [[OCCT_WASM_URL, { method: "HEAD", signal: undefined }]]);
  assert.equal(FakeWorker.created.length, 1);
  const [worker] = FakeWorker.created;
  assert.equal(worker.url, "/vendor/occt/occt-import-js-worker.js");
  assert.equal(OCCT_WORKER_URL, "/vendor/occt/occt-import-js-worker.js");
  // occt-import-js's ReadFile fails on a bare ArrayBuffer, so the worker gets a Uint8Array
  // over the caller's whole buffer, and that buffer is transferred, not copied.
  assert.equal(worker.posted.length, 1);
  const [{ message, transfer }] = worker.posted;
  const { buffer, ...rest } = message as { buffer: unknown; format: string; params: null };
  assert.deepEqual(rest, { format: "step", params: null });
  assert.ok(buffer instanceof Uint8Array, "the file is posted as a Uint8Array");
  assert.equal(buffer.buffer, bytes);
  assert.equal(buffer.byteOffset, 0);
  assert.equal(buffer.byteLength, 16);
  assert.equal(transfer.length, 1);
  assert.equal(transfer[0], bytes);
  assert.equal(worker.terminated, 1, "the worker is terminated once after its reply");
});

test("a failed read rejects with CadParseError and terminates the worker", async () => {
  stubFetch(200);
  FakeWorker.answer = { message: FAILED_RESULT };

  await assert.rejects(occtLoader.load(new ArrayBuffer(3), "step", undefined, "broken.step"), CadParseError);

  assert.equal(FakeWorker.created.length, 1);
  assert.equal(FakeWorker.created[0].terminated, 1);
});

test("a worker error rejects with CadParseError and terminates the worker", async () => {
  stubFetch(200);
  FakeWorker.answer = "error";

  await assert.rejects(occtLoader.load(new ArrayBuffer(3), "iges"), CadParseError);

  assert.equal(FakeWorker.created.length, 1);
  assert.equal(FakeWorker.created[0].terminated, 1);
});

test("a file with no solids resolves to a model with no meshes and terminates the worker", async () => {
  stubFetch(200);
  FakeWorker.answer = { message: NO_SOLIDS_RESULT };

  const model = await occtLoader.load(new ArrayBuffer(8), "brep", undefined, "empty.brep");

  assert.deepEqual(model.meshes, []);
  assert.deepEqual(model.root, { name: "empty.brep", meshes: [], children: [] });
  assert.equal(FakeWorker.created[0].terminated, 1);
});

test("an abort during the parse rejects with an AbortError and terminates the worker once", async () => {
  stubFetch(200);
  const controller = new AbortController();

  const loading = occtLoader.load(new ArrayBuffer(8), "step", controller.signal, "assembly.step");
  await vi.waitFor(() => assert.equal(FakeWorker.created.length, 1));
  const [worker] = FakeWorker.created;
  controller.abort();

  await assert.rejects(
    loading,
    (error: unknown) => error instanceof DOMException && error.name === "AbortError",
  );
  assert.equal(worker.terminated, 1);
  // A reply that arrives after the abort settles nothing and terminates nothing again.
  worker.onmessage?.({ data: ASSEMBLY_STEP_RESULT } as MessageEvent<unknown>);
  assert.equal(worker.terminated, 1);
});

test("an already-aborted signal rejects with an AbortError and creates no worker", async () => {
  stubFetch(200);
  const controller = new AbortController();
  controller.abort();

  await assert.rejects(
    occtLoader.load(new ArrayBuffer(8), "step", controller.signal),
    (error: unknown) => error instanceof DOMException && error.name === "AbortError",
  );
  assert.equal(FakeWorker.created.length, 0);
});

test("an unreachable reader (wasm 404 or network error) rejects with CadParseError and creates no worker", async () => {
  FakeWorker.answer = { message: ASSEMBLY_STEP_RESULT };

  const notFound = stubFetch(404);
  await assert.rejects(occtLoader.load(new ArrayBuffer(8), "step"), CadParseError);
  assert.deepEqual(
    notFound.map(([url]) => url),
    [OCCT_WASM_URL],
  );

  stubFetch("network-error");
  await assert.rejects(occtLoader.load(new ArrayBuffer(8), "step"), CadParseError);

  assert.equal(FakeWorker.created.length, 0);
});

test("a page served in place of the wasm (HTML, or no Content-Type) rejects with CadParseError and creates no worker", async () => {
  FakeWorker.answer = { message: ASSEMBLY_STEP_RESULT };

  stubFetch(200, "text/html");
  await assert.rejects(
    occtLoader.load(new ArrayBuffer(8), "step"),
    (error: unknown) =>
      error instanceof CadParseError && error.message === "The CAD reader could not be loaded",
  );

  stubFetch(200, null);
  await assert.rejects(occtLoader.load(new ArrayBuffer(8), "step"), CadParseError);

  assert.equal(FakeWorker.created.length, 0);
});

test("a worker that never replies is terminated once at the timeout and rejects with CadParseTimeoutError, a CadParseError", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  setOcctParseTimeoutForTests(100);
  stubFetch(200);
  const created = nextWorker();

  const loading = occtLoader.load(new ArrayBuffer(8), "step");
  const flag = settledFlag(loading);
  const worker = await created;

  vi.advanceTimersByTime(99);
  await flushPromises();
  assert.equal(flag.settled, false, "still waiting just before the timeout");
  assert.equal(worker.terminated, 0);

  vi.advanceTimersByTime(1);
  await assert.rejects(
    loading,
    (error: unknown) =>
      error instanceof CadParseTimeoutError &&
      error instanceof CadParseError &&
      error.message === "Reading the CAD file took too long",
  );
  assert.equal(worker.terminated, 1);

  // A reply that arrives after the timeout settles nothing and terminates nothing again.
  worker.onmessage?.({ data: ASSEMBLY_STEP_RESULT } as MessageEvent<unknown>);
  assert.equal(worker.terminated, 1);
});

test("without a test override the wait for the reply follows the file's size", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  stubFetch(200);
  const created = nextWorker();

  const loading = occtLoader.load(new ArrayBuffer(10 * 1024 * 1024), "step");
  const flag = settledFlag(loading);
  const worker = await created;

  vi.advanceTimersByTime(89_999);
  await flushPromises();
  assert.equal(flag.settled, false, "a 10 MiB file gets 90 s");

  vi.advanceTimersByTime(1);
  await assert.rejects(loading, CadParseError);
  assert.equal(worker.terminated, 1);
});

test("occtParseTimeoutMs gives 30 s for a tiny file, 6 s more per MiB, and at most 30 min", () => {
  const MiB = 1024 * 1024;
  assert.equal(occtParseTimeoutMs(0), 30_000);
  assert.equal(occtParseTimeoutMs(MiB), 36_000);
  assert.equal(occtParseTimeoutMs(10 * MiB), 90_000);
  assert.equal(occtParseTimeoutMs(294 * MiB), 1_794_000);
  assert.equal(occtParseTimeoutMs(295 * MiB), 1_800_000);
  assert.equal(occtParseTimeoutMs(1024 * MiB), 1_800_000);
});

test("cadFormatOf reads the media type first, then the extension case-insensitively", () => {
  assert.equal(cadFormatOf("model/iges", "x"), "iges");
  assert.equal(cadFormatOf(null, "a.BRP"), "brep");
});

test("cadFormatOf is null when neither the media type nor the file name's extension names a CAD format", () => {
  assert.equal(cadFormatOf("text/plain", "notes.txt"), null);
  assert.equal(cadFormatOf("application/octet-stream", "model.stl"), null);
  assert.equal(cadFormatOf(null, "README"), null);
});

test("cadFormatOf takes the uri's CAD extension before the name's, as the backend does", () => {
  assert.equal(cadFormatOf(null, "file:///out/bracket.igs", "bracket.step"), "iges");
  assert.equal(cadFormatOf("application/octet-stream", "file:///out/part.brep", "Part"), "brep");
});

test("cadFormatOf falls back to the name's CAD extension when the uri has none", () => {
  assert.equal(cadFormatOf(null, "file:///out/part", "part.stp"), "step");
  assert.equal(cadFormatOf(null, "file:///out/part.stl", "part.IGES"), "iges");
  assert.equal(cadFormatOf(null, null, "part.step"), "step");
  assert.equal(cadFormatOf(null, undefined, "part.brp"), "brep");
});

test("cadFormatOf is null when neither the uri nor the name has a CAD extension", () => {
  assert.equal(cadFormatOf(null, "file:///out/notes.txt", "Notes"), null);
  assert.equal(cadFormatOf(null, null, undefined), null);
  assert.equal(cadFormatOf(null), null);
});

test("a mesh the reader posts without a normal attribute maps with null normals", async () => {
  stubFetch(200);
  // occt-import-js leaves `attributes.normal` out when a face's triangulation has no normals.
  FakeWorker.answer = {
    message: {
      success: true,
      root: { name: "part", meshes: [0], children: [] },
      meshes: [
        {
          name: "",
          attributes: { position: { array: [0, 0, 0, 1, 0, 0, 0, 1, 0] } },
          index: { array: [0, 1, 2] },
          brep_faces: [{ first: 0, last: 0, color: null }],
        },
      ],
    },
  };

  const model = await occtLoader.load(new ArrayBuffer(8), "brep");

  assert.equal(model.meshes.length, 1);
  assert.equal(model.meshes[0].normals, null);
  assert.equal(model.meshes[0].color, null);
  assert.deepEqual(Array.from(model.meshes[0].positions), [0, 0, 0, 1, 0, 0, 0, 1, 0]);
});

test("once the reader answered, a second load reads in a new worker without checking the reader again", async () => {
  const probes = stubFetch(200);
  FakeWorker.answer = { message: NO_SOLIDS_RESULT };

  await occtLoader.load(new ArrayBuffer(8), "step");
  await occtLoader.load(new ArrayBuffer(8), "step");

  assert.deepEqual(
    probes.map(([url, init]) => [url, init?.method]),
    [[OCCT_WASM_URL, "HEAD"]],
  );
  assert.equal(FakeWorker.created.length, 2);
});

test("an abort while the reader is being checked rejects with an AbortError, not a CadParseError, and creates no worker", async () => {
  // As the browser's fetch does, the check's request rejects once its signal aborts.
  vi.stubGlobal(
    "fetch",
    (_url: string, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) =>
        init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))),
      ),
  );
  const controller = new AbortController();

  const loading = occtLoader.load(new ArrayBuffer(8), "step", controller.signal);
  controller.abort();

  await assert.rejects(
    loading,
    (error: unknown) => error instanceof DOMException && error.name === "AbortError",
  );
  assert.equal(FakeWorker.created.length, 0);
});
