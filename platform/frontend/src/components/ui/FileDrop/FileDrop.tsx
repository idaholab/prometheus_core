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

import { useId, useRef, useState, type DragEvent } from "react";
import { isAccepted, typeList } from "./fileTypes";

interface FileDropProps {
  /**
   * The file types it takes: extensions such as ".svg", MIME types such as
   * "image/png", or a MIME family such as "image/*". Matching ignores case.
   */
  accept: string[];
  /** The rest of the first line, after "Upload", e.g. "or drop an SVG or PNG". */
  label: string;
  /** One line under it, e.g. the size the file should be. */
  hint?: string;
  /** Called with the chosen or dropped file once its type is allowed. Nothing is uploaded here. */
  onFile: (file: File) => void;
}

/** What the zone shows: at rest, while a file is held over it, or after a file it can't take. */
export type FileDropState = "idle" | "dragging" | "rejected";

/** Border and fill per state (Figma F′.4 and G′.6, logo drop zone). */
const STATE_CLASSES: Record<FileDropState, string> = {
  idle: "border-line-strong hover:bg-fill-hover",
  dragging: "border-primary-mark bg-tint-primary",
  rejected: "border-error-mark hover:bg-fill-hover",
};

/**
 * A dashed area that takes one file, by clicking "Upload" (or anywhere in the
 * area) to open the file picker, or by dropping a file on it (Figma F′.4 and
 * G′.6, the logo sections). It checks only the file's type: anything else is
 * turned away with an inline error, and an allowed file goes to `onFile`.
 * Uploading, storing and size checks are the caller's.
 *
 * "Upload" is a button, so it's in the Tab order and Enter or Space opens the
 * picker; the line and hint describe it, and the zone shows a focus ring
 * while it has focus. The error is announced as it appears.
 */
export function FileDrop({ accept, label, hint, onFile }: FileDropProps) {
  // Entering the text inside the zone fires another enter, and leaving it a
  // leave, so the zone counts them; it's over the zone while the count is above 0
  const [dragDepth, setDragDepth] = useState(0);
  const dragging = dragDepth > 0;
  const [rejected, setRejected] = useState<string | null>(null);
  // Counts rejections, so the same message twice is a new node and is announced again
  const [rejections, setRejections] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const id = useId();
  const labelId = `${id}-label`;
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;

  const take = (file: File | undefined) => {
    if (!file) return;
    if (!isAccepted(file, accept)) {
      setRejected(`${file.name} can't be used. Choose ${typeList(accept) || "another file"}.`);
      setRejections((count) => count + 1);
      return;
    }
    setRejected(null);
    onFile(file);
  };

  // Only a drag carrying files counts; dragged text or a link isn't a drop here
  const holdsFiles = (event: DragEvent) => event.dataTransfer.types.includes("Files");

  // Without preventDefault the browser opens the file instead of dropping it here
  const onDragEnter = (event: DragEvent) => {
    if (!holdsFiles(event)) return;
    event.preventDefault();
    setDragDepth((depth) => depth + 1);
  };

  const onDragOver = (event: DragEvent) => {
    if (holdsFiles(event)) event.preventDefault();
  };

  const onDragLeave = () => setDragDepth((depth) => Math.max(0, depth - 1));

  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    setDragDepth(0);
    take(event.dataTransfer.files[0]);
  };

  const state: FileDropState = dragging ? "dragging" : rejected ? "rejected" : "idle";
  const describedBy = [labelId, hint && hintId, rejected && errorId].filter(Boolean).join(" ");

  return (
    <div className="flex min-w-0 flex-1 flex-col">
      {/* The zone is a click target for the mouse; the Upload button inside is the
          keyboard's way in, and its click bubbles up to open the picker */}
      <div
        data-state={state}
        onClick={() => inputRef.current!.click()}
        onDragEnter={onDragEnter}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
        className={`flex min-w-0 cursor-pointer flex-col gap-0.5 rounded-lg border border-dashed px-3.5 py-2.5 transition-colors has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-primary-mark ${STATE_CLASSES[state]}`}
      >
        <p className="m-0 text-[13px] leading-[17px]">
          <button
            type="button"
            aria-describedby={describedBy}
            className="cursor-pointer font-semibold text-primary-text hover:underline focus-visible:outline-none"
          >
            Upload
          </button>{" "}
          {/* Sized here, as index.css sets every span to 14px */}
          <span id={labelId} className="text-[13px] leading-[17px] text-content-muted">
            {label}
          </span>
        </p>
        {hint && (
          <p id={hintId} className="m-0 text-xs leading-4 text-content-subtle">
            {hint}
          </p>
        )}
      </div>
      <input
        ref={inputRef}
        type="file"
        accept={accept.join(",")}
        hidden
        // Named for tests and assistive tech that reach the hidden picker directly
        aria-label="Choose a file"
        onChange={(event) => {
          take(event.target.files?.[0]);
          // So picking the same file again still fires a change
          event.target.value = "";
        }}
      />
      {/* Always in the page, empty until a file is turned away, so screen
          readers announce the message as it appears. Empty, it takes no room */}
      <p id={errorId} role="alert" className="m-0 text-xs text-error-text">
        {rejected && (
          <span key={rejections} className="mt-1.5 block text-xs leading-4">
            {rejected}
          </span>
        )}
      </p>
    </div>
  );
}
