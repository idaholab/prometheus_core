# backend wire contract (v1)

Human-readable spec for the standalone FastAPI backend's JSON/SSE API. The
authoritative machine definition is [`app/contract.py`](app/contract.py); this
document explains it and gives a JSON example per payload.

This **supersedes** the Chainlit-flavored
[`frontend/AGENT-CONTRACT.md`](../frontend/AGENT-CONTRACT.md) for the
new API. That document described how agents emit Chainlit `step.elements`; the new
frontend consumes the normalized shapes below instead — the backend does the
element/artifact classification and hands the frontend `render_hint`s.

## Principles

- **Own the contract.** These shapes mirror `prometheus_api`'s `ConversationRequest` /
  `ConversationResponse` but are defined independently. Normalization happens at the
  service boundary (task 04); base-image types never reach the wire.
- **`render_hint`, not raw dispatch.** The backend classifies each artifact and emits a
  `render_hint` so a thin frontend routes to the right viewer without re-implementing
  MIME / `json_type` / extension dispatch. Raw `mime_type` / `json_type` / `tags` ride
  along so the frontend can override.
- **Session-carried `conversation_id`.** The `conversation_id` lives in server-side
  session state (keyed by the auth JWT's session id), never in a request body.

## Status values

`ChatStatus` mirrors `prometheus_api.ConversationStatus`:

| status | meaning | key fields |
|---|---|---|
| `needs_info` | follow-up questions for the user | `followup_questions`, `artifacts` (outputs produced before the turn paused) |
| `plan_ready` | plan awaiting approval | `plan`, `auto_approve` |
| `executing` | plan execution in progress | `message` |
| `completed` | multi-step plan finished | `report`, `artifacts`, `recommended_materials`, `follow_up_suggestions` |
| `answer` | direct single-agent answer | `response_text`, `artifacts` |
| `recommendation` | direct recommendation | `response_text`, `recommended_materials` |
| `backgrounded` | turn detached to a task | `task_id` |
| `error` | request failed | `message` |

`uploads` can appear on any status. See "Upload status" below for when it is set.

---

## `POST /api/sessions` → `SessionResponse`

Explicit session creation (not implicit-on-first-message). Returns the new
`conversation_id` and the chat-profile content.

Optional body: `{ "profile": "Beginner Chat", "bind_seq": 1759060000123 }`.
`bind_seq` orders session rebinds (this and `/resume`) by when the user clicked
rather than by when the request finished: the server applies a rebind only if its
`bind_seq` is greater than the last one applied to the session. The frontend sends
a strictly increasing, `Date.now()`-based value. Omitted → always applied. A
superseded create still returns `200` with a fresh `conversation_id`, but the
session stays where the newer rebind put it, so that id is not bound. A client that
has sent a newer rebind must discard the response.

```json
{
  "conversation_id": "c-8f2a…",
  "chat_intro": "Welcome to the Prometheus Platform.",
  "chat_suggestion_title": "What would you like to do today?",
  "workflow_suggestions": ["Design a nuclear system", "Run FTL Safety Analysis"],
  "auto_approve_steps": false
}
```

## `GET /api/config` → `ConfigResponse`

Static, non-session settings (no `conversation_id`). The examples show a deployment
that sets suggestion cards. The shipped `config.yml` sets none, so
`workflow_suggestions` is `[]` and `chat_suggestion_title` is `""` unless a deployment
sets them, and the welcome screen then shows no cards (PPLT-640).

```json
{
  "chat_intro": "Welcome to the Prometheus Platform.",
  "chat_suggestion_title": "What would you like to do today?",
  "workflow_suggestions": ["Design a nuclear system"],
  "auto_approve_steps": false,
  "max_upload_bytes": 104857600
}
```

## `POST /api/uploads` → `UploadDescriptor`

Multipart upload; staged toward DeepLynx (task 06). The returned descriptor is
echoed back in the next `ChatMessageRequest.upload_ids`.

```json
{ "upload_id": "u-1a2b", "name": "part.stl", "mime_type": "model/stl", "size_bytes": 40213 }
```

## `POST /api/chat/messages`

### Request — `ChatMessageRequest`

Mirrors the args `A2AClient.send()` accepts. `conversation_id` is **not** here.

```json
{
  "query": "Perform a thermal analysis of SS316 at 400C",
  "followup_answers": null,
  "plan_approved": false,
  "plan_rejected": false,
  "workflow_id": null,
  "workflow_inputs": null,
  "selection_source": null,
  "upload_ids": [
    { "upload_id": "u-1a2b", "name": "part.stl", "mime_type": "model/stl", "size_bytes": 40213 }
  ]
}
```

`turn_id` (optional, `^[A-Za-z0-9-]{8,64}$`) names the turn; the client makes a fresh
UUID per send. The response, the turn's `status` events, its `turn_done` event and
`GET /api/chat/turns/{turn_id}` all carry it. Without it the server mints one. A
`turn_id` this session already used gets `409` and does not run the agent again.

**Delivery.** A finished turn reaches the client two ways with the same body: the POST
reply and a `turn_done` event on `/api/events`. The client settles the turn on whichever
arrives first and ignores the other, so a proxy that drops a long-held POST doesn't
leave the page waiting. If the event stream was down too, the client reads
`GET /api/chat/turns/{turn_id}` once when the stream reconnects, or when the POST fails at
the network level, with a gateway `502`/`503`/`504`, or with `409` for a turn id already
sent. Nothing polls.

A follow-up submission reuses the same endpoint with `followup_answers` populated
(keys are `FormField.id`s):

```json
{ "query": "Perform a thermal analysis of SS316", "followup_answers": { "temp_c": 400 } }
```

A workflow run with its inputs sends `workflow_id` and `workflow_inputs`. The keys are the
`WorkflowInputField.id`s of `GET /api/workflows/{workflow_id}`:

```json
{ "query": "", "workflow_id": "comprehensive_material_analysis",
  "workflow_inputs": { "material_id": "SS316", "context.temperature_c": 300 } }
```

The backend sends `workflow_inputs` to the client-agent as its `followup_answers`, so the run
starts with these values. A `workflow_id` counts as content, so `query` can be empty.

A workflow attached to a message in the chat composer sends `selection_source: "composer"` with
the message as `query`. The backend passes it to the client-agent, whose model fills the
workflow's inputs from the message, as for a workflow slash command's free-text args:

```json
{ "query": "Comprehensive analysis of SS316 at 350 °C",
  "workflow_id": "comprehensive_material_analysis", "selection_source": "composer" }
```

The client-agent matches each `workflow_inputs` key to a declared input, required or
optional, by its full path or by its leaf key (`temperature_c` for `context.temperature_c`). A
nested object, for example `{"context": {"temperature_c": 300}}`, matches like its dotted form. The
client-agent coerces each value by the field's type, as it coerces a follow-up answer. A value
that does not parse, for example `"ten"` for a `number` field, is discarded. For a `number` or
`integer` field, a boolean, a non-finite value (`"nan"`, `"Infinity"`) and, for `integer`, a
value with a fraction (`8760.5`) do not parse; a whole float such as `8760.0` becomes `8760`.
Follow-up answers obey the same rule. A discarded required input is
missing, so the follow-up form asks for it again. A discarded optional input is dropped, and the
form does not ask for it.

| Request | Result |
|---|---|
| `workflow_id` and every required input | No follow-up form: `plan_ready` when the workflow has `requires_approval`, else the run's result. |
| `workflow_id` and some required inputs | `needs_info`; `followup_questions` holds only the missing required inputs. |
| `workflow_id` and no `workflow_inputs` (or `workflow_inputs: {}`), with any `query`, empty included, and no `selection_source` | `needs_info` for every required input. A workflow with no required input runs, as in the first row. |
| `workflow_id`, `selection_source: "composer"` and a non-blank `query` | The model calls the workflow with the inputs it reads from `query`. `needs_info` asks for the required inputs it leaves out. With an empty or blank `query`, the result is that of `workflow_id` with no `workflow_inputs` and no `selection_source`. With uploads and an empty `query`, the same: the backend doesn't put its default upload query (`Please process the uploaded file(s).`) in, so it isn't read as the workflow's inputs. |
| A `selection_source` other than `"composer"` | `422`, FastAPI's validation error. |
| A value that does not parse as its field type | A required input counts as missing: `needs_info` asks for it again, as for a follow-up answer, and its `help` starts with the reason (`The value you sent isn't a number.`, or `isn't a whole number.` for an `integer`). An optional input is dropped and not asked for. |
| `workflow_id`, `workflow_inputs`, and a `query` that is a workflow slash command with free-text args | The slash command's workflow runs, also when it differs from `workflow_id`. The values fill that workflow's call, and the model fills only the inputs that the values leave out. Without `workflow_id`, the backend answers the `422` below. |
| `workflow_inputs` without `workflow_id` | `422` with `{"detail": "workflow_inputs needs a workflow_id."}` |
| `workflow_inputs` and `followup_answers` together | `422` with `{"detail": "Send workflow_inputs or followup_answers, not both."}` |
| `workflow_inputs` and `plan_approved` or `plan_rejected` | `422` with `{"detail": "Send workflow_inputs without a plan decision."}` |
| `workflow_inputs` over 64 KiB as JSON | `422` with `{"detail": "workflow_inputs is over 64 KiB as JSON."}` |
| Empty `query`, and no `followup_answers`, `workflow_id`, `workflow_inputs`, plan decision or uploads | `422` with `{"detail": "Request must include a query, followup_answers, workflow_id, workflow_inputs, a plan decision, or uploads."}` |

The four `workflow_inputs` `422` checks apply to any `workflow_inputs` that is not `null`,
`{}` included. They run before the turn starts, so the agent is not called.

Plan approval / rejection:

```json
{ "query": "", "plan_approved": true }
```

### Response — `ChatMessageResponse`

One model covers every `status`; only the status-relevant fields are populated.

**`needs_info`** — `followup_questions` is a list of normalized `FormField`s. `artifacts`
(omitted when empty) holds outputs the turn produced before it paused at the form, shaped
as in `completed`:

```json
{
  "turn_id": "turn-01",
  "status": "needs_info",
  "message": "Additional information needed",
  "followup_questions": [
    {
      "id": "temp_c",
      "label": "Operating temperature?",
      "input_type": "number",
      "required": true,
      "options": null,
      "default": null,
      "help": "Degrees Celsius",
      "placeholder": null,
      "rows": null,
      "min": 0,
      "max": 1000,
      "step": null
    },
    {
      "id": "material",
      "label": "Material?",
      "input_type": "select",
      "required": true,
      "options": [
        { "label": "SS316", "value": "SS316" },
        { "label": "SS347", "value": "ss347" }
      ]
    }
  ],
  "artifacts": [
    {
      "artifact_id": "art-7",
      "name": "criterion_status.png",
      "mime_type": "image/png",
      "description": "Criterion status chart",
      "tags": [],
      "render_hint": "image"
    }
  ]
}
```

**`plan_ready`** — `auto_approve` tells the frontend whether to show approve/reject buttons:

```json
{
  "turn_id": "turn-02",
  "status": "plan_ready",
  "message": "Here's my plan",
  "plan": { "steps": [{ "agent": "thermal-agent", "description": "…" }] },
  "auto_approve": false
}
```

`plan` is relayed from the client-agent unchanged. Its `steps` are the stable
part: every client can list them. The orchestrator's task plan
(`docs/design/orchestrator-task-plan.md`) has `"kind": "task_plan"`, `steps` as
strings, and a `task_plan` with the structure for a richer view (`previous_titles`
maps a removed or retitled task's id to its approved title); a client that
doesn't know it lists `steps`:

```json
{
  "kind": "task_plan",
  "intent": "A PNG with the word",
  "steps": ["Create the SVG", "Convert it to PNG (after 1)"],
  "task_plan": {
    "goal": "A PNG with the word",
    "version": 0,
    "tasks": [
      { "id": "1", "title": "Create the SVG", "status": "pending", "depends_on": [] },
      { "id": "2", "title": "Convert it to PNG", "status": "pending", "depends_on": ["1"] }
    ],
    "changes": { "added": [], "removed": [], "skipped": [], "retitled": [], "restored": [] },
    "previous_titles": {}
  }
}
```

**`executing`**:

```json
{ "turn_id": "turn-03", "status": "executing", "message": "Running step 2 of 4…" }
```

**`completed`** — report + artifacts (each with a `render_hint`) + suggestions:

```json
{
  "turn_id": "turn-04",
  "status": "completed",
  "report": "## Thermal Analysis\nSS316 at 400°C …",
  "artifacts": [
    {
      "artifact_id": "art-9",
      "name": "temperature_field.e",
      "mime_type": "application/x-exodus",
      "json_type": null,
      "description": "Steady-state temperature field",
      "uri": "deeplynx://…",
      "content_url": "/api/conversations/c-8f2a…/artifacts/art-9/content",
      "mesh_url": "/api/conversations/c-8f2a…/artifacts/art-9/mesh",
      "tags": ["mesh", "thermal"],
      "json_body": null,
      "render_hint": "mesh",
      "producer_agent_id": "thermal-agent",
      "created_at": "2026-08-10T12:00:00Z"
    }
  ],
  "recommended_materials": ["SS316", "SS347"],
  "follow_up_suggestions": ["Compare against SS347", "Export the mesh"]
}
```

**`answer`**:

```json
{ "turn_id": "turn-05", "status": "answer", "response_text": "The yield strength is …", "artifacts": null }
```

**`recommendation`**:

```json
{ "turn_id": "turn-06", "status": "recommendation", "response_text": "Use SS347 because …", "recommended_materials": ["SS347"] }
```

**`backgrounded`** — the server registers `task_id` as awaited; progress arrives on the SSE stream:

```json
{ "turn_id": "turn-07", "status": "backgrounded", "task_id": "bg-42", "message": "This is running in the background." }
```

**`error`**:

```json
{ "turn_id": "turn-08", "status": "error", "message": "The thermal agent is unavailable." }
```

### Upload status — `UploadStatus`

`uploads` is set on every status that the client-agent answers when the turn carried
files (`upload_ids`). It holds one `UploadStatus` per attached file, saved or not, in
the order the user attached them. It is `null` in these cases:

- The turn carried no files.
- The turn is a supported slash command. The client-agent answers it before it
  handles the files.
- The client-agent rejects the turn because the user does not own the conversation.
  It answers `error` before it handles the files.
- The client-agent drops every file of the turn as an invalid payload.
- The status is the `error` that the backend makes itself when the client-agent call
  fails. The client then cannot tell which files were saved. The web client shows
  each upload line of that turn as "status unknown", not "not saved".

The records come from the client-agent's `message_metadata.uploads`; the
backend drops a malformed record (one with no `name` or no `saved`).

| field | type | meaning |
|---|---|---|
| `name` | string | the file name the user attached |
| `mime_type` | string, default `""` | the MIME type of the upload |
| `size_bytes` | integer or `null` | the size of the file |
| `saved` | boolean | `true` when DeepLynx saved the file |
| `artifact_id` | string or `null` | the Prometheus artifact id; set only when `saved` |
| `artifact` | `ArtifactMeta` or `null` | the shaped catalog entry of `artifact_id`, for the thumbnail and the viewer |

A saved record whose id the catalog does not hold keeps `artifact: null` and still
reports `saved: true`. Uploads never appear in `artifacts`: an upload renders only on
its user turn, never as a response artifact (see the Artifact Contract).

```json
{
  "turn_id": "turn-09",
  "status": "answer",
  "response_text": "I've got the screenshot, photo.png, and it's saved.",
  "artifacts": null,
  "uploads": [
    {
      "name": "photo.png",
      "mime_type": "image/png",
      "size_bytes": 2048,
      "saved": true,
      "artifact_id": "up-1",
      "artifact": {
        "artifact_id": "up-1",
        "name": "photo.png",
        "mime_type": "image/png",
        "description": "",
        "tags": ["user-upload"],
        "render_hint": "image"
      }
    },
    { "name": "notes.txt", "mime_type": "text/plain", "size_bytes": 12, "saved": false, "artifact_id": null, "artifact": null }
  ]
}
```

### Artifact `render_hint` values

This table is the authoritative enum, mirroring the `RenderHint` `Literal` in
[`app/contract.py`](app/contract.py) exactly (a contract test asserts they stay in
lockstep). Note two folds: SVG (`image/svg+xml`) classifies as `image`, and the
`data` tag folds into `json` — there is **no** separate `svg` or `data` hint. CSV/TSV
(`text/csv`, `text/tab-separated-values`) classifies as `table`, **not** `json` or `file`.

| `render_hint` | viewer | typical source |
|---|---|---|
| `pdf` | PDF viewer | `application/pdf` |
| `image` | image | `image/png`, `image/jpeg`, `image/svg+xml` (SVG folds in), … |
| `json` | CollapsibleJson | `application/json`, inline `json_body` (CSV/TSV → `table`, not JSON) |
| `ifc` | IFCViewer | `model/ifc`, `.ifc` |
| `cad` | CadViewer (three.js, OpenCascade wasm in the browser) | STEP (`model/step`, `application/step`, `application/x-step`), IGES (`model/iges`, `application/iges`), BREP (`model/x-brep`). The names `.stp`/`.step`, `.igs`/`.iges` and `.brep`/`.brp` decide only when the MIME type is absent, `application/octet-stream`, `binary/octet-stream` or `text/plain`/`text/markdown`; any other declared MIME type keeps its own hint, and tags never select `cad`. STEP-XML and zipped STEP (`model/step+xml`, `model/step+zip`, `application/step+xml`, `application/step+zip`) stay `file` |
| `mesh` | MeshViewer | Exodus (`application/x-exodus`, `.exo`/`.e`), STL |
| `mermaid` | MermaidViewer | `text/x-mermaid` |
| `thermal` | ThermalAnalysisViewer | `json_type == prometheus.thermal_analysis.result.v1` |
| `report` | markdown (rendered inline) | `text/markdown`, `text/plain`, `.md` |
| `html` | HtmlViewer (sandboxed frame, scripts off) | `text/html`, `application/xhtml+xml` (MIME parameters such as `; charset=utf-8` are ignored), `.html`/`.htm`. The name decides only when the MIME type does not: a `.html`/`.htm` name with `text/plain` or `text/markdown` stays `report`, while one with no MIME, `application/octet-stream` or an unrecognized MIME is `html`. An inline `text_body` page downloads as `.html`. The content routes serve it under a sandbox CSP (see below) |
| `code` | source text, syntax-highlighted (rendered inline, not Markdown) | YAML (`application/yaml`, `application/x-yaml`, `text/yaml`, `text/x-yaml`, `.yaml`/`.yml`); MOOSE input (`.i` or the vendor `text/x-moose` MIME); and source/config files by MIME or extension: Python, TOML, INI/`.cfg`/`.conf`, XML (`.xml`/`.xsd`/`.xdmf`), C/C++, Fortran, CMake, Makefile, shell, Dockerfile, SQL, JavaScript/TypeScript, diff/patch, `.jsonc`. Whole file names `Dockerfile`, `Containerfile`, `Makefile`, `GNUmakefile`, `CMakeLists.txt` also route here. A source name or extension wins over `text/plain`/`text/markdown` (which would otherwise be `report`), except the generic `.txt`/`.log` names: those reach `code` only when the MIME type does not decide (no MIME, or a generic or unrecognized one), so default-named text replies (`artifact.txt`) stay `report`. `application/json` / `.json` stay `json`. |
| `table` | sortable table with a raw-text toggle (first 1000 rows shown; the full file via download) | `text/csv`, `application/csv`, `text/tab-separated-values`, `.csv`/`.tsv` (also wins over `report` when `text/plain` or `text/markdown` is paired with a `.csv`/`.tsv` name; the MIME wins over a `data` tag) |
| `reference` | citation card | `reference`/`citation` tag; source/section/page in `citation` |
| `file` | download | `application/octet-stream`, zip/gzip, STEP-XML and zipped STEP |
| `unknown` | download fallback | anything unclassified |

The classifier lives in `classify_render_hint` / `to_artifact_meta`
(`app/services/artifacts.py`); the frontend may override using the raw
`mime_type` / `json_type` / `tags` fields.

### Artifact `display`

`ArtifactMeta.display` says *where* the frontend shows an artifact; `render_hint`
still says *how*. It mirrors the `ArtifactDisplay` `Literal` in `app/contract.py`.

| `display` | where it appears |
|---|---|
| `inline` (default) | in the assistant message body, and in the side artifact panel |
| `panel` | only in the side artifact panel; a newly arrived one opens there |

The producing agent chooses it with `metadata.display` on the artifact
(`to_artifact_meta` reads it); a missing or unrecognized value is `inline`, so
an agent that never sets it renders exactly as before. Use `panel` for large
results the reply only names, such as a generated input file or a run archive.

For `reference` artifacts, `ArtifactMeta.citation` carries `{source, section, page}`
(lifted from the raw artifact `metadata`) so the frontend can render a citation card:

```json
{
  "artifact_id": "ref-3",
  "name": "ASME BPVC II-D",
  "description": "Allowable stress table",
  "uri": "https://…",
  "tags": ["reference"],
  "render_hint": "reference",
  "citation": { "source": "ASME BPVC", "section": "II-D", "page": "42" }
}
```

---

## `GET /api/chat/turns/{turn_id}` → `TurnStateResponse`

A turn's state, scoped to the caller's session: `404` for a turn this session never
started, one that expired (a finished turn's result is kept for an hour), one whose
worker stopped mid-turn, or another session's. A running turn's state is a 60 s lease that
its worker renews every 20 s, so a turn whose worker died reads `404` within a minute.

```json
{ "turn_id": "7f9c2b1e-…", "state": "running", "response": null }
{ "turn_id": "7f9c2b1e-…", "state": "done", "response": { "turn_id": "7f9c2b1e-…", "status": "answer", "response_text": "…" } }
```

Read it once when the client lost track of a turn (see **Delivery** above). If it says
`running`, or the read itself fails, read it again after the lease (60 s): a live turn
still answers `running` and its `turn_done` is still coming; a turn whose worker died now
answers `404`. The web client does this at most twice per turn. Don't poll it: `turn_done`
is the normal path.

While the turn's POST is still in flight, `404` can also mean "not started yet": the POST
validates the request before the turn starts. A client that reads `404` then waits for the
POST reply rather than ending the turn.

---

## `GET /api/events` — Server-Sent Events

Per-session SSE stream (task 05). Session is identified by the auth JWT. Each JSON
event is a discriminated union on `type`; a heartbeat is a bare SSE **comment**
line (`: ping`), not a JSON event.

The `event:` name is the JSON `type`, so the browser can
`addEventListener("status" | "task_progress" | "task_done" | "turn_done" | "approval_requested" | "approval_resolved", …)`.

**`status`** — progress for the in-flight turn. `history` is the accumulated,
consecutive-duplicate-suppressed list of status lines for this turn (drives the running
step list); `message` is the latest line:

```
event: status
data: {"type":"status","turn_id":"turn-04","message":"Invoking thermal-agent…","history":["Understanding query","Planning","Invoking thermal-agent…"]}
```

**`task_progress`** — progress for a detached (backgrounded) task:

```
event: task_progress
data: {"type":"task_progress","task_id":"bg-42","message":"Step 3 of 5…"}
```

**`task_done`** — terminal event for a detached task. `completed` carries the mapped
final response in `response`; non-completed terminal states (failed/canceled/rejected)
carry a human-readable `message` and a null `response`:

```
event: task_done
data: {"type":"task_done","task_id":"bg-42","state":"completed","response":{"turn_id":"bg-42","status":"completed","report":"…"}}
data: {"type":"task_done","task_id":"bg-43","state":"failed","message":"Background task ended (failed).","response":null}
```

**`turn_done`** — a chat turn finished. `response` is the same `ChatMessageResponse` its
POST returned (including an `error` one). Sent to every stream of the session; a client
acts only on the `turn_id` it is waiting for:

```
event: turn_done
data: {"type":"turn_done","turn_id":"7f9c2b1e-…","response":{"turn_id":"7f9c2b1e-…","status":"answer","response_text":"…"}}
```

**`approval_requested`** — a running agent asks the user to Accept or Decline. `interaction`
is the full record (see [Interactions](#interactions)). Unlike the events above it goes to
**every session of the user**, not only the turn's session, and it is re-sent right after
`: connected` for every request still pending, so a reloaded tab or a second device gets
its cards back. The same request can arrive more than once (by fan-out and by that
re-send), so key each card by `interaction.id`:

```
event: approval_requested
data: {"type":"approval_requested","interaction":{"id":"ia_7f3c…","kind":"approval","conversation_id":"c-1","task_id":"t-9","turn_id":null,"agent":"thermal-agent","skill":"run_transient","message":"Delete **3 volumes**?","state":"pending","created_at":"2026-11-10T22:06:00Z","expires_at":"2026-11-10T22:21:00Z","resolved_at":null,"resolved_by":null}}
```

**`approval_resolved`** — the request left `pending`. Also sent to every session of the user.
`state` is `accepted` | `declined` | `expired` | `cancelled`; `resolved_by` is `user` |
`timeout` | `agent` (the agent cancelled) | `system` (the agent's stream ended):

```
event: approval_resolved
data: {"type":"approval_resolved","interaction_id":"ia_7f3c…","state":"accepted","resolved_by":"user"}
```

**heartbeat** (comment line, ignored by JSON parsers):

```
: ping
```

**Failure and close.** The server subscribes to Valkey before it commits the response:

- If that subscribe fails, the route answers `503` with no stream. `EventSource` treats a
  non-2xx answer as final: `readyState` becomes `CLOSED` and the browser does not retry.
- If the Valkey relay for the session dies after the `200`, the server ends the stream
  cleanly. `EventSource` then reconnects by itself, and the new request subscribes again.

---

## Interactions

Questions a running agent asks the user mid-task (`docs/design/user-approval.md`). The only
kind is `approval`: a markdown `message` and two answers, Accept and Decline. A request
nobody answers by `expires_at` auto-declines (`state: expired`).

`Interaction`:

| Field | Type | Notes |
| --- | --- | --- |
| `id` | string | `ia_…` |
| `kind` | `"approval"` | |
| `conversation_id`, `task_id` | string | `task_id` is the specialist's A2A task |
| `turn_id` | string \| null | The turn the request belongs to, when known |
| `agent`, `skill` | string | Who is asking |
| `message` | string | Markdown, at most 16 KiB. Render without raw HTML. |
| `state` | `pending` \| `accepted` \| `declined` \| `expired` \| `cancelled` | |
| `created_at`, `expires_at`, `resolved_at` | ISO-8601 UTC string | `resolved_at` is null while pending |
| `resolved_by` | `user` \| `timeout` \| `agent` \| `system` \| null | null while pending; `agent` when the agent cancelled, `system` when the agent's stream ended |

### `GET /api/interactions?state=pending` → `Interaction[]`

The caller's pending requests, oldest first. Expired requests are left out. For page
load; the event stream re-sends the same set on every connect.

```json
[{"id":"ia_7f3c…","kind":"approval","conversation_id":"c-1","task_id":"t-9","turn_id":null,"agent":"thermal-agent","skill":"run_transient","message":"Delete **3 volumes**?","state":"pending","created_at":"2026-11-10T22:06:00Z","expires_at":"2026-11-10T22:21:00Z","resolved_at":null,"resolved_by":null}]
```

### `POST /api/interactions/{id}` → `Interaction`

Request — `InteractionDecisionRequest`:

```json
{"decision": "accept"}
```

`decision` is `accept` | `decline`. Returns the resolved record.

- `404` — no such request, or it belongs to another user (`{"detail": "No such interaction"}`).
- `409` — the request already left `pending` (another tab answered, it expired, or the
  agent stopped waiting). The body is the `Interaction` with its actual `state`, not a
  `{detail}` error, so the card can show what happened:

```json
{"id":"ia_7f3c…","kind":"approval","conversation_id":"c-1","task_id":"t-9","turn_id":null,"agent":"thermal-agent","skill":"run_transient","message":"Delete **3 volumes**?","state":"expired","created_at":"2026-11-10T22:06:00Z","expires_at":"2026-11-10T22:21:00Z","resolved_at":"2026-11-10T22:21:04Z","resolved_by":"timeout"}
```

---

## `GET /api/conversations/{conversation_id}/artifacts/{artifact_id}/content`

Resolves `deeplynx://` / remote URIs and streams the artifact bytes with the
correct `Content-Type` (task 07). `ArtifactMeta.content_url` names this route; the
frontend fetches from there. `content_url` is empty when the backend knows no
conversation, and the frontend then uses the session-scoped route below.

The caller must own the conversation (`user:convs:{user}`) or have their session
bound to it. The artifact is read from that conversation's catalog
(`artifacts:conv:{id}:by_id`), not from the session, so it stays reachable when
another tab of the same login opens a different conversation. Any miss (not
readable, soft-deleted, not in the catalog, Valkey down) is one **404**, so a guess
can't tell the cases apart.

Every content response carries `X-Content-Type-Options: nosniff`, so the browser uses
the declared type and never sniffs one from the bytes.

An HTML response (`render_hint` `html`, or a `text/html` / `application/xhtml+xml`
response MIME, whatever the hint) also carries a sandbox CSP:

```text
Content-Security-Policy: sandbox allow-popups; default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:; form-action 'none'
```

An `html` artifact is served `Content-Disposition: inline`. The disposition follows the
hint alone, while the CSP follows the hint or the MIME, so an HTML body under another
hint (an explicit `json_type`, for example) keeps that hint's disposition and still gets
the CSP.

An `html` artifact whose own MIME type is not an HTML type (a `.html`/`.htm` name with
no MIME, `application/octet-stream` or an unrecognized MIME) is served as `text/html`,
not as raw text.

Agent HTML is untrusted. The `sandbox` directive gives the page an opaque origin and
turns scripts off. The page cannot run code with the user's session, in the viewer
frame or in a new tab opened on this URL. Inline styles and `data:` images and fonts
load. Every remote load and every form submit is blocked. A link clicked in a new tab
opened on this URL opens inside the same sandbox. No other response carries
the CSP. The session-scoped route below serves the same headers.

## `GET /api/conversations/{conversation_id}/artifacts/{artifact_id}/mesh`

Returns the MeshViewer props for a mesh artifact (`datasetId`, `baseUrl`, `manifest`,
`metadata`, …: the object the viewer mounts with), converting the
Exodus/STL source on first request. Mesh artifacts with a URI, in a known conversation,
name this route in `ArtifactMeta.mesh_url`. Same access rule and 404 as the content
route; **404** also when the artifact is not a mesh, **422** when it has no URI or can't
be converted.

```json
{
  "datasetId": "3f9a0c1b7d2e4a65",
  "baseUrl": "/api/artifacts/mesh/3f9a0c1b7d2e4a65",
  "title": "temperature_field.e",
  "metadata": { "num_timesteps": 1, "time_values": [0.0], "nodal_variables": ["temperature"], "…": "…" },
  "manifest": {
    "files": [{ "index": 0, "timestep_index": 0, "time_value": 0.0, "filename": "surface_t0000.vtp" }],
    "variables": { "point": ["temperature"], "cell": [] },
    "…": "…"
  },
  "initialTimestep": 0,
  "initialVariable": "temperature",
  "initialColorPreset": "coolToWarm",
  "height": "500px",
  "showControls": true,
  "allowPicking": true
}
```

`initialVariable` is the first point variable, else the first cell variable, else
`null`.

`mesh_url` is empty for a mesh without a URI, and when the backend knows no
conversation: the client then uses `json_body` if it holds the props, and otherwise
offers the file for download. A mesh artifact may carry
only `mesh_url`, with `json_body` null, so a client must handle both.

A repeat request for a `deeplynx://` source reads the converted dataset through a
source index in the mesh cache (`.index/`), with no download and no hashing; other
sources are downloaded and content-hashed each time. Concurrent requests for one mesh
share a single conversion, which finishes even if the browser disconnects. That
sharing is per backend worker process, so with several workers two of them can still
convert the same mesh. The VTP files themselves stay at
`GET /api/artifacts/mesh/{dataset_id}/{filename}`, which answers **400** for a
dot-prefixed segment, so `.index/` is never served.

## `GET /api/artifacts/{artifact_id}/content`

The older, session-scoped route: it looks the id up in the session's catalog, which
follows whichever conversation the login bound last. It is removed, together with the
frontend's fallback to it, once the client-agent's ingest matches the registry
(`text_body`-only artifacts); see idaholab/prometheus_core#525.

## Chat history

Redis-backed (task 08; chat-history feature). Every conversation lives in the
client-agent's `conversation:{id}` document; a small backend-owned
`conv:meta:{id}` hash carries user edits (rename, soft delete) so the
client-agent's whole-document rewrite on every turn can never clobber them.
Every per-conversation route below is scoped to the caller's own conversations
(`user:convs:{user}`, checked via `ConversationStateClient.owns`) and returns
**404** — not 403 — when the caller doesn't own the id, so a guess can't even
confirm the id exists.

### `GET /api/conversations/recent` → `ConversationHistoryResponse`

`title` is the effective title: a user rename (`title_override`) wins over the
client-agent's LLM-generated title (set once, from the `small` model, on the
first turn — see `agents/client-agent/orchestrator/chat_flow.py`), which wins
over the raw first query. Soft-deleted conversations are excluded. `pending`
is true while a turn is actively running against that conversation right now
(`agent:status:{id}.final is False`) — a conversation the caller isn't
currently viewing may still have work in flight. A new conversation is listed
from the start of its first turn, with the raw first query as its `title` and
`pending: true`, until the turn ends and the LLM-generated title lands.

```json
{
  "available": true,
  "conversations": [
    {
      "conversation_id": "c-8f2a…",
      "title": "Corrosion rate of SS316 in seawater",
      "query": "What is the corrosion rate of SS316 in seawater?",
      "status": "completed",
      "timestamp": "2026-09-01T12:00:00Z",
      "pending": false
    }
  ]
}
```

### `GET /api/conversations/{id}` → `ConversationDetailResponse`

A past conversation's normalized transcript (`conversation_history` filtered
to `role: user|assistant` turns) plus its artifact catalog, shaped the same way
a live turn's `artifacts` are. The catalog leaves out user uploads
(`metadata.source: user-upload`); the session catalog keeps them.

Messages are in time order, so the reply of a turn that ran in the background can
follow later turns. Each message carries `artifact_ids`: the artifacts that turn
produced, which the client-agent records on the reply. Render a restored assistant turn
from its own `artifact_ids`, resolved in `artifacts`. Never render the whole catalog. User
turns, and turns stored before the ids were recorded, have an empty list.

A user turn's `uploads` holds one `UploadStatus` (see "Upload status" above) per file
the user attached, saved or not, in the order they were attached, each saved one with
its catalog entry in `artifact`. Render an upload only on its user turn, from `uploads`.
Assistant turns always have an empty `uploads`.

The client-agent counts a turn's uploads as produced by that turn. So the reply's
`artifact_ids` also hold the ids of the turn's saved uploads. These ids do not
resolve in `artifacts`, because `artifacts` leaves out uploads, so the reply does not
render them.

```json
{
  "conversation_id": "c-8f2a…",
  "title": "Corrosion rate of SS316 in seawater",
  "profile": "",
  "auto_approve_steps": false,
  "messages": [
    {
      "role": "user",
      "content": "What is the corrosion rate of SS316 in seawater?",
      "timestamp": "…",
      "artifact_ids": [],
      "uploads": [
        {
          "name": "qa-a.txt",
          "mime_type": "text/plain",
          "size_bytes": 12,
          "saved": true,
          "artifact_id": "up1",
          "artifact": { "artifact_id": "up1", "name": "qa-a.txt", "mime_type": "text/plain", "render_hint": "report", "…": "…" }
        }
      ]
    },
    { "role": "assistant", "content": "## Corrosion Analysis\n…", "timestamp": "…", "artifact_ids": ["a-41c9…", "up1"], "uploads": [] }
  ],
  "artifacts": [{ "artifact_id": "a-41c9…", "name": "corrosion_rate.json", "mime_type": "application/json", "description": "", "tags": [], "render_hint": "json", "…": "…" }]
}
```

### `POST /api/conversations/{id}/resume` → `ConversationDetailResponse`

Rebinds the caller's session (`SessionState.conversation_id` + `artifacts`) to
this conversation and returns the same detail shape as `GET /{id}` — so the
frontend can render history and resume in one round-trip. The **next**
`POST /api/chat/messages` continues this conversation rather than starting a
fresh one.

Optional body: `{ "bind_seq": 1759060000123 }` — see `POST /api/sessions`. A
resume superseded by a newer rebind still returns `200` with the detail, but
leaves the session where the newer rebind put it; the frontend discards it.

### `PATCH /api/conversations/{id}` → `ConversationSummary`

Body: `{ "title": "New title" }` (rejects empty/whitespace-only with 422). Sets
`conv:meta:{id}.title_override`.

### `DELETE /api/conversations/{id}` → `204 No Content`

Soft delete: sets `conv:meta:{id}.hidden`, which excludes the conversation from
`recent`. `GET /api/conversations/{id}`, `/resume` and
`GET /api/conversations/{id}/artifacts/{artifact_id}/content` then answer `404`, so a
tab that still remembers the id starts a clean chat instead of reopening it, and its
artifacts stop serving bytes. The
underlying `conversation:{id}` document (and its artifacts) are left untouched.

### `GET /api/conversations/{id}/tasks` → `ConversationTasksResponse`

The conversation's background-task tree: the client-agent's Task Graph
(`tasks:graph|roots|node:{id}` in Valkey), as JSON. It's the structured counterpart of the
`/tasks` slash command. Each root is one chat turn that dispatched a specialist,
and its `children` are those skill dispatches (nested further for nested dispatch).
Roots are newest first. Running and finished tasks are both returned until their
nodes expire (24 h by default); filter on `state` / `is_background` client-side.

`state` is the effective A2A task state after children percolate up
(`submitted`, `working`, `input-required`, `completed`, `failed`, `canceled`,
`rejected`); `own_state` is the node's own. `is_background` marks a turn the
client-agent detached (and the skill that asked for it). `skill` is the
dispatched skill id and identifies what a child node runs. `agent` is reserved for
the serving agent; the client-agent does not record it yet, so it is `null`.
`available: false` with an empty `tasks` means Valkey is unreachable (still a
`200`, matching `recent`). A soft-deleted or unowned conversation answers `404`.

```json
{
  "available": true,
  "conversation_id": "c-8f2a…",
  "tasks": [
    {
      "task_id": "t_3c1d…",
      "parent_task_id": null,
      "agent": null,
      "skill": null,
      "title": "Predict the corrosion rate of SS316 in seawater",
      "state": "working",
      "own_state": "working",
      "is_background": false,
      "waiting_on": ["t_9e4b…"],
      "created_at": "2026-09-01T12:00:00+00:00",
      "started_at": "2026-09-01T12:00:00+00:00",
      "updated_at": "2026-09-01T12:00:45+00:00",
      "finished_at": null,
      "last_status_message": "waiting on predict_corrosion_rate — Fitting rate model…",
      "progress": null,
      "result_ref": null,
      "error": null,
      "children": [
        {
          "task_id": "t_9e4b…",
          "parent_task_id": "t_3c1d…",
          "agent": null,
          "skill": "predict_corrosion_rate",
          "title": "predict_corrosion_rate",
          "state": "working",
          "…": "…",
          "last_status_message": "Fitting rate model…",
          "children": []
        }
      ]
    }
  ]
}
```

## Agents

A read view of the agent registry for the browser (`app/routers/agents.py`). The
registry is the Valkey hash `prometheus:agent-registry` that `POST /v1/agents` writes.
These routes use the session cookie (OpenAPI scheme `sessionCookie`), not the
`AGENT_SECRET` bearer token of the `/v1/agents` routes. A request without a valid
session answers `401`. The card `url` and the `static_headers` never reach this wire.

**Row fields.** Each row carries the card's `name`, `description`, `version` and `skills`.
A skill keeps only `id`, `name`, `description` and `tags`; a missing string is `""` and
missing `tags` are `[]`. `registered_at` is the ISO 8601 UTC time of the agent's last
registration, with a `+00:00` suffix. It is `null` for an entry stored before the backend
recorded it. `GET /v1/agents` does not return `registered_at`. An `agent_name` is one path
segment: `POST /v1/agents` rejects a name with a `/` with `422`.

**Malformed entries.** A malformed card field does not fail the request. Each field is
checked on its own: a `name`, `description` or `version` that is not a string is `""`, a
skill that fails validation (for example, without an `id`, or with `tags` that are not
strings) is dropped on its own, and `skills` that is not a list is `[]`. The other fields
and skills stay, and the backend logs one warning per agent. An entry that a hand edit of
Valkey broke (a value that is not a JSON object, a card that is not an object, a `url` that
is not a string or that httpx cannot parse) also keeps its row, keyed by its hash field,
with empty card fields and `reachable: false`. `GET /v1/agents` returns it too.

**Reachability.** `reachable` is computed live on each request. It is true when
`GET /healthz` on the origin of the card `url` answers 2xx within 2 s. It shows only that
the agent's HTTP server answers: the SDK's `/healthz` returns a fixed `ok`, so an agent can
be `reachable` while its A2A calls fail. Read it as "process up", not "agent working". The
probes of a list request run concurrently, at most 32 at a time per backend worker across
all requests; a probe that cannot start within the 2 s bound counts as unreachable.
Nothing is cached or stored. `checked_at` is the
ISO 8601 UTC time at which the probes finished, with a `+00:00` suffix.

**Probe target.** The probe drops the card `url`'s path, query and fragment, because the SDK
serves `/healthz` at the root of the agent's app and the JSON-RPC route at the card `url`'s
path. An agent behind a path-routing gateway (`http://gw/agents/x/`) is therefore probed at
the gateway's `/healthz`.

**Probe safety.** The backend probes only an `http` or `https` card `url`, and never one
whose host resolves to a link-local or cloud metadata address; such a row is
`reachable: false`. Compose service names and private addresses are probed, because the
in-tree agents run there. The registry is the trust boundary: whoever holds `AGENT_SECRET`
chooses the card `url`.

**Registry reset.** Every launch and restart target (`make up`, `make restart`, `ng-*`)
runs `make clear-agent-registry`, which deletes `prometheus:agent-registry`. An agent that
the reset removes is absent from both routes until it registers again (GitHub #321). A
re-registration overwrites the entry, so `registered_at` moves to the new registration
time.

### `GET /api/agents` → `AgentListResponse`

Every registered agent, sorted by `agent_name`. The list's `checked_at` is the time the
probes finished, and every row carries the same `checked_at`. When Valkey is unreachable,
the route still answers `200` with `available: false` and an empty `agents`, as
`GET /api/conversations/recent` does.

```json
{
  "available": true,
  "checked_at": "2026-11-09T14:05:12.481203+00:00",
  "agents": [
    {
      "agent_name": "alpha-agent",
      "name": "Alpha Agent",
      "description": "Thermal analysis.",
      "version": "1.2.0",
      "registered_at": "2026-11-01T08:30:00+00:00",
      "reachable": true,
      "checked_at": "2026-11-09T14:05:12.481203+00:00",
      "skills": [
        { "id": "analyze_thermal", "name": "Analyze thermal", "description": "Runs a thermal analysis.", "tags": ["thermal"] }
      ]
    },
    {
      "agent_name": "beta-agent",
      "name": "Beta Agent",
      "description": "Summaries.",
      "version": "0.3.1",
      "registered_at": null,
      "reachable": false,
      "checked_at": "2026-11-09T14:05:12.481203+00:00",
      "skills": [{ "id": "summarize", "name": "", "description": "", "tags": [] }]
    }
  ]
}
```

### `GET /api/agents/{agent_name}` → `AgentStatus`

One registered agent, probed live. Its `checked_at` is the time its probe finished. An
unknown `agent_name` answers `404` with `{"detail": "Agent '<name>' is not registered"}`.
When Valkey is unreachable, the route answers `503` with
`{"detail": "Agent registry is unavailable"}`.

```json
{
  "agent_name": "alpha-agent",
  "name": "Alpha Agent",
  "description": "Thermal analysis.",
  "version": "1.2.0",
  "registered_at": "2026-11-01T08:30:00+00:00",
  "reachable": true,
  "checked_at": "2026-11-09T14:05:12.481203+00:00",
  "skills": [
    { "id": "analyze_thermal", "name": "Analyze thermal", "description": "Runs a thermal analysis.", "tags": ["thermal"] }
  ]
}
```

## `GET /api/auth/me` → `MeResponse`

The signed-in user (`app/routers/auth.py`), with the [organizations](#organizations)
they belong to and the [roles](#roles) they hold there and in those organizations'
projects, each role with its permissions. The UI reads it to decide what to show, such as
which organizations and projects to offer and which actions to enable. `401` without a
valid session. As for organizations, `MeResponse` is defined in the router, not in
`app/contract.py`; the generated `openapi/openapi.json` is its machine definition, and
`frontend/src/lib/api/types.ts` mirrors it as `Me`.

- **Unchanged fields:** `identifier`, `role` (`admin` for a platform admin, otherwise
  `user`) and `provider`. Login and bootstrap still return only these three.
- **`organizations`:** sorted by name, each with:
  - `is_admin`: whether the user holds the organization's Admin role, which lets them
    see every project in it (every write still needs the platform `admin` role)
  - `roles`: the organization roles the user holds
  - `projects`: the organization's projects where the user holds a role, each with its
    `roles`. A project the user sees only as an Admin isn't listed here;
    `GET /api/organizations/{org_id}/projects` lists those.
- **Each role** has `id`, `name`, `is_admin` and `permissions`, a list of
  `{resource, action}` names in the [catalog's](#permissions) order. The Admin role lists
  the whole catalog. Roles and projects are sorted by name.
- **Only direct grants count.** Roles held through a group are added with group grants
  (PPLT-692).
- **Empty `organizations`** for a user with no memberships, or one deactivated since
  signing in.
- **Bounded:** the response takes a fixed number of queries, however many memberships
  the user has.

```json
{
  "identifier": "alice",
  "role": "user",
  "provider": "credentials",
  "organizations": [
    {
      "id": "3f1d9c2e-7b4a-4c8e-9f0a-2d6b1e5c8a47",
      "name": "Reactor Design",
      "is_admin": false,
      "roles": [],
      "projects": [
        {
          "id": "b7e2d4a1-5c3f-4e8b-9a6d-1f0c2e4b6a83",
          "name": "Core Design",
          "roles": [
            {
              "id": "6e0b3f2a-9c4d-4b1e-8a7f-2d5c1e9b0a36",
              "name": "Design Engineer",
              "is_admin": false,
              "permissions": [
                { "resource": "artifact", "action": "create" },
                { "resource": "artifact", "action": "read" },
                { "resource": "artifact", "action": "update" }
              ]
            }
          ]
        }
      ]
    }
  ]
}
```

## Organizations

The platform's tenants and their members (`app/routers/organizations.py`, with the rules
and queries in `app/services/rbac.py`). Unlike the chat and session sections above (but
like `GET /api/auth/me`), these request and response models are defined in the router,
not in `app/contract.py`; the generated `openapi/openapi.json` is their machine
definition. The frontend doesn't call these
routes yet. The admin UI that will call them is tracked as PPLT-39.

**Authentication.** These routes use the session cookie. A request without a valid
session answers `401`.

**Who can do what.** Reads are open to the organization's members and to platform
admins. Writes need the platform `admin` role and answer `403` otherwise. A caller is
matched to its `users` row by the session's username, and only an *active* user counts as
a member: a user deactivated since signing in sees no organizations.

**Hidden organizations.** An organization the caller can't see answers `404` with
`Organization not found`, the same as one that doesn't exist, so an id can't be probed.

**Errors.** A route's own rule answers with a string `detail`. A malformed body or path id
gets FastAPI's validation `422` instead, whose `detail` is a list of field errors; the
`422` of `POST` and `PATCH` is documented as either shape.

**DeepLynx id.** `deeplynx_organization_id` is the id of an organization that already
exists in DeepLynx, an integer from `1` to `2^63 - 1`. Prometheus stores it as given: it
doesn't call DeepLynx, so it doesn't check the organization exists or keep the two in sync
(PPLT-555). The only rule is that two organizations can't claim the same id (`409`).

**Pagination.** None yet: the lists return every row, inside an object, so page fields can
be added later without breaking clients.

### `GET /api/organizations` → `OrganizationList`

The organizations the caller belongs to, sorted by name. Platform admins get every
organization.

```json
{
  "organizations": [
    {
      "id": "3f1d9c2e-7b4a-4c8e-9f0a-2d6b1e5c8a47",
      "name": "Reactor Design",
      "description": "Core design team",
      "oidc_provider_id": "6f1c1a8e-3f6d-4c1e-9a55-2b7f0c9d4e21",
      "metadata": { "site": "Example Site" },
      "deeplynx_organization_id": 7,
      "created_at": "2026-12-04T17:02:11.204518Z"
    }
  ]
}
```

### `POST /api/organizations` → `201 OrganizationOut`

Creates an organization, with no members. Requires the `admin` role. `name` (1 to 500
characters, trimmed) and `oidc_provider_id` are required. The organization also gets
its [Admin role](#roles) in the same request.

```json
{ "name": "Reactor Design", "oidc_provider_id": "6f1c1a8e-3f6d-4c1e-9a55-2b7f0c9d4e21" }
```

| Status | `detail` |
|---|---|
| `409` | `Another organization already uses this DeepLynx organization id` |
| `422` | `oidc_provider_id does not name an OIDC provider`, or a validation error |

### `GET /api/organizations/{org_id}` → `OrganizationOut`

One organization, for its members and platform admins. `404` otherwise.

### `PATCH /api/organizations/{org_id}` → `OrganizationOut`

A partial update with JSON Merge Patch (RFC 7396) semantics. Requires the `admin` role.
Send only the fields to change: a field left out is unchanged, and a field sent as `null`
is cleared. Don't send `null` for fields you aren't changing. `description`, `metadata` and
`deeplynx_organization_id` can be cleared; `name` and `oidc_provider_id` can't.

```json
{ "name": "Reactor Design and Safety" }
```

| Status | `detail` |
|---|---|
| `404` | `Organization not found` |
| `409` | `Another organization already uses this DeepLynx organization id` |
| `422` | `oidc_provider_id does not name an OIDC provider`, `name and oidc_provider_id can't be cleared`, or a validation error |

### `GET /api/organizations/{org_id}/members` → `MemberList`

The organization's members, sorted by username, each with the organization roles they
hold (`roles`, sorted by name, with `is_admin` marking the Admin role). Roles granted in
the organization's projects aren't listed here; each project lists its own members. Open
to members and platform admins.

```json
{
  "members": [
    {
      "user_id": "9a2c4e6f-1b3d-4f5a-8c7e-0d2b4f6a8c1e",
      "username": "alice",
      "display_name": "Alice",
      "email": "alice@example.com",
      "joined_at": "2026-12-04T17:05:42.118930Z",
      "roles": [{ "id": "1c7a5e93-4b2d-4f8e-a6c0-9d3b2e1f7a54", "name": "Admin", "is_admin": true }]
    }
  ]
}
```

### `POST /api/organizations/{org_id}/members` → `201 MemberOut`

Adds an existing user to the organization. Requires the `admin` role. Membership grants
no permissions by itself; roles do, once granted. A deactivated user can be added, and
still sees nothing until reactivated. The new member's `roles` is empty.

```json
{ "user_id": "9a2c4e6f-1b3d-4f5a-8c7e-0d2b4f6a8c1e" }
```

| Status | `detail` |
|---|---|
| `404` | `Organization not found`, `User not found` |
| `409` | `User is already a member of this organization` |

### `DELETE /api/organizations/{org_id}/members/{user_id}` → `204 No Content`

Removes a user from the organization. Requires the `admin` role. Refused while the member
still belongs to one of the organization's groups, or holds an organization role or a
role in one of its projects, including one granted by a concurrent request. Without that,
a removed member would keep their project roles.

| Status | `detail` |
|---|---|
| `404` | `Organization not found`, `User is not a member of this organization` |
| `409` | `Remove the member's group memberships, organization roles and project roles first` |

### `PUT /api/organizations/{org_id}/members/{user_id}/roles/{role_id}` → `204 No Content`

Grants one of the organization's own roles to a member, the Admin role included. Requires
the `admin` role. Granting a role the member already holds changes nothing, so the
request is safe to repeat. `DELETE` on the same path revokes it, and revoking a role the
member doesn't hold also answers `204`. A grant's path is its key, so it has no id of its
own. A role defined on the organization is granted in one of its projects with the
[project grant route](#projects) instead.

| Status | `detail` |
|---|---|
| `404` | `Organization not found`, `User is not a member of this organization`, `Role not found` |
| `422` | `The role isn't one of this organization's own roles` (`PUT` only), or a validation error |

**Related admin deletes.** Organizations reference users and OIDC providers, so
`DELETE /api/admin/users/{id}` answers `409` while the user is an organization member or
holds a project role, and `DELETE /api/admin/oidc-providers/{id}` answers `409` while an
organization uses the provider.

## Projects

Workspaces inside an organization (`app/routers/projects.py`, with the rules and queries
in `app/services/rbac.py`). As for organizations, these models are defined in the router,
not in `app/contract.py`; the generated `openapi/openapi.json` is their machine
definition. The frontend doesn't call these routes yet. The admin UI that will call them is
tracked as PPLT-39.

**Paths.** The collection is nested under its organization, because a project is created
in and listed by one: `/api/organizations/{org_id}/projects`. A single project is reached
by its id alone, `/api/projects/{project_id}`: the id is globally unique, and the
project's organization is stored on its row, so the server checks that organization
itself rather than trusting one sent in the path.

**Authentication, roles and errors** are as for [organizations](#organizations): the
session cookie, reads for whoever can see the project (see "Who sees a project"), and
writes for the `admin` role. `POST` raises no `422` of its own, so its `422` is always FastAPI's validation error;
`PATCH` can answer either shape.

**Who sees a project.** A project is visible to the users who hold a role in it, to the
holders of its organization's Admin role and to platform admins. Belonging to the
organization isn't enough, and an ordinary organization role doesn't reach into its
projects. Only roles granted to the user directly count for now: roles held through a
group will count once group grants exist (PPLT-692). A project the caller can't see
answers `404` with `Project not found`, the same as one that doesn't exist.

**Members.** A project has no member table: its members are the users who hold a role in
it. A user whose last role there is revoked is no longer a member.

**Fixed organization.** A project's organization is set at creation and can't change:
the update has no `organization_id` field, and one sent in the body is ignored.

**Unique names.** A project's `name` is unique within its organization, not across
organizations, so two organizations can each have a project of the same name.

**DeepLynx id.** `deeplynx_project_id` is the id of a project that already exists in
DeepLynx, an integer from `1` to `2^63 - 1`, stored as given, as for
[organizations](#organizations). Using it as the project's egress target is PPLT-555.

### `GET /api/organizations/{org_id}/projects` → `ProjectList`

The organization's projects the caller can see, sorted by name: the ones where they hold
a role, or all of them for a holder of the organization's Admin role or a platform admin.
An organization the caller can't see answers `404`.

```json
{
  "projects": [
    {
      "id": "b7e2d4a1-5c3f-4e8b-9a6d-1f0c2e4b6a83",
      "organization_id": "3f1d9c2e-7b4a-4c8e-9f0a-2d6b1e5c8a47",
      "name": "Core Design",
      "description": "Main design work",
      "metadata": { "phase": "concept" },
      "deeplynx_project_id": 11,
      "created_at": "2026-12-10T17:12:03.552190Z"
    }
  ]
}
```

### `POST /api/organizations/{org_id}/projects` → `201 ProjectOut`

Creates a project in the organization. Requires the `admin` role. `name` (1 to 500
characters, trimmed) is required.

```json
{ "name": "Core Design" }
```

| Status | `detail` |
|---|---|
| `404` | `Organization not found` |
| `409` | `Another project in this organization already has this name`, `Another project already uses this DeepLynx project id` |

### `GET /api/projects/{project_id}` → `ProjectOut`

One project, for whoever can see it (see "Who sees a project"). `404` otherwise.

### `PATCH /api/projects/{project_id}` → `ProjectOut`

A partial update with JSON Merge Patch (RFC 7396) semantics, as for organizations.
Requires the `admin` role. `description`, `metadata` and `deeplynx_project_id` can be
cleared with `null`; `name` can't. Renaming to the project's own name, or re-sending its
own DeepLynx id, isn't a conflict.

```json
{ "name": "Core Design and Safety" }
```

| Status | `detail` |
|---|---|
| `404` | `Project not found` |
| `409` | `Another project in this organization already has this name`, `Another project already uses this DeepLynx project id` |
| `422` | `name can't be cleared`, or a validation error |

### `GET /api/projects/{project_id}/members` → `ProjectMemberList`

The users who hold a role in the project, sorted by username, each with their roles there
sorted by name. Open to whoever can see the project.

```json
{
  "members": [
    {
      "user_id": "9a2c4e6f-1b3d-4f5a-8c7e-0d2b4f6a8c1e",
      "username": "carol",
      "display_name": "Carol",
      "email": "carol@example.com",
      "roles": [{ "id": "6e0b3f2a-9c4d-4b1e-8a7f-2d5c1e9b0a36", "name": "SME Reviewer", "is_admin": false }]
    }
  ]
}
```

### `PUT /api/projects/{project_id}/members/{user_id}/roles/{role_id}` → `204 No Content`

Grants a role to a user in the project. Requires the `admin` role. The user must be a
member of the project's organization. The role can be the project's own or one of its
organization's roles, except the Admin role, which already covers every project.
Granting a role the user already holds there changes nothing, so the request is safe to
repeat. `DELETE` on the same path revokes it, and revoking a role the user doesn't hold
there also answers `204`.

| Status | `detail` |
|---|---|
| `404` | `Project not found`, `User not found`, `Role not found` |
| `422` | `The user isn't a member of the project's organization`, `The role belongs neither to this project nor to its organization`, `The Admin role is granted on the organization, not in a project` (`PUT` only), or a validation error |

## Permissions

The permission catalog (`app/routers/permissions.py`, with the queries in
`app/services/rbac.py`): the permissions that roles bundle, and the resources and
actions they're built from. A permission is one action on one resource, such as `read`
on `project`. As for organizations, these models are defined in the router, not in
`app/contract.py`; the generated `openapi/openapi.json` is their machine definition.
The frontend doesn't call these routes yet; the role editor that will call them is
tracked as PPLT-39.

**Read-only.** Migrations seed the catalog, and there are no routes to change it: route
checks refer to its names (PPLT-489), so an entry added or renamed at runtime would match
no route or lock every caller out of one. Names are unique and stable. Ids are stable
too: every deployment derives the same id from the same name, so a client may rely on
them. What a role allows is changed through the role's permission set (PPLT-537), not
here.

**Vocabulary.** The names are defined in `app/permission_catalog.py` and seeded by
migration `dad9af4c5e4a`.

| Action | Covers | Method |
|---|---|---|
| `create` | Creating an object | `POST` |
| `read` | Viewing and listing | `GET` |
| `update` | Changing an existing object, including archiving it | `PATCH`, `PUT` |
| `delete` | Deleting an object | `DELETE` |

The actions are separate so a role can edit something without being able to delete it.
A role that should do both holds both.

Resources are singular snake_case nouns: `artifact`, `organization`, `permission`,
`project`, `role`, `user` and `workflow`. Each takes all four actions, except
`permission`, which is read-only and so has `read` only. Agents aren't resources:
per-user agent access is ABAC, through sensitivity tags (PPLT-705).

**Authentication.** These routes use the session cookie. Any signed-in user can read the
catalog; it has no role or tenant restriction, because it holds names only. Errors are the shared `401`.

**Caching.** The catalog changes only when the platform is upgraded, so a client can
cache it for the length of a session.

### `GET /api/permissions` → `PermissionList`

Every permission, with its resource and action, sorted by resource name and then action
name. A role's permission set (PPLT-537) refers to permissions by `id`.

```json
{
  "permissions": [
    {
      "id": "a577944e-71dd-57ef-8d99-2f7bc6829b66",
      "resource": { "id": "d8ca0978-606d-550e-b74c-8759b81cdfeb", "name": "project" },
      "action": { "id": "f191486d-e9dc-52af-957f-a7074a47d55d", "name": "read" }
    }
  ]
}
```

### `GET /api/permissions/resources` → `ResourceList`

Every resource, sorted by name, including any that no permission uses yet.

```json
{ "resources": [{ "id": "d8ca0978-606d-550e-b74c-8759b81cdfeb", "name": "project" }] }
```

### `GET /api/permissions/actions` → `ActionList`

Every action, sorted by name, including any that no permission uses yet.

```json
{ "actions": [{ "id": "f191486d-e9dc-52af-957f-a7074a47d55d", "name": "read" }] }
```

## Roles

Named sets of permissions (`app/routers/roles.py`, with the rules and queries in
`app/services/rbac.py`). As for organizations, these models are defined in the router,
not in `app/contract.py`; the generated `openapi/openapi.json` is their machine
definition. The frontend doesn't call these routes yet; the role editor that will call
them is tracked as PPLT-39. Roles are granted to users with the grant routes under
[organizations](#organizations) and [projects](#projects).

**Scope.** A role belongs to one organization or one project: exactly one of
`organization_id` and `project_id` is set. The scope is the URL the role is created at,
and it can't change afterwards. An organization's roles don't include its projects'
roles; each project lists its own.

**Paths.** The collections are nested under their scope:
`/api/organizations/{org_id}/roles` and `/api/projects/{project_id}/roles`. A single
role is reached by its id alone, `/api/roles/{role_id}`, as a project is: the server
checks the role's scope from its own row rather than trusting one sent in the path.

**Authentication, roles and errors** are as for [organizations](#organizations): the
session cookie, reads for whoever can see the role's organization or project (the
organization's members and platform admins for an organization role; see "Who sees a
project" for a project role), and writes for the `admin` role. A role the caller can't
see answers `404` with `Role not found`, the same as one that doesn't exist.

**Unique names.** A role's `name` is unique within its organization or project, so two
organizations, or an organization and one of its projects, can each have a role of the
same name. The database enforces it, so two concurrent creates can't both succeed.

**Permissions.** A new role has none. `PUT /api/roles/{role_id}/permissions` sets the
whole set at once, using permission ids from [the catalog](#permissions), which are the
same on every deployment.

**The Admin role.** Every organization has exactly one Admin role, created with it. It
is meant to grant everything in the organization and all of its projects, but not
sensitivity tag eligibility. Today it lets its holders see every project in the
organization, but every write still needs the platform `admin` role (PPLT-489 adds the
write checks). An Admin still needs
a tag grant to use a tagged agent (PPLT-705). It's recognized by its name for now, so
the name is protected:

- `Admin` is reserved, ignoring case and surrounding spaces. No role can be created
  with it, in an organization or a project, and no role can be renamed to it.
- The Admin role can't be renamed or deleted, and its permission set can't be changed.
  Its description can.
- It has every permission, so `GET /api/roles/{role_id}/permissions` lists the whole
  catalog.
- `RoleOut.is_admin` is `true` for it and `false` for every other role. Use that field
  rather than comparing names.

### `GET /api/organizations/{org_id}/roles` → `RoleList`

The organization's own roles, sorted by name. The organization's Admin role is always
among them. `GET /api/projects/{project_id}/roles` lists a project's roles the same way.
An organization or project the caller can't see answers `404` with
`Organization not found` or `Project not found`.

```json
{
  "roles": [
    {
      "id": "1c7a5e93-4b2d-4f8e-a6c0-9d3b2e1f7a54",
      "organization_id": "3f1d9c2e-7b4a-4c8e-9f0a-2d6b1e5c8a47",
      "project_id": null,
      "name": "Admin",
      "description": "Every permission in this organization and all of its projects.",
      "is_admin": true,
      "created_at": "2026-12-16T17:10:41.118204Z"
    },
    {
      "id": "6e0b3f2a-9c4d-4b1e-8a7f-2d5c1e9b0a36",
      "organization_id": "3f1d9c2e-7b4a-4c8e-9f0a-2d6b1e5c8a47",
      "project_id": null,
      "name": "Design Engineer",
      "description": "Designs cores",
      "is_admin": false,
      "created_at": "2026-12-16T17:12:03.552190Z"
    }
  ]
}
```

### `POST /api/organizations/{org_id}/roles` → `201 RoleOut`

Creates an organization role. Requires the `admin` role. `name` (1 to 500 characters,
trimmed) is required. `POST /api/projects/{project_id}/roles` creates a project role
the same way.

```json
{ "name": "Design Engineer" }
```

| Status | `detail` |
|---|---|
| `404` | `Organization not found` (or `Project not found`) |
| `409` | `Another role in this organization or project already has this name` |
| `422` | `Admin is a reserved role name`, or a validation error |

### `GET /api/roles/{role_id}` → `RoleOut`

One role, for whoever can see its organization or project. `404` otherwise.

### `PATCH /api/roles/{role_id}` → `RoleOut`

A partial update with JSON Merge Patch (RFC 7396) semantics, as for organizations.
Requires the `admin` role. `description` can be cleared with `null`; `name` can't.
Renaming a role to its own name isn't a conflict. The scope can't change, so
`organization_id` and `project_id` in the body are ignored.

```json
{ "name": "Senior Design Engineer" }
```

| Status | `detail` |
|---|---|
| `404` | `Role not found` |
| `409` | `Another role in this organization or project already has this name`, `The Admin role can't be renamed` |
| `422` | `name can't be cleared`, `Admin is a reserved role name`, or a validation error |

### `DELETE /api/roles/{role_id}` → `204 No Content`

Deletes the role and its permission set. Requires the `admin` role.

| Status | `detail` |
|---|---|
| `404` | `Role not found` |
| `409` | `Revoke the role's grants first`: a user or group still holds the role. `The Admin role can't be deleted` |

### `GET /api/roles/{role_id}/permissions` → `PermissionList`

The permissions the role grants, in the [catalog's](#permissions) shape and order. For
the Admin role, that's the whole catalog. Open to whoever can see the role.

### `PUT /api/roles/{role_id}/permissions` → `PermissionList`

Replaces the role's whole permission set and answers with the new one. Requires the
`admin` role. A permission left out is removed, repeated ids count once, and an empty
list removes every permission. Sending the same set again changes nothing.

```json
{ "permission_ids": ["a577944e-71dd-57ef-8d99-2f7bc6829b66"] }
```

| Status | `detail` |
|---|---|
| `404` | `Role not found` |
| `409` | `The role's permissions changed during this request; send it again`, `The Admin role has every permission, so its permissions can't be changed` |
| `422` | `permission_ids names a permission that isn't in the catalog` (nothing changes), or a validation error |

## Workflows

A read view of the workflow templates for the browser (`app/routers/workflows.py`). A
template is a reusable definition: a name, a version, its inputs and a graph of steps. It is
not a workflow run.

**Naming.** On this wire, "workflow" means a template, as it does in the client-agent's
workflow library, in `ChatMessageRequest.workflow_id` and in the Workflows view. The database
design (`platform/docs/design/database_schema.md`, section 6) uses "workflow" for a run, the
execution of a plan. That table is not built yet. The path `/api/workflow-runs` is reserved for
runs, so the two never share a route. These routes use the session cookie (OpenAPI scheme `sessionCookie`). A
request without a valid session answers `401`: the `detail` is `Not authenticated` with no
cookie, `Invalid or expired session` for a bad token, and `Session has been logged out` after
logout. Any role may read.

**Source.** The templates come from the client-agent's compiled workflow library: the YAML
files in `platform/agents/client-agent/workflows/` plus the `workflows[]` of every discovered
agent card. On every request, the backend calls the client-agent's `GET /workflows/templates`
with `Authorization: Bearer <AGENT_SECRET>` and a 10 s timeout (`A2AClient.list_workflow_templates`
in `app/a2a_client.py`). The client-agent gives one template per workflow id, its newest
version. The backend stores nothing and caches nothing.

**Degrade.** The list does not fail when the library cannot be read. When the client-agent is
unreachable, times out, answers non-2xx or a body that is not a JSON object, or reports the
library off (`ENABLE_WORKFLOW_LIBRARY`), `GET /api/workflows` answers `200` with
`{"available": false, "workflows": []}`, as `GET /api/agents` does. The detail route cannot
degrade to empty: in the same cases it answers `503` with
`{"detail": "Workflow library is unavailable"}`.

**Malformed entries.** The backend validates each template on its own against `WorkflowDetail`.
A template that does not validate is dropped, and the backend logs one warning with its
`workflow_id`. The other templates stay, and the request does not fail. When the library sends
templates and every one of them fails, the client-agent and the backend disagree on this wire.
The backend logs an error and answers as if the library were unavailable: the list answers
`available: false` and the one-template route answers `503`. An empty library, one that sends
no templates, still answers `available: true` with an empty list. The client-agent's
`tests/golden/comprehensive_material_analysis.template.json` is checked against both sides in
CI, so such a disagreement fails a test before it reaches a stack.

**Running a template in chat.** The listed `workflow_id` is the value that
`ChatMessageRequest.workflow_id` takes in `POST /api/chat/messages`. Every listed template can
run in chat, because chat and these routes read the same library. When `requires_approval` is
`true`, chat pauses the workflow for the user's approval before it runs.

**Row fields (`Workflow`).** Every key is always present; a nullable field is `null`, never
absent.

| Field | Type | Value |
|---|---|---|
| `workflow_id` | string | The library id, for example `comprehensive_material_analysis`. |
| `name` | string | `ui.display_name`, else the definition's `name`. |
| `summary` | string | `ui.summary`, else the definition's `description`. |
| `category` | string | `ui.category`, else `General`. |
| `version` | string | The definition's `version`, free text, for example `"1.0.0"`. |
| `source` | `local` \| `agent_card` | `local` for a client-agent YAML file, `agent_card` for an agent card's `workflows[]`. |
| `owner` | string or null | `metadata.owner`; an agent-card workflow without one takes the contributing agent's id. |
| `complexity` | `complex` \| `moderate` \| `simple` \| null | `ui.complexity`. |
| `estimated_runtime_seconds` | integer or null | `metadata.estimated_duration_seconds`. |
| `speedup` | number or null | `ui.speedup`, the raw speed-up over the manual baseline (`2.0`, not `"2.0x"`); the frontend formats it. |
| `requires_approval` | boolean | `metadata.requires_approval`. |
| `agent_count` | integer | The number of distinct non-null `agent_name` values over the nodes with `kind: "skill"`. |
| `checkpoint_count` | integer | The number of nodes with `kind: "checkpoint"`. The library has no checkpoint steps today, so it is `0`. |

**Detail fields (`WorkflowDetail`).** The detail has every `Workflow` field, plus:

- `inputs` (`WorkflowInputs`): `required` and `optional`, each a list of `WorkflowInputField`.
  `required` holds the inputs that the definition declares as required, then the paths that the
  compiler adds (`required_input_paths`), sorted. `optional` holds the declared optional inputs
  that are not required. A template with no inputs answers
  `{"required": [], "optional": []}`.
- `graph` (`WorkflowGraph`): `workflow_id`, `mode` (`dag`, `sequential` or `parallel`, from
  `execution.mode`), `nodes` in definition order, and `edges`.

**Inputs (`WorkflowInputField`).** A `WorkflowInputField` has every key of the follow-up
form's `FormField`, plus `unit` and `example`. Every key is always present; a nullable field is
`null`, never absent.

- `id` is the input path, for example `context.temperature_c`. It is the key of the value in
  `ChatMessageRequest.workflow_inputs`.
- `required` is `true` in `inputs.required` and `false` in `inputs.optional`.
- `input_type` is a `FieldInputType`. An unknown value validates as `text`.
- `unit` (string or null) is the unit of the value, for example `C` or `MPa`.
- `example` (any JSON value or null) is an example value for the input.
- `default`, `placeholder` and `rows` are `null`.

The client-agent takes each field from the template's `ui.input_overrides` first, then from the
step skill's `inputSchema`, then from a label made from the path. The
site page `platform/docs/docs/workflow-templates.md` (section `ui`) gives the full rule and the type mapping.

**Nodes (`GraphNode`).** One node per step. `node_id` is the step id, and it contains no `.`.
`kind` is `skill`, `checkpoint` or `qa_gate`; every library step is a `skill` node today.
`skill_id` is the skill that the step calls. `label` is the skill's name from its agent card
when discovery knows the skill, else the step id. `agent_name` is the registry key of the
agent that serves the skill (the `agent_name` of `GET /api/agents`); it is `null` when no
discovered agent serves the skill. `is_final` is `true` for the step whose output is the
workflow's result.

**Node inputs (`GraphNodeInput`).** One entry per step parameter, in parameter order. `port`
is the parameter name; a nested parameter joins its keys with `.` (`tool_results.radiation`).
A list parameter is one entry with a `null` source, even when its items bind sources, so it
draws no data edge.
`source` is one of:

- `input.<path>`: a workflow input.
- `context.<key>`: a conversation context value.
- `step.<step_id>.<path>`: the output of another node. Split it at the second `.`, because a
  step id contains no `.`.
- `null`: a literal value.

`optional` is `false` for an `input.<path>` source under the definition's `inputs.required`,
even when the step marks the parameter `optional: true`. So `input.context.temperature_c` is
required in `comprehensive_material_analysis`. Otherwise, `optional` is the parameter's
`optional` flag, `false` by default.

**Edges (`GraphEdge`).** `edge_id` is `<workflow_id>-e<n>`, numbered from 1. `kind` is one of:

- `data`: the target node reads the source node's output. There is one `data` edge per
  `step.<step_id>.*` source, one per (`from_node`, `to_node`, `port`). `port` is the target's
  input port.
- `order`: the target node only runs after the source node. There is one `order` edge per
  `depends_on` entry that no data source of the target refers to. `port` is `null`.

No edge uses a placeholder port, such as `after`, to express order.

### `GET /api/workflows` → `WorkflowListResponse`

Every template, sorted by `name`, then `workflow_id`, without `inputs` and `graph`. A library
with no templates answers `200` with `available: true` and an empty `workflows`.

```json
{
  "available": true,
  "workflows": [
    {
      "workflow_id": "comprehensive_material_analysis",
      "name": "Comprehensive Material Analysis",
      "summary": "Full multi-domain assessment with data retrieval and specialist analysis.",
      "category": "Safety",
      "version": "1.0.0",
      "source": "local",
      "owner": "materials-team",
      "complexity": null,
      "estimated_runtime_seconds": 270,
      "speedup": null,
      "requires_approval": true,
      "agent_count": 5,
      "checkpoint_count": 0
    }
  ]
}
```

### `GET /api/workflows/{workflow_id}` → `WorkflowDetail`

One template: the fields of `Workflow`, plus `inputs` and `graph`. A `workflow_id` that the
library does not have answers `404` with `{"detail": "Workflow not found"}`. When the library
cannot be read or is off, the route answers `503` with
`{"detail": "Workflow library is unavailable"}`.

Ship the backend and the client-agent together: the `inputs` shape changed, and a backend
with a mismatched client-agent reads the workflow library as unavailable.

The example shows part of `comprehensive_material_analysis`. Of its five graph nodes, it
shows two, each with two input ports. Of its five workflow inputs, it shows one required and
one optional input. Of its seven edges (three `order`, four `data`), it shows two.
The `inputs` values come from the client-agent's
`tests/golden/comprehensive_material_analysis.template.json`.

```json
{
  "workflow_id": "comprehensive_material_analysis",
  "name": "Comprehensive Material Analysis",
  "summary": "Full multi-domain assessment with data retrieval and specialist analysis.",
  "category": "Safety",
  "version": "1.0.0",
  "source": "local",
  "owner": "materials-team",
  "complexity": null,
  "estimated_runtime_seconds": 270,
  "speedup": null,
  "requires_approval": true,
  "agent_count": 5,
  "checkpoint_count": 0,
  "inputs": {
    "required": [
      {
        "id": "material_id", "label": "Material ID", "input_type": "text", "required": true,
        "options": null, "default": null, "help": "Material identifier from the materials database.",
        "placeholder": null, "rows": null, "min": null, "max": null, "step": null,
        "unit": null, "example": "SS316"
      }
    ],
    "optional": [
      {
        "id": "context.operating_hours", "label": "Operating duration", "input_type": "number",
        "required": false, "options": null, "default": null,
        "help": "Expected operating duration in hours.", "placeholder": null, "rows": null,
        "min": null, "max": null, "step": 1, "unit": "h", "example": 8760
      }
    ]
  },
  "graph": {
    "workflow_id": "comprehensive_material_analysis",
    "mode": "dag",
    "nodes": [
      {
        "node_id": "analyze_radiation",
        "kind": "skill",
        "skill_id": "analyze_radiation_damage",
        "label": "Analyze Radiation Damage",
        "agent_name": "radiation-damage-analysis-agent",
        "is_final": false,
        "inputs": [
          { "port": "material_id", "source": "input.material_id", "optional": false },
          { "port": "context.temperature_c", "source": "input.context.temperature_c", "optional": false }
        ]
      },
      {
        "node_id": "synthesize_report",
        "kind": "skill",
        "skill_id": "synthesize_material_analysis",
        "label": "Synthesize Material Analysis",
        "agent_name": "synthesis-agent",
        "is_final": true,
        "inputs": [
          { "port": "tool_results.radiation", "source": "step.analyze_radiation.result", "optional": false },
          { "port": "context", "source": "input.context", "optional": true }
        ]
      }
    ],
    "edges": [
      { "edge_id": "comprehensive_material_analysis-e1", "from_node": "retrieve_material", "to_node": "analyze_radiation", "kind": "order", "port": null },
      { "edge_id": "comprehensive_material_analysis-e5", "from_node": "analyze_radiation", "to_node": "synthesize_report", "kind": "data", "port": "tool_results.radiation" }
    ]
  }
}
```

## `GET /api/commands` → `CommandListResponse`

The slash commands that the chat composer offers in its autocomplete
(`app/routers/commands.py`). The backend relays the client-agent's `GET /commands` list
live on each request. Nothing is cached or stored. The route uses the session cookie
(OpenAPI scheme `sessionCookie`). A request without a valid session answers `401`.

**Fields.** `CommandListResponse` carries `available` and `commands`. Each
`SlashCommand` row carries:

| field | meaning |
|---|---|
| `name` | The command's name, without the leading `/`. |
| `usage` | How to type the command, for example `/tasks [id]`. A workflow command's usage is `/<name> [details]`. |
| `description` | What the command does. A workflow command uses the template's `summary`, else its `display_name`. |
| `kind` | `builtin` for a command of the orchestrator, `workflow` for a workflow template's command. |

**Order.** The backend keeps the client-agent's order. The client-agent lists the
built-in commands first, in `SUPPORTED_SLASH_COMMANDS` order
(`agents/client-agent/orchestrator/debug_commands.py`). The workflow commands follow,
sorted by `name`. A workflow whose slug equals a built-in command name is left out, so
the built-in command wins.

**Degrade.** When the client-agent is unreachable, answers non-2xx, or sends a malformed
body (not JSON, not an object, or a row that fails `SlashCommand` validation), the route
still answers `200` with `available: false` and an empty `commands`, as
`GET /api/agents` does. The backend logs one warning.

```json
{
  "available": true,
  "commands": [
    { "name": "tasks", "usage": "/tasks [id]", "description": "List tasks, or inspect one with /tasks <id>.", "kind": "builtin" },
    { "name": "thermal_quick_check", "usage": "/thermal_quick_check [details]", "description": "Run the agent's thermal checks.", "kind": "workflow" }
  ]
}
```

```json
{ "available": false, "commands": [] }
```
