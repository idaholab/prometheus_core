# 009 - Uploads

status: implemented
sources: backend/app/routers/uploads.py, backend/app/services/uploads.py, backend/app/a2a_client.py (stage_upload), backend/app/contract.py (UploadDescriptor), backend/app/config.py (max_upload_bytes), backend/app/sessions.py (ensure_conversation), backend/CONTRACT.md "POST /api/uploads", backend/tests/test_uploads.py, backend/tests/test_sessions.py, agents/client-agent/tests/test_stage_upload_endpoint.py, docs/docs/dev-docs/file-uploads.md
depends-on: 001, 003, 005, 006, 016

## Purpose
Lets a signed-in user attach files to their next chat turn. The backend streams each file to
the client-agent's staging area and returns a small descriptor; the frontend sends the
descriptor back with the turn, and the client-agent then stores the file in DeepLynx and
registers it as an artifact (spec 016).

## Requirements
- PLT-REQ-009-01: `POST /api/uploads` MUST require a valid session cookie and answer 401
  without one.
- PLT-REQ-009-02: The endpoint MUST accept exactly one multipart file, in form field `file`.
- PLT-REQ-009-03: The upload MUST be staged under the session's bound conversation. When the
  session has none yet, the backend MUST bind a fresh id atomically, so parallel first uploads
  (and a parallel first turn) of one session all agree on a single conversation id.
- PLT-REQ-009-04: The backend MUST spool the body to a temporary file in chunks and abort with
  413 as soon as the running size exceeds the limit, without writing the rest and without
  staging. The temporary file MUST be removed on every outcome.
- PLT-REQ-009-05: The size limit MUST come from `PROMETHEUS_MAX_UPLOAD_BYTES` when set, else
  `max-upload-bytes` in `config.yml`, defaulting to 104857600 (100 MB). A non-integer or
  non-positive value MUST fail at startup. `GET /api/config` exposes the limit as
  `max_upload_bytes` (spec 005).
- PLT-REQ-009-06: The 413 detail MUST name the file and the limit in whole MB, rounded up.
- PLT-REQ-009-07: The MIME type MUST be the client-sent content type (parameters dropped,
  lowercased) unless it is empty or generic (`application/octet-stream`,
  `binary/octet-stream`); then `.stp`/`.step` (any case) MUST map to `model/step`, else the
  standard extension guess, else `application/octet-stream`.
- PLT-REQ-009-08: A missing filename MUST be treated as `upload`.
- PLT-REQ-009-09: The backend MUST stream the bytes to the client-agent's
  `POST /uploads/stage` with the agent secret as bearer token and `name`, `mime_type` and
  `conversation_id` as query parameters, never inside an A2A message.
- PLT-REQ-009-10: The backend MUST mint an RS256 identity token for the caller's `sub`
  (spec 003) and forward it as `user_token` when minting succeeds; when it fails the upload
  MUST still proceed without one.
- PLT-REQ-009-11: Any staging failure, or a staging reply without `upload_id`, MUST answer 502.
- PLT-REQ-009-12: On success the endpoint MUST return an `UploadDescriptor` whose `upload_id`
  comes from the staging reply and whose `name`, `mime_type` and `size_bytes` come from the
  reply when present, else from the backend's own values.
- PLT-REQ-009-13: The client-agent's staging endpoint MUST stamp the staged file's metadata with
  the user id verified from `user_token`, or an empty user id when the token is missing,
  invalid or expired (never an error).
- PLT-REQ-009-14: The frontend MUST echo each descriptor in the next
  `ChatMessageRequest.upload_ids`; the backend forwards them to the client-agent as
  `uploaded_files` (spec 006). A turn with uploads and no query MUST still run.
- PLT-REQ-009-15: A consumed upload MUST be rejected when it was staged by a different user,
  or when its staged size, name or MIME type differs from the descriptor sent with the turn
  (client-agent, spec 016).
- PLT-REQ-009-16: User-uploaded artifacts (`metadata.source == "user-upload"`) MUST stay in the
  session catalog but MUST NOT appear in a turn's rendered artifacts or a restored transcript
  (specs 006, 008, 010).

## Behavior
- PLT-BEH-009-01: GIVEN a signed-in user WHEN they upload `part.step` with content type
  `application/octet-stream` THEN the response is 200 with `mime_type: model/step` and
  `size_bytes` equal to the byte count.
- PLT-BEH-009-02: GIVEN the limit is 4 bytes WHEN a longer file is uploaded THEN the response is
  413 and nothing is staged.
- PLT-BEH-009-03: GIVEN a session with no conversation WHEN the frontend uploads 8 files in
  parallel THEN all 8 are staged under one conversation id, which the session then holds.
- PLT-BEH-009-04: GIVEN identity minting is configured WHEN alice uploads THEN the staging call
  carries a token for `alice`, and the staged metadata records `user_id: alice`.
- PLT-BEH-009-05: GIVEN the client-agent refuses staging WHEN a file is uploaded THEN the
  response is 502.

## Interfaces
- `POST /api/uploads` (multipart, field `file`) -> `UploadDescriptor {upload_id, name,
  mime_type, size_bytes}`; errors 401, 413, 502.
- Env `PROMETHEUS_MAX_UPLOAD_BYTES` (backend and client-agent); `config.yml` key
  `max-upload-bytes`.
- Outbound: client-agent `POST /uploads/stage?name&mime_type&conversation_id[&user_token]`,
  raw body, `Authorization: Bearer <AGENT_SECRET>`; reply `{upload_id, name, mime_type,
  size_bytes, conversation_id, user_id, created_at}`. The endpoint itself belongs to spec 016.

## Constraints
- Staged bytes live on the client-agent's local disk (`PROMETHEUS_STAGED_UPLOAD_DIR`, default
  `<tmp>/prometheus-staged-uploads`), not in Valkey or DeepLynx, until a turn consumes them;
  unconsumed ones are swept after 24 h. Backend and client-agent must share one limit value.
- The `upload_id` is the client-agent's 32-hex staging token, not an artifact id. The artifact
  id exists only after the turn stores the file.

## Out of scope / Non-goals
- File type allow/deny lists: any type is accepted.
- Local previews and plugin upload inspection (removed with the Chainlit frontend).
- DeepLynx storage, description inference and artifact registration (spec 016).

## Open questions
- `user_token` travels as a URL query parameter, so it can land in access logs.
- The cross-user check is skipped when either side has no user id, so an upload staged without
  a token can be consumed by any user who learns its `upload_id`.
- `docs/docs/dev-docs/file-uploads.md` still describes the Chainlit flow (frontend streaming to
  `/uploads/stage` directly).
- Only the size-mismatch rejection of PLT-REQ-009-15 has a test; the cross-user, name and
  MIME rejections do not.
- No test yet: PLT-REQ-009-05, PLT-REQ-009-06, PLT-REQ-009-08, PLT-REQ-009-09,
  PLT-REQ-009-12.
