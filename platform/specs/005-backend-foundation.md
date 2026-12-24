# 005 - Backend foundation

status: implemented
sources: backend/app/main.py, backend/app/config.py, backend/app/routers/health.py, backend/app/routers/config.py, backend/app/routers/sessions.py, backend/app/sessions.py, backend/app/redis_client.py, backend/app/conversation_state.py, backend/app/api_responses.py, backend/app/openapi.py, backend/scripts/export_openapi.py, backend/openapi/redocly.yaml, backend/README.md ("OpenAPI document", "Documenting a route", "Session state lives in Valkey", "Multi-worker"), backend/CONTRACT.md, backend/tests/test_health.py, backend/tests/test_config.py, backend/tests/test_sessions.py, backend/tests/test_openapi.py, backend/tests/test_contract_matrix.py, backend/tests/test_multi_worker.py, backend/tests/test_uvicorn_smoke.py, backend/tests/test_auth.py, backend/tests/test_events.py
depends-on: 001, 006, 007, 008

## Purpose
The shared base of the FastAPI backend: health probes, UI bootstrap config, the Valkey-backed
browser session that carries the current conversation, the one Valkey client, the error envelope,
the OpenAPI documentation standard, settings, and what makes `uvicorn --workers N` correct.

## Requirements
- PLT-REQ-005-01: `GET /healthz` MUST answer 200 `{"status": "ok"}` without authentication and
  without contacting Valkey or admin-db.
- PLT-REQ-005-02: `GET /readyz` MUST ping Valkey and run `SELECT 1` on admin-db, each bounded by a
  2 s timeout, and answer 200 `{"status": "ok", "checks": {"valkey": "ok", "admin_db": "ok"}}`
  only when both succeed; otherwise 503, `status: "unavailable"`, failed checks `"fail"`.
- PLT-REQ-005-03: `GET /api/config` MUST require a session (spec 001) and return the chat profiles
  (exactly `Beginner Chat` and `Advanced Chat`), `chat_intro`, `chat_suggestion_title`,
  `workflow_suggestions`, `auto_approve_steps` and `max_upload_bytes` from settings.
- PLT-REQ-005-04: `POST /api/sessions` MUST require a session, mint a fresh UUID
  `conversation_id` on every call, and bind it to the caller's session (keyed by the JWT `sid`).
- PLT-REQ-005-05: `POST /api/sessions` MUST answer 422 `Unknown profile '<name>'` for a `profile`
  that is not a chat profile name, and bind nothing.
- PLT-REQ-005-06: The stored profile MUST be the requested one, else the session's current one,
  else `Beginner Chat`; the response MUST carry `workflow_suggestions` only for `Beginner Chat`
  (`[]` otherwise), plus `chat_intro`, `chat_suggestion_title` and `auto_approve_steps`.
- PLT-REQ-005-07: Session state MUST live in Valkey, not process memory: hash `session:{sid}`
  (`conversation_id`, `profile`, `consecutive_needs_info`, `artifacts` JSON array, `bind_seq`)
  and set `session:{sid}:awaited`; every write MUST reset the key's TTL to the token TTL.
- PLT-REQ-005-08: Session reads MUST return an immutable snapshot whose field assignment raises;
  absent state MUST read as defaults without a write, and an unparseable `artifacts` value as `[]`.
- PLT-REQ-005-09: `SessionStore.reset` MUST, in one transaction, bind the conversation, replace
  the catalog with the given artifacts (default `[]`), zero `consecutive_needs_info`, and store
  `profile` and `bind_seq` when given.
- PLT-REQ-005-10: A `reset` with a `bind_seq` MUST apply only when it is strictly greater than the
  stored seq, else change nothing and return `False`; one without a seq MUST always apply and keep
  the stored seq.
- PLT-REQ-005-11: `reset` MUST keep the awaited set when rebinding to the conversation already
  bound and delete it otherwise, decided inside the transaction.
- PLT-REQ-005-12: `SessionStore.ensure_conversation(sid, candidate)` MUST bind `candidate` only if
  nothing is bound and return the bound id; chat turns (006) and uploads (009) MUST call it so a
  first message or upload without `POST /api/sessions` still has a conversation.
- PLT-REQ-005-13: Per-conversation session writes (catalog, follow-up counter, awaited-task add)
  MUST name their conversation and apply only if the session is still bound to it, checked
  atomically with the write, reporting a skip as `False`/`None`; `replace_seeded_artifacts` MUST
  also skip when the stored catalog is no longer the one `reset` seeded.
- PLT-REQ-005-14: The awaited set MUST hold the root task ids of backgrounded tasks of the current
  conversation, added only through the guarded `await_task` (a `backgrounded` turn, spec 006, or a
  claim given back, spec 007).
- PLT-REQ-005-15: `SessionStore.claim_task` MUST remove a task id from the awaited set in one
  atomic command and return `True` to exactly one of any number of concurrent callers.
- PLT-REQ-005-16: `SessionStore.drop(sid)` (logout, spec 001) MUST delete both session keys and
  be idempotent.
- PLT-REQ-005-17: The app MUST create one async Valkey client (one pool, `str` responses, 5 s
  connect timeout) at startup, share it between sessions, event bus, revocation and task events,
  and close it at shutdown.
- PLT-REQ-005-18: The Valkey URL MUST be `REDIS_URL`, else `redis-url` in `config.yml`, else
  `redis://localhost:6379`, with a set `REDIS_PASSWORD` URL-encoded into a URL that has no userinfo
  and a URL with credentials left unchanged.
- PLT-REQ-005-19: Password login, bootstrap and the OIDC callback MUST read the new `sid`'s
  session before setting the cookie, so a Valkey outage fails the login rather than the first use.
- PLT-REQ-005-20: `ConversationStateClient` MUST NOT raise: with Valkey unreachable or a command
  failing, reads MUST return empty (`None`, `[]`, `{}`, `False`) and writes `False`; `available`
  MUST report whether a connection answered a ping.
- PLT-REQ-005-21: Every error the backend raises itself MUST be JSON `{"detail": "<message>"}`,
  fit to show the user; only framework validation MAY answer 422 with a list `detail`.
- PLT-REQ-005-22: Routes MUST document their errors with `app/api_responses.py` entries whose
  examples are the exact `detail` strings raised (sessions: `Not authenticated`, `Invalid or
  expired session`, `Session has been logged out`; admin adds `Admin role required`).
- PLT-REQ-005-23: Each route's OpenAPI operationId MUST be its handler's function name, and
  handler names MUST be unique across routers.
- PLT-REQ-005-24: `scripts/export_openapi.py` MUST write the served `/openapi.json` to
  `openapi/openapi.json` without starting the app (no Valkey, database or `.env`), and the
  committed file MUST equal its output.
- PLT-REQ-005-25: `openapi/openapi.json` MUST pass Redocly `recommended-strict` plus
  `openapi/redocly.yaml` (descriptions on operations, parameters and named-model fields, typed
  success responses, exactly one tag from `app/openapi.py` `TAGS`, kebab-case paths, snake_case
  fields and path/query parameters), except entries in `.redocly.lint-ignore.yaml`.
- PLT-REQ-005-26: Settings MUST load from the YAML at `PROMETHEUS_CONFIG_PATH` (default
  `app/config.yml`) with env overrides; integer settings MUST be positive or startup fails naming
  the setting; `max_upload_bytes` MUST be a non-blank `PROMETHEUS_MAX_UPLOAD_BYTES`, else
  `max-upload-bytes`, else 104857600.
- PLT-REQ-005-27: CORS MUST be enabled only when `debug` is true, with credentials and explicit
  origins (`BACKEND_DEV_ORIGINS`, else Vite dev origins on localhost/127.0.0.1:5150 and :5173),
  never `*`.
- PLT-REQ-005-28: The app lifespan MUST NOT run schema migrations.
- PLT-REQ-005-29: Two backend workers sharing one Valkey MUST see the same session binding,
  catalog, follow-up count and logout revocation.
- PLT-REQ-005-30: The app MUST serve under real uvicorn with 1 and 2 workers, honour
  `Connection: close`, and exit cleanly on SIGTERM.

## Behavior
- PLT-BEH-005-01: GIVEN Valkey is down WHEN `/readyz` and `/healthz` are called THEN `/readyz` is 503 with `valkey: "fail"`, `admin_db: "ok"`, and `/healthz` is 200.
- PLT-BEH-005-02: GIVEN a Valkey ping that never returns WHEN `/readyz` is called THEN it answers 503 after the check timeout.
- PLT-BEH-005-03: GIVEN a session rebound with `bind_seq` 20 WHEN a `reset` arrives with seq 10 or 20 THEN nothing changes, and WHEN one arrives with 21 THEN it applies.
- PLT-BEH-005-04: GIVEN a fresh `sid` WHEN eight `ensure_conversation` calls with different candidates run concurrently THEN all return one id and the session is bound to it.
- PLT-BEH-005-05: GIVEN worker A bound the session to c1 and worker B rebound it to c2 WHEN worker A writes c1's catalog, awaited task or counter THEN each write is skipped and c2's state is intact.
- PLT-BEH-005-06: GIVEN task t1 awaited on c1 WHEN the session is reset to c1 THEN t1 stays awaited, and WHEN reset to c2 THEN t1 is gone.
- PLT-BEH-005-07: GIVEN a `POST /api/sessions` with `bind_seq` 200 WHEN one with `bind_seq` 100 follows THEN it answers 200 and the session stays on the first one's conversation.

## Interfaces
- `GET /healthz`, `GET /readyz` (tag `health`, outside `/api/`).
- `GET /api/config` -> `ConfigResponse {profiles: ChatProfile[], chat_intro, chat_suggestion_title,
  workflow_suggestions, auto_approve_steps, max_upload_bytes}`.
- `POST /api/sessions`, optional body `CreateSessionRequest {profile?, bind_seq?}` ->
  `SessionResponse {conversation_id, profile, chat_intro, chat_suggestion_title,
  workflow_suggestions, auto_approve_steps}`.
- `app.sessions.SessionStore` (`get`, `get_or_create`, `ensure_conversation`, `set_profile`,
  `set_artifacts`, `replace_seeded_artifacts`, `reset`, `drop`, `bump_needs_info`,
  `reset_needs_info`, `await_task`, `claim_task`, `is_awaiting`), `SessionState`, `get_store`.
  Turn methods and `session:{sid}:turn:{turn_id}` belong to spec 006.
- Valkey: `session:{sid}` (HASH), `session:{sid}:awaited` (SET).
- `app.redis_client.create_client`, `get_redis`, `close_pubsub`; `app.state.redis`.
- `app.conversation_state.ConversationStateClient(redis_url)`, `.available` (reads: spec 008).
- `app.api_responses`: `ErrorResponse`, `error()`, `AUTH_RESPONSES`, `ADMIN_RESPONSES`,
  `AGENT_SECRET_RESPONSES`, `ENCRYPTION_RESPONSES`.
- `app.openapi`: `TAG_*`, `TAGS`, `operation_id`, `SESSION_COOKIE`; `/docs`, `/redoc`, `/openapi.json`.
- `uv run python scripts/export_openapi.py`; `cd openapi && npm ci && npm run lint`.
- Env: `PROMETHEUS_CONFIG_PATH`, `REDIS_URL`, `REDIS_PASSWORD`, `PROMETHEUS_MAX_UPLOAD_BYTES`,
  `BACKEND_DEV_ORIGINS`, `ADMIN_DATABASE_URL`, `BACKEND_WORKERS` (read by `docker-entrypoint.sh`).

## Constraints
- `ConversationStateClient` is synchronous; async routes call it through `asyncio.to_thread`.
- Optimistic transactions on `session:{sid}` retry at most 10 times, then raise.
- nginx proxies only `/api/`, so the probes are not reachable through the frontend.
- The OpenAPI document is public: docstring text above a `\f` line is published.

## Out of scope / Non-goals
- Session cookie, login, logout and revocation (001); turn state (006); SSE and task
  announcement (007); conversation reads, ownership and soft delete (008); migrations, entrypoint,
  compose and Makefile (build/run specs).

## Open questions
- `.redocly.lint-ignore.yaml` still lists `security-defined` for public routes (`/healthz`, setup,
  auth) although the README says public routes declare `security: []`; PPLT-339 is open.
- Most routes do not yet meet "Documenting a route" (PPLT-340); the ignore file carries them.
- README says a Valkey outage gives "a 500 elsewhere": an unhandled exception without the
  `{"detail"}` envelope.
- No test yet: PLT-REQ-005-08, PLT-REQ-005-16, PLT-REQ-005-17, PLT-REQ-005-19, PLT-REQ-005-20,
  PLT-REQ-005-24, PLT-REQ-005-25, PLT-REQ-005-26. 24 and 25 are checked by the CI job
  `platform: backend openapi`, not by a test. Partly tested: the TTL refresh in PLT-REQ-005-07
  and the `replace_seeded_artifacts` skip in PLT-REQ-005-13.
