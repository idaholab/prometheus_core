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

import { readdirSync } from "node:fs";
import js from "@eslint/js";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import { defineConfig, globalIgnores } from "eslint/config";
import globals from "globals";
import prettierConfig from "eslint-config-prettier";
import storybook from "eslint-plugin-storybook";
import tseslint from "typescript-eslint";

/* Folder rules (see the README's "Where code and tests go"):
 * - code outside a feature imports it only through its index.ts, so
 *   @/features/chat is fine and @/features/chat/store/chat is not
 * - anything outside the importer's own folder is imported with @/, never ../
 * A file inside a feature may import that feature's own files directly. */
const FEATURES = readdirSync(new URL("./src/features", import.meta.url), { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name);

const NO_PARENT_IMPORTS = {
  group: ["../*"],
  message: "Import code outside this folder with @/ instead of ../",
};

/** Deep imports into every feature except `own`, which may import its own files. */
function featureBoundary(own) {
  return FEATURES.filter((name) => name !== own).map((name) => ({
    group: [`@/features/${name}/*`],
    message: `Import from @/features/${name} (its index.ts); the files inside it are internal to that feature`,
  }));
}

/* Server data (see the README's "Server data"): screens read it through RTK Query.
 * In src/features, src/pages, src/layouts and src/app, @/lib/api/client may be
 * imported only for these names: none of them loads server data. The rule matches the
 * exact import string, so it lists the bare form and the .ts form the tsconfig allows. */
const SERVER_DATA_IMPORTS = ["@/lib/api/client", "@/lib/api/client.ts"].map((name) => ({
  name,
  allowImportNames: ["ApiError", "artifactContentUrl", "loginUrl", "logout"],
  message: 'Read server data through RTK Query; see "Server data" in platform/frontend/README.md',
}));

/* Files that still import api, each mapped to the api methods it may call today, with its
 * reason. The PPLT-504 subtask that moves a call to RTK Query deletes its method, and the file's
 * entry when none is left. */
const SERVER_DATA_ALLOWLIST = {
  // permanent: the signed-in session probe
  "src/app/session.ts": ["me", "setupStatus"],
  // permanent: sign-in and the public provider list
  "src/features/auth/Login.tsx": ["listAuthProviders", "login", "me"],
  // permanent: first-run setup
  "src/features/auth/SetupWizard.tsx": ["bootstrap"],
  "src/features/chat/store/chat.ts": [
    // permanent: the running turn
    "sendMessage",
    "getTurn",
    // permanent: the session check after the event stream closes (onStreamError)
    "me",
    // until PPLT-529: config and session setup
    "getConfig",
    "createSession",
    "resumeConversation",
  ],
  // until PPLT-529: uploads and slash commands
  "src/features/chat/Chat.tsx": ["uploadFile", "listCommands"],
  // until PPLT-529: the history list
  "src/features/chat/ChatHistory.tsx": ["getRecentConversations"],
  // until PPLT-529: rename and delete
  "src/features/chat/ChatHistoryItem.tsx": ["renameConversation", "deleteConversation"],
  // until PPLT-530: approval requests
  "src/features/user-approval/store.ts": ["listPendingInteractions", "answerInteraction"],
};

/* The method rule matches the identifier api, so an allowlisted file imports api under its own
 * name and not through a namespace. Elsewhere in the covered folders the paths rule already
 * rejects both. */
const CLIENT_IMPORT = "ImportDeclaration[source.value=/^@\\/lib\\/api\\/client(\\.ts)?$/]";
const SERVER_DATA_SYNTAX = [
  {
    selector: `${CLIENT_IMPORT} > ImportSpecifier[imported.name="api"][local.name!="api"]`,
    message: 'Import api under its own name; see "Server data" in platform/frontend/README.md',
  },
  {
    selector: `${CLIENT_IMPORT} > ImportNamespaceSpecifier`,
    message: 'Import api by name, not as a namespace; see "Server data" in platform/frontend/README.md',
  },
];

/** The import rules for a file in feature `own` (or none). `serverData` is false outside the
 * covered folders, true inside them, and an allowlisted file's api methods for that file. */
function importRules(own, serverData) {
  const rules = {
    "no-restricted-imports": [
      "error",
      {
        ...(serverData === true ? { paths: SERVER_DATA_IMPORTS } : {}),
        patterns: [NO_PARENT_IMPORTS, ...featureBoundary(own)],
      },
    ],
  };
  if (Array.isArray(serverData)) {
    rules["no-restricted-syntax"] = ["error", ...SERVER_DATA_SYNTAX];
    rules["no-restricted-properties"] = [
      "error",
      {
        object: "api",
        allowProperties: serverData,
        message: 'Read other server data through RTK Query; see "Server data" in platform/frontend/README.md',
      },
    ];
  }
  return rules;
}

const featureOf = (file) => file.match(/^src\/features\/([^/]+)\//)?.[1] ?? null;

export default defineConfig([
  globalIgnores([
    "dist",
    "dist-playground",
    "dist-storybook",
    "coverage",
    "public",
    "test-results",
    "test-results-full",
    "playwright-report",
    "playwright-report-full",
    "blob-report",
  ]),
  {
    files: ["**/*.{ts,tsx}"],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      reactHooks.configs.flat["recommended-latest"],
    ],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
    },
    plugins: { "react-refresh": reactRefresh },
    rules: {
      "react-refresh/only-export-components": ["warn", { allowConstantExport: true }],
      // react-hooks 7 adds rules for the React Compiler, which this app doesn't
      // use. This one flags setState called directly in an effect, which costs
      // an extra render but is correct; the five existing cases (auth reset,
      // chat prefill, viewer resets, text loading) work as intended. Rewriting
      // them changes behaviour, so it's left for when the compiler is adopted
      "react-hooks/set-state-in-effect": "off",
    },
  },
  {
    files: ["src/**/*.{ts,tsx}"],
    rules: importRules(null, false),
  },
  {
    files: ["src/{app,pages,layouts}/**/*.{ts,tsx}"],
    rules: importRules(null, true),
  },
  ...FEATURES.map((name) => ({
    files: [`src/features/${name}/**/*.{ts,tsx}`],
    rules: importRules(name, true),
  })),
  // After the folder blocks: an allowlisted file keeps its folder rules and may call only its own api methods
  ...Object.entries(SERVER_DATA_ALLOWLIST).map(([file, methods]) => ({
    files: [file],
    rules: importRules(featureOf(file), methods),
  })),
  // Playwright tests and their config, and the frontend's scripts, run in Node, not the browser
  {
    files: ["e2e/**/*.ts", "playwright.config.ts", "playwright.full.config.ts", "scripts/**/*.mjs"],
    languageOptions: { globals: globals.node },
  },
  // Story files (*.stories.tsx) and the Storybook config (.storybook/)
  ...storybook.configs["flat/recommended"],
  // Last: turns off ESLint rules that would fight Prettier's formatting
  prettierConfig,
]);
