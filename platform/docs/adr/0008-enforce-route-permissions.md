# ADR-008 Route Authorization: Declared Resource and Action Permissions per Route

| | |
| --- | --- |
| **Number** | ADR-008 |
| **Status** | Proposed 2026-12-14 |
| **Jira** | [PPLT-489](https://nstinl.atlassian-us-gov-mod.net/browse/PPLT-489) |
| **Related** | [ADR-007 Platform JWT Architecture](0007-design-platform-jwts.md) (agent tokens and workload identity, which delegated and service routes verify), [ADR-006 Agent Settings](../design/agent-settings.md) (delegated agent calls), [Mid-Execution User Approval](../design/user-approval.md) (`/v1/interactions`), [Database schema](../design/database_schema.md) (role and permission tables) |

This ADR defines how the backend authorizes every request to its API: how each route declares who may call it, how a user's project roles are checked against the permission a route requires, and how routes called by agents and platform services are checked. It also defines the rule that keeps every route covered: a route that declares no authorization fails the build. This ADR covers route authorization only.

Readers: backend developers who add or change routes, and agent authors whose agents call the backend.

## 1. Context

The backend checks that a caller is signed in, and its admin routes also check for an admin role. Nothing checks whether a user may perform a given action in a given project. Users are about to hold different roles in different projects, and the backend's database already has the RBAC tables to describe that. The API now has to enforce those roles. Every new route will need an access rule, so the choice of mechanism affects every backend developer.

This decision assumes sign-in is already handled. When a user signs in through their OIDC provider, their IdP claims are mapped to platform records: the user and the roles they hold in each project. On each request, the backend reads the caller's identity into a Prometheus object, called `PrometheusClaims` here: the user's ID and session ID, plus the acting agent on delegated routes. It holds identity only. Roles stay in the database, and each check looks them up for the target project, so a role change applies from the next request. How the IdP claims are mapped is a separate decision (PPLT-488).

## 2. Decision

Every backend route declares how it is authorized, using a FastAPI dependency attached in the route decorator. The check runs before the route's own code.

Every declaration calls one shared decision function, the policy decision point (PDP) of [ADR-007](0007-design-platform-jwts.md) §9.1, which returns allow or deny along with the rule that decided. The declarations only gather the caller, the action and the resource, and enforce the answer. The decision function writes an audit record for every denial, with the user, the acting agent, the resource, the action, the decision and the rule that decided.

Routes that act for a user declare the permission they need as a resource and an action, for example `workflow` + `create`. Routes name permissions, never role names, with one exception: `sys_admin()`, described below. Which roles grant which permissions is data in the database.

The examples here are scoped to a project. Routes scoped to an organization follow the same pattern; how resources are scoped to projects and organizations is a follow-on decision.

Each route declares exactly one of six declarations, chosen by who calls it. The first three cover the three types of caller below, each enforced differently; `public()`, `authenticated()` and `sys_admin()` follow them (names in the examples are illustrative):

1. User routes are called by a signed-in user, for example `POST /projects/{project_id}/workflows`. They declare `require(resource, action)`. The check takes the user from their `PrometheusClaims`, looks up the roles they hold in the target project, directly or through a group, expands them into that project's permissions, and allows the request if the required permission is among them. Otherwise it refuses the request, with a 404 or a 403 as described below.

   ```python
   @router.post(
       "/projects/{project_id}/workflows",
       dependencies=[Depends(require("workflow", "create"))],
   )
   async def create_workflow(project_id: UUID, body: WorkflowCreate): ...
   ```

2. Delegated routes are called by an agent acting for a user. The request carries the agent's workload identity and an agent token, both as defined in [ADR-007](0007-design-platform-jwts.md). The agent token names the user (`sub`) and the acting agent (`act.sub`). They declare `delegated(resource, action)`, a single declaration that makes every check for the request, so no part of it can be left out. It verifies the workload identity, and refuses the request unless the agent token's `act.sub` equals that identity (ADR-007 J-3), so an agent can't use a token minted for another agent. It then builds `PrometheusClaims` for the user and agent the agent token names, and runs the same permission check as a user route, looking up that user's roles in the target project. It also requires the project in the path to be the Prometheus project the agent's run is bound to, so an agent working in one project can't act in another. ADR-007's run bindings (J-13) name each external service's project, such as the DeepLynx project, not a Prometheus project; how a run is bound to a Prometheus project is follow-on work. If the run has no Prometheus project binding, `delegated()` refuses the request with a 403; it never skips the check.

   ```python
   @router.post(
       "/v1/projects/{project_id}/artifacts",
       dependencies=[Depends(delegated("artifact", "create"))],
   )
   async def create_artifact(project_id: UUID, body: ArtifactCreate): ...
   ```

3. Service routes are called only by platform services, never for a specific user. They declare `service()`, which verifies the caller's workload identity as defined in [ADR-007](0007-design-platform-jwts.md) J-12. No user permissions apply.

   ```python
   @router.post("/v1/agents", dependencies=[Depends(service())])
   async def register_agent(body: AgentRegistration): ...
   ```

Routes that must work before sign-in (health checks, the login flow and the public signing keys) declare `public()`.

```python
@router.get("/healthz", dependencies=[Depends(public())])
async def healthz(): ...
```

Routes that need a signed-in user but have no project or organization scope, such as `/api/auth/me`, declare `authenticated()`. It checks only that the caller is signed in. A route of this kind that returns scoped data, such as the list of organizations the user belongs to, limits its query to the user's own memberships. Routes that do have a project or organization scope use `require()`.

```python
@router.get("/api/auth/me", dependencies=[Depends(authenticated())])
async def me(): ...
```

Platform administration routes (`/api/admin/*`: users, signing keys and identity providers) declare `sys_admin()`. This is the one check made against a role rather than a permission. Sys admin is a fixed property of the user, not a role defined in the RBAC tables, so no role edit can lock every administrator out. Until the follow-on below decides otherwise, a sys admin keeps today's access: they can see every organization and project, and they can create, update and delete organizations, projects and organization members. Those write routes stay on `sys_admin()` until role grants are available (PPLT-538), then move to `require()`. Any other action inside an organization or project needs a role there, like any other user.

```python
@router.post("/api/admin/users", dependencies=[Depends(sys_admin())])
async def create_user(body: AdminUserCreate): ...
```

A permission check on a project covers only objects in that project:

- `require()` and `delegated()` take the project or organization only from the path, never from the body, the query string or a header, and the route acts on that same value.
- A route that loads an object by its ID checks that the object belongs to the project in the path, and returns `404 Not Found` when it doesn't.
- List queries filter by project in the database query itself.

A request with missing or invalid credentials gets `401 Unauthorized`; the session check never returns 403. A user who isn't a member of the target project or organization gets `404 Not Found`, the same response as for one that doesn't exist, so project IDs can't be probed. A member whose roles lack the required permission gets `403 Forbidden`. On delegated routes, a bad workload identity, a bad agent token, or an agent token whose `act.sub` doesn't match the workload identity is a 401; for the user the agent token names, a non-member gets a 404 and a member without the permission gets a 403. On `sys_admin()` routes, a signed-in user who isn't a sys admin gets a 403. `authenticated()` routes only ever return 401. Service routes return 401 for a bad workload identity, and 403 when an authenticated workload isn't allowed the action, for example registering a name another workload already holds.

Every route must declare exactly one of `require(...)`, `delegated(...)`, `authenticated()`, `sys_admin()`, `service()` or `public()`. A test walks every registered route, including declarations taken as parameters anywhere in the route's dependency tree, and fails the build if one declares none of them, or more than one. Each declaration accepts only its own kind of credential: a session cookie never satisfies `delegated()` or `service()`, and an agent token never satisfies `require()`. At runtime, an app-level dependency refuses with a 401 any request whose matched route has no declaration, so a route the test misses fails closed instead of open.

A route whose own code needs the user, for example to record who created something, can take the claims as a parameter instead: `claims: PrometheusClaims = Depends(require(...))`, or `Depends(delegated(...))` on a delegated route. The check runs the same way.

The backend exposes the signed-in user's effective permissions per project, so the frontend never maps roles to permissions itself.

## 3. Options considered

| Option | Outcome |
| --- | --- |
| **A declaration on each route, calling one shared decision function** | Chosen. FastAPI runs the dependency after routing, so it sees the matched route and its path parameters, and each route's rule is visible where the route is defined. |
| Middleware that maps path patterns to permissions | Rejected. FastAPI runs middleware before routing, so it can't see the matched route or its path parameters, and the map would live apart from the routes and drift from them. |
| Per-route role checks, like today's `require_admin` | Rejected, except for `sys_admin()` (see Decision). Naming roles in code means changing what a role allows needs a deploy. |
| A router-level default-deny dependency on its own | Rejected as the only mechanism. A router can't know each route's resource and action. It is kept as the runtime floor behind the per-route declarations. |

## 4. Consequences

### Positive

- Each route's access rule is visible in its declaration, and a route without one fails the build.
- Agents can't be used to get around a user's permissions.
- Administrators can change what a role allows without a deploy.

### Negative

- Every user and delegated route has to contain its project and/or organization in some way. Most current routes aren't scoped to these yet, so they will need to change.
- The declaration alone doesn't stop a route from returning another project's objects. Every route that loads an object by ID, and every list query, must apply the project rules above itself.
- Project-scoped delegated routes refuse every request until runs are bound to a Prometheus project.
- Each permission check adds a role lookup to every request. The result may be reused within that request, but never cached across requests, so a role change always applies from the next request.

### Follow-on work

- How resources are scoped to projects and organizations, including the URL structure.
- Whether organization-level and platform-wide roles grant access to the projects under them.
- Whether specialist agents enforce permissions on calls they receive through `/a2a`.
- Whether a sys admin's access inside organizations and projects should change from the interim access above, and how the sys-admin flag is assigned and audited.
- Which allowed actions are sensitive enough to also be audit-logged.
- How a run is bound to a Prometheus project, so that `delegated()` can check the path's project against it.
- How an agent's own grant is defined for backend routes, so that `delegated()` can also check that the agent may perform the action, and `service()` that a workload may call a given service route.
