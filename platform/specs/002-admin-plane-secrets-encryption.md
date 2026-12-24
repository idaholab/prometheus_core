# 002 - Admin-plane secrets encryption at rest

status: implemented
sources: backend/app/crypto.py, backend/app/config.py (admin_db_encryption_key), backend/app/main.py (EncryptionError handler), backend/app/api_responses.py (ENCRYPTION_RESPONSES), backend/app/oidc.py (exchange_code), backend/app/identity.py (mint_for_user), backend/tests/test_crypto.py, backend/tests/test_admin_keys.py, backend/tests/test_admin_oidc.py, scripts/init_env.py, Makefile (.env rule, init-env target), .env.example, tests/infrastructure/test_env_vars.py, tests/infrastructure/test_makefile_env.py
depends-on: none

## Purpose

Protects the two admin-plane secrets that live in Postgres — OIDC client
secrets and RS256 signing-key private keys — so that a database dump or a
read-only SQL console cannot recover them, and ensures misconfiguration of
this layer fails with an actionable message rather than a bare 500. Also
covers the Makefile automation that removed the manual operator step this
used to require.

## Requirements

- PLT-REQ-002-01: `encrypt(plaintext: str) -> bytes` and `decrypt(ciphertext: bytes) -> str` MUST use Fernet keyed by `ADMIN_DB_ENCRYPTION_KEY`.
- PLT-REQ-002-02: `encrypt()`/`decrypt()` MUST raise `EncryptionError` (never propagate the underlying `cryptography` exception) when `ADMIN_DB_ENCRYPTION_KEY` is unset or is not a valid Fernet key.
- PLT-REQ-002-03: `decrypt()` MUST raise `EncryptionError` (wrapping `cryptography.fernet.InvalidToken`) when the ciphertext was encrypted under a different key than the one currently configured.
- PLT-REQ-002-04: The FastAPI app MUST register a global `@app.exception_handler(EncryptionError)` that answers 500 with a JSON body carrying the exception's message as `detail`, not FastAPI's default plain-text 500.
- PLT-REQ-002-05: `scripts/init_env.py` MUST fill `ADMIN_DB_ENCRYPTION_KEY` (like every `.env.example` variable whose comment block carries a `python3 -c "..."` one-liner) only when it is absent or present-but-empty in `.env`, and MUST leave an already-non-empty value byte-for-byte untouched.
- PLT-REQ-002-06: `scripts/init_env.py` MUST create `.env` from `.env.example` when `.env` does not exist, then generate the key into it.
- PLT-REQ-002-07: The Makefile MUST run `scripts/init_env.py` before every goal outside its `NO_ENV_GOALS` list, which includes every stack start/restart target (`up`, `up-fg`, `restart`, `restart-fg`, `ng-up`, `ng-up-fg`, `ng-restart`, `ng-restart-fg`) and `init-env` itself.
- PLT-REQ-002-08: The generated key MUST be a valid Fernet key (32 random bytes, 44-character urlsafe-base64), produced by the `python3 -c` one-liner in `ADMIN_DB_ENCRYPTION_KEY`'s comment block in `.env.example`.

## Behavior

- PLT-BEH-002-01: GIVEN `ADMIN_DB_ENCRYPTION_KEY` unset WHEN an admin generates a signing key (`POST /api/admin/signing-keys`) or creates an OIDC provider (`POST /api/admin/oidc-providers`) THEN the response is a JSON error body with a `detail` explaining how to configure the key, not a bare 500.
- PLT-BEH-002-02: GIVEN an OIDC provider row encrypted under key A WHEN `ADMIN_DB_ENCRYPTION_KEY` is rotated to key B and that provider's callback exchanges a code THEN the response is a 500 JSON `EncryptionError` body, not an unhandled exception.
- PLT-BEH-002-03: GIVEN `.env` contains `ADMIN_DB_ENCRYPTION_KEY=` (present, empty) WHEN `make up` (or any start/restart target) runs THEN that line is rewritten in place with a freshly generated key and no `.env.bak` file is left behind.
- PLT-BEH-002-04: GIVEN `.env` already has a non-empty `ADMIN_DB_ENCRYPTION_KEY` WHEN `make up` runs THEN the file's mtime-relevant content is unchanged and no confirmation message is printed.
- PLT-BEH-002-05: GIVEN `.env` has no `ADMIN_DB_ENCRYPTION_KEY` line at all WHEN `make up` runs THEN a new line is appended with a freshly generated key.

## Interfaces

- `app.crypto.encrypt(plaintext: str) -> bytes`
- `app.crypto.decrypt(ciphertext: bytes) -> str`
- `app.crypto.EncryptionError`
- `app.crypto.ensure_configured() -> None` (raises `EncryptionError` early, before work that would be wasted)
- `Settings.admin_db_encryption_key` (`app.config`)
- Env: `ADMIN_DB_ENCRYPTION_KEY`
- `make init-env`

## Constraints

- Encryption at rest covers exactly two columns:
  `SigningKey.private_key_encrypted` and
  `OidcProvider.client_secret_encrypted`. No other admin-plane data is
  encrypted (public keys, usernames, emails, issuer URLs are plaintext).
- There is no automatic re-encryption / key-rotation migration: rotating
  `ADMIN_DB_ENCRYPTION_KEY` without re-encrypting existing rows permanently
  strands them (PLT-REQ-002-03's failure is unrecoverable for that row).
- The Makefile automation never prints the generated key's value: its one
  confirmation line names the variables it filled, not their values.
- A signing key's private key is decrypted when the identity JWT is minted;
  a decrypt failure there is not an error response: minting logs it and the
  turn carries no identity token (spec 003).

## Out of scope / Non-goals

- Key rotation tooling or a re-encryption migration path — none exists;
  losing or rotating the key means regenerating signing keys and re-entering
  OIDC client secrets, not data recovery.
- Encrypting anything outside the two columns named above.
- A dedicated secrets-storage backend (e.g. Vault) for this key — explicitly
  decided against in favor of `.env`, matching every other secret in this
  project.

## Open questions

- No tooling exists to detect *which* rows are stranded after a key
  rotation before an admin hits the failure live (e.g. a `decrypt`-all
  health check at startup) — currently discovered only when that specific
  row is used (login attempt, mint attempt).
- The `.env`/Makefile provisioning requirements (PLT-REQ-002-05 to
  PLT-REQ-002-08, PLT-BEH-002-03 to PLT-BEH-002-05) are build/run
  territory and may move to the build/run specs.
- No test yet: PLT-REQ-002-08, PLT-BEH-002-02, PLT-BEH-002-05.
