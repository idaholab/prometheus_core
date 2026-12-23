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
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Plugin } from "vite";
import { test } from "vitest";

// vite.config.ts is type-checked apart from src (tsconfig.node.json), so it is loaded by its URL
const VITE_CONFIG = new URL("../../vite.config.ts", import.meta.url).href;
const { occtVendor } = (await import(/* @vite-ignore */ VITE_CONFIG)) as { occtVendor: () => Plugin };

// occt-import-js is LGPL-2.1: it ships as the npm package's own files, so they can be replaced
const OCCT_NAMES = [
  "occt-import-js.js",
  "occt-import-js.wasm",
  "occt-import-js-worker.js",
  "license.occt-import-js.txt",
  "license.occt.txt",
];
const DIST = new URL("../../node_modules/occt-import-js/dist/", import.meta.url);

const sha256 = (bytes: string | Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const packageHash = (name: string) => sha256(readFileSync(new URL(name, DIST)));

// A Vite hook is a function or { handler }
const hookFn = (hook: unknown) =>
  (typeof hook === "function" ? hook : (hook as { handler: unknown }).handler) as (
    ...args: unknown[]
  ) => unknown;

type Asset = { type: string; fileName: string; source: string | Uint8Array };

function emitBundle(): Map<string, Asset> {
  const assets = new Map<string, Asset>();
  const context = {
    emitFile: (asset: Asset) => {
      assets.set(asset.fileName, asset);
      return asset.fileName;
    },
  };
  hookFn(occtVendor().generateBundle).call(context, {}, {}, true);
  return assets;
}

type Answer = { headers: Map<string, unknown>; body: unknown; ended: boolean; passed: boolean };

/** Sends one request through the dev middleware that the plugin registers. */
function devRequest(method: string, url: string): Answer {
  let middleware: ((req: unknown, res: unknown, next: () => void) => void) | undefined;
  const server = { middlewares: { use: (fn: typeof middleware) => (middleware = fn) } };
  hookFn(occtVendor().configureServer).call(undefined, server);
  assert.ok(middleware, "the plugin registers a dev middleware");
  const answer: Answer = { headers: new Map(), body: undefined, ended: false, passed: false };
  const res = {
    setHeader: (name: string, value: unknown) => answer.headers.set(name.toLowerCase(), value),
    end: (body?: unknown) => {
      answer.body = body;
      answer.ended = true;
    },
  };
  middleware({ method, url }, res, () => (answer.passed = true));
  return answer;
}

test("the_build_emits_the_five_occt_files_unmodified_and_a_source_note", () => {
  const assets = emitBundle();

  assert.deepEqual(
    [...assets.keys()].sort(),
    [...OCCT_NAMES, "SOURCE.md"].map((name) => `vendor/occt/${name}`).sort(),
  );
  for (const name of OCCT_NAMES) {
    const asset = assets.get(`vendor/occt/${name}`);
    assert.equal(asset?.type, "asset", name);
    assert.equal(sha256(asset.source), packageHash(name), `${name} is the npm package's file, byte for byte`);
  }
  const source = String(assets.get("vendor/occt/SOURCE.md")?.source);
  assert.match(source, /0\.0\.23/);
  assert.match(source, /LGPL-2\.1/);
  assert.match(source, /https:\/\/github\.com\/kovacsv\/occt-import-js/);
});

test("the_dev_server_answers_the_wasm_with_its_type_and_the_package_bytes", () => {
  const answer = devRequest("GET", "/vendor/occt/occt-import-js.wasm");

  assert.equal(answer.passed, false);
  assert.equal(answer.headers.get("content-type"), "application/wasm");
  assert.ok(answer.body instanceof Uint8Array);
  assert.equal(sha256(answer.body), packageHash("occt-import-js.wasm"));
  assert.equal(answer.headers.get("content-length"), answer.body.length);
});

// The CAD loader probes the wasm with HEAD before it starts the worker
test("the_dev_server_answers_a_head_for_the_wasm_with_its_type_and_no_body", () => {
  const answer = devRequest("HEAD", "/vendor/occt/occt-import-js.wasm");

  assert.equal(answer.passed, false);
  assert.equal(answer.ended, true);
  assert.equal(answer.headers.get("content-type"), "application/wasm");
  assert.equal(
    answer.headers.get("content-length"),
    readFileSync(new URL("occt-import-js.wasm", DIST)).length,
  );
  assert.equal(answer.body, undefined);
});
