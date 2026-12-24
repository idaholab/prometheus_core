# 010 - Artifacts: catalog, metadata shaping and content

status: implemented
sources: backend/app/services/artifacts.py, backend/app/routers/artifacts.py (content route), backend/app/uri_resolver.py, backend/app/conversation_state.py (get_artifacts), backend/app/contract.py (ArtifactMeta, RenderHint, ArtifactDisplay, Citation), backend/CONTRACT.md, backend/scripts/export_viewer_samples.py, frontend/e2e/samples/, docker-compose.yml, .env.example, backend/tests/test_artifacts.py, backend/tests/test_contract_matrix.py, backend/tests/test_viewer_samples.py
depends-on: 005, 006, 008

## Purpose
Agents register artifacts in a per-conversation catalog in Valkey. The backend reads that catalog,
shapes each entry into the `ArtifactMeta` wire object with a `render_hint` (how to render it) and a
`display` (where to show it), and serves the artifact's bytes to the browser, resolving
`deeplynx://`, `file://` and `http(s)://` URIs server-side.

## Requirements
- PLT-REQ-010-01: The backend MUST read a conversation's catalog from the Valkey hash
  `artifacts:conv:{conversation_id}:by_id` (values are JSON `ArtifactReference` dicts written by
  the SDK's `ArtifactRegistry`), MUST skip values that are not valid JSON objects, and MUST return
  an empty list when Valkey is unavailable or the read fails.
- PLT-REQ-010-02: Every service that can register artifacts MUST run with
  `ARTIFACT_REGISTRY_TTL_SECONDS=0`, so catalogs never expire while their conversations exist.
- PLT-REQ-010-03: An artifact's identity MUST be its `artifact_id`, else its `id`; an artifact with
  neither MUST get a deterministic synthetic id `art-<16 hex>` derived from its `uri`, `name`,
  `json_type` and `json_body`, so distinct id-less artifacts do not collide. The display name alone
  MUST never identify an artifact.
- PLT-REQ-010-04: Shaping MUST drop non-dict entries and conversation-transcript records
  (`metadata.kind == "conversation_message"` or `name == "conversation_message"`).
- PLT-REQ-010-05: `render_hint` MUST be decided by the first match in this order: `json_type`
  (`prometheus.thermal_analysis.result.v1` gives `thermal`), a specific `mime_type`, `tags`, the
  file name or extension of `uri` then `name`, a generic download MIME (octet-stream, zip, gzip,
  STEP, notebook) giving `file`, a non-null `json_body` giving `json`; otherwise `unknown`.
- PLT-REQ-010-06: MIME matching MUST ignore parameters and case, and extension matching MUST be
  case-insensitive.
- PLT-REQ-010-07: A `text/plain` or `text/markdown` artifact MUST be `report`, unless its file name
  routes to `code` or `table`; the generic `.txt` / `.log` extensions MUST NOT override such a MIME.
- PLT-REQ-010-08: Every value of the `RenderHint` literal MUST be reachable by the classifier, and
  `backend/CONTRACT.md` MUST list the same values.
- PLT-REQ-010-09: `display` MUST be `panel` when `metadata.display` is `panel` (trimmed,
  case-insensitive) and `inline` for any other or missing value; `display` MUST NOT affect
  `render_hint`.
- PLT-REQ-010-10: `citation` MUST be set from `metadata.source` / `section` / `page` (each coerced
  to a string) when at least one is present, and MUST be null otherwise.
- PLT-REQ-010-11: Artifacts with `metadata.source == "user-upload"` MUST stay in the catalog but
  MUST NOT be returned for rendering.
- PLT-REQ-010-12: `GET /api/artifacts/{artifact_id}/content` MUST require a session (401 without
  one) and MUST look the id up, by the identity of PLT-REQ-010-03, only in the caller's session
  catalog; a miss MUST be 404.
- PLT-REQ-010-13: For an artifact with a `uri`, the content route MUST resolve it to a local file
  and stream it, with media type `mime_type`, else a guess from the name, else
  `application/octet-stream`; when resolution fails it MUST answer 502.
- PLT-REQ-010-14: For an artifact without a `uri`, the content route MUST serve a `json_body` as
  indented `application/json`, else `text_body` (even when empty, as a zero-byte 200), else the
  first non-empty `content` / `text` / `description`; with nothing to serve it MUST answer 404.
- PLT-REQ-010-15: Inline text MUST get a download extension from its MIME (`.md` for markdown, the
  code or table extension for code and table MIMEs, else `.txt`), appended only when the name has
  no suffix.
- PLT-REQ-010-16: `Content-Disposition` MUST be `attachment` for `file` and `unknown` hints and
  `inline` otherwise, and MUST carry a sanitized ASCII `filename` (no quotes, backslashes or
  control characters) plus an RFC 5987 `filename*`.
- PLT-REQ-010-17: Bytes downloaded to serve one request MUST go to a per-request scratch directory
  that is removed after the response is sent; a `file://` source MUST NOT be deleted.
- PLT-REQ-010-18: The URI resolver MUST map `file://` to the local path, download `http(s)://` with
  a 60 s timeout, and download `deeplynx://.../items/{item_id}` by `metadata.deeplynx_file_id`, else
  the item's `properties.file_id`; any other scheme, missing DeepLynx credentials or a failed
  download MUST yield no file.
- PLT-REQ-010-19: `scripts/export_viewer_samples.py` MUST write `part.stl`, `model.ifc` and
  `mesh/{surface_t0000.vtp, manifest.json, meta.json, json_body.json}` to `frontend/e2e/samples/`
  using the backend's own mesh conversion, and the committed files MUST equal its output (byte for
  byte, except the VTP, compared by points, cells and cell normals).
- PLT-REQ-010-20: The sample IFC model MUST name no person, organization or owner history, MUST
  have exactly one `IFCPROJECT` named `Viewer sample project`, and MUST hold an element of each
  IFC viewer category (wall, slab, column, beam, door, window, pump, pipe segment).

## Behavior
- PLT-BEH-010-01: GIVEN an artifact tagged `data` with MIME `application/pdf` WHEN shaped THEN its
  `render_hint` is `pdf` (a specific MIME beats a tag).
- PLT-BEH-010-02: GIVEN an artifact tagged `exodus` with MIME `application/octet-stream` WHEN shaped
  THEN its `render_hint` is `mesh` (a tag beats a generic MIME).
- PLT-BEH-010-03: GIVEN a `text/plain` artifact named `artifact.txt` WHEN shaped THEN it is
  `report`; named `solver.py` or `CMakeLists.txt` it is `code`; named `results.csv` it is `table`.
- PLT-BEH-010-04: GIVEN an id-less inline artifact in the session catalog WHEN the browser fetches
  the content of the id it was shaped with THEN the route returns its `json_body`.
- PLT-BEH-010-05: GIVEN a `deeplynx://` artifact whose download fails WHEN its content is requested
  THEN the route answers 502 and leaves no scratch directory behind.
- PLT-BEH-010-06: GIVEN an artifact named `ev"il\nname` with a `json_body` WHEN its content is
  requested THEN the header holds `filename="evilname.json"` and no CR or LF.

## Interfaces
- `GET /api/artifacts/{artifact_id}/content`: 200 bytes; 401; 404 (not in the session catalog, or
  nothing to serve); 502 (URI not resolvable).
- `ArtifactMeta` (`app/contract.py`): `artifact_id`, `name`, `mime_type`, `json_type`,
  `description`, `uri`, `tags`, `json_body`, `render_hint`, `citation{source,section,page}`,
  `producer_agent_id`, `created_at`, `display`.
- `RenderHint`: `pdf | image | json | ifc | mesh | mermaid | thermal | report | code | table |
  reference | file | unknown`. `ArtifactDisplay`: `inline | panel`.
- Valkey (read only): `artifacts:conv:{conversation_id}:by_id`. Env: `ARTIFACT_REGISTRY_TTL_SECONDS`.
- `uv run python scripts/export_viewer_samples.py` (from `backend/`).

## Constraints
- The backend never writes the conversation catalog; agents do. The content route reads the
  session's copy (`session:{sid}.artifacts`), which turns (006) and resume (008) seed.
- The classifier tables are copied, not imported, from the frontend plugin rules.

## Out of scope / Non-goals
- Mesh enrichment of `json_body` and the VTP route (011). Frontend viewers and dedupe (019).
- Writing catalogs (SDK `ArtifactRegistry`). Deleting catalogs with conversations (#525).

## Open questions
- The content route is session-scoped: two tabs on different conversations share one catalog, so
  the first tab's artifacts 404. Open PR #521 (not on devel) adds a conversation-scoped
  `GET /api/conversations/{cid}/artifacts/{aid}/content` and `ArtifactMeta.content_url` as the fix.
- The 502 detail echoes the artifact URI to the browser (#521 removes that).
- `openapi.json` documents only 200/401/422 for the content route, not its 404 and 502.
- The resolver fetches any `http(s)://` or `file://` URI an agent registers, and names the
  downloaded file after the artifact `name` without stripping path separators; nothing restricts
  hosts or paths. The `uri_resolver` docstring still says "frontend container".
- Catalogs written before the TTL change (PR #519) keep their 7-day expiry until `PERSIST`ed.
- The `test_artifacts.py` section header says the precedence is json_type, tags, mime, extension;
  the code (and PLT-REQ-010-05) put a specific MIME before tags.
- CONTRACT.md claims a test keeps it in lockstep with `RenderHint`; the test checks reachability only.
- No test yet: PLT-REQ-010-01, PLT-REQ-010-17, PLT-REQ-010-18 (http and deeplynx branches),
  PLT-BEH-010-05 (cleanup part). The media-type guess of PLT-REQ-010-13 is also untested.
