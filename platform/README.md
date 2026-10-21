# Prometheus Platform

A multi-agent analysis platform for engineering and science. Users interact through a React chat UI (served by a FastAPI backend) that routes queries to specialist agents via a central client-agent orchestrator. The platform supports 3D visualization (Exodus, STL, IFC), multi-step analysis workflows, conversation state, and a DeepLynx-backed artifact catalog.

## Architecture

```mermaid
graph TD
  U[User] -->|chat / file upload| FE[React Frontend]
  FE -->|JSON / SSE| BE[FastAPI Backend]
  BE -->|A2A JSON-RPC| CA[Client Agent]
  CA -->|agent discovery + A2A routing| GW[Backend Agent Registry + A2A Gateway]
  CA -->|state + factoids| RED[(Valkey<br/>Redis-compatible)]
  GW -->|A2A| CORR[Corrosion Agent]
  GW -->|A2A| RAD[Radiation Agent]
  GW -->|A2A| THERM[Thermal Agent]
  GW -->|A2A| DATA[Data Agent]
  GW -->|A2A| SYNTH[Synthesis Agent]
  GW -->|A2A| OSTI[OSTI Research Agent]
  FE -->|renders| VIZ[MeshViewer / IFCViewer / MermaidViewer]
```

**Request flow:** A user sends a message in the React frontend, which posts it to the FastAPI backend over its JSON/SSE contract. The backend forwards it as an A2A JSON-RPC request to the client-agent, which classifies the query, discovers relevant specialist agents through the backend's agent registry (`/v1/agents`), collects any missing parameters, builds an execution plan, and dispatches work through the backend's A2A gateway (`/a2a/{agent_name}`). Results (including artifacts) flow back through the client-agent and backend to the frontend for rendering.

## Prerequisites

- Docker and Docker Compose
  - **Windows:** run the stack from a WSL2 distro, not from Windows directly. See
    [Windows + WSL2 setup](docs/docs/windows-wsl2-setup.md) for enabling WSL2
    integration in Docker Desktop before continuing below.
  - **Linux:** don't run `make` with `sudo`. It would create `.env` owned by root with
    mode 0600, and every later `make` as your own user would fail with "permission
    denied". Add yourself to the `docker` group instead
    (`sudo usermod -aG docker $USER`, then log out and back in). If you already ran
    `sudo make up`, fix it with `sudo chown $USER .env`.
- [uv](https://docs.astral.sh/uv/) and Python — only required to run the Python components outside Docker:
  - Backend: **3.12+**
  - Client-agent: **3.12+**
  - Infrastructure tests: **3.13+**
- Node.js + npm — only required to run the React `frontend/` dev server outside Docker
- `make` and `openssl` — on a minimal distro/WSL image these may not be preinstalled
  (RHEL-based: `sudo dnf groupinstall "Development Tools"` and `sudo dnf install openssl`)

## Quickstart

### 1. Configure environment

The first `make up` creates `.env` from `.env.example` and generates every
secret (`AGENT_SECRET`, `REDIS_PASSWORD`, `ADMIN_DB_PASSWORD`,
`BACKEND_JWT_SECRET`, `ADMIN_DB_ENCRYPTION_KEY`). In a terminal, it then asks
two questions before anything else, and Enter answers yes:

```
Build the SDK base image locally (LOCAL_SDK)? [Y/n] (Enter = yes):
Run DeepLynx locally (LOCAL_DEEPLYNX)? [Y/n] (Enter = yes):
```

They set `LOCAL_SDK` (step 2) and `LOCAL_DEEPLYNX` (below), and count from this
`make up` on. Each answer, yes or no, is saved as a line in `.env`, and a
question is asked until `.env` has its line: so an `.env` from before these
questions is asked once, in a terminal, and then never again. Change an answer
by setting the line in `.env` to `true` or `false`; a line that is already there
is never changed. A variable you set on the command line
(`make up LOCAL_SDK=false`) isn't asked about. Without a terminal (CI) nothing
is asked, both stay `false`, and the script says so when it creates `.env`; the
next `make up` or `make init-env` in a terminal asks.

The only other things you have to set are `LLM_CONFIG_PROFILE` and the API key
for it (see below). Without them, `make up` asks for them next in a terminal, or
stops and tells you what is missing.

Every `make` target that builds or starts something (`up`, `restart`, `ng-*`,
`build`, `deeplynx-setup`) runs this first. To prepare `.env` without starting
anything:

```bash
make init-env   # or: python3 scripts/init_env.py
```

Section 1 of `.env.example` lists what you must set; everything else has a
working default. Back up `.env` once it exists: losing `ADMIN_DB_ENCRYPTION_KEY`
makes encrypted admin-db rows unreadable.

The backend creates and activates the first identity signing key when it
starts, unless `USER_IDENTITY_PRIVATE_KEY` is set (see [Multi-user setup](docs/docs/dev-docs/multi-user-setup.md)), and
`USER_IDENTITY_REQUIRED=false` in `.env` still serves a quick local smoke test
without identity.

#### Choose an LLM profile

`LLM_CONFIG_PROFILE` tells the agents which LLM provider to use, and `LLM_API_KEY` holds that provider's key -- the same variable for every profile. Set it in `.env`; there is no default.

If the profile or its API key is blank, `make up` (via `scripts/init_env.py`) shows a menu of the profiles in `../sdk/prometheus_api/llm_configs/` (use the up/down arrows, then Enter), asks for the matching key, and writes both to `.env`. If they are set in the environment instead (as in CI), it writes them to `.env` without asking; otherwise it fails. You can also set them by hand:

| Value | What it uses | Key to put in `LLM_API_KEY` |
|---|---|---|
| `anthropic` | Anthropic directly. | Anthropic; also `EMBEDDING_API_KEY` if an agent uses embeddings |
| `openai` | OpenAI directly for model and embedding requests. | OpenAI |
| `inl_hpc` | INL HPC's OpenAI-compatible model service. | INL HPC |
| `inl_litellm` | INL's hosted LiteLLM service. | INL LiteLLM |
| `amsc` | The American Science Cloud I2 model service. | AMSC I2 |
| `anl_asksage` | ANL's AskSage model service (OpenAI-compatible API). | The AskSage static API key; also `EMBEDDING_API_KEY` if an agent uses embeddings |

For example, to use OpenAI:

```dotenv
LLM_CONFIG_PROFILE=openai
LLM_API_KEY=<your-openai-api-key>
```

The SDK's `registry` profile is not supported here: it sends model requests to an LLM proxy at `REGISTRY_URL`, and on this platform that is the backend's agent registry, which does not proxy LLM calls. `scripts/init_env.py` rejects it.

Advanced users can set `LLM_CONFIG_FILE` to a custom LLM configuration YAML file. It overrides `LLM_CONFIG_PROFILE`, must be available inside every agent container, and requires any environment variables referenced by that file.

#### Run DeepLynx with the platform

Every agent writes an execution record to DeepLynx and won't start without it. To run DeepLynx with the platform, answer yes (Enter) to the DeepLynx question that `make up` asks until `.env` has the line. Or set the line in `.env` yourself:

```dotenv
LOCAL_DEEPLYNX=true
```

Every `make up` then also starts DeepLynx (UI on `localhost:3000`, API on `localhost:5000`; both ports must be free) and runs `make deeplynx-setup`, which creates a project and an API key and writes the `DEEPLYNX_*` lines to `.env`. See [DeepLynx storage](#deeplynx-storage) to use a DeepLynx you already have instead.

### 2. Get the base image

Every Python service is built `FROM` the `prometheus_api` base image. Pick one of the two options below.

#### Option A: pull the published image

Answer no to the base image question when `make up` creates `.env` (or set `LOCAL_SDK=false` in `.env`). `make up` then pulls `ghcr.io/idaholab/prometheus_core/prometheus_sdk-devel` at the tag pinned by `PROMETHEUS_API_BASE_IMAGE_HASH` in the `Makefile`. CI publishes a new tag (`<commit date>-<7 char sha>`) after every green run on `devel`; see the [package page](https://github.com/idaholab/prometheus_core/pkgs/container/prometheus_core%2Fprometheus_sdk-devel) for the list. Set `PROMETHEUS_API_BASE_IMAGE_HASH` in `.env` to run against a different one.

#### Option B: build it locally from `../sdk`

Use this when you're changing the SDK, or want the platform to use exactly the SDK you have checked out.

Answer yes (Enter) to the base image question that `make up` asks until `.env` has the line. Or set the line in `.env` yourself:

```dotenv
LOCAL_SDK=true
```

`make up` (and `make build`, `make ng-up`) then first runs `make base-image`, which builds `prometheus_api:local` from `../sdk` for your machine's architecture, and builds every service `FROM` it. The pinned `PROMETHEUS_API_BASE_IMAGE_HASH` is ignored; you get whatever SDK is checked out next to the platform. After pulling SDK changes, the next `make up` rebuilds it (Docker's cache keeps that fast when nothing changed).

The SDK base image, the backend and the frontend import the registry build cache that CI publishes (`amd64` or `arm64`, from your machine), so a first build reuses layers instead of rebuilding them. The agent images aren't published, so they still build locally. Importing a registry cache needs Docker's containerd image store (the default in recent Docker Desktop); if your builds ignore it, enable it under Settings → General. To build without the cache, for example when offline, set `USE_BUILD_CACHE=false` in `.env` or on the command line. A fork can point `BUILD_CACHE` at its own cache prefix.

### 3. Start the stack

```bash
make up      # build + start everything (detached)
make logs    # tail all services (SERVICE=<name> to filter)
make ps      # show running services
```

`make up` runs `make generate` first, which scans `agents/*/docker-compose.yml` and writes `docker-compose.agents.yml`. **Do not hand-edit that file** — re-run `make generate` after adding or removing an agent (or use `make ng-up` to skip regeneration). Agents in `agents/debug-agents/` and `agents/optional/` (OSTI research) are skipped unless `DEBUG_AGENTS=true` / `OPTIONAL_AGENTS=true`.

Launch and restart targets run `make clear-agent-registry` before starting services. This deletes the agent registrations (the `prometheus:agent-registry` Valkey key) so agents you removed don't linger, while preserving Valkey conversation and artifact state.

The first run also builds every agent image and pulls (or, with `LOCAL_SDK=true`,
builds) the `prometheus_api` base image, so it's slower than later runs — expect roughly **5 to 15 minutes**
depending on your connection and machine. Use `make up-fg` instead of `make up`
to watch that build/startup happen in the foreground rather than waiting on a
detached container with no output.

`make ps` once everything is healthy looks like:

```
NAME                                    IMAGE                                     SERVICE               STATUS
prometheus_platform-admin-db-1          postgres:16-alpine                        admin-db              Up (healthy)
prometheus_platform-backend-1           prometheus_platform-backend               backend               Up (healthy)
prometheus_platform-client-agent-1      prometheus_platform-client-agent          client-agent          Up (healthy)
prometheus_platform-frontend-dev-1      prometheus_platform-frontend-dev          frontend-dev          Up
prometheus_platform-redis-1             valkey/valkey-bundle:9.1.3                redis                 Up
prometheus_platform-synthesis-agent-1   prometheus_platform-synthesis-agent       synthesis-agent       Up (healthy)
```

Services and host ports:

| Service | URL / Port | Role |
|---|---|---|
| React frontend | http://localhost:5150 (dev profile, default) / 8080 (prod profile) | Entry point |
| Backend (FastAPI) | http://localhost:8600 (`BACKEND_PORT`) | JSON/SSE API + auth/sessions; agent registry (`/v1/agents`) + A2A gateway (`/a2a/{agent_name}`) |
| Client agent | internal only; http://localhost:8001 in system-test mode | Orchestrator |
| Valkey | localhost:6379 | Redis-compatible state, status, artifact metadata, agent registrations |
| Postgres (`admin-db`) | internal only | Backend admin plane (users, OIDC config, signing keys) |

### Stop or reset the stack

```bash
make down                  # stop everything (down-v also drops volumes)
make clear-agent-registry  # stop services + delete the agent registrations from Valkey
make clobber               # stop services + delete admin-db and Valkey (asks first)
```

`make down` and the start targets remove the dev frontend container and its `node_modules` volume, so packages you `npm install` inside it don't survive. Add them to `package.json` instead; `make up` or `make restart` rebuilds the image with them.

Reinstalling, or lost your `.env`? The old volumes still use the old database passwords, and their rows are encrypted with the old key. The backend can't connect, and the setup wizard doesn't run. `make clobber` deletes those volumes (all users, keys and history) so the next `make up` starts fresh.

### Log in

Upon first startup, you will be prompted to create a username and password. Save these credentials as you will need them when you log in.

If you forget your password while running the project locally, start the platform and clear its local user accounts:

```bash
make up
make clear-admin-users
```

The `make clear-admin-users` command deletes all local user accounts. Refresh the application afterward; you will be prompted to create a new username and password. If you use `make up-fg` instead of `make up`, leave it running and run `make clear-admin-users` from a second terminal in the project directory.

## Local frontend development (hot reload)

The React frontend supports hot reload against an already-running Compose stack:

```bash
# 1. Start the stack. The backend is published on 8600 regardless of PROFILE.
#    Use PROFILE= to skip the containerized frontend so it doesn't hold port 5150.
make PROFILE= up

# 2. Run the Vite dev server locally.
cd frontend
make install
make dev           # http://localhost:5150
```

The Vite dev server proxies `/api` to the backend at `VITE_BACKEND_URL` (default `http://localhost:8600`), which maps to the containerized backend.

## Local Kubernetes cluster with k3d

A prototype for running Prometheus on Kubernetes locally. `make cluster-up` creates a one-node
[k3d](https://k3d.io) cluster, and `make cluster-deploy` installs the stack into it with the Helm
chart in `../infrastructure/helm/prometheus/`. The Docker Compose workflow above is unchanged and
doesn't need any of this.

```bash
make cluster-up
make build LOCAL_SDK=true PROFILE=prod   # or skip both steps and use published images, below
make cluster-push
make cluster-deploy PROMETHEUS_IMAGE_REGISTRY=k3d-prometheus-registry.localhost:5001 PROMETHEUS_IMAGE_TAG=local
# open http://localhost:8080
```

Run the targets from `platform/`. On Windows, run them from your WSL2 distro. See
[Windows + WSL2 setup](docs/docs/windows-wsl2-setup.md).

| Tool | Where to install it |
|---|---|
| Docker | [Docker Desktop](https://docs.docker.com/desktop/) or [Docker Engine](https://docs.docker.com/engine/install/) |
| k3d | [k3d installation](https://k3d.io/stable/#installation) |
| kubectl | Included with Docker Desktop. Otherwise, [Install kubectl](https://kubernetes.io/docs/tasks/tools/) |
| Helm | [Installing Helm](https://helm.sh/docs/intro/install/) |
| Tilt | [Install Tilt](https://docs.tilt.dev/install.html) |

| Target | What it does |
|---|---|
| `make cluster-up` | Checks the tools, then creates the cluster. Starts it if it's stopped, and does nothing if it's already running |
| `make cluster-down` | Deletes the cluster |
| `make cluster-reset` | `cluster-down`, then `cluster-up` |
| `make cluster-push` | Pushes the images `make build` made to the cluster registry as `prometheus_<name>-devel:local` (`PUSH_TAG=` to change). Images that weren't built are skipped |
| `make cluster-deploy` | Runs `init-env`, copies `.env` into the `prometheus-env` and `prometheus-env-private` Secrets, installs or upgrades the chart, and waits until every pod is ready. Then, like `make up`, it checks the frontend and `/api` through the ingress and waits until every agent is registered with LiteLLM (`CHECK=false` skips this) |
| `make cluster-undeploy` | Uninstalls the chart. The databases and Valkey keep their volumes |
| `make cluster-status` | Lists the pods, services, ingress and volumes |
| `make cluster-logs SVC=backend` | Follows one service's logs |
| `make cluster-clobber` | Uninstalls the chart and deletes its volumes (users, keys, history), after confirmation |

Set `SKIP_PREREQUISITES=1` to skip the tool check.

Images are `$(PROMETHEUS_IMAGE_REGISTRY)/prometheus_<name>-devel:$(PROMETHEUS_IMAGE_TAG)`. By
default they come from ghcr.io at a pinned tag (`<commit date>-<sha7>`, as `publish.yml` publishes
them). The agent images are published only from the commit that added them to `publish.yml` on, so
use local builds until then.

Agents: client-agent, synthesis-agent and form-filler-agent run by default. `DEBUG_AGENTS=true`
adds the debug agents and `OPTIONAL_AGENTS=true` the optional ones, as with Compose. Each agent's
chart settings live next to it in `agents/<name>/helm-values.yaml`, and `cluster-deploy` passes
every one of them. Adding an agent means a Dockerfile, its compose file and a `helm-values.yaml`:

```yaml
agents:
  my-agent:              # the Service name, and the name it registers with LiteLLM
    enabled: true
    image:
      repository: prometheus_my-agent-devel
    env:                 # extra variables beyond the shared ones
      MY_SETTING: "1"
```

The chart's `values.yaml` documents every setting, and `values.schema.json` rejects unknown ones.
Service names are fixed (`backend`, `litellm`, `redis`, ...) to match Compose, so install one
release per namespace. In the cluster, `/api` goes from the ingress straight to the backend; the
backend's `/healthz` and `/readyz` and the client-agent are reachable with
`kubectl port-forward svc/<name>`.

Behind a TLS-inspecting proxy, outbound HTTPS from the pods (LiteLLM to the LLM provider, agents
to DeepLynx) fails certificate verification. Pass the proxy's CA certificate and the backend,
LiteLLM and the agents trust it on top of their own CA bundles:

```bash
make cluster-deploy EXTRA_CA_CERT=/path/to/ca.pem
```

Nothing is added when `EXTRA_CA_CERT` is unset.

The in-cluster LiteLLM uses `litellm_config.yaml`, the same file Compose mounts, which sends model
requests to Anthropic with `LLM_API_KEY`. To send them somewhere else, such as another LiteLLM
service, pass your own config. Keep `general_settings` from `litellm_config.yaml` and change the
`model_list` entries:

```bash
make cluster-deploy LITELLM_CONFIG=/path/to/litellm_config.yaml
```

Agents keep `LLM_CONFIG_PROFILE=registry`, so every model request still goes through the in-cluster
LiteLLM.

On the INL network, `cluster-up` downloads the INL root CA from
`https://certstore.inl.gov/pki/CAINLROOT_B64.crt` to `~/.cache/prometheus/` and trusts it inside
the node, so Kubernetes can pull its own system images through TLS inspection. Don't delete the
cached file while the cluster exists. If `HTTP_PROXY` or `HTTPS_PROXY` is set in your shell, it's
passed to the node.

## Full-system tests

Full-system tests exercise the same LLM-driven planning, parameter requests, specialist agents, and artifacts as the frontend. They never start or reconfigure Docker. Start the full platform with the client-agent host port enabled, then run the suite separately:

```bash
make PROMETHEUS_SYSTEM_TESTING=true up
make test-system
```

`tests/system/prometheus.py` provides concise test helpers for starting a chat, prompting, submitting requested parameters, approving plans, inspecting typed artifacts, and making LLM-judged semantic assertions. It wraps the lower-level lifecycle stream and production artifact APIs in `tests/system/a2a_client.py`.

## Configuration

Backend settings come from `backend/app/config.yml` (override the path with `PROMETHEUS_CONFIG_PATH`):

| Key | Description |
|-----|-------------|
| `agent-url` | Client-agent A2A endpoint (default: `http://localhost:8001`). Overridden by `CLIENT_AGENT_URL`. |
| `agent-secret` | Bearer token for agent auth. Overridden by `AGENT_SECRET`. |
| `redis-url` | Redis connection URL for session/conversation state. Overridden by `REDIS_URL`. |
| `jwt-secret` | Session-cookie signing key. Overridden by `BACKEND_JWT_SECRET`. |
| `debug` | Enable debug features |
| `auto-approve-steps` | Skip manual approval between workflow steps |
| `chat-suggestion-title`, `workflow-suggestions` | Suggestion cards on the chat's welcome screen, for the Beginner chat type, and the line above them. Off unless set: the shipped `config.yml` has none, and the frontend has no fallback list. Per-project cards come later (PPLT-641). |

The React app itself is configured through `frontend/config.ts` and `VITE_*` environment variables (e.g. `VITE_BACKEND_URL`).

Notable environment variables (see `.env.example` for the full list):

| Variable | Purpose |
|---|---|
| `LLM_CONFIG_PROFILE` | Required; installed agent LLM mapping, e.g. `anthropic`, `openai`, `inl_hpc`, `inl_litellm`, `amsc`, or `anl_asksage` (no default; `registry` is not supported) |
| `LLM_CONFIG_FILE` | Optional custom YAML path inside the agent container; overrides `LLM_CONFIG_PROFILE` |
| `DEBUG_AGENTS` | When `true`, also build and start the mock agents in `agents/debug-agents/` |
| `OPTIONAL_AGENTS` | When `true`, also build and start the heavy agents in `agents/optional/` (OSTI research; its PDF/ML dependencies make it the slowest image to build) |
| `LOCAL_DEEPLYNX` | When `true`, also start DeepLynx from its published images and point the `DEEPLYNX_*` settings at it ([Local DeepLynx install](docs/docs/local-deeplynx.md)) |
| `PROMETHEUS_SYSTEM_TESTING` | When `true`, Make includes the Compose override that publishes the client-agent on `CLIENT_AGENT_PORT` |
| Provider API keys | Credentials referenced by the selected profile; see `.env.example` |
| `AGENT_SECRET_REQUIRED` | Enforce Bearer auth on specialist agents (default `true`) |
| `LOCAL_CERT_FILE` / `CERT_FILE` | CA bundle path on host / inside containers |
| `HTTP_PROXY` / `HTTPS_PROXY` / `NO_PROXY` | Corporate proxy settings |

### DeepLynx storage

DeepLynx configuration is required for standard agent execution records. The simplest setup is `LOCAL_DEEPLYNX=true` in `.env` (step 1): `make up` then also starts DeepLynx from its published images and `make deeplynx-setup` fills in the settings below for it. See [Local DeepLynx install](docs/docs/local-deeplynx.md), which also covers building DeepLynx from source.

To use a DeepLynx you already have instead, set either `DEEPLYNX_JWT_TOKEN` or both `DEEPLYNX_KEY` and `DEEPLYNX_SECRET`, together with `DEEPLYNX_ORG_ID` and `DEEPLYNX_PROJECT_ID`. `DEEPLYNX_BASE_URL` is optional and uses the SDK default when omitted. `DEEPLYNX_DATA_SOURCE_ID` is also optional when the project has a default data source.

### Optional integrations (work in progress)

**OIDC single sign-on** — alternative to the local-users login. Providers are *not* configured by environment variable: an admin registers each one at runtime through the in-app admin UI (`POST /api/admin/oidc-providers`), which stores it in admin-db with the client secret encrypted at rest. Login then lives at `GET /api/auth/login/{provider_id}`. See `docs/docs/dev-docs/multi-user-setup.md`.

## Project structure

```
platform/
  Makefile                  # Top-level orchestration (Compose, generate, tests)
  docker-compose.yml        # Core infra: Valkey, Postgres (admin-db), client-agent, backend, frontend
  docker-compose.agents.yml # Auto-generated from agents/*/docker-compose.yml — do not edit
  scripts/
    generate-agents-compose.sh
  backend/
    app/                    # FastAPI app: routers, services, contract, config
    tests/
  frontend/                 # React + Vite single-page app
    src/                    # App, components, viewers, lib (backend contract adapter)
    public/                 # Static assets, custom-element JSX, IFC/VTK JS bundles
    Dockerfile              # dev (Vite) + prod (nginx) build stages
    nginx/                  # prod nginx template (SPA, /api proxy via $BACKEND_UPSTREAM, /healthz)

  agents/
    client-agent/           # A2A orchestrator
    optional/               # heavy agents, only with OPTIONAL_AGENTS=true
      osti-research-agent/  # OSTI literature search (PDF/ML deps, slow build)
    artifact-debug-agent/   # Artifact handling test agent
    (debug) corrosion-agent/        # Corrosion analysis specialist
    (debug) radiation-agent/        # Radiation damage specialist
    (debug) thermal-agent/          # Thermal analysis specialist
    (debug) material-data-agent/    # Material data retrieval
    (debug) synthesis-agent/        # Report synthesis

  tests/                    # Infrastructure / integration tests for the full stack
  docs/                     # Project documentation (Zensical site)
```

## Development

### Frontend (`frontend/Makefile`)

```bash
cd frontend

make install     # npm install
make dev         # Vite dev server on port 5150 (hot reload)
make build       # Production bundle → dist/
make lint        # eslint
make format      # Prettier (make format-check to only check)
make typecheck   # tsc
make check       # format-check + lint + typecheck + test
```

The Vite dev server proxies `/api` to the backend (`VITE_BACKEND_URL`, default `http://localhost:8600`). React unit tests live alongside the source as `src/**/*.test.ts`.

### Per-agent

Each agent has its own `pyproject.toml`; the client-agent additionally ships a `tests/` suite. Run from the agent directory:

```bash
cd agents/client-agent
uv sync
PYTEST_DISABLE_PLUGIN_AUTOLOAD=1 uv run python -m pytest -p pytest_asyncio.plugin tests
```

### Infrastructure tests (`tests/`)

```bash
make test-static       # Static checks of compose, env vars, ports — no Docker needed
make test-integration  # Hits the running containers (start the stack first via make up)
make test-infra        # Both
```

See `tests/README.md` for how the integration tests pick a stack and run in CI without real LLM or DeepLynx credentials.

### Startup check

`make up` returns only once the platform is up. It first waits for every service with a healthcheck to report healthy (`docker compose up --wait`), then runs `make check`. That checks the backend and frontend on their host ports, the frontend's `/api` proxy, and that the client-agent and every included agent have registered with the backend's agent registry. `restart`, `ng-up` and `ng-restart` do the same, and the `-fg` targets can't, since they never return. Set `CHECK=false` to return as soon as the containers start, and run `make check` later against a running stack. CI's `platform: up` job runs the same `make up`, then `make test-integration` against that stack.

A healthy agent shows only that it serves HTTP. Registration with the backend runs in the background, so `make check` is what confirms that the platform can route to the agent. Every per-agent `docker-compose.yml` must define a healthcheck on the base class's health endpoint, and `make test-static` enforces it.

## Troubleshooting

_TBD — common issues and fixes will be collected here as they come up._

## Documentation

- [Windows + WSL2 setup](docs/docs/windows-wsl2-setup.md) - installing and verifying Docker Desktop's WSL2 integration before running `make up`
- [Local Kubernetes cluster with k3d](#local-kubernetes-cluster-with-k3d) - prototype local cluster setup
- [Architecture](docs/docs/dev-docs/architecture.md)
- [Client-agent developer guide](agents/client-agent/README.md)
- [Adding agents](docs/docs/dev-docs/adding-agents.md)
- [Artifacts](docs/docs/dev-docs/artifacts.md)
- [Multi-user setup](docs/docs/dev-docs/multi-user-setup.md) - identity JWTs, credential broker, running single-user without signing keys
- [Visualization plugins](docs/docs/dev-docs/visualization-plugins.md)
- [Migration guide](docs/docs/dev-docs/migration.md) - what changed from the original projects and why
- [Self-hosted DeepLynx](docs/docs/local-deeplynx.md) - roll out your own DeepLynx instance and connect the platform to it
