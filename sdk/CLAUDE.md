# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

`prometheus-api` is a Python 3.12+ package shipping three cooperating components against a DeepLynx storage backend:

1. **`prometheus_api.storage_client`** — Pydantic-typed sync (`StorageClient`) and async (`AsyncStorageClient`) HTTP clients for items, files (incl. chunked uploads), relationships, search, tags, timeseries. Also registers a `deeplynx://` fsspec filesystem (`DeepLynxFileSystem`) via the `fsspec.specs` entry point.
2. **`prometheus_api.agent`** — `PrometheusAgent` base class for A2A-protocol agents (built on `a2a-sdk` + Starlette/uvicorn). Subclasses override `async _execute(params, context, event_queue)` and the base handles agent-card loading, bearer-token auth, registry registration, status/artifact emission, and per-`contextId` state persistence.
3. **`prometheus_api.llm_client`** — provider-agnostic sync (`LLMClient`) and async (`AsyncLLMClient`) chat/embedding clients over LiteLLM. Agent code selects a *semantic flavor* (`default`, `small`, `medium`, `large`, `vision`, `embedding`); deployments map flavors to provider models in the installed YAML profiles under `llm_configs/`. Also owns tool calling (`llm_client/tools.py`), secret redaction, and opt-in MLflow tracing. LLM credentials come only from `LLMConfig`/the environment, never from A2A requests.

`prometheus_api.contract` (package top level, importable with only pydantic — no agent runtime) holds the canonical frontend ↔ client-agent wire contract (`ConversationRequest`, `ConversationResponse`, `ConversationStatus`) — the JSON payload exchanged in A2A text parts. The Prometheus platform's frontend and client-agent must import these models rather than redefining them; change them here and the change propagates to both sides. They are also re-exported from `prometheus_api.agent`.

Two more shared, dependency-light top-level modules (do not copy their logic into consumers):
- `prometheus_api.a2a_stream` — client-side consumption of A2A `message/stream` responses (SSE/NDJSON parsing, heartbeat skipping, status/background/interaction callbacks, artifact merge). Used by the platform frontend and client-agent.
- `prometheus_api.redis_utils` — `create_redis_client()`, the single Redis connection recipe (`REDIS_URL`/`REDIS_PASSWORD`, `decode_responses=True`, fail-fast ping, logged `None` on failure). The agent stores (`ArtifactRegistry`, `ContextStateStore`, `RedisTaskStore`) build their connections through it.

Artifact-to-file resolution (cache layout, allowed local roots, fsspec downloads, inline materialization) lives in `prometheus_api.agent.artifact_resolver.ArtifactResolver`; `PrometheusAgent.get_artifact_file_path` looks the artifact up once with `ArtifactResolver.require_reference`, downloads it with `get_reference_file_path`, and links it as a lineage input.

The agent component depends on the storage client (used internally for `ContextStateStore` and artifact persistence). The A2A server stack (`a2a-sdk[http-server]`, `starlette`, `uvicorn`) is part of the base `dependencies` — there is no `[agent]` extra.

## Common Commands

Use `uv run` (the project is uv-managed; see `uv.lock`). The Makefile wraps the common targets:

```bash
make lint             # ruff check .
make format           # ruff format --check .
make typecheck        # mypy prometheus_api/
make test             # alias for `test-unit` (skips integration)
make test-unit        # pytest -m "not integration" --cov (enforces the coverage floor)
make test-integration # pytest -m integration (requires .env)
make test-all         # pytest --cov (every marker, including integration)
make fix              # ruff check --fix . && ruff format .
make check            # lint + format + typecheck
make hooks            # install pre-commit + pre-push hooks
make test-install     # build wheel via `uv build`, install in clean venv, smoke-test imports
```

`make test` is an alias for `make test-unit` — it does **not** run integration tests by default. Use `make test-all` to include them.

### Targeted test runs

```bash
uv run pytest -m "not integration"                          # unit only (no .env required)
uv run pytest -m integration                                # integration (requires .env w/ DeepLynx creds)
uv run pytest tests/test_agent.py::TestPrometheusAgentExecutor::test_execute_calls_enqueue_event
uv run pytest --cov --cov-report=html
```

`make test`, `make test-all`, and CI fail if coverage drops below `fail_under` in `[tool.coverage.report]`, the lowest total across the supported Python versions. Raise it as coverage improves; never lower it. Running a subset of tests with `--cov` will fail the floor, so leave `--cov` off for targeted runs.

`pyproject.toml` sets `asyncio_mode = "auto"`, so async tests do **not** need `@pytest.mark.asyncio`. Tests in `test_integration.py` are auto-marked `integration` by `tests/conftest.py`.

### Versioning & container builds

```bash
make version                                         # prints version from pyproject.toml
make bump-patch | bump-minor | bump-major            # rewrites pyproject.toml
make build-image IMAGE_TAG=<tag>                     # local amd64+arm64 builds
make build-local [LOCAL_IMAGE=<name:tag>] [CACHE_FROM=<image:tag>] # host-arch build into the local store (default prometheus_api:local; used by platform LOCAL_SDK=true)
```

Default `IMAGE_TAG` is `git rev-parse --short HEAD`.

## Architecture Notes

### StorageClient layout
`StorageClient` (sync) and `AsyncStorageClient` (async) are thin lifecycle managers; all real work lives in **resource handlers** lazy-loaded as properties (`client.items`, `.files`, `.relationships`, `.search`, `.tags`, `.timeseries`). The sync and async resource trees are kept as parallel modules — `storage_client/resources/` and `storage_client/async_resources/` — and must be edited together when adding/changing endpoints. Models (`storage_client/models/`) are shared between both. So is `storage_client/paging.py`, which holds what the paginated records routes need on both sides (the 500 page-size cap, the item-list filter allowlist, the sort enum, and the `PaginatedResponse` parser that rejects a non-object body or a missing paging field, plus the helpers `search.by_tags` uses to resolve tag names and cut pages itself because the by-tags route has no paging): change those rules there, not in each resource.

DeepLynx edges carry no name of their own: an edge's type is a `relationship_id` pointing at a project-level relationship type, and an edge naming a missing type is rejected. So `relationships.create`/`bulk_create` resolve `relationship_type` to that ID (creating the type on first use, caching IDs on the client) rather than sending the name, and parsed edges read the name back from `relationshipName` (spec 003, REQ-003-15). DeepLynx allows only one edge per ordered pair of records, and rejects a duplicate with a generic 500; `relationships.find_edge` looks an edge up by its pair (REQ-003-16). **Never delete a relationship type that is in use:** DeepLynx clears it from every edge that used it, leaving those edges unnamed. The `deeplynx://` item URI format is built and parsed only in `storage_client/uri.py` (`item_uri`, `parse_item_uri`).

`ConnectionConfig` is a frozen Pydantic model that requires either (`api_key` + `api_secret`) **or** `jwt_token`, never both. It validates at construction. Use `ConnectionConfig.from_env()` to load from `DEEPLYNX_*` env vars (see `.env.example`). The default `base_url` is `https://deeplynx.inl.gov/api/v1`.

**Generated Nexus client (migration in progress).** Resources are being moved onto the generated `deeplynx_nexus_client` package (so far `tags`, items (all methods), search result parsing, `search.by_tags`, relationships (the graph route builds its request from the generated operation but parses the body itself; listing yields `id` 0 and empty `properties`, because DeepLynx's list route sends neither, and `get(id)` has no `relationship_type`), file get/download/delete/upload and chunked upload, the timeseries query request (the client parses its response, because the generated parser rejects a null `data`), and the project's default data source lookup). It is a hard dependency used like any package: resources import the operations and models directly (`from deeplynx_nexus_client.api.record import api_get_a_record`, `from deeplynx_nexus_client.models import RecordResponseDto`). `storage_client/nexus_routing.py` holds the one piece of glue: `generated_client(owner)` returns a generated `Client` whose httpx calls are routed through `StorageClient._request` / `AsyncStorageClient._request`, so auth, retries and error mapping stay in one place (resources reach it through `_generated()` on the resource base classes). The package is published on PyPI as `deeplynx-nexus-client` and is listed in `pyproject.toml` (`0.8.0.1` or later, below `0.9`; a 0.9 release needs its own migration), so a plain `uv run pytest` and `mypy` find it like any dependency. Agents built on the base image get it with the image, so they only need to act when they bump `PROMETHEUS_API_BASE_IMAGE_HASH`.

`DeepLynxFileSystem` (fsspec) maps `deeplynx://` URIs to DeepLynx file records, storing object keys in record metadata rather than building a separate index. It's wired up automatically via the `[project.entry-points."fsspec.specs"]` declaration in `pyproject.toml`.

### PrometheusAgent contract
Subclasses override `async _execute(self, params, context: RequestContext, event_queue: EventQueue) -> dict`. Alternatively (spec 009, REQ-009-39..42) an agent subclasses `PrometheusRequestAgent` and sets `request_class` to a `PrometheusRequest` subclass (`agent/request.py`); its `_execute` builds one request per call and awaits `execute()`. Request helpers are wrappers over the agent helpers of the same name minus `context`/`event_queue`/`conversation_id`, enforced by a parity test in `tests/test_request.py` — add a wrapper whenever you add such an agent helper. Once `execute()` finishes the request is closed: helpers and its `event_queue` proxy raise `RequestClosedError`. The base class emits the returned dict as the terminal `TaskStatusUpdateEvent`. The executor emits the initial A2A `Task` only for a new task; a follow-up to an existing task (`context.current_task` set, for example resuming `INPUT_REQUIRED` or `AUTH_REQUIRED`) continues the stored task with status updates, because re-sending the stale snapshot makes a blocking `SendMessage` return the old form, starts a stream with it, and drops the resume message from task history (REQ-009-24).

Before `_execute`, the standard executor uses a just-in-time `deeplynx` credential to create a mandatory execution item. It records the agent, task, context, verified user, and effective parameters. The item name uses the invoked skill's agent-card name (falling back to its ID or a general execution name) and never includes the task ID; task correlation remains in the description, properties, and `original_id`. Parameters are recursively redacted and stored as JSON in the scalar `parameters_json` property to avoid DeepLynx's properties-depth limit; decode them with `json.loads(...)`. If record creation fails, the task fails before subclass work begins.

During `_execute`, `self.execution_record_id` provides the request-scoped item ID and returns `None` outside that invocation. The executor injects the verified identity into `params["user_id"]` only when the request does not already contain that parameter; execution-record identity metadata always uses the verified identity. Deployments require valid DeepLynx credentials and either `DEEPLYNX_DATA_SOURCE_ID` or a project default data source.

The execution item is the hub of a lineage graph (spec 009, REQ-009-25/26): `get_artifact_file_path(...)` links each fetched `deeplynx://…/items/{id}` artifact `input_to` the execution item (once per item per execution; inline and non-DeepLynx artifacts are skipped), and `send_deeplynx_artifact(...)` links the execution item `generated` its uploaded item. Both edges are best-effort: a failure is logged and never fails the fetch or the emit. Edges stay within the execution item's DeepLynx org and project (the run's bound project): an artifact in a different org/project is not linked, with a warning (REQ-009-27). An input edge that already exists (a resumed task, or two fetches racing in one run) counts as linked, with no warning (BEH-009-14). Artifacts an agent reads without `get_artifact_file_path` are not linked.

Inside `_execute`, use the helpers rather than constructing A2A events manually:

- `send_status_update(...)` — transient progress
- `send_artifact_reference(...)` — URI-backed file artifact (e.g. `deeplynx://...`)
- `send_json_artifact(..., catalog_artifact=True)` — reusable inline JSON artifact
- `send_conversation_message(...)` — durable chat-visible message
- `send_input_required(missing_inputs=[MissingInput(...)])` — INPUT_REQUIRED with canonical payload. On resume the answers arrive merged into `params` with every original argument; there is no separate provided-inputs channel. The resume reuses the task's execution item (REQ-009-23) and does not re-emit the stored task (REQ-009-24 above), so a blocking caller gets the resumed work's result
- `await request_user_approval(context, event_queue, message=..., timeout_seconds=900)` — pause `_execute` in place and ask the user Accept/Decline; returns `True` only on Accept. The request lives in the backend (`/v1/interactions`, via `agent/interactions.py`), never in Redis; the pause is a non-final `working` status tagged `metadata.interaction`. Raises `ApprovalUnavailable` if the backend can't create it (no identity, no `REGISTRY_URL`)
- `async on_cancel(context)`: override to stop external work, such as a submitted HPC job, when a caller cancels the task (`CancelTask`). It doesn't run on a shutdown, has 10 s, and can't rely on `_execute` still running
- `get_input_sources(context)` — who supplied each param (`"model"` / `"user"` / `"context"`), from `inputSources` message metadata
- `load_context_state(...)` / `save_context_state(...)` — per-`contextId` resumable state via `ContextStateStore`

The agent module also re-exports common A2A types (`RequestContext`, `EventQueue`, `TaskState`, `TaskStatus`, `TaskStatusUpdateEvent`, `TaskArtifactUpdateEvent`, `Artifact`, `TextPart`) from `prometheus_api.agent`, so subclasses normally don't need to import directly from `a2a.*`.

Streaming (`message/stream`) is opt-in: set `"capabilities": {"streaming": true}` in the agent's `agent_card.json`. Bearer-token auth via `BearerTokenMiddleware` is enforced when `AGENT_SECRET` is set; setting `AGENT_SECRET_REQUIRED=false` is a development-only escape hatch.

Artifact metadata produced by helpers always carries `conversation_id`, `producer_agent_id` (normalized: lowercased, spaces → hyphens), and `created_at` (UTC ISO). When adding new helper paths that emit artifacts, route through `_build_artifact_metadata` to preserve this envelope.

### LLM client layout

`LLMClient` (sync) and `AsyncLLMClient` (async) are **two fully independent implementations** in `llm_client/client.py`. Spec 006 requires they stay aligned for alias selection, fallback behavior, request payloads, response fields, and logging — so shared behavior belongs on `_ClientMixin`, not duplicated in both. `ChatResponse` is built only through `_ClientMixin._build_chat_response`; do not construct it inline (there are four call sites and they must not drift). `tests/test_llm_client.py::test_sync_and_async_chat_signatures_match` guards the signatures.

Two dispatch paths hide behind one API. When the selected YAML has a reachable `proxy_url`, chat POSTs to `{proxy_url}/v1/chat/completions` and the response is a **plain dict**. Otherwise (or when the proxy raises a request-level error) it calls the LiteLLM SDK and the response is a **`ModelResponse` object**. Every response accessor must therefore tolerate both shapes — use `_get` from `llm_client/tools.py` rather than subscripting.

Flavors are deployment configuration and live in YAML; per-call capabilities live in `chat()` kwargs. **Tool calling is per-call, not a flavor** — do not add a seventh alias. `chat()` takes keyword-only `tools` and `tool_choice`; `ToolDefinition` values are converted to OpenAI function schemas while plain mapping schemas pass through untouched, so hand-built tool dicts keep a byte-identical payload. Read tool calls off `ChatResponse.tool_calls` / `.finish_reason` (a pure tool-call turn has `text == ""`), replay a turn with `assistant_message(...)` + `tool_result_message(...)`, and gate strictness with `require_tool_calls(...)`. `finish_reason` is observability, **not** a loop terminator — some providers return `"stop"` alongside tool calls, so a multi-turn loop terminates on `not response.tool_calls` and must bound its turns (spec 014 Constraints). Parsing is deliberately lenient so `chat()` never raises on model-authored output. `tools=[]` is omitted from the payload, and `tool_choice` without at least one tool raises `LLMToolCallError` before dispatch. `tool_result_message` substitutes `"(empty result)"` for blank results so replay passes normalization.

`llm_client/tools.py` MUST NOT import `llm_client/client.py` at runtime (the client imports it, so the reverse would cycle); use a `TYPE_CHECKING` guard. New tool errors subclass `LLMClientError`, not `LLMAliasError` — note those two live in unrelated exception trees (`RuntimeError` vs `ValueError`).

Streaming is not supported: a truthy `stream` raises `LLMClientError` before any backend is contacted.

Context compaction (spec 015) is `llm_client/budget.py` and `llm_client/compaction.py`; like `tools.py`, neither may import `client.py` at runtime. `ContextBudget.afor_alias(llm, alias)` reads the alias's window (`context_window(alias)`: `model_info.max_input_tokens` in the profile YAML, else LiteLLM's model map; `None` when unknown). A loop that owns its message list swaps its `llm.chat(...)` call for `Compactor(llm, model=alias, pinned=...).chat(messages, budget=budget, tools=...)`, which stubs old tool results, summarises when that is not enough, and retries once on `LLMContextWindowError`. It changes the list in place and keeps untouched messages as the same objects. After each call that reports its usage it also learns how many tokens the provider counts per locally counted token (`Compactor.calibration`, `ContextBudget.calibrated`), and every later estimate is scaled by that, so a threshold is held in the provider's tokens. A caller that stores its transcript elsewhere uses `Compactor.compact(...)`, which returns a `CompactionRecord` and changes nothing. The summary's `## Anchors` and `## State` sections are written by code (`summary_message`), never by the model. One `Compactor` serves one message list.

The compaction evaluation kit (spec 016) is `llm_client/compaction_eval.py`. Import it by module name; it is not in `llm_client.__all__`. `RecordingClient(llm)` stands in for a loop's `AsyncLLMClient` during an evaluation run and stores every chat call in a `Recording` (`save`/`load`, gzipped JSON). Recordings are committed, so record made-up data only, and never wrap a production loop. A `Probe` is a question whose answer `bind(probes, recording.transcript())` reads from the recording; `grade(fact, answer)` judges an answer by rule (`correct`, `stale`, `wrong`, `missing`, `fabricated`), with no judge model, and `survives(fact, messages)` says whether a context still holds the answer. `replay(recording.loop_calls(), strategy, budget=..., compactor=...)` walks the recorded calls under `full`, `today`, `stubs`, `compact` or `tail-only` and returns the context the model would see, without calling the loop's model again. `ask(llm, facts, replay.context, model=...)` puts the probes to a model that sees only that context, and `follow_up_call` plus `grade_call` check which tool call a scripted next turn leads to. `score(replay, facts, answers, budget=..., summary_calls=...)` turns one such run into a JSON row (wrap the compactor's client in a `RecordingClient` to get its summary calls), and `report(rows)` gives recall, fabrication, stale values, size and cost per arm and window, each as a mean with its range over the repeats; `markdown(report)` prints it as tables.

### Tests
- `test_*.py` files at the top level of `tests/` are unit tests.
- `test_integration.py` requires a `.env` with valid `DEEPLYNX_KEY`/`SECRET`/`ORG_ID`/`PROJECT_ID` and optionally `DEEPLYNX_DATA_SOURCE_ID` (without it, code that creates records will hit "DataSource with id 0 not found").
- `make test-install` builds a wheel, installs it into a clean venv, and imports every package under `prometheus_api/` from it (`python -I`, so the source tree can't stand in). It fails if a package is missing from `[tool.setuptools] packages`. CI runs it as the `sdk: install` job. Use this rather than ad-hoc shell scripts.

### Specs (spec-driven development)

`specs/` is the SDD contract, with `specs/000-index.md` as the entry point and one numbered file per capability. Requirement and behavior bullets use front-loaded stable IDs (`REQ-NNN-XX:`, `BEH-NNN-XX:`). When you change public behavior, update the owning spec in the same change: amend requirements in place, never renumber or reuse IDs, and mark inferred-but-untested requirements `⚠ untested`. Authoring rules are in `docs/SDD_SPEC_AUTHORING.md`; test traceability rules are in `docs/SDD_TESTING_STANDARD.md`. LLM specs are 005 (config/aliases), 006 (chat/embeddings), 007 (security/tracing), 014 (tool calling), 015 (context compaction), and 016 (compaction evaluation kit).

## Conventions

- **Python ≥ 3.12** is hard-required (`requires-python` and `target-version` in ruff/mypy).
- Line length is **100** (ruff). `examples/` is excluded from ruff and mypy.
- Use the Makefile targets rather than running `pytest`/`ruff`/`mypy` directly, so dev tooling stays in sync with `uv.lock`.
- Container images target both `linux/amd64` and `linux/arm64`; the Dockerfile installs the base package and the CA certificates in [common/certs](../common/certs/README.md).
- When you make a change, ensure that this file gets updated to reflect those changes. We do not want this file getting out of date so it is important that when you make changes, they are accurately documented in this file.
