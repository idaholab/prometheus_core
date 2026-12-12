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

/* Saved branding kept in this browser (IndexedDB), so it survives a reload
 * and a dropped connection. IndexedDB rather than localStorage because logos
 * are files: they're kept as Blobs and turned back into object URLs on load.
 *
 * Branding belongs to the org and project, not to whoever signed in, so it
 * isn't cleared on sign-out.
 *
 * Until the branding API lands (PPLT-628) this copy is the only one. Then it
 * becomes a cache: the app shows it at once on load, and replaces it with the
 * server's copy when that arrives (`replaceStoredBranding`) and on every save.
 *
 * Each part of the app that saves branding owns one entry, by key ("shell",
 * "projectTheme", "org"), and passes plain data; logos go in `logos`, keyed
 * by field. Every call quietly does nothing where IndexedDB isn't there or
 * fails (a private window, blocked storage, the Node and jsdom tests), and the
 * app keeps its placeholder content. */

const DB_NAME = "prometheus-branding";
const STORE = "branding";

/** One entry: plain values, plus any logo files, by field name. */
export interface StoredBrandingEntry {
  values: Record<string, unknown>;
  logos: Record<string, Blob>;
}

export type StoredBranding = Partial<Record<string, StoredBrandingEntry>>;

/** Rejects instead of throwing synchronously, and resolves with the request's result. */
function done<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    // One handler for both outcomes: a request that finished has an error or a result
    const settle = () => (request.error ? reject(request.error) : resolve(request.result));
    request.onsuccess = settle;
    request.onerror = settle;
  });
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/** Whether a stored value is an entry: plain values, and logos that are all files. */
function isEntry(value: unknown): value is StoredBrandingEntry {
  return (
    isRecord(value) &&
    isRecord(value.values) &&
    isRecord(value.logos) &&
    Object.values(value.logos).every((logo) => logo instanceof Blob)
  );
}

let opening: Promise<IDBDatabase | null> | undefined;

/**
 * How long opening the database may take. Another tab holding it open while
 * a newer version upgrades it blocks the open until that tab closes, and
 * saves mustn't queue behind that for good.
 */
export const OPEN_TIMEOUT_MS = 1000;

/**
 * The database, or null where IndexedDB can't be used. Opened once per page.
 * An open that fails or takes longer than OPEN_TIMEOUT_MS gives null, and the
 * next call tries again. A newer version opening in another tab closes this
 * one's connection, so it never blocks that tab's upgrade.
 */
function open(): Promise<IDBDatabase | null> {
  opening ??= (async () => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      if (typeof indexedDB === "undefined") return null;
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE);
      const timedOut = new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), OPEN_TIMEOUT_MS);
      });
      const db = await Promise.race([done(request), timedOut]);
      // One that opens after the wait isn't used, and goes once it does
      if (!db)
        void done(request).then(
          (late) => late.close(),
          () => {},
        );
      else
        db.onversionchange = () => {
          db.close();
          opening = undefined;
        };
      return db;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  })();
  const current = opening;
  // Not opened: forget it, so the next call tries again
  void current.then((db) => {
    if (!db && opening === current) opening = undefined;
  });
  return current;
}

/** Closes the database, so the next call opens it again. For tests. */
export async function closeBrandingStorage(): Promise<void> {
  const db = await opening;
  db?.close();
  opening = undefined;
}

/** Every stored entry, by key. Empty when nothing is stored or storage can't be used. */
export async function loadStoredBranding(): Promise<StoredBranding> {
  try {
    const db = await open();
    if (!db) return {};
    const store = db.transaction(STORE, "readonly").objectStore(STORE);
    const [keys, entries] = await Promise.all([
      done(store.getAllKeys()),
      done(store.getAll() as IDBRequest<StoredBrandingEntry[]>),
    ]);
    // An entry from an older version of the app, or edited by hand, may not be
    // an entry at all, and would break the restore that reads it, so it's dropped
    return Object.fromEntries(
      keys.flatMap((key, i) => (isEntry(entries[i]) ? [[String(key), entries[i]]] : [])),
    );
  } catch {
    return {};
  }
}

// Writes go one at a time, in the order they were asked for, so a slow logo
// read can't let an older save land after a newer one
let writes: Promise<void> = Promise.resolve();

/**
 * Builds an entry to store from what's stored under its key now, if anything.
 * It runs inside the write's transaction, so it can't wait on anything: pass
 * slow work, such as reading logo files, to storeBranding as `prepare`.
 */
export type BuildEntry<T = void> = (
  current: StoredBrandingEntry | undefined,
  prepared: T,
) => StoredBrandingEntry;

/**
 * Keeps one entry, replacing what was stored under its key. `entry` can be a
 * function that builds it from what's stored now, called only when the write
 * runs: a part of the app that saved only some of its fields on this page
 * keeps the rest as stored, even if the app started before they loaded.
 * Writes land in the order asked. The read and the write share one readwrite
 * transaction, so two tabs saving the same entry at once are run one after
 * the other by IndexedDB, and neither drops the other's change. `prepare`
 * (reading logo files, say) finishes first, outside the transaction, which
 * would close if the builder waited on anything.
 */
export function storeBranding<T = void>(
  key: string,
  entry: StoredBrandingEntry | BuildEntry<T>,
  prepare?: Promise<T>,
): Promise<void> {
  writes = writes.then(async () => {
    try {
      const prepared = (await prepare) as T;
      const db = await open();
      if (!db) return;
      const store = db.transaction(STORE, "readwrite").objectStore(STORE);
      let value = entry;
      if (typeof value === "function") {
        const stored: unknown = await done(store.get(key));
        value = value(isEntry(stored) ? stored : undefined, prepared);
      }
      await done(store.put(value, key));
    } catch {
      // Storage full or blocked: the save still lasts until the page closes
    }
  });
  return writes;
}

/**
 * Replaces everything stored with `branding`, such as the server's copy once
 * the branding API lands. Keys left out are removed.
 */
export function replaceStoredBranding(branding: StoredBranding): Promise<void> {
  writes = writes.then(async () => {
    try {
      const db = await open();
      if (!db) return;
      const store = db.transaction(STORE, "readwrite").objectStore(STORE);
      await done(store.clear());
      await Promise.all(
        Object.entries(branding).flatMap(([key, entry]) => (entry ? [done(store.put(entry, key))] : [])),
      );
    } catch {
      // As in storeBranding
    }
  });
  return writes;
}

/** The file behind a logo URL, to store it. Undefined for no logo or one that can't be read. */
export async function logoBlob(url: string | null | undefined): Promise<Blob | undefined> {
  if (!url) return undefined;
  try {
    const response = await fetch(url);
    return response.ok ? await response.blob() : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Whether stored `value` has the same shape as `template`: the same keys, with
 * values of the same types, all the way down. Stored data can be from an
 * older version of the app or edited by hand, so it's checked before use, and
 * anything that doesn't match is ignored.
 */
export function matchesShape<T>(value: unknown, template: T): value is T {
  if (template === null || typeof template !== "object") return typeof value === typeof template;
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return Object.entries(template).every(([key, inner]) => key in record && matchesShape(record[key], inner));
}
