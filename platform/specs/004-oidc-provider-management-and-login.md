# 004 - OIDC provider management and authorization-code login

status: implemented
sources: backend/app/oidc.py, backend/app/security.py (GenericOidcProvider, provider registry, _callback_url, OIDC_FLOW_COOKIE), backend/app/routers/admin_oidc.py, backend/app/routers/auth.py, backend/app/config.py (backend_public_url), backend/app/db/models.py (OidcProvider), backend/tests/test_oidc.py, backend/tests/test_oidc_login.py, backend/tests/test_admin_oidc.py
depends-on: 001, 002

## Purpose

Lets an admin configure one or more generic OIDC identity providers and
lets a browser authenticate against them via the standard authorization-code
flow, auto-provisioning a session-plane `users` row (spec 001) on success.
Replaces a previously hardcoded/dormant Okta config with admin-managed,
multi-provider configuration.

## Requirements

- PLT-REQ-004-01: `POST /api/admin/oidc-providers` MUST validate `provider_id`
  as a lowercase alphanumeric-and-hyphen slug (`^[a-z0-9]+(-[a-z0-9]+)*$`,
  ≤64 chars) and MUST 422 otherwise.
- PLT-REQ-004-02: `POST /api/admin/oidc-providers` MUST 422 when `client_secret`
  is empty.
- PLT-REQ-004-03: `client_secret` MUST be Fernet-encrypted at rest
  (`app.crypto.encrypt`, spec 002) and MUST never appear in any
  `OidcProviderOut` response — it is write-only.
- PLT-REQ-004-04: `provider_id` MUST be immutable after creation — no update
  field accepts changing it, since it is both a URL path segment and the
  value stored in `users.provider` for accounts created through it.
- PLT-REQ-004-05: Creating a provider MUST register a `GenericOidcProvider`
  (`app.security.register_provider`) so `GET /api/auth/login/{provider_id}`
  resolves it on the very next request; deleting one MUST unregister it.
- PLT-REQ-004-06: `GenericOidcProvider` MUST re-read its `OidcProvider` row from
  the database on every call — it MUST NOT cache issuer/secret/scopes/
  `is_enabled` on the instance, so an admin edit (secret rotation, issuer
  change, enable/disable) takes effect on the next request without any
  registry action.
- PLT-REQ-004-07: `GET /api/auth/login/{provider_id}` and
  `GET /api/auth/callback/{provider_id}` MUST 404/reject when the provider
  is unknown or `is_enabled=False`.
- PLT-REQ-004-08: The login leg MUST set a signed (HS256, `settings.jwt_secret`),
  httpOnly `oidc_flow` cookie (path `/api/auth`, 300s TTL) carrying
  `provider_id`, `state`, and `nonce` — there MUST be no server-side
  flow-state store.
- PLT-REQ-004-09: The `redirect_uri` sent to the identity provider MUST be
  built from `settings.backend_public_url` (`BACKEND_PUBLIC_URL`) when
  non-empty, falling back to `request.base_url` only when unset, and MUST
  be byte-identical between the authorization request and the token
  exchange request.
- PLT-REQ-004-10: The callback MUST reject (400) when: the `oidc_flow` cookie is
  missing or fails verification, the callback's `provider_id` doesn't match
  the flow cookie's `provider_id`, `state` doesn't match the flow cookie's
  `state`, `code` is missing, or the identity provider supplied an `error`
  query parameter.
- PLT-REQ-004-11: `verify_id_token()` MUST validate signature (via the
  discovery document's `jwks_uri`), `iss`, `aud`, `exp`/`iat` presence, and
  `nonce` equality, and MUST raise `OidcError` — never return unverified
  claims — on any failure.
- PLT-REQ-004-12: `upsert_user()` MUST resolve an OIDC login to a `users` row
  keyed by `(provider.provider_id, external_subject)`: creating one with the
  provider's `default_role` on first login, refreshing `email`,
  `display_name`, and `last_login_at` on every subsequent login, and never
  creating a duplicate for the same identity.
- PLT-REQ-004-13: On a username collision while creating a new OIDC-provisioned
  account, `upsert_user()` MUST retry once with the fallback username
  `"{provider_id}:{external_subject}"` rather than failing the login.
- PLT-REQ-004-14: `upsert_user()` MUST raise `OidcError` (surfaced as 400) for a
  matched row with `is_active=False`, even given a fully valid `id_token`.
- PLT-REQ-004-15: `login_redirect_url()` MUST catch `OidcError` raised while
  fetching discovery or building the authorization URL and re-raise as an
  `HTTPException(400)` with the underlying message, rather than letting it
  propagate to a bare 500.
- PLT-REQ-004-16: A successful callback MUST issue a session cookie via the same
  `issue_token`/`set_session_cookie` mechanism as local login (spec 001) and
  MUST clear the `oidc_flow` cookie.
- PLT-REQ-004-17: `GET /api/auth/providers` MUST list only providers with
  `is_enabled=True`.

## Behavior

- PLT-BEH-004-01: GIVEN a disabled provider WHEN `GET /api/auth/login/{provider_id}` is called THEN the response is 404.
- PLT-BEH-004-02: GIVEN a provider whose `issuer_url` is unreachable WHEN `GET /api/auth/login/{provider_id}` is called THEN the response is 400 with a `detail` naming the issuer URL, not a bare 500.
- PLT-BEH-004-03: GIVEN a completed login flow for identity X WHEN X authenticates a second time through the same provider THEN exactly one `users` row exists for `(provider_id, X)` and its `last_login_at` has advanced.
- PLT-BEH-004-04: GIVEN an `id_token` whose signature does not verify against the issuer's JWKS WHEN the callback is invoked THEN the login is rejected (400) and no session cookie is set.
- PLT-BEH-004-05: GIVEN `BACKEND_PUBLIC_URL=http://localhost:5150` WHEN the login redirect is built THEN the outbound `redirect_uri` query parameter is `http://localhost:5150/api/auth/callback/{provider_id}`, not the request's internal host.
- PLT-BEH-004-06: GIVEN `BACKEND_PUBLIC_URL` is unset WHEN the login redirect is built THEN the outbound `redirect_uri` falls back to `{request.base_url}api/auth/callback/{provider_id}`.
- PLT-BEH-004-07: GIVEN a callback request whose `state` doesn't match the flow cookie's `state` WHEN the callback is invoked THEN the response is 400 and no account is created or looked up.
- PLT-BEH-004-08: GIVEN an account deactivated after its first successful OIDC login WHEN that identity logs in again with a fully valid `id_token` THEN the response is 400 and no session cookie is set.
- PLT-BEH-004-09: GIVEN two providers with the same `preferred_username`-derived candidate name WHEN the second one's account is first-time created THEN it is created under the fallback `"{provider_id}:{external_subject}"` name instead of failing.

## Interfaces

- `GET /api/auth/providers` (public — enabled providers only)
- `GET /api/auth/login/{provider_id}`, `GET /api/auth/callback/{provider}`
- `GET /api/admin/oidc-providers`, `POST /api/admin/oidc-providers`
- `PATCH /api/admin/oidc-providers/{id}`, `DELETE /api/admin/oidc-providers/{id}`
- `app.oidc.fetch_discovery(issuer_url: str) -> dict`
- `app.oidc.build_authorization_url(discovery, provider, *, redirect_uri, state, nonce) -> str`
- `app.oidc.exchange_code(discovery, provider, *, code, redirect_uri) -> dict`
- `app.oidc.verify_id_token(discovery, provider, id_token, *, expected_nonce) -> dict`
- `app.oidc.upsert_user(db, provider, external_subject, claims) -> UserRow`
- `app.oidc.OidcError`
- `app.security.GenericOidcProvider`, `register_provider`, `unregister_provider`, `get_provider`, `register_existing_oidc_providers`
- `app.security.OIDC_FLOW_COOKIE`
- Env: `BACKEND_PUBLIC_URL`

## Constraints

- No CSRF protection beyond the signed state/nonce flow cookie; no
  server-side flow-state store (single-replica, in-memory-everything-else
  pattern used throughout this backend).
- `redirect_uri` must be byte-identical across the authorization request and
  the token-exchange request (OAuth requirement) — both derive from the same
  `_callback_url()` helper to guarantee this.
- Disabling a provider (`is_enabled=False`) blocks logins for every account
  under it, including previously-successful ones, effective immediately (no
  caching layer to invalidate).
- Discovery is fetched fresh on every login attempt, never cached — an
  admin editing `issuer_url` takes effect on the very next login.

## Out of scope / Non-goals

- PKCE — not implemented; confidentiality relies on the client secret alone.
- Refresh tokens, IdP-initiated (SSO) logout, and back-channel logout — none
  implemented.
- Provider-specific quirks/extensions beyond generic OIDC discovery — this
  is a single generic-OIDC implementation, not per-vendor adapters.
- Migrating any legacy hardcoded Okta config (`OAUTH_OKTA_*` env vars, now
  vestigial) into an `OidcProvider` row automatically.

## Open questions

- Is client-secret-based confidentiality (no PKCE) sufficient for every
  deployment target this platform is intended for?
- No automated test exercises the "provider disabled mid-session" case for
  an *already logged-in* user — only for a new login attempt (PLT-BEH-004-01
  covers login, not an existing session's subsequent admin actions).
