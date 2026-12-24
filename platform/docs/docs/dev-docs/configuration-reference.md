# Configuration Reference

Every variable the platform reads from `.env` or sets on a container, who
consumes it, and what it is for. It is the inventory behind `.env.example`
(the commented template you copy) and `docker-compose.yml` (the wiring), and
the input for any other deployment target, such as a Helm chart, that has to
supply the same values.

`encryption-and-keys.md` explains *why* the secrets exist and what breaks when
one is lost or rotated; this page does not repeat that. `multi-user-setup.md`
is the operational how-to for the identity and OIDC variables.

`tests/infrastructure/test_env_vars.py` keeps this page honest: a variable that
appears in a Compose file or in `.env.example` and has no row below fails
`make test-static`, and so does a row for a variable that no longer exists.

## How to read the tables

**Class** says how the value varies between deployments:

| Class | Meaning |
|---|---|
| `secret` | Generated once per deployment and never shared between environments. Losing or rotating it has consequences; see `encryption-and-keys.md`. |
| `env` | Differs per environment (a URL, an ID, a provider choice). Not secret, but there is no safe universal default. |
| `tuning` | Same everywhere unless an operator has a reason to change it. |
| `fixed` | Wiring set by Compose to a constant, such as a service name or port. Not meant to be set in `.env`. Another deployment target sets its own equivalent. |
| `host` | Only meaningful to Docker Compose on a developer machine (published ports, build options). A cluster deployment has no use for it. |

**Secret?** is `yes` for anything whose exposure is a security problem,
including values derived from a secret (a URL containing a password).

**Consumers** names the Compose services that receive the value. "Agents"
means `client-agent` plus every specialist agent under `agents/`; "LLM agents"
means the agents that call a model (see
[Intentional differences between agents](#intentional-differences-between-agents)).

## LLM provider

| Variable | Consumers | Secret? | Class | Default | Required when |
|---|---|---|---|---|---|
| `LLM_CONFIG_PROFILE` | LLM agents | no | env | none | Always. Compose refuses to start without it (`:?`). |
| `LLM_API_KEY` | LLM agents | yes | secret | blank | Always in practice: `scripts/init_env.py` stops if the chosen profile's key is blank. |
| `EMBEDDING_API_KEY` | LLM agents | yes | secret | blank | The `anthropic` and `anl_asksage` profiles, when embeddings are used. |
| `LLM_CONFIG_FILE` | LLM agents | no | env | blank | Only to override the profile with a custom YAML, which must exist inside every agent container. On Kubernetes, `config.llm.configFile` in the Helm chart mounts one and sets this. |

## Platform secrets

Generated into `.env` by `scripts/init_env.py` when blank. Never put a real
value in a committed file.

| Variable | Consumers | Secret? | Class | Default | Required when |
|---|---|---|---|---|---|
| `AGENT_SECRET` | backend, agents | yes | secret | generated (64 hex) | Always. Bearer token for agent-to-agent calls and registry registration. |
| `LITELLM_MASTER_KEY` | backend, agents | yes | fixed | `${AGENT_SECRET}` | Never set by hand. The SDK sends it as its registry token, and the registry checks `AGENT_SECRET`. |
| `REDIS_PASSWORD` | redis, backend, agents | yes | secret | generated (64 hex) | Always. Valkey runs with `--requirepass`. |
| `ADMIN_DB_PASSWORD` | admin-db, backend | yes | secret | generated (64 hex) | Always. Do not change it after the first start: Postgres keeps the original in its data volume. |
| `BACKEND_JWT_SECRET` | backend only | yes | secret | generated (64 hex) | Always. The backend refuses to start with it empty. Signs the session cookie. |
| `ADMIN_DB_ENCRYPTION_KEY` | backend only | yes | secret | generated (Fernet) | Always, though local-password login works without it. Must be a valid Fernet key (urlsafe base64 of 32 bytes). |
| `ADMIN_DATABASE_URL` | backend only | yes | fixed | `postgresql+asyncpg://admin:${ADMIN_DB_PASSWORD}@admin-db:5432/prometheus` | Only to point the backend at an external Postgres. It embeds the password. |
| `POSTGRES_USER` | admin-db | no | fixed | `admin` | Container setting, not read from `.env`. |
| `POSTGRES_PASSWORD` | admin-db | yes | fixed | `${ADMIN_DB_PASSWORD}` | Container setting, filled from `ADMIN_DB_PASSWORD`. |
| `POSTGRES_DB` | admin-db | no | fixed | `prometheus` | Container setting, not read from `.env`. |

## Multi-user identity

Only the backend mints identity tokens; everything else verifies. See
`multi-user-setup.md`.

| Variable | Consumers | Secret? | Class | Default | Required when |
|---|---|---|---|---|---|
| `USER_IDENTITY_REQUIRED` | backend, agents | no | tuning | `true` | Set `false` only for a local smoke test without a signing key. |
| `USER_IDENTITY_ISS` | backend, agents | no | tuning | `prometheus-platform` | Must match across backend and every agent, including third-party ones. |
| `USER_IDENTITY_AUD` | backend, agents | no | tuning | `prometheus-agents` | Must match across backend and every agent. |
| `JWKS_URL` | backend, agents | no | fixed | `http://backend:8000/.well-known/jwks.json` | Override only for an agent outside this network; give it the platform's public JWKS URL. |
| `USER_IDENTITY_PUBLIC_KEY` | backend, agents | no | env | blank | Only when there is no `JWKS_URL`; static keys do not follow an admin-UI rotation. |
| `USER_IDENTITY_PRIVATE_KEY` | backend only | yes | secret | blank | Only for a hand-generated static key. The backend creates its own signing key in admin-db on first start, and that key wins once it exists. Never set on an agent. |
| `USER_IDENTITY_TTL` | backend only | no | tuning | `7200` | Never required. Minted-token lifetime in seconds. |
| `CREDENTIAL_BROKER` | backend, agents | no | tuning | `env` | `vault` switches to per-user Vault policies. Every agent must see the same value. |
| `BACKEND_PUBLIC_URL` | backend only | no | env | blank | Once any OIDC provider is configured. The origin the *browser* uses; it must match the provider's registered redirect URI. |

## Service wiring

| Variable | Consumers | Secret? | Class | Default | Required when |
|---|---|---|---|---|---|
| `REGISTRY_URL` | backend, agents | no | fixed | `http://backend:8000` | Only for an agent registering with a backend outside its network. |
| `REDIS_URL` | backend, agents | no | fixed | `redis://redis:6379` | Only for external Valkey. The password comes from `REDIS_PASSWORD`, not this URL. |
| `CLIENT_AGENT_URL` | backend | no | fixed | `http://client-agent:8000` | Never in Compose. `docker-compose.e2e.yml` points it at the stub. |
| `EXTERNAL_AGENT_URL` | each agent | no | fixed | `http://<service-name>:8000` | Never set from `.env`. Each agent advertises its own address; the value is per service. |
| `AGENT_PORT` | each agent | no | fixed | `8000` | Never set from `.env`. |
| `AGENT_SECRET_REQUIRED` | backend, agents | no | tuning | `true` | Set `false` in development only, to let agents accept calls without `AGENT_SECRET`. |
| `ARTIFACT_REGISTRY_TTL_SECONDS` | backend, agents | no | tuning | `0` (no expiry) | Never. Artifact catalogs live as long as their conversations; a number restores the SDK's 7-day expiry. Every service that registers artifacts needs the same value. |

## DeepLynx storage

Required by standard agent execution. Pick one authentication method: the JWT,
or both key and secret. See `../sdk/docs/ENV_SETUP.md`. All seven reach the backend
and every agent except the end-to-end test stub.

DeepLynx is always a separate service: the chart never deploys it, so on a
cluster these point at an existing DeepLynx the pods can reach. `make
cluster-dev` and `make cluster-deploy` stop first if `.env`'s authentication,
organization or project is missing (`sync-env-secrets.sh --check`).

| Variable | Consumers | Secret? | Class | Default | Required when |
|---|---|---|---|---|---|
| `DEEPLYNX_BASE_URL` | backend, agents | no | env | `https://deeplynx.inl.gov/api/v1` | Never; override for another DeepLynx. |
| `DEEPLYNX_KEY` | backend, agents | yes | secret | blank | Key and secret authentication (both, or use the JWT). |
| `DEEPLYNX_SECRET` | backend, agents | yes | secret | blank | Key and secret authentication (both, or use the JWT). |
| `DEEPLYNX_JWT_TOKEN` | backend, agents | yes | secret | blank | JWT authentication. |
| `DEEPLYNX_ORG_ID` | backend, agents | no | env | blank | Always, for agent execution. |
| `DEEPLYNX_PROJECT_ID` | backend, agents | no | env | blank | Always, for agent execution. |
| `DEEPLYNX_DATA_SOURCE_ID` | backend, agents | no | env | blank | Optional. Pins the DeepLynx data source instead of letting the SDK choose. |

## Backend tuning

| Variable | Consumers | Secret? | Class | Default | Required when |
|---|---|---|---|---|---|
| `PROMETHEUS_MAX_UPLOAD_BYTES` | backend, client-agent | no | tuning | `104857600` (100 MiB) | Never. Any proxy in front must allow at least this much. |
| `PROMETHEUS_MESH_CACHE_DIR` | backend | no | fixed | `/cache/prometheus-mesh` | Never. Must sit on persistent storage: without it every restart reconverts every mesh. |
| `PROMETHEUS_MESH_WORKERS` | backend | no | tuning | `2` | Never. VTK pool size per web worker. |
| `PROMETHEUS_MESH_TIMEOUT_SECONDS` | backend | no | tuning | `120` | Never. On expiry the artifact degrades to a download. |
| `PROMETHEUS_INTERACTION_MAX_TIMEOUT_SECONDS` | backend | no | tuning | `3600` | Never. Longest wait an agent may request for approval. |
| `PROMETHEUS_INTERACTION_MAX_PENDING_PER_USER` | backend | no | tuning | `20` | Never. Cap on one user's unanswered approval requests. |
| `BACKEND_WORKERS` | backend | no | tuning | `1` | Never. Above 1 is supported, but each worker gets its own VTK pool, so memory must cover the total. |
| `BACKEND_COOKIE_NAME` | backend only | no | host | blank: `prometheus_session`, or `prometheus_session_<project>` from the Makefile under a `COMPOSE_PROJECT_NAME` other than `prometheus_platform` | Never. Two platforms on one host need different names, because browsers share cookies across ports. It must be an RFC 6265 token (letters, digits and a few symbols, no spaces, `;` or `=`); the backend refuses to start otherwise. The chart sets it from `backend.cookieName`. |
| `BACKEND_MEM_LIMIT` | backend | no | host | `4g` | Never. Compose `mem_limit`; a cluster uses the container's memory limit instead. |
| `PROMETHEUS_HEARTBEAT_INTERVAL` | thread-pattern-agent | no | tuning | `15` | Never. Streaming and heartbeat demo only. |

## Orchestrator

| Variable | Consumers | Secret? | Class | Default | Required when |
|---|---|---|---|---|---|
| `ORCHESTRATOR_TASK_PLAN` | client-agent | no | tuning | `false` | Never. `true` (or `1`, `yes`) makes the orchestrator draft a task plan for a multi-step request and ask the user to approve it, and again when the plan changes; see `docs/design/orchestrator-task-plan.md`. Read when the client-agent starts. |

## Development frontend

| Variable | Consumers | Secret? | Class | Default | Required when |
|---|---|---|---|---|---|
| `VITE_BACKEND_URL` | frontend-dev | no | fixed | `http://backend:8000` | Never. Dev-server proxy target; the production frontend proxies in its nginx config. |
| `CHOKIDAR_USEPOLLING` | frontend-dev | no | fixed | `true` | Never. File watching in the bind mount. |
| `HOST_UID` | frontend-dev | no | host | `id -u` | Never. The Makefile exports it so Vite writes files you own. |
| `HOST_GID` | frontend-dev | no | host | `id -g` | Never. |

## End-to-end test stub

Set only by `docker-compose.e2e.yml` on `stub-client-agent`, which replaces the
client-agent for the frontend end-to-end tests.

| Variable | Consumers | Secret? | Class | Default | Required when |
|---|---|---|---|---|---|
| `SAMPLES_PORT` | stub-client-agent | no | fixed | `8100` | Never. Port the stub serves sample artifacts on. |
| `SAMPLES_BASE_URL` | stub-client-agent | no | fixed | `http://stub-client-agent:8100` | Never. Must match `SAMPLES_PORT`. |

## Host ports and publishing

Compose only. A cluster exposes services through Services and an Ingress.

| Variable | Consumers | Secret? | Class | Default | Required when |
|---|---|---|---|---|---|
| `PUBLISH_ADDR` | every published port | no | host | blank (all interfaces) | Never. An IP such as `127.0.0.1` restricts publishing to that address. |
| `REDIS_LOCAL_PORT` | redis | no | host | `6379` | Never. |
| `ADMIN_DB_LOCAL_PORT` | admin-db | no | host | `5432` | Never. Always bound to `127.0.0.1`. |
| `BACKEND_PORT` | backend | no | host | `8600` | Never. Keep in sync with the Makefile. |
| `FRONTEND_DEV_PORT` | frontend-dev | no | host | `5150` | Never. Keep in sync with the Makefile. |
| `FRONTEND_PROD_PORT` | frontend-prod | no | host | `8080` | Never. Keep in sync with the Makefile. |
| `CLIENT_AGENT_PORT` | client-agent | no | host | `8001` | Never. Published only when `PROMETHEUS_SYSTEM_TESTING=true`. |
| `ARTIFACT_DEBUG_PORT` | artifact-debug-agent | no | host | `8008` | Never. |
| `CODE_RENDER_DEBUG_PORT` | code-render-debug-agent | no | host | `8010` | Never. |
| `E2E_ADMIN_DB_LOCAL_PORT` | `make up-e2e` | no | host | `5442` | Never. Moves the end-to-end stack's admin-db port off a port your machine uses. The dev stack's `ADMIN_DB_LOCAL_PORT` doesn't reach that stack. |
| `E2E_REDIS_LOCAL_PORT` | `make up-e2e` | no | host | `6390` | Never. Moves the end-to-end stack's Valkey port off a port your machine uses. The dev stack's `REDIS_LOCAL_PORT` doesn't reach that stack. |
| `E2E_BACKEND_PORT` | `make up-e2e` | no | host | `8610` | Never. Moves the end-to-end stack's backend port off a port your machine uses. The dev stack's `BACKEND_PORT` doesn't reach that stack. |
| `E2E_FRONTEND_PROD_PORT` | `make up-e2e` | no | host | `8090` | Never. Moves the end-to-end stack's frontend port off a port your machine uses. The dev stack's `FRONTEND_PROD_PORT` doesn't reach that stack. The tests then also need `E2E_BASE_URL` (`playwright.full.config.ts`). |

## Build and make options

Read by the Makefile and the image builds. None of these reach a running
container.

| Variable | Consumers | Secret? | Class | Default | Required when |
|---|---|---|---|---|---|
| `PROMETHEUS_API_BASE_IMAGE_REPO` | image builds | no | host | `ghcr.io/idaholab/prometheus_core/prometheus_sdk-devel` | Never. |
| `PROMETHEUS_API_BASE_IMAGE_HASH` | image builds | no | host | pinned in the Makefile | Never. |
| `LOCAL_SDK` | Makefile | no | host | `false` | Never. `true` builds the SDK base image from `../sdk`. |
| `DEBUG_AGENTS` | Makefile | no | host | `false` | Never. Includes `agents/debug-agents/*`. |
| `OPTIONAL_AGENTS` | Makefile | no | host | `false` | Never. Includes `agents/optional/*`. |
| `PROMETHEUS_SYSTEM_TESTING` | Makefile | no | host | `false` | Never. Publishes the client-agent for host-driven system tests. |
| `HTTP_PROXY` | image builds, the k3d node (`make cluster-up`) | no | host | blank | Behind a corporate proxy. |
| `HTTPS_PROXY` | image builds, the k3d node (`make cluster-up`) | no | host | blank | Behind a corporate proxy. |
| `NO_PROXY` | image builds, the k3d node (`make cluster-up`) | no | host | blank | Behind a corporate proxy. |
| `USE_BUILD_CACHE` | Makefile | no | host | `true` | Never. `false` builds without the registry build cache. |
| `BUILD_CACHE` | image builds | no | host | `ghcr.io/idaholab/prometheus_core/buildcache-prometheus` | Never. Required by `docker-compose.build-cache.yml` (`:?`). |
| `BUILD_CACHE_PLATFORM` | image builds | no | host | `amd64` or `arm64`, from `uname -m` | Never. Required by `docker-compose.build-cache.yml` (`:?`). |
| `PYTHONDONTWRITEBYTECODE` | agents | no | fixed | `1` | Never. Container setting on some agents. |
| `PROFILE` | Makefile | no | host | `dev` | Never. `prod` runs the nginx frontend instead of Vite; empty leaves the frontend out. |
| `UP_ARGS` | Makefile | no | host | blank | Never. Extra flags for `docker compose up`. |
| `CHECK` | Makefile | no | host | `true` | Never. `false` returns from `make up` without waiting for `make check`. |
| `WAIT_TIMEOUT` | Makefile | no | host | `600` | Never. Seconds `docker compose up --wait` waits for healthchecks. |
| `CHECK_TIMEOUT` | Makefile | no | host | `300` | Never. Seconds `make check` waits for the platform and its agents. |
| `COMPOSE_PROJECT_NAME` | Makefile | no | host | `prometheus_platform` | Never. Set a distinct one to run stacks from two checkouts side by side. |
| `CERTS_CONTEXT` | image builds | no | host | `../common/certs` | Only when the agent layout differs from `platform/agents/<name>/`. |
| `PROMETHEUS_SYSTEM_TEST_URL` | Makefile | no | host | `http://localhost:${CLIENT_AGENT_PORT}` | Never. Where `make test-system` reaches the client-agent. |
| `ENV_READY` | Makefile | no | host | `false` | Never. Set by `make up-e2e` when it has already prepared `.env`. |
| `INIT_ENV_ON_DRY_RUN` | Makefile | no | host | `false` | Never. Lets `make -n` run `init_env.py`; the tests need it. |
| `E2E_TESTING` | Makefile | no | host | `false` | Never. Set by `make up-e2e`. |
| `CLEAR_COMPOSE_FILES` | Makefile | no | host | the Compose files in use | Never. The files `make clear-agent-registry` and `make clobber` act on. |

## Kubernetes (k3d)

Read by the cluster targets in the Makefile, `Tiltfile` and `infrastructure/scripts/`.
They are `make` or environment variables, not container settings, and none reaches a
running pod. The chart's own settings are in
`infrastructure/helm/prometheus/values.yaml`; what to supply for each
`secrets.mode` is under [Secrets modes](#secrets-modes).

No pod mounts a service account token (`automountServiceAccountToken: false`), because
nothing in the platform calls the Kubernetes API. Without NetworkPolicies every pod in
the namespace can reach `admin-db` and Valkey, so turn on `networkPolicy.enabled` before
running the chart on a shared cluster. It admits each pod's callers only. The Ingress sends
`/api` straight to the backend, so `networkPolicy.ingressFrom` has to admit the ingress
controller or load balancer to the backend as well as the frontend. In a namespace that
denies egress by default, also set `networkPolicy.egress.enabled`, and list what the backend
and agents reach outside the release (models, DeepLynx, OIDC, external datastores) in
`networkPolicy.egress.extra`. The client-agent and every agent carry
`app.kubernetes.io/component: agent`, for policies of your own. See `networkPolicy` in the
chart's `values.yaml`.

| Variable | Consumers | Secret? | Class | Default | Required when |
|---|---|---|---|---|---|
| `PROMETHEUS_IMAGE_REGISTRY` | `make cluster-deploy` | no | host | `ghcr.io/idaholab/prometheus_core` | Never. Use `k3d-prometheus-registry.localhost:5001` to run images from `make cluster-push`. |
| `PROMETHEUS_IMAGE_TAG` | `make cluster-deploy` | no | host | `latest`, pulled on every pod start | Never. A `<date>-<sha>` tag from publish-images for a fixed version; `local` (or `PUSH_TAG`) with locally pushed images. |
| `PUSH_TAG` | `make cluster-push` | no | host | `local` | Never. The tag the pushed images get. |
| `CLUSTER_NAMESPACE` | cluster targets | no | host | `prometheus` | Never. One release per namespace. |
| `HELM_ARGS` | `make cluster-deploy` | no | host | blank | Never. Extra `helm upgrade` flags, such as `--set frontend.replicas=2`. Not `secrets.mode`: `cluster-deploy` runs `env` mode only, and fails if it's given one. |
| `EXTRA_CA_CERT` | cluster targets, Tilt | no | host | blank | Behind a TLS-inspecting proxy: the proxy's CA certificate file. |
| `SKIP_PREREQUISITES` | cluster and Compose targets | no | host | blank | Never. `1` skips the tool check. |
| `SERVICE` | `make logs`, `make cluster-logs` | no | host | blank: every service for `make logs`, `backend` for `make cluster-logs` | Never. The service whose logs to follow. |
| `SVC` | `make cluster-logs` | no | host | `backend` | Never. Same as `SERVICE`, for `make cluster-logs` only. |

The chart has no default image tag, so a plain `helm install` must set `global.image.tag`;
without it the render fails rather than deploying images that can't be pulled.
`make cluster-deploy` sets it from `PROMETHEUS_IMAGE_TAG`, and `make cluster-dev` builds every
image itself.

publish-images pushes only the backend, frontend, client-agent and synthesis-agent images
(and the SDK base image). The debug agents (`DEBUG_AGENTS=true`) and the optional agents
(`OPTIONAL_AGENTS=true`) aren't published yet, so `make cluster-deploy` with either flag
can't pull them from `ghcr.io`. Run those with `make cluster-dev`, or build and push them
yourself with `make build` and `make cluster-push`, then
`make cluster-deploy PROMETHEUS_IMAGE_REGISTRY=k3d-prometheus-registry.localhost:5001 PROMETHEUS_IMAGE_TAG=local`.

### Secrets modes

`secrets.mode` in the chart chooses where the two Secrets pods read come from. The
names and the key split are the same in every mode: `prometheus-env`, which every
agent and the backend load whole, for the keys Compose gives the agents from `.env`,
and `prometheus-env-private` for the backend-only keys (`BACKEND_JWT_SECRET`,
`ADMIN_DB_ENCRYPTION_KEY`, `ADMIN_DB_PASSWORD`, `USER_IDENTITY_PRIVATE_KEY`). In `env`
mode `sync-env-secrets.sh` copies only those keys, so the local DeepLynx's secrets,
the proxy settings and `ADMIN_DATABASE_URL` stay on the host, as under Compose. What
breaks when one is lost is in `encryption-and-keys.md`.

| Mode | Source | Use it for | Notes |
|---|---|---|---|
| `env` (default) | `platform/.env`, copied by `sync-env-secrets.sh` | Local k3d | One set of credentials for Compose and the cluster. Values never pass through Helm. The chart creates nothing. |
| `generated` | The chart | A plain `helm install` | Generates every secret you leave unset and keeps it across upgrades. Do not use with tools that apply `helm template` output: each sync would rotate the database password. Kept on `helm uninstall` because the database volume is (`secrets.keepOnUninstall`). Back up the encryption key; see below. With any agent enabled, the render fails without the DeepLynx settings every agent checks at startup: `secrets.values.deeplynxJwtToken` or `deeplynxKey` and `deeplynxSecret` (not both), and `config.deeplynx.orgId` and `projectId`. |
| `existing` | A Secret you manage | EKS, External Secrets, sealed-secrets | Name both under `secrets.existing`, as two different Secrets: the render fails if they're the same, because every agent loads the shared one whole. The chart can't see their contents, so after changing them run `kubectl rollout restart deploy,statefulset -n <namespace>`. |

`make cluster-deploy` and `make cluster-dev` run `env` mode only: they copy `.env` into the two
Secrets before Helm runs, and `cluster-deploy` fails if `HELM_ARGS` sets `secrets.mode`. For
`generated` or `existing`, run `helm upgrade --install` yourself. To move a release from `env` to
`generated`, delete the two Secrets the sync made first (`kubectl delete secret prometheus-env
prometheus-env-private -n <namespace>`), since Helm won't take over Secrets it didn't create. Set
`adminDbPassword` and `adminDbEncryptionKey` in `secrets.values` to their `.env` values: the
database already holds them, so generated ones wouldn't match.

In `generated` mode, set the `secrets.values.*` you supply in a values file kept out of git
(`helm upgrade -f secrets.yaml`), not with `--set`: a `--set` value
ends up in shell history and CI logs. Either way Helm keeps the values, and the Secrets it
rendered, in its release record (`helm get values`, `helm get manifest`), which is itself a
Secret in the namespace, so anyone who can read Secrets there can read them. For credentials
that something else manages, use `existing`.

In `generated` mode the only copy of `ADMIN_DB_ENCRYPTION_KEY` is the `prometheus-env-private`
Secret in the cluster; the database volume doesn't keep a copy. If the Secret is lost while the
database survives, such as when a deleted Secret is regenerated or a backup of the volume is
restored into a new cluster, every encrypted row in admin-db is unreadable. Save it somewhere
safe after the first install:

```bash
kubectl -n prometheus get secret prometheus-env-private \
  -o jsonpath='{.data.ADMIN_DB_ENCRYPTION_KEY}' | base64 -d
```

and give it back as `secrets.values.adminDbEncryptionKey` when you reinstall. What it protects
is in `encryption-and-keys.md`, under "What breaks if a secret is lost or rotated".

Switching an existing cluster from one mode to another: Helm refuses to adopt Secrets it did not
create, so delete `prometheus-env` and `prometheus-env-private` first (`kubectl delete secret`).
That is deliberate: it can't overwrite credentials that something else made. A release installed
under one name can't take over `generated` Secrets another release made, so install one release per
namespace.

## Local DeepLynx (optional)

Only with `LOCAL_DEEPLYNX=true`. Local development tooling, not part of a
cluster deployment. Only the values taken from `.env` are listed; the container
settings inside `docker-compose.deeplynx.yml` and
`docker-compose.deeplynx-insight.yml` belong to DeepLynx and are not inventoried
here.

| Variable | Consumers | Secret? | Class | Default | Required when |
|---|---|---|---|---|---|
| `LOCAL_DEEPLYNX` | Makefile | no | host | `false` | Never. Runs DeepLynx locally and points the platform at it. |
| `DEEPLYNX_INSIGHT` | Makefile | no | host | `false` | Never. Needs `LOCAL_DEEPLYNX=true`. |
| `DEEPLYNX_SERVER_PORT` | local DeepLynx | no | host | `5000` | Never. |
| `DEEPLYNX_UI_PORT` | local DeepLynx | no | host | `3000` | Never. The UI only works with the API on 5000. |
| `DEEPLYNX_DB_PASSWORD` | local DeepLynx | yes | secret | generated | With `LOCAL_DEEPLYNX=true`. Do not change after the first start. |
| `DEEPLYNX_JWT_SECRET` | local DeepLynx | yes | secret | generated | With `LOCAL_DEEPLYNX=true`. |
| `DEEPLYNX_ENCRYPTION_KEY` | local DeepLynx | yes | secret | generated | With `LOCAL_DEEPLYNX=true`. Encrypts credentials DeepLynx stores. |
| `DEEPLYNX_ENCRYPTION_IV` | local DeepLynx | yes | secret | generated | With `LOCAL_DEEPLYNX=true`. |
| `DEEPLYNX_UI_SECRET` | local DeepLynx | yes | secret | generated | With `LOCAL_DEEPLYNX=true`. |

## Local OIDC provider (optional)

Only with `LOCAL_OIDC=true` (see [Local OIDC provider](../local-oidc.md)). Local
development tooling, not part of a cluster deployment. Only the values taken
from `.env` are listed; the container settings inside `docker-compose.oidc.yml`
belong to Keycloak and are not inventoried here.

| Variable | Consumers | Secret? | Class | Default | Required when |
|---|---|---|---|---|---|
| `LOCAL_OIDC` | Makefile | no | host | `false` | Never. Runs a Keycloak locally as an OIDC provider for the login page. |
| `KEYCLOAK_PORT` | local Keycloak | no | host | `8180` | Never. Published on loopback only. |
| `KEYCLOAK_ADMIN` | local Keycloak | no | host | `admin` | Never. Admin console user. |
| `KEYCLOAK_ADMIN_PASSWORD` | local Keycloak | yes | host | `admin` | Never. A published default; Keycloak is reachable from your own machine only. |
| `KEYCLOAK_DB_PASSWORD` | local Keycloak | yes | host | `keycloak` | Never. Do not change after the first start. |

## Intentional differences between agents

The agent Compose files do not share a YAML anchor, so each carries its own
`environment:` block. They differ on purpose in three ways, and
`test_agent_composes_carry_shared_env` fails on any other difference
(`AGENT_OPTIONAL_ENV` in `test_env_vars.py` lists the keys below):

- **LLM variables** (`LLM_CONFIG_PROFILE`, `LLM_CONFIG_FILE`, `LLM_API_KEY`,
  `EMBEDDING_API_KEY`) are set only on agents that call a model. The
  artifact-debug, code-render-debug and thread-pattern agents never do, so they
  also start without an LLM profile.
- **`PROMETHEUS_HEARTBEAT_INTERVAL`** is set only on the thread-pattern agent,
  for its streaming demo.
- **`PROMETHEUS_MAX_UPLOAD_BYTES`** reaches only the backend and client-agent,
  which stage uploads. Specialist agents never see an upload body.

Everything else, including the identity-verification set, `CREDENTIAL_BROKER`
and the `DEEPLYNX_*` set, is the same on every agent. `material-data-agent`'s
service is named `data-agent`, so its `EXTERNAL_AGENT_URL` is
`http://data-agent:8000`, not `http://material-data-agent:8000`.
