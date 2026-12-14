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
import { test } from "vitest";

import type { SlashCommand } from "@/lib/api/types";

import { completion, filterCommands, slashMenuAction, slashQuery } from "./slashCommands.ts";
import type { SlashMenuAction } from "./slashCommands.ts";

function command(name: string, kind: SlashCommand["kind"] = "builtin"): SlashCommand {
  return { name, usage: `/${name}`, description: `The ${name} command.`, kind };
}

// The built-ins, then a made-up workflow command. "aggregate" sorts between
// "agents" and "artifacts", so a sorted result differs from list order.
const LIST: SlashCommand[] = [
  command("agents"),
  command("artifacts"),
  command("forget"),
  command("help"),
  command("tasks"),
  command("workflows"),
  command("aggregate", "workflow"),
];

const names = (commands: SlashCommand[]) => commands.map((c) => c.name);

test("slashQuery returns the typed name while the input is one token that starts with /", () => {
  assert.equal(slashQuery("/"), "");
  assert.equal(slashQuery("/He"), "He");
});

test("slashQuery is null once the input holds a space or newline, or does not start with /", () => {
  assert.equal(slashQuery("/help me"), null);
  assert.equal(slashQuery("hi /x"), null);
  assert.equal(slashQuery("/a\nb"), null);
  assert.equal(slashQuery(""), null);
});

test("filterCommands keeps a case-insensitive name prefix match", () => {
  assert.deepEqual(names(filterCommands(LIST, "WO")), ["workflows"]);
  assert.deepEqual(names(filterCommands(LIST, "He")), ["help"]);
});

test("filterCommands does not keep a substring match that is not a prefix", () => {
  assert.deepEqual(names(filterCommands(LIST, "get")), []);
  assert.deepEqual(names(filterCommands(LIST, "flow")), []);
});

test("filterCommands keeps list order", () => {
  assert.deepEqual(names(filterCommands(LIST, "a")), ["agents", "artifacts", "aggregate"]);
  assert.deepEqual(names(filterCommands(LIST, "")), names(LIST));
});

test("completion is the slash, the name and a trailing space", () => {
  assert.equal(completion({ name: "help" }), "/help ");
});

test.each<[string, string, number, number, SlashMenuAction | null]>([
  ["ArrowDown at the last option wraps to the first", "ArrowDown", 2, 3, { type: "move", index: 0 }],
  ["ArrowDown in the middle moves down one", "ArrowDown", 1, 3, { type: "move", index: 2 }],
  ["ArrowUp at the first option wraps to the last", "ArrowUp", 0, 3, { type: "move", index: 2 }],
  ["Tab completes the active option", "Tab", 1, 3, { type: "complete" }],
  ["Enter completes the active option", "Enter", 1, 3, { type: "complete" }],
  ["Escape closes the menu", "Escape", 1, 3, { type: "close" }],
  ["Escape closes the menu with no option", "Escape", 0, 0, { type: "close" }],
  ["ArrowDown with no option is left to the composer", "ArrowDown", 0, 0, null],
  ["Tab with no option is left to the composer", "Tab", 0, 0, null],
  ["Enter with no option is left to the composer", "Enter", 0, 0, null],
  ["another key is left to the composer", "a", 1, 3, null],
])("slashMenuAction: %s", (_claim, key, activeIndex, count, expected) => {
  assert.deepEqual(slashMenuAction(key, activeIndex, count), expected);
});
