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

/* The artifact viewers' cards, notices and floating controls, in a real
 * browser with the app's CSS: each is drawn from the named surface tokens, so
 * a card is solid base-200 with a fill-hover header, an error notice is the
 * error tint, and a control over a 3D view is the overlay with its shadow. */
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { setTheme, THEMES, token } from "@/test/browserColors";
import { FollowUpSuggestionsElement } from "./FollowUpSuggestionsElement";
import { IFCViewerElement } from "./ifc/IFCViewerElement";
import ViewerOverlayPanels from "./ifc/ViewerOverlayPanels";
import MeshViewerControls from "./mesh/MeshViewerControls";
import { PdfViewerElement } from "./PdfViewerElement";
import { PlanViewerElement } from "./PlanViewerElement";
import { ReportElement } from "./ReportElement";
import { ThermalAnalysisElement } from "./ThermalAnalysisElement";

const noop = () => {};
const style = (element: Element) => getComputedStyle(element);
/** The nearest box around some text with the given class. */
const box = (text: string, cls: string) => style(screen.getByText(text).closest(`.${cls}`)!);

for (const theme of THEMES) {
  // Behavior: a file card (PDF, report) is solid base-200 with its header
  // strip in fill-hover, and the plan and follow-up cards are solid base-200.
  test(`viewer cards are solid base-200, with a fill-hover header (${theme} theme)`, () => {
    setTheme(theme);
    render(
      <>
        <PdfViewerElement element={{ type: "pdf", name: "spec.pdf", url: "/spec.pdf" }} />
        <ReportElement
          element={{ type: "custom", name: "Report", props: { title: "Findings", markdown: "Hi" } }}
        />
        <PlanViewerElement element={{ type: "custom", name: "Plan", props: { plan: { steps: ["Mesh"] } } }} />
        <FollowUpSuggestionsElement
          element={{ type: "custom", name: "Next", props: { title: "Next up", suggestions: ["Run it"] } }}
        />
      </>,
    );

    for (const name of ["spec.pdf", "Findings"]) {
      expect(box(name, "rounded-lg").backgroundColor, name).toBe(token("base-200"));
      expect(style(screen.getByText(name).closest(".border-b")!).backgroundColor, name).toBe(
        token("fill-hover"),
      );
    }
    expect(box("Execution Plan", "rounded-lg").backgroundColor).toBe(token("base-200"));
    expect(box("Next up", "rounded-lg").backgroundColor).toBe(token("base-200"));
  });

  // Behavior: a thermal analysis card has the raised shadow; a failed one is
  // outlined in the soft error line, with its message on the error tint.
  test(`a thermal analysis card is raised, and a failed one is drawn in error (${theme} theme)`, () => {
    setTheme(theme);
    render(
      <>
        <ThermalAnalysisElement
          element={{
            type: "custom",
            name: "T",
            props: { analysis: { material_id: "SS316", status: "pass" } },
          }}
        />
        <ThermalAnalysisElement
          element={{
            type: "custom",
            name: "T",
            props: { name: "Run 2", analysis: { error: "Model timed out." } },
          }}
        />
      </>,
    );
    const failed = box("Run 2", "card");

    expect(style(screen.getByText("Thermal Analysis").closest(".card")!).boxShadow).not.toBe("none");
    expect(failed.borderTopColor).toBe(token("line-error"));
    expect(failed.boxShadow).not.toBe("none");
    expect(style(screen.getByText("Model timed out.")).backgroundColor).toBe(token("tint-error"));
  });

  // Behavior: the IFC viewer with no file says so on the error tint.
  test(`the IFC viewer's missing-file notice is the error tint (${theme} theme)`, () => {
    setTheme(theme);
    render(<IFCViewerElement element={{ type: "custom", name: "IFCViewer", props: {} }} />);

    expect(style(screen.getByText("No IFC file URL was provided to the viewer.")).backgroundColor).toBe(
      token("tint-error"),
    );
  });

  // Behavior: the IFC viewer's floating panels, open or collapsed to a
  // button, are the frosted overlay with the overlay shadow.
  test(`the IFC viewer's floating panels are the overlay (${theme} theme)`, () => {
    setTheme(theme);
    render(
      <ViewerOverlayPanels
        elementItems={[]}
        elementVisibility={{}}
        onToggleElement={noop}
        onReset={noop}
        onTop={noop}
        onFront={noop}
        onSide={noop}
        panMode={false}
        onTogglePan={noop}
        projectionMode="Perspective"
        onToggleProjection={noop}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Collapse controls panel" }));
    const collapsed = style(screen.getByRole("button", { name: "Open controls panel" }));
    const open = style(screen.getByRole("button", { name: "Collapse visibility panel" }).parentElement!);

    for (const panel of [collapsed, open]) {
      expect(panel.backgroundColor).toBe(token("overlay"));
      expect(panel.boxShadow).not.toBe("none");
    }
  });

  // Behavior: the mesh viewer's controls, open or collapsed to a button, are
  // the frosted overlay with the overlay shadow.
  test(`the mesh viewer's controls are the overlay (${theme} theme)`, () => {
    setTheme(theme);
    render(
      <MeshViewerControls
        numTimesteps={3}
        currentTimestep={0}
        onTimestepChange={noop}
        isPlaying={false}
        onTogglePlay={noop}
        variableOptions={[]}
        currentVariable={null}
        onVariableChange={noop}
        colorPreset="coolToWarm"
        onColorPresetChange={noop}
        scalarRange={[0, 1]}
        onScalarRangeChange={noop}
      />,
    );
    const collapse = screen.getByRole("button", { name: "Collapse controls panel" });
    const open = style(collapse.parentElement!);
    expect(open.backgroundColor).toBe(token("overlay"));
    expect(open.boxShadow).not.toBe("none");

    fireEvent.click(collapse);
    const collapsed = style(screen.getByRole("button", { name: "Open viewer controls" }));
    expect(collapsed.backgroundColor).toBe(token("overlay"));
    expect(collapsed.boxShadow).not.toBe("none");
  });
}
