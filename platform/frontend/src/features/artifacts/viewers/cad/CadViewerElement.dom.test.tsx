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

/* The CAD viewer's states: loading, the size question, the error and empty states, the part
 * tree's eyes, the toolbar, the theme and the wait for the viewport. jsdom has no WebGL and
 * no worker, so the scene and the loader are stubs, and `fetch` answers each test's GET. */
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { ArtifactMeta } from "@/lib/api/types";
import { artifactToElement } from "@/features/artifacts/artifactAdapter";
import { CadParseError, CadParseTimeoutError, type CadMesh, type CadModel } from "./cadModel";

const scene = vi.hoisted(() => ({
  setModel: vi.fn(),
  fit: vi.fn(),
  setProjection: vi.fn(),
  setVisible: vi.fn(),
  setBackground: vi.fn(),
  dispose: vi.fn(),
}));
const createScene = vi.hoisted(() =>
  vi.fn(function () {
    return scene;
  }),
);
const load = vi.hoisted(() => vi.fn());

vi.mock("./CadScene", () => ({ CadScene: createScene }));
vi.mock("./occtLoader", () => ({ occtLoader: { load } }));

import { CadViewerElement } from "./CadViewerElement.tsx";

const FILE_URL = "/api/artifacts/cad-1/content";
const FILENAME = "assembly.step";
const LARGE = "31400000";
const DARK = [0.08, 0.08, 0.12];
const LIGHT = [0.91, 0.91, 0.94];

function mesh(name: string, triangles: number): CadMesh {
  return {
    name,
    color: null,
    positions: new Float32Array(9),
    normals: null,
    indices: new Uint32Array(triangles * 3),
  };
}

/** The assembly occt-import-js gives for a base and a bracket with two bolts and two washers. */
const ASSEMBLY: CadModel = {
  format: "step",
  root: {
    name: "assembly",
    meshes: [],
    children: [
      { name: "base", meshes: [0], children: [] },
      { name: "bracket", meshes: [1, 2, 3, 4, 5], children: [] },
    ],
  },
  meshes: [
    mesh("base", 200),
    mesh("upright", 80),
    mesh("bolt", 40),
    mesh("washer", 20),
    mesh("bolt", 40),
    mesh("washer", 60),
  ],
};

/** A bracket whose one bolt is mesh 2. */
const ONE_BOLT: CadModel = {
  format: "step",
  root: {
    name: "assembly",
    meshes: [],
    children: [{ name: "bracket", meshes: [0, 1, 2], children: [] }],
  },
  meshes: [mesh("plate", 12), mesh("upright", 12), mesh("bolt", 12)],
};

const NO_SOLIDS: CadModel = {
  format: "step",
  root: { name: "assembly", meshes: [], children: [] },
  meshes: [],
};

function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  let reject: (reason: unknown) => void = () => {};
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const body = (headers?: Record<string, string>) =>
  new Response(new Uint8Array([1, 2, 3]), { status: 200, headers });

/** Every request of the test as "METHOD url". The backend's artifact routes are GET only,
 * so after each test none may be another method (a HEAD gets 405 and logs it). */
let requests: string[] = [];

/** Stub `fetch`: every request gets `get`'s answer. */
function stubFetch(get: () => Response | Promise<Response>) {
  const fetchMock = vi.fn<typeof fetch>(async (url, init) => {
    requests.push(`${init?.method ?? "GET"} ${String(url)}`);
    return get();
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const renderViewer = () =>
  render(
    <CadViewerElement
      element={{
        type: "custom",
        name: "CadViewer",
        props: { fileUrl: FILE_URL, filename: FILENAME, mimeType: "model/step" },
      }}
    />,
  );

/** Renders a loaded model and opens the Parts panel, which starts closed in jsdom (width 0). */
async function renderLoaded(model: CadModel) {
  stubFetch(() => body());
  load.mockResolvedValue(model);
  const user = userEvent.setup();
  const view = renderViewer();
  await user.click(await screen.findByRole("button", { name: "Parts", expanded: false }));
  return { user, view };
}

/** The viewer's card: the element that holds the canvas. */
const viewerRoot = () =>
  screen.getByRole("img", { name: `${FILENAME} 3D view` }).parentElement as HTMLElement;

/** A controllable IntersectionObserver: `enter()` reports every observed element visible. */
const observers: { cb: IntersectionObserverCallback; els: Element[] }[] = [];
class FakeObserver {
  els: Element[] = [];
  constructor(public cb: IntersectionObserverCallback) {
    observers.push(this);
  }
  observe(el: Element) {
    this.els.push(el);
  }
  disconnect() {
    this.els = [];
  }
}
const enter = () =>
  act(() => {
    for (const o of observers)
      o.cb(
        o.els.map((target) => ({ target, isIntersecting: true }) as IntersectionObserverEntry),
        o as unknown as IntersectionObserver,
      );
  });

beforeEach(() => {
  vi.clearAllMocks();
  requests = [];
  observers.length = 0;
  document.documentElement.setAttribute("data-theme", "light");
});

afterEach(() => {
  // Restores the console.error spies, also after a test that failed
  vi.restoreAllMocks();
  expect(
    requests.filter((request) => !request.startsWith("GET ")),
    "the viewer makes GET requests only, never a HEAD",
  ).toEqual([]);
  vi.unstubAllGlobals();
  document.documentElement.removeAttribute("data-theme");
});

test("a STEP assembly shows Downloading model…, then Reading geometry…, then the model and its status line", async () => {
  const get = deferred<Response>();
  const parse = deferred<CadModel>();
  stubFetch(() => get.promise);
  load.mockReturnValue(parse.promise);
  renderViewer();

  // One status line, announced to screen readers, carries both texts.
  const line = screen.getByRole("status");
  expect(line).toHaveTextContent("Downloading model…");
  await waitFor(() => expect(requests).toEqual([`GET ${FILE_URL}`]));
  expect(line).toHaveTextContent("Downloading model…");

  get.resolve(body());
  expect(await screen.findByText("Reading geometry…")).toBe(line);
  expect(screen.queryByText("Downloading model…")).not.toBeInTheDocument();
  expect(load).toHaveBeenCalledWith(expect.any(ArrayBuffer), "step", expect.any(AbortSignal), FILENAME);

  parse.resolve(ASSEMBLY);
  expect(await screen.findByText("assembly.step · step · 6 solids · 440 triangles")).toBeInTheDocument();
  expect(screen.queryByText("Reading geometry…")).not.toBeInTheDocument();
  expect(scene.setModel).toHaveBeenCalledWith(ASSEMBLY);
});

test("the part tree has a row per node and per mesh name, and every eye starts pressed", async () => {
  await renderLoaded(ASSEMBLY);

  for (const name of ["assembly", "base", "bracket", "upright", "bolt", "washer"]) {
    expect(screen.getByRole("button", { name: `Hide ${name}` })).toHaveAttribute("aria-pressed", "true");
  }
  expect(screen.getAllByRole("button", { name: "Hide bolt" })).toHaveLength(1);
});

test("pressing a part's eye hides its mesh and the eye reads Show", async () => {
  const { user } = await renderLoaded(ONE_BOLT);

  await user.click(screen.getByRole("button", { name: "Hide bolt" }));

  expect(scene.setVisible).toHaveBeenCalledWith([2], false);
  expect(screen.getByRole("button", { name: "Show bolt" })).toHaveAttribute("aria-pressed", "false");
  expect(screen.getByRole("button", { name: "Show bracket" })).toHaveAttribute("aria-pressed", "mixed");
  expect(screen.getByRole("button", { name: "Hide upright" })).toHaveAttribute("aria-pressed", "true");
});

test("a partly shown row says so in text, not only in colour", async () => {
  const { user } = await renderLoaded(ONE_BOLT);
  expect(screen.queryByText("(partly shown)")).not.toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: "Hide bolt" }));

  const bracketRow = screen.getByRole("button", { name: "Show bracket" }).parentElement as HTMLElement;
  expect(within(bracketRow).getByText("(partly shown)")).toBeInTheDocument();
  const boltRow = screen.getByRole("button", { name: "Show bolt" }).parentElement as HTMLElement;
  expect(within(boltRow).queryByText("(partly shown)")).not.toBeInTheDocument();
});

test("the Parts toggle is one button that keeps the focus as it opens and closes the tree", async () => {
  stubFetch(() => body());
  load.mockResolvedValue(ASSEMBLY);
  const user = userEvent.setup();
  renderViewer();
  const toggle = await screen.findByRole("button", { name: "Parts" });
  expect(toggle).toHaveAttribute("aria-expanded", "false");
  expect(toggle).not.toHaveAttribute("aria-controls");

  act(() => toggle.focus());
  await user.keyboard("{Enter}");
  expect(document.activeElement).toBe(toggle);
  expect(screen.getByRole("button", { name: "Parts" })).toBe(toggle);
  expect(toggle).toHaveAttribute("aria-expanded", "true");
  const region = document.getElementById(toggle.getAttribute("aria-controls") ?? "");
  expect(region).not.toBeNull();
  expect(within(region as HTMLElement).getByRole("button", { name: "Hide bolt" })).toBeInTheDocument();

  await user.keyboard("{Enter}");
  expect(document.activeElement).toBe(toggle);
  expect(toggle).toHaveAttribute("aria-expanded", "false");
  expect(toggle).not.toHaveAttribute("aria-controls");
  expect(screen.queryByRole("button", { name: "Hide bolt" })).not.toBeInTheDocument();
});

test("the bolt row of the assembly hides both bolts, and pressing it again shows them", async () => {
  const { user } = await renderLoaded(ASSEMBLY);

  await user.click(screen.getByRole("button", { name: "Hide bolt" }));
  expect(scene.setVisible).toHaveBeenLastCalledWith([2, 4], false);
  expect(screen.getByRole("button", { name: "Show bolt" })).toHaveAttribute("aria-pressed", "false");

  await user.click(screen.getByRole("button", { name: "Show bolt" }));
  expect(scene.setVisible).toHaveBeenLastCalledWith([2, 4], true);
  expect(screen.getByRole("button", { name: "Hide bolt" })).toHaveAttribute("aria-pressed", "true");
});

test("the camera buttons fit the views, and Perspective toggles the projection", async () => {
  const { user } = await renderLoaded(ASSEMBLY);

  await user.click(screen.getByRole("button", { name: "Top" }));
  expect(scene.fit).toHaveBeenLastCalledWith("top");
  await user.click(screen.getByRole("button", { name: "Front" }));
  expect(scene.fit).toHaveBeenLastCalledWith("front");
  await user.click(screen.getByRole("button", { name: "Side" }));
  expect(scene.fit).toHaveBeenLastCalledWith("side");
  await user.click(screen.getByRole("button", { name: "Reset" }));
  expect(scene.fit).toHaveBeenLastCalledWith("iso");

  const perspective = screen.getByRole("button", { name: "Perspective" });
  expect(perspective).toHaveAttribute("aria-pressed", "true");
  await user.click(perspective);
  expect(scene.setProjection).toHaveBeenLastCalledWith("orthographic");
  expect(perspective).not.toHaveAttribute("aria-pressed");
  await user.click(perspective);
  expect(scene.setProjection).toHaveBeenLastCalledWith("perspective");
  expect(perspective).toHaveAttribute("aria-pressed", "true");
});

test("a GET over 25 MB stops before its body and asks; Load model fetches once more and loads", async () => {
  // Both answers give the size: the confirmed GET does not ask again.
  const first = body({ "Content-Length": LARGE });
  const second = body({ "Content-Length": LARGE });
  const readFirst = vi.spyOn(first, "arrayBuffer");
  const readSecond = vi.spyOn(second, "arrayBuffer");
  const answers = [first, second];
  const fetchMock = stubFetch(() => answers.shift() ?? body());
  load.mockResolvedValue(ASSEMBLY);
  const user = userEvent.setup();
  renderViewer();

  const loadModel = await screen.findByRole("button", { name: "Load model" });
  expect(screen.getByText("assembly.step is 31.4 MB.")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Download STEP" })).toHaveAttribute("href", FILE_URL);
  expect(requests).toEqual([`GET ${FILE_URL}`]);
  expect(fetchMock.mock.calls[0][1]?.signal?.aborted).toBe(true);
  expect(readFirst).not.toHaveBeenCalled();
  expect(load).not.toHaveBeenCalled();

  await user.click(loadModel);

  expect(await screen.findByText("assembly.step · step · 6 solids · 440 triangles")).toBeInTheDocument();
  expect(requests).toEqual([`GET ${FILE_URL}`, `GET ${FILE_URL}`]);
  expect(readFirst).not.toHaveBeenCalled();
  expect(readSecond).toHaveBeenCalledTimes(1);
  expect(load).toHaveBeenCalledTimes(1);
});

test("a file the loader cannot read shows the error and a Download STEP link to the file", async () => {
  stubFetch(() => body());
  load.mockRejectedValue(new Error("not a STEP file"));
  renderViewer();

  expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't read this CAD file.");
  const download = screen.getByRole("link", { name: "Download STEP" });
  expect(download).toHaveAttribute("href", FILE_URL);
  expect(download).toHaveAttribute("download", FILENAME);
});

test("a file with no solids shows the empty state and a Download STEP link", async () => {
  stubFetch(() => body());
  load.mockResolvedValue(NO_SOLIDS);
  renderViewer();

  expect(await screen.findByText("This file has no solids to show.")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Download STEP" })).toHaveAttribute("href", FILE_URL);
  expect(scene.setModel).not.toHaveBeenCalled();
});

test("a switch of the app theme to dark passes the dark colour to the scene's setBackground", async () => {
  stubFetch(() => body());
  load.mockResolvedValue(ASSEMBLY);
  renderViewer();
  await waitFor(() => expect(scene.setBackground).toHaveBeenLastCalledWith(LIGHT));

  await act(async () => {
    document.documentElement.setAttribute("data-theme", "dark");
  });

  await waitFor(() => expect(scene.setBackground).toHaveBeenLastCalledWith(DARK));
});

test("far from the viewport the viewer makes no scene and no request; once near, the scene, its background, then one GET", async () => {
  vi.stubGlobal("IntersectionObserver", FakeObserver);
  stubFetch(() => body());
  load.mockResolvedValue(ASSEMBLY);
  renderViewer();
  expect(observers.map((o) => o.els)).toEqual([[viewerRoot()]]);

  // Let any pending effect or promise run: still nothing happens while far away.
  await act(async () => {});
  expect(createScene).not.toHaveBeenCalled();
  expect(requests).toEqual([]);

  enter();

  expect(await screen.findByText("assembly.step · step · 6 solids · 440 triangles")).toBeInTheDocument();
  expect(createScene).toHaveBeenCalledTimes(1);
  expect(scene.setBackground).toHaveBeenCalledWith(LIGHT);
  expect(requests).toEqual([`GET ${FILE_URL}`]);
  const fetchOrder = vi.mocked(fetch).mock.invocationCallOrder[0];
  expect(createScene.mock.invocationCallOrder[0]).toBeLessThan(
    scene.setBackground.mock.invocationCallOrder[0],
  );
  expect(scene.setBackground.mock.invocationCallOrder[0]).toBeLessThan(fetchOrder);
});

test("unmounting during the parse aborts the load and disposes the scene", async () => {
  stubFetch(() => body());
  load.mockReturnValue(new Promise(() => {}));
  const { unmount } = renderViewer();
  await screen.findByText("Reading geometry…");
  const signal = load.mock.calls[0][2] as AbortSignal;
  expect(signal.aborted).toBe(false);
  expect(scene.dispose).not.toHaveBeenCalled();

  unmount();

  expect(signal.aborted).toBe(true);
  expect(scene.dispose).toHaveBeenCalledTimes(1);
});

test("an element with no file URL says so and makes no scene and no request", async () => {
  stubFetch(() => body());
  render(<CadViewerElement element={{ type: "custom", name: "CadViewer" }} />);

  expect(screen.getByText("No CAD file URL was provided to the viewer.")).toBeInTheDocument();
  await act(async () => {});
  expect(createScene).not.toHaveBeenCalled();
  expect(requests).toEqual([]);
});

test("an element with only a url and no media type, uri or name shows the error under the name model.step, and is never fetched", async () => {
  stubFetch(() => body());
  render(<CadViewerElement element={{ type: "custom", name: "CadViewer", url: FILE_URL }} />);

  // The display name gives no format: the viewer does not guess STEP from it.
  expect(screen.getByRole("alert")).toHaveTextContent("Couldn't read this CAD file.");
  const download = screen.getByRole("link", { name: "Download file" });
  expect(download).toHaveAttribute("href", FILE_URL);
  expect(download).toHaveAttribute("download", "model.step");
  expect(screen.getByRole("img", { name: "model.step 3D view" })).toBeInTheDocument();
  await act(async () => {});
  expect(requests).toEqual([]);
  expect(load).not.toHaveBeenCalled();
});

/** A CAD artifact as the backend sends it: no media type, its format only in the uri. */
const igesArtifact = (name: string): ArtifactMeta => ({
  artifact_id: "cad-2",
  name,
  mime_type: null,
  description: "",
  uri: "file:///out/bracket.igs",
  tags: [],
  json_body: null,
  render_hint: "cad",
  content_url: FILE_URL,
});

const IGES_BRACKET: CadModel = { ...ONE_BOLT, format: "iges" };

test.each([
  { name: "Bracket", shown: "Bracket" },
  { name: "", shown: "model.step" },
])(
  "an artifact with no media type, uri file:///out/bracket.igs and name '$name' is fetched and read as IGES",
  async ({ name, shown }) => {
    stubFetch(() => body());
    load.mockResolvedValue(IGES_BRACKET);
    render(<CadViewerElement element={artifactToElement(igesArtifact(name))} />);

    expect(await screen.findByText(`${shown} · iges · 3 solids · 36 triangles`)).toBeInTheDocument();
    expect(requests).toEqual([`GET ${FILE_URL}`]);
    expect(load).toHaveBeenCalledWith(expect.any(ArrayBuffer), "iges", expect.any(AbortSignal), shown);
    expect(screen.getByRole("link", { name: "Download IGES" })).toHaveAttribute("download", shown);
  },
);

test("a file whose name and media type name no CAD format shows the error and a Download file link, and is never fetched", async () => {
  stubFetch(() => body());
  render(
    <CadViewerElement
      element={{ type: "custom", name: "CadViewer", props: { fileUrl: FILE_URL, filename: "notes.txt" } }}
    />,
  );

  expect(screen.getByRole("alert")).toHaveTextContent("Couldn't read this CAD file.");
  expect(screen.getByRole("link", { name: "Download file" })).toHaveAttribute("href", FILE_URL);
  await act(async () => {});
  expect(requests).toEqual([]);
  expect(load).not.toHaveBeenCalled();
});

test("a scene that cannot be made (no WebGL) says the browser can't show 3D, offers Download STEP, and never fetches the file", async () => {
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  createScene.mockImplementationOnce(function () {
    throw new Error("WebGL is not available");
  });
  stubFetch(() => body());
  renderViewer();

  expect(await screen.findByRole("alert")).toHaveTextContent("This browser can't show 3D models.");
  expect(screen.getByRole("link", { name: "Download STEP" })).toHaveAttribute("href", FILE_URL);
  expect(requests).toEqual([]);
  expect(load).not.toHaveBeenCalled();
  expect(logged).toHaveBeenCalledWith("CAD viewer scene failed:", expect.any(Error));
});

test("a GET that answers 404 says the file couldn't be downloaded, offers Download STEP, and the loader never reads it", async () => {
  const notFound = new Response(null, { status: 404 });
  const read = vi.spyOn(notFound, "arrayBuffer");
  stubFetch(() => notFound);
  renderViewer();

  expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't download this CAD file.");
  expect(screen.getByRole("link", { name: "Download STEP" })).toHaveAttribute("href", FILE_URL);
  expect(requests).toEqual([`GET ${FILE_URL}`]);
  expect(read).not.toHaveBeenCalled();
  expect(load).not.toHaveBeenCalled();
});

test.each([
  { failure: "a GET that fails on the network", get: () => Promise.reject(new TypeError("Failed to fetch")) },
  {
    failure: "a body that fails while it is read",
    get: () => {
      const response = body();
      vi.spyOn(response, "arrayBuffer").mockRejectedValue(new TypeError("network error"));
      return response;
    },
  },
])(
  "$failure says the file couldn't be downloaded, offers Download STEP, and is never parsed",
  async ({ get }) => {
    stubFetch(get);
    renderViewer();

    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't download this CAD file.");
    expect(screen.getByRole("link", { name: "Download STEP" })).toHaveAttribute("href", FILE_URL);
    expect(requests).toEqual([`GET ${FILE_URL}`]);
    expect(load).not.toHaveBeenCalled();
  },
);

test("a read the loader stops at its timeout says the model took too long and offers Download STEP", async () => {
  stubFetch(() => body());
  load.mockRejectedValue(new CadParseTimeoutError());
  renderViewer();

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "This model took too long to open. Download it to view it in a CAD tool.",
  );
  const download = screen.getByRole("link", { name: "Download STEP" });
  expect(download).toHaveAttribute("href", FILE_URL);
  expect(download).toHaveAttribute("download", FILENAME);
  expect(requests).toEqual([`GET ${FILE_URL}`]);
});

test("a file the loader rejects with a plain CadParseError still says it couldn't be read, not that it timed out", async () => {
  stubFetch(() => body());
  load.mockRejectedValue(new CadParseError("not a STEP file"));
  renderViewer();

  expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't read this CAD file.");
  expect(screen.getByRole("link", { name: "Download STEP" })).toHaveAttribute("href", FILE_URL);
});

test("a model of one solid of one triangle says 1 solid and 1 triangle in its status line", async () => {
  stubFetch(() => body());
  load.mockResolvedValue({
    format: "step",
    root: { name: "part", meshes: [0], children: [] },
    meshes: [mesh("part", 1)],
  } satisfies CadModel);
  renderViewer();

  expect(await screen.findByText("assembly.step · step · 1 solid · 1 triangle")).toBeInTheDocument();
});

test("a new file name for the same file during the parse drops the first read without an error and loads under the new name", async () => {
  const second = deferred<Response>();
  const answers: (Response | Promise<Response>)[] = [body(), second.promise];
  stubFetch(() => answers.shift() ?? body());
  // The first read honours its signal as occtLoader does: it rejects with an AbortError.
  load.mockImplementationOnce(
    (_bytes: ArrayBuffer, _format: string, signal: AbortSignal) =>
      new Promise((_resolve, reject) =>
        signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))),
      ),
  );
  load.mockResolvedValue(ASSEMBLY);
  const element = (filename: string) => ({
    type: "custom",
    name: "CadViewer",
    props: { fileUrl: FILE_URL, filename, mimeType: "model/step" },
  });
  const { rerender } = render(<CadViewerElement element={element(FILENAME)} />);
  await screen.findByText("Reading geometry…");
  const firstSignal = load.mock.calls[0][2] as AbortSignal;

  rerender(<CadViewerElement element={element("bracket.step")} />);
  await act(async () => {});

  expect(firstSignal.aborted).toBe(true);
  expect(screen.queryByRole("alert"), "the aborted read is not shown as a failure").not.toBeInTheDocument();
  expect(screen.getByRole("status")).toHaveTextContent("Reading geometry…");

  second.resolve(body());
  expect(await screen.findByText("bracket.step · step · 6 solids · 440 triangles")).toBeInTheDocument();
  expect(load).toHaveBeenLastCalledWith(
    expect.any(ArrayBuffer),
    "step",
    expect.any(AbortSignal),
    "bracket.step",
  );
});

test("an assembly's chevron collapses its rows and expands them again", async () => {
  const { user } = await renderLoaded(ASSEMBLY);
  const collapse = screen.getByRole("button", { name: "Collapse bracket" });
  expect(collapse).toHaveAttribute("aria-expanded", "true");

  await user.click(collapse);

  const expand = screen.getByRole("button", { name: "Expand bracket" });
  expect(expand).toHaveAttribute("aria-expanded", "false");
  expect(screen.queryByRole("button", { name: "Hide bolt" })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Hide base" })).toBeInTheDocument();

  await user.click(expand);

  expect(screen.getByRole("button", { name: "Collapse bracket" })).toHaveAttribute("aria-expanded", "true");
  expect(screen.getByRole("button", { name: "Hide bolt" })).toBeInTheDocument();
});

test("an unnamed assembly and an unnamed part are named after the file in the part tree", async () => {
  const { user } = await renderLoaded({
    format: "step",
    root: { name: "", meshes: [], children: [{ name: "bracket", meshes: [0, 1], children: [] }] },
    meshes: [mesh("", 12), mesh("bolt", 12)],
  });

  // The root has a chevron and the unnamed part has none: both take the file's name.
  expect(screen.getByRole("button", { name: `Collapse ${FILENAME}` })).toBeInTheDocument();
  const [rootEye, partEye] = screen.getAllByRole("button", { name: `Hide ${FILENAME}` });
  expect(screen.getByRole("button", { name: "Hide bolt" })).toBeInTheDocument();

  await user.click(rootEye);
  expect(scene.setVisible).toHaveBeenLastCalledWith([0, 1], false);
  await user.click(partEye);
  expect(scene.setVisible).toHaveBeenLastCalledWith([0], true);
});

test("a refused fullscreen request leaves the Fullscreen button unpressed", async () => {
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  const { user } = await renderLoaded(ASSEMBLY);
  // jsdom has no Fullscreen API: this one refuses as Chromium does without a user gesture.
  const refused = vi.fn(() => Promise.reject(new TypeError("Permissions check failed")));
  viewerRoot().requestFullscreen = refused;

  const button = screen.getByRole("button", { name: "Fullscreen" });
  await user.click(button);

  await waitFor(() => expect(logged).toHaveBeenCalledWith("Fullscreen failed:", expect.any(TypeError)));
  expect(refused).toHaveBeenCalledTimes(1);
  expect(button).not.toHaveAttribute("aria-pressed");
});
