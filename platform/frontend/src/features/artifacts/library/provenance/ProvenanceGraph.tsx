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

import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import {
  Handle,
  Position,
  ReactFlow,
  type EdgeTypes,
  type Node,
  type NodeProps,
  type NodeTypes,
  type ReactFlowInstance,
} from "@xyflow/react";
import "@xyflow/react/dist/base.css";
import {
  ArrowRight,
  Box,
  Cpu,
  File,
  Maximize,
  Minus,
  Plus,
  Upload,
  UserCheck,
  UserRound,
} from "lucide-react";
import { Link } from "react-router";
import { Button } from "@/components/ui/Button";
import { layoutTree, type FamilyTree, type TreeNode } from "./familyTree";
import { RelationEdge, type RelationFlowEdge } from "./RelationEdge";
import { nodeRecord, nodeText, type NodeTone } from "./treeText";

/** Label/Caps (Figma): 10px semibold caps, 1.5px apart. */
const CAPS = "text-[10px] leading-[13px] font-semibold tracking-[1.5px] uppercase";

const TONE_CLASSES: Record<NodeTone | "run", string> = {
  plain: "border border-line bg-base-200",
  run: "border-[1.5px] border-content-muted bg-base-300",
  this: "border-2 border-primary-mark bg-tint-primary",
  pending: "border border-warning-mark bg-tint-warning",
  approved: "border border-success-mark bg-tint-success",
};

const HANDLE_CLASS = "!size-px !min-h-0 !min-w-0 !border-0 !bg-transparent";

interface TreeNodeData extends Record<string, unknown> {
  node: TreeNode;
  now: number;
  open: boolean;
  /** The record's id, for the open node's aria-controls. */
  recordId: string;
  onPick: (id: string, element: HTMLElement) => void;
}
type TreeFlowNode = Node<TreeNodeData, "tree">;
type SectionFlowNode = Node<{ label: string }, "section">;
type DividerFlowNode = Node<{ width: number }, "divider">;

function nodeIcon(node: TreeNode) {
  const props = { size: 12, "aria-hidden": true, className: "shrink-0" } as const;
  if (node.kind === "run") return <Cpu {...props} />;
  if (node.kind === "decision")
    return node.review.status === "approved" ? <UserCheck {...props} /> : <UserRound {...props} />;
  if (node.role === "this") return <Box {...props} />;
  return node.role === "upload" ? <Upload {...props} /> : <File {...props} />;
}

/**
 * One node of the tree (Figma K.2), as a button that opens its record. A
 * decision is dashed and sits to the right of the artifact it reviews.
 */
function TreeNodeCard({ data }: NodeProps<TreeFlowNode>) {
  const { node, now, open, recordId, onPick } = data;
  const text = nodeText(node, now);
  const tone = node.kind === "run" ? "run" : text.tone;
  const dashed = node.kind === "decision" ? "border-dashed" : "";
  const width = node.kind === "decision" ? "w-50" : "w-58";
  return (
    <>
      <Handle type="target" position={Position.Top} isConnectable={false} className={HANDLE_CLASS} />
      {node.kind === "decision" && (
        <Handle
          id="left"
          type="target"
          position={Position.Left}
          isConnectable={false}
          className={HANDLE_CLASS}
        />
      )}
      <button
        type="button"
        aria-expanded={open}
        // The one record shows the open node's, so only that node controls it.
        aria-controls={open ? recordId : undefined}
        aria-label={`${text.kicker}: ${text.title}, ${text.detail}`}
        onClick={(event) => onPick(node.id, event.currentTarget)}
        className={`flex h-18.5 cursor-pointer flex-col gap-0.75 rounded-lg px-3 py-2.5 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-mark ${width} ${TONE_CLASSES[tone]} ${dashed}`}
      >
        <span className="flex min-w-0 items-center gap-1.5 text-content-muted">
          {nodeIcon(node)}
          <span
            className={`truncate ${CAPS} ${tone === "this" ? "text-primary-ink" : "text-content-subtle"}`}
          >
            {text.kicker}
          </span>
        </span>
        <span className="truncate text-[13px] leading-[17px] font-semibold text-base-content">
          {text.title}
        </span>
        <span className="truncate text-[11px] leading-3.5 text-content-muted">{text.detail}</span>
      </button>
      <Handle type="source" position={Position.Bottom} isConnectable={false} className={HANDLE_CLASS} />
      {node.kind === "artifact" && (
        <Handle
          id="right"
          type="source"
          position={Position.Right}
          isConnectable={false}
          className={HANDLE_CLASS}
        />
      )}
    </>
  );
}

/** The "Ancestors" and "Descendants" headings in the canvas. */
function SectionLabel({ data }: NodeProps<SectionFlowNode>) {
  return <span className={`${CAPS} text-content-subtle`}>{data.label}</span>;
}

/** The dashed line between the ancestors and the descendants. */
function Divider({ data }: NodeProps<DividerFlowNode>) {
  return (
    <div aria-hidden="true" style={{ width: data.width }} className="border-t border-dashed border-line" />
  );
}

const NODE_TYPES: NodeTypes = { tree: TreeNodeCard, section: SectionLabel, divider: Divider };
const EDGE_TYPES: EdgeTypes = { relation: RelationEdge };
const FIT_VIEW_OPTIONS = { padding: 0.08, maxZoom: 1 };
const POPOVER_WIDTH = 232;
const POPOVER_GAP = 16;

/** The legend's swatches, drawn as the nodes are. */
const LEGEND: { label: string; className: string }[] = [
  { label: "Artifact", className: TONE_CLASSES.plain },
  { label: "Agent run", className: TONE_CLASSES.run },
  { label: "Decision", className: `${TONE_CLASSES.approved} border-dashed` },
  { label: "This artifact", className: TONE_CLASSES.this },
];

interface ProvenanceGraphProps {
  tree: FamilyTree;
  /** The time a pending decision's wait counts back from. */
  now: number;
  /** The library's artifact IDs: only these can be opened from the tree. */
  knownIds: ReadonlySet<string>;
  /** Opens another artifact, which then centers the tree. */
  onOpen: (id: string) => void;
  jobsPath: string;
  approvalQueuePath: string;
}

/**
 * The family tree (Figma K.2) on React Flow, as the workflow graph is:
 * ancestors above the selected artifact, descendants below, each node a button
 * that opens its record beside it. Display only: nothing drags or connects. It
 * pans by dragging, and zooms with the buttons at the bottom left.
 */
export function ProvenanceGraph({
  tree,
  now,
  knownIds,
  onOpen,
  jobsPath,
  approvalQueuePath,
}: ProvenanceGraphProps) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [flow, setFlow] = useState<ReactFlowInstance | null>(null);
  const [picked, setPicked] = useState<{ id: string; x: number; y: number } | null>(null);
  const pickedButton = useRef<HTMLElement | null>(null);
  const recordRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const recordId = useId();
  // Escape, a click outside, a second pick of the node, and a pan or zoom all
  // close the record (after a pan or zoom it would no longer sit by its node).
  const closeRecord = () => setPicked(null);

  const onPick = useCallback(
    (id: string, element: HTMLElement) => {
      if (picked?.id === id) {
        setPicked(null);
        return;
      }
      const box = boxRef.current!.getBoundingClientRect();
      const rect = element.getBoundingClientRect();
      // Beside the node: to its left when there's room, as K.2 has it, else to its right.
      const leftX = rect.left - box.left - POPOVER_WIDTH - POPOVER_GAP;
      const x =
        leftX >= 8 ? leftX : Math.min(rect.right - box.left + POPOVER_GAP, box.width - POPOVER_WIDTH - 8);
      pickedButton.current = element;
      setPicked({ id, x: Math.max(8, x), y: Math.max(8, rect.top - box.top) });
    },
    [picked],
  );

  const layout = useMemo(() => layoutTree(tree), [tree]);
  const nodes = useMemo<Node[]>(() => {
    const flowNodes: Node[] = tree.nodes.map((node) => ({
      id: node.id,
      type: "tree",
      position: layout.positions.get(node.id)!,
      // React Flow turns pointer events off on a node that can't be dragged or
      // selected; the node is a button, so turn them back on.
      style: { pointerEvents: "all" },
      // Pressing a node opens its record; it never starts a pan.
      className: "nopan",
      data: { node, now, open: picked?.id === node.id, recordId, onPick },
    }));
    if (tree.nodes.some((node) => node.layer < 0)) {
      flowNodes.push({
        id: "ancestors",
        type: "section",
        position: { x: layout.left, y: -28 },
        data: { label: "Ancestors" },
      });
    }
    if (layout.dividerY !== null) {
      const width = layout.right - layout.left;
      flowNodes.push(
        { id: "divider", type: "divider", position: { x: layout.left, y: layout.dividerY }, data: { width } },
        {
          id: "descendants",
          type: "section",
          position: { x: layout.left, y: layout.dividerY + 6 },
          data: { label: "Descendants" },
        },
      );
    }
    return flowNodes;
  }, [tree, layout, now, picked, recordId, onPick]);

  const edges = useMemo<RelationFlowEdge[]>(
    () =>
      tree.edges.map(({ id, from, to, relation }) => {
        const review = relation === "approved" || relation === "awaiting";
        return {
          id,
          type: "relation",
          source: from,
          target: to,
          sourceHandle: review ? "right" : undefined,
          targetHandle: review ? "left" : undefined,
          data: { relation },
        };
      }),
    [tree],
  );

  // fitView only runs on load, so refit when the box changes size (as the workflow graph does).
  // The first report is the size the load fit already used, so only a change refits: a
  // second fit right after load would close a record someone had just opened.
  useEffect(() => {
    const box = boxRef.current;
    if (!box || !flow) return;
    let last = "";
    const observer = new ResizeObserver(([entry]) => {
      const size = `${entry.contentRect.width}x${entry.contentRect.height}`;
      if (last && size !== last) void flow.fitView(FIT_VIEW_OPTIONS);
      last = size;
    });
    observer.observe(box);
    return () => observer.disconnect();
  }, [flow]);

  // Level with its node, but moved up as far as it needs to fit inside the box
  // (a node near the bottom would cut off its rows and action). Its height is
  // only known once it's drawn, so this sets `top` before the browser paints.
  useLayoutEffect(() => {
    const box = boxRef.current;
    const element = recordRef.current;
    if (!picked || !box || !element) return;
    const lowest = box.getBoundingClientRect().height - element.getBoundingClientRect().height - 8;
    element.style.top = `${Math.max(8, Math.min(picked.y, lowest))}px`;
  }, [picked]);

  // Focus moves into an opened record, so its action is the next tab stop
  // rather than after every node and the zoom buttons (WCAG 2.4.3). Escape
  // brings it back to the node.
  useEffect(() => {
    if (picked) recordRef.current?.focus();
  }, [picked]);

  // A click outside the popover and the nodes closes it; a node's own click picks it.
  useEffect(() => {
    if (!picked) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Element;
      if (!target.closest("[data-node-popover], .react-flow__node")) closeRecord();
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [picked]);

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || !picked) return;
    event.preventDefault();
    closeRecord();
    pickedButton.current?.focus();
  };

  const pickedNode = picked && tree.nodes.find((node) => node.id === picked.id);
  const record =
    pickedNode &&
    nodeRecord(pickedNode, now, pickedNode.kind === "artifact" && knownIds.has(pickedNode.ref.artifact_id));

  return (
    <div className="flex min-w-0 flex-col gap-3">
      {/* React Flow reads its colours from these variables, so its credit follows the theme. */}
      <div
        ref={boxRef}
        role="group"
        aria-label="Family tree"
        onKeyDown={onKeyDown}
        className="relative h-180 max-h-[70vh] min-h-100 overflow-hidden rounded-lg border border-line bg-base-100 [--xy-attribution-background-color:transparent] [&_.react-flow\\_\\_attribution_a]:text-content-subtle"
      >
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={NODE_TYPES}
          edgeTypes={EDGE_TYPES}
          onInit={setFlow}
          onMoveStart={closeRecord}
          minZoom={0.2}
          maxZoom={2}
          fitView
          fitViewOptions={FIT_VIEW_OPTIONS}
          nodesDraggable={false}
          nodesConnectable={false}
          nodesFocusable={false}
          edgesFocusable={false}
          elementsSelectable={false}
          zoomOnScroll={false}
          zoomOnDoubleClick={false}
          preventScrolling={false}
        />
        <div className="absolute bottom-4 left-4 z-10 flex flex-col overflow-hidden rounded-md border border-line bg-base-100">
          <Button
            variant="ghost"
            size="xs"
            icon={<Plus size={14} />}
            ariaLabel="Zoom in"
            onClick={() => void flow?.zoomIn()}
          />
          <Button
            variant="ghost"
            size="xs"
            icon={<Minus size={14} />}
            ariaLabel="Zoom out"
            onClick={() => void flow?.zoomOut()}
          />
          <Button
            variant="ghost"
            size="xs"
            icon={<Maximize size={14} />}
            ariaLabel="Fit to view"
            onClick={() => void flow?.fitView(FIT_VIEW_OPTIONS)}
          />
        </div>
        {picked && record && pickedNode && (
          <div
            ref={recordRef}
            id={recordId}
            tabIndex={-1}
            data-node-popover
            role="dialog"
            aria-labelledby={titleId}
            // `top` is set by the layout effect above, once the record's height is known.
            style={{ left: picked.x, width: POPOVER_WIDTH }}
            className="menu-panel absolute z-20 flex flex-col gap-1.5 rounded-lg px-3.5 py-3 outline-none"
          >
            <p className={`m-0 ${CAPS} text-content-subtle`}>
              {record.kicker} · {/* Sized here: the base layer sets span font-size, so it isn't inherited. */}
              <span className="font-mono text-[10px] leading-[13px] font-normal tracking-normal">
                {record.id}
              </span>
            </p>
            <p id={titleId} className="m-0 text-[13px] leading-[17px] font-semibold text-base-content">
              {record.title}
            </p>
            {record.rows.length > 0 && (
              <dl className="m-0 flex flex-col gap-1.5">
                {record.rows.map((row) => (
                  <div key={row.label} className="flex gap-2 text-[11px] leading-3.5">
                    <dt className="w-19 shrink-0 text-[11px] leading-3.5 text-content-subtle">{row.label}</dt>
                    <dd className="m-0 min-w-0 text-[11px] leading-3.5 font-medium wrap-break-word text-base-content">
                      {row.value}
                    </dd>
                  </div>
                ))}
              </dl>
            )}
            {record.action === "open" && pickedNode.kind === "artifact" && (
              <Button
                label="Open"
                outline
                size="xs"
                className="self-start"
                onClick={() => onOpen(pickedNode.ref.artifact_id)}
              />
            )}
            {(record.action === "jobs" || record.action === "approvals") && (
              <Link
                to={record.action === "jobs" ? jobsPath : approvalQueuePath}
                className="inline-flex items-center gap-1 self-start text-xs font-medium text-primary-ink hover:underline focus-visible:outline-2 focus-visible:outline-primary-mark"
              >
                {record.action === "jobs" ? "Open in Jobs Console" : "Open in Approval Queue"}
                <ArrowRight aria-hidden="true" size={12} />
              </Link>
            )}
          </div>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <ul aria-label="Legend" className="m-0 flex list-none flex-wrap gap-x-4 gap-y-2 p-0">
          {LEGEND.map(({ label, className }) => (
            <li key={label} className="flex items-center gap-1.5 text-[11px] leading-3.5 text-content-muted">
              <span aria-hidden="true" className={`h-2.5 w-3.5 rounded-[3px] ${className}`} />
              {label}
            </li>
          ))}
        </ul>
        <span className="ms-auto text-[11px] leading-3.5 text-content-subtle">
          Click a node to open its record
        </span>
      </div>
    </div>
  );
}
