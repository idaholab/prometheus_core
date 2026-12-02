# 003 - RS256 identity plane and signing-key lifecycle

status: implemented
sources: backend/app/identity.py, backend/app/signing_keys.py, backend/app/routers/admin_keys.py, backend/app/routers/jwks.py, backend/app/main.py (lifespan), backend/app/db/models.py (SigningKey), backend/tests/test_identity.py, backend/tests/test_signing_keys.py, backend/tests/test_signing_key_bootstrap.py, backend/tests/test_jwks.py, backend/tests/test_admin_keys.py, docker-compose.yml (x-common-env JWKS_URL), agents/synthesis-agent/docker-compose.yml, agents/debug-agents/*/docker-compose.yml, agents/optional/*/docker-compose.yml, .env.example
depends-on: 002

## Purpose

Mints a short-lived RS256 JWT for each chat turn, so every downstream agent can verify *which
user* issued a request, however that user logged in. Covers the signing-key lifecycle (startup
bootstrap, generate, activate, retire), the backend's own JWKS, the backend's check of tokens it
minted, and the compose wiring that points every agent at that JWKS. This plane is separate from
the session cookie (spec 001): only the backend holds a private key, and agents, including
third-party ones, hold only verification material.

## Requirements

- PLT-REQ-003-01: `mint_for_user(user_id)` MUST prefer admin-db's active
  `SigningKey` row over the `USER_IDENTITY_PRIVATE_KEY` env var when an
  active row exists.
- PLT-REQ-003-02: Both the DB-sourced and env-fallback minting paths MUST
  produce the identical claim shape (`sub`, `iat`, `exp`, `iss`, `aud`) so a
  verifier cannot distinguish which source signed a given token.
- PLT-REQ-003-03: `mint_for_user()` MUST NOT raise. It MUST return `None` for an empty
  `user_id`, a signing error, or when there is no key at all (no active DB row and no env key).
  A DB error while it loads the active key MUST fall back to the env key.
- PLT-REQ-003-04: The active-key lookup MUST be cached in-process for 60 seconds
  (`_CACHE_TTL_SECONDS`) to avoid a DB round-trip on every mint.
- PLT-REQ-003-05: `/activate` and `/retire` MUST explicitly invalidate the
  active-key cache so a rotation takes effect on the very next mint, not
  after the cache TTL elapses.
- PLT-REQ-003-06: `POST /api/admin/signing-keys` MUST generate a fresh RS256
  keypair and store it with `is_active=False`. A generated key is never auto-activated.
- PLT-REQ-003-07: `POST /api/admin/signing-keys/{id}/activate` MUST deactivate
  whichever key was previously active (without deleting or retiring it) and
  MUST refuse (409) to activate a key that has already been retired.
- PLT-REQ-003-08: `POST /api/admin/signing-keys/{id}/retire` MUST refuse (409)
  to retire the currently active key unless a replacement key has already
  been activated.
- PLT-REQ-003-09: No signing-key API response MUST ever include private key
  material. Responses carry only `id`, `kid`, `public_key_pem`, `is_active`, `created_at` and
  `retired_at`.
- PLT-REQ-003-10: `compute_kid(public_key_pem)` MUST be the SHA-256 thumbprint of
  the JWK modulus (`n`), truncated to 16 hex characters, matching
  `prometheus_api.agent.identity`'s own kid algorithm exactly.
- PLT-REQ-003-11: `GET /.well-known/jwks.json` MUST be unauthenticated and MUST
  serve every row in `signing_keys`, active and retired. Retired keys are never pruned
  automatically.
- PLT-REQ-003-12: Every service environment in `docker-compose.yml`'s
  `x-common-env` anchor and every per-agent `docker-compose.yml` MUST default
  `JWKS_URL` to `http://backend:8000/.well-known/jwks.json` so DB-driven key
  rotation verifies without any agent-side config change.
- PLT-REQ-003-13: At startup the backend MUST create and activate one RS256 key when admin-db has
  no active key and `USER_IDENTITY_PRIVATE_KEY` is unset. Concurrent workers MUST create only one
  key (Postgres advisory lock). Existing inactive or retired rows MUST be left untouched. An
  unusable `ADMIN_DB_ENCRYPTION_KEY` MUST log a warning and create no key, and the boot continues.
- PLT-REQ-003-14: `verify_user_token(token)` MUST return the `sub` of a token this backend minted
  and `None` (never raise) otherwise. It checks the RS256 signature against the admin-db key named
  by the token's `kid` (retired keys included), else the public half of
  `USER_IDENTITY_PRIVATE_KEY`, plus expiry, issuer and audience.

## Behavior

- PLT-BEH-003-01: GIVEN no `SigningKey` row is active and `USER_IDENTITY_PRIVATE_KEY` is set WHEN `mint_for_user()` is called THEN it mints via the env-var path, producing the same claim shape as the DB path.
- PLT-BEH-003-02: GIVEN key A is active WHEN an admin activates key B THEN subsequent mints use B, `GET /.well-known/jwks.json` lists both A and B, and A remains `is_active=False`, `retired_at=None` until explicitly retired.
- PLT-BEH-003-03: GIVEN key A is the sole active key WHEN an admin calls `.../retire` on A without first activating a replacement THEN the request 409s and A remains active.
- PLT-BEH-003-04: GIVEN key A was retired after key B was activated WHEN `GET /.well-known/jwks.json` is fetched THEN A's public key is still present in the response.
- PLT-BEH-003-05: GIVEN `ADMIN_DB_ENCRYPTION_KEY` is unset WHEN `POST /api/admin/signing-keys` is called THEN the response is the JSON `EncryptionError` mapping from spec 002, not a bare 500.
- PLT-BEH-003-06: GIVEN an admin rotates from key A to key B WHEN an agent verifies a token minted with A within A's TTL, using `JWKS_URL` pointed at the backend THEN verification succeeds because A's public key remains served.
- PLT-BEH-003-07: GIVEN a fresh admin-db and no static key WHEN the bootstrap runs twice THEN exactly one active key exists and its private half signs tokens its public half verifies.
- PLT-BEH-003-08: GIVEN a token minted under another key, an expired token, or a non-JWT string WHEN `verify_user_token` checks it THEN it returns `None`.

## Interfaces

- `app.identity.mint_for_user(user_id: str) -> Optional[str]`
- `app.identity.verify_user_token(token: str) -> Optional[str]` (async; for agent-facing
  routes that act for a user, spec 014)
- `app.signing_keys.generate_signing_key() -> tuple[str, str, str]` (kid, private_pem, public_pem)
- `app.signing_keys.new_signing_key_row(*, is_active: bool) -> SigningKey`
- `app.signing_keys.ensure_active_signing_key(db) -> Optional[str]` (new kid, or None)
- `app.signing_keys.compute_kid(public_key_pem: str) -> str`
- `app.signing_keys.jwk_for(key: SigningKey) -> dict`
- `app.signing_keys.cached_active_key()`, `set_cached_active_key(value)`,
  `invalidate_active_key_cache()`
- `GET /api/admin/signing-keys` (newest first), `POST /api/admin/signing-keys` (201)
- `POST /api/admin/signing-keys/{id}/activate`, `POST /api/admin/signing-keys/{id}/retire`
  (404 for an unknown id; both are idempotent on a key already in the target state)
- `GET /.well-known/jwks.json` -> `{"keys": [JWK with kid, use="sig", alg="RS256"]}`
- Env: `USER_IDENTITY_PRIVATE_KEY` (backend only), `USER_IDENTITY_PUBLIC_KEY`, `USER_IDENTITY_ISS`
  (default `prometheus-platform`), `USER_IDENTITY_AUD` (default `prometheus-agents`),
  `USER_IDENTITY_TTL` (default 7200 s), `JWKS_URL`

## Constraints

- RS256 only. This plane has no shared-secret (HS256) option, because a secret held by every
  verifying agent would let any one of them forge a token for any user.
- At most one `SigningKey` row is active at a time.
- There is no delete endpoint for signing keys: only generate, activate and retire. A retired key
  stays in the table and in the JWKS until removed by direct DB action.

## Out of scope / Non-goals

- Agent-side token verification (`prometheus_api.agent.identity`, `PyJWKClient`, per-agent JWKS)
  belongs to the SDK's own specs.
- The credential plane (`CREDENTIAL_BROKER`, Vault) in `docs/docs/dev-docs/multi-user-setup.md`.
- Automatic key rotation on a schedule. Rotation is always admin-initiated.

## Open questions

- No automatic pruning or expiry policy exists for retired keys in the
  JWKS document. Admins judge when removal is safe (see the `SigningKey` model's docstring).
- No health check surfaces "the active DB key can't be decrypted" (e.g.
  after an `ADMIN_DB_ENCRYPTION_KEY` rotation) until the next mint attempt.
- A signing error with the DB key returns `None` and does not fall back to the env key, while a
  DB load error does fall back. The two paths behave differently and no comment explains why.
- Only `/activate`'s cache invalidation is tested. Nothing tests `/retire`'s.
- The `JWKS_URL` default in PLT-REQ-003-12 is compose wiring, which the platform brief assigns
  to the build/run specs. It stays here because the seed spec had it, and it may move there later.
- No test yet: PLT-REQ-003-10, PLT-REQ-003-12, PLT-BEH-003-06.
