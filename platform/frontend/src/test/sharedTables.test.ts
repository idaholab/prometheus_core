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

/* Tables are drawn by the shared DataTable. This fails on a table element
 * (<table>, <thead>, <tbody>, <tr> and the rest), role="table" or "grid", or
 * DaisyUI's `table` class in any other source file. The files that may draw
 * one are listed below by path, each with the reason. */
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "vitest";

const SRC_DIR = fileURLToPath(new URL("..", import.meta.url));

const ALLOWED: Record<string, string> = {
  "components/ui/DataTable/DataTable.tsx": "the shared table every screen draws with",
  "components/ui/Markdown/Markdown.tsx":
    "react-markdown hands over finished cells, not rows and columns, so a chat table takes DataTable's classes",
};

// Comments may name a table; only code counts. A `//` after a colon is a URL.
const COMMENT = /\/\*[\s\S]*?\*\/|(?<![:\w])\/\/.*$/gm;
const TABLE_ELEMENT =
  /<(?:table|thead|tbody|tfoot|tr|th|td)(?=[\s/>])|\brole=\{?\s*["'`](?:table|grid)["'`]/g;
const STRING_LITERAL = /"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`/g;
/* The literal is a class list: a className value or any string inside its
 * {expression}, an argument of a class-joining call, or a created element. */
const CLASS_CONTEXT =
  /(?:\bclassName=\s*|\bclassName=\{(?:[^{}]|\{[^{}]*\})*|\b(?:clsx|cn|cx|classNames|twMerge)\((?:[^()]|\([^()]*\))*|\bcreateElement\(\s*)$/;
const CLASS_TOKEN = /^[\w:/[\]%#!.-]+$/;

/* `table` counts as DaisyUI's class only as a whole token of a class list: in
 * a class context, or in a string of class-shaped tokens with at least one
 * utility (`table table-xs`). So `table-auto`, `tableClasses`, a lone "table"
 * mode string and prose such as "show as a table" do not count. A string in a
 * template's ${...} is read in the template's own context. */
function rawTables(source: string): string[] {
  const code = source.replace(COMMENT, "");
  const elements = [...code.matchAll(TABLE_ELEMENT)].map((match) => match[0]);
  const classes = [...code.matchAll(STRING_LITERAL)].flatMap((match) => {
    const inClass = CLASS_CONTEXT.test(code.slice(Math.max(0, match.index - 300), match.index));
    const nested = match[0].startsWith("`")
      ? [...match[0].matchAll(/\$\{([^}]*)\}/g)].flatMap((part) => [...part[1].matchAll(STRING_LITERAL)])
      : [];
    return [match, ...nested]
      .map((literal) => literal[0])
      .filter((literal) => {
        const tokens = literal
          .slice(1, -1)
          .replace(/\$\{[^}]*\}/g, " ")
          .trim()
          .split(/\s+/);
        if (!tokens.includes("table")) return false;
        const classList =
          tokens.length > 1 && tokens.every((t) => CLASS_TOKEN.test(t)) && tokens.some((t) => /[-:]/.test(t));
        return classList || inClass;
      });
  });
  return [...elements, ...classes];
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [relative(SRC_DIR, path)] : [];
  });
}

test("table_guard_catches_each_raw_table_form", () => {
  const caught = [
    `<table className="w-full">`,
    `<thead>`,
    `<tbody className="text-sm">`,
    `<tr key={row.id}>`,
    `<div role="table">`,
    `<div role="grid">`,
    `<div className="overflow-auto table table-sm">`,
    `<div className={"table table-xs"}>`,
    "<div className={`table ${size}`}>",
    `<div className={x ? "table" : ""}>`,
    '<div className={`w-full ${x ? "table" : ""}`}>',
    `<div className={clsx("table", zebra && "table-zebra")}>`,
    `<div className={cn("w-full", "table")}>`,
    `const cls = "table table-xs";`,
    `const el = document.createElement("table");`,
  ];
  const ignored = [
    `<div className="table-auto w-full">`,
    `<div className="table-fixed">`,
    `<table-row />`,
    `<div className={tableClasses}>`,
    `const [mode, setMode] = useState<Mode>("table");`,
    `{mode === "table" && <DataTable />}`,
    `type Mode = "table" | "raw";`,
    `case "table": return <TableElement />;`,
    `const rows: Array<TreeNode> = [];`,
    `if (i <th) return;`,
    `<p>Too large to show as a table, so the raw text is shown.</p>`,
    `<Button ariaLabel="Download table">`,
    `<div className="w-full">{mode === "table" ? "Table" : "Raw"}</div>`,
    `// a <table className="table table-sm"> in a comment`,
    `/* role="table" */`,
  ];
  assert.deepEqual(
    caught.filter((sample) => rawTables(sample).length === 0),
    [],
    "the guard misses these raw table forms",
  );
  assert.deepEqual(
    ignored.filter((sample) => rawTables(sample).length > 0),
    [],
    "the guard flags these non-table forms",
  );
});

test("only_the_shared_table_files_draw_tables", () => {
  const found = sourceFiles(SRC_DIR)
    .filter((file) => !(file in ALLOWED))
    .flatMap((file) => rawTables(readFileSync(join(SRC_DIR, file), "utf8")).map((hit) => `${file}: ${hit}`));
  assert.deepEqual(found, [], "draw the table with DataTable from @/components/ui/DataTable");
});

test("each_allowed_table_file_exists", () => {
  const missing = Object.keys(ALLOWED).filter((file) => !existsSync(join(SRC_DIR, file)));
  assert.deepEqual(missing, [], "remove a moved or deleted file from ALLOWED");
});
