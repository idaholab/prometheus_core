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
import { restoreBranding, setBranding } from "@/features/shell";
import {
  closeBrandingStorage,
  loadStoredBranding,
  logoBlob,
  matchesShape,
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
  // Opens the database afresh, in case a test made opening fail
  await closeBrandingStorage();
  await replaceStoredBranding({});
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
  const first = storeBranding("shell", async () => {
    await slow;
    return { values: { projectName: "First" }, logos: {} };
  });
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
  expect(stored.shell?.values).toMatchObject({ projectName: "Core Physics", projectLogoUrl: null });
  expect(await stored.shell?.logos.projectLogoUrl?.text()).toContain('fill="blue"');

  const seen: string[] = [];
  vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
    seen.push((blob as Blob).type);
    return "blob:restored";
  });
  restoreBranding(stored.shell);
  expect(seen).toEqual(["image/svg+xml"]);
});

// Behavior: a save made before the stored branding loaded (the app started
// on the placeholder content after a slow IndexedDB) changes only what was
// saved, and the rest of what's stored, logo included, is kept.
test("a save before the stored branding loaded keeps the rest of it", async () => {
  await storeBranding("shell", {
    values: { projectName: "Core Physics", projectShortName: "CP", projectTagline: "", orgName: "Lab" },
    logos: { projectLogoUrl: svg("green") },
  });

  setBranding({ orgName: "New Lab" });
  await storeBranding("flush", { values: {}, logos: {} });

  const stored = await loadStoredBranding();
  expect(stored.shell?.values).toMatchObject({
    projectName: "Core Physics",
    projectShortName: "CP",
    orgName: "New Lab",
  });
  expect(await stored.shell?.logos.projectLogoUrl?.text()).toContain('fill="green"');

  // Choosing "Use the org logo" removes the stored one
  setBranding({ projectLogoUrl: null });
  await storeBranding("flush", { values: {}, logos: {} });
  expect((await loadStoredBranding()).shell?.logos).toEqual({});
});

// Behavior: the logo is read as Save happens, so freeing its preview URL
// right after (a draft hook replacing it) doesn't lose it.
test("a logo freed right after saving is still stored", async () => {
  const logo = URL.createObjectURL(svg("purple"));
  setBranding({ projectLogoUrl: logo });
  URL.revokeObjectURL(logo);
  await storeBranding("flush", { values: {}, logos: {} });

  expect(await (await loadStoredBranding()).shell?.logos.projectLogoUrl?.text()).toContain('fill="purple"');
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
  await storeBranding("shell", { values: { projectName: 7 }, logos: {} });
  await restoreSavedBranding();
  expect(savedProjectTheme()).toBe(before);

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

test("matchesShape checks keys and value types all the way down", () => {
  const template = { name: "", theme: { linked: { dark: true } } };
  expect(matchesShape({ name: "a", theme: { linked: { dark: false } }, extra: 1 }, template)).toBe(true);
  expect(matchesShape({ name: "a", theme: { linked: { dark: "no" } } }, template)).toBe(false);
  expect(matchesShape({ name: "a" }, template)).toBe(false);
  expect(matchesShape(null, template)).toBe(false);
  expect(matchesShape([], template)).toBe(false);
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
