# ADR-008 Route Authorization: Declared Resource and Action Permissions per Route

| | |
| --- | --- |
| **Number** | ADR-008 |
| **Status** | Proposed 2026-12-14 |
| **Jira** | [PPLT-489](https://nstinl.atlassian-us-gov-mod.net/browse/PPLT-489) |
| **Related** | [ADR-007 Platform JWT Architecture](0007-design-platform-jwts.md) (agent tokens and workload identity, which delegated and service routes verify), [ADR-006 Agent Settings](../design/agent-settings.md) (delegated agent calls), [Mid-Execution User Approval](../design/user-approval.md) (`/v1/interactions`), [Database schema](../design/database_schema.md) (role and permission tables) |

This ADR defines how the backend authorizes every request to its API: how each route declares who may call it, how a user's project roles are checked against the permission a route requires, and how routes called by agents and platform services are checked. It also defines the rule that keeps every route covered: a route that declares no authorization fails the build.

Readers: backend developers who add or change routes, and agent authors whose agents call the backend.

## 1. Context

The backend checks that a caller is signed in, and its admin routes also check for an admin role. Nothing checks whether a user may perform a given action in a given project. Users are about to hold different roles in different projects, and the backend's database already has the RBAC tables to describe that. The API now has to enforce those roles. Every new route will need an access rule, so the choice of mechanism affects every backend developer.

This decision assumes sign-in is already handled. When a user signs in through their OIDC provider, their IdP claims are mapped to a Prometheus object, called `PrometheusClaims` here. It holds the user's ID and the roles they hold in each project. How that mapping works is a separate decision.

## 2. Decision

Every backend route declares how it is authorized, using a FastAPI dependency attached in the route decorator. The check runs before the route's own code.

Routes that act for a user declare the permission they need as a resource and an action, for example `workflow` + `write`. Routes name permissions, never role names. Which roles grant which permissions is data in the database.

The examples here are scoped to a project. Routes scoped to an organization follow the same pattern; how resources are scoped to projects and organizations is a follow-on decision.

Routes fall into three types, each enforced differently (names in the examples are illustrative):

1. User routes are called by a signed-in user, for example `POST /projects/{project_id}/workflows`. They declare `require(resource, action)`. The check reads the user's roles for the target project from their `PrometheusClaims`, expands them into that project's permissions, and allows the request if the required permission is among them. Otherwise it returns `403 Forbidden`.

   ```python
   @router.post(
       "/projects/{project_id}/workflows",
       dependencies=[Depends(require("workflow", "write"))],
   )
   async def create_workflow(project_id: UUID, body: WorkflowCreate): ...
   ```

2. Delegated routes are called by an agent acting for a user. The request carries both the agent's service credential and the user's identity token. They declare `service()` and `require(resource, action, delegated=True)`. The backend verifies the agent's credential, maps the user's identity token to `PrometheusClaims`, and runs the same permission check as a user route, against that user's roles.

   ```python
   @router.post(
       "/v1/projects/{project_id}/interactions",
       dependencies=[
           Depends(service()),
           Depends(require("interaction", "write", delegated=True)),
       ],
   )
   async def create_interaction(project_id: UUID, body: InteractionCreate): ...
   ```

3. Service routes are called only by platform services, never for a specific user. They declare `service()`, which checks the service credential (currently `AGENT_SECRET` plus the agent's identity). No user permissions apply.

   ```python
   @router.post("/v1/agents", dependencies=[Depends(service())])
   async def register_agent(body: AgentRegistration): ...
   ```

Routes that must work before sign-in (health checks, the login flow and the public signing keys) declare `public()`.

```python
@router.get("/healthz", dependencies=[Depends(public())])
async def healthz(): ...
```

A request with missing or invalid credentials gets `401 Unauthorized`. A request with valid credentials whose user lacks the required permission gets `403 Forbidden`. On delegated routes, a bad agent credential or a bad user token is a 401; a valid user without the permission is a 403. Service routes only ever return 401, since no user permissions apply.

Every route must declare `require(...)`, `service()` or `public()`. A test walks every registered route and fails the build if one declares none of them.

A route whose own code needs the user, for example to record who created something, can take the claims as a parameter instead: `claims: PrometheusClaims = Depends(require(...))`. The check runs the same way.

## 3. Consequences

### Positive

- Each route's access rule is visible in its declaration, and a route without one fails the build.
- Agents can't be used to get around a user's permissions.
- Administrators can change what a role allows without a deploy.

### Negative

- Every user and delegated route has to contain its project and/or organization in some way. Most current routes aren't scoped to these yet, so they will need to change.
- Queries must be limited to the project and organization in the request, or the scopes the user has access to if the query needs to span multiple.
- Each permission check adds a lookup to every request unless it is cached.

### Follow-on work

- How resources are scoped to projects and organizations, including the URL structure.
- Whether organization-level and platform-wide roles grant access to the projects under them.
- Whether specialist agents enforce permissions on calls they receive through `/a2a`.
