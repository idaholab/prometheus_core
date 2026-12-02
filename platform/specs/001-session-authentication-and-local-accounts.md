# 001 - Session authentication and local accounts

status: implemented
sources: backend/app/security.py, backend/app/passwords.py, backend/app/sessions.py, backend/app/routers/setup.py, backend/app/routers/auth.py, backend/app/routers/admin_users.py, backend/app/db/models.py, backend/app/main.py (lifespan jwt_secret check), backend/tests/test_setup.py, backend/tests/test_auth.py, backend/tests/test_admin_users.py
depends-on: none

## Purpose

Authenticates browser sessions against a Postgres-backed `users` table
(local password accounts plus OIDC-provisioned ones — see 004), bootstraps
the very first admin account, and gives admins an ongoing API to manage
accounts. This is the *session* plane: it proves who is driving the UI, and
is architecturally separate from the RS256 identity JWT the backend mints
per turn for agents (spec 003).

## Requirements

- PLT-REQ-001-01: The session cookie MUST be a JWT signed with HS256 using
  `settings.jwt_secret` (`BACKEND_JWT_SECRET`, falling back to
  `CHAINLIT_AUTH_SECRET`), carrying `sub` (username), `role`, `provider`,
  `sid`, `iat`, and `exp`.
- PLT-REQ-001-02: The app MUST refuse to start (raise at lifespan startup) if
  neither `BACKEND_JWT_SECRET` nor `CHAINLIT_AUTH_SECRET` is set.
- PLT-REQ-001-03: `issue_token()` MUST raise `RuntimeError` rather than sign a
  token with an empty key.
- PLT-REQ-001-04: `set_session_cookie()` MUST set the cookie httpOnly,
  `SameSite=Lax`, `secure` mirroring `not settings.debug`, and `max_age`
  equal to `settings.token_ttl_seconds`.
- PLT-REQ-001-05: `GET /api/setup/status` MUST report `needs_setup=true` iff the
  `users` table has zero rows.
- PLT-REQ-001-06: `POST /api/setup/bootstrap` MUST succeed only while `users` is
  empty (409 otherwise), MUST create the row with `role="admin"`
  unconditionally, and MUST log the new admin in (session cookie set) on
  success.
- PLT-REQ-001-07: On Postgres, `POST /api/setup/bootstrap` MUST take a
  transaction-scoped advisory lock (`pg_advisory_xact_lock`) before its
  empty-table check, so two concurrent first requests cannot both create an
  admin account.
- PLT-REQ-001-08: `POST /api/auth/login` MUST accept both `application/json` and
  form-encoded `{username, password}` bodies and MUST 422 when either field
  is missing or blank.
- PLT-REQ-001-09: Local password authentication MUST verify against a bcrypt
  hash (`app.passwords.verify_password`) and MUST fail for a matched but
  `is_active=False` row.
- PLT-REQ-001-10: `POST /api/auth/logout` MUST clear the session cookie and MUST
  revoke the session's `sid` (`revoke_session`) so a retained cookie is
  rejected before its natural `exp`.
- PLT-REQ-001-11: `GET /api/auth/me` MUST 401 when no session cookie is present,
  the cookie fails verification, or its `sid` has been revoked.
- PLT-REQ-001-12: Every `/api/admin/*` route MUST 403 unless the caller's
  session `role` is `"admin"` (`require_admin`).
- PLT-REQ-001-13: The admin users API MUST refuse (409) any single update or
  delete that would leave zero active (`role="admin"`, `is_active=True`)
  accounts.
- PLT-REQ-001-14: `POST /api/admin/users` MUST create only local
  (`provider="credentials"`) accounts, MUST reject (422) a missing
  username/password, and MUST reject (409) a duplicate username.
- PLT-REQ-001-15: `PATCH /api/admin/users/{id}` MUST apply only the fields
  present in the request body (partial update) and MUST 422 on an invalid
  `role`.
- PLT-REQ-001-16: A role or `is_active` change made through the admin API MUST
  NOT retroactively invalidate an already-issued session JWT — it takes
  effect on that account's next login.

## Behavior

- PLT-BEH-001-01: GIVEN an empty `users` table WHEN `GET /api/setup/status` is called THEN the response has `needs_setup: true`.
- PLT-BEH-001-02: GIVEN a non-empty `users` table WHEN `POST /api/setup/bootstrap` is called THEN the response is 409 and no new row is created.
- PLT-BEH-001-03: GIVEN a valid session cookie WHEN `POST /api/auth/logout` is called and the same cookie is replayed against `GET /api/auth/me` THEN the response is 401.
- PLT-BEH-001-04: GIVEN the only active admin account WHEN an admin attempts to demote or deactivate it (via `PATCH` or `DELETE`) THEN the request 409s and the account is unchanged.
- PLT-BEH-001-05: GIVEN a deactivated local account with a correct password WHEN it attempts `POST /api/auth/login` THEN the response is 401.
- PLT-BEH-001-06: GIVEN two concurrent `POST /api/setup/bootstrap` requests against Postgres with an empty `users` table WHEN both are submitted THEN exactly one admin account is created and the other request 409s.

## Interfaces

- `GET /api/setup/status`
- `POST /api/setup/bootstrap` — `{username, password}` → `{user}`
- `POST /api/auth/login` — `{username, password}` (JSON or form) → `{user}`
- `POST /api/auth/logout`
- `GET /api/auth/me`
- `GET /api/admin/users`, `POST /api/admin/users`, `PATCH /api/admin/users/{id}`, `DELETE /api/admin/users/{id}`
- `app.security.issue_token(user: User, sid: str | None = None) -> str`
- `app.security.verify_token(token: str) -> TokenClaims`
- `app.security.set_session_cookie(response, token) -> None`
- `app.security.current_claims`, `app.security.current_user`, `app.security.require_admin` (FastAPI dependencies)
- `app.security.revoke_session(sid, exp) -> None`, `app.security.is_revoked(sid) -> bool`
- `app.security.PasswordIdentityProvider`
- Env: `BACKEND_JWT_SECRET`, `CHAINLIT_AUTH_SECRET`, `BACKEND_COOKIE_NAME`, `BACKEND_TOKEN_TTL_SECONDS`

## Constraints

- The session store and the revoked-`sid` set are process-local in-memory
  state; both are lost on backend restart (single-replica deployment
  assumption, documented in `app/sessions.py` and `app/security.py`).
- No CSRF token exists; the app relies on `SameSite=Lax` plus the absence of
  state-changing `GET` routes.
- Only local accounts can be *created* through `POST /api/admin/users`;
  OIDC accounts are created only by a successful OIDC login (spec 004), but
  their `role`/`is_active`/`display_name`/`email` can be edited here like any
  other row.

## Out of scope / Non-goals

- OIDC login itself and account auto-provisioning (spec 004).
- The RS256 identity JWT minted per turn for agents (spec 003) — an
  entirely separate secret and plane from this session cookie.
- Password reset / email verification / MFA — none implemented.
- Rate limiting or lockout on repeated failed login attempts — none
  implemented.

## Open questions

- The staleness window of PLT-REQ-001-16 (an admin demotion or deactivation not
  taking effect until next login) has no explicit test and no documented
  maximum bound beyond `BACKEND_TOKEN_TTL_SECONDS` (default 86400s).
- No migration path exists for the old `config.yml`-defined `local-users`
  list into this table — an operator upgrading must recreate those accounts
  through the setup wizard or admin API.
