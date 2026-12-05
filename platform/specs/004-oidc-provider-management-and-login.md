# 004 - OIDC provider management and authorization-code login

status: implemented
sources: backend/app/oidc.py, backend/app/security.py (GenericOidcProvider, provider registry, OIDC_FLOW_COOKIE), backend/app/routers/admin_oidc.py, backend/app/routers/auth.py, backend/app/main.py (lifespan), backend/app/config.py (backend_public_url), backend/app/db/models.py (OidcProvider), backend/tests/test_oidc.py, backend/tests/test_oidc_login.py, backend/tests/test_admin_oidc.py
depends-on: 001, 002

## Purpose

Lets an admin configure one or more generic OIDC identity providers and lets a browser log in
through them with the authorization-code flow. A successful login provisions or refreshes a
session-plane `users` row (spec 001).

## Requirements

- PLT-REQ-004-01: `POST /api/admin/oidc-providers` MUST validate `provider_id` as a lowercase
  alphanumeric-and-hyphen slug (`^[a-z0-9]+(-[a-z0-9]+)*$`, ≤64 chars) and MUST 422 otherwise.
- PLT-REQ-004-02: `POST /api/admin/oidc-providers` MUST 422 when `client_secret` is empty.
- PLT-REQ-004-03: `client_secret` MUST be Fernet-encrypted at rest
  (`app.crypto.encrypt`, spec 002) and MUST never appear in any `OidcProviderOut` response,
  so it is write-only. An update that omits it keeps the stored secret.
- PLT-REQ-004-04: `provider_id` MUST be immutable after creation. No update field accepts a
  change to it, because it is both a URL path segment and the value stored in `users.provider`
  for accounts created through it.
- PLT-REQ-004-05: Creating a provider MUST register a `GenericOidcProvider` so
  `GET /api/auth/login/{provider_id}` resolves it on the next request, and deleting one MUST
  unregister it.
- PLT-REQ-004-06: `GenericOidcProvider` MUST re-read its `OidcProvider` row from the database on
  every call and MUST NOT cache issuer, secret, scopes or `is_enabled` on the instance. An admin
  edit (secret rotation, issuer change, enable or disable) then takes effect on the next request
  without any registry action.
- PLT-REQ-004-07: `GET /api/auth/login/{provider_id}` MUST 404 when the provider is unregistered,
  its row is gone, or `is_enabled=False`. `GET /api/auth/callback/{provider}` MUST 501 for an
  unregistered provider and 404 when the registered provider's row is gone or disabled.
- PLT-REQ-004-08: The login leg MUST set a signed (HS256, `settings.jwt_secret`), httpOnly,
  SameSite=Lax `oidc_flow` cookie (path `/api/auth`, 300 s TTL) that carries `provider_id`,
  `state` and `nonce`. There MUST be no server-side flow-state store.
- PLT-REQ-004-09: The `redirect_uri` sent to the identity provider MUST be built from
  `settings.backend_public_url` (`BACKEND_PUBLIC_URL`) when non-empty, falling back to
  `request.base_url` only when unset, and MUST be byte-identical between the authorization
  request and the token exchange request.
- PLT-REQ-004-10: The callback MUST reject (400) when the `oidc_flow` cookie is missing or fails
  verification, the callback's `provider_id` or `state` doesn't match the flow cookie's, `code`
  is missing, or the identity provider supplied an `error` query parameter.
- PLT-REQ-004-11: `verify_id_token()` MUST validate the signature (via the discovery document's
  `jwks_uri`), `iss`, `aud`, the presence of `sub`, `exp` and `iat`, and `nonce` equality. It
  MUST raise `OidcError` on any failure and never return unverified claims.
- PLT-REQ-004-12: `upsert_user()` MUST resolve an OIDC login to a `users` row keyed by
  `(provider.provider_id, external_subject)`: creating one with the provider's `default_role` on
  first login, refreshing `email`, `display_name`, and `last_login_at` on every subsequent
  login, and never creating a duplicate for the same identity.
- PLT-REQ-004-13: On a username collision while creating a new OIDC-provisioned account,
  `upsert_user()` MUST retry once with the fallback username `"{provider_id}:{external_subject}"`
  rather than failing the login.
- PLT-REQ-004-14: `upsert_user()` MUST raise `OidcError` (surfaced as 400) for a matched row
  with `is_active=False`, even given a fully valid `id_token`.
- PLT-REQ-004-15: An `OidcError` raised while the login leg fetches discovery or builds the
  authorization URL MUST surface as a 400 carrying the underlying message, not a bare 500.
- PLT-REQ-004-16: A successful callback MUST issue a session cookie via the same
  `issue_token`/`set_session_cookie` mechanism as local login (spec 001), redirect to `/`,
  and clear the `oidc_flow` cookie.
- PLT-REQ-004-17: `GET /api/auth/providers` MUST list only providers with `is_enabled=True`.
- PLT-REQ-004-18: Creating a provider MUST 409 when `provider_id` already exists, and create and
  update MUST 422 a `default_role` other than `admin` or `user`.
- PLT-REQ-004-19: At startup the backend MUST register a `GenericOidcProvider` for every existing
  `OidcProvider` row, so configured providers resolve from the first request.

## Behavior

- PLT-BEH-004-01: GIVEN a disabled provider WHEN `GET /api/auth/login/{provider_id}` is called THEN the response is 404.
- PLT-BEH-004-02: GIVEN a provider whose `issuer_url` is unreachable WHEN `GET /api/auth/login/{provider_id}` is called THEN the response is 400 with a `detail` naming the issuer URL, not a bare 500.
- PLT-BEH-004-03: GIVEN a completed login flow for identity X WHEN X authenticates a second time through the same provider THEN exactly one `users` row exists for `(provider_id, X)` and its `last_login_at` has advanced.
- PLT-BEH-004-04: GIVEN an `id_token` whose signature does not verify against the issuer's JWKS WHEN the callback is invoked THEN the login is rejected (400) and no session cookie is set.
- PLT-BEH-004-05: GIVEN `BACKEND_PUBLIC_URL=http://localhost:5150` WHEN the login redirect is built THEN the outbound `redirect_uri` query parameter is `http://localhost:5150/api/auth/callback/{provider_id}`, not the request's internal host.
- PLT-BEH-004-06: GIVEN `BACKEND_PUBLIC_URL` is unset WHEN the login redirect is built THEN the outbound `redirect_uri` falls back to `{request.base_url}api/auth/callback/{provider_id}`.
- PLT-BEH-004-07: GIVEN a callback request whose `state` doesn't match the flow cookie's `state` WHEN the callback is invoked THEN the response is 400 and no account is created or looked up.
- PLT-BEH-004-08: GIVEN an account deactivated after its first successful OIDC login WHEN that identity logs in again with a fully valid `id_token` THEN the response is 400 and no session cookie is set.
- PLT-BEH-004-09: GIVEN an existing account that already holds the `preferred_username` a new OIDC identity would take WHEN that identity's account is first created THEN it is created under the fallback `"{provider_id}:{external_subject}"` name instead of failing.

## Interfaces

- `GET /api/auth/providers` (public; `[{provider_id, display_name}]`, enabled only)
- `GET /api/auth/login/{provider_id}`, `GET /api/auth/callback/{provider}`
- `GET /api/admin/oidc-providers`, `POST /api/admin/oidc-providers` (201)
- `PATCH /api/admin/oidc-providers/{id}`, `DELETE /api/admin/oidc-providers/{id}` (204)
- `OidcProviderOut` {`id`, `provider_id`, `display_name`, `issuer_url`, `client_id`, `scopes`,
  `default_role`, `is_enabled`, `created_at`, `updated_at`}; create defaults: `scopes`
  `openid profile email`, `default_role` `user`, `is_enabled` true
- `app.oidc`: `fetch_discovery(issuer_url)`, `build_authorization_url(discovery, provider, *,
  redirect_uri, state, nonce)`, `exchange_code(discovery, provider, *, code, redirect_uri)`,
  `verify_id_token(discovery, provider, id_token, *, expected_nonce)`,
  `upsert_user(db, provider, external_subject, claims)`, `OidcError`
- `app.security`: `GenericOidcProvider`, `register_provider`, `unregister_provider`,
  `get_provider`, `register_existing_oidc_providers`, `OIDC_FLOW_COOKIE`
- Env: `BACKEND_PUBLIC_URL`

## Constraints

- There is no CSRF protection beyond the signed state and nonce in the flow cookie.
- Disabling a provider blocks new logins for every account under it at once, with no cache.
- Discovery is fetched fresh on every login leg and callback, never cached.
- The only accepted `id_token` algorithm is RS256. Outbound IdP calls time out after 10 s.

## Out of scope / Non-goals

- PKCE. It is not implemented, and confidentiality relies on the client secret alone.
- Refresh tokens, IdP-initiated (SSO) logout, back-channel logout, and per-vendor adapters.
- The admin OIDC UI (spec 018).

## Open questions

- Is client-secret confidentiality (no PKCE) enough for every intended deployment?
- The provider registry is in-process. With `BACKEND_WORKERS` > 1, a provider created through one
  worker is registered only there, and other workers 404 its login until they restart.
- A provider disabled mid-session does not end an already logged-in user's session. No test
  covers that case.
- The callback answers an unregistered provider with 501 but a disabled one with 404.
- `test_second_login_reuses_the_same_account` checks for one row but not that `last_login_at`
  advanced. No test checks byte-identical `redirect_uri` across legs, or the provider-mismatch
  and missing-code rejections.
- No test yet: PLT-REQ-004-06, PLT-REQ-004-19.
