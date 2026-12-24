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

/* The CAD viewer's three.js scene in Chromium, with real WebGL: what it paints for a small
 * model from each camera view, in each projection, with a part hidden, on a background, and
 * how its canvas follows its container. Every other CAD test stubs the scene; this one reads
 * the pixels it draws. A frame is read in the same task that drew it, before the browser
 * presents and clears the drawing buffer. */
import { afterEach, expect, test } from "vitest";
import type { CadMesh, CadModel } from "./cadModel";
import { CadScene } from "./CadScene";

type Vec3 = [number, number, number];

/** A box from `min` to `max`, each triangle wound to face out of it, as the scene draws
 * only front faces. `normals` gives each vertex the direction from the box's centre. */
function box(name: string, min: Vec3, max: Vec3, color: Vec3 | null, normals = false): CadMesh {
  const corner = (i: number): Vec3 => [0, 1, 2].map((axis) => ((i >> axis) & 1 ? max : min)[axis]) as Vec3;
  const centre = min.map((value, axis) => (value + max[axis]) / 2);
  const corners = Array.from({ length: 8 }, (_, i) => corner(i));
  // Each face's four corners in order around it: -X, +X, -Y, +Y, -Z, +Z.
  const faces = [
    [0, 2, 6, 4],
    [1, 3, 7, 5],
    [0, 1, 5, 4],
    [2, 3, 7, 6],
    [0, 1, 3, 2],
    [4, 5, 7, 6],
  ];
  const indices: number[] = [];
  for (const [a, b, c, d] of faces) {
    const [pa, pb, pc, pd] = [a, b, c, d].map((i) => corners[i]);
    const u = pb.map((value, axis) => value - pa[axis]);
    const v = pc.map((value, axis) => value - pa[axis]);
    const normal = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const outward = [0, 1, 2].map((axis) => (pa[axis] + pc[axis] + pb[axis] + pd[axis]) / 4 - centre[axis]);
    const facesOut = normal.reduce((sum, value, axis) => sum + value * outward[axis], 0) > 0;
    indices.push(...(facesOut ? [a, b, c, a, c, d] : [a, c, b, a, d, c]));
  }
  const outFromCentre = corners.flatMap((p) => {
    const offset = p.map((value, axis) => value - centre[axis]);
    const length = Math.hypot(...offset);
    return offset.map((value) => value / length);
  });
  return {
    name,
    color,
    positions: new Float32Array(corners.flat()),
    normals: normals ? new Float32Array(outFromCentre) : null,
    indices: new Uint32Array(indices),
  };
}

const RED: Vec3 = [1, 0, 0];
const BLUE: Vec3 = [0, 0, 1];
const GREEN: Vec3 = [0, 1, 0];

/** A red bar along X (with normals) crossed by a blue bar along Z (without): from the front
 * a +, from the top a red bar, from the side a blue bar. */
const CROSS: CadModel = {
  format: "step",
  root: { name: "cross", meshes: [0, 1], children: [] },
  meshes: [
    box("x-bar", [-1, -0.1, -0.1], [1, 0.1, 0.1], RED, true),
    box("z-bar", [-0.1, -0.1, -1], [0.1, 0.1, 1], BLUE),
  ],
};

/** Two equal red cubes seen from the front, the left one 2 units nearer the camera. */
const DEPTH: CadModel = {
  format: "step",
  root: { name: "depth", meshes: [0, 1], children: [] },
  meshes: [
    box("near", [-0.8, -1.2, -0.2], [-0.4, -0.8, 0.2], RED),
    box("far", [0.4, 0.8, -0.2], [0.8, 1.2, 0.2], RED),
  ],
};

let container: HTMLDivElement;
let scene: CadScene | null = null;

/** A scene on a `width` × `height` px container in the page, with a green background. */
function mount(width = 400, height = 300): CadScene {
  container = document.createElement("div");
  container.style.width = `${width}px`;
  container.style.height = `${height}px`;
  document.body.append(container);
  scene = new CadScene(container);
  scene.setBackground(GREEN);
  return scene;
}

const canvas = () => container.querySelector("canvas") as HTMLCanvasElement;

afterEach(() => {
  scene?.dispose();
  scene = null;
  container.remove();
});

type Rgb = [number, number, number];

/** The frame on the canvas now, as a reader of the pixel at (`fx`, `fy`), fractions of the
 * canvas's width and height from its top left. */
function frame(): (fx: number, fy: number) => Rgb {
  const source = canvas();
  const copy = document.createElement("canvas");
  copy.width = source.width;
  copy.height = source.height;
  const context = copy.getContext("2d", { willReadFrequently: true })!;
  context.drawImage(source, 0, 0);
  return (fx, fy) => {
    const x = Math.round(fx * (copy.width - 1));
    const y = Math.round(fy * (copy.height - 1));
    const [r, g, b] = context.getImageData(x, y, 1, 1).data;
    return [r, g, b];
  };
}

/** Which of the test colours a pixel shows: its strongest channel. */
function hue([r, g, b]: Rgb): "red" | "green" | "blue" {
  if (r > g && r > b) return "red";
  return b > g ? "blue" : "green";
}

/** The red pixels across the middle row of the frame, left half and right half. */
function redWidths(): [number, number] {
  const pixel = frame();
  const width = canvas().width;
  const counts: [number, number] = [0, 0];
  for (let x = 0; x < width; x++) {
    if (hue(pixel(x / (width - 1), 0.5)) === "red") counts[x < width / 2 ? 0 : 1] += 1;
  }
  return counts;
}

/** Points right of the centre and above it, where the cross's arms are from the front. */
const RIGHT: [number, number] = [0.62, 0.5];
const ABOVE: [number, number] = [0.5, 0.38];

test("each camera view looks at the model from its own side: front shows both bars, top the X bar, side the Z bar", () => {
  const cad = mount();
  cad.setModel(CROSS);

  cad.fit("front");
  let pixel = frame();
  expect(hue(pixel(...RIGHT)), "front: the X bar runs right").toBe("red");
  expect(hue(pixel(...ABOVE)), "front: the Z bar runs up").toBe("blue");

  cad.fit("top");
  pixel = frame();
  expect(hue(pixel(...RIGHT)), "top: the X bar runs right").toBe("red");
  expect(hue(pixel(...ABOVE)), "top: the Z bar points at the camera").toBe("green");

  cad.fit("side");
  pixel = frame();
  expect(hue(pixel(...RIGHT)), "side: the X bar points at the camera").toBe("green");
  expect(hue(pixel(...ABOVE)), "side: the Z bar runs up").toBe("blue");
});

test("Reset (iso) after another view draws the same picture setModel framed", () => {
  const cad = mount();
  const points: [number, number][] = [
    RIGHT,
    ABOVE,
    [0.5, 0.5],
    [0.38, 0.5],
    [0.5, 0.62],
    [0.4, 0.4],
    [0.6, 0.6],
  ];
  cad.setModel(CROSS);
  const framed = frame();
  const before = points.map((point) => framed(...point));

  cad.fit("top");
  cad.fit("iso");

  const reset = frame();
  expect(points.map((point) => reset(...point))).toEqual(before);
  expect(hue(reset(0.5, 0.5)), "the model sits at the centre").not.toBe("green");
});

test("orthographic draws the near and the far cube the same width, perspective the near one wider, and the switch back restores it", () => {
  const cad = mount();
  cad.setModel(DEPTH);
  cad.fit("front");
  const [near, far] = redWidths();
  expect(near, "perspective: the nearer cube looks wider").toBeGreaterThan(far * 1.25);

  // Asking for the projection already in use changes nothing.
  cad.setProjection("perspective");
  expect(redWidths()).toEqual([near, far]);

  cad.setProjection("orthographic");
  const [orthoNear, orthoFar] = redWidths();
  expect(Math.abs(orthoNear - orthoFar), "orthographic: equal cubes look equal").toBeLessThanOrEqual(2);
  expect(orthoFar, "the far cube is still in the frame").toBeGreaterThan(0);

  cad.setProjection("perspective");
  const [backNear, backFar] = redWidths();
  expect(Math.abs(backNear - near), "back in perspective, the same framing").toBeLessThanOrEqual(1);
  expect(Math.abs(backFar - far)).toBeLessThanOrEqual(1);
});

test("setVisible hides and shows the meshes at its indices, and an index past the model's meshes changes nothing", () => {
  const cad = mount();
  cad.setModel(CROSS);
  cad.fit("front");

  cad.setVisible([1], false);
  let pixel = frame();
  expect(hue(pixel(...ABOVE)), "the hidden Z bar is gone").toBe("green");
  expect(hue(pixel(...RIGHT)), "the X bar stays").toBe("red");

  cad.setVisible([1], true);
  pixel = frame();
  expect(hue(pixel(...ABOVE)), "the Z bar is back").toBe("blue");

  cad.setVisible([7], false);
  pixel = frame();
  expect(hue(pixel(...ABOVE))).toBe("blue");
  expect(hue(pixel(...RIGHT))).toBe("red");
});

test("setBackground paints the canvas with its colour read as sRGB", () => {
  const cad = mount();
  cad.setModel(CROSS);

  cad.setBackground([0.25, 0.5, 0.75]);

  const [r, g, b] = frame()(0.02, 0.02);
  expect(Math.abs(r - 64), `red ${r}`).toBeLessThanOrEqual(2);
  expect(Math.abs(g - 128), `green ${g}`).toBeLessThanOrEqual(2);
  expect(Math.abs(b - 191), `blue ${b}`).toBeLessThanOrEqual(2);
});

test("a second model replaces the first, and its unstyled part is drawn a neutral grey", () => {
  const cad = mount();
  cad.setModel(CROSS);
  cad.setModel({
    format: "step",
    root: { name: "bar and cube", meshes: [0, 1], children: [] },
    meshes: [CROSS.meshes[0], box("cube", [-0.2, -0.2, -0.2], [0.2, 0.2, 0.2], null)],
  });
  cad.fit("front");

  const pixel = frame();
  expect(hue(pixel(...ABOVE)), "the first model's Z bar is gone").toBe("green");
  expect(hue(pixel(...RIGHT)), "the new model's X bar").toBe("red");
  const grey = pixel(0.5, 0.5);
  expect(Math.max(...grey) - Math.min(...grey), `the cube ${grey} has no hue`).toBeLessThan(30);
  expect(Math.min(...grey), `the cube ${grey} is lit`).toBeGreaterThan(50);
});

test("the canvas fills its container and follows it when the container is resized", async () => {
  mount(400, 300);
  expect([canvas().clientWidth, canvas().clientHeight]).toEqual([400, 300]);

  container.style.width = "200px";
  container.style.height = "100px";

  await expect.poll(() => [canvas().clientWidth, canvas().clientHeight]).toEqual([200, 100]);
  expect(canvas().width).toBe(200 * window.devicePixelRatio);
});

test("a container with no height leaves the canvas unsized until it gets one", async () => {
  mount(320, 0);
  expect(canvas().style.width, "no size is set on the canvas").toBe("");

  container.style.height = "240px";

  await expect.poll(() => [canvas().clientWidth, canvas().clientHeight]).toEqual([320, 240]);
});

test("dispose takes the canvas out of the container", () => {
  const cad = mount();
  cad.setModel(CROSS);
  expect(container.querySelector("canvas")).not.toBeNull();

  cad.dispose();
  scene = null;

  expect(container.querySelector("canvas")).toBeNull();
});
