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
 * The current project's and org's branding: the one source the sidebar
 * header, the collapsed rail and the browser tab read. Project settings and
 * Org settings write to it with `setBranding` (PPLT-620). Starts with
 * placeholder content, or what this browser last saved (lib/brandingStorage,
 * restored as the app starts), until the branding API loads it. Same useSyncExternalStore pattern
 * as store/pageHeader.ts.
 */
import { useEffect, useSyncExternalStore } from "react";
import { logoBlob, matchesShape, storeBranding, type StoredBrandingEntry } from "@/lib/brandingStorage";
import { registerSessionReset } from "@/lib/sessionState";

export interface Branding {
  /** Shown at the top of the sidebar. */
  projectName: string;
  /** Used where space is tight: the collapsed rail and the browser tab. */
  projectShortName: string;
  /** One line under the name in the sidebar. Empty hides it. */
  projectTagline: string;
  /** The project's own logo. Null falls back to the org logo. */
  projectLogoUrl: string | null;
  /** Shown above the project name. */
  orgName: string;
  /** The org logo. Null falls back to the default mark. */
  orgLogoUrl: string | null;
}

/** Placeholder content, laid out as Figma G′.6 with a made-up org, until branding loads from the backend. */
export const PLACEHOLDER_BRANDING: Branding = {
  projectName: "Reactor Design",
  projectShortName: "RD",
  projectTagline: "Core and plant design, microreactor",
  projectLogoUrl: null,
  orgName: "Demo Lab",
  orgLogoUrl: null,
};

/** The text fields' types, which a stored entry must match to be used. */
const PLACEHOLDER_BRANDING_TEXT = {
  projectName: "",
  projectShortName: "",
  projectTagline: "",
  orgName: "",
};

let state: Branding = PLACEHOLDER_BRANDING;
const listeners = new Set<() => void>();

function update(next: Branding): void {
  state = next;
  for (const l of listeners) l();
}

/** The logo fields, which are stored as files rather than URLs. */
const LOGO_FIELDS = ["projectLogoUrl", "orgLogoUrl"] as const;

/** What's stored for this browser (lib/brandingStorage): the text as is, the logos as files. */
async function toStored(branding: Branding): Promise<StoredBrandingEntry> {
  const values: Record<string, unknown> = { ...branding };
  const logos: Record<string, Blob> = {};
  for (const field of LOGO_FIELDS) {
    values[field] = null;
    const blob = await logoBlob(branding[field]);
    if (blob) logos[field] = blob;
  }
  return { values, logos };
}

/** Change some or all of the branding, and keep it in this browser. Called by the settings pages. */
export function setBranding(patch: Partial<Branding>): void {
  update({ ...state, ...patch });
  const saved = state;
  void storeBranding(BRANDING_STORAGE_KEY, () => toStored(saved));
}

/** The key the branding store's entry has in lib/brandingStorage. */
export const BRANDING_STORAGE_KEY = "shell";

/**
 * Puts back what this browser last stored (lib/brandingStorage), as the app
 * starts. Logos come back as new object URLs. An entry that doesn't look like
 * this store's is ignored, so the placeholder content stays.
 */
export function restoreBranding(entry: StoredBrandingEntry | undefined): void {
  if (!entry || !matchesShape(entry.values, PLACEHOLDER_BRANDING_TEXT)) return;
  const restored: Branding = { ...PLACEHOLDER_BRANDING, ...entry.values };
  for (const field of LOGO_FIELDS) {
    const blob = entry.logos[field];
    restored[field] = blob ? URL.createObjectURL(blob) : null;
  }
  update(restored);
}

/**
 * Back to the placeholder content, without storing it. Runs after each test
 * (lib/sessionState), so no test sees another's saved name or logo.
 */
export function resetBranding(): void {
  update(PLACEHOLDER_BRANDING);
}
registerSessionReset(resetBranding);

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}
function getSnapshot(): Branding {
  return state;
}

/** Subscribe a component to the current branding. */
export function useBranding(): Branding {
  return useSyncExternalStore(subscribe, getSnapshot);
}

/**
 * The logos to try, in order: the project's, then the org's. An empty list
 * means the default mark.
 */
export function logoCandidates(branding: Branding): string[] {
  return [branding.projectLogoUrl, branding.orgLogoUrl].filter((url): url is string => !!url);
}

/** The browser tab's title: the short name, or the project name without one. */
export function documentTitleFor(branding: Branding): string {
  return branding.projectShortName.trim() || branding.projectName;
}

/**
 * Keep the browser tab's title in step with the branding while the caller is
 * mounted, and put back the previous title (index.html's) when it unmounts.
 */
export function useBrandingDocumentTitle(): void {
  const title = documentTitleFor(useBranding());
  useEffect(() => {
    const previous = document.title;
    document.title = title;
    return () => {
      document.title = previous;
    };
  }, [title]);
}
