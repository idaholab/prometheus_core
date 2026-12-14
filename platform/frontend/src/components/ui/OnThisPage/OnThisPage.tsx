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

import { useEffect, useId, useRef, useState, type MouseEvent } from "react";

export interface OnThisPageSection {
  /** The id of the section's element on the page, e.g. "branding-logo". */
  id: string;
  /** What the list shows, usually the section's heading, e.g. "Org logo". */
  label: string;
}

interface OnThisPageProps {
  /** The page's sections, top to bottom. */
  sections: OnThisPageSection[];
  /** Layout only (margins, position); styling is the component's own. */
  className?: string;
}

const HEADING = "h1, h2, h3, h4, h5, h6";

/** A section counts as reached once its top is in the top quarter of the scroll area. */
const REACHED = 0.25;

/** Keys that scroll the page. Pressing one hands the highlight back to the scroll position. */
const SCROLL_KEYS = new Set(["ArrowDown", "ArrowUp", "PageDown", "PageUp", "Home", "End", " "]);

/** The element that scrolls `element`, or null when the page itself scrolls. */
function scrollArea(element: HTMLElement): HTMLElement | null {
  for (let node = element.parentElement; node && node !== document.body; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node);
    if (/auto|scroll|overlay/.test(overflowY) && node.scrollHeight > node.clientHeight) return node;
  }
  return null;
}

/** The id of the section in view: the last one whose top has reached the top
 * quarter of the scroll area, or the last one when it's scrolled to the end,
 * since a short last section never reaches the top. */
function sectionInView(targets: HTMLElement[]): string {
  const area = scrollArea(targets[0]);
  const page = document.documentElement;
  const top = area ? area.getBoundingClientRect().top : 0;
  const height = area ? area.clientHeight : window.innerHeight;
  const scrolled = area ? area.scrollTop : window.scrollY;
  const end = area ? area.scrollHeight - area.clientHeight : page.scrollHeight - window.innerHeight;

  if (scrolled > 0 && scrolled >= end - 1) return targets[targets.length - 1].id;
  let current = targets[0];
  for (const target of targets) {
    if (target.getBoundingClientRect().top - top <= height * REACHED) current = target;
  }
  return current.id;
}

/**
 * The "On this page" column beside a long settings page (Figma F′.4, G′.6): a
 * list of the page's sections that jumps to each and highlights the one in
 * view as the page scrolls. Hidden below 1024px, where there's no room for it.
 *
 * Each section is a link to its element's id. Clicking one scrolls to it and
 * moves focus to its heading (the element itself if it's a heading, else the
 * first heading in it), so keyboard and screen reader users land there too.
 * The heading gets tabindex="-1" if it has none, and data-on-this-page-target
 * beside it, which index.css uses to draw no focus ring on it: the heading
 * isn't a control, and the highlighted link already shows where you are. A
 * heading that had its own tabindex belongs to the page, so it keeps its
 * focus style. The highlighted link carries
 * aria-current="location", so screen readers announce it as the current one.
 *
 * A clicked section stays highlighted until the person scrolls again, so a
 * section near the bottom of a short page stays lit even when the page can't
 * scroll it to the top. The jump's scroll ending (scrollend) hands the
 * highlight back too, so a scrollbar drag or a scroll by script after it moves
 * the highlight as well.
 */
export function OnThisPage({ sections, className = "" }: OnThisPageProps) {
  const titleId = useId();
  const [active, setActive] = useState(sections[0]?.id);
  // The section last clicked, which keeps the highlight until the next scroll by hand
  const pinned = useRef<string | null>(null);
  const ids = sections.map((section) => section.id).join(" ");

  useEffect(() => {
    // New sections drop a pin left from the old ones
    pinned.current = null;

    const update = () => {
      if (pinned.current !== null) return;
      // Looked up each time, so a section that renders later is tracked too
      const targets = ids
        .split(" ")
        .map((id) => document.getElementById(id))
        .filter((target) => target !== null);
      if (targets.length > 0) setActive(sectionInView(targets));
    };
    const release = () => {
      pinned.current = null;
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (SCROLL_KEYS.has(event.key)) release();
    };

    update();
    // Capture, since a scroll inside an element doesn't bubble up to the window
    window.addEventListener("scroll", update, { capture: true, passive: true });
    window.addEventListener("resize", update);
    // The jump's scroll has ended, so whatever scrolls next isn't the jump
    window.addEventListener("scrollend", release, { capture: true, passive: true });
    window.addEventListener("wheel", release, { passive: true });
    window.addEventListener("touchmove", release, { passive: true });
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("scroll", update, { capture: true });
      window.removeEventListener("resize", update);
      window.removeEventListener("scrollend", release, { capture: true });
      window.removeEventListener("wheel", release);
      window.removeEventListener("touchmove", release);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [ids]);

  const jump = (event: MouseEvent, id: string) => {
    const target = document.getElementById(id);
    if (!target) return;
    event.preventDefault();
    pinned.current = id;
    setActive(id);

    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    target.scrollIntoView({ behavior: still ? "auto" : "smooth", block: "start" });
    const heading = target.matches(HEADING) ? target : (target.querySelector<HTMLElement>(HEADING) ?? target);
    if (!heading.hasAttribute("tabindex")) {
      heading.setAttribute("tabindex", "-1");
      heading.setAttribute("data-on-this-page-target", "");
    }
    heading.focus({ preventScroll: true });
  };

  return (
    <nav aria-labelledby={titleId} className={`hidden w-50 shrink-0 flex-col gap-1 lg:flex ${className}`}>
      <p
        id={titleId}
        className="m-0 text-[10px] leading-[13px] font-semibold tracking-[0.15em] text-content-muted uppercase"
      >
        On this page
      </p>
      <ul className="m-0 flex list-none flex-col gap-1 p-0">
        {sections.map((section) => {
          const current = section.id === active;
          return (
            <li key={section.id}>
              <a
                href={`#${section.id}`}
                aria-current={current ? "location" : undefined}
                onClick={(event) => jump(event, section.id)}
                className={`block border-l-2 py-1 pl-3 text-[13px] leading-[17px] no-underline transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-mark ${
                  current
                    ? "border-primary-mark font-semibold text-base-content"
                    : "border-line text-content-muted hover:text-base-content"
                }`}
              >
                {section.label}
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
