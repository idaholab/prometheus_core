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

/* React Flow keeps a node hidden until it has measured it, and jsdom can't
 * measure: it has no ResizeObserver, no DOMMatrixReadOnly, and every
 * offsetWidth is 0. These stand-ins give each node a size, so a jsdom test
 * finds the nodes by role and name as a browser shows them. Where the nodes
 * sit and what they look like stay in the browser tests. */

/** One ResizeObserver and the elements it watches. */
export interface WatchedResize {
  callback: ResizeObserverCallback;
  targets: Set<Element>;
}

/**
 * Puts the stand-ins in place, every node `width` by `height`, and returns
 * each ResizeObserver made from then on (so a test can play a resize) and a
 * `restore` that takes the stand-ins back out.
 */
export function measureReactFlow({ width = 232, height = 74 } = {}) {
  const observers: WatchedResize[] = [];
  const saved = {
    ResizeObserver: globalThis.ResizeObserver,
    DOMMatrixReadOnly: globalThis.DOMMatrixReadOnly,
    offsetWidth: Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetWidth")!,
    offsetHeight: Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetHeight")!,
  };

  globalThis.ResizeObserver = class {
    private watched: WatchedResize;
    constructor(callback: ResizeObserverCallback) {
      this.watched = { callback, targets: new Set() };
      observers.push(this.watched);
    }
    observe(target: Element) {
      this.watched.targets.add(target);
      // A browser reports the size once an element is watched, after the
      // render that started watching it (React Flow is ready by then).
      setTimeout(() => this.report(target));
    }
    unobserve(target: Element) {
      this.watched.targets.delete(target);
    }
    disconnect() {
      this.watched.targets.clear();
    }
    private report(target: Element) {
      if (!this.watched.targets.has(target)) return;
      const entry = { target, contentRect: target.getBoundingClientRect() } as ResizeObserverEntry;
      this.watched.callback([entry], this as unknown as ResizeObserver);
    }
  } as unknown as typeof ResizeObserver;
  // React Flow reads only the zoom (m22) from the viewport's transform.
  globalThis.DOMMatrixReadOnly ??= class {
    m22 = 1;
  } as unknown as typeof DOMMatrixReadOnly;
  const nodeSize = (size: number, saved: PropertyDescriptor) => ({
    configurable: true,
    get(this: HTMLElement) {
      return this.classList.contains("react-flow__node") ? size : saved.get!.call(this);
    },
  });
  Object.defineProperty(HTMLElement.prototype, "offsetWidth", nodeSize(width, saved.offsetWidth));
  Object.defineProperty(HTMLElement.prototype, "offsetHeight", nodeSize(height, saved.offsetHeight));

  return {
    observers,
    /** Plays a resize of `element` to every observer watching it. */
    resize(element: Element) {
      for (const { callback, targets } of observers) {
        if (targets.has(element)) {
          const entry = {
            target: element,
            contentRect: element.getBoundingClientRect(),
          } as ResizeObserverEntry;
          callback([entry], {} as ResizeObserver);
        }
      }
    },
    /**
     * Waits out the reports already due and then a frame: React Flow fits the
     * view a frame after a fit is asked for. Run it in act().
     */
    settle() {
      return new Promise<void>((resolve) => setTimeout(() => requestAnimationFrame(() => resolve())));
    },
    restore() {
      globalThis.ResizeObserver = saved.ResizeObserver;
      globalThis.DOMMatrixReadOnly = saved.DOMMatrixReadOnly;
      Object.defineProperty(HTMLElement.prototype, "offsetWidth", saved.offsetWidth);
      Object.defineProperty(HTMLElement.prototype, "offsetHeight", saved.offsetHeight);
    },
  };
}
