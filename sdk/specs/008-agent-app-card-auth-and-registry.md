# 008 — Agent app, card, auth, and registry

status: implemented
sources: README.md, docs/agent/GUIDE.md, docs/agent/QUICK_START.md, docs/ENV_SETUP.md, prometheus_api/agent/base.py, prometheus_api/agent/middleware.py, prometheus_api/agent/registry.py, prometheus_api/agent/debug_routes.py, prometheus_api/agent/manifest.py, prometheus_api/agent/describe.py, tests/test_agent.py, tests/test_describe.py, tests/test_a2a_payloads.py
depends-on: 009, 012

## Purpose
Let specialist agents become hosted A2A services with minimal boilerplate while preserving agent-card metadata, authentication, health/debug routes, and LiteLLM registry integration.

## Requirements
- REQ-008-01: `PrometheusAgent.registry_url()` MUST return stripped `REGISTRY_URL` or the default `http://backend:8000`.
- REQ-008-02: `load_agent_card()` MUST load JSON from the configured path, resolving relative paths next to `__main__.__file__` when available.
- REQ-008-03: `load_agent_card()` MUST set the runtime card URL from `EXTERNAL_AGENT_URL` or derive `http://{hostname}:{AGENT_PORT}`.
- REQ-008-04: Loaded raw cards MUST preserve Prometheus-specific skill metadata and workflows while adding A2A-valid defaults such as `defaultInputModes`, `defaultOutputModes`, and skill `tags`.
- REQ-008-05: Workflow files in `AGENT_WORKFLOWS` or the default `workflows` directory next to the card MUST be loaded from JSON/YAML, accept a single object, list, or `{workflows: [...]}`, and append to any card-defined workflows.
- REQ-008-06: Missing workflow directories MUST be ignored; non-directory workflow paths or non-object workflow entries MUST raise `ValueError`. ⚠ untested
- REQ-008-07: `build_app(register_on_startup=...)` MUST load the card, create the executor, configure an A2A request handler, add `/healthz`, `/api/chat`, `/api/agent-card`, `/.well-known/agent.json`, `/.well-known/agent-card.json`, and `/api/artifacts/{conversation_id}` routes, then call `configure_app(app)`.
- REQ-008-08: Agent apps MUST use `RedisTaskStore` by default and `InMemoryTaskStore` only when `PROMETHEUS_TASK_STORE=memory`.
- REQ-008-09: Bearer auth MUST be required by default; if `AGENT_SECRET_REQUIRED=true` and `AGENT_SECRET` is unset, app configuration MUST fail fast with `RuntimeError`.
- REQ-008-10: Bearer auth middleware MUST exempt health and public agent-card endpoints, reject missing/malformed/invalid authorization with JSON-RPC 401 responses, and never log token values.
- REQ-008-11: Registry registration MUST build payloads with the route key derived from the agent-card name and MUST include `static_headers.Authorization` when `AGENT_SECRET` is configured.
- REQ-008-12: Registry registration MUST delete a stale registration with the same agent name before posting a replacement.
- REQ-008-13: Registry retry counts MUST resolve from explicit args or `REGISTRY_MAX_RETRIES`, ignore invalid values without blocking startup, clamp negative values to zero, and use exponential backoff up to `max_delay`.
- REQ-008-14: App lifespan MUST run subclass `lifespan(app)` and start registry registration as a background task when `register_on_startup=True`.
- REQ-008-15: `/api/chat` MUST accept `{"params": {...}}`, `{"message": {...}}`, or string `message`, execute the standard executor with local task/context IDs, and optionally return serialized events and artifact catalog entries.
- REQ-008-16: `AgentManifest` MUST accept only `manifest_version` 1, an RFC 1123 label as `agent_name`, a non-empty `scopes` list drawn from `shared`, `user` and `conversation`, `egress` entries of a DNS name (labels of at most 63 characters, 253 in all) and a port from 1 to 65535, Kubernetes quantities as `cache.size` and as the values of `resources.requests`, names of at most 63 characters (letters, digits, `.`, `_`, `:` and `-`) for service types, actions and tags, and at most 32 entries in a list or mapping, and MUST reject a field it does not define. It defines no cache mount path: the platform chooses it and sets `PROMETHEUS_CACHE_DIR`. It defines no port: the platform chooses the port and sets `AGENT_PORT`, which `run()` reads (REQ-008-03). `manifest_json_schema()` MUST return its JSON schema.
- REQ-008-17: An agent declares its manifest with the `manifest` class attribute (a `ManifestDeclaration`, a mapping with its fields, or `None`). `PrometheusAgent.build_manifest()` MUST fill what is not declared with the defaults: `agent_name` from the registry route key of the card (REQ-008-11), `scopes` `["shared"]`, empty `services`, `accepts_tags` and `egress`, and no `cache` or `resources`. For a `manifest` of any other type, or a mapping with a field a declaration does not have, it MUST raise a `ValueError` that names the type or the fields and says the SDK reads the attribute.
- REQ-008-18: `python -m prometheus_api.agent.describe --out DIR [--entry agent.py]` MUST run the entry point as `__main__` up to `PrometheusAgent.run()` and there build the app with the code `build_app()` uses, `configure_app()` included, without its bearer-token authentication, and without starting a server or contacting the registry. An entry point that serves the agent itself MUST be accepted too: it is run up to `uvicorn.run()` given the app that the agent's `build_app()` returned, and `build_app()` MUST NOT need `AGENT_SECRET` while the entry point runs. It MUST work with no platform settings or credentials in the environment.
- REQ-008-19: `describe` MUST write `DIR/card.json`, the raw card that app serves at `/api/agent-card` (extensions, workflows and the metadata of custom endpoints added in `__init__` or `configure_app()` included) without a top-level `url` and without the `url` of its JSON-RPC interface, and `DIR/manifest.json`, the manifest of REQ-008-17. It MUST write nothing else, and the same code MUST give the same bytes. The entry point must write nothing either, since its files would land in the same image layer: `describe` MUST fail, as in REQ-008-20, when running the entry point created, changed or removed a file under the entry point's directory (the output directory aside). Files written elsewhere are not detected; listing the last layer of the built image is the whole check.
- REQ-008-20: `describe` MUST exit 1 with a message on stderr, and write no file, when the entry point is missing, raises, exits, starts a server with an app that is not one an agent's `build_app()` returned, ends without serving an agent, or serves it on a port other than `AGENT_PORT` (8000 when unset; `uvicorn.run()` without a port counts as 8000), or when the manifest is not valid, the entry point wrote a file beside itself (REQ-008-19), or a file can't be written. It MUST write both files or neither: when a file can't be written it MUST leave neither file and no temporary file in the output directory. It MUST replace a symlink at either file's path, not write through it. When the entry point raises, stderr MUST also carry the traceback from the agent's own code, before the message. It MUST restore `PrometheusAgent.run`, `PrometheusAgent.build_app`, the bearer-token step and `uvicorn.run` afterwards.

## Behavior
- BEH-008-01: GIVEN workflow YAML next to `agent_card.json` WHEN the app serves `/api/agent-card` THEN the workflow metadata appears in the response and the card remains A2A-valid.
- BEH-008-02: GIVEN unset `REGISTRY_URL` and transient registry failures WHEN registration runs THEN retries target `http://backend:8000` and eventual failure does not stop the agent.
- BEH-008-03: GIVEN `AGENT_SECRET_REQUIRED=false` WHEN app auth is configured THEN no bearer middleware is added.
- BEH-008-04: GIVEN an agent with no `manifest` declaration WHEN its Dockerfile runs `python -m prometheus_api.agent.describe --out /prometheus/agent` THEN the image holds its card and the default manifest, and the build needed no credentials.

## Interfaces
- `PrometheusAgent(agent_name: str = "Agent", agent_card_path: str | None = None)`
- `PrometheusAgent.registry_url() -> str`
- `PrometheusAgent.get_raw_agent_card() -> dict[str, Any]`
- `PrometheusAgent.load_agent_card() -> AgentCard`
- `PrometheusAgent.create_executor() -> PrometheusAgentExecutor`
- `PrometheusAgent.configure_app(app) -> None`
- `PrometheusAgent.lifespan(app) -> AsyncIterator[None]`
- `PrometheusAgent.build_app(register_on_startup: bool = True) -> Starlette`
- `PrometheusAgent.run(host: str = "0.0.0.0", port: int | None = None) -> None`
- `PrometheusAgent.register_with_registry(agent_card: AgentCard, *, max_retries: int | None = None, initial_delay: float = 2.0, max_delay: float = 30.0, backoff_factor: float = 2.0) -> None`
- `PrometheusAgent.register_with_registry_async(...) -> None`
- `BearerTokenMiddleware(app, secret: str | None = None, required: bool = True)`
- `AgentRegistryClient(registry_url: str, *, master_key: str = "", agent_secret: str | None = None, timeout: float = 15.0)`
- `AgentRegistryClient.from_env(registry_url: str) -> AgentRegistryClient`
- `AgentRegistryClient.headers -> dict[str, str]`
- `AgentRegistryClient.build_payload(agent_card: AgentCard, *, raw_agent_card: dict | None = None) -> tuple[str, dict]`
- `AgentRegistryClient.register_once/register_once_async/register_with_retries/register_with_retries_async`
- `add_debug_chat_route(app, *, agent: Any, executor: Any) -> None`
- `PrometheusAgent.manifest: ManifestDeclaration | Mapping[str, Any] | None` (class attribute)
- `PrometheusAgent.build_manifest() -> AgentManifest`
- `ManifestDeclaration(agent_name=None, scopes=["shared"], services=[], accepts_tags=[], egress=[], cache=None, resources=None)`
- `AgentManifest` (`ManifestDeclaration` plus `manifest_version`), `AgentManifest.to_json_dict() -> dict`
- `ServiceRequest(service_type, actions=[])`, `CacheRequest(size)`, `ResourceHints(requests={})`
- `build_manifest(declaration, *, default_agent_name: str) -> AgentManifest`, `manifest_json_schema() -> dict`
- `python -m prometheus_api.agent.describe [--out /prometheus/agent] [--entry agent.py]`
- `describe.load_agent(entry: Path) -> PrometheusAgent`, `describe.describe_card(agent) -> dict`, `describe.write_description(agent, out: Path) -> list[Path]`, `describe.main(argv=None) -> int`, `describe.DescribeError`

## Constraints
- Registry HTTP and retry behavior belongs in `agent/registry.py`; debug compatibility route logic belongs in `agent/debug_routes.py`.
- Agent registry URL lookups should go through `PrometheusAgent.registry_url()` to keep the default centralized.
- Agent-card public metadata endpoints remain unauthenticated so registries and clients can discover cards.
- `agent/describe.py` is run with `python -m` and MUST NOT be imported by `agent/__init__.py`. `agent/manifest.py` imports only pydantic.
- The manifest is a request. Nothing in the SDK treats it as a grant.

## Out of scope / Non-goals
- This package does not manage TLS termination, external reverse proxy behavior, or registry service availability.
- `/api/chat` is a compatibility/debug endpoint, not a replacement for A2A `message/send` or `message/stream`.
- Reading `card.json` and `manifest.json` from an image, and approving what they ask for, belong to the platform.

## Open questions
- Workflow file validation is structural only; semantic workflow validation is outside this package.
- Route behavior for `/api/artifacts/{conversation_id}` has limited direct coverage compared with `/api/chat` and card routes.
