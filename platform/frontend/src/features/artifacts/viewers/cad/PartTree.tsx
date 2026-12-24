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
 * The CAD viewer's part tree: the assemblies and parts of a CadModel at any
 * depth, each with an eye that shows or hides every mesh beneath it. Data and
 * callbacks only, no renderer, so another viewer can take it as it is.
 */
import { useMemo, useState } from "react";
import { ChevronDown, ChevronRight, Eye, EyeOff, Minus } from "lucide-react";
import { Button } from "@/components/ui/Button";
import type { CadMesh, CadNode } from "./cadModel";

interface PartTreeProps {
  root: CadNode;
  meshes: readonly CadMesh[];
  /** Per mesh index, whether it is shown. */
  visible: readonly boolean[];
  /** The name of an unnamed node or mesh. */
  fileName: string;
  onToggle: (meshIndices: number[], visible: boolean) => void;
}

/** One row of the tree: a node, or the meshes of one node that share a name. */
interface PartRow {
  key: string;
  name: string;
  /** Every mesh beneath the row, which its eye toggles. */
  meshes: number[];
  /** A leaf's colour, linear RGB; null for a node or an unstyled part. */
  color: [number, number, number] | null;
  children: PartRow[];
}

/**
 * The rows of a node. occt-import-js merges a sub-assembly into its parent, so a
 * node's part names are on its meshes: they become leaf rows under it, one per
 * name, so the two bolts of a bracket are one "bolt" row. A node with no children
 * and one mesh that is unnamed or shares its name is a single leaf row.
 */
function toRow(node: CadNode, key: string, meshes: readonly CadMesh[], fileName: string): PartRow {
  const name = node.name || fileName;
  const only = node.children.length === 0 && node.meshes.length === 1 ? meshes[node.meshes[0]] : undefined;
  if (only && (only.name === "" || only.name === node.name)) {
    return { key, name, meshes: node.meshes, color: only.color, children: [] };
  }
  const children = node.children.map((child, i) => toRow(child, `${key}.${i}`, meshes, fileName));
  const byName = new Map<string, number[]>();
  for (const index of node.meshes) {
    const meshName = meshes[index].name;
    const group = byName.get(meshName);
    if (group) group.push(index);
    else byName.set(meshName, [index]);
  }
  for (const [meshName, indices] of byName) {
    children.push({
      key: `${key}:${meshName}`,
      name: meshName || fileName,
      meshes: indices,
      color: meshes[indices[0]].color,
      children: [],
    });
  }
  return { key, name, meshes: children.flatMap((child) => child.meshes), color: null, children };
}

export function PartTree({ root, meshes, visible, fileName, onToggle }: PartTreeProps) {
  const row = useMemo(() => toRow(root, "0", meshes, fileName), [root, meshes, fileName]);
  return (
    <ul className="py-1 text-sm">
      <PartTreeRow row={row} depth={0} visible={visible} onToggle={onToggle} />
    </ul>
  );
}

function PartTreeRow({
  row,
  depth,
  visible,
  onToggle,
}: {
  row: PartRow;
  depth: number;
  visible: readonly boolean[];
  onToggle: PartTreeProps["onToggle"];
}) {
  const [open, setOpen] = useState(true);
  const shown = row.meshes.filter((index) => visible[index]).length;
  const state = shown === 0 ? "none" : shown === row.meshes.length ? "all" : "some";

  return (
    <li>
      <div className="flex items-center gap-1 pr-2" style={{ paddingLeft: `${depth * 0.75 + 0.25}rem` }}>
        {row.children.length > 0 ? (
          <Button
            icon={open ? <ChevronDown /> : <ChevronRight />}
            ariaLabel={`${open ? "Collapse" : "Expand"} ${row.name}`}
            variant="ghost"
            size="xs"
            tooltip={false}
            ariaExpanded={open}
            onClick={() => setOpen(!open)}
          />
        ) : (
          <span className="size-6 shrink-0" aria-hidden />
        )}
        {row.children.length === 0 && row.color && (
          <span
            className="size-2.5 shrink-0 rounded-sm"
            style={{ backgroundColor: `color(srgb-linear ${row.color.join(" ")})` }}
            aria-hidden
          />
        )}
        {/* Hidden: struck through; partly shown: muted, with a dash for an eye. */}
        <span
          className={`min-w-0 flex-1 truncate ${
            state === "none"
              ? "text-content-subtle line-through"
              : state === "some"
                ? "text-content-muted"
                : ""
          }`}
          title={row.name}
        >
          {row.name}
        </span>
        {state === "some" && <span className="sr-only">(partly shown)</span>}
        {row.meshes.length > 0 && (
          // A raw button: the shared Button sets no aria-pressed while it is off.
          <button
            type="button"
            className={`flex size-6 shrink-0 items-center justify-center rounded-sm hover:bg-fill-hover ${
              state === "all" ? "text-primary-ink" : "text-content-subtle"
            }`}
            aria-label={`${state === "all" ? "Hide" : "Show"} ${row.name}`}
            aria-pressed={state === "all" ? true : state === "none" ? false : "mixed"}
            onClick={() => onToggle(row.meshes, state !== "all")}
          >
            {/* Partly shown has its own icon, so colour is not the only signal. */}
            {state === "all" ? (
              <Eye size={14} aria-hidden />
            ) : state === "none" ? (
              <EyeOff size={14} aria-hidden />
            ) : (
              <Minus size={14} aria-hidden />
            )}
          </button>
        )}
      </div>
      {open && row.children.length > 0 && (
        <ul>
          {row.children.map((child) => (
            <PartTreeRow
              key={child.key}
              row={child}
              depth={depth + 1}
              visible={visible}
              onToggle={onToggle}
            />
          ))}
        </ul>
      )}
    </li>
  );
}
