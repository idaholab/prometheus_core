# 003 - RS256 identity plane and signing-key lifecycle

status: implemented
sources: backend/app/identity.py, backend/app/signing_keys.py, backend/app/routers/admin_keys.py, backend/app/routers/jwks.py, backend/app/db/models.py (SigningKey), backend/tests/test_identity.py, backend/tests/test_signing_keys.py, backend/tests/test_admin_keys.py, docker-compose.yml (JWKS_URL default in x-common-env), agents/*/docker-compose.yml, .env.example
depends-on: 002

## Purpose

Mints a short-lived RS256 JWT per conversation turn so every downstream
agent can verify *which user* issued a request, independent of how that
user logged in. Covers the admin-managed signing-key lifecycle
(generate/activate/retire), the backend's own JWKS hosting, and the
compose-level wiring that lets every agent verify against it by default.
This plane is architecturally separate from the session cookie (spec 001):
only the backend ever holds a private key here, and only agents — including
third-party ones — hold verification material.

## Requirements

- PLT-REQ-003-01: `mint_for_user(user_id)` MUST prefer admin-db's active
  `SigningKey` row over the `USER_IDENTITY_PRIVATE_KEY` env var when an
  active row exists.
- PLT-REQ-003-02: Both the DB-sourced and env-fallback minting paths MUST
  produce the identical claim shape (`sub`, `iat`, `exp`, `iss`, `aud`) so a
  verifier cannot distinguish which source signed a given token.
- PLT-REQ-003-03: `mint_for_user()` MUST return `None` rather than raise on any
  failure: missing `user_id`, a DB error while loading the active key, a
  signing error, or no key configured at all (neither DB nor env).
- PLT-REQ-003-04: The active-key lookup MUST be cached in-process for 60 seconds
  (`_CACHE_TTL_SECONDS`) to avoid a DB round-trip on every mint.
- PLT-REQ-003-05: `/activate` and `/retire` MUST explicitly invalidate the
  active-key cache so a rotation takes effect on the very next mint, not
  after the cache TTL elapses.
- PLT-REQ-003-06: `POST /api/admin/signing-keys` MUST generate a fresh RS256
  keypair and store it with `is_active=False` — it is never auto-activated.
- PLT-REQ-003-07: `POST /api/admin/signing-keys/{id}/activate` MUST deactivate
  whichever key was previously active (without deleting or retiring it) and
  MUST refuse (409) to activate a key that has already been retired.
- PLT-REQ-003-08: `POST /api/admin/signing-keys/{id}/retire` MUST refuse (409)
  to retire the currently active key unless a replacement key has already
  been activated.
- PLT-REQ-003-09: No signing-key API response MUST ever include private key
  material — only `id`, `kid`, `public_key_pem`, `is_active`, `created_at`,
  `retired_at`.
- PLT-REQ-003-10: `compute_kid(public_key_pem)` MUST be the SHA-256 thumbprint of
  the JWK modulus (`n`), truncated to 16 hex characters, matching
  `prometheus_api.agent.identity`'s own kid algorithm exactly.
- PLT-REQ-003-11: `GET /.well-known/jwks.json` MUST be unauthenticated and MUST
  serve every row in `signing_keys`, active and retired — retired keys are
  never pruned automatically.
- PLT-REQ-003-12: Every service environment in `docker-compose.yml`'s
  `x-common-env` anchor and every per-agent `docker-compose.yml` MUST default
  `JWKS_URL` to `http://backend:8000/.well-known/jwks.json` so DB-driven key
  rotation verifies without any agent-side config change.

## Behavior

- PLT-BEH-003-01: GIVEN no `SigningKey` row is active and `USER_IDENTITY_PRIVATE_KEY` is set WHEN `mint_for_user()` is called THEN it mints via the env-var path, producing the same claim shape as the DB path.
- PLT-BEH-003-02: GIVEN key A is active WHEN an admin activates key B THEN subsequent mints use B, `GET /.well-known/jwks.json` lists both A and B, and A remains `is_active=False`, `retired_at=None` until explicitly retired.
- PLT-BEH-003-03: GIVEN key A is the sole active key WHEN an admin calls `.../retire` on A without first activating a replacement THEN the request 409s and A remains active.
- PLT-BEH-003-04: GIVEN key A was retired after key B was activated WHEN `GET /.well-known/jwks.json` is fetched THEN A's public key is still present in the response.
- PLT-BEH-003-05: GIVEN `ADMIN_DB_ENCRYPTION_KEY` is unset WHEN `POST /api/admin/signing-keys` is called THEN the response is the JSON `EncryptionError` mapping from spec 002, not a bare 500.
- PLT-BEH-003-06: GIVEN an admin rotates from key A to key B WHEN an agent verifies a token minted with A within A's TTL, using `JWKS_URL` pointed at the backend THEN verification succeeds because A's public key remains served.

## Interfaces

- `app.identity.mint_for_user(user_id: str) -> Optional[str]`
- `app.signing_keys.generate_signing_key() -> tuple[str, str, str]` (kid, private_pem, public_pem)
- `app.signing_keys.compute_kid(public_key_pem: str) -> str`
- `app.signing_keys.jwk_for(key: SigningKey) -> dict`
- `app.signing_keys.cached_active_key() -> tuple[bool, Optional[tuple[str, str]]]`
- `app.signing_keys.set_cached_active_key(value) -> None`
- `app.signing_keys.invalidate_active_key_cache() -> None`
- `GET /api/admin/signing-keys`, `POST /api/admin/signing-keys`
- `POST /api/admin/signing-keys/{id}/activate`, `POST /api/admin/signing-keys/{id}/retire`
- `GET /.well-known/jwks.json`
- Env: `USER_IDENTITY_PRIVATE_KEY` (backend only), `USER_IDENTITY_PUBLIC_KEY`, `USER_IDENTITY_ISS`, `USER_IDENTITY_AUD`, `USER_IDENTITY_TTL`, `JWKS_URL`

## Constraints

- RS256 only — there is no shared-secret (HS256) option for this plane. A
  shared secret held by every verifying agent, including third-party ones,
  would let any one of them forge a token for any user; RS256 confines
  minting ability to the backend alone.
- Verification-side logic (`prometheus_api.agent.identity`, `PyJWKClient`
  usage, the per-agent JWKS endpoint) is out of scope for this spec — it is
  an unchanged, separately-specified capability of `prometheus_api`.
- There is no delete endpoint for signing keys — only generate, activate,
  retire. A retired key remains in the table and in the JWKS indefinitely
  unless removed by direct DB action.

## Out of scope / Non-goals

- Agent-side token verification internals (owned by `prometheus_api`'s own
  specs).
- Per-user worker process isolation and the Vault-backed credential broker
  (`docs/dev-docs/multi-user-setup.md`'s credential plane) — separate,
  unimplemented effort.
- Automatic key rotation on a schedule — rotation is always admin-initiated.

## Open questions

- No automatic pruning or expiry policy exists for retired keys in the
  JWKS document — left entirely to admin judgment about when it's "safe"
  (per the `SigningKey` model's own docstring).
- No health check surfaces "the active DB key can't be decrypted" (e.g.
  after an `ADMIN_DB_ENCRYPTION_KEY` rotation) until the next mint attempt.
