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

"""Agent-facing state store: ``/v1/agent-state``. Design: ``platform/docs/design/request-scoped-agent.md``.

Two scopes, the same three methods each:

- ``/v1/agent-state/tasks/{task_id}`` -- one A2A task's state, carried across an
  ``INPUT_REQUIRED`` resume. The conversation comes from ``X-Conversation-Id``.
- ``/v1/agent-state/conversations/{conversation_id}`` -- the calling agent's state for
  the whole conversation.

Every call needs ``Bearer <AGENT_SECRET>``, the calling agent's identity
(:func:`app.agent_identity.require_agent_caller`) and the turn's user identity JWT in
``X-User-Token``. The backend takes the user from the JWT, never from the agent, and
checks the user owns the conversation and hasn't deleted it. A record is only visible to the same
``(user, agent, conversation)`` that created it; anything else is 404, the same as
absent.

``GET`` returns the version as an ``ETag``. ``PUT`` needs ``If-None-Match: *`` to
create or ``If-Match: <version>`` to replace (409 on a mismatch, 404 when there is
nothing to replace, 428 with neither), so two racing resumes can't silently overwrite
each other. ``DELETE`` is idempotent.

Every 404 carries ``X-Agent-State-Not-Found: state`` (no record for this owner) or
``conversation`` (not the user's, or deleted), so a client can tell "nothing stored"
from a missing conversation or a request that never reached this API.
"""

from __future__ import annotations

from typing import Annotated, Any, Optional

from fastapi import APIRouter, Depends, Header, HTTPException, Path, Request, Response
from pydantic import BaseModel, ConfigDict, Field

from app.agent_identity import AgentCaller, require_agent_caller
from app.api_responses import AGENT_SECRET_RESPONSES, Responses, error
from app.config import settings
from app.identity import verify_user_token
from app.openapi import AGENT_SECRET_BEARER, TAG_AGENT_REGISTRY
from app.redis_client import RedisClient, get_redis
from app.routers.agent_registry import require_agent_secret
from app.services.agent_state import (
    AgentStateError,
    AgentStateStore,
    Owner,
    StateRecord,
    conversation_key,
    task_key,
)


def _router_401() -> Responses:
    """The agent-secret 401 plus the caller and user checks every route here makes, as one entry."""
    secret_401 = AGENT_SECRET_RESPONSES[401]
    examples = dict(secret_401["content"]["application/json"]["examples"])
    for i, detail in enumerate(
        ("Missing x-agent-name header", "Missing or invalid user identity token"), len(examples) + 1
    ):
        examples[f"example_{i}"] = {"summary": detail, "value": {"detail": detail}}
    description = (
        f"{secret_401['description']} Also when the calling agent can't be identified (no `X-Agent-Name` "
        "header), or `X-User-Token` is missing or isn't a valid identity token for this turn."
    )
    return {401: {**secret_401, "description": description, "content": {"application/json": {"examples": examples}}}}


router = APIRouter(
    prefix="/v1/agent-state",
    tags=[TAG_AGENT_REGISTRY],
    dependencies=[Depends(AGENT_SECRET_BEARER), Depends(require_agent_secret)],
    responses={
        **AGENT_SECRET_RESPONSES,
        **_router_401(),
        **error(
            403,
            "Under `AGENT_IDENTITY_SOURCE=istio`, no agent is registered for the calling workload.",
            "No agent is registered for this workload identity",
        ),
    },
)

NOT_FOUND_HEADER = "X-Agent-State-Not-Found"
_NOT_FOUND_HEADERS = {
    NOT_FOUND_HEADER: {
        "description": "`state` when there is no record for this user, agent and conversation; "
        "`conversation` when the conversation isn't the user's or was deleted. A 404 without it "
        "didn't come from this API.",
        "schema": {"type": "string", "enum": ["state", "conversation"]},
    }
}


def _not_found_responses(description: str, *details: str) -> Responses:
    entry = error(404, description, *details)
    entry[404]["headers"] = _NOT_FOUND_HEADERS
    return entry


_STATE_RESPONSES: Responses = _not_found_responses(
    "The user in `X-User-Token` doesn't own the conversation or has deleted it, or there is no state "
    "for this user, agent and conversation. Someone else's state is reported as absent.",
    "No such conversation",
    "No such state",
)

_TASK_ID = Annotated[str, Path(description="The A2A task the state belongs to.")]
_CONVERSATION_ID = Annotated[str, Path(description="The conversation the calling agent keeps state for.")]
_IF_MATCH = Annotated[
    Optional[str],
    Header(description='Replace the state at this version, as the `ETag` of a read returned it, such as `"3"`.'),
]
_IF_NONE_MATCH = Annotated[Optional[str], Header(description="`*` to create the state; fails if it already exists.")]


def _not_found(what: str, detail: str) -> HTTPException:
    return HTTPException(status_code=404, detail=detail, headers={NOT_FOUND_HEADER: what})


def _http_error(exc: AgentStateError) -> HTTPException:
    if exc.status == 404:
        return _not_found("state", exc.detail)
    return HTTPException(status_code=exc.status, detail=exc.detail)


class StateBody(BaseModel):
    """Body for a state ``PUT``."""

    model_config = ConfigDict(extra="forbid")

    state: dict[str, Any] = Field(description="The JSON object to store, replacing the whole previous state.")


class StateResponse(BaseModel):
    """A stored state record."""

    state: dict[str, Any] = Field(description="The stored JSON object.")
    version: int = Field(description="Starts at 1 and goes up by one on every write. Also sent as the `ETag`.")
    created_at: str = Field(description="ISO 8601 UTC time the record was first written.")
    updated_at: str = Field(description="ISO 8601 UTC time of the last write, which also restarted the TTL.")


def get_agent_state_store(request: Request) -> AgentStateStore:
    return AgentStateStore(
        get_redis(request),
        ttl_seconds=settings.agent_state_ttl_seconds,
        max_bytes=settings.agent_state_max_bytes,
    )


async def _owner(redis: RedisClient, caller: AgentCaller, user_token: Optional[str], conversation_id: str) -> Owner:
    user_id = await verify_user_token(user_token or "")
    if user_id is None:
        raise HTTPException(status_code=401, detail="Missing or invalid user identity token")
    # A soft-deleted conversation is gone for agents too; its records then age out by TTL.
    if (
        not conversation_id
        or not await redis.sismember(f"user:convs:{user_id}", conversation_id)
        or await redis.hget(f"conv:meta:{conversation_id}", "hidden")
    ):
        raise _not_found("conversation", "No such conversation")
    return Owner(user_id=user_id, agent=caller.name, conversation_id=conversation_id)


_USER_TOKEN = Annotated[
    Optional[str], Header(alias="X-User-Token", description="The user identity JWT the agent received for this turn.")
]


async def task_owner(
    user_token: _USER_TOKEN = None,
    conversation_id: Annotated[
        str,
        Header(
            alias="X-Conversation-Id",
            description="The conversation of the turn the task belongs to. Required: without it the call answers 404.",
        ),
    ] = "",
    caller: AgentCaller = Depends(require_agent_caller),
    redis: RedisClient = Depends(get_redis),
) -> Owner:
    return await _owner(redis, caller, user_token, conversation_id)


async def conversation_owner(
    conversation_id: _CONVERSATION_ID,
    user_token: _USER_TOKEN = None,
    caller: AgentCaller = Depends(require_agent_caller),
    redis: RedisClient = Depends(get_redis),
) -> Owner:
    return await _owner(redis, caller, user_token, conversation_id)


def _expected_version(if_match: Optional[str], if_none_match: Optional[str]) -> Optional[int]:
    """``None`` means create (``If-None-Match: *``); otherwise the version to replace."""
    if if_none_match is not None:
        if if_none_match.strip() != "*" or if_match is not None:
            raise HTTPException(status_code=400, detail="Use either If-None-Match: * or If-Match: <version>")
        return None
    if if_match is None:
        raise HTTPException(status_code=428, detail="PUT needs If-None-Match: * or If-Match: <version>")
    try:
        return int(if_match.strip().removeprefix("W/").strip('"'))
    except ValueError:
        raise HTTPException(status_code=400, detail="If-Match must be a state version") from None


def _respond(record: StateRecord, response: Response) -> StateResponse:
    response.headers["ETag"] = f'"{record.version}"'
    return StateResponse(
        state=record.state, version=record.version, created_at=record.created_at, updated_at=record.updated_at
    )


async def _get(store: AgentStateStore, key: str, owner: Owner, response: Response) -> StateResponse:
    record = await store.get(key, owner)
    if record is None:
        raise _not_found("state", "No such state")
    return _respond(record, response)


async def _put(
    store: AgentStateStore,
    key: str,
    owner: Owner,
    body: StateBody,
    response: Response,
    if_match: Optional[str],
    if_none_match: Optional[str],
) -> StateResponse:
    expected = _expected_version(if_match, if_none_match)
    try:
        record = await store.put(key, owner, body.state, expected_version=expected)
    except AgentStateError as exc:
        raise _http_error(exc) from exc
    return _respond(record, response)


async def _delete(store: AgentStateStore, key: str, owner: Owner) -> Response:
    try:
        await store.delete(key, owner)
    except AgentStateError as exc:
        raise _http_error(exc) from exc
    return Response(status_code=204)


_PUT_RESPONSES: Responses = {
    **_STATE_RESPONSES,
    **error(
        400,
        "Both `If-None-Match` and `If-Match` were sent, `If-None-Match` isn't `*`, or `If-Match` isn't a version.",
        "Use either If-None-Match: * or If-Match: <version>",
        "If-Match must be a state version",
    ),
    **error(
        409,
        "The stored version isn't the one in `If-Match`, the state already exists on create, or the record "
        "kept changing under concurrent writes. Read it again and retry.",
        "state is at version 2, not 1",
        "state already exists at version 1",
    ),
    **error(
        413,
        "`state` is larger than the server's limit (`AGENT_STATE_MAX_BYTES`, default 256 KiB).",
        "state exceeds 262144 bytes",
    ),
    **error(
        428, "Neither `If-None-Match: *` nor `If-Match` was sent.", "PUT needs If-None-Match: * or If-Match: <version>"
    ),
}
_DELETE_RESPONSES: Responses = {
    **_not_found_responses(
        "The user in `X-User-Token` doesn't own the conversation or has deleted it. Absent state is not an error.",
        "No such conversation",
    ),
    **error(
        409,
        "The record kept changing under concurrent writes; retry.",
        "agent_state:task:t-1 kept changing; gave up after 10 attempts",
    ),
}


# --------------------------------------------------------------------------- #
# Task scope
# --------------------------------------------------------------------------- #


@router.get("/tasks/{task_id}", summary="Read a task's state", response_model=StateResponse, responses=_STATE_RESPONSES)
async def get_task_state(
    task_id: _TASK_ID,
    response: Response,
    owner: Owner = Depends(task_owner),
    store: AgentStateStore = Depends(get_agent_state_store),
) -> StateResponse:
    """The state the calling agent saved for this task, for example before pausing at `INPUT_REQUIRED`.

    Returns the version as the `ETag`; send it as `If-Match` to replace the state.
    """
    return await _get(store, task_key(task_id), owner, response)


@router.put(
    "/tasks/{task_id}",
    summary="Create or replace a task's state",
    response_model=StateResponse,
    responses=_PUT_RESPONSES,
)
async def put_task_state(
    task_id: _TASK_ID,
    body: StateBody,
    response: Response,
    if_match: _IF_MATCH = None,
    if_none_match: _IF_NONE_MATCH = None,
    owner: Owner = Depends(task_owner),
    store: AgentStateStore = Depends(get_agent_state_store),
) -> StateResponse:
    """Create the task's state with `If-None-Match: *`, or replace it with `If-Match: <version>`.

    A write whose version doesn't match fails with 409, so two racing resumes can't
    overwrite each other. Every write bumps the version and restarts the TTL
    (`AGENT_STATE_TTL_SECONDS`, default 24 h).
    """
    return await _put(store, task_key(task_id), owner, body, response, if_match, if_none_match)


@router.delete("/tasks/{task_id}", summary="Delete a task's state", status_code=204, responses=_DELETE_RESPONSES)
async def delete_task_state(
    task_id: _TASK_ID,
    owner: Owner = Depends(task_owner),
    store: AgentStateStore = Depends(get_agent_state_store),
) -> Response:
    """Remove the task's state when the task completes, fails or is cancelled.

    Idempotent: deleting absent state also answers 204.
    """
    return await _delete(store, task_key(task_id), owner)


# --------------------------------------------------------------------------- #
# Conversation scope
# --------------------------------------------------------------------------- #


@router.get(
    "/conversations/{conversation_id}",
    summary="Read the agent's conversation state",
    response_model=StateResponse,
    responses=_STATE_RESPONSES,
)
async def get_conversation_state(
    response: Response,
    owner: Owner = Depends(conversation_owner),
    store: AgentStateStore = Depends(get_agent_state_store),
) -> StateResponse:
    """The state the calling agent keeps for this conversation, across its requests.

    Each agent has its own record per conversation. Returns the version as the `ETag`;
    send it as `If-Match` to replace the state.
    """
    return await _get(store, conversation_key(owner.conversation_id, owner.agent), owner, response)


@router.put(
    "/conversations/{conversation_id}",
    summary="Create or replace the agent's conversation state",
    response_model=StateResponse,
    responses=_PUT_RESPONSES,
)
async def put_conversation_state(
    body: StateBody,
    response: Response,
    if_match: _IF_MATCH = None,
    if_none_match: _IF_NONE_MATCH = None,
    owner: Owner = Depends(conversation_owner),
    store: AgentStateStore = Depends(get_agent_state_store),
) -> StateResponse:
    """Create the agent's conversation state with `If-None-Match: *`, or replace it with `If-Match: <version>`.

    A write whose version doesn't match fails with 409. Every write bumps the version
    and restarts the TTL (`AGENT_STATE_TTL_SECONDS`, default 24 h).
    """
    key = conversation_key(owner.conversation_id, owner.agent)
    return await _put(store, key, owner, body, response, if_match, if_none_match)


@router.delete(
    "/conversations/{conversation_id}",
    summary="Delete the agent's conversation state",
    status_code=204,
    responses=_DELETE_RESPONSES,
)
async def delete_conversation_state(
    owner: Owner = Depends(conversation_owner),
    store: AgentStateStore = Depends(get_agent_state_store),
) -> Response:
    """Remove the calling agent's state for this conversation.

    Idempotent: deleting absent state also answers 204.
    """
    return await _delete(store, conversation_key(owner.conversation_id, owner.agent), owner)
