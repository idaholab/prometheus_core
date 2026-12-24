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

import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";
import tailwindcss from "@tailwindcss/vite";
import { nodePolyfills } from "vite-plugin-node-polyfills";
import { playwright } from "@vitest/browser-playwright";
import type { BrowserCommand } from "vitest/node";
import type { Request } from "@playwright/test";
import type { Plugin } from "vite";

const BACKEND_TARGET = process.env.VITE_BACKEND_URL || "http://localhost:8600";

// Commands the browser tests (*.browser.test.tsx) call through `commands` from
// "vitest/browser" (typed in src/test/browserCommands.d.ts). They run in Node with
// the Playwright page, so a test can see what the page itself can't: requests made
// by a cross-origin frame, which the page's own Performance timeline never lists.
// They live here, not in a module of their own, because the frontend image's build
// stage copies vite.config.ts alone.
interface RequestLog {
  started: Set<Request>;
  blocked: Set<Request>;
  onRequest: (request: Request) => void;
  onFailed: (request: Request) => void;
}

const logs = new Map<string, RequestLog>();

/** Start recording every request whose URL starts with `prefix`. */
const startRequestLog: BrowserCommand<[prefix: string]> = (context, prefix) => {
  if (context.provider.name !== "playwright") throw new Error("startRequestLog needs Playwright");
  const log: RequestLog = {
    started: new Set(),
    blocked: new Set(),
    onRequest: (request) => {
      if (request.url().startsWith(prefix)) log.started.add(request);
    },
    // Chromium reports a load the page's CSP refuses as a request that fails with "csp".
    onFailed: (request) => {
      if (request.url().startsWith(prefix) && request.failure()?.errorText === "csp")
        log.blocked.add(request);
    },
  };
  logs.set(prefix, log);
  context.page.context().on("request", log.onRequest);
  context.page.context().on("requestfailed", log.onFailed);
};

/** Stop recording for `prefix`: the URLs of the requests that the CSP did not block. */
const stopRequestLog: BrowserCommand<[prefix: string]> = (context, prefix) => {
  if (context.provider.name !== "playwright") throw new Error("stopRequestLog needs Playwright");
  const log = logs.get(prefix);
  if (!log) return [];
  context.page.context().off("request", log.onRequest);
  context.page.context().off("requestfailed", log.onFailed);
  logs.delete(prefix);
  return [...log.started].filter((request) => !log.blocked.has(request)).map((request) => request.url());
};

// OpenCascade, for the CAD viewer: occt-import-js (LGPL-2.1) is served and shipped as its own
// unmodified files under /vendor/occt/, never in a chunk, so a build of the same API can replace
// them (THIRD_PARTY_NOTICES.md). The viewer's worker loads them by URL. It lives here for the
// same reason as the commands above.
const OCCT_FILES = new Map([
  ["occt-import-js.js", "text/javascript"],
  ["occt-import-js.wasm", "application/wasm"],
  ["occt-import-js-worker.js", "text/javascript"],
  ["license.occt-import-js.txt", "text/plain; charset=utf-8"],
  ["license.occt.txt", "text/plain; charset=utf-8"],
]);
const OCCT_MISSING = "occt-import-js is not installed: run `npm install` in platform/frontend";

/** The package's package.json, or null when node_modules predates it (a pull without `npm install`,
 * or an old node_modules volume). Resolved in the hooks, so only /vendor/occt/ fails then. */
function occtPackage(): string | null {
  try {
    return createRequire(import.meta.url).resolve("occt-import-js/package.json");
  } catch {
    return null;
  }
}

const occtFile = (pkg: string, name: string) => readFileSync(path.join(path.dirname(pkg), "dist", name));

/** vendor/occt/SOURCE.md: what the files are and where they come from, from the package's package.json. */
function occtSource(packageJson: string): string {
  const pkg = JSON.parse(readFileSync(packageJson, "utf8")) as {
    name: string;
    version: string;
    license: string;
    repository: string;
  };
  const repository = `https://github.com/${pkg.repository.replace(/^github:/, "")}`;
  return [
    "# OpenCascade for the CAD viewer",
    "",
    `These files are ${pkg.name} ${pkg.version}, copied unmodified from its npm package's dist/ folder.`,
    "They may be replaced by a build of the same API.",
    "",
    `- ${pkg.name}: ${pkg.license} (license.occt-import-js.txt), ${repository} at release ${pkg.version}`,
    "- OpenCascade 7.6, which it is built from: LGPL-2.1 with the Open CASCADE exception 1.0 (license.occt.txt)",
    "",
  ].join("\n");
}

/** Serves the OpenCascade files at /vendor/occt/<name> in dev (GET and HEAD) and emits them, as they
 * are, into the build. */
export function occtVendor(): Plugin {
  return {
    name: "prometheus-occt-vendor",
    configureServer(server) {
      let warned = false;
      server.middlewares.use((req, res, next) => {
        const name = req.url?.split("?")[0].match(/^\/vendor\/occt\/([^/]+)$/)?.[1];
        const type = name && OCCT_FILES.get(name);
        if (!name || !type || (req.method !== "GET" && req.method !== "HEAD")) return next();
        const pkg = occtPackage();
        if (!pkg) {
          if (!warned) server.config.logger.warn(OCCT_MISSING);
          warned = true;
          res.statusCode = 404;
          res.setHeader("Content-Type", "text/plain; charset=utf-8");
          return res.end(OCCT_MISSING);
        }
        // The CAD loader probes the wasm with HEAD before it starts the worker
        const bytes = occtFile(pkg, name);
        res.setHeader("Content-Type", type);
        res.setHeader("Content-Length", bytes.length);
        res.end(req.method === "HEAD" ? undefined : bytes);
      });
    },
    generateBundle() {
      // A bundle without the files has no CAD viewer, so it fails rather than ship
      const pkg = occtPackage();
      if (!pkg) return this.error(OCCT_MISSING);
      for (const name of OCCT_FILES.keys()) {
        this.emitFile({ type: "asset", fileName: `vendor/occt/${name}`, source: occtFile(pkg, name) });
      }
      this.emitFile({ type: "asset", fileName: "vendor/occt/SOURCE.md", source: occtSource(pkg) });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), nodePolyfills({ include: ["events"] }), occtVendor()],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
      // The shared viewer samples, imported by the viewer playground's cases
      "@viewer-samples": path.resolve(import.meta.dirname, "./e2e/samples"),
    },
  },
  // The heavy viewers load on demand in dev as in production
  // (features/artifacts/elements.ts), so the first page doesn't fetch their
  // libraries. Those libraries are reachable only through lazy imports (mermaid
  // through a second one inside viewers/MermaidElement.tsx). Vite's start-up
  // scan follows those today, but when it misses one (it has missed mermaid),
  // Vite finds it when the first diagram, IFC model or mesh mounts and then
  // hard-reloads the page ("optimized dependencies changed, reloading") in the
  // middle of a live conversation. Naming them here puts them in the first
  // optimize pass, so there is never a second one. It costs the first page
  // nothing: Vite bundles them at start-up, and the browser fetches them only
  // when a viewer mounts. vtk.js has no package entry, so each module the mesh
  // viewer imports is listed (viewers/mesh/MeshViewerEngine.ts); keep the two
  // in step.
  //
  // The rest are for the browser tests (`--project browser`). A test that asks
  // for a file that isn't there (PdfViewerElement's "/spec.pdf" in
  // viewerSurfaces.browser.test.tsx) gets the app's index.html back from Vite's
  // SPA fallback, which pulls in src/main.tsx and the whole app. Vite then
  // finds these mid-run, bundles again and reloads, and the test files loading
  // at that moment fail ("Failed to import test file", "iframe did not become
  // ready"). The dev server finds them from main.tsx anyway, so listing them
  // costs `npm run dev` nothing. When a run logs "optimized dependencies
  // changed. reloading", add the packages from the "dependencies optimized:"
  // line just above it (PPLT-629, same fix as Storybook's in PPLT-630).
  optimizeDeps: {
    include: [
      "mermaid",
      // IFC viewer (viewers/ifc/IFCViewerEngine.ts)
      "@thatopen/components",
      "@thatopen/fragments",
      "camera-controls",
      "three",
      "web-ifc",
      // Mesh viewer (viewers/mesh/MeshViewerEngine.ts)
      "@kitware/vtk.js/Rendering/Profiles/Geometry",
      "@kitware/vtk.js/Rendering/Misc/FullScreenRenderWindow",
      "@kitware/vtk.js/Rendering/Core/ColorTransferFunction",
      "@kitware/vtk.js/Rendering/Core/Mapper",
      "@kitware/vtk.js/Rendering/Core/Actor",
      "@kitware/vtk.js/Rendering/Core/CellPicker",
      "@kitware/vtk.js/IO/XML/XMLPolyDataReader",
      // CAD viewer (viewers/cad/CadScene.ts)
      "three/examples/jsm/controls/OrbitControls.js",
      // Browser tests, below
      "@reduxjs/toolkit",
      "react-dom/client",
      "react-redux",
    ],
  },
  test: {
    // Off by default; `npm run test:coverage` turns it on. Every source file
    // counts, tested or not, so the total reflects the whole app. main.tsx is
    // the exception: it only starts the app, no unit test can load it, and
    // each piece it calls is tested on its own
    coverage: {
      provider: "v8",
      include: ["src/**/*.{ts,tsx}"],
      exclude: [
        "src/**/*.test.{ts,tsx}",
        "src/**/*.stories.{ts,tsx}",
        "src/test/**",
        "src/**/*.d.ts",
        "src/main.tsx",
      ],
      reporter: ["text-summary", "json-summary", "cobertura"],
    },
    // Logic tests (*.test.ts) run in Node; component tests (*.test.tsx) get a DOM
    projects: [
      {
        extends: true,
        test: { name: "unit", environment: "node", include: ["src/**/*.test.ts", ".storybook/**/*.test.ts"] },
      },
      {
        extends: true,
        test: {
          name: "component",
          environment: "jsdom",
          include: ["src/**/*.test.tsx"],
          exclude: ["src/**/*.browser.test.tsx"],
          setupFiles: ["src/test/setup.ts"],
        },
      },
      // What jsdom can't show: the app's real CSS (Tailwind + DaisyUI) in
      // Chromium, for how a component looks (colors, hover, overflow).
      // `make e2e-browsers` installs the browser
      {
        extends: true,
        test: {
          name: "browser",
          include: ["src/**/*.browser.test.tsx"],
          setupFiles: ["src/test/browser-setup.ts"],
          browser: {
            enabled: true,
            // CopyButton.browser.test.tsx writes to the real clipboard, which needs the grant.
            // Every browser test gets it, so none sees a real denial: test one with a stub.
            provider: playwright({ contextOptions: { permissions: ["clipboard-read", "clipboard-write"] } }),
            headless: true,
            screenshotFailures: false,
            instances: [{ browser: "chromium" }],
            commands: { startRequestLog, stopRequestLog },
          },
        },
      },
    ],
  },
  server: {
    port: 5150,
    watch: {
      // Vite appends this to its own defaults (.git, node_modules, test-results,
      // cacheDir) rather than replacing them. Without it, everything else in this
      // bind-mounted tree is polled too. A leftover Python .venv from the removed
      // Chainlit frontend put ~9.4k files under the watcher; at `interval: 100`
      // that is ~95k stat() calls/second through Docker's filesystem bridge, which
      // pinned frontend-dev at ~58% CPU while idle. The starved event loop let the
      // HMR websocket close uncleanly, and Vite's client answers an unclean close
      // by calling location.reload() -- silently destroying the live conversation,
      // since the transcript lives only in module memory.
      ignored: ["**/.venv/**", "**/__pycache__/**", "**/.*_cache/**", "**/tests/**", "**/dist/**"],
      // Polling (also forced by CHOKIDAR_USEPOLLING in docker-compose.yml) is here
      // because host filesystem events don't reliably reach the container on
      // Docker Desktop. 1000ms is ample for a hand-edit workflow and costs ~10x
      // less than the old 100ms; worth retesting whether polling can be dropped
      // entirely now that the watched tree is small.
      usePolling: true,
      interval: 1000,
    },
    proxy: {
      // The backend owns the entire client-facing surface (backend/CONTRACT.md).
      // `/api/events` is SSE -- disable timeouts so the long-lived stream isn't
      // cut, and rely on http-proxy's default pass-through streaming.
      "/api": {
        target: BACKEND_TARGET,
        changeOrigin: true,
        ws: false,
        timeout: 0,
        proxyTimeout: 0,
      },
    },
  },
});
