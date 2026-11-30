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

"""The slash commands for the chat composer's autocomplete.

``GET /api/commands`` relays the client-agent's ``GET /commands`` list (built-in commands
and workflow commands) to the browser, in the client-agent's order. The list is fetched
live on every request; nothing is stored or cached. When the client-agent is unreachable,
answers non-2xx, or sends a malformed body, the route degrades to
``{available: false, commands: []}`` with a 200.
"""

from __future__ import annotations

import logging

import httpx
from fastapi import APIRouter, Depends

from app.a2a_client import A2AClient
from app.api_responses import AUTH_RESPONSES
from app.config import settings
from app.contract import CommandListResponse
from app.openapi import SESSION_COOKIE, TAG_CHAT
from app.security import current_claims

logger = logging.getLogger(__name__)

router = APIRouter(
    prefix="/api",
    tags=[TAG_CHAT],
    responses=AUTH_RESPONSES,
    dependencies=[Depends(SESSION_COOKIE), Depends(current_claims)],
)


def _get_a2a_client() -> A2AClient:
    return A2AClient(agent_url=settings.agent_url, agent_secret=settings.agent_secret)


@router.get("/commands", summary="List slash commands", response_model=CommandListResponse)
async def list_commands() -> CommandListResponse:
    """The slash commands the chat composer offers, in the order the orchestrator lists them.

    When the command list is unavailable, answers 200 with `available: false` and no
    commands, rather than an error.
    \f
    Any ``httpx.HTTPError`` (unreachable, timeout, non-2xx) or ``ValueError`` (a non-JSON
    or non-object body, or a pydantic ``ValidationError`` on the rows) degrades the list.
    """
    try:
        payload = await _get_a2a_client().list_commands()
        return CommandListResponse.model_validate({"available": True, "commands": payload.get("commands")})
    except (httpx.HTTPError, ValueError) as exc:
        logger.warning("Slash command list request failed: %s", exc)
        return CommandListResponse(available=False, commands=[])
