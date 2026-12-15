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
import path from "node:path";
import { expect, test, vi } from "vitest";
import { updateKey, UPDATES } from "../src/dev/storybook-docs/updates";
import {
  firstMerges,
  type Git,
  mountainDay,
  parseUpdateKeys,
  prNumber,
  readMerges,
  UPDATE_DATES_MODULE,
  updateDatesPlugin,
  UPDATES_FILE,
} from "./updateDates";

const entry = (title: string, ticket: string) =>
  `  {\n    title: ${title},\n    ticket: ${ticket},\n    summary: "x",\n  },\n`;

test("finds every entry in the real updates.ts, by ticket and title", () => {
  const source = readFileSync(path.join(import.meta.dirname, "..", UPDATES_FILE), "utf8");
  expect(parseUpdateKeys(source)).toEqual(UPDATES.map(updateKey));
});

test("reads titles in either quote, a title wrapped onto its own line, and escapes", () => {
  const source = [
    entry(`"Avatar"`, `"PPLT-592"`),
    entry(`'The "Theme" card'`, `"PPLT-645"`),
    `  {\n    title:\n      "A long one with a \\"quote\\"",\n    ticket: "PPLT-1",\n  },\n`,
    // The interface's fields aren't entries
    "  title: string;\n  ticket: string;\n",
  ].join("");
  expect(parseUpdateKeys(source)).toEqual([
    "PPLT-592 Avatar",
    'PPLT-645 The "Theme" card',
    'PPLT-1 A long one with a "quote"',
  ]);
});

test("a merge's day is Mountain time's, not UTC's", () => {
  // 8:19pm Mountain on the 11th is already the 12th in UTC
  expect(mountainDay("2026-12-12T03:19:59Z")).toBe("2026-12-11");
  expect(mountainDay("2026-12-14T20:57:27Z")).toBe("2026-12-14");
  // Summer time
  expect(mountainDay("2026-07-02T05:30:00Z")).toBe("2026-07-01");
});

test("each entry gets the day and PR of the first copy that has it, and later edits don't move it", () => {
  const merges = firstMerges([
    {
      committed: "2026-12-10T16:47:00Z",
      subject: "Merge pull request #587 from adampluth/feat/PPLT-511-storybook-docs",
      source: entry(`"Storybook"`, `"PPLT-506"`),
    },
    {
      committed: "2026-12-11T18:53:45Z",
      subject: "Merge pull request #607 from adampluth/feat/PPLT-592-avatar",
      source: entry(`"Avatar"`, `"PPLT-592"`) + entry(`"Storybook"`, `"PPLT-506"`),
    },
    {
      committed: "2026-12-12T22:49:57Z",
      subject: "Merge pull request #621 from adampluth/feat/PPLT-644-ink-tokens",
      source: entry(`"Avatar"`, `"PPLT-592"`) + entry(`"Storybook"`, `"PPLT-506"`),
    },
  ]);
  expect(merges).toEqual({
    "PPLT-506 Storybook": { day: "2026-12-10", pr: 587 },
    "PPLT-592 Avatar": { day: "2026-12-11", pr: 607 },
  });
});

test("the PR comes from a merge's subject or a squash's, and a direct push has none", () => {
  expect(prNumber("Merge pull request #598 from samthuey/feat/PPLT-484-small-screen-layout")).toBe(598);
  expect(prNumber("Drawer for small screens (#598)")).toBe(598);
  expect(prNumber("Update LLM configs")).toBeNull();
  expect(prNumber("Mention #12 in passing")).toBeNull();
});

/** A fake git: each command's output by its arguments, joined with spaces. A
 * command not listed fails, as git does. */
function fakeGit(outputs: Record<string, string>): Git {
  return (args) => {
    const output = outputs[args.join(" ")];
    if (output === undefined) throw new Error(`fatal: no ${args[0]}`);
    return output;
  };
}

const LOG = `log --first-parent --reverse --format=%H %cI %s upstream/devel -- ${UPDATES_FILE}`;
const history = {
  "rev-parse --is-shallow-repository": "false\n",
  "rev-parse --verify --quiet upstream/devel^{commit}": "abc\n",
  "rev-parse --show-prefix": "platform/frontend/\n",
  [LOG]:
    "aaa 2026-12-10T16:47:00Z Merge pull request #587 from a/b\nbbb 2026-12-12T03:19:59Z Merge pull request #608 from a/c\n",
  [`show aaa:platform/frontend/${UPDATES_FILE}`]: entry(`"Storybook"`, `"PPLT-506"`),
  [`show bbb:platform/frontend/${UPDATES_FILE}`]:
    entry(`"SaveBar"`, `"PPLT-588"`) + entry(`"Storybook"`, `"PPLT-506"`),
};

test("dates merged entries from devel's history, with their PRs, and leaves an unmerged one out", () => {
  const { merges, problem } = readMerges(fakeGit(history));
  expect(problem).toBeNull();
  expect(merges).toEqual({
    "PPLT-506 Storybook": { day: "2026-12-10", pr: 587 },
    "PPLT-588 SaveBar": { day: "2026-12-11", pr: 608 },
  });
  expect(merges["PPLT-694 Not merged yet"]).toBeUndefined();
});

test("uses the first devel it finds: upstream's, then origin's, then a local branch", () => {
  const git = fakeGit({
    "rev-parse --is-shallow-repository": "false\n",
    "rev-parse --verify --quiet devel^{commit}": "abc\n",
    "rev-parse --show-prefix": "\n",
    [`log --first-parent --reverse --format=%H %cI %s devel -- ${UPDATES_FILE}`]:
      "aaa 2026-12-10T16:47:00Z Update the docs\n",
    [`show aaa:${UPDATES_FILE}`]: entry(`"Storybook"`, `"PPLT-506"`),
  });
  // Pushed straight to devel, so a day but no PR
  expect(readMerges(git).merges).toEqual({ "PPLT-506 Storybook": { day: "2026-12-10", pr: null } });
});

test("a shallow clone has no dates, and says why", () => {
  const result = readMerges(fakeGit({ ...history, "rev-parse --is-shallow-repository": "true\n" }));
  expect(result).toEqual({ merges: {}, problem: "this is a shallow clone, so devel's history isn't here" });
});

test("no devel branch, or no git, means no dates", () => {
  const noDevel = fakeGit({ "rev-parse --is-shallow-repository": "false\n" });
  expect(readMerges(noDevel).problem).toBe(
    "there's no devel branch (looked for upstream/devel, origin/devel, devel)",
  );
  expect(readMerges(fakeGit({})).problem).toBe("git failed (fatal: no rev-parse)");
  const notAnError: Git = () => {
    throw "spawn git ENOENT";
  };
  expect(readMerges(notAnError).problem).toBe("git failed (spawn git ENOENT)");
});

/** Runs the plugin's hooks the way Vite would. */
function serve(git: Git) {
  const plugin = updateDatesPlugin(git);
  const warn = vi.fn();
  const resolveId = plugin.resolveId as (id: string) => string | undefined;
  const load = plugin.load as (this: { warn: typeof warn }, id: string) => string | undefined;
  return { resolveId, load: (id: string) => load.call({ warn }, id), warn };
}

test("serves the merges as the virtual:update-dates module, and nothing else", () => {
  const { resolveId, load, warn } = serve(fakeGit(history));
  const id = resolveId(UPDATE_DATES_MODULE);
  expect(id).toBe(`\0${UPDATE_DATES_MODULE}`);
  expect(resolveId("./other")).toBeUndefined();
  expect(load(id!)).toBe(
    'export default {"PPLT-506 Storybook":{"day":"2026-12-10","pr":587},"PPLT-588 SaveBar":{"day":"2026-12-11","pr":608}};',
  );
  expect(load("./other")).toBeUndefined();
  expect(warn).not.toHaveBeenCalled();
});

test("a shallow clone still builds, with every entry in review and a note in the log", () => {
  const { load, warn } = serve(fakeGit({ "rev-parse --is-shallow-repository": "true\n" }));
  expect(load(`\0${UPDATE_DATES_MODULE}`)).toBe("export default {};");
  expect(warn).toHaveBeenCalledWith(
    `Updates: every entry shows "In review" because this is a shallow clone, so devel's history isn't here.`,
  );
});

test("by default it runs the real git in the frontend folder", () => {
  const { load } = serve(undefined as unknown as Git);
  expect(load(`\0${UPDATE_DATES_MODULE}`)).toMatch(/^export default \{.*\};$/);
});
