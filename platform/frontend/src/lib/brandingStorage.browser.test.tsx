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

/* Saved branding in a real browser's IndexedDB (PPLT-643): what's stored
 * comes back after a reload, logos as files, writes land in order, and the
 * server's copy can replace it. The reload itself, through the app, is in
 * e2e/branding.spec.ts. */
import { afterEach, expect, test, vi } from "vitest";
import { restoreSavedBranding } from "@/app/restoreBranding";
import { savedProjectTheme } from "@/features/branding";
import { renderHook } from "@testing-library/react";
import { resetSessionState } from "@/lib/sessionState";
import { restoreBranding, selectProject, setBranding, useBranding, useProjects } from "@/features/shell";

import {
  closeBrandingStorage,
  loadStoredBranding,
  logoBlob,
  OPEN_TIMEOUT_MS,
  replaceStoredBranding,
  storeBranding,
} from "./brandingStorage";

const svg = (fill: string) =>
  new Blob(
    [
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><rect width="1" height="1" fill="${fill}"/></svg>`,
    ],
    {
      type: "image/svg+xml",
    },
  );

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

// Behavior: an entry, logos included, comes back as it was stored.
test("a stored entry and its logo come back from IndexedDB", async () => {
  await storeBranding("shell", {
    values: { projectName: "Core Physics" },
    logos: { projectLogoUrl: svg("red") },
  });

  const stored = await loadStoredBranding();
  expect(stored.shell?.values).toEqual({ projectName: "Core Physics" });
  expect(await stored.shell?.logos.projectLogoUrl?.text()).toContain('fill="red"');
});

// Behavior: two saves in a row land in the order they were made, even when
// the first one is slower to build (reading a large logo).
test("writes land in the order they were asked for", async () => {
  let release!: () => void;
  const slow = new Promise<void>((resolve) => (release = resolve));
  const first = storeBranding("shell", () => ({ values: { projectName: "First" }, logos: {} }), slow);
  const second = storeBranding("shell", { values: { projectName: "Second" }, logos: {} });
  release();
  await Promise.all([first, second]);

  expect((await loadStoredBranding()).shell?.values.projectName).toBe("Second");
});

// Behavior: the server's copy (once the API lands) replaces everything stored,
// and keys it leaves out go.
test("replacing the stored branding drops what the new copy leaves out", async () => {
  await storeBranding("shell", { values: { projectName: "Old" }, logos: {} });
  await storeBranding("org", { values: { preset: "graphite" }, logos: {} });

  await replaceStoredBranding({ shell: { values: { projectName: "From the server" }, logos: {} } });

  const stored = await loadStoredBranding();
  expect(Object.keys(stored)).toEqual(["shell"]);
  expect(stored.shell?.values.projectName).toBe("From the server");
});

// Behavior: saving branding in the app stores it, with the logo as a file,
// and restoring it as the app starts brings back the name and a working logo.
test("saved branding is stored, logo included, and restored as the app starts", async () => {
  const logo = URL.createObjectURL(svg("blue"));
  setBranding({ projectName: "Core Physics", projectLogoUrl: logo });
  await storeBranding("flush", { values: {}, logos: {} });

  const stored = await loadStoredBranding();
  const project = stored["project:prometheus"];
  expect(project?.values).toMatchObject({ projectName: "Core Physics", projectLogoUrl: null });
  expect(await project?.logos.projectLogoUrl?.text()).toContain('fill="blue"');

  const seen: string[] = [];
  vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
    seen.push((blob as Blob).type);
    return "blob:restored";
  });
  restoreBranding(stored);
  expect(seen).toEqual(["image/svg+xml"]);
});

// Behavior: a save made before the stored branding loaded (the app started
// on the placeholder content after a slow IndexedDB) changes only what was
// saved, and the rest of what's stored, logo included, is kept.
test("a save before the stored branding loaded keeps the rest of it", async () => {
  await storeBranding("project:prometheus", {
    values: { projectName: "Core Physics", projectShortName: "CP", projectTagline: "" },
    logos: { projectLogoUrl: svg("green") },
  });

  setBranding({ projectTagline: "New line" });
  await storeBranding("flush", { values: {}, logos: {} });

  const stored = (await loadStoredBranding())["project:prometheus"];
  expect(stored?.values).toMatchObject({
    projectName: "Core Physics",
    projectShortName: "CP",
    projectTagline: "New line",
  });
  expect(await stored?.logos.projectLogoUrl?.text()).toContain('fill="green"');

  // Once the stored logo is showing, choosing "Use the org logo" is an edit
  // and removes the stored one
  restoreBranding(await loadStoredBranding());
  setBranding({ projectLogoUrl: null });
  await storeBranding("flush", { values: {}, logos: {} });
  expect((await loadStoredBranding())["project:prometheus"]?.logos).toEqual({});
});

// Behavior: each project keeps its own branding, the org's is shared, and
// the project picked comes back as the app starts.
test("each project's branding and the picked project are stored, and restored", async () => {
  setBranding({ projectName: "Core Physics", orgName: "Lab" });
  selectProject("oniqs");
  setBranding({ projectTagline: "Quality" });
  await storeBranding("flush", { values: {}, logos: {} });

  const stored = await loadStoredBranding();
  expect(stored["project:prometheus"]?.values).toEqual({ projectName: "Core Physics" });
  expect(stored["project:oniqs"]?.values).toEqual({ projectTagline: "Quality" });
  expect(stored.shell?.values).toEqual({ orgName: "Lab", projectId: "oniqs" });

  resetSessionState();
  restoreBranding(stored);
  const { result } = renderHook(() => ({ branding: useBranding(), ...useProjects() }));
  expect(result.current.projectId).toBe("oniqs");
  expect(result.current.branding).toMatchObject({
    projectName: "ONIQS",
    projectTagline: "Quality",
    orgName: "Lab",
  });
  expect(result.current.projects.prometheus.projectName).toBe("Core Physics");
});

// Behavior: the logo is read as Save happens, so freeing its preview URL
// right after (a draft hook replacing it) doesn't lose it.
test("a logo freed right after saving is still stored", async () => {
  const logo = URL.createObjectURL(svg("purple"));
  setBranding({ projectLogoUrl: logo });
  URL.revokeObjectURL(logo);
  await storeBranding("flush", { values: {}, logos: {} });

  expect(await (await loadStoredBranding())["project:prometheus"]?.logos.projectLogoUrl?.text()).toContain(
    'fill="purple"',
  );
});

// Behavior: restoring puts back the project theme stored by the Theme card.
test("the stored project theme is restored as the app starts", async () => {
  const theme = { ...savedProjectTheme(), preset: "lab-green" };
  await storeBranding("projectTheme", { values: { theme }, logos: {} });

  await restoreSavedBranding();

  expect(savedProjectTheme().preset).toBe("lab-green");
});

// Behavior: stored data from an older version, or edited by hand, that
// doesn't have the shape the app expects is ignored, and the placeholder
// content stays.
test("a stored entry with the wrong shape is ignored", async () => {
  const before = savedProjectTheme();
  await storeBranding("projectTheme", { values: { theme: { preset: 3 } }, logos: {} });
  await storeBranding("project:prometheus", { values: { projectName: 7, projectLogoUrl: 3 }, logos: {} });
  // A logo stored as a path, not a file, comes back as that path
  await storeBranding("project:oniqs", { values: { projectLogoUrl: "/brands/other.svg" }, logos: {} });
  await storeBranding("shell", { values: { projectId: "elsewhere", orgName: ["x"] }, logos: {} });
  await restoreSavedBranding();
  expect(savedProjectTheme()).toBe(before);
  const { result } = renderHook(() => ({ branding: useBranding(), ...useProjects() }));
  expect(result.current.projectId).toBe("prometheus");
  expect(result.current.branding).toMatchObject({
    projectName: "Prometheus",
    projectLogoUrl: null,
    orgName: "Demo Lab",
  });
  expect(result.current.projects.oniqs.projectLogoUrl).toBe("/brands/other.svg");

  // The right shape, but a color that isn't "#RRGGBB"
  const notHex = {
    ...before,
    colors: { ...before.colors, light: { ...before.colors.light, page: "url(x)" } },
  };
  await storeBranding("projectTheme", { values: { theme: notHex }, logos: {} });

  await restoreSavedBranding();

  expect(savedProjectTheme()).toBe(before);
});

// Behavior: a stored value that isn't an entry at all (no values, no logos,
// or a logo that isn't a file) is dropped when loading, so restoring it can't
// throw and leave the page blank.
test("a stored value that isn't an entry is dropped, and restoring still works", async () => {
  const text = { projectName: "Kept", projectShortName: "KP", projectTagline: "", orgName: "Lab" };
  await storeBranding("shell", { values: text } as never);
  await storeBranding("projectTheme", { values: {}, logos: { projectLogoUrl: "x" } } as never);
  await storeBranding("org", {} as never);
  await storeBranding("other", "text" as never);

  expect(await loadStoredBranding()).toEqual({});
  await expect(restoreSavedBranding()).resolves.toBeUndefined();
});

// Behavior: a logo that can't be read isn't stored, rather than failing the save.
test("a logo that can't be read is left out", async () => {
  expect(await logoBlob(undefined)).toBeUndefined();
  expect(await logoBlob("blob:http://localhost/gone")).toBeUndefined();
  vi.spyOn(window, "fetch").mockResolvedValue(new Response(null, { status: 404 }));
  expect(await logoBlob("/missing.svg")).toBeUndefined();
});

// Behavior: when a read fails (storage blocked partway), loading gives back
// nothing rather than throwing, so the app keeps its placeholder content.
test("a failing read loads nothing instead of throwing", async () => {
  await storeBranding("shell", { values: { projectName: "Kept" }, logos: {} });
  vi.spyOn(IDBObjectStore.prototype, "getAll").mockImplementation(() => {
    throw new DOMException("blocked", "InvalidStateError");
  });

  expect(await loadStoredBranding()).toEqual({});
});

// Behavior: where the database can't be opened (blocked storage, a private
// window that refuses it), every call quietly does nothing: loading gives
// back nothing, and saving and replacing don't throw.
test("a database that won't open makes every call a quiet no-op", async () => {
  await closeBrandingStorage();
  vi.spyOn(indexedDB, "open").mockImplementation(() => {
    throw new DOMException("blocked", "SecurityError");
  });

  expect(await loadStoredBranding()).toEqual({});
  await expect(storeBranding("shell", { values: {}, logos: {} })).resolves.toBeUndefined();
  await expect(replaceStoredBranding({})).resolves.toBeUndefined();
});

// Behavior: a failed open isn't kept: the next call tries again, so a
// passing failure doesn't turn storage off until the page reloads.
test("an open that failed is tried again on the next call", async () => {
  await closeBrandingStorage();
  const realOpen = indexedDB.open.bind(indexedDB);
  vi.spyOn(indexedDB, "open").mockImplementationOnce(() => {
    throw new DOMException("blocked", "SecurityError");
  });
  expect(await loadStoredBranding()).toEqual({});

  vi.mocked(indexedDB.open).mockImplementation(realOpen);
  await storeBranding("shell", { values: { projectName: "Second try" }, logos: {} });
  expect((await loadStoredBranding()).shell?.values.projectName).toBe("Second try");
});

// Behavior: a newer version of the database opening in another tab closes
// this tab's connection rather than blocking its upgrade, and the next call
// here opens it again.
test("a newer version elsewhere closes this connection, and the next call reopens", async () => {
  await storeBranding("shell", { values: { projectName: "Before" }, logos: {} });
  const newer = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("prometheus-branding", 2);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  newer.close();

  // This app opens version 1, which is now older than what's there, so it can't open
  expect(await loadStoredBranding()).toEqual({});
  await new Promise<void>((resolve) => {
    const request = indexedDB.deleteDatabase("prometheus-branding");
    request.onsuccess = () => resolve();
  });
  await storeBranding("shell", { values: { projectName: "After" }, logos: {} });
  expect((await loadStoredBranding()).shell?.values.projectName).toBe("After");
});

// Behavior: an open that never finishes (blocked by another tab) gives up
// after OPEN_TIMEOUT_MS, so saves and loads don't wait on it for good.
test("an open that never finishes gives up, and saves don't hang", async () => {
  await closeBrandingStorage();
  vi.spyOn(indexedDB, "open").mockReturnValue({} as IDBOpenDBRequest);
  vi.useFakeTimers();
  const load = loadStoredBranding();
  const save = storeBranding("shell", { values: {}, logos: {} });
  await vi.advanceTimersByTimeAsync(OPEN_TIMEOUT_MS);
  expect(await load).toEqual({});
  await expect(save).resolves.toBeUndefined();
  vi.useRealTimers();
});

// Behavior: an open that finishes only after the wait isn't used, and its
// connection is closed, so it can't block another tab's upgrade.
test("an open that finishes after the wait is closed", async () => {
  await closeBrandingStorage();
  const late = { close: vi.fn() };
  const request = { error: null, result: late } as unknown as IDBOpenDBRequest;
  vi.spyOn(indexedDB, "open").mockReturnValue(request);
  vi.useFakeTimers();
  const load = loadStoredBranding();
  await vi.advanceTimersByTimeAsync(OPEN_TIMEOUT_MS);
  expect(await load).toEqual({});

  request.onsuccess?.(new Event("success"));
  await vi.advanceTimersByTimeAsync(0);
  expect(late.close).toHaveBeenCalled();
});

// Behavior: a request the browser fails (here a write of something
// IndexedDB can't store) is a quiet no-op too, and later writes still land.
test("a write the browser rejects is dropped, and later writes still land", async () => {
  await storeBranding("shell", { values: { notStorable: () => {} }, logos: {} });
  await storeBranding("shell", { values: { projectName: "After" }, logos: {} });

  expect((await loadStoredBranding()).shell?.values.projectName).toBe("After");
});

// Behavior: with no IndexedDB at all, the same.
test("no IndexedDB at all makes every call a quiet no-op", async () => {
  await closeBrandingStorage();
  vi.stubGlobal("indexedDB", undefined);

  expect(await loadStoredBranding()).toEqual({});
  await expect(storeBranding("shell", { values: {}, logos: {} })).resolves.toBeUndefined();
});

// Behavior: the settings drafts pass every field on Save. After a slow load
// left the placeholder showing, a Save that edits only the tagline stores
// only the tagline: the stored name, short name and logo stay.
test("a tagline-only Save after a slow load keeps the stored name and logo", async () => {
  await storeBranding("project:prometheus", {
    values: { projectName: "Core Physics", projectShortName: "CP", projectTagline: "" },
    logos: { projectLogoUrl: svg("green") },
  });

  // What useProjectBrandingDraft's Save passes: every project field, here
  // the built-in ones the tab is showing, with only the tagline edited
  setBranding({
    projectName: "Prometheus",
    projectShortName: "P",
    projectTagline: "New tagline",
    projectLogoUrl: null,
  });
  await storeBranding("flush", { values: {}, logos: {} });

  const stored = (await loadStoredBranding())["project:prometheus"];
  expect(stored?.values).toMatchObject({
    projectName: "Core Physics",
    projectShortName: "CP",
    projectTagline: "New tagline",
  });
  expect(await stored?.logos.projectLogoUrl?.text()).toContain('fill="green"');
});
