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

import { Fragment, useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Square,
  ChevronDown,
  ChevronRight,
  Wrench,
  Paperclip,
  Plus,
  Workflow as WorkflowIcon,
  X,
  FileText,
  Loader2,
  AlertCircle,
} from "lucide-react";
import { skipToken } from "@reduxjs/toolkit/query/react";
import { apiErrorMessage } from "@/lib/api/baseApi";
import { useGetConfigQuery, useLazyListCommandsQuery, useUploadFileMutation } from "./chatApi";
import { chatStore, useChatState } from "./store/chat";
import type { ChatItem, NeedsInfoItem, PlanItem, ToolItem } from "./store/chat";
import type { SlashCommand, UploadDescriptor, Workflow } from "@/lib/api/types";
import { formatBytes } from "@/lib/bytes";
import {
  inputHint,
  readRecentWorkflowIds,
  recentWorkflows,
  rememberRecentWorkflow,
  toComposerWorkflow,
  versionLabel,
  workflowForCommand,
  type ComposerWorkflow,
} from "./composerWorkflow";
import { WorkflowChip } from "./WorkflowChip";
import { FollowupForm } from "./FollowupForm";
import { SlashCommandMenu, type SlashMenuState } from "./SlashCommandMenu";
import { parseTaskPlan } from "./taskPlan";
import { TaskPlanList } from "./TaskPlanList";
import { completion, filterCommands, slashMenuAction, slashOptionId, slashQuery } from "./slashCommands";
import { UploadLines } from "./UploadLines";
import { WelcomeScreen } from "./WelcomeScreen";
import { Button } from "@/components/ui/Button";
import { MenuButton, type MenuItem } from "@/components/ui/Menu";
import { StatusPill } from "@/components/ui/StatusPill";
import { useGetWorkflowQuery, useListWorkflowsQuery, WORKFLOWS_MAX_AGE_SECONDS } from "@/features/workflows";
import { Markdown } from "@/components/ui/Markdown";
import { ElementList } from "@/features/artifacts";
import { logoCandidates, useBranding, useLogoFallback } from "@/features/shell";
import { ApprovalCard, useApprovals, type ApprovalEntry } from "@/features/user-approval";
import { artifactsToElements, inlineArtifacts } from "@/features/artifacts";

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

/** The mark when neither the project nor the org has a logo, or neither loads. */
const DEFAULT_ASSISTANT_MARK = "/images/Prometheus_mark_white.png";

/**
 * The assistant's mark beside each reply: the picked project's logo, or the
 * org's, or the Prometheus mark without either (PPLT-627). A logo that fails
 * to load falls through to the next, as in the sidebar.
 */
function AssistantAvatar() {
  const branding = useBranding();
  const candidates = logoCandidates(branding);
  // Keyed by the logo list so a new logo gets a fresh try after an earlier one failed
  return <AssistantMark key={candidates.join("\n")} candidates={candidates} name={branding.projectName} />;
}

function AssistantMark({ candidates, name }: { candidates: string[]; name: string }) {
  const { src, onError } = useLogoFallback(candidates);
  return (
    <img
      src={src ?? DEFAULT_ASSISTANT_MARK}
      alt={name}
      onError={src ? onError : undefined}
      className="w-6 h-6 rounded-full shrink-0 bg-neutral object-contain p-1"
    />
  );
}

function ToolStep({ item }: { item: ToolItem }) {
  const [open, setOpen] = useState(false);
  const isDone = item.done;
  const history = item.history.filter(Boolean);
  const hasHistory = history.length > 0;

  return (
    <div className="flex gap-2 justify-start">
      <div className="w-6 h-6 shrink-0 flex items-center justify-center">
        <Wrench size={13} className={isDone ? "text-content-subtle" : "text-primary-ink animate-pulse"} />
      </div>
      <div className="flex flex-col gap-0.5 max-w-xl">
        <button
          className="flex items-center gap-1 text-sm text-content-subtle hover:text-content-muted transition-colors text-left"
          onClick={() => setOpen((v) => !v)}
          disabled={!hasHistory}
        >
          {hasHistory ? (
            open ? (
              <ChevronDown size={13} />
            ) : (
              <ChevronRight size={13} />
            )
          ) : (
            <span className="w-3.25" />
          )}
          <span className={isDone ? "" : "italic text-shimmer"}>{item.name || "Processing…"}</span>
        </button>
        {open && hasHistory && (
          <pre className="text-xs text-content-subtle bg-base-300 rounded p-2 whitespace-pre-wrap leading-5 mt-1">
            {history.join("\n")}
          </pre>
        )}
      </div>
    </div>
  );
}

function stepLabel(step: unknown): string {
  if (typeof step === "string") return step;
  if (step && typeof step === "object") {
    const s = step as Record<string, unknown>;
    const desc = typeof s.description === "string" ? s.description : "";
    const agent = typeof s.agent === "string" ? s.agent : typeof s.name === "string" ? s.name : "";
    if (agent && desc) return `${agent} — ${desc}`;
    return desc || agent || JSON.stringify(step);
  }
  return String(step);
}

function PlanCard({
  item,
  disabled,
  onDecide,
}: {
  item: PlanItem;
  disabled: boolean;
  onDecide: (approved: boolean) => void;
}) {
  const steps = Array.isArray((item.plan as { steps?: unknown[] })?.steps)
    ? (item.plan as { steps: unknown[] }).steps
    : [];
  const taskPlan = parseTaskPlan(item.plan);
  return (
    <div className="mt-2 rounded-xl border border-base-300 bg-base-200 p-4 max-w-xl space-y-3">
      {taskPlan ? (
        <TaskPlanList plan={taskPlan} />
      ) : (
        steps.length > 0 && (
          <ol className="list-decimal pl-5 space-y-1 text-sm">
            {steps.map((s, i) => (
              <li key={i}>{stepLabel(s)}</li>
            ))}
          </ol>
        )
      )}
      {item.decided === null && !item.autoApprove ? (
        <div className="flex gap-2">
          <Button
            variant="primary"
            size="sm"
            label="Approve"
            disabled={disabled}
            onClick={() => onDecide(true)}
          />
          <Button outline size="sm" label="Reject" disabled={disabled} onClick={() => onDecide(false)} />
        </div>
      ) : item.decided ? (
        <p className="text-xs text-content-subtle">Plan {item.decided}.</p>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// File upload
// ---------------------------------------------------------------------------

const DEFAULT_MAX_UPLOAD_BYTES = 100 * 1024 * 1024;
const USER_MESSAGE_TOP_PADDING = 16;
const LATEST_MESSAGE_BOTTOM_PADDING = 24;
const RESUME_FOLLOW_THRESHOLD = 40;
const COMPOSER_MAX_HEIGHT = 200;

/**
 * Fit the composer's input to its text, up to COMPOSER_MAX_HEIGHT. An input that
 * is not laid out measures 0, so it gets no fixed height and keeps its one-line
 * size from `rows` and its padding until the next fit.
 */
function fitTextarea(ta: HTMLTextAreaElement): void {
  ta.style.height = "auto";
  const height = ta.scrollHeight;
  ta.style.height = height > 0 ? `${Math.min(height, COMPOSER_MAX_HEIGHT)}px` : "";
}

interface Attachment {
  localId: string;
  file: File;
  uploading: boolean;
  descriptor?: UploadDescriptor;
  error?: string;
}

// A drag of text or a link carries no "Files" type, so it never shows the drop target.
function hasFiles(dt: DataTransfer | null | undefined): boolean {
  return Array.from(dt?.types ?? []).includes("Files");
}

// A ?prompt= query param prefills the composer (deep-link support). It only
// fills the input, never sends, and one pair of surrounding quotes is dropped.
function promptFromUrl(): string {
  const prefill = new URLSearchParams(window.location.search).get("prompt") ?? "";
  return prefill.length >= 2 && prefill.startsWith('"') && prefill.endsWith('"')
    ? prefill.slice(1, -1)
    : prefill;
}

// ---------------------------------------------------------------------------
// Main Chat component
// ---------------------------------------------------------------------------

/** The message box's id, so the shell can give it focus, e.g. once a run from the Workflow Console opens Home. */
export const CHAT_COMPOSER_ID = "chat-composer";

interface ChatProps {
  // Owned by the parent (LayoutHome) so that, once a second panel (artifact
  // viewer) is added alongside Chat, each panel scrolls independently and
  // the scrollbar sits at the panel boundary rather than hugging the
  // narrower max-w-4xl message column. Chat still owns all the scroll
  // *behavior* (autoscroll, spacer sizing, follow-latest detection) — only
  // the DOM node + its overflow styling live one level up.
  scrollContainerRef: React.RefObject<HTMLDivElement | null>;
  /** The add menu's "Browse all workflows…"; left out, the item isn't shown. */
  onBrowseWorkflows?: () => void;
}

export function Chat({ scrollContainerRef, onBrowseWorkflows }: ChatProps) {
  const { items, awaiting, resumingConversationId, conversationId } = useChatState();
  const { data: config } = useGetConfigQuery();
  const approvals = useApprovals();
  const approvalEntries = [...approvals.values()]
    .filter((e) => e.interaction.conversation_id === conversationId)
    .sort((a, b) => a.interaction.created_at.localeCompare(b.interaction.created_at));
  // A card sits under its turn's running step list; one whose turn isn't on screen
  // (not relayed yet, or from an earlier page load) goes at the end.
  const turnsOnScreen = new Set(items.flatMap((it) => (it.kind === "tool" && it.turnId ? [it.turnId] : [])));
  const cardsForTurn = (turnId: string) => approvalEntries.filter((e) => e.interaction.turn_id === turnId);
  const unplacedCards = approvalEntries.filter(
    (e) => !e.interaction.turn_id || !turnsOnScreen.has(e.interaction.turn_id),
  );
  const renderCard = (entry: ApprovalEntry) => (
    <div key={entry.interaction.id} className="flex gap-2 justify-start">
      <AssistantAvatar />
      <div className="flex-1">
        <ApprovalCard entry={entry} />
      </div>
    </div>
  );
  const maxUploadBytes = config?.max_upload_bytes || DEFAULT_MAX_UPLOAD_BYTES;

  const [input, setInput] = useState(promptFromUrl);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const lastUserMessageRef = useRef<HTMLDivElement>(null);
  const messageListRef = useRef<HTMLDivElement>(null);
  const spacerRef = useRef<HTMLDivElement>(null);
  const followLatestRef = useRef(true);
  const pendingUserScrollRef = useRef(false);
  const prevUserCountRef = useRef(0);
  const lastScrollTopRef = useRef(0);
  const [showScrollToLatest, setShowScrollToLatest] = useState(false);

  // Slash command menu: the list is fetched when a slash session starts (the input
  // turns into `/name`) and nothing has been fetched in this mount yet, or the last
  // fetch failed or came back unavailable. A failure while the menu stays open is
  // retried only by the next session.
  const slashMenuId = useId();
  const [triggerCommands, commandList] = useLazyListCommandsQuery();
  const commandsLoading = commandList.isUninitialized || commandList.isFetching;
  // The list the menu filters, only once a request has returned an available one.
  const readyCommands =
    !commandsLoading && !commandList.isError && commandList.data?.available
      ? commandList.data.commands
      : undefined;
  const commandsState: SlashMenuState = commandsLoading ? "loading" : readyCommands ? "ready" : "unavailable";
  // The trigger refetches by default, so a list cached by an earlier mount is not reused.
  const requestCommands = () => {
    if (commandList.isUninitialized || commandsState === "unavailable") void triggerCommands();
  };
  const [slashActiveIndex, setSlashActiveIndex] = useState(0);
  const [slashDismissed, setSlashDismissed] = useState(false);
  const query = slashQuery(input);
  const slashing = query !== null;
  const slashMenuOpen = slashing && !slashDismissed;
  const slashOptions = slashMenuOpen && readyCommands ? filterCommands(readyCommands, query) : [];
  const activeCommand: SlashCommand | undefined = slashOptions[slashActiveIndex];

  // The workflow attached to the next message (Figma B′.12), one at a time. The list is
  // fetched once the add menu opens or a slash session starts, and the attached
  // workflow's detail for its input hint.
  const [workflow, setWorkflow] = useState<ComposerWorkflow | null>(null);
  const [workflowsWanted, setWorkflowsWanted] = useState(false);
  const workflowList = useListWorkflowsQuery(undefined, {
    skip: !workflowsWanted,
    refetchOnMountOrArgChange: WORKFLOWS_MAX_AGE_SECONDS,
  });
  const listedWorkflows = workflowList.data?.available ? workflowList.data.workflows : [];
  const workflowDetail = useGetWorkflowQuery(workflow?.workflowId ?? skipToken);
  const workflowHint =
    workflow && workflowDetail.currentData ? inputHint(workflowDetail.currentData.inputs.required) : null;

  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploadFile] = useUploadFileMutation();
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  // Something sits above the input, which makes the input's padding smaller (B′.12)
  const hasAttachments = attachments.length > 0 || workflow !== null;
  const [dragActive, setDragActive] = useState(false);
  // Counts dragenter minus dragleave, so the target stays steady while the
  // pointer crosses the textarea and the buttons inside the composer.
  const dragDepthRef = useRef(0);
  const uploadingCount = attachments.filter((a) => a.uploading).length;
  const readyDescriptors = attachments
    .filter((a) => a.descriptor && !a.error)
    .map((a) => a.descriptor as UploadDescriptor);

  const handlePickFiles = () => fileInputRef.current?.click();

  const addFiles = (files: File[]) => {
    if (!files.length) return;

    const next: Attachment[] = [];
    for (const file of files) {
      const localId = `${file.name}-${file.size}-${Math.random().toString(36).slice(2)}`;
      if (file.size > maxUploadBytes) {
        next.push({ localId, file, uploading: false, error: "File exceeds the upload limit" });
        continue;
      }
      next.push({ localId, file, uploading: true });

      uploadFile(file)
        .unwrap()
        .then((descriptor) => {
          setAttachments((prev) =>
            prev.map((a) => (a.localId === localId ? { ...a, uploading: false, descriptor } : a)),
          );
        })
        .catch((err: unknown) => {
          const message = apiErrorMessage(err, "Upload failed");
          setAttachments((prev) =>
            prev.map((a) => (a.localId === localId ? { ...a, uploading: false, error: message } : a)),
          );
        });
    }
    setAttachments((prev) => [...prev, ...next]);
  };

  const handleFilesSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    addFiles(files);
  };

  const removeAttachment = (localId: string) =>
    setAttachments((prev) => prev.filter((a) => a.localId !== localId));

  const changeInput = (value: string) => {
    if (!slashing && slashQuery(value) !== null) {
      requestCommands();
      // So a workflow picked from the menu can be attached as a chip
      setWorkflowsWanted(true);
    }
    setInput(value);
    setSlashDismissed(false);
    setSlashActiveIndex(0);
  };

  /** Attach `w` to the next message, replacing any attached workflow. */
  const attachWorkflow = (w: Workflow) => {
    setWorkflow(toComposerWorkflow(w));
    rememberRecentWorkflow(w.workflow_id);
    textareaRef.current?.focus();
  };

  // The trailing space of the completion closes the menu (slashQuery turns null). A
  // workflow's command attaches the workflow instead, as the add menu does, when the
  // list has it; else it's typed like any command.
  const completeCommand = (command: SlashCommand) => {
    const listed =
      command.kind === "workflow" ? workflowForCommand(command.name, listedWorkflows) : undefined;
    if (listed) {
      attachWorkflow(listed);
      changeInput("");
    } else {
      changeInput(completion(command));
    }
  };

  // `input` started from the ?prompt= param (promptFromUrl). A prefilled `/name`
  // starts a slash session too, so fetch the commands; nothing has been fetched
  // yet on mount. Then scrub the param so a reload or a remount doesn't fill the
  // composer again.
  useEffect(() => {
    const prefill = promptFromUrl();
    if (prefill) {
      if (slashQuery(prefill) !== null) void triggerCommands();
      window.history.replaceState(null, "", window.location.pathname);
    }
  }, [triggerCommands]);

  const lastItem: ChatItem | undefined = items[items.length - 1];
  let lastUserIdx = -1;
  for (let i = items.length - 1; i >= 0; i--) {
    if (items[i].kind === "user") {
      lastUserIdx = i;
      break;
    }
  }
  const userCount = items.filter((i) => i.kind === "user").length;
  const hasMessages = items.length > 0;
  // A resume clears `items` before awaiting, so `hasMessages` alone cannot tell an
  // empty conversation from one still being fetched — without this the welcome
  // screen flashed for the whole round trip.
  const resuming = resumingConversationId !== null;
  // An upload is staged under the session's current conversation, which is still
  // the previous one until the resume returns; the paperclip and the drop share this rule.
  const uploadDisabled = awaiting || resuming;
  // Derived, so the target hides when the composer turns disabled during a drag.
  const showDropTarget = dragActive && !uploadDisabled;

  const resetDrag = useCallback(() => {
    dragDepthRef.current = 0;
    setDragActive(false);
  }, []);

  // Stop the browser from opening or downloading a file dropped outside the composer.
  useEffect(() => {
    const blockFileDrop = (e: DragEvent) => {
      // A composer drag was already handled by its own React handler.
      if (!hasFiles(e.dataTransfer) || e.defaultPrevented) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "none";
    };
    const onWindowDrop = (e: DragEvent) => {
      blockFileDrop(e);
      resetDrag();
    };
    window.addEventListener("dragover", blockFileDrop);
    window.addEventListener("drop", onWindowDrop);
    window.addEventListener("dragend", resetDrag);
    return () => {
      window.removeEventListener("dragover", blockFileDrop);
      window.removeEventListener("drop", onWindowDrop);
      window.removeEventListener("dragend", resetDrag);
    };
  }, [resetDrag]);

  const handleComposerDragEnter = (e: React.DragEvent<HTMLDivElement>) => {
    if (!hasFiles(e.dataTransfer)) return;
    dragDepthRef.current += 1;
    setDragActive(true);
  };

  const handleComposerDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if (!hasFiles(e.dataTransfer)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = uploadDisabled ? "none" : "copy";
  };

  const handleComposerDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    if (!hasFiles(e.dataTransfer)) return;
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setDragActive(false);
  };

  const handleComposerDrop = (e: React.DragEvent<HTMLDivElement>) => {
    if (!hasFiles(e.dataTransfer)) return;
    e.preventDefault();
    resetDrag();
    if (uploadDisabled) return;
    addFiles(Array.from(e.dataTransfer.files));
  };

  // Disabling the textarea for a resume drops its focus (a reload mounts it
  // enabled, so `autoFocus` fires first); give it back once the transcript lands.
  useEffect(() => {
    if (!resuming) textareaRef.current?.focus();
  }, [resuming]);

  // Fit the input to its text. The padding changes when an attachment or workflow
  // comes or goes, so refit then too, or the old height clips the line.
  // The input always renders, so the ref is set by the time an effect runs.
  useEffect(() => {
    fitTextarea(textareaRef.current!);
  }, [input, hasAttachments]);

  // A fit while the input is not laid out (a hidden tree during a route change)
  // measures nothing, so refit once it has a width again, or when the width
  // changes and the text wraps differently.
  useEffect(() => {
    const ta = textareaRef.current!;
    let width = ta.clientWidth;
    const observer = new ResizeObserver(() => {
      if (ta.clientWidth === width) return;
      width = ta.clientWidth;
      fitTextarea(ta);
    });
    observer.observe(ta);
    return () => observer.disconnect();
  }, []);

  const showLoadingDots = awaiting && lastItem?.kind === "user";

  // Once real content overflows, keep enough trailing room for the newest user
  // message to sit near the top. Measure with the previous spacer intact so a
  // temporary reset cannot clamp the scroll position during a streamed response.
  const updateSpacer = useCallback(() => {
    const el = scrollContainerRef.current;
    const userMsg = lastUserMessageRef.current;
    const spacer = spacerRef.current;
    if (!spacer) return;
    if (!el || !userMsg) {
      spacer.style.minHeight = "0px";
      return;
    }
    const elRect = el.getBoundingClientRect();
    const userTop = el.scrollTop + userMsg.getBoundingClientRect().top - elRect.top;
    const heightWithoutSpacer = el.scrollHeight - spacer.getBoundingClientRect().height;
    if (heightWithoutSpacer <= el.clientHeight) {
      spacer.style.minHeight = "0px";
      return;
    }
    const needed = Math.max(0, userTop + el.clientHeight - USER_MESSAGE_TOP_PADDING - heightWithoutSpacer);
    spacer.style.minHeight = `${Math.ceil(needed)}px`;
  }, [scrollContainerRef]);

  // The spacer's previous sibling is always the latest rendered content,
  // including loading, tool, and ask rows that are not assistant messages.
  const getLatestScrollTop = useCallback(() => {
    const el = scrollContainerRef.current;
    const userMsg = lastUserMessageRef.current;
    const spacer = spacerRef.current;
    const latestContent = spacer?.previousElementSibling;
    if (!el || !userMsg || !latestContent) return 0;

    const elRect = el.getBoundingClientRect();
    const userTop = el.scrollTop + userMsg.getBoundingClientRect().top - elRect.top;
    const latestContentBottom = el.scrollTop + latestContent.getBoundingClientRect().bottom - elRect.top;
    return Math.max(
      userTop - USER_MESSAGE_TOP_PADDING,
      latestContentBottom - el.clientHeight + LATEST_MESSAGE_BOTTOM_PADDING,
      0,
    );
  }, [scrollContainerRef]);

  const scrollToLatest = useCallback(
    (behavior: ScrollBehavior) => {
      const el = scrollContainerRef.current;
      if (!el) return;
      const top = getLatestScrollTop();
      if (Math.abs(top - el.scrollTop) > 1) el.scrollTo({ top, behavior });
      if (behavior === "auto") lastScrollTopRef.current = el.scrollTop;
    },
    [getLatestScrollTop, scrollContainerRef],
  );

  useLayoutEffect(() => {
    updateSpacer();
    const newUserMessage = userCount > prevUserCountRef.current;
    prevUserCountRef.current = userCount;

    if (!followLatestRef.current) return;
    const smooth = pendingUserScrollRef.current && newUserMessage;
    if (smooth) pendingUserScrollRef.current = false;
    scrollToLatest(
      smooth && !window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "smooth" : "auto",
    );
  }, [awaiting, items, scrollToLatest, updateSpacer, userCount]);

  useEffect(() => {
    const el = scrollContainerRef.current;
    const messageList = messageListRef.current;
    if (!el || !messageList) return;

    let frame = 0;
    let initialized = false;
    const syncLayout = () => {
      if (!initialized) {
        initialized = true;
        return;
      }
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        updateSpacer();
        if (followLatestRef.current) scrollToLatest("auto");
      });
    };
    // Handles wrapping, panel resizes, expanded tools, and async viewer loads.
    const observer = new ResizeObserver(syncLayout);
    observer.observe(el);
    observer.observe(messageList);

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [hasMessages, scrollContainerRef, scrollToLatest, updateSpacer]);

  const handleScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    const scrollingUp = el.scrollTop < lastScrollTopRef.current - 1;
    const nearLatest = getLatestScrollTop() - el.scrollTop <= RESUME_FOLLOW_THRESHOLD;
    lastScrollTopRef.current = el.scrollTop;

    if (scrollingUp) {
      followLatestRef.current = false;
      setShowScrollToLatest(true);
    } else if (nearLatest) {
      followLatestRef.current = true;
      setShowScrollToLatest(false);
    } else if (!followLatestRef.current) {
      setShowScrollToLatest(true);
    }
  };

  const handleScrollToLatest = () => {
    followLatestRef.current = true;
    setShowScrollToLatest(false);
    updateSpacer();
    scrollToLatest(window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth");
  };

  const handleSend = (content = input.trim()) => {
    // One turn at a time (the store refuses too); keep the draft until this one ends.
    if (awaiting) return;
    if (!content && !readyDescriptors.length && !workflow) return;
    if (uploadingCount > 0) return;
    followLatestRef.current = true;
    pendingUserScrollRef.current = true;
    setShowScrollToLatest(false);
    void (workflow
      ? chatStore.sendTurn(content, readyDescriptors, workflow)
      : chatStore.sendTurn(content, readyDescriptors));
    setInput("");
    setAttachments([]);
    setWorkflow(null);
  };

  const workflowStatus =
    workflowList.isError || workflowList.data?.available === false
      ? "The workflows can't be listed right now."
      : !workflowList.data
        ? "Loading workflows..."
        : listedWorkflows.length === 0
          ? "No workflows are available."
          : undefined;
  const workflowItems: MenuItem[] = workflowStatus
    ? []
    : [
        ...recentWorkflows(listedWorkflows, readRecentWorkflowIds()).map((w): MenuItem => ({
          label: w.name,
          hint: versionLabel(w.version),
          onSelect: () => attachWorkflow(w),
        })),
        ...(onBrowseWorkflows ? [{ label: "Browse all workflows…", onSelect: onBrowseWorkflows }] : []),
      ];
  const handleStop = () => chatStore.stop();

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (slashMenuOpen && !(e.key === "Enter" && e.shiftKey) && !e.nativeEvent.isComposing) {
      const action = slashMenuAction(e.key, slashActiveIndex, slashOptions.length);
      // Enter on a fully typed command sends it, as it did before the menu; Tab still completes.
      const typedExactly =
        e.key === "Enter" &&
        activeCommand !== undefined &&
        query?.toLowerCase() === activeCommand.name.toLowerCase();
      if (action && !typedExactly) {
        e.preventDefault();
        if (action.type === "move") setSlashActiveIndex(action.index);
        else if (action.type === "complete") completeCommand(slashOptions[slashActiveIndex]);
        else setSlashDismissed(true);
        return;
      }
    }
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      handleSend();
    }
  };

  const renderItem = (item: ChatItem, i: number) => {
    const userRef = i === lastUserIdx ? lastUserMessageRef : undefined;

    switch (item.kind) {
      case "user":
        return (
          <div key={item.id} ref={userRef} className="flex flex-col items-end gap-2">
            {item.workflow && <WorkflowChip name={item.workflow.name} version={item.workflow.version} />}
            {item.text ? (
              <span className="px-4 py-2 rounded-xl max-w-xl text-base whitespace-pre-wrap bg-base-300 text-base-content">
                {item.text}
              </span>
            ) : null}
            <UploadLines lines={item.uploads} />
          </div>
        );

      case "tool":
        return (
          <div key={item.id} className="space-y-2">
            <ToolStep item={item} />
          </div>
        );

      case "error":
        return (
          <div key={item.id} className="flex gap-2 justify-start">
            <div className="w-6 h-6 shrink-0 flex items-center justify-center">
              <AlertCircle size={14} className="text-error-ink" />
            </div>
            <div className="flex-1 text-sm text-error-ink bg-tint-error rounded px-3 py-2">{item.text}</div>
          </div>
        );

      case "needs_info": {
        const ni = item as NeedsInfoItem;
        return (
          <div key={item.id} className="flex gap-2 justify-start">
            <AssistantAvatar />
            <div className="flex-1 text-base text-base-content">
              {ni.message && <Markdown>{ni.message}</Markdown>}
              <ElementList
                elements={artifactsToElements(inlineArtifacts(ni.artifacts))}
                onSend={handleSend}
              />
              <FollowupForm
                fields={ni.fields}
                disabled={ni.submitted || awaiting}
                onSubmit={(answers) => chatStore.submitFollowup(ni.id, answers)}
              />
            </div>
          </div>
        );
      }

      case "plan": {
        const pl = item as PlanItem;
        return (
          <div key={item.id} className="flex gap-2 justify-start">
            <AssistantAvatar />
            <div className="flex-1 text-base text-base-content">
              {pl.message && <Markdown>{pl.message}</Markdown>}
              <PlanCard item={pl} disabled={awaiting} onDecide={(ok) => chatStore.decidePlan(pl.id, ok)} />
            </div>
          </div>
        );
      }

      case "assistant":
        return (
          <div key={item.id} className="flex gap-2 justify-start">
            <AssistantAvatar />
            <div className="flex-1 text-base text-base-content [&_p]:text-[length:inherit] [&_p]:leading-normal [&_p]:my-2 [&_p:first-child]:mt-0 [&_p:last-child]:mb-0 [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:my-2 [&_ol]:list-decimal [&_ol]:pl-5 [&_ol]:my-2 [&_a]:underline">
              {item.text && <Markdown>{item.text}</Markdown>}
              <ElementList
                elements={artifactsToElements(inlineArtifacts(item.artifacts))}
                onSend={handleSend}
              />
              {item.recommendedMaterials.length > 0 && (
                <p className="mt-2 text-sm text-content-muted">
                  Recommended materials: {item.recommendedMaterials.join(", ")}
                </p>
              )}
              {item.followUpSuggestions.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-2">
                  {item.followUpSuggestions.map((s) => (
                    <Button
                      key={s}
                      outline
                      size="xs"
                      label={s}
                      disabled={awaiting}
                      onClick={() => handleSend(s)}
                    />
                  ))}
                </div>
              )}
            </div>
          </div>
        );
    }
  };

  return (
    <div className="flex flex-col flex-1 w-full overflow-hidden">
      <div className="relative flex flex-1 min-h-0 overflow-hidden">
        {resuming ? (
          <div className="flex min-w-0 flex-1 flex-col items-center justify-center gap-4" role="status">
            <span className="loading loading-spinner w-16 h-16 text-primary-ink" />
            <p className="text-lg text-content-muted">Loading conversation&hellip;</p>
          </div>
        ) : !hasMessages && approvalEntries.length === 0 ? (
          // An approval card replaces the welcome screen, so a pending request is never hidden
          <WelcomeScreen onSelect={(text) => handleSend(text)} />
        ) : (
          <div className="flex min-w-0 flex-1 flex-col">
            <div className="flex shrink-0 items-center justify-end px-6 pb-4 pt-6">
              <StatusPill tone="success" label="Active" />
            </div>
            <div ref={scrollContainerRef} onScroll={handleScroll} className="flex-1 overflow-y-auto">
              <div ref={messageListRef} className="max-w-4xl mx-auto p-5 space-y-5">
                {items.map((item, i) =>
                  item.kind === "tool" && item.turnId && turnsOnScreen.has(item.turnId) ? (
                    <Fragment key={item.id}>
                      {renderItem(item, i)}
                      {cardsForTurn(item.turnId).map(renderCard)}
                    </Fragment>
                  ) : (
                    renderItem(item, i)
                  ),
                )}

                {unplacedCards.map(renderCard)}

                {showLoadingDots && (
                  <div
                    className="flex gap-2 justify-start"
                    aria-live="polite"
                    aria-label="Assistant is thinking"
                  >
                    <AssistantAvatar />
                    <span className="loading loading-dots loading-md text-base-content self-center" />
                  </div>
                )}

                <div ref={spacerRef} aria-hidden />
              </div>
            </div>
          </div>
        )}

        {hasMessages && (
          <div
            className={`absolute bottom-4 left-1/2 z-10 -translate-x-1/2 transition-all duration-200 motion-reduce:transition-none ${
              showScrollToLatest ? "translate-y-0 opacity-100" : "pointer-events-none translate-y-2 opacity-0"
            }`}
            inert={!showScrollToLatest}
          >
            <Button
              shape="circle"
              size="sm"
              icon={<ArrowDown />}
              ariaLabel="Scroll to latest message"
              onClick={() => {
                handleScrollToLatest();
                // The wrapper turns inert and drops focus; give it to the composer.
                textareaRef.current?.focus();
              }}
            />
          </div>
        )}
      </div>

      <div className="px-4 pt-3 pb-2">
        <div className="max-w-4xl mx-auto">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept="*/*"
            className="hidden"
            onChange={handleFilesSelected}
          />
          <div
            className={`relative rounded-3xl border shadow-raised transition-all ${
              showDropTarget
                ? "border-primary-mark bg-tint-primary"
                : "border-base-300 bg-base-200 focus-within:border-primary-mark"
            }`}
            role="group"
            aria-label="Message composer"
            onDragEnter={handleComposerDragEnter}
            onDragOver={handleComposerDragOver}
            onDragLeave={handleComposerDragLeave}
            onDrop={handleComposerDrop}
          >
            {slashMenuOpen && (
              <SlashCommandMenu
                id={slashMenuId}
                state={commandsState}
                commands={slashOptions}
                activeIndex={slashActiveIndex}
                onSelect={(command) => {
                  completeCommand(command);
                  textareaRef.current?.focus();
                }}
              />
            )}
            {hasAttachments && (
              <div className="flex flex-wrap gap-2 px-3 pt-2">
                {workflow && (
                  <WorkflowChip
                    name={workflow.name}
                    version={workflow.version}
                    onRemove={() => {
                      setWorkflow(null);
                      textareaRef.current?.focus();
                    }}
                  />
                )}
                {attachments.map((a) => (
                  <div
                    key={a.localId}
                    className={`flex items-center gap-2 rounded-full pl-2 pr-1 py-1 text-xs ${
                      a.error ? "bg-tint-error text-error" : "bg-base-300 text-base-content"
                    }`}
                    title={a.error ?? `${a.file.name} (${formatBytes(a.file.size)})`}
                  >
                    {a.uploading ? (
                      <Loader2 size={12} className="animate-spin" role="img" aria-label="Uploading" />
                    ) : (
                      <FileText size={12} />
                    )}
                    <span className="max-w-45 truncate">{a.file.name}</span>
                    <span className="text-content-subtle">{formatBytes(a.file.size)}</span>
                    <button
                      onClick={() => removeAttachment(a.localId)}
                      className="rounded-full p-0.5 hover:bg-base-100"
                      aria-label={`Remove ${a.file.name}`}
                    >
                      <X size={12} />
                    </button>
                  </div>
                ))}
              </div>
            )}
            <div className="relative flex items-end">
              {/* One line high with nothing attached (52px, B′.2); with the attachments
                  row above it the input is shorter, so the whole is 74px (B′.12) */}
              <div className={`absolute left-2.5 ${hasAttachments ? "bottom-1" : "bottom-2.5"}`}>
                <MenuButton
                  ariaLabel="Add"
                  menuLabel="Add to message"
                  icon={<Plus className="size-4.5" />}
                  variant="ghost"
                  size="sm"
                  disabled={resuming}
                  onOpen={() => setWorkflowsWanted(true)}
                  entries={[
                    {
                      label: "Attach files",
                      icon: <Paperclip />,
                      onSelect: handlePickFiles,
                      disabled: uploadDisabled,
                    },
                    { kind: "divider" },
                    {
                      kind: "group",
                      label: "Use a workflow",
                      icon: <WorkflowIcon className="text-accent" />,
                      hint: <kbd className="kbd kbd-xs">/</kbd>,
                      status: workflowStatus,
                      items: workflowItems,
                    },
                  ]}
                />
              </div>
              <textarea
                ref={textareaRef}
                id={CHAT_COMPOSER_ID}
                // The placeholder stays one line, cut off on a narrow screen: a workflow's hint can be long
                className={`flex-1 bg-transparent resize-none outline-none pl-14 pr-14 text-base leading-6 placeholder:text-content-subtle placeholder:truncate max-h-50 ${
                  hasAttachments ? "py-2" : "py-3.5"
                }`}
                rows={1}
                value={input}
                onChange={(e) => changeInput(e.target.value)}
                onKeyDown={handleKeyDown}
                // Close the slash command menu when focus leaves the composer; an option's
                // mousedown keeps focus, and the next change reopens it
                onBlur={() => setSlashDismissed(true)}
                // With a workflow attached, what its message should give (B′.12)
                placeholder={workflowHint ?? "Message..."}
                aria-label="Message"
                aria-autocomplete={slashMenuOpen ? "list" : undefined}
                aria-controls={slashMenuOpen ? slashMenuId : undefined}
                aria-activedescendant={activeCommand ? slashOptionId(slashMenuId, activeCommand) : undefined}
                autoFocus
                // Until the resume returns, the server session is still bound to the
                // PREVIOUS conversation, so a turn sent now lands in the wrong one.
                disabled={resuming}
              />
              <div className={`absolute right-2.5 ${hasAttachments ? "bottom-1" : "bottom-2.5"}`}>
                <Button
                  variant="primary"
                  shape="circle"
                  size="sm"
                  icon={awaiting ? <Square fill="currentColor" /> : <ArrowUp />}
                  ariaLabel={awaiting ? "Stop response" : "Send message"}
                  tooltipPlacement="left"
                  loading={!awaiting && uploadingCount > 0}
                  onClick={() => (awaiting ? handleStop() : handleSend())}
                  disabled={
                    resuming ||
                    (!awaiting && !input.trim() && readyDescriptors.length === 0 && workflow === null)
                  }
                />
              </div>
            </div>
            {showDropTarget && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-3xl">
                <span className="text-sm font-medium text-primary-ink">Drop files to attach</span>
              </div>
            )}
          </div>
        </div>
      </div>
      <p className="text-center text-xs text-content-muted pb-2">
        LLMs can make mistakes. Check important info.
      </p>
    </div>
  );
}
