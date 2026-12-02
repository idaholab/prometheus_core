# 007 - Event stream

status: implemented
sources: backend/app/routers/events.py, backend/app/services/events.py, backend/app/task_events.py, backend/app/routers/chat.py (status publishing), backend/app/contract.py (ServerEvent), backend/app/main.py (event_bus), backend/CONTRACT.md, backend/README.md (Multi-worker), backend/tests/test_events.py, backend/tests/test_a2a_client.py (task_events helpers)
depends-on: 005, 006

## Purpose

One long-lived SSE stream per browser connection, `GET /api/events`, carries a session's live
turn status, turn results and background-task progress and completion. A Valkey-backed event bus
fans events out, so the worker running a turn and the worker holding the tab need not be the same.

## Requirements

- PLT-REQ-007-01: `GET /api/events` MUST answer 401 without a valid session cookie.
- PLT-REQ-007-02: The route MUST subscribe to Valkey before committing the response and MUST
  answer 503 `Event stream is unavailable (state store unreachable).` when that subscribe fails.
- PLT-REQ-007-03: The stream MUST be `text/event-stream` with `Cache-Control: no-cache` and
  `X-Accel-Buffering: no`.
- PLT-REQ-007-04: After 15 s with no event the stream MUST send the comment `: ping`.
- PLT-REQ-007-05: The stream's first chunk MUST be the comment `: connected`; each event after it
  MUST be framed `event: <type>`, `data: <event JSON>`, blank line, with `<type>` the event's `type`.
- PLT-REQ-007-06: Events MUST be one of `status`, `task_progress`, `task_done`, `turn_done`
  (shapes under Interfaces); heartbeats are comments, never JSON events.
- PLT-REQ-007-07: A published event MUST reach every open stream of that session id, on any
  worker, exactly once, and MUST NOT reach streams of other sessions.
- PLT-REQ-007-08: An event published while the session has no open stream MUST be dropped, not
  kept for a later stream.
- PLT-REQ-007-09: Each worker MUST hold at most one Valkey subscription per session id, also when
  that session's first streams connect concurrently, and MUST drop it when its last local stream closes.
- PLT-REQ-007-10: When a worker's subscription for a session dies, that worker MUST end all of
  its streams for the session and forget the subscription, so the next stream subscribes afresh.
- PLT-REQ-007-11: Each stream's queue MUST hold at most 1000 events and MUST drop the oldest on overflow.
- PLT-REQ-007-12: Each status line of a running turn MUST be published as a `status` event with
  the turn's `turn_id`, the line as `message`, and `history` = the turn's lines so far with blank
  lines and consecutive duplicates dropped, capped at the last 50.
- PLT-REQ-007-13: Publishing MUST NOT raise on a Valkey error, so a failed `status` or `turn_done`
  publish never fails or alters the turn.
- PLT-REQ-007-14: A worker MUST run one background-task subscriber per session id, started by the
  session's first local stream and cancelled when its last local stream closes.
- PLT-REQ-007-15: The task subscriber MUST listen on `tasks:events:{conversation_id}` for the
  conversation the session is bound to when it starts, and MUST act only on events whose
  `task_id` equals `root_task_id` (or has none) for a task the session awaits.
- PLT-REQ-007-16: A non-terminal root event MUST become a `task_progress` event delivered to that
  worker's local streams only (never published), with blank messages and consecutive repeats dropped.
- PLT-REQ-007-17: Terminal task states MUST be exactly `completed`, `failed`, `canceled`, `rejected`.
- PLT-REQ-007-18: A terminal task MUST be announced at most once across all workers, by
  atomically removing it from the session's awaited set; whoever removes it announces.
- PLT-REQ-007-19: A `completed` announcement MUST carry in `response` the result stored at
  `tasks:result:{conversation_id}:{task_id}`, mapped exactly as a chat turn (spec 006) with the
  task id as `turn_id`; other terminal states MUST carry `response: null` and the message
  `Background task ended (<state>).`
- PLT-REQ-007-20: If an announcement fails or is cancelled after the claim, the task MUST be put
  back in the awaited set (when the session is still on that conversation).
- PLT-REQ-007-21: When the task subscriber starts, it MUST read each awaited task's node at
  `tasks:node:{conversation_id}:{task_id}` once, announce terminal ones, and emit the node's
  `last_status_message` as `task_progress` for running ones.
- PLT-REQ-007-22: After a turn returns `backgrounded`, the backend MUST read the task's node once
  and announce it if already terminal, but only when some worker has a stream open for the
  session; otherwise the task MUST stay awaited.
- PLT-REQ-007-23: The open-stream check for that reconcile MUST answer "yes" when Valkey cannot
  be asked (fail open).
- PLT-REQ-007-24: A failing task subscription MUST end only background notifications; the stream
  MUST stay open and keep delivering other events.
- PLT-REQ-007-25: The stream MUST NOT replay missed events (no event ids, `Last-Event-ID`
  ignored); a reconnecting client recovers turns via `GET /api/chat/turns/{turn_id}` (spec 006)
  and background tasks via the subscriber's start-up node read.

## Behavior

- PLT-BEH-007-01: GIVEN two tabs of one session held by two workers WHEN a turn publishes a
  `status` event THEN each tab receives it once.
- PLT-BEH-007-02: GIVEN Valkey restarts after the stream's 200 WHEN the relay dies THEN the stream
  ends cleanly and the browser's `EventSource` reconnects and subscribes again.
- PLT-BEH-007-03: GIVEN a backgrounded task finished before any stream subscribed WHEN a stream
  opens THEN exactly one `task_done` is delivered for it.
- PLT-BEH-007-04: GIVEN a terminal task event and a start-up node read race WHEN both see it
  terminal THEN only one `task_done` is emitted.

## Interfaces

- `GET /api/events` → 200 `text/event-stream`; 401; 503.
- `status {type, turn_id, message, history?: string[]}`; `task_progress {type, task_id, message}`;
  `task_done {type, task_id, state, message?, response?: ChatMessageResponse}`;
  `turn_done {type, turn_id, response: ChatMessageResponse}` (spec 006).
- Valkey pub/sub `sse:{sid}` (bus) and `tasks:events:{conversation_id}` (client-agent producer,
  events `{task_id, root_task_id?, state, message?}`); reads `tasks:node:{conversation_id}:{task_id}`,
  `tasks:result:{conversation_id}:{task_id}`; awaited set `session:{sid}:awaited` (spec 005).

## Constraints

- No per-session state in process memory beyond the per-worker relay, queues and subscriber; the
  bus is `app.state.event_bus`, created in the lifespan.
- Proxies must not buffer `/api/events` (nginx `proxy_buffering off`, long read timeout).
- Disconnects are noticed only between events or heartbeats (up to 15 s).

## Out of scope / Non-goals

- The frontend's `EventSource` handling and turn settling (spec 019); the task graph and how the
  client-agent writes task nodes and events (spec 016); `GET /api/conversations/{id}/tasks` (spec 008).

## Open questions

- `openapi.json` documents the 200 as `application/json` with an empty schema and omits the 503.
- The task subscriber binds to the conversation at stream start; if another tab of the same
  session rebinds it, this stream keeps listening to the old conversation until it reconnects.
- A `completed` task whose stored result is missing is announced with `response: null`.
- `Last-Event-ID` replay was deferred on purpose (E-4 in `docs/dev-docs/chainlit-migration-tasks/remediation/03-events-sse.md`).
- No test yet: PLT-REQ-007-02, PLT-REQ-007-03, PLT-REQ-007-04, PLT-REQ-007-13, PLT-REQ-007-23,
  PLT-REQ-007-24, PLT-REQ-007-25.
