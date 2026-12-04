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

import { useEffect, useId, useRef } from "react";
import { Button } from "@/components/ui/Button";

interface CancelJobDialogProps {
  open: boolean;
  jobId: string;
  title: string;
  /** Keep running, Escape or a click on the backdrop. */
  onKeep: () => void;
  onConfirm: () => void;
}

/**
 * The confirm before canceling a job, since it stops work that can't be
 * resumed. A native modal <dialog>, as SwitchToRunDialog and the admin
 * screens use, so the browser traps focus and closes it on Escape.
 */
export function CancelJobDialog({ open, jobId, title, onKeep, onConfirm }: CancelJobDialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const bodyId = useId();

  useEffect(() => {
    // The dialog always renders, and React sets a ref before effects run.
    const dialog = ref.current!;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog ref={ref} className="modal" aria-labelledby={titleId} aria-describedby={bodyId} onCancel={onKeep}>
      <div className="modal-box max-w-md border border-base-content/10 bg-base-200">
        <h2 id={titleId} className="m-0 text-base font-semibold">
          Cancel {jobId}?
        </h2>
        <p id={bodyId} className="mt-3 mb-0 text-xs leading-relaxed text-base-content/70">
          “{title}” stops where it is. Steps already done and their artifacts are kept; the rest don’t run. A
          canceled job can’t be resumed.
        </p>
        <div className="modal-action mt-5 flex-wrap justify-start gap-2">
          <Button label="Keep running" size="sm" variant="ghost" onClick={onKeep} />
          <Button label="Cancel job" size="sm" variant="error" soft onClick={onConfirm} />
        </div>
      </div>
      {/* A click on the backdrop keeps the job running. */}
      <form method="dialog" className="modal-backdrop">
        <button onClick={onKeep}>close</button>
      </form>
    </dialog>
  );
}
