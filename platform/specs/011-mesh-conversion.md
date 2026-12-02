# 011 - Mesh conversion

status: implemented
sources: backend/app/services/mesh/ (service, converter, vtk_pipeline, stl, cache, models, exceptions), backend/app/routers/artifacts.py (mesh route), backend/app/services/chat.py (turn hook), backend/app/routers/conversations.py (detail and resume hook), backend/app/config.py, backend/app/config.yml, backend/README.md, docker-compose.yml (mesh-cache volume), backend/tests/test_mesh.py, backend/tests/fixtures/mesh/, backend/tests/test_conversations.py
depends-on: 010

## Purpose
The React MeshViewer renders VTP surfaces, but agents produce Exodus II and STL files. The backend
converts every mesh artifact to cached VTP timesteps plus a manifest, stamps the viewer props onto
the artifact's `json_body`, and serves the VTP files, so meshes render interactively in live turns
and in reopened conversations.

## Requirements
- PLT-REQ-011-01: Mesh enrichment MUST convert each artifact whose `render_hint` is `mesh`, that has
  a `uri` and a null `json_body`, once per artifact identity (spec 010), and MUST set the resulting
  props on every artifact dict with that identity.
- PLT-REQ-011-02: Enrichment MUST NOT raise: on any resolve or conversion failure the artifact
  keeps `json_body: null`, so the frontend shows a download instead.
- PLT-REQ-011-03: A live turn MUST enrich the response's `new_artifacts` and `artifacts` before they
  are shaped and the session catalog is written.
- PLT-REQ-011-04: Conversation detail and resume MUST enrich the catalog read from Valkey before
  shaping it.
- PLT-REQ-011-05: The props MUST be `{datasetId, baseUrl: "/api/artifacts/mesh/{datasetId}", title,
  metadata, manifest, initialTimestep: 0, initialVariable, initialColorPreset: "coolToWarm", height:
  "500px", showControls: true, allowPicking: true}`, where `title` is the artifact name (else
  `Mesh Viewer`) and `initialVariable` is the first point variable, else the first cell variable,
  else null.
- PLT-REQ-011-06: A mesh MUST be read as STL when the `uri` or `name` ends in `.stl`
  (case-insensitive) or its MIME is an STL type, and as Exodus II otherwise; the extension wins
  over a mismatched MIME.
- PLT-REQ-011-07: A converted dataset MUST be a directory holding `surface_tNNNN.vtp` per timestep,
  `manifest.json` (`version`, `num_timesteps`, `files[{index, timestep_index, time_value,
  filename}]`, `variables{point, cell}`, `array_ranges`, `bounds`) and `meta.json` (timesteps,
  time values, nodal/element/global variables, element blocks, bounds, node and element counts).
- PLT-REQ-011-08: Exodus conversion MUST include every timestep, every nodal and element variable and
  every element block, extract the outer surface with flat (cell) normals, and write ZLib-compressed
  VTP.
- PLT-REQ-011-09: STL conversion MUST produce one timestep with no variables, in the same layout as
  Exodus, with duplicate points merged and flat normals recomputed.
- PLT-REQ-011-10: The dataset id MUST be the first 16 hex digits of
  `sha256("{file_sha256}:{request_json}")`, with path fields and nulls dropped from the request
  (STL uses `{"type": "stl"}`); a dataset whose `manifest.json` exists MUST be reused without VTK.
- PLT-REQ-011-11: The cache root MUST be `PROMETHEUS_MESH_CACHE_DIR` (config `mesh-cache-dir`), else
  `<tempdir>/prometheus-mesh`, and MUST persist for the service lifetime.
- PLT-REQ-011-12: Conversion MUST run in a spawn-context process pool of `mesh_workers` processes,
  each retired after one task, and the web process MUST NOT import VTK.
- PLT-REQ-011-13: When a worker dies, the conversion MUST yield no result and the pool it ran on
  MUST be replaced, unless it was already replaced, in which case the current pool MUST be left
  alone.
- PLT-REQ-011-14: A conversion exceeding `mesh_timeout_seconds` MUST yield no result, kill the
  pool's worker processes and discard the pool.
- PLT-REQ-011-15: A cancellation caused by a pool teardown MUST degrade to no result, while a
  cancellation of the calling task MUST propagate.
- PLT-REQ-011-16: App shutdown MUST kill a live conversion pool and MUST be a no-op when none exists.
- PLT-REQ-011-17: The conversion callable and its arguments MUST be picklable.
- PLT-REQ-011-18: Source bytes downloaded for a conversion MUST be removed after it; a `file://`
  source MUST NOT be deleted.
- PLT-REQ-011-19: `GET /api/artifacts/mesh/{dataset_id}/{filename}` MUST require a session (401),
  MUST answer 400 unless both segments match `[A-Za-z0-9._-]+`, contain no `..` and resolve inside
  the cache root, MUST answer 404 when the path is not a file, and MUST serve the file as
  `application/xml`.
- PLT-REQ-011-20: `mesh-workers` and `mesh-timeout-seconds` (env `PROMETHEUS_MESH_WORKERS`,
  `PROMETHEUS_MESH_TIMEOUT_SECONDS`; defaults 2 and 120) MUST be positive integers, or the backend
  MUST fail at startup.
- PLT-REQ-011-21: An Exodus file from which the reader reads no nodes MUST be rejected as invalid
  before anything is written to the cache, and a cached dataset with no nodes MUST be treated as a
  cache miss.

## Behavior
- PLT-BEH-011-01: GIVEN a live turn whose new artifact is `mesh.exo` WHEN it completes THEN the
  artifact carries `json_body.baseUrl == "/api/artifacts/mesh/{datasetId}"`.
- PLT-BEH-011-02: GIVEN a reopened conversation whose catalog holds a mesh with `json_body: null`
  WHEN its detail is fetched THEN the mesh artifact carries the viewer props.
- PLT-BEH-011-03: GIVEN a PDF artifact, or a mesh with no `uri` WHEN enrichment runs THEN no
  conversion is attempted.
- PLT-BEH-011-04: GIVEN the same STL converted twice WHEN the second call runs THEN it returns the
  same dataset id from the cache.
- PLT-BEH-011-05: GIVEN a request for `../etc`, `a/b` or an empty segment WHEN it reaches the mesh
  route THEN the answer is 400.

## Interfaces
- `GET /api/artifacts/mesh/{dataset_id}/{filename}`: 200 `application/xml`; 400; 401; 404.
- `enrich_mesh_artifacts(response)`, `enrich_mesh_artifact_dicts(artifacts)` (in place),
  `mesh_cache_root()`, `shutdown_mesh_executor()` in `app/services/mesh/service.py`.
- Env / config: `PROMETHEUS_MESH_CACHE_DIR` / `mesh-cache-dir` (compose: volume `mesh-cache` at
  `/cache/prometheus-mesh`), `PROMETHEUS_MESH_WORKERS` / `mesh-workers`,
  `PROMETHEUS_MESH_TIMEOUT_SECONDS` / `mesh-timeout-seconds`.
- Cache layout: `{root}/{dataset_id}/{surface_tNNNN.vtp, manifest.json, meta.json}`.

## Constraints
- `mesh_workers` applies per web worker: peak VTK children is `BACKEND_WORKERS x mesh_workers`.
- A timeout kills every worker of the pool, so it can also abort a concurrent conversion.
- The dataset id is a content hash, so the VTP route is session-independent.

## Out of scope / Non-goals
- Resolving the mesh URI (010), the content route for the original file (010), the MeshViewer (019).
- On-demand conversion: open PRs #522 (`GET .../artifacts/{aid}/mesh`, `mesh_url`, source index),
  #523 (lazy viewer fetch) and #524 (no conversion on turns and resume) are not on devel.

## Open questions
- Conversion blocks the turn and the resume response; meshes within one call convert one at a
  time, and each resume re-downloads and re-hashes every mesh, since the enriched `json_body` is
  never written back to the Valkey catalog. #522 to #524 address this.
- Any signed-in user can fetch any cached dataset by id; no ownership check applies.
- The cache is never evicted.
- Dead paths: `inspect_exodus`, `ConversionError` and `UnsupportedFeatureError` have no callers, and
  `ConvertRequest.representation`, `blocks`, `variables`, `decimate` and stride modes are never set
  by the service (`representation` is not read by the pipeline at all).
- Module docstrings say the offline test suite has no VTK, but `vtk` is a backend dependency and
  `test_viewer_samples.py` imports it unconditionally.
- No test yet: PLT-REQ-011-03, PLT-REQ-011-08, PLT-REQ-011-12, PLT-REQ-011-18, PLT-REQ-011-20,
  PLT-BEH-011-01. The Exodus branch of PLT-REQ-011-07 and PLT-REQ-011-10 is tested only for the
  manifest, the first timestep file and cache reuse (`tests/fixtures/mesh/square.e`), not for
  `meta.json` or the id formula.
