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

/* The Updates page's dates and PRs, from git (PPLT-694). Each entry in
 * src/dev/storybook-docs/updates.ts is dated by the first devel commit, on
 * devel's own line (each PR's merge), whose copy of the file has it, found by
 * its ticket and title. That merge's day in Mountain time is the entry's date,
 * and the PR number in its subject ("Merge pull request #598 from …") is its
 * PR. Storybook reads them when it starts or builds, as the
 * `virtual:update-dates` module. Without devel's history (a shallow clone, no devel branch, no git)
 * there are no dates, and every entry shows "In review". The app's What's new
 * page (PPLT-598) is to read the same entries; when it does, this plugin moves
 * to the app's vite.config.ts, so Storybook and the app both get it. */
import { execFileSync } from "node:child_process";
import path from "node:path";
import type { Plugin } from "vite";
import { type Merge, updateKey } from "../src/dev/storybook-docs/updates.ts";

/** The module the Updates story imports its dates and PRs from. */
export const UPDATE_DATES_MODULE = "virtual:update-dates";

/** The Updates file, from the frontend folder. */
export const UPDATES_FILE = "src/dev/storybook-docs/updates.ts";

/** Where devel is: upstream's in a fork, then the clone's own remote, then a
 * local branch. */
export const DEVEL_REFS = ["upstream/devel", "origin/devel", "devel"];

/** Runs git with these arguments and returns what it printed; throws if git
 * fails or isn't there. */
export type Git = (args: string[]) => string;

export interface Merges {
  /** Each merged entry's merge, by `updateKey`. */
  merges: Record<string, Merge>;
  /** Why there are no dates, when there aren't. */
  problem: string | null;
}

const STRING = String.raw`"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'`;
const ENTRY = new RegExp(String.raw`\btitle:\s*(${STRING})\s*,\s*ticket:\s*(${STRING})`, "g");

/** A string literal's text, in either quote Prettier writes. */
function unquote(literal: string): string {
  if (literal.startsWith('"')) return JSON.parse(literal) as string;
  return literal.slice(1, -1).replace(/\\(.)/g, "$1");
}

/** The key of every entry in a copy of updates.ts, in file order. Each entry
 * names its title, then its ticket. */
export function parseUpdateKeys(source: string): string[] {
  return [...source.matchAll(ENTRY)].map(([, title, ticket]) =>
    updateKey({ title: unquote(title), ticket: unquote(ticket) }),
  );
}

const MOUNTAIN = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Denver",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** A git timestamp's day in Mountain time, YYYY-MM-DD. */
export function mountainDay(iso: string): string {
  return MOUNTAIN.format(new Date(iso));
}

/** The PR a devel commit merged, from its subject: a merge commit's "Merge
 * pull request #598 from …" or a squash's "… (#598)". Null for a commit pushed
 * straight to devel. */
export function prNumber(subject: string): number | null {
  const match = /^Merge pull request #(\d+)\b/.exec(subject) ?? /\(#(\d+)\)$/.exec(subject);
  return match ? Number(match[1]) : null;
}

/** One devel commit's copy of updates.ts. */
export interface Copy {
  committed: string;
  subject: string;
  source: string;
}

/** Each key's merge from the first copy that has it. Copies are oldest first. */
export function firstMerges(copies: Copy[]): Record<string, Merge> {
  const merges: Record<string, Merge> = {};
  for (const { committed, subject, source } of copies) {
    for (const key of parseUpdateKeys(source)) {
      merges[key] ??= { day: mountainDay(committed), pr: prNumber(subject) };
    }
  }
  return merges;
}

/** Whether a git command succeeds. */
function succeeds(git: Git, args: string[]): boolean {
  try {
    git(args);
    return true;
  } catch {
    return false;
  }
}

/** Every entry's merge on devel, read with `git`. */
export function readMerges(git: Git, file = UPDATES_FILE, refs = DEVEL_REFS): Merges {
  const none = (problem: string): Merges => ({ merges: {}, problem });
  try {
    if (git(["rev-parse", "--is-shallow-repository"]).trim() === "true") {
      return none("this is a shallow clone, so devel's history isn't here");
    }
    const ref = refs.find((r) => succeeds(git, ["rev-parse", "--verify", "--quiet", `${r}^{commit}`]));
    if (!ref) return none(`there's no devel branch (looked for ${refs.join(", ")})`);
    const prefix = git(["rev-parse", "--show-prefix"]).trim();
    const commits = git(["log", "--first-parent", "--reverse", "--format=%H %cI %s", ref, "--", file])
      .split("\n")
      .filter(Boolean)
      .map((line) => line.split(" "));
    const copies = commits.map(([hash, committed, ...subject]) => ({
      committed,
      subject: subject.join(" "),
      source: git(["show", `${hash}:${prefix}${file}`]),
    }));
    return { merges: firstMerges(copies), problem: null };
  } catch (error) {
    return none(`git failed (${error instanceof Error ? error.message.split("\n")[0] : String(error)})`);
  }
}

/** git, run in the frontend folder. */
const runGit =
  (cwd: string): Git =>
  (args) =>
    execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      maxBuffer: 1 << 26,
    });

/** Serves `virtual:update-dates`: the merges, worked out once per start or
 * build. Says so in the log when there are none. */
export function updateDatesPlugin(git: Git = runGit(path.join(import.meta.dirname, ".."))): Plugin {
  const resolved = `\0${UPDATE_DATES_MODULE}`;
  return {
    name: "prometheus-update-dates",
    resolveId: (id) => (id === UPDATE_DATES_MODULE ? resolved : undefined),
    load(id) {
      if (id !== resolved) return undefined;
      const { merges, problem } = readMerges(git);
      if (problem) this.warn(`Updates: every entry shows "In review" because ${problem}.`);
      return `export default ${JSON.stringify(merges)};`;
    },
  };
}
