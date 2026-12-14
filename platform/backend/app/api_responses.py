# This file is part of Prometheus
# https://inl.gov/super-intelligence/prometheus/
#
# Copyright 2026 Battelle Energy Alliance, LLC
# All rights reserved, see NOTICE.txt for full restrictions
# https://github.com/idaholab/prometheus_core/blob/main/NOTICE.txt
#
# Licensed under the MIT License, please see LICENSE for details
# https://github.com/idaholab/prometheus_core/blob/main/LICENSE
#
# SPDX-License-Identifier: MIT

"""Reusable OpenAPI ``responses=`` entries for the backend's error cases.

Documentation only: passing these to ``APIRouter(responses=...)`` or a route
decorator changes what ``/docs`` shows, never what a handler returns. Each entry
lists the exact ``detail`` strings the code raises as named examples, so a client
author can match on them -- keep them in sync with the ``HTTPException`` calls they
describe (the auth ones live in ``app/security.py``).
"""

from __future__ import annotations

from typing import Any

from fastapi import status
from pydantic import BaseModel, Field

Responses = dict[int | str, dict[str, Any]]


class ErrorResponse(BaseModel):
    """Body of every error the backend raises itself."""

    detail: str = Field(description="Human-readable explanation, suitable for showing to the user.")


def error(status_code: int, description: str, *details: str) -> Responses:
    """One documented error status with an example per possible ``detail`` message."""
    content: dict[str, Any] = {}
    if details:
        content["application/json"] = {
            "examples": {
                f"example_{i}": {"summary": detail, "value": {"detail": detail}} for i, detail in enumerate(details, 1)
            }
        }
    return {status_code: {"model": ErrorResponse, "description": description, "content": content}}


def unprocessable(description: str, *details: str) -> Responses:
    """A 422 that can carry either body, for a route that raises its own 422s.

    FastAPI answers a malformed request (a missing field, a wrong type, a value out of
    range) with its own 422, whose ``detail`` is a list of field errors. A route's own
    rule (such as an unknown reference) answers 422 with ``detail`` as a string. Listing
    the route's 422 with :func:`error` alone would replace FastAPI's schema in the
    document, so a generated client would read the common case wrong; this declares
    both shapes.
    """
    entry = error(status.HTTP_422_UNPROCESSABLE_CONTENT, description, *details)[status.HTTP_422_UNPROCESSABLE_CONTENT]
    entry.pop("model")
    entry["content"].setdefault("application/json", {})["schema"] = {
        "oneOf": [
            {"$ref": "#/components/schemas/ErrorResponse"},
            {"$ref": "#/components/schemas/HTTPValidationError"},
        ]
    }
    entry["description"] = (
        description + " A malformed request body or parameter gets FastAPI's validation error instead, "
        "whose `detail` is a list of field errors."
    )
    return {status.HTTP_422_UNPROCESSABLE_CONTENT: entry}


# Raised by app.security.current_claims, and so by every route that depends on it
# (directly, or through current_user / require_admin).
AUTH_RESPONSES: Responses = error(
    status.HTTP_401_UNAUTHORIZED,
    "No valid session: the session cookie is missing, invalid or expired, or the session was logged out.",
    "Not authenticated",
    "Invalid or expired session",
    "Session has been logged out",
)

# app.security.require_admin, applied router-wide to every /api/admin/* router.
ADMIN_RESPONSES: Responses = {
    **AUTH_RESPONSES,
    **error(status.HTTP_403_FORBIDDEN, "The signed-in user does not have the `admin` role.", "Admin role required"),
}

# app.routers.agent_registry.require_agent_secret, applied router-wide to the agent
# registry and A2A gateway. Those routes authenticate with the shared agent secret,
# not the session cookie.
AGENT_SECRET_RESPONSES: Responses = {
    **error(
        status.HTTP_401_UNAUTHORIZED,
        "The `Authorization` header isn't `Bearer <AGENT_SECRET>`. Agents built on `prometheus_api` "
        "send `LITELLM_MASTER_KEY` here, so set it to `${AGENT_SECRET}`. Under "
        "`AGENT_IDENTITY_SOURCE=istio`, registering and removing an agent also need a verified "
        "workload identity.",
        "Invalid or missing agent credentials",
        "No verified workload identity on the request",
    ),
    **error(
        status.HTTP_503_SERVICE_UNAVAILABLE,
        "The backend has no `AGENT_SECRET` configured, so no agent can authenticate.",
        "AGENT_SECRET is not configured on the backend",
    ),
}

# app.main's EncryptionError handler. Attach only to routes whose code path encrypts or
# decrypts an admin-plane secret without catching the error: signing-key creation, OIDC
# provider create/update (client secret) and the OIDC callback (token exchange).
# identity.mint_for_user also decrypts, but swallows the error, so chat and uploads
# never surface it.
ENCRYPTION_RESPONSES: Responses = error(
    status.HTTP_500_INTERNAL_SERVER_ERROR,
    "The server's admin-plane encryption key (`ADMIN_DB_ENCRYPTION_KEY`) is missing or invalid, or a stored "
    "secret was encrypted under a different key. A deployment problem for an administrator to fix; the "
    "`detail` says which.",
    "ADMIN_DB_ENCRYPTION_KEY is not configured. Generate one with: ...",
    "ADMIN_DB_ENCRYPTION_KEY is not a valid Fernet key: ...",
    "Could not decrypt value -- ADMIN_DB_ENCRYPTION_KEY may have changed since this row was written.",
)
