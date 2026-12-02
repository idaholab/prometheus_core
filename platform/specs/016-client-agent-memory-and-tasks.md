# 016 - Client-agent conversation memory, task graph and background tasks

status: implemented
sources: agents/client-agent/conversation_store.py, agents/client-agent/task_graph.py, agents/client-agent/orchestrator/task_tracking.py, agents/client-agent/orchestrator/service.py (_execute, uploads, artifacts), agents/client-agent/orchestrator/agent_loop.py (upload_note, recent_skill_inputs, llm_view), agents/client-agent/artifact_handling.py, agents/client-agent/file_upload_handler.py, docs/dev-docs/background-tasks.md, docs/docs/dev-docs/agent-loop-orchestration.md, agents/client-agent/tests/ (test_task_graph, test_task_tracking, test_background_tasks, test_turn_artifacts, test_service_turn_artifacts, test_artifact_handling, test_stage_upload_endpoint, test_agent_loop, test_service)
depends-on: 009, 015

## Purpose
What the client-agent remembers across turns: the conversation document, the per-conversation Task
Graph with percolation and background detach, the artifacts each turn produced, and user uploads
turned into catalog artifacts. The backend reads these for history, tasks and delivery.

## Requirements
- PLT-REQ-016-01: A conversation MUST be one JSON document at `conversation:{id}`, written in one
  `WATCH`/`MULTI` transaction that retries on conflict, never overwritten wholesale.
- PLT-REQ-016-02: Every history entry and LLM message MUST be tagged with the `turn_id` (messages also
  `turn_started_at`) of the turn that first stored it; an untagged one read back MUST read as
  `legacy`.
- PLT-REQ-016-03: A store MUST keep other turns' history from the stored document and this turn's from
  its copy, interleaved by timestamp; LLM messages MUST stay one contiguous block per turn, ordered
  by turn start, trimmed to 80 messages at a user-message boundary.
- PLT-REQ-016-04: The other top-level fields MUST belong to the newest-started turn, except that a late
  turn that leaves pending input (`missing_info`, unfinished `pending_calls` or `awaiting_approval`)
  MUST take them from a newer turn that left none. A stored title MUST never be cleared.
- PLT-REQ-016-05: A new user turn MUST be stored before the LLM runs, so history lists it mid-turn; a
  failure of that early store MUST NOT fail the turn, and the final store MUST keep one user entry.
- PLT-REQ-016-06: Before every LLM call the transcript MUST give each tool call exactly one result
  directly after its assistant message, substituting a `not_executed` result where none exists,
  dropping results without a call, and stripping the turn tags.
- PLT-REQ-016-07: The system prompt MUST list the artifact catalog (id, name, mime type, description)
  and, per skill still in the catalog, its newest successful inputs from every history entry's
  `tool_inputs` (at most 20 skills, 400 characters each), cut to the skill's current input schema.
- PLT-REQ-016-08: On each turn with a verified `user_id`, the client-agent MUST answer `status: error`
  when another user owns the conversation, else record the owner (`conv_owner:{id}`, set once) and
  add the id to `user:convs:{user_id}` (spec 008).
- PLT-REQ-016-09: Task Graph nodes MUST live at `tasks:node:{conv}:{task_id}`, indexed by
  `tasks:graph:{conv}` (set) and `tasks:roots:{conv}` (list), refreshed to `TASK_NODE_TTL` (default
  86400 s) on every save. A Task Graph failure MUST be logged and never fail the request.
- PLT-REQ-016-10: A node's effective state MUST be its own failure state if it has one; else `working`
  while any child is non-terminal; else `failed` when its own work completed, it is `fail_fast` and
  a child failed; else its own state. A change MUST re-reconcile the parent, depth-capped at 64.
- PLT-REQ-016-11: A node waiting on children MUST record their ids in `waiting_on` and carry `waiting
  on <title> — <status>` for the deepest still-running descendant as its status message.
- PLT-REQ-016-12: Each change MUST publish one event on `tasks:events:{conv}`: `node-created`,
  `node-updated`, `node-completed` (became terminal) or `node-failed`, with `root_task_id` on
  updates.
- PLT-REQ-016-13: A turn's root node MUST be created only on its first dispatch; each dispatch MUST
  create a `working` child under the innermost dispatching node, finalized as `completed` (with the
  first artifact id as `result_ref`), `failed` or `input-required`, and streamed progress MUST
  update it.
- PLT-REQ-016-14: A resume MUST reuse its original node and root, and MUST raise unless both ids are
  given, the node exists, belongs to the same skill, is `input-required`, and its root matches.
- PLT-REQ-016-15: The root's own state MUST become `failed` on an `error` response and `completed` on
  `completed`, `answer` or `needs_info`, so an input-required child keeps it non-terminal.
- PLT-REQ-016-16: Each turn MUST have a `turn_id` that stays fixed when a resume rewrites its root
  id, and MUST collect, in order without repeats, the artifact ids its dispatches report and its
  uploads create, including those from tasks the turn spawns; recording outside a turn is a no-op.
- PLT-REQ-016-17: A turn MUST detach when `PROMETHEUS_BACKGROUND_DEADLINE_SECONDS` (blank, invalid or
  <= 0 disables it) passes, or when a streaming agent's status carries `metadata.background`,
  answering `backgrounded` with `message_metadata.task_id` set to the root, flagged background.
- PLT-REQ-016-18: The detached turn MUST run to completion, store its response payload at
  `tasks:result:{conv}:{root}` and finalize the root; a crash MUST mark the root `failed` with the
  error and emit "Background task failed: <error>".
- PLT-REQ-016-19: Every response MUST carry `artifacts` (the conversation catalog, at most 50) and
  `new_artifacts`: this turn's produced ids plus response-JSON artifacts new to the catalog,
  resolved in it, newest first. It MUST NOT be a catalog diff. A slash command and the
  `backgrounded` notice MUST carry none; the background finisher reports them.
- PLT-REQ-016-20: Artifacts in a response with a name and a `uri` or `json_body` MUST be registered in
  the conversation scope, except `conversation_message` entries; a foreign conversation id MUST be
  kept as `metadata.source_conversation_id`.
- PLT-REQ-016-21: The produced ids MUST be stamped on the turn's last assistant history entry with
  content (its final report, or the form message of a `needs_info` turn), keeping existing ids and
  skipping repeats; with no such entry nothing MUST be written.
- PLT-REQ-016-22: Catalog merges MUST key on `artifact_id`, keep first-seen order, and drop entries
  without an id or a name. `x_artifact_ref`, `x-artifact-ref` or `artifact_ref` set to `single`,
  `multiple` or true MUST mark an input field as an artifact reference.
- PLT-REQ-016-23: `POST /uploads/stage` MUST stream the raw body to a 32-hex staging id, answer 413
  when `Content-Length` or the streamed size exceeds the limit, and 500 on other write errors,
  deleting partial bytes. The name MUST be the basename of `name` (or `X-Upload-Name`), default
  `upload`; the user id stamp follows PLT-REQ-009-13.
- PLT-REQ-016-24: A turn's `uploaded_files` MUST each be resolved from staging (checks per
  PLT-REQ-009-15), described by one `medium` LLM call (fallback "User-uploaded <type label>:
  <name>"), stored with `send_deeplynx_artifact` tagged `user-upload` (`metadata.source:
  user-upload`), and deleted from staging whether stored or rejected.
- PLT-REQ-016-25: The stored ids MUST join the request catalog and the turn's produced ids; files not
  stored (or DeepLynx not configured) MUST be reported in a status update and listed as
  `received_files`. Malformed upload entries MUST be skipped.
- PLT-REQ-016-26: The model MUST see "[Files uploaded with this message: <id> (<name>)]" and "[Files
  received but not stored: <names>]" in the new user message, or in the result of the pending call
  the reply answers or supersedes.

## Behavior
- PLT-BEH-016-01: GIVEN turn A detached and newer turn B left no form WHEN A ends at a form THEN the
  stored document holds A's form, and B's history entries are kept.
- PLT-BEH-016-02: GIVEN a root with a running child WHEN the child completes THEN the root completes
  and a `node-completed` event names it.
- PLT-BEH-016-03: GIVEN a turn that echoes older artifact `a1` and produces `a2` WHEN it ends THEN
  `new_artifacts` is `[a2]` and `artifacts` holds both.

## Interfaces
- `POST /uploads/stage?name&mime_type&conversation_id&user_token` (raw body, bearer `AGENT_SECRET`)
  -> `{upload_id, name, mime_type, size_bytes, conversation_id, user_id, created_at}`; 413, 500.
- Valkey: `conversation:{id}`, `conv_owner:{id}`, `user:convs:{user}`, `tasks:node|graph|roots|
  result:*`, pub/sub `tasks:events:{conv}`.
- `TaskNode` (fields in docs/dev-docs/background-tasks.md); states `submitted`, `working`,
  `input-required`, `completed`, `failed`, `canceled`, `rejected`.
- Env: `PROMETHEUS_BACKGROUND_DEADLINE_SECONDS`, `TASK_NODE_TTL`, `PROMETHEUS_STAGED_UPLOAD_DIR`.

## Constraints
- Artifact identity is `artifact_id`, never a name. A detached turn lives in process memory only.

## Out of scope / Non-goals
- The loop and pauses (spec 015); backend history and task routes (008); upload ingress (009).

## Open questions
- `plan_ready` leaves the root's own state `working`; nothing finalizes it if the plan is rejected.
- With no signing key and `USER_IDENTITY_REQUIRED=false` the SDK verifies `local`, so the owner is
  `local` while the backend reads `user:convs:{username}` (spec 008).
- Detached turns do not survive a client-agent restart (background-tasks.md, Phase 2b).
- A partial DeepLynx failure computes `received_files` by file name, against the identity rule.
- No test yet: PLT-REQ-016-08, PLT-REQ-016-23, PLT-REQ-016-25.
