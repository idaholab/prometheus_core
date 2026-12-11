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
import { WorkflowSkillNode, type SkillNode, type SkillNodeData } from "./WorkflowGraphNodes";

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
