# 001 - Session authentication and local accounts

status: implemented
sources: backend/app/security.py, backend/app/passwords.py, backend/app/config.py (jwt_secret, cookie_secure, token_ttl_seconds), backend/app/routers/setup.py, backend/app/routers/auth.py, backend/app/routers/admin_users.py, backend/app/db/models.py, backend/app/main.py (lifespan jwt_secret check), backend/tests/test_setup.py, backend/tests/test_auth.py, backend/tests/test_admin_users.py, backend/tests/test_passwords.py, backend/tests/test_config.py, backend/tests/test_multi_worker.py
depends-on: 005

## Purpose

Authenticates browser sessions against a Postgres-backed `users` table
(local password accounts plus OIDC-provisioned ones — see 004), bootstraps
the very first admin account, and gives admins an ongoing API to manage
accounts. This is the *session* plane: it proves who is driving the UI, and
is architecturally separate from the RS256 identity JWT the backend mints
per turn for agents (spec 003).

## Requirements

- PLT-REQ-001-01: The session cookie MUST be a JWT signed with HS256 using
  `settings.jwt_secret` (`BACKEND_JWT_SECRET`, else `jwt-secret` in
  `config.yml`; `CHAINLIT_AUTH_SECRET` is no longer read), carrying `sub`
  (username), `role`, `provider`, `sid`, `iat`, and `exp`.
- PLT-REQ-001-02: The app MUST refuse to start (raise at lifespan startup) when
  `jwt_secret` is empty or still the `.env.example` placeholder (starts with
  `change-me`).
- PLT-REQ-001-03: `issue_token()` MUST raise `RuntimeError` rather than sign a
  token with an empty key.
- PLT-REQ-001-04: `set_session_cookie()` MUST set the cookie httpOnly,
  `SameSite=Lax`, `path=/`, `max_age` equal to `settings.token_ttl_seconds`,
  and `secure` from `settings.cookie_secure`.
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
- PLT-REQ-001-08: `POST /api/auth/login` MUST accept `{username, password}` as
  `application/json`, `application/x-www-form-urlencoded` or
  `multipart/form-data`, MUST 422 `username and password required` when
  either is missing, blank or not a string, and MUST 401 `Invalid
  credentials` on a failed check.
- PLT-REQ-001-09: Local password authentication MUST verify against a bcrypt
  hash (`app.passwords.verify_password`) and MUST fail for a matched but
  `is_active=False` row.
- PLT-REQ-001-10: `POST /api/auth/logout` MUST clear the session cookie, drop the
  session's state (spec 005), and revoke its `sid` by writing
  `revoked:sid:{sid}` to Valkey with a TTL of the token's remaining lifetime,
  so a retained cookie is rejected on every worker before its `exp`; a Valkey
  failure MUST still clear the cookie and answer 200.
- PLT-REQ-001-11: `GET /api/auth/me` MUST 401 when no session cookie is present,
  the cookie fails verification, or its `sid` has been revoked.
- PLT-REQ-001-12: Every `/api/admin/*` route MUST 403 unless the caller's
  session `role` is `"admin"` (`require_admin`).
- PLT-REQ-001-13: The admin users API MUST refuse (409) any single update or
  delete that would leave zero active (`role="admin"`, `is_active=True`)
  accounts.
- PLT-REQ-001-14: `POST /api/admin/users` MUST create only local
  (`provider="credentials"`) accounts and answer 201, MUST reject (422) a
  missing username/password or a role other than `admin`/`user`, and MUST
  reject (409) a duplicate username.
- PLT-REQ-001-15: `PATCH /api/admin/users/{id}` MUST apply only the fields
  present in the request body (partial update) and MUST 422 on an invalid
  `role`.
- PLT-REQ-001-16: A role or `is_active` change made through the admin API MUST
  NOT retroactively invalidate an already-issued session JWT — it takes
  effect on that account's next login.
- PLT-REQ-001-17: `settings.cookie_secure` MUST be a non-blank
  `BACKEND_COOKIE_SECURE` (or `cookie-secure`; `1/true/yes/on` is true) when
  set, else true for an `https://` `BACKEND_PUBLIC_URL` and false for an
  `http://` one, else `not debug`.
- PLT-REQ-001-18: The revocation check MUST fail open: a Valkey error counts as
  not revoked, so a Valkey outage does not 401 every logged-in user.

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
- `app.security.current_claims` (async), `app.security.current_user`, `app.security.require_admin` (FastAPI dependencies)
- `async app.security.revoke_session(redis, sid, exp) -> None`, `async app.security.is_revoked(redis, sid) -> bool`
- `app.security.PasswordIdentityProvider`, `app.passwords.hash_password`, `app.passwords.verify_password`
- Valkey: `revoked:sid:{sid}` (STRING, TTL = token's remaining lifetime)
- Env: `BACKEND_JWT_SECRET`, `BACKEND_COOKIE_NAME` (default `prometheus_session`), `BACKEND_TOKEN_TTL_SECONDS` (default 86400), `BACKEND_COOKIE_SECURE`

## Constraints

- Session state (spec 005) and the revoked-`sid` markers live in Valkey, so
  they survive a backend restart and are shared by every worker.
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
- Cookie attributes (httpOnly, `SameSite`, `max_age`) are not asserted by any
  test; only the `cookie_secure` derivation is. PLT-BEH-001-05 is tested at
  the provider, not through the login route.
- `PATCH /api/admin/users/{id}` with an invalid `role` (PLT-REQ-001-15) is
  untested; only `POST` is. The logout path when Valkey fails (part of
  PLT-REQ-001-10) is untested.
- No test yet: PLT-REQ-001-03, PLT-REQ-001-04, PLT-REQ-001-07,
  PLT-REQ-001-16, PLT-BEH-001-06.
