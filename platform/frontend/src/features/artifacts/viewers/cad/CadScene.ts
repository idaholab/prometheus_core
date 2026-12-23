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
 * The CAD viewer's three.js scene: one mesh per CadMesh, lit, with orbit controls
 * and both a perspective and an orthographic camera. It follows its container's
 * size and draws only when something changes, so an idle viewer costs nothing.
 */
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { CadModel } from "./cadModel";

/** A camera direction: Reset is "iso". */
export type CadView = "iso" | "top" | "front" | "side";
export type CadProjection = "perspective" | "orthographic";

/** Where the camera looks from, in the Z-up frame CAD files use. Top sits a hair
 * off the pole, where the orbit's up direction would be undefined. */
const VIEW_DIRECTIONS: Record<CadView, THREE.Vector3> = {
  iso: new THREE.Vector3(1, -1.3, 0.8).normalize(),
  top: new THREE.Vector3(0, -1e-3, 1).normalize(),
  front: new THREE.Vector3(0, -1, 0),
  side: new THREE.Vector3(1, 0, 0),
};

/** The perspective camera's vertical field of view, in degrees. */
const FOV = 35;
/** Room around the model's bounding sphere when the camera fits it. */
const FIT_MARGIN = 1.1;
/** A part the file gives no colour. */
const NEUTRAL_GREY = 0x9aa0a8;

type PartMesh = THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;

export class CadScene {
  private readonly container: HTMLElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly perspective = new THREE.PerspectiveCamera(FOV, 1, 0.01, 1000);
  private readonly orthographic = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, 1000);
  private camera: THREE.PerspectiveCamera | THREE.OrthographicCamera = this.perspective;
  private readonly controls: OrbitControls;
  private readonly observer: ResizeObserver;
  private meshes: PartMesh[] = [];
  private readonly bounds = new THREE.Sphere(new THREE.Vector3(), 1);

  constructor(container: HTMLElement) {
    this.container = container;
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(window.devicePixelRatio);
    this.renderer.domElement.style.display = "block";
    container.appendChild(this.renderer.domElement);

    this.perspective.up.set(0, 0, 1);
    this.orthographic.up.set(0, 0, 1);

    const sky = new THREE.HemisphereLight(0xffffff, 0x666677, 2.2);
    sky.position.set(0, 0, 1);
    const sun = new THREE.DirectionalLight(0xffffff, 1.6);
    sun.position.set(1, -1.5, 2);
    this.scene.add(sky, sun);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.addEventListener("change", this.render);

    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(container);
    this.resize();
  }

  /** Replaces the drawn model with `model` and fits the camera to it. */
  setModel(model: CadModel): void {
    this.clearMeshes();
    this.meshes = model.meshes.map((part) => {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.BufferAttribute(part.positions, 3));
      geometry.setIndex(new THREE.BufferAttribute(part.indices, 1));
      if (part.normals) geometry.setAttribute("normal", new THREE.BufferAttribute(part.normals, 3));
      else geometry.computeVertexNormals();
      const color = part.color
        ? new THREE.Color().setRGB(part.color[0], part.color[1], part.color[2])
        : new THREE.Color(NEUTRAL_GREY);
      const mesh = new THREE.Mesh(
        geometry,
        new THREE.MeshStandardMaterial({ color, metalness: 0.1, roughness: 0.7 }),
      );
      this.scene.add(mesh);
      return mesh;
    });

    const box = new THREE.Box3();
    for (const mesh of this.meshes) box.expandByObject(mesh);
    box.getBoundingSphere(this.bounds);
    const { radius } = this.bounds;
    for (const camera of [this.perspective, this.orthographic]) {
      camera.near = radius / 100;
      camera.far = radius * 100;
    }
    this.fit("iso");
  }

  /** Points the camera at the whole model from `view`, framing it. */
  fit(view: CadView): void {
    const { center, radius } = this.bounds;
    const halfFov = THREE.MathUtils.degToRad(FOV / 2);
    const halfFovX = Math.atan(Math.tan(halfFov) * this.perspective.aspect);
    const distance = (radius * FIT_MARGIN) / Math.sin(Math.min(halfFov, halfFovX));
    this.controls.target.copy(center);
    this.camera.position.copy(center).addScaledVector(VIEW_DIRECTIONS[view], distance);
    // The orthographic frustum shows what the perspective view shows at the target.
    this.orthographic.zoom = 1;
    this.setOrthographicHalfHeight(distance * Math.tan(halfFov));
    this.controls.update();
    this.render();
  }

  /** Switches the camera, keeping its target, direction and framing. */
  setProjection(projection: CadProjection): void {
    const next = projection === "perspective" ? this.perspective : this.orthographic;
    if (next === this.camera) return;
    const target = this.controls.target;
    const tanHalfFov = Math.tan(THREE.MathUtils.degToRad(FOV / 2));
    if (next === this.orthographic) {
      this.orthographic.zoom = 1;
      this.setOrthographicHalfHeight(this.camera.position.distanceTo(target) * tanHalfFov);
      this.orthographic.position.copy(this.camera.position);
    } else {
      const halfHeight = this.orthographic.top / this.orthographic.zoom;
      const direction = this.camera.position.clone().sub(target).normalize();
      this.perspective.position.copy(target).addScaledVector(direction, halfHeight / tanHalfFov);
    }
    this.camera = next;
    this.controls.object = next;
    this.controls.update();
    this.render();
  }

  /** Shows or hides the meshes at `meshIndices` (indices into `CadModel.meshes`). */
  setVisible(meshIndices: number[], visible: boolean): void {
    for (const index of meshIndices) {
      const mesh = this.meshes[index];
      if (mesh) mesh.visible = visible;
    }
    this.render();
  }

  /** The canvas background, an sRGB `[r, g, b]` triple in 0..1, as the other viewers take it. */
  setBackground(rgb: [number, number, number]): void {
    this.renderer.setClearColor(new THREE.Color().setRGB(rgb[0], rgb[1], rgb[2], THREE.SRGBColorSpace));
    this.render();
  }

  /** Frees the GPU resources and stops following the container. */
  dispose(): void {
    this.observer.disconnect();
    this.controls.removeEventListener("change", this.render);
    this.controls.dispose();
    this.clearMeshes();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  private readonly render = () => {
    this.renderer.render(this.scene, this.camera);
  };

  private resize(): void {
    const { clientWidth: width, clientHeight: height } = this.container;
    if (width === 0 || height === 0) return;
    this.renderer.setSize(width, height);
    this.perspective.aspect = width / height;
    this.perspective.updateProjectionMatrix();
    this.setOrthographicHalfHeight(this.orthographic.top);
    this.render();
  }

  private setOrthographicHalfHeight(halfHeight: number): void {
    const camera = this.orthographic;
    const halfWidth = halfHeight * this.perspective.aspect;
    camera.top = halfHeight;
    camera.bottom = -halfHeight;
    camera.left = -halfWidth;
    camera.right = halfWidth;
    camera.updateProjectionMatrix();
  }

  private clearMeshes(): void {
    for (const mesh of this.meshes) {
      this.scene.remove(mesh);
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
    this.meshes = [];
  }
}
