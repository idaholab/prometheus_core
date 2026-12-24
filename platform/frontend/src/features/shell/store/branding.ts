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
 * header, the collapsed rail, the browser tab and the chat read. There are
 * two projects for now, Prometheus and ONIQS (PPLT-627), each with its own
 * name, short name, tagline and logo; the sidebar's project switcher picks
 * one with `selectProject`. The org's name and logo are shared. Project
 * settings and Org settings write to it with `setBranding`, which changes the
 * picked project. Starts with the built-in content, or what this browser last
 * saved (lib/brandingStorage, restored as the app starts), until the branding
 * API loads it (PPLT-623 to 628). Same useSyncExternalStore pattern as
 * store/pageHeader.ts.
 */
import { useEffect, useSyncExternalStore } from "react";
import {
  logoBlob,
  storeBranding,
  type StoredBranding,
  type StoredBrandingEntry,
} from "@/lib/brandingStorage";
import { registerSessionReset } from "@/lib/sessionState";

export interface Branding {
  /** Shown at the top of the sidebar. */
  projectName: string;
  /** Used where space is tight: the collapsed rail. */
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

/** The part of the branding each project has its own copy of. */
export type ProjectBranding = Pick<
  Branding,
  "projectName" | "projectShortName" | "projectTagline" | "projectLogoUrl"
>;
type OrgBranding = Pick<Branding, "orgName" | "orgLogoUrl">;

/** The projects the switcher offers until projects come from the server (PPLT-623 to 626). */
export const PROJECT_IDS = ["prometheus", "oniqs"] as const;
export type ProjectId = (typeof PROJECT_IDS)[number];

/**
 * Each project's built-in branding. The short name is the name's first letter
 * for now. ONIQS's logo is a placeholder until the real one is ready, and the
 * switcher says so (PROJECT_LOGO_NOTES).
 */
export const BUILT_IN_PROJECTS: Record<ProjectId, ProjectBranding> = {
  prometheus: {
    projectName: "Prometheus",
    projectShortName: "P",
    projectTagline: "Agentic engineering analysis",
    // The default mark in the app, and index.html's icon in the tab
    projectLogoUrl: null,
  },
  oniqs: {
    projectName: "ONIQS",
    projectShortName: "O",
    projectTagline: "",
    projectLogoUrl: "/brands/oniqs-placeholder.svg",
  },
};

/** The line under each project's name in the switcher. */
export const PROJECT_LOGO_NOTES: Record<ProjectId, string> = {
  prometheus: "Built-in brand",
  oniqs: "Placeholder logo",
};

/** The project the app starts on, before anything is picked. */
export const DEFAULT_PROJECT: ProjectId = "prometheus";

/** The org's placeholder content, until branding loads from the backend. */
const PLACEHOLDER_ORG: OrgBranding = { orgName: "Demo Lab", orgLogoUrl: null };

/** What the app shows before anything is saved: the default project and the placeholder org. */
export const PLACEHOLDER_BRANDING: Branding = { ...BUILT_IN_PROJECTS[DEFAULT_PROJECT], ...PLACEHOLDER_ORG };

const PROJECT_FIELDS = ["projectName", "projectShortName", "projectTagline", "projectLogoUrl"] as const;
const ORG_FIELDS = ["orgName", "orgLogoUrl"] as const;
/** The logo fields. A chosen file (a blob: URL) is stored as the file; a built-in logo's path as text. */
const LOGO_FIELDS: readonly string[] = ["projectLogoUrl", "orgLogoUrl"];

interface State {
  projectId: ProjectId;
  projects: Record<ProjectId, ProjectBranding>;
  org: OrgBranding;
  /** The picked project's branding with the org's, made once per change so useBranding's snapshot is stable. */
  branding: Branding;
}

const make = (projectId: ProjectId, projects: State["projects"], org: OrgBranding): State => ({
  projectId,
  projects,
  org,
  branding: { ...projects[projectId], ...org },
});

const INITIAL = make(DEFAULT_PROJECT, BUILT_IN_PROJECTS, PLACEHOLDER_ORG);

let state: State = INITIAL;
const listeners = new Set<() => void>();

function update(next: State): void {
  state = next;
  for (const l of listeners) l();
}

/** The key of the entry that holds the org's branding and the picked project. */
export const BRANDING_STORAGE_KEY = "shell";
/** The key of the entry that holds one project's branding. */
export const projectStorageKey = (id: ProjectId) => `project:${id}`;

const pick = <K extends string>(from: Record<string, unknown>, fields: readonly K[]) =>
  Object.fromEntries(fields.flatMap((f) => (f in from ? [[f, from[f]]] : []))) as Partial<Record<K, unknown>>;

/**
 * Keep `fields` of `saved` in the entry under `key`, merged into what's
 * stored, so a save made before the stored branding loaded (a slow
 * IndexedDB) can't write the built-in content over the rest. A logo that's a
 * chosen file is read now, while its URL is surely still alive, and stored as
 * the file; any other logo (a built-in path, or none) is stored as its value.
 */
function store(key: string, saved: Record<string, unknown>, fields: string[]): void {
  if (fields.length === 0) return;
  const files = Promise.all(
    fields
      .filter((field) => LOGO_FIELDS.includes(field))
      .map(async (field) => {
        const url = saved[field];
        const isFile = typeof url === "string" && url.startsWith("blob:");
        return [field, isFile ? await logoBlob(url) : undefined, isFile] as const;
      }),
  );
  void storeBranding(
    key,
    (current, logoFiles) => {
      const values: Record<string, unknown> = { ...current?.values };
      const logos: Record<string, Blob> = { ...current?.logos };
      for (const field of fields) values[field] = saved[field];
      for (const [field, blob, isFile] of logoFiles) {
        delete logos[field];
        if (isFile) values[field] = null;
        if (blob) logos[field] = blob;
      }
      return { values, logos };
    },
    files,
  );
}

/** The fields of `patch` whose value differs from `before`'s. */
const editedFields = (patch: Record<string, unknown>, before: Record<string, unknown>) =>
  Object.keys(patch).filter((field) => patch[field] !== before[field]);

/**
 * Change some or all of the branding, and keep it in this browser. Called by
 * the settings pages. Project fields change the picked project; org fields
 * are shared by every project. Only the fields whose value this save changes
 * are stored, whatever `patch` passes: the settings drafts pass every field,
 * and an untouched one is left as stored.
 */
export function setBranding(patch: Partial<Branding>): void {
  const projectPatch = pick(patch, PROJECT_FIELDS);
  const orgPatch = pick(patch, ORG_FIELDS);
  const before = state.projects[state.projectId];
  const project = { ...before, ...projectPatch } as ProjectBranding;
  const org = { ...state.org, ...orgPatch } as OrgBranding;
  const projectEdited = editedFields(projectPatch, { ...before });
  const orgEdited = editedFields(orgPatch, { ...state.org });
  update(make(state.projectId, { ...state.projects, [state.projectId]: project }, org));
  store(projectStorageKey(state.projectId), { ...project }, projectEdited);
  store(BRANDING_STORAGE_KEY, { ...org }, orgEdited);
}

/** Show another project's branding across the app, and remember the choice in this browser. */
export function selectProject(id: ProjectId): void {
  if (id === state.projectId) return;
  update(make(id, state.projects, state.org));
  store(BRANDING_STORAGE_KEY, { projectId: id }, ["projectId"]);
}

const isProjectId = (value: unknown): value is ProjectId => PROJECT_IDS.includes(value as ProjectId);

/**
 * The fields of a stored entry that have the right type, over `base`. Text
 * fields must be strings; a logo comes back as a new object URL for its file,
 * or as its stored path or null. Anything else is ignored, so stored data
 * from an older version of the app, or edited by hand, can't break the app.
 */
function restoreFields<T extends object>(
  base: T,
  fields: readonly (keyof T & string)[],
  entry?: StoredBrandingEntry,
): T {
  const restored = { ...base };
  if (!entry) return restored;
  const out = restored as Record<string, unknown>;
  for (const field of fields) {
    const value = entry.values[field];
    if (LOGO_FIELDS.includes(field)) {
      const blob = entry.logos[field];
      if (blob) out[field] = URL.createObjectURL(blob);
      else if (value === null || typeof value === "string") out[field] = value;
    } else if (typeof value === "string") {
      out[field] = value;
    }
  }
  return restored;
}

/**
 * Puts back what this browser last stored (lib/brandingStorage), as the app
 * starts: the org's branding, each project's, and the picked project.
 */
export function restoreBranding(stored: StoredBranding): void {
  const shell = stored[BRANDING_STORAGE_KEY];
  const projects = Object.fromEntries(
    PROJECT_IDS.map((id) => [
      id,
      restoreFields(BUILT_IN_PROJECTS[id], PROJECT_FIELDS, stored[projectStorageKey(id)]),
    ]),
  ) as State["projects"];
  const org = restoreFields(PLACEHOLDER_ORG, ORG_FIELDS, shell);
  const projectId = isProjectId(shell?.values.projectId) ? shell.values.projectId : DEFAULT_PROJECT;
  update(make(projectId, projects, org));
}

/**
 * Back to the built-in content, without storing it. Runs after each test
 * (lib/sessionState), so no test sees another's saved name, logo or project.
 */
export function resetBranding(): void {
  update(INITIAL);
}
registerSessionReset(resetBranding);

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}
function getBranding(): Branding {
  return state.branding;
}
function getProjectId(): ProjectId {
  return state.projectId;
}
function getProjects(): State["projects"] {
  return state.projects;
}

/** Subscribe a component to the current branding. */
export function useBranding(): Branding {
  return useSyncExternalStore(subscribe, getBranding);
}

/** Subscribe a component to which project is picked, and every project's branding. */
export function useProjects(): { projectId: ProjectId; projects: Record<ProjectId, ProjectBranding> } {
  return {
    projectId: useSyncExternalStore(subscribe, getProjectId),
    projects: useSyncExternalStore(subscribe, getProjects),
  };
}

/**
 * The logos to try, in order: the project's, then the org's. An empty list
 * means the default mark.
 */
export function logoCandidates(branding: Branding): string[] {
  return [branding.projectLogoUrl, branding.orgLogoUrl].filter((url): url is string => !!url);
}

/**
 * The browser tab's title: the project name. The short name is too short for
 * it (the built-in projects' are one letter), so it's only for the collapsed rail.
 */
export function documentTitleFor(branding: Branding): string {
  return branding.projectName;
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

/**
 * Keep the browser tab's icon in step with the branding while the caller is
 * mounted: the first logo that logoCandidates gives, or index.html's icon
 * without one. Puts index.html's icon back when it unmounts.
 */
export function useBrandingFavicon(): void {
  const icon = logoCandidates(useBranding())[0];
  useEffect(() => {
    const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (!link || !icon) return;
    const previous = link.getAttribute("href");
    link.setAttribute("href", icon);
    return () => {
      if (previous === null) link.removeAttribute("href");
      else link.setAttribute("href", previous);
    };
  }, [icon]);
}
