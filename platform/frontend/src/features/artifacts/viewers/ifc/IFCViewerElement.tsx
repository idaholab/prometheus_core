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
 * Renders the `IFCViewer` Chainlit custom element using the native ThatOpen
 * (@thatopen/components) engine — ported from the Alchemy standalone viewer.
 *
 * The backend (frontend/ Chainlit API) emits this element with props:
 *   { datasetId, fileUrl: "/public/ifc-data/{id}/{file}.ifc", filename, height }
 * (see frontend/components/ifc_integration.py). `fileUrl` is a static path on
 * the API origin; in dev it's proxied via the `/public` rule in vite.config.ts.
 */

import { useEffect, useRef, useState } from "react";
import "./ifc.css";
import IfcViewer, { IFCViewerHandles } from "./IFCViewer";
import ViewerOverlayPanels, { DownloadItem } from "./ViewerOverlayPanels";
import { VISIBILITY_TOGGLES } from "./modelViewerTypes";
import type { VisibilityCategory } from "./modelViewerTypes";
import type { PipeRunItem } from "./IFCViewerEngine";
import type { TreeGroup } from "./treeGrouping";
import type { ViewerProps } from "@/features/artifacts/elements";
import { useTheme, type Theme } from "@/lib/useTheme";

type IFCProps = {
  fileUrl?: string;
  filename?: string;
  height?: string;
};

type LabeledItem = { key: string; label: string };

const defaultVisibility = (): Record<VisibilityCategory, boolean> =>
  Object.fromEntries(VISIBILITY_TOGGLES.map((t) => [t.key, true])) as Record<VisibilityCategory, boolean>;

const allCategoryKeys = VISIBILITY_TOGGLES.map((t) => t.key);

// Categories that branch from a flat toggle into a tree when their elements
// have sub-pieces (layered wall/roof panels, columns with base plates), as in
// Alchemy's StepModelViewer. label is the tree section's heading.
const GROUPABLE: { key: VisibilityCategory; label: string }[] = [
  { key: "walls", label: "Walls" },
  { key: "roofs", label: "Roof" },
  { key: "columns", label: "Columns" },
];

type ElementGroupSection = {
  key: VisibilityCategory;
  title: string;
  groups: TreeGroup[];
};

type ProjectionMode = "Perspective" | "Orthographic";

// The WebGL canvas does not follow DaisyUI, so it gets the app theme's colour
// itself: the same pair the mesh viewer uses (MeshViewerElement.tsx).
const CANVAS_BACKGROUND: Record<Theme, [number, number, number]> = {
  dark: [0.08, 0.08, 0.12],
  light: [0.91, 0.91, 0.94],
};

export function IFCViewerElement({ element }: ViewerProps) {
  const props = (element as { props?: IFCProps }).props ?? {};
  const fileUrl = props.fileUrl ?? element.url ?? null;
  const filename = props.filename ?? element.name ?? "model.ifc";
  const height = props.height ?? "560px";

  const ifcViewerRef = useRef<IFCViewerHandles>(null);
  const [theme] = useTheme();

  const [showViewer, setShowViewer] = useState(false);
  const [visibility, setVisibility] = useState<Record<VisibilityCategory, boolean>>(defaultVisibility);
  const [presentCategories, setPresentCategories] = useState<VisibilityCategory[]>(allCategoryKeys);

  const [equipmentItems, setEquipmentItems] = useState<LabeledItem[]>([]);
  const [equipmentVisibility, setEquipmentVisibility] = useState<Record<string, boolean>>({});

  const [pipeRuns, setPipeRuns] = useState<PipeRunItem[]>([]);
  const [memberVisibility, setMemberVisibility] = useState<Record<string, boolean>>({});

  const [groupSections, setGroupSections] = useState<ElementGroupSection[]>([]);
  const [treeMemberVisibility, setTreeMemberVisibility] = useState<Record<string, boolean>>({});

  const [panMode, setPanMode] = useState(false);
  const [projectionMode, setProjectionMode] = useState<ProjectionMode>("Perspective");

  // Reset the viewer for a new file. Kept as an effect: it also runs after a hot
  // reload in development, which reloads the model, so the file doesn't have to
  // be regenerated after every code change
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- see above
    setShowViewer(false);
    setVisibility(defaultVisibility());
    setPresentCategories(allCategoryKeys);
    setEquipmentItems([]);
    setEquipmentVisibility({});
    setPipeRuns([]);
    setMemberVisibility({});
    setGroupSections([]);
    setTreeMemberVisibility({});
    setPanMode(false);
    setProjectionMode("Perspective");
  }, [fileUrl]);

  // Theme → canvas background. Also re-applied on load: a new model gets a new engine.
  useEffect(() => {
    ifcViewerRef.current?.setBackground(CANVAS_BACKGROUND[theme]);
  }, [theme, showViewer]);

  const handleViewerLoad = async () => {
    setShowViewer(true);
    const viewer = ifcViewerRef.current;
    if (!viewer) return;

    // A category renders as a tree when it returns groups, otherwise it stays
    // a flat toggle. Each GROUPABLE entry maps to one enumerate* call in order.
    const grouped = await Promise.all([
      viewer.enumerateWallGroups(),
      viewer.enumerateRoofGroups(),
      viewer.enumerateColumnGroups(),
    ]).catch((e): TreeGroup[][] => {
      console.error("[IFCViewerElement] group enumeration failed", e);
      return [[], [], []];
    });

    const sections: ElementGroupSection[] = GROUPABLE.map((g, i) => ({
      key: g.key,
      title: g.label,
      groups: grouped[i],
    })).filter((sec) => sec.groups.length > 0);
    setGroupSections(sections);
    setTreeMemberVisibility(
      Object.fromEntries(
        sections.flatMap((sec) => sec.groups.flatMap((g) => g.members.map((m) => [m.key, true]))),
      ),
    );

    const [present, equipment, runs] = await Promise.all([
      viewer.enumerateCategories(allCategoryKeys),
      viewer.enumerateEquipment(),
      viewer.enumeratePipeRuns(),
    ]).catch((e): [string[], LabeledItem[], PipeRunItem[]] => {
      console.error("[IFCViewerElement] enumeration failed", e);
      return [allCategoryKeys, [], []];
    });

    setPresentCategories(present as VisibilityCategory[]);
    setEquipmentItems(equipment);
    setEquipmentVisibility(Object.fromEntries(equipment.map((i) => [i.key, true])));

    setPipeRuns(runs);
    const initialMemberVisibility: Record<string, boolean> = {};
    for (const run of runs) {
      for (const member of run.members) {
        initialMemberVisibility[member.key] = true;
      }
    }
    setMemberVisibility(initialMemberVisibility);
  };

  const handleToggleVisibility = (key: VisibilityCategory) => {
    const next = !visibility[key];
    setVisibility((prev) => ({ ...prev, [key]: next }));
    ifcViewerRef.current?.setCategoryVisible(key, next);
  };

  const handleToggleEquipment = (key: string) => {
    const next = !equipmentVisibility[key];
    setEquipmentVisibility((prev) => ({ ...prev, [key]: next }));
    ifcViewerRef.current?.setEquipmentVisible(key, next);
  };

  const handleTogglePipeRun = (runKey: string) => {
    const run = pipeRuns.find((r) => r.key === runKey);
    if (!run || run.members.length === 0) return;

    const allOn = run.members.every((m) => memberVisibility[m.key]);
    const next = !allOn;

    setMemberVisibility((prev) => {
      const updated = { ...prev };
      for (const member of run.members) updated[member.key] = next;
      return updated;
    });
    ifcViewerRef.current?.setPipeRunVisible(runKey, next);
  };

  const handleTogglePipeMember = (memberKey: string) => {
    const next = !memberVisibility[memberKey];
    setMemberVisibility((prev) => ({ ...prev, [memberKey]: next }));
    ifcViewerRef.current?.setPipeMemberVisible(memberKey, next);
  };

  const handleToggleElementGroup = (groupKey: string) => {
    const group = groupSections.flatMap((sec) => sec.groups).find((g) => g.key === groupKey);
    if (!group || group.members.length === 0) return;

    const next = !group.members.every((m) => treeMemberVisibility[m.key]);
    setTreeMemberVisibility((prev) => {
      const updated = { ...prev };
      for (const member of group.members) updated[member.key] = next;
      return updated;
    });
    ifcViewerRef.current?.setTreeGroupVisible(groupKey, next);
  };

  const handleToggleElementMember = (memberKey: string) => {
    const next = !treeMemberVisibility[memberKey];
    setTreeMemberVisibility((prev) => ({ ...prev, [memberKey]: next }));
    ifcViewerRef.current?.setTreeMemberVisible(memberKey, next);
  };

  const handleTogglePan = () => {
    const next = !panMode;
    setPanMode(next);
    ifcViewerRef.current?.setPanMode(next);
  };

  const handleToggleProjection = async () => {
    await ifcViewerRef.current?.toggleProjection();
    setProjectionMode(ifcViewerRef.current?.getProjectionMode() ?? "Perspective");
  };

  if (!fileUrl) {
    return (
      <div className="text-sm text-error-ink bg-tint-error rounded px-3 py-2 my-2">
        No IFC file URL was provided to the viewer.
      </div>
    );
  }

  const downloads: DownloadItem[] = [{ key: "ifc", label: "IFC", href: fileUrl, downloadName: filename }];

  return (
    <div
      className="ifc-viewer-root relative my-2 w-full max-w-full rounded-lg overflow-hidden border border-base-300 bg-base-200"
      style={{ height }}
    >
      {showViewer && (
        <ViewerOverlayPanels
          elementItems={VISIBILITY_TOGGLES.filter(
            (t) =>
              presentCategories.includes(t.key) &&
              // A category shows either its flat toggle or its tree, never both.
              !groupSections.some((sec) => sec.key === t.key),
          )}
          elementVisibility={visibility}
          onToggleElement={(key) => handleToggleVisibility(key as VisibilityCategory)}
          elementGroups={groupSections.map((sec) => ({
            key: sec.key,
            title: sec.title,
            groups: sec.groups,
            memberVisibility: treeMemberVisibility,
            onToggleGroup: handleToggleElementGroup,
            onToggleMember: handleToggleElementMember,
          }))}
          equipment={{
            items: equipmentItems,
            visibility: equipmentVisibility,
            onToggle: handleToggleEquipment,
          }}
          pipes={{
            groups: pipeRuns,
            memberVisibility,
            onToggleGroup: handleTogglePipeRun,
            onToggleMember: handleTogglePipeMember,
          }}
          onReset={() => ifcViewerRef.current?.fitToFrame()}
          onTop={() => ifcViewerRef.current?.setTopView()}
          onFront={() => ifcViewerRef.current?.setFrontView()}
          onSide={() => ifcViewerRef.current?.setSideView()}
          panMode={panMode}
          onTogglePan={handleTogglePan}
          projectionMode={projectionMode}
          onToggleProjection={handleToggleProjection}
          downloads={downloads}
        />
      )}

      {!showViewer && (
        <div className="absolute inset-2 flex flex-col items-center justify-center gap-4 bg-base-100 rounded-md z-10">
          <span className="loading loading-spinner w-24 h-24 text-primary-ink" />
          <p className="text-lg text-content-muted">Loading 3D viewer…</p>
        </div>
      )}

      {/* Viewer engine — absolutely positioned so the WebGL canvas never
          contributes intrinsic width to the (min-width:auto) flex message
          body; otherwise the renderer↔layout feedback loop grows it forever.
          The -2 canvas offset compensates for this wrapper's inset-2 so the
          canvas bleeds flush to the rounded edge rather than double-inset. */}
      <div className="absolute inset-2 rounded-md overflow-hidden bg-base-100">
        <IfcViewer
          ref={ifcViewerRef}
          modelUrl={fileUrl}
          onLoad={handleViewerLoad}
          className="[&_canvas]:-ml-2 [&_canvas]:-mt-2"
        />
      </div>
    </div>
  );
}

export default IFCViewerElement;
