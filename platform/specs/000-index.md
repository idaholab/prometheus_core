# Platform specs

The spec-driven-development contract for `platform/`: the backend, the client-agent, the
frontend and the agents bundled with the platform. Each spec states the behaviour that changes
must keep, or update on purpose in the same PR.

The specs use speccheck's format (`common/speccheck/README.md`, "Spec format") with the ID prefix
`PLT`. speccheck isn't enforced for the platform yet: no CI job checks these specs, and tests
don't claim requirements with `covers` marks yet. Each spec lists, under "Open questions", the
requirements that no test exercises today.

## Architecture in 10 lines

- The React frontend talks only to the FastAPI backend: JSON routes, plus one Server-Sent Events
  stream per browser tab (005–010, 013, 018, 019).
- A browser signs in with a session cookie (HS256, local or OIDC accounts) and holds a browser
  session in Valkey, bound to one conversation at a time (001, 004, 005).
- Each chat turn is relayed by the backend to the client-agent over A2A JSON-RPC, with a
  short-lived RS256 identity JWT that tells agents who the user is (003, 006).
- The client-agent runs a tool-calling loop where every specialist skill and workflow template is
  a tool. It pauses for forms and plan approval and resumes on the next turn (015, 017).
- The client-agent calls specialists through the backend's A2A gateway; agents register in the
  backend's registry on startup (012, 020).
- Conversation memory, the Task Graph and background tasks live in Valkey; task progress reaches
  the browser over the event stream (007, 016).
- Agents publish artifacts to a per-conversation catalog in Valkey; the backend shapes them for
  the UI, serves their content and converts meshes for the 3D viewer (010, 011, 019).
- Uploads go to the backend, which stages them on the client-agent for the next turn (009, 016).
- Postgres (`admin-db`) holds only the admin plane: users, OIDC providers and signing keys, with
  secrets encrypted at rest (001–004).
- Agents ask the user for approval through the backend's interactions store (014, partly built).

## Specs

| NNN | Name | Status | Summary |
| --- | --- | --- | --- |
| [001](001-session-authentication-and-local-accounts.md) | Session authentication and local accounts | implemented | Session-cookie JWT, local login, first-run setup, admin user management, logout revocation in Valkey. |
| [002](002-admin-plane-secrets-encryption.md) | Admin-plane secrets encryption at rest | implemented | Fernet encryption of OIDC client secrets and signing keys, `ADMIN_DB_ENCRYPTION_KEY` provisioning, error mapping. |
| [003](003-rs256-identity-plane-and-signing-keys.md) | RS256 identity plane and signing-key lifecycle | implemented | Per-turn identity JWT, signing-key generate/activate/retire, startup key, JWKS, user-token verification. |
| [004](004-oidc-provider-management-and-login.md) | OIDC provider management and authorization-code login | implemented | Admin CRUD for OIDC providers, the authorization-code flow, account provisioning. |
| [005](005-backend-foundation.md) | Backend foundation | implemented | Health, `/api/config`, browser sessions and conversation binding, the Valkey client, the error envelope, the OpenAPI standard, multi-worker guarantees. |
| [006](006-chat-turns-and-delivery.md) | Chat turns and turn delivery | implemented | `POST /api/chat/messages`, turn ids and leases, the relay to the client-agent, status mapping, `GET /api/chat/turns/{id}`. |
| [007](007-event-stream.md) | Event stream | implemented | `GET /api/events` SSE, the Valkey bus, heartbeats, background-task events and their exactly-once claim. |
| [008](008-conversation-history.md) | Conversation history | implemented | `/api/conversations/*`: listing, detail, resume, rename, soft delete, task tree, per-user ownership. |
| [009](009-uploads.md) | Uploads | implemented | `POST /api/uploads`, size limits, MIME resolution, staging on the client-agent, consumption checks. |
| [010](010-artifacts.md) | Artifacts: catalog, metadata shaping and content | implemented | Reading the conversation catalog, `ArtifactMeta`, `render_hint`/`display`, the content route, URI resolution. |
| [011](011-mesh-conversion.md) | Mesh conversion | implemented | STL and Exodus to VTP, the mesh cache, the process pool, the mesh route. |
| [012](012-agent-registry-and-gateway.md) | Agent registry and A2A gateway | implemented | `/v1/agents`, the `/a2a/{agent_name}` gateway, caller identity (`trusted-name` or Istio). |
| [013](013-ui-catalog-api.md) | Agent, workflow and command catalog API for the UI | implemented | `GET /api/agents*`, `GET /api/workflows*`, `GET /api/commands`, health probes, degradation. |
| [014](014-user-interactions-and-approvals.md) | User interactions and approvals | partial | The interactions store; its routes, events and approval cards are not built yet. |
| [015](015-client-agent-orchestration.md) | Client-agent orchestration loop | implemented | The tool-calling loop, forms, plan approval, dispatch, discovery, hooks, slash commands. |
| [016](016-client-agent-memory-and-tasks.md) | Client-agent conversation memory, task graph and background tasks | implemented | Conversation store, Task Graph and percolation, background turns, turn artifacts, upload staging. |
| [017](017-workflow-templates.md) | Workflow templates | implemented | The template schema, compiler, registry, executor, templates as tools, the workflow endpoints. |
| [018](018-frontend-shell-auth-admin.md) | Frontend shell, routing, auth and admin UI | implemented | Routes and guards, session handling, login and setup, the admin screens. |
| [019](019-frontend-chat-and-viewers.md) | Frontend chat and artifact viewers | implemented | Chat, turn settling, follow-up forms, slash menu, history, the status panel, artifacts and viewers. |
| [020](020-bundled-agents.md) | Bundled specialist and debug agents and the e2e stub | implemented | The contract each bundled agent and the e2e stub client-agent offer the platform. |

## Interface ownership

Each public interface is claimed by exactly one spec, in its "Interfaces" section; other specs
refer to it by number. Backend routes belong to the spec named in the table above. The
client-agent's HTTP routes are split: the A2A entry, `GET /commands` and discovery refresh are 015;
`/uploads/stage` is 016; `/workflows/*` is 017.

## Out of scope

- platformctl (`platform/ctl`), Docker Compose, the Makefiles, image builds and the infrastructure
  tests: the build and run specs (speccheck plan step 2, `common/speccheck/plan/02-build-specs.md`).
  A few requirements here touch compose or the Makefile (in 002 and 003); they may move there.
- The SDK (`sdk/specs`) and the agent template.
- Placeholder screens in the frontend (listed in 018).

## Working with these specs

- **Implementing:** a change that adds a capability or changes behaviour adds or updates its spec
  in the same PR, with new requirement IDs written before the code. Use the next free number in
  the spec, or a new spec for a new capability (add it to the table).
- **Testing:** a test proves a requirement by claiming its ID with
  `@pytest.mark.covers("PLT-REQ-NNN-XX", "how this test proves it")`, once speccheck is enabled
  for the platform. Citing an ID in a docstring or comment is not evidence.
- **Planned work:** a requirement that isn't built yet ends with `(unimplemented: <reason>)`, such
  as a PR or ticket. Remove the suffix when it ships.
- **Removing:** a requirement that goes is deleted and its ID listed on the spec's `removed:` line,
  so it is never reused.
- **Checking:** `speccheck lint` checks the format. From `common/speccheck`, with a config that
  names this folder and `id-prefix = "PLT"`: `uv run speccheck lint --config <file>`.
