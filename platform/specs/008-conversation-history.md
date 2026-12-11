# 008 - Conversation history

status: implemented
sources: backend/app/routers/conversations.py, backend/app/conversation_state.py, backend/app/contract.py (Conversation* models, TaskNodeOut), backend/app/task_events.py (build_task_tree), backend/CONTRACT.md "Chat history", backend/tests/test_conversations.py, backend/tests/test_conversation_tasks.py
depends-on: 001, 003, 005, 010, 011, 016

## Purpose
Lets a signed-in user browse, reopen, rename and soft-delete their own past conversations and
read their background-task tree (used by the history sidebar, spec 019). The client-agent owns
the conversation document; the backend only reads it and keeps user edits in its own hash.

## Requirements
- PLT-REQ-008-01: Every `/api/conversations/*` route MUST require a valid session cookie and
  answer 401 without one.
- PLT-REQ-008-02: Ownership MUST be keyed on the session JWT's `sub`, which is the
  `users.username` (spec 001; OIDC users get theirs at provisioning, spec 004). A user owns a
  conversation iff its id is in the Valkey set `user:convs:{sub}`.
- PLT-REQ-008-03: The backend MUST NOT write `user:convs:*`. The client-agent adds the
  conversation on the first turn, under the user id it verified from the RS256 identity token
  the backend minted for that same `sub` (specs 003, 016).
- PLT-REQ-008-04: Every per-conversation route (detail, resume, rename, delete, tasks) MUST
  answer 404 `Conversation not found`, never 403, when the id does not exist, the caller does
  not own it, or Valkey is unreachable. A guess MUST NOT reveal that another user's id exists.
- PLT-REQ-008-05: Detail, resume and tasks MUST also answer 404 for a soft-deleted
  conversation, so a tab that remembers its id cannot reopen it or append a turn to it.
- PLT-REQ-008-06: `GET /api/conversations/recent` MUST return only the caller's conversations,
  minus soft-deleted ones, sorted by the timestamp of the last history entry, newest first,
  and cut to `limit` only after sorting. `limit` defaults to 20 and MUST be 1..100, else 422.
- PLT-REQ-008-07: When Valkey is unreachable, `recent` MUST answer 200 with
  `{available: false, conversations: []}`.
- PLT-REQ-008-08: The effective title MUST be the user rename (`conv:meta:{id}.title_override`)
  if set, else the client-agent's LLM title (`conversation:{id}.title`), else the raw first
  query (`user_query`).
- PLT-REQ-008-09: A summary row's `pending` MUST be true only while `agent:status:{id}` has
  `final` false.
- PLT-REQ-008-10: A summary row's `status` MUST be `completed` when the document has a
  `final_report`, else `plan_ready` when `awaiting_approval`, else `needs_info` when
  `missing_info`, else `unknown`.
- PLT-REQ-008-11: The detail transcript MUST keep only `conversation_history` entries with role
  `user` or `assistant` and non-empty content, in stored order, as
  `{role, content, timestamp, artifact_ids}`.
- PLT-REQ-008-12: Adjacent entries of the same turn (same `turn_id`, or both untagged) with the
  same role and identical content MUST collapse into one message that keeps the union of both
  `artifact_ids`. Identical replies in different turns MUST stay separate.
- PLT-REQ-008-13: Detail `artifacts` MUST be the conversation's catalog
  (`artifacts:conv:{id}:by_id`), mesh-enriched (spec 011) and shaped as `ArtifactMeta`
  (spec 010), with user uploads (`metadata.source == "user-upload"`) left out.
- PLT-REQ-008-14: `POST /{id}/resume` MUST rebind the caller's session to the conversation,
  seeding the session catalog with the full catalog including user uploads, before mesh
  enrichment runs, and MUST return the same detail shape as `GET /{id}`.
- PLT-REQ-008-15: Resume MUST honour an optional `bind_seq`: a rebind whose seq is not greater
  than the last one applied leaves the session where it is and still answers 200 (ordering
  rules: spec 005).
- PLT-REQ-008-16: After enrichment, resume MUST write the enriched catalog back to the session
  only if the session is still on this conversation and its catalog is still the one resume
  seeded.
- PLT-REQ-008-17: The resume response MUST carry `auto_approve_steps` from settings.
- PLT-REQ-008-18: `PATCH /{id}` MUST trim the title, reject an empty or whitespace-only one
  with 422, store it as `title_override`, and return a `ConversationSummary` with the id and
  new title.
- PLT-REQ-008-19: `DELETE /{id}` MUST be a soft delete: set `conv:meta:{id}.hidden` (plus
  `hidden_at`), answer 204, and leave `conversation:{id}` and its artifact catalog untouched.
- PLT-REQ-008-20: The backend MUST NOT write `conversation:{id}`. User edits live only in
  `conv:meta:{id}`, so a client-agent rewrite of the document cannot clobber them.
- PLT-REQ-008-21: `GET /{id}/tasks` MUST return the conversation's Task Graph as root turns,
  newest `created_at` first, each with its skill dispatches nested in `children`, without the
  `conversation_id` and `child_task_ids` fields. It MUST include orphan nodes, skip expired or
  corrupt nodes, and render each node at most once when the graph has a cycle.
- PLT-REQ-008-22: When the Task Graph read fails, `tasks` MUST answer 200 with
  `{available: false, conversation_id, tasks: []}`.

## Behavior
- PLT-BEH-008-01: GIVEN `c1` is in `user:convs:bob` WHEN alice calls GET, PATCH, DELETE,
  resume or tasks on `c1` THEN each answers 404.
- PLT-BEH-008-02: GIVEN alice owns `c1` and has never renamed or deleted it (empty meta hash)
  WHEN she calls detail, resume and tasks THEN each answers 200.
- PLT-BEH-008-03: GIVEN alice deleted `c1` WHEN she calls detail or resume THEN both answer 404
  and `recent` no longer lists it.
- PLT-BEH-008-04: GIVEN a document whose history logs one answer as `agent_response_*` and again
  as `final_report` with the same content WHEN detail is read THEN the answer appears once.
- PLT-BEH-008-05: GIVEN alice clicks conversation A (slow meshes) and then B WHEN A's resume
  finishes last THEN her session stays on B with B's catalog, and A's response is still 200.
- PLT-BEH-008-06: GIVEN a task of `c1` writes a newer catalog while resume converts meshes WHEN
  resume finishes THEN the session keeps the newer catalog.
- PLT-BEH-008-07: GIVEN alice renamed `c1` WHEN detail is read THEN its `title` is the rename.

## Interfaces
- `GET /api/conversations/recent?limit=` -> `ConversationHistoryResponse {available,
  conversations: [ConversationSummary {conversation_id, title, query, status, timestamp,
  pending}]}`
- `GET /api/conversations/{id}` -> `ConversationDetailResponse {conversation_id, title,
  profile, auto_approve_steps, messages: [ConversationMessage {role, content, timestamp,
  artifact_ids}], artifacts: [ArtifactMeta]}`
- `POST /api/conversations/{id}/resume`, optional body `ConversationResumeRequest {bind_seq}`
  -> `ConversationDetailResponse`
- `PATCH /api/conversations/{id}`, body `{title}` -> `ConversationSummary`; `DELETE` -> 204
- `GET /api/conversations/{id}/tasks` -> `ConversationTasksResponse {available,
  conversation_id, tasks: [TaskNodeOut]}` (node fields: CONTRACT.md "Chat history")
- Valkey keys read: `user:convs:{sub}` (SET), `conversation:{id}`, `artifacts:conv:{id}:by_id`,
  `agent:status:{id}`, `tasks:graph|roots|node:*`. Written: `conv:meta:{id}` (HASH:
  `title_override`, `hidden`, `hidden_at`).

## Constraints
- `recent` reads every conversation in the user's set and sorts in memory; there is no sorted
  index, so cost grows with the user's conversation count.
- Task nodes expire after `TASK_NODE_TTL` (24 h); catalog and document do not expire.

## Out of scope / Non-goals
- Hard delete, undelete, and deleting catalogs with their conversations (tracked in #525).
- Sharing conversations between users. Cancelling tasks.

## Open questions
- Identity fallback mismatch: with no signing key and `USER_IDENTITY_REQUIRED=false`, the
  client-agent records owner `local` while the backend checks `user:convs:{username}`, so
  history is empty and every per-conversation route 404s in that mode.
- `GET /{id}` always returns `auto_approve_steps: false`; only resume sets it.
- PATCH does not check `hidden`, so renaming a soft-deleted conversation answers 200.
- `set_hidden(False)` (undelete) exists but no route uses it.
- The global `conversation:*` listing scan runs only for an empty user id: dead path.
- No test yet: PLT-REQ-008-10, PLT-REQ-008-17, PLT-BEH-008-07.
