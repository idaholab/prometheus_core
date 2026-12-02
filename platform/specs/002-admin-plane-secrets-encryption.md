# 002 - Admin-plane secrets encryption at rest

status: implemented
sources: backend/app/crypto.py, backend/app/config.py (admin_db_encryption_key), backend/app/main.py (EncryptionError handler), backend/tests/test_crypto.py, backend/tests/test_admin_keys.py, backend/tests/test_admin_oidc.py, scripts/init_env.py, Makefile (init-env target), .env.example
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
- PLT-REQ-002-04: The FastAPI app MUST register a global `@app.exception_handler(EncryptionError)` that returns a JSON body carrying the exception's message as `detail`, not FastAPI's default plain-text 500.
- PLT-REQ-002-05: `scripts/init_env.py` MUST generate and append/rewrite `ADMIN_DB_ENCRYPTION_KEY` in `.env` only when it is absent or present-but-empty, and MUST leave an already-non-empty value byte-for-byte untouched.
- PLT-REQ-002-06: `scripts/init_env.py` MUST create `.env` from `.env.example` when `.env` does not exist, then generate the key into it.
- PLT-REQ-002-07: The `init-env` Makefile target (which runs `scripts/init_env.py`) MUST be a prerequisite of every stack start/restart target: `up`, `up-fg`, `restart`, `restart-fg`, `ng-up`, `ng-up-fg`, `ng-restart`, `ng-restart-fg`.
- PLT-REQ-002-08: The generated key MUST be a valid Fernet key (44-character urlsafe-base64) — produced by the `python3 -c` one-liner above `ADMIN_DB_ENCRYPTION_KEY` in `.env.example`.

## Behavior

- PLT-BEH-002-01: GIVEN `ADMIN_DB_ENCRYPTION_KEY` unset WHEN an admin generates a signing key (`POST /api/admin/signing-keys`) or creates an OIDC provider (`POST /api/admin/oidc-providers`) THEN the response is a JSON error body with a `detail` explaining how to configure the key, not a bare 500.
- PLT-BEH-002-02: GIVEN a row encrypted under key A WHEN `ADMIN_DB_ENCRYPTION_KEY` is rotated to key B and that row is subsequently decrypted (e.g. minting a token, or exchanging an OIDC code) THEN the operation fails with a JSON `EncryptionError` response, not an unhandled exception.
- PLT-BEH-002-03: GIVEN `.env` contains `ADMIN_DB_ENCRYPTION_KEY=` (present, empty) WHEN `make up` (or any start/restart target) runs THEN that line is rewritten in place with a freshly generated key and no `.env.bak` file is left behind.
- PLT-BEH-002-04: GIVEN `.env` already has a non-empty `ADMIN_DB_ENCRYPTION_KEY` WHEN `make up` runs THEN the file's mtime-relevant content is unchanged and no confirmation message is printed.
- PLT-BEH-002-05: GIVEN `.env` has no `ADMIN_DB_ENCRYPTION_KEY` line at all WHEN `make up` runs THEN a new line is appended with a freshly generated key.

## Interfaces

- `app.crypto.encrypt(plaintext: str) -> bytes`
- `app.crypto.decrypt(ciphertext: bytes) -> str`
- `app.crypto.EncryptionError`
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
- The Makefile automation only ever *writes* `.env`; it never reads or logs
  the generated key's value to the console beyond a one-line confirmation
  that generation happened.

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
