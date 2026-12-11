# 014 - User interactions and approvals

status: partial
sources: backend/app/services/interactions.py, backend/app/contract.py (Interaction, InteractionDecisionRequest), backend/app/config.py (interaction_*), backend/app/config.yml, backend/tests/test_interactions_store.py, frontend/src/pages/PageApprovalQueue.tsx, frontend/src/features/approval-queue/, docs/design/user-approval.md
depends-on: 003, 005, 012, 018

## Purpose
Lets a specialist agent stop mid-execution, ask its user a yes/no question, and wait for Accept
or Decline without touching Valkey. On devel only the backend record store and the wire models
exist. The routes, events and approval card are in open PRs #547–#553. The Approval Queue page
is a static placeholder that has no connection to this store.

## Requirements
- PLT-REQ-014-01: `InteractionStore.create` MUST refuse a `message` over 16 KiB (UTF-8) with
  status 413 and an empty or whitespace-only `message` with status 422.
- PLT-REQ-014-02: `create` MUST clamp `timeout_seconds` to between 1 second and
  `interaction_max_timeout_seconds` (default 3600) and set `expires_at` to the creation time
  plus the clamped timeout.
- PLT-REQ-014-03: `create` MUST give each record an id of `ia_` followed by 32 hex digits and
  return a random agent token once. The store MUST keep only the token's SHA-256 hash, and
  neither the hash nor the owning user id appears on the `Interaction` wire model.
- PLT-REQ-014-04: A task MUST have at most one pending interaction. A second `create` for the
  same `task_id` while one is pending MUST fail with 409. A task guard that names a request that
  is no longer pending MUST NOT block a new request; the new request takes the guard over.
- PLT-REQ-014-05: `create` MUST fail with 429 when the user already has
  `interaction_max_pending_per_user` (default 20) pending interactions, and concurrent creates
  MUST NOT exceed that cap.
- PLT-REQ-014-06: Each record MUST carry a per-task sequence number that counts the task's
  requests from 1.
- PLT-REQ-014-07: An interaction MUST leave `pending` only once, for one of `accepted`, `declined`,
  `expired` or `cancelled`, through an atomic compare-and-set. A resolve of a record that is no
  longer pending MUST raise `NotPending` with the record's actual state, and a resolve of an
  unknown id MUST fail with 404.
- PLT-REQ-014-08: Any read of a pending record past its `expires_at` MUST first resolve it to
  `expired` with `resolved_by="timeout"`, so expiry needs no sweeper and no agreement between
  agent and backend clocks.
- PLT-REQ-014-09: `answer` MUST return 404 when the record is missing or belongs to another
  user, and otherwise resolve it to `accepted` or `declined` with `resolved_by="user"`.
- PLT-REQ-014-10: `get_for_agent` MUST return 404 unless the caller's agent name equals the
  record's `agent` and the presented agent token matches the stored hash (constant-time compare).
- PLT-REQ-014-11: `cancel_for_task` MUST resolve the task's pending interaction to `cancelled`
  (default `resolved_by="system"`) and MUST return `None` without error when the task has none.
- PLT-REQ-014-12: `wait` MUST return as soon as the record leaves `pending`, woken by a
  per-interaction notification, and otherwise return the still-pending record after the
  requested wait. That wait is capped at 60 seconds and at the time left before `expires_at`.
  It MUST fail with 404 when the record is missing at the start or disappears during the wait.
- PLT-REQ-014-13: Every record MUST stay readable for 24 hours past its timeout, so a resolved
  interaction remains available for conversation history.
- PLT-REQ-014-14: `list_pending` MUST return only the user's pending interactions, ordered by
  `created_at`, and drop ids whose record no longer exists from the user's pending set.
- PLT-REQ-014-15: The backend MUST expose agent routes `POST /v1/interactions` (create, after it
  checks the turn's user JWT and the user's ownership of the conversation),
  `GET /v1/interactions/{id}/answer?wait=` (200 once resolved, 204 while pending) and
  `DELETE /v1/interactions/{id}` (cancel). (unimplemented: PR #547, PPLT-390)
- PLT-REQ-014-16: The backend MUST expose browser routes `GET /api/interactions?state=pending`
  and `POST /api/interactions/{id}`, which returns 200 with the record, or 409 with the actual
  state when the interaction is no longer pending. (unimplemented: PR #547, PPLT-390)
- PLT-REQ-014-17: The backend MUST send `approval_requested` to the user's sessions on create and
  again on SSE reconnect, and `approval_resolved` when a record leaves `pending`. It MUST cancel
  the pending interactions of a specialist stream it loses. (unimplemented: PR #548, PPLT-391)
- PLT-REQ-014-18: The frontend MUST show an approval card in the conversation with Accept and
  Decline buttons, and a popup or browser notification when the conversation is not on screen.
  (unimplemented: PRs #550 and #551, PPLT-393)
- PLT-REQ-014-19: The Approval Queue page MUST render the checkpoint queue and the first
  checkpoint's details from static placeholder data, with no backend calls.

## Behavior
- PLT-BEH-014-01: GIVEN a task with a pending interaction WHEN the agent creates another for that task THEN the store refuses it with 409 and the user still has one pending interaction.
- PLT-BEH-014-02: GIVEN a pending interaction WHEN the user's Accept races a `cancel_for_task` THEN exactly one wins and the record's final state is that winner's.
- PLT-BEH-014-03: GIVEN a pending interaction past `expires_at` WHEN it is read THEN it is `expired` by `timeout`, `answer` raises `NotPending`, and `list_pending` no longer includes it.
- PLT-BEH-014-04: GIVEN an agent waiting with `wait(id, 5)` WHEN the user declines THEN the wait returns `declined` on the notification, before its timer runs out.
- PLT-BEH-014-05: GIVEN a pending interaction 0.05 s before expiry WHEN an agent waits 5 s THEN the wait ends at expiry and returns `expired`.
- PLT-BEH-014-06: GIVEN a task whose first interaction was answered WHEN it asks again THEN the new record has a new id and sequence number 2.
- PLT-BEH-014-07: GIVEN alice's pending interaction WHEN mallory answers it THEN the store returns 404, the same response as for an unknown id.

## Interfaces
- `app.services.interactions.InteractionStore(redis)`: `create(*, user_id, agent, conversation_id, task_id, skill, message, timeout_seconds) -> Created(record, agent_token)`, `get(id)`, `get_for_agent(id, *, agent, agent_token)`, `list_pending(user_id)`, `resolve(id, state, by)`, `answer(id, *, user_id, accept)`, `cancel_for_task(task_id, by="system")`, `wait(id, wait_seconds)`
- `InteractionError(status, detail)`, `NotPending(record)`
- Wire models (`app/contract.py`): `Interaction` {`id`, `kind`="approval", `conversation_id`, `task_id`, `turn_id`, `agent`, `skill`, `message`, `state`, `created_at`, `expires_at`, `resolved_at`, `resolved_by`}; `InteractionDecisionRequest` {`decision`: `accept` | `decline`}
- `InteractionState`: `pending | accepted | declined | expired | cancelled`; `InteractionResolvedBy`: `user | timeout | agent | system`
- Valkey keys: `interaction:{id}` (hash), `user:interactions:{sub}` (pending set), `task:interaction:{task_id}` (guard), `task:interaction-seq:{task_id}`, channel `interaction:{id}:resolved`
- Env / `config.yml`: `PROMETHEUS_INTERACTION_MAX_TIMEOUT_SECONDS` / `interaction-max-timeout-seconds` (3600), `PROMETHEUS_INTERACTION_MAX_PENDING_PER_USER` / `interaction-max-pending-per-user` (20); both positive integers
- Frontend: `PageApprovalQueue` at `/approval-queue` (route owned by spec 018), `LayoutApprovalQueue`

## Constraints
- Every write is a Valkey `WATCH`/`MULTI` transaction with bounded retries. A create that keeps
  conflicting raises `WatchError` and creates nothing.
- Interaction state lives only in Valkey behind the backend. Agents reach it only through the
  planned `/v1/interactions` routes, never directly.
- Times are ISO 8601 UTC strings with a `Z` suffix, taken from the backend clock.

## Out of scope / Non-goals
- The SDK helper `request_user_approval` and the A2A pause event (`sdk/specs`, PR #549).
- The client-agent relay of `metadata.interaction` (spec 015, PR #552).
- Plan approval and `requires_approval` skills (specs 006 and 015).
- Questions other than yes/no, and signed approvals (User Proof Chain).

## Open questions
- Nothing on devel calls `InteractionStore`, and `require_agent_caller` (spec 012) has no route
  that uses it yet. The `app/contract.py` section heading names `GET/POST /api/interactions`, but
  neither route exists and `CONTRACT.md` has no interactions section.
- `Interaction.turn_id` is never set: `create` takes no turn id, so it is always null on devel.
- The design doc says the loser of a race gets 409. The store raises `NotPending` and leaves the
  status mapping to the routes in #547. PR #477 describes the task guard as `SET NX`, but the
  code uses a `WATCH`/`MULTI` transaction.
- No sweeper exists: a pending record that is never read stays in the user's pending set
  (counting toward the cap) until that user's next `create` or `list_pending` expires it.
- The Approval Queue page (Figma E.1, PR #376) shows checkpoint review data with Reject,
  Request Revision and Approve buttons that do nothing. Nothing decides whether it will list
  interactions.
- `docs/design/user-approval.md` still says "Design, not built", though the store is built.
- No test yet: PLT-REQ-014-02, PLT-REQ-014-03, PLT-REQ-014-13.
