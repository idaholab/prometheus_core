# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Stack at a glance

Multi-agent platform for engineering analysis. A React frontend (`frontend/`) talks to a FastAPI **`backend/`** service over a JSON/SSE contract; the backend relays to a tool-calling **client-agent** orchestrator over A2A JSON-RPC 2.0; the client-agent dispatches to specialist agents (corrosion, radiation, thermal, data, synthesis, OSTI research, plus the debug agents artifact-debug and code-render-debug) through the **backend**, which also hosts the agent registry (`/v1/agents`) and A2A gateway (`/a2a/{agent_name}`). There is no LLM proxy: each agent calls the provider its `LLM_CONFIG_PROFILE` selects directly. Valkey holds conversation state, browser-session state, short-lived status updates, the SSE event bus, the artifact registry and the agent registrations (hash `prometheus:agent-registry`) via the Redis-compatible protocol. Postgres (`admin-db`) backs only the backend's admin plane (local users, OIDC config, signing keys) — migrated by Alembic from `backend/docker-entrypoint.sh`.

The `frontend/` is a Node/TypeScript app (React + Vite). The `backend/` runs Python 3.12+ (also 3.13); the client-agent and infra tests use 3.13.

## Frontend: FastAPI backend + React app

The frontend is a standalone FastAPI **`backend/`** service (its own JSON/SSE contract) plus an in-house React app in **`frontend/`** (React + Vite) whose element/viewer plumbing lives in `frontend/src/features/artifacts/`.

- Design: `plan.md` (reconstructed brief + ordered work plan) and `backend/CONTRACT.md` (frozen wire contract).
- Ordered steps + live status: `tasks/README.md` — steps 00–09 done (skeleton, contract, auth/sessions, lifted utils, chat turn, SSE events, uploads, artifacts content proxy + `render_hint`, conversation history, docker/compose/nginx); only 10 (end-to-end verify) still pending. The `backend` service is in the root `docker-compose.yml` (host port 8600 → container 8000), built from `backend/Dockerfile` on a pinned uv/Python image, with `prometheus_api` installed from the checked-out `../sdk` via the `sdk` and `certs` named build contexts (not FROM the prometheus_api base image, so `PROMETHEUS_API_BASE_IMAGE_*` and `LOCAL_SDK` don't affect it); it comes up with `make up` regardless of `PROFILE`.
- `backend/` is `uv`-managed Python 3.13: `uv run pytest`, `uv run ruff check`, `uv run mypy app/` (see `backend/README.md`). A route change also regenerates `openapi/openapi.json` and follows "Documenting a route" there, which `cd backend/openapi && npm run lint` checks. The backend owns its own contract in `app/contract.py` — do not couple it to `prometheus_api` base-image types on the wire. It no longer migrates itself at startup, so a local run needs an explicit `uv run alembic upgrade head` first.
- **The backend holds no per-session state in memory.** Sessions (`session:{sid}`), logout markers (`revoked:sid:{sid}`) and the SSE event bus (pub/sub on `sse:{sid}`) are all in Valkey, so a restart no longer forks conversations and `BACKEND_WORKERS` > 1 is valid — default 1; see the *Multi-worker* section of `backend/README.md`. `SessionState` is a **frozen snapshot**: change session state through a `SessionStore` coroutine, never by assigning to a field.

## Top-level commands (root Makefile)

The root `Makefile` drives the full Docker Compose stack. It picks `podman-compose` if present, else `docker compose`, and auto-discovers any `agents/*/docker-compose.yml` to generate `docker-compose.agents.yml` via `scripts/generate-agents-compose.sh`. The compose file uses project-root-relative paths and shared build args because Compose YAML anchors do not cross included files.

```bash
make up              # generate + build + start everything (detached)
make up-fg           # same, foreground
make restart         # restart without rebuild (still re-runs generate; PROFILE=dev rebuilds just frontend-dev)
make ng-up           # skip the regenerate step (use existing docker-compose.agents.yml)
make down            # stop services (add down-v to drop volumes)
make clear-agent-registry # stop services (removing the dev frontend container and its node_modules) + delete the agent registrations from Valkey
make logs SERVICE=client-agent
make generate        # only (re)write docker-compose.agents.yml
make clean-generated # delete the generated agents compose file

make test-static       # infra tests that don't need Docker
make test-integration  # infra tests against the stack make up started
make test-infra        # both

make check           # wait until the running platform answers on its host ports and every agent is registered
```

`make up` (and `restart`, `ng-up`, `ng-restart`) runs `docker compose up --wait` and then `make check` (`scripts/check_platform.py`), so it returns only once every healthcheck passes, the backend and frontend answer on their host ports, and every agent is registered with the backend (`/v1/agents` on `BACKEND_PORT`). `CHECK=false` skips both. CI's `platform: up` job runs `make up` and then `make test-integration` against that stack (stub LLM/DeepLynx credentials; see `tests/README.md`), so a service that never goes healthy, an agent that never registers, or a failing integration test fails the build.

Every launch and restart target (`up`, `up-fg`, `restart`, `restart-fg`, `ng-*`) runs `make clear-agent-registry` first, so stale registrations from removed agents do not survive across platform launches. It also removes the dev frontend container (`frontend-dev`) with its `node_modules` volume, so that is refilled from the image on every start. The rest of Valkey's state is left intact. In-tree agents are recreated by the same target and register at startup. An agent that keeps running (one composed separately, such as a template agent) registers again within one check interval, once its base image has the SDK keep-alive (the `PROMETHEUS_API_BASE_IMAGE_HASH` pin); a removed agent that is still running comes back too, so stop it.

To temporarily exclude an agent, remove (or rename) its `agents/<name>/docker-compose.yml` and re-run `make generate`. Heavy agents that most setups skip live in `agents/optional/<name>/` and are included only with `OPTIONAL_AGENTS=true` (same mechanism as `agents/debug-agents/` + `DEBUG_AGENTS`). `docker-compose.override.yml` is auto-included if present for local-only tweaks. `LOCAL_DEEPLYNX=true` adds a local DeepLynx (`docker-compose.deeplynx.yml`), set up by `make deeplynx-setup`.

## Frontend commands (`frontend/Makefile`)

Run from `frontend/` with Node + npm. The Vite dev server proxies `/api` to the backend at `VITE_BACKEND_URL` (default `http://localhost:8600`), so bring up the `backend` (and the stack behind it) first. The root `Makefile` also exposes `make react-dev` / `react-build` / `react-check` / `react-test-e2e` / `react-storybook` / `react-test-storybook`.

```bash
make install     # npm install
make dev         # npm run dev -- --port 5150   (Vite dev server, hot reload)
make build       # npm run build                (production bundle → dist/)
make storybook   # npm run storybook            (Storybook dev server on port 6006; long-running, never exits: start it in the background)
make build-storybook # npm run build-storybook  (static Storybook build → dist-storybook/, as CI does; one-shot)
make test-storybook # npm run test:storybook    (every story in Chromium, axe WCAG 2.1 AA, light + dark; see below)
make lint        # npm run lint                 (eslint)
make format      # npm run format               (Prettier; make format-check only checks, as CI does)
make typecheck   # npm run typecheck            (tsc)
make test        # npm test                     (Vitest unit and component tests)
make test-coverage # npm run test:coverage      (the same, with a coverage report, as CI runs it)
make test-e2e    # npm run test:e2e             (Playwright end-to-end tests, headless Chromium)
make check       # format-check + lint + typecheck + test (not the end-to-end tests)
```

The end-to-end tests need a browser; `make test-e2e` installs the one the current Playwright needs (`make e2e-browsers` on its own). CI runs them in the `platform: frontend e2e` job.

`make test-storybook` also installs that browser first. Accessibility problems are **warnings** by default: the run exits 0 when stories have problems, so a pass doesn't mean the stories are accessible. Read the list it prints after the run, or `test-results/a11y-warnings.md`. It exits 1 (and CI fails) when a story set to `a11y: { test: "error" }` has a problem, when a story crashes, or when the deliberately broken fixture story (`src/test/A11yFixture.stories.tsx`) isn't flagged, which means the checks aren't running.

A new or changed component in `frontend/src/components/ui/` needs a `<Component>.stories.tsx` beside it in the same change (see "Adding a story" in `frontend/README.md`), with `parameters: { a11y: { test: "error" } }` on its `meta`, so an accessibility problem in it fails the build; feature components don't. For a theme color used as text on the page, or an icon that means something on its own (a spinner, a status icon), use its `-ink` class (`text-primary-ink`, `text-success-ink`), not the base color. Accent has no `-ink` or `-mark`: it's decorative, so meaningful text or icons use primary's. A small mark that means something, such as a status dot, a step bar or a progress bar, uses its `-mark` class (`bg-success-mark`), which passes 3:1 where the base color doesn't. A decorative icon beside its label, such as a logo mark or a card's icon, uses `text-accent`, the brand indigo. Gray text uses `text-base-content`, `text-content-muted` (body) or `text-content-subtle` (labels, hints), never `text-base-content/N` except a disabled or hidden item; `src/test/grayText.test.ts` checks it. Borders, fills, tints and shadows use a named token too, never an opacity: `border-line` (or `border-line-strong` on hover), `bg-fill-hover`, `bg-fill-selected`, `bg-tint-<tone>` (`-strong` only for a selected or hovered control or a decorative brand fill, never a status at rest), `border-line-<tone>`, `bg-overlay`, and `shadow-raised`, `shadow-overlay` or `shadow-dock`. No `bg-x/N`, `opacity-N`, `color-mix`, rgba or `shadow-lg` in app code; `src/test/surfaceTokens.test.ts` checks it, apart from the states and colors it lists with their reasons: disabled and hidden items, fades, the graph's drag preview, code syntax colors, the mesh colorbar and the sign-in grid.

Tables, dialogs, menus, form fields, toasts and similar building blocks are shared from the first use: use the one in `frontend/src/components/ui/` (`DataTable` for tables), or add it there with a story, instead of writing DaisyUI markup for it in a feature. This is an exception to "move to components/ui once a second feature needs it" (`frontend/README.md`, "Where code and tests go").

The app's fonts are Geist and Geist Mono, set once as `--font-sans` and `--font-mono` in the `@theme` block of `frontend/src/index.css`; the body, headings and the DaisyUI theme blocks all use `var(--font-sans)`. Don't write a quoted family name in a DaisyUI theme block: DaisyUI drops it to plain `sans-serif`, so an element with its own `data-theme` loses the app font (`src/test/appFonts.browser.test.tsx` checks this).

Config comes from `frontend/config.ts` plus `VITE_*` env vars (e.g. `VITE_BACKEND_URL`); there is no `config.yml`.

The client-agent and each specialist agent have their own `pyproject.toml` and `tests/` (e.g. `agents/client-agent/tests/test_workflow_library.py`). Run them per-agent with `uv run pytest` from inside that agent's directory.

## Architecture

### Request flow (read this before changing routing)

```
User → React frontend (frontend/, Vite dev server or nginx-served build)
     → FastAPI backend (backend/app, JSON/SSE contract; session-cookie auth)
     → A2A JSON-RPC over httpx (backend → client-agent, Bearer = AGENT_SECRET)
     → client-agent (agents/client-agent/agent.py)
        ├─ Tool-calling loop: orchestrator/agent_loop.py (entry: chat_flow.chat)
        │     every skill / workflow template is an LLM tool; the model picks the next
        │     parameterized call after each result (artifact ids flow via tool results).
        │     Pauses persist in state: missing user inputs / ask_user / INPUT_REQUIRED
        │     → needs_info; requires_approval → plan_ready.
        │     Design: docs/docs/dev-docs/agent-loop-orchestration.md
        ├─ Tool/agent discovery: tool_discovery.py + capability_cache.py
        │     hits the backend's `/v1/agents` and each agent's well-known card
        ├─ Workflow library: workflow_library/  (YAML templates in workflows/)
        ├─ Conversation state: conversation_store.py → Valkey  (key: conversation:{id})
        └─ Status updates: store_status_update() → Valkey  (key: agent:status:{id})
     → backend A2A gateway (backend:8000/a2a/{agent_name}) forwards to the agent's card URL
     → Specialist agent (built on PrometheusAgent base class from the `prometheus_api`
       package, baked into the prometheus_api base image at PROMETHEUS_API_BASE_IMAGE_HASH)
```

The backend consumes the client-agent's A2A `message/stream` and re-emits status and artifact events to the React frontend over SSE (`/api/events`). Do not add `/status/{conversation_id}` polling for new long-running agent calls. A chat turn's result reaches the page by its client-made `turn_id`: the POST reply and a `turn_done` SSE event carry the same response and the frontend settles on the first. It awaits at most one turn per conversation, any number of conversations at once, so switching away from a running turn and back shows its reply; `GET /api/chat/turns/{turn_id}` is read once after a failed POST or a stream reconnect, plus at most two re-checks after the turn's lease, never polled (`backend/CONTRACT.md`, "Delivery").

### Agent registry and A2A gateway (backend)

`backend/app/routers/agent_registry.py` serves the registry the agents talk to at `REGISTRY_URL` (default `http://backend:8000`). It is wire-compatible with the subset of LiteLLM's agent API that the SDK's `AgentRegistryClient` uses, so the SDK is unchanged:
1. **Registry**: each agent `POST`s `/v1/agents` at startup, then checks every `REGISTRY_CHECK_INTERVAL_SECONDS` (default 5) that it is still listed and posts again if not (SDK `keep_registered_async`); the client-agent reads `GET /v1/agents`. Registrations live in one Valkey hash (`prometheus:agent-registry`), so they survive a backend restart; a re-registering agent overwrites its own entry.
2. **Gateway**: the client-agent sends A2A JSON-RPC to `POST /a2a/{agent_name}`; the backend forwards it to the agent's card URL with the agent's registered `static_headers` (Bearer `AGENT_SECRET`) and streams SSE/NDJSON back unchanged.

Every route in `agent_registry.py` requires `Authorization: Bearer <AGENT_SECRET>`; they are service-to-service. The browser reads the same registry through `backend/app/routers/agents.py` (`GET /api/agents`, `GET /api/agents/{agent_name}`), which uses the session cookie instead and adds a live `reachable` probe of each agent's `/healthz` (`backend/CONTRACT.md`, "Agents"). `backend/app/agent_store.py` owns the hash key and its decoding for both. `backend/app/routers/workflows.py` (`GET /api/workflows`, `GET /api/workflows/{workflow_id}`) serves the client-agent's workflow library to the browser the same way, with the session cookie (`backend/CONTRACT.md`, "Workflows"). Every agent (client-agent included) `depends_on` a healthy backend; the backend does not depend on the client-agent. The client-agent still fetches each agent's `/.well-known/agent.json` for full per-skill metadata (`inputSchema` etc.). If you change capability metadata, verify both paths.

### Agents

Every specialist subclasses `PrometheusAgent` (provided by the prebuilt `prometheus_api` base image; see `agents/<name>/Dockerfile`). The base class handles HTTP serving, Bearer auth (`AGENT_SECRET`), agent-card serving, registry registration on startup (and again whenever the registry forgets the agent), A2A JSON-RPC parsing, task lifecycle, and auto-wrapping the `process_analysis()` return value as a JSON artifact. To add a new agent see `docs/docs/dev-docs/adding-agents.md` — the short version: create `agents/<name>/{agent.py, agent_card.json, Dockerfile, docker-compose.yml, pyproject.toml}` and `make generate` will pick it up.

Specialist agents currently in tree: `client-agent`, `corrosion-agent`, `radiation-agent`, `thermal-agent`, `data-agent`, `synthesis-agent`, `osti-research-agent`, `artifact-debug-agent`, `code-render-debug-agent` (debug agents, included with `DEBUG_AGENTS=true`; `osti-research-agent` lives in `agents/optional/` and is only included with `OPTIONAL_AGENTS=true` because its PDF/ML dependencies dominate the build; `code-render-debug-agent` returns fixed sample files per language to exercise the `code`, `table` and `html` viewers).

### Artifacts

Artifacts are conversation-scoped, tracked in Valkey (with in-memory fallback) by `ArtifactReference` records (`artifact_id`, `uri`, `mime_type`, `tags`, etc.). The backend serves artifact content and attaches a `render_hint`; the React frontend routes each artifact by `render_hint`/`mime_type`/`tags` to the matching viewer in `frontend/src/features/artifacts/viewers/` (MeshViewer for Exodus/STL, IFC, Mermaid, PDF, image, JSON, a sandboxed HtmlViewer for HTML pages, citation/reference, or a file download). Returning a plain dict from `process_analysis()` is auto-wrapped as JSON; for richer artifacts emit them explicitly via the event queue. See `docs/docs/dev-docs/artifacts.md`.

### Visualization plugins

The React viewers live in `frontend/src/features/artifacts/viewers/` (`mesh/MeshViewer` for Exodus/STL, `ifc/`, Mermaid, PDF, image, JSON, HtmlViewer, PlanViewer, FollowUpSuggestions, Report, ThermalAnalysis, Reference); some older custom-element JSX also lives in `frontend/public/elements/`. They are driven by the backend's artifact/event payloads (via `render_hint`). Exodus/STL meshes are rendered client-side by the VTK.js-based engine in `frontend/src/features/artifacts/viewers/mesh/MeshViewerEngine.ts` (supporting bundles in `frontend/public/js/`). See `docs/docs/dev-docs/visualization-plugins.md`.

### Shared protocol types

Two contracts sit back to back. The **React frontend ↔ backend** wire contract (JSON/SSE) is owned by the backend: frozen in `backend/CONTRACT.md`, typed in `backend/app/contract.py`, and mirrored in TypeScript under `frontend/src/lib/` (see `frontend/AGENT-CONTRACT.md`) — deliberately decoupled from the base-image types. The **backend ↔ client-agent** contract (`ConversationRequest`, `ConversationResponse`, `ConversationStatus`) lives in `prometheus_api.contract` (available in every Python container via the base image, and installed from `../sdk` in the backend image); the client-agent re-exports it from `orchestrator/models.py` — change it in `prometheus_api`, not here. The raw A2A wire types (messages, parts, tasks) come from the `a2a-sdk`. There is no longer a `shared/` bind mount: every service runs from its image, so the only runtime host mount left is `./frontend` on the `dev`-profile Vite container (HMR).

## Configuration & secrets

- `.env` (created from `.env.example` and secrets auto-generated by `scripts/init_env.py`, which the Makefile's `.env` rule runs before every goal outside `NO_ENV_GOALS`, then rereads `.env`; in a terminal it also asks for `LOCAL_SDK` and `LOCAL_DEEPLYNX` (Enter = true) while `.env` has no line for them, and saves each answer, yes or no, as that line) holds `LLM_CONFIG_PROFILE` (required; no default, and the SDK's `registry` profile is rejected because there is no LLM proxy), optional `LLM_CONFIG_FILE`, provider keys, `AGENT_SECRET`, `REDIS_PASSWORD`, `ADMIN_DB_PASSWORD`, `BACKEND_JWT_SECRET`, `ADMIN_DB_ENCRYPTION_KEY`, required DeepLynx authentication plus organization/project IDs, optional DeepLynx base URL/data-source ID, and optional proxy vars. Compose sets `LITELLM_MASTER_KEY: ${AGENT_SECRET}` on every agent only because the SDK still reads its registry token from that name; don't put it in `.env`.
- The backend loads `backend/app/config.yml` (`agent_url`, `agent_secret`, `redis_url`, session/JWT settings). Env vars (`CLIENT_AGENT_URL`, `AGENT_SECRET`, `REDIS_URL`, `BACKEND_JWT_SECRET`, `BACKEND_COOKIE_NAME`, `BACKEND_TOKEN_TTL_SECONDS`) override individual keys; `PROMETHEUS_CONFIG_PATH` overrides the file path. The React app is configured via `frontend/config.ts` + `VITE_*` env (e.g. `VITE_BACKEND_URL`).
- Multi-user identity is a **separate key** from the session cookie above: `USER_IDENTITY_PRIVATE_KEY` (RS256, backend only) signs the short-lived JWT the backend mints per turn (`backend/app/identity.py`) to prove the caller's identity to agents; every agent verifies with `USER_IDENTITY_PUBLIC_KEY`, never the private key. Generate a keypair with `prometheus-identity-keygen`. `CREDENTIAL_BROKER` selects the per-user credential backend (`env` default, `vault` for production). See `docs/dev-docs/multi-user-setup.md`.
- Agents hardcode semantic flavors such as `medium`. Their selected installed or custom YAML maps those flavors to provider models.
- The base image `prometheus_api` is pulled from `PROMETHEUS_API_BASE_IMAGE_REPO` (default `ghcr.io/idaholab/prometheus_core/prometheus_sdk-devel`, written by `publish-images`), tag pinned via `PROMETHEUS_API_BASE_IMAGE_HASH` in the root Makefile (`<commit date>-<7 char sha>`). Bumping the platform's PrometheusAgent SDK = bumping that hash, here and in `DEFAULT_BASE_IMAGE_*` in `ctl/platformctl/config.py`. `LOCAL_SDK=true` instead builds `prometheus_api:local` from `../sdk` (`make base-image`, run automatically before `up`/`build`) — to run against the SDK checked out next to the platform. The sdk, backend and frontend builds use the registry build cache that `publish-images` writes (needs the containerd image store). `USE_BUILD_CACHE=false` disables it and `BUILD_CACHE=<prefix>` changes where it's read from. Agent images aren't cached.

## Service map (default ports)

| Service | Compose service | Host port | Notes |
|---------|-----------|-----------|-------|
| React frontend (dev) | `frontend-dev` | 5150 (`FRONTEND_DEV_PORT`) | Vite dev server; compose profile `dev` |
| React frontend (prod) | `frontend-prod` | 8080 (`FRONTEND_PROD_PORT`) | nginx-served build; compose profile `prod` |
| Backend (FastAPI) | `backend` | 8600 (`BACKEND_PORT`) | JSON/SSE contract + agent registry/A2A gateway; container port 8000 |
| Client agent | `client-agent` | 8001 (`CLIENT_AGENT_PORT`) | Container port 8000 |
| Admin Postgres | `admin-db` | 5432 (`ADMIN_DB_LOCAL_PORT`) | Published on `127.0.0.1` only. Backend admin plane (users, OIDC config, signing keys) |
| Valkey | `redis` | 6379 (`REDIS_LOCAL_PORT`) | Auth via `REDIS_PASSWORD` |
| Specialist agents | per-agent services | 8002–8009 typically | Each on container port 8000 |

All services share the `agent-network` bridge. No service sets `container_name`, so stacks from different checkouts can run side by side (with a distinct `COMPOSE_PROJECT_NAME` and host ports); use `docker compose exec <service>` rather than `docker exec <name>`. A second stack also needs its own `BACKEND_PORT`, `FRONTEND_DEV_PORT` / `FRONTEND_PROD_PORT`, `REDIS_LOCAL_PORT` and `ADMIN_DB_LOCAL_PORT`, and one DeepLynx (its ports are fixed), and the Makefile gives a non-default project its own session cookie, `prometheus_session_<project>` (browsers share cookies across ports). See "Run a second platform" in `README.md`.

## Conventions worth knowing

- **Don't edit `docker-compose.agents.yml`** — it's regenerated by `make generate` from the per-agent compose files. Edit the per-agent file instead, then re-run.
- **Every agent's compose service needs a healthcheck** probing the base class's health endpoint on the container port (`/healthz`) (copy the block from any existing agent or `agent-template/`). `tests/infrastructure/test_healthchecks.py` enforces it, and `make up` waits on it. The health endpoint does not reflect registry registration — that's what `make check` checks.
- **Keep Dockerfiles cache-friendly.** Order layers least to most volatile, install dependencies from the lockfile in their own layer, `COPY` only what the image uses, and keep a `.dockerignore` (with `**/` patterns) in every build context. A new module in an agent needs its own `COPY` line, after the dependency install. See "Container images" in the root `STANDARDS.md`.
- The React `frontend/` uses **Prettier + ESLint + TypeScript** (`npm run format`, `npm run lint`, `npm run typecheck`); CI fails unformatted files, and Markdown is not formatted. The Python `backend/` and agents use **Ruff** + **mypy** (`uv run ruff check`, `uv run mypy app/`). Match the toolchain of whichever tree you touch.
- Tests are split: `tests/` (infra/integration of the whole stack), `backend/tests/` (backend units + contract), `frontend/src/**/*.test.{ts,tsx}` (React unit and component tests, next to the code they test), `agents/<name>/tests/` (per-agent unit tests). The infra suite uses the `integration` pytest marker for tests that need running containers.
- Agents choose semantic model flavors in code; deployment configuration must not override that choice.

## Further reading (in repo)

- `docs/docs/dev-docs/architecture.md` — full architecture write-up with sequence diagrams
- `docs/docs/dev-docs/adding-agents.md` — agent template and registration walkthrough
- `docs/docs/dev-docs/artifacts.md` — artifact reference model and rendering rules
- `docs/docs/dev-docs/visualization-plugins.md` — JSX viewer components and triggers
- `docs/docs/dev-docs/migration.md` — what changed when `multi_agent_testbed` was merged in (and why)
- `docs/docs/dev-docs/multi-user-setup.md` — multi-user configuration, credential broker, isolation (operator + developer guide)
- `docs/docs/dev-docs/encryption-and-keys.md` — every secret and key in the platform, what protects what, and what breaks if one is lost or rotated

## Further reading (SDK, `../sdk`)

- `../sdk/docs/agent/MULTI_USER.md` — identity JWT flow, credential broker backends, per-user worker pool, conversation ownership (agent author reference)
- `../sdk/docs/agent/IDENTITY_KEY_MANAGEMENT.md` — RS256 key generation and distribution per service, third-party agent integration via JWKS, rotation (agent author reference; no HS256 option exists)
