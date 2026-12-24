# 006 - Chat turns and turn delivery

status: implemented
sources: backend/app/routers/chat.py, backend/app/services/chat.py, backend/app/a2a_client.py, backend/app/contract.py (ChatStatus, FormField, ChatMessageRequest/Response, TurnStateResponse), backend/app/sessions.py (turn state, needs_info counter), backend/CONTRACT.md, backend/tests/test_chat_turn.py, backend/tests/test_turn_delivery.py, backend/tests/test_a2a_client.py, backend/tests/test_contract_matrix.py
depends-on: 003, 005, 007, 009, 010, 011

## Purpose

One chat turn is one non-blocking `POST /api/chat/messages`: the backend relays it to the
client-agent over A2A, maps the agent's final `ConversationResponse` to the frontend wire shape,
and delivers the result by a client-chosen `turn_id`, so a dropped POST reply never strands the page.

## Requirements

- PLT-REQ-006-01: `POST /api/chat/messages` and `GET /api/chat/turns/{turn_id}` MUST answer 401
  without a valid session cookie.
- PLT-REQ-006-02: `POST /api/chat/messages` MUST answer 422 when the trimmed `query` is empty and
  the body has no `followup_answers`, no `plan_approved`/`plan_rejected` and no `upload_ids`.
- PLT-REQ-006-03: A turn with uploads and a blank query MUST be sent with the query
  `Please process the uploaded file(s).`
- PLT-REQ-006-04: The conversation id MUST come from the session binding, never from the request
  body; a session with no binding MUST get a fresh one minted atomically before the turn runs.
- PLT-REQ-006-05: `turn_id` MUST match `^[A-Za-z0-9-]{8,64}$` (422 otherwise); when absent the
  server MUST mint a UUID. The response, its status events and its `turn_done` MUST carry it.
- PLT-REQ-006-06: A `turn_id` this session already used MUST get 409 and MUST NOT run the agent.
- PLT-REQ-006-07: A started turn MUST be recorded as `running` under `session:{sid}:turn:{turn_id}`
  with a 60 s lease that the turn's worker renews every 20 s on a timer (not on status lines);
  renewal MUST stop when the agent call ends or the request is cancelled.
- PLT-REQ-006-08: A finished turn MUST be stored as `done` with its mapped response for 3600 s;
  a failure to store it MUST NOT change the POST reply (still 200) or suppress `turn_done`.
- PLT-REQ-006-09: Any exception from the agent call MUST yield HTTP 200 with `status: "error"` and
  a message starting `Error communicating with agent:`, stored and announced like any other result.
- PLT-REQ-006-10: Every finished turn, error ones included, MUST publish exactly one `turn_done`
  event (spec 007) to the session whose `response` equals the POST reply body.
- PLT-REQ-006-11: `GET /api/chat/turns/{turn_id}` MUST return `{state: "running", response: null}`
  for a running turn and `{state: "done", response}` for a stored one, and MUST answer 404 for a
  turn this session never started, whose lease or result expired, that belongs to another
  session, or whose stored state is unparseable.
- PLT-REQ-006-12: The relay MUST POST a JSON-RPC 2.0 `SendStreamingMessage` to `CLIENT_AGENT_URL`
  with `Authorization: Bearer <AGENT_SECRET>`, `A2A-Version: 1.0`, `Accept: text/event-stream,
  application/x-ndjson`, a UUID request id, and a `ROLE_USER` message with a UUID `messageId`,
  `contextId` = conversation id, one text part and `configuration.returnImmediately = false`.
- PLT-REQ-006-13: The text part MUST be a JSON `ConversationRequest` with `query` and
  `conversation_id`, plus `artifacts`, `followup_answers`, `plan_approved`, `plan_rejected`,
  `workflow_id` and `uploaded_files` only when truthy; `artifacts` MUST be the session's catalog.
- PLT-REQ-006-14: The relay MUST carry the identity JWT minted per turn for the session's user
  (spec 003) as message metadata `userToken`, and omit it when minting yields none.
- PLT-REQ-006-15: The relay MUST reject (as an error turn) a final task whose `status.message.parts`
  is not exactly one part with only `text`/`metadata`/`filename`/`mediaType`, whose text is not
  JSON, or whose JSON is not an object with `status`.
- PLT-REQ-006-16: `ChatStatus` MUST equal the set of `prometheus_api` `ConversationStatus` values
  and each status MUST map to the same `ChatStatus`; an out-of-vocabulary status MUST degrade to
  `answer`, never a 500.
- PLT-REQ-006-17: Final text MUST appear only in `report` for `completed` and only in
  `response_text` for `answer`/`recommendation`, taken from report, then response_text, then
  message, else `N artifact(s) ready.`; `follow_up_suggestions` MUST come from `message_metadata`.
- PLT-REQ-006-18: `needs_info` MUST carry `followup_questions` normalized to `FormField`s: `id`
  from `field`/`id`/`question`, `label` from `question`/`label`, `input_type` from
  `type`/`input_type` with unknown types as `text`, `required` default true, scalar options as
  `{label, value}`, `help` from `description`/`help`.
- PLT-REQ-006-19: `needs_info`, `completed`, `answer` and `recommendation` MUST carry the turn's
  `new_artifacts` shaped per spec 010 minus user-upload echoes (none on slash-command turns), and
  MUST persist a non-empty `artifacts` catalog onto the session; an empty list MUST NOT wipe it.
- PLT-REQ-006-20: More than 5 consecutive `needs_info` turns in a conversation MUST return
  `answer` asking the user to restate (keeping that turn's artifacts) and reset the counter; any
  other status MUST reset it.
- PLT-REQ-006-21: `plan_ready` MUST carry `plan` (default `{}`) and `auto_approve` equal to the
  `auto-approve-steps` config value.
- PLT-REQ-006-22: `backgrounded` MUST register `message_metadata.task_id` as an awaited task of the
  session and return it as `task_id`; without a task id nothing is registered.
- PLT-REQ-006-23: The relay MUST target the conversation the session was bound to when the turn
  started; the turn's session writes (catalog, follow-up counter, awaited task) MUST be skipped if
  the session was rebound meanwhile, while the response is still returned.
- PLT-REQ-006-24: Resuming a paused turn MUST be a new POST with a new `turn_id` whose
  `followup_answers` (keyed by `FormField.id`) or `plan_approved`/`plan_rejected` are forwarded
  unchanged; the backend MUST hold no paused-turn state of its own.

## Behavior

- PLT-BEH-006-01: GIVEN a finished turn whose POST reply was dropped WHEN the client reads
  `GET /api/chat/turns/{turn_id}` THEN it gets `done` with the same body the POST returned.
- PLT-BEH-006-02: GIVEN the worker running a turn dies WHEN 60 s pass THEN the turn reads 404.
- PLT-BEH-006-03: GIVEN a retried POST with an already-sent `turn_id` WHEN it arrives THEN it gets
  409 and the agent runs once.
- PLT-BEH-006-04: GIVEN "New chat" rebinds the session mid-turn WHEN the old turn's response
  arrives THEN the new conversation's catalog is untouched and the response is still returned.

## Interfaces

- `POST /api/chat/messages` body `ChatMessageRequest {query, followup_answers?, plan_approved,
  plan_rejected, workflow_id?, upload_ids?: UploadDescriptor[] (spec 009), turn_id?}` →
  `ChatMessageResponse {turn_id, status, message?, followup_questions?, plan?, auto_approve,
  report?, response_text?, artifacts?: ArtifactMeta[] (spec 010), recommended_materials?,
  follow_up_suggestions?, task_id?}`; 409, 422.
- `GET /api/chat/turns/{turn_id}` → `TurnStateResponse {turn_id, state: running|done, response?}`; 404.
- `ChatStatus`: `needs_info, plan_ready, executing, completed, recommendation, answer, backgrounded, error`.
- `FormField {id, label, input_type: text|number|email|password|date|datetime|textarea|select|checkbox,
  required, options?, default?, help?, placeholder?, rows?, min?, max?, step?}`.
- Valkey: `session:{sid}:turn:{turn_id}` (STRING JSON, `{state}` or `{state, response}`).
- Config: `CLIENT_AGENT_URL` (`agent-url`), `AGENT_SECRET`, `auto-approve-steps`.

## Constraints

- Turn state is per session id, so another login (or tab with another session) cannot read it.
- The A2A HTTP timeout is 900 s per operation; there is no total bound on a turn's duration.
- Mesh artifacts are enriched before shaping (spec 011); enrichment never fails a turn.

## Out of scope / Non-goals

- How the frontend settles a turn and when it reads the turn state (spec 019); the client-agent's
  side of forms and approval (spec 015); `/v1/interactions` approvals (spec 014).
- Turns that survive a worker restart: a cancelled turn's lease just expires (not built).

## Open questions

- `executing` is mapped, but no producer was found in the client-agent; possibly dead.
- `plan_ready`, `executing` and `error` turns drop the turn's artifacts (known gap from PR #512).
- While a POST is still validating, `GET /api/chat/turns/{id}` reads 404 ("not started yet"),
  indistinguishable from a dead turn; CONTRACT.md tells clients to wait for the POST.
- No test yet: PLT-REQ-006-14.
