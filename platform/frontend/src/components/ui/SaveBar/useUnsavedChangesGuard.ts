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

import { useEffect, useRef } from "react";
import { type BlockerFunction, useBlocker } from "react-router";
import { confirmLeave, LEAVE_MESSAGE } from "./confirmLeave";

export interface UnsavedChangesGuardOptions {
  /** What to ask before leaving. On reload or tab close the browser shows its own text. */
  message?: string;
  /** Asks the question and resolves true to leave. Defaults to confirmLeave. */
  confirm?: (message: string) => Promise<boolean>;
}

/**
 * Asks before the user leaves a page with unsaved changes, for pages that use
 * SaveBar. While `dirty` is true, a link or Back to another page waits for
 * the answer (React Router's useBlocker), and a reload or closing the tab gets
 * the browser's own prompt (beforeunload). A jump within the page, such as an
 * "On this page" link that only changes the #hash, isn't asked about. It needs
 * the app's data router, which every page has.
 */
export function useUnsavedChangesGuard(
  dirty: boolean,
  { message = LEAVE_MESSAGE, confirm = confirmLeave }: UnsavedChangesGuardOptions = {},
) {
  const shouldBlock: BlockerFunction = ({ currentLocation, nextLocation }) =>
    dirty &&
    (currentLocation.pathname !== nextLocation.pathname || currentLocation.search !== nextLocation.search);
  const blocker = useBlocker(shouldBlock);

  // The latest question and asker, read when the blocker fires, so the effect
  // below depends only on the blocker and asks once per blocked navigation
  const ask = useRef({ message, confirm });
  useEffect(() => {
    ask.current = { message, confirm };
  });

  useEffect(() => {
    if (blocker.state !== "blocked") return;
    void ask.current.confirm(ask.current.message).then((leave) => {
      if (leave) blocker.proceed();
      else blocker.reset();
    });
  }, [blocker]);

  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      // Some browsers show the prompt only when returnValue is set
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty]);
}
