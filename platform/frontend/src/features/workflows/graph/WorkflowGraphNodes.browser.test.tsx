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

/* The graph nodes' detail rows, in a real browser with the app's CSS. */
import { render, screen } from "@testing-library/react";
import { ReactFlowProvider, type NodeProps } from "@xyflow/react";
import { expect, test } from "vitest";
import { setTheme, THEMES, token } from "@/test/browserColors";
import {
  WorkflowCheckpointNode,
  WorkflowSkillNode,
  type CheckpointNode,
  type SkillNode,
  type SkillNodeData,
} from "./WorkflowGraphNodes";

const SKILL: SkillNodeData = {
  name: "Dose Rate",
  tone: "analysis",
  input: "material_data",
  inputTone: "data",
  output: "dose_result",
  outputTone: "analysis",
  width: 200,
};

function drawSkill(data: SkillNodeData) {
  const props = { id: "n1", type: "skill", data, selected: false } as NodeProps<SkillNode>;
  render(
    <ReactFlowProvider>
      <WorkflowSkillNode {...props} />
    </ReactFlowProvider>,
  );
}

const color = (text: string) => getComputedStyle(screen.getByText(text)).color;

for (const theme of THEMES) {
  // Behavior: a row's label is the subtle gray and its value the muted gray,
  // so the value reads first; with an invalid input (D.6) the IN row's label
  // and value turn red, while OUT keeps its grays.
  test(`detail rows are gray, and an invalid input's row is red (${theme} theme)`, () => {
    setTheme(theme);
    drawSkill({ ...SKILL, invalid: true });

    expect(color("IN")).toBe(token("error"));
    expect(color("material_data")).toBe(token("error"));
    expect(color("OUT")).toBe(token("content-subtle"));
    expect(color("dose_result")).toBe(token("content-muted"));
  });
}

for (const theme of THEMES) {
  // Behavior: a skill node is filled with the page, outlined in the default
  // line; the ghost of one being dragged (D.4) is the see-through overlay.
  test(`a skill node is outlined in line, and its drag ghost is the overlay (${theme} theme)`, () => {
    setTheme(theme);
    drawSkill(SKILL);
    drawSkill({ ...SKILL, name: "Ghost", ghost: true });
    const box = (name: string) => getComputedStyle(screen.getByText(name).closest(".rounded-lg")!);

    expect(box("Dose Rate").borderTopColor).toBe(token("line"));
    expect(box("Dose Rate").backgroundColor).toBe(token("base-100"));
    expect(box("Ghost").backgroundColor).toBe(token("overlay"));
    expect(box("Ghost").borderTopColor).toBe(token("primary-mark"));
  });

  // Behavior: a checkpoint's diamond is the strong primary tint, outlined in primary.
  test(`a checkpoint's diamond is the strong primary tint (${theme} theme)`, () => {
    setTheme(theme);
    const props = { id: "c1", type: "checkpoint", data: { name: "Review" } } as NodeProps<CheckpointNode>;
    const { container } = render(
      <ReactFlowProvider>
        <WorkflowCheckpointNode {...props} />
      </ReactFlowProvider>,
    );
    const diamond = getComputedStyle(container.querySelector(".rotate-45")!);

    expect(diamond.backgroundColor).toBe(token("tint-primary-strong"));
    expect(diamond.borderTopColor).toBe(token("primary"));
  });
}
