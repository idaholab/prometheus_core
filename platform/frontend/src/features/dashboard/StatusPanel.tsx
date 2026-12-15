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

import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronLeft, Cpu, FolderOpen, PanelRight, X } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { ElementList, artifactToElement, canOpenInPanel, isPanelOnly } from "@/features/artifacts";
import { EmptyState } from "@/components/ui/EmptyState";
import { SectionLabel } from "@/components/ui/SectionLabel";
import { Tag } from "@/components/ui/Tag";
import { artifactContentUrl } from "@/lib/api/client";
import {
  conversationUploads,
  formatBytes,
  UploadThumb,
  useChatState,
  type ChatState,
  type ConversationUpload,
} from "@/features/chat";
import type { ArtifactMeta } from "@/lib/api/types";

type StatusTab = "jobs" | "artifacts";

/** Every artifact in the open conversation's transcript, newest last, deduped
 * by id. A resumed conversation gives each assistant turn the artifacts it
 * produced (see `itemsFromTranscript` in `features/chat/store/chat.ts`), so this matches
 * the live session. A live turn that paused at a follow-up form carries its
 * artifacts on the `needs_info` item instead. */
function useConversationArtifacts(items: ChatState["items"]): ArtifactMeta[] {
  const byId = new Map<string, ArtifactMeta>();
  for (const item of items) {
    if (item.kind !== "assistant" && item.kind !== "needs_info") continue;
    for (const artifact of item.artifacts) byId.set(artifact.artifact_id, artifact);
  }
  return [...byId.values()];
}

/**
 * Calls `onArrive` with the newest panel-only artifact that arrives live, so
 * the panel can open it. Artifacts that come with a conversation's transcript
 * (a sidebar switch, or recovering the open conversation after a reload) are
 * not new: everything seen while a resume is in flight, or in the first render,
 * is only recorded.
 */
function usePanelArrivals(
  artifacts: ArtifactMeta[],
  resuming: boolean,
  onArrive: (artifact: ArtifactMeta) => void,
): void {
  const seen = useRef<Set<string> | null>(null);
  useEffect(() => {
    const first = seen.current === null;
    const known = (seen.current ??= new Set());
    const unseen = artifacts.filter((a) => !known.has(a.artifact_id));
    for (const a of unseen) known.add(a.artifact_id);
    if (first || resuming) return;
    const newest = [...unseen].reverse().find((a) => isPanelOnly(a) && canOpenInPanel(a));
    if (newest) onArrive(newest);
  }, [artifacts, resuming, onArrive]);
}

/**
 * An artifact open in the panel. The viewer keeps its own header (name, copy,
 * download), so the panel adds no title or padding around it: the viewer's
 * card sits flush with the panel edges and fills its height. Its inline
 * limits (height caps, max width, border, margin) are lifted here. The
 * "All artifacts" control above it, or the Artifacts tab, returns to the list.
 * PPLT-362's shared viewer frame replaces this.
 */
function ArtifactViewer({
  artifact,
  onBack,
  containerRef,
}: {
  artifact: ArtifactMeta;
  onBack: () => void;
  containerRef?: React.Ref<HTMLDivElement>;
}) {
  return (
    <div ref={containerRef} className="flex min-h-0 flex-1 flex-col">
      <div className="shrink-0 px-4 py-1.5">
        <Button variant="ghost" size="xs" icon={<ChevronLeft />} label="All artifacts" onClick={onBack} />
      </div>
      <ArtifactViewerBody artifact={artifact} />
    </div>
  );
}

function ArtifactViewerBody({ artifact }: { artifact: ArtifactMeta }) {
  return (
    <div
      data-testid="panel-viewer"
      className={[
        "flex min-h-0 flex-1 flex-col overflow-hidden border-t border-base-300",
        // ElementList's wrapper, then the viewer's card: fill the panel.
        "[&>div]:m-0 [&>div]:flex [&>div]:min-h-0 [&>div]:flex-1 [&>div]:flex-col",
        "[&>div>*]:m-0 [&>div>*]:flex [&>div>*]:min-h-0 [&>div>*]:flex-1 [&>div>*]:flex-col",
        "[&>div>*]:max-w-none [&>div>*]:rounded-none [&>div>*]:border-0",
        // The viewer's body (everything after its header row) fills and scrolls,
        // and a code block's background fills it too.
        "[&>div>*>*:last-child]:min-h-0 [&>div>*>*:last-child]:flex-1 [&>div>*>*:last-child]:overflow-auto",
        "[&_pre]:flex [&_pre]:flex-col [&_pre>code]:flex-1",
        // Inline height caps (code and table max-h-96, image 70vh, PDF 600px).
        "[&_[class*=max-h-]]:max-h-none [&_iframe]:h-full",
      ].join(" ")}
    >
      <ElementList elements={[artifactToElement(artifact)]} />
    </div>
  );
}

/** A card in the Artifacts list: opens in the panel when it has a viewer there, else the raw file in a tab. */
function ArtifactCardLink({
  artifact,
  onOpen,
  children,
}: {
  artifact: ArtifactMeta;
  onOpen: () => void;
  children: React.ReactNode;
}) {
  const viewable = canOpenInPanel(artifact);
  return (
    <a
      href={artifactContentUrl(artifact)}
      target="_blank"
      rel="noreferrer"
      onClick={(event) => {
        if (!viewable) return;
        event.preventDefault();
        onOpen();
      }}
      className="card border border-base-300 bg-base-200 transition-colors hover:border-line-primary hover:bg-base-300"
    >
      {children}
    </a>
  );
}

function ArtifactCard({ artifact, onOpen }: { artifact: ArtifactMeta; onOpen: () => void }) {
  return (
    <ArtifactCardLink artifact={artifact} onOpen={onOpen}>
      <div className="card-body gap-1.5 p-3">
        <div className="flex items-start justify-between gap-2">
          <span className="min-w-0 truncate text-sm font-semibold text-base-content">{artifact.name}</span>
          <Tag mono label={artifact.render_hint} />
        </div>
        {artifact.description && (
          <p className="m-0 line-clamp-2 text-xs leading-snug text-content-subtle">{artifact.description}</p>
        )}
      </div>
    </ArtifactCardLink>
  );
}

/** "PNG image", "CSV file": the name's extension, and whether the upload is an image. */
function uploadTypeLabel(artifact: ArtifactMeta): string {
  const image = artifact.render_hint === "image";
  const extension = /\.([a-z0-9]+)$/i.exec(artifact.name)?.[1];
  if (!extension) return image ? "Image" : "File";
  return `${extension.toUpperCase()} ${image ? "image" : "file"}`;
}

/** A file the user attached, in the "Uploaded by you" section. Opens like an `ArtifactCard`. */
function UploadCard({ upload, onOpen }: { upload: ConversationUpload; onOpen: () => void }) {
  const { artifact, sizeBytes } = upload;
  const meta = [uploadTypeLabel(artifact), sizeBytes === null ? null : formatBytes(sizeBytes)];
  return (
    <ArtifactCardLink artifact={artifact} onOpen={onOpen}>
      <div className="card-body flex-row items-center gap-3 p-3">
        <UploadThumb artifact={artifact} />
        <div className="flex min-w-0 flex-col items-start gap-1">
          <span className="min-w-0 max-w-full truncate text-sm font-semibold text-base-content">
            {artifact.name}
          </span>
          <span className="text-xs text-content-subtle">{meta.filter(Boolean).join(" · ")}</span>
          <Tag label="Uploaded" />
        </div>
      </div>
    </ArtifactCardLink>
  );
}

/** A single square button in the collapsed icon rail. */
function RailButton({
  active,
  label,
  size = 40,
  onClick,
  children,
}: {
  active?: boolean;
  label: string;
  size?: 32 | 40;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={onClick}
      className={`flex shrink-0 items-center justify-center rounded-lg transition-colors ${
        size === 32 ? "size-8" : "size-10"
      } ${
        active
          ? "bg-tint-primary-strong text-primary-ink"
          : "text-content-subtle hover:bg-base-300 hover:text-base-content"
      }`}
    >
      {children}
    </button>
  );
}

interface StatusPanelProps {
  /** When true, render the 64px icon rail instead of the full panel. */
  collapsed: boolean;
  /** Collapse the panel to the icon rail. */
  onCollapse: () => void;
  /** Expand the panel back to its full width. */
  onExpand: () => void;
  /** Told whether an artifact viewer is open, so the layout can widen the panel. */
  onViewerOpenChange?: (open: boolean) => void;
  /** Below lg the panel is a drawer: an X closes it, in place of the collapse toggle. */
  onClose?: () => void;
  /**
   * Below lg: open the drawer, because the panel is about to show something the
   * user asked for (an upload line clicked in the chat) or that only shows
   * here (a panel-only artifact that just arrived). The docked rail expands
   * through `onExpand` instead.
   */
  onReveal?: () => void;
}

/**
 * Right-hand status rail for Home: a DaisyUI tab bar switching between Active
 * Jobs and Artifacts. Artifacts are live off the conversation transcript; job
 * cards get wired in as that data source lands.
 *
 * Collapses to a 64px icon rail (Figma `status-rail-collapsed`), symmetric with
 * the left sidebar: a PanelRight toggle on top, then one icon per tab. Clicking
 * a tab icon expands the rail straight to that tab. The open/closed width lives
 * on LayoutHome's `<aside>`; `tab` stays here so it survives a collapse/expand.
 */
export function StatusPanel({
  collapsed,
  onCollapse,
  onExpand,
  onViewerOpenChange,
  onClose,
  onReveal,
}: StatusPanelProps) {
  const [tab, setTab] = useState<StatusTab>("jobs");
  const { items, resumingConversationId, artifactRequest } = useChatState();
  const artifacts = useConversationArtifacts(items);
  // Uploads are their own list (the Artifact Contract gives them to the upload
  // path), so an upload never shows twice and never opens itself on arrival.
  const uploads = conversationUploads(items);
  const total = uploads.length + artifacts.length;
  const resuming = resumingConversationId !== null;
  const [openId, setOpenId] = useState<string | null>(null);
  const opened =
    [...uploads.map((u) => u.artifact), ...artifacts].find((a) => a.artifact_id === openId) ?? null;
  const viewerShowing = !collapsed && tab === "artifacts" && opened !== null;
  useEffect(() => {
    onViewerOpenChange?.(viewerShowing);
  }, [viewerShowing, onViewerOpenChange]);

  // Bring the panel on screen for something to show: the docked rail expands
  // if it's collapsed, and below lg the drawer opens.
  const reveal = useCallback(() => {
    if (collapsed) onExpand();
    onReveal?.();
  }, [collapsed, onExpand, onReveal]);

  // A new panel-only artifact (e.g. a generated MOOSE input) opens itself,
  // since the message no longer shows it inline.
  const openArrival = useCallback(
    (artifact: ArtifactMeta) => {
      setTab("artifacts");
      setOpenId(artifact.artifact_id);
      reveal();
    },
    [reveal],
  );
  usePanelArrivals(artifacts, resuming, openArrival);

  // A click on an upload line in the chat asks the panel to open it. A request
  // made before this panel mounted is old, so only a new `seq` opens anything.
  const handledSeq = useRef(artifactRequest?.seq ?? 0);
  const viewerRef = useRef<HTMLDivElement>(null);
  const [revealSeq, setRevealSeq] = useState<number | null>(null);
  useEffect(() => {
    if (!artifactRequest || artifactRequest.seq === handledSeq.current) return;
    handledSeq.current = artifactRequest.seq;
    setTab("artifacts");
    setOpenId(artifactRequest.id);
    setRevealSeq(artifactRequest.seq);
    reveal();
  }, [artifactRequest, reveal]);

  // Then bring the viewer into view once it renders (after the panel expands).
  // jsdom has no scrollIntoView, hence the optional call.
  useEffect(() => {
    if (revealSeq === null || !viewerShowing) return;
    viewerRef.current?.scrollIntoView?.({ block: "nearest" });
    // The scroll is done once; clearing the request stops it scrolling again
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setRevealSeq(null);
  }, [revealSeq, viewerShowing]);

  if (collapsed) {
    const openTo = (next: StatusTab) => {
      setTab(next);
      onExpand();
    };
    return (
      <div className="flex h-full min-h-0 w-full flex-col items-center gap-2.5 bg-base-200 pt-5">
        <RailButton size={32} label="Expand status panel" onClick={onExpand}>
          <PanelRight size={16} />
        </RailButton>
        <div className="h-2" aria-hidden />
        <RailButton active={tab === "jobs"} label="Active Jobs" onClick={() => openTo("jobs")}>
          <Cpu size={20} />
        </RailButton>
        <RailButton
          active={tab === "artifacts"}
          label={total > 0 ? `Artifacts (${total})` : "Artifacts"}
          onClick={() => openTo("artifacts")}
        >
          <FolderOpen size={20} />
        </RailButton>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center justify-between gap-2 px-4 pt-4 md:px-6 md:pt-6">
        <div role="tablist" className="tabs tabs-border mr-auto">
          <button
            role="tab"
            className={`tab text-xs font-bold uppercase tracking-wide ${tab === "jobs" ? "tab-active" : ""}`}
            onClick={() => setTab("jobs")}
          >
            Active Jobs
          </button>
          <button
            role="tab"
            className={`tab text-xs font-bold uppercase tracking-wide ${tab === "artifacts" ? "tab-active" : ""}`}
            onClick={() => {
              // Also the way back to the list from an open artifact.
              setTab("artifacts");
              setOpenId(null);
            }}
          >
            Artifacts{total > 0 && ` (${total})`}
          </button>
        </div>
        {onClose ? (
          <Button
            variant="ghost"
            size="md"
            icon={<X />}
            muted={false}
            ariaLabel="Close status panel"
            tooltipPlacement="left"
            onClick={onClose}
          />
        ) : (
          <RailButton size={32} label="Collapse status panel" onClick={onCollapse}>
            <PanelRight size={18} />
          </RailButton>
        )}
      </div>

      {tab === "jobs" ? (
        <EmptyState
          icon={<Cpu size={32} />}
          title="No Active Jobs"
          hint="Assigned solver pipelines will display here"
        />
      ) : total === 0 ? (
        <EmptyState
          icon={<FolderOpen size={32} />}
          title="No Artifacts Yet"
          hint="Generated artifacts will display here"
        />
      ) : opened ? (
        <ArtifactViewer artifact={opened} onBack={() => setOpenId(null)} containerRef={viewerRef} />
      ) : (
        <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-6 py-4">
          {uploads.length > 0 && (
            <>
              <SectionLabel as="h3">{`Uploaded by you · ${uploads.length}`}</SectionLabel>
              {uploads.map((upload) => (
                <UploadCard
                  key={upload.artifact.artifact_id}
                  upload={upload}
                  onOpen={() => setOpenId(upload.artifact.artifact_id)}
                />
              ))}
              <SectionLabel as="h3" className="mt-4">{`Generated · ${artifacts.length}`}</SectionLabel>
              {artifacts.length === 0 && (
                <p className="m-0 text-xs text-content-subtle">No generated artifacts yet.</p>
              )}
            </>
          )}
          {artifacts.map((artifact) => (
            <ArtifactCard
              key={artifact.artifact_id}
              artifact={artifact}
              onOpen={() => setOpenId(artifact.artifact_id)}
            />
          ))}
        </div>
      )}
    </div>
  );
}
