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

"""Mid-execution user approval: agent-facing ``/v1/interactions`` and browser-facing
``/api/interactions``. Design: ``docs/design/user-approval.md``.

Agent routes need ``Bearer <AGENT_SECRET>`` plus the calling agent's identity
(:func:`app.agent_identity.require_agent_caller`). Create also needs the turn's user
identity JWT in ``X-User-Token``: the backend takes the user from it and checks the
user owns ``conversation_id``, so an agent can only ask the user it works for. Create
returns an ``agent_token``; poll and cancel need it in ``X-Interaction-Token`` (only
its hash is stored), so only the creating agent's task can read or cancel a request.
"""

from __future__ import annotations

from typing import Annotated, Literal, Optional

from fastapi import APIRouter, Depends, Header, HTTPException, Path, Query, Request, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field

from app.agent_identity import AgentCaller, require_agent_caller
from app.api_responses import AGENT_SECRET_RESPONSES, AUTH_RESPONSES, Responses, error
from app.contract import Interaction, InteractionDecisionRequest, InteractionState
from app.identity import verify_user_token
from app.openapi import AGENT_SECRET_BEARER, SESSION_COOKIE, TAG_AGENT_REGISTRY, TAG_INTERACTIONS
from app.redis_client import RedisClient, get_redis
from app.routers.agent_registry import require_agent_secret
from app.security import TokenClaims, current_claims
from app.services.interactions import (
    MAX_WAIT_SECONDS,
    InteractionError,
    InteractionStore,
    NotPending,
)

_AGENT_SECRET_401 = AGENT_SECRET_RESPONSES[401]


def _agent_401(extra: str, *details: str) -> Responses:
    """The router-wide agent-secret 401 plus a route's own 401s, as one entry.

    FastAPI lets a route's ``responses`` entry replace the router's for the same status
    rather than merge them, so every agent route documents the combined 401 itself.
    """
    examples = dict(_AGENT_SECRET_401["content"]["application/json"]["examples"])
    for i, detail in enumerate(details, len(examples) + 1):
        examples[f"example_{i}"] = {"summary": detail, "value": {"detail": detail}}
    return {
        401: {
            **_AGENT_SECRET_401,
            "description": f"{_AGENT_SECRET_401['description']} {extra}",
            "content": {"application/json": {"examples": examples}},
        }
    }


# app.agent_identity.require_agent_caller, on every agent route.
_CALLER_401 = "Also when the calling agent can't be identified: no `X-Agent-Name` header."
_CALLER_403: Responses = error(
    403,
    "Under `AGENT_IDENTITY_SOURCE=istio`, no agent is registered for the calling workload.",
    "No agent is registered for this workload identity",
)
_AGENT_CALLER_RESPONSES: Responses = {**_agent_401(_CALLER_401, "Missing x-agent-name header"), **_CALLER_403}
_NO_INTERACTION: Responses = error(
    404,
    "No such interaction, or it belongs to another agent, user or `X-Interaction-Token`.",
    "No such interaction",
)

agent_router = APIRouter(
    prefix="/v1/interactions",
    tags=[TAG_AGENT_REGISTRY],
    dependencies=[Depends(AGENT_SECRET_BEARER), Depends(require_agent_secret)],
    responses={**AGENT_SECRET_RESPONSES, **_AGENT_CALLER_RESPONSES},
)
browser_router = APIRouter(
    prefix="/api/interactions",
    tags=[TAG_INTERACTIONS],
    responses=AUTH_RESPONSES,
    dependencies=[Depends(SESSION_COOKIE)],
)


def get_interaction_store(request: Request) -> InteractionStore:
    return InteractionStore(get_redis(request), getattr(request.app.state, "event_bus", None))


def _http(exc: InteractionError) -> HTTPException:
    return HTTPException(status_code=exc.status, detail=exc.detail)


# --------------------------------------------------------------------------- #
# Agent-facing
# --------------------------------------------------------------------------- #


class CreateInteractionRequest(BaseModel):
    """Body for ``POST /v1/interactions``."""

    model_config = ConfigDict(extra="ignore")

    kind: Literal["approval"] = Field(default="approval", description="What the agent asks for; only `approval`.")
    conversation_id: str = Field(min_length=1, description="The conversation of the turn the agent works for.")
    task_id: str = Field(
        min_length=1, description="The agent's A2A task; a task can have one pending interaction at a time."
    )
    skill: str = Field(default="", description="The skill the agent is running, shown on the card.")
    message: str = Field(description="The question for the user, in markdown; at most 16 KiB.")
    timeout_seconds: float = Field(
        default=900.0,
        description="How long the user has to answer. Clamped to between 1 s and the server maximum "
        "(`PROMETHEUS_INTERACTION_MAX_TIMEOUT_SECONDS`, default 3600).",
    )


class CreateInteractionResponse(BaseModel):
    """Returned by ``POST /v1/interactions``."""

    id: str = Field(description="The new interaction's id.")
    expires_at: str = Field(description="ISO 8601 UTC time the request expires unanswered.")
    agent_token: str = Field(
        description="Send as `X-Interaction-Token` to poll or cancel. Returned once; only its hash is stored."
    )


class InteractionAnswer(BaseModel):
    """Returned by the agent's poll and cancel."""

    state: InteractionState = Field(description="The interaction's state.")


_AGENT_TOKEN = Annotated[
    str,
    Header(alias="X-Interaction-Token", description="The `agent_token` that `POST /v1/interactions` returned."),
]
_INTERACTION_ID = Annotated[str, Path(description="The interaction's id, as create returned it.")]


@agent_router.post(
    "",
    summary="Ask the user a yes/no question",
    response_model=CreateInteractionResponse,
    responses={
        **_agent_401(
            f"{_CALLER_401} Also when `X-User-Token` is missing or isn't a valid identity token for this turn.",
            "Missing x-agent-name header",
            "Missing or invalid user identity token",
        ),
        **error(404, "The user in `X-User-Token` doesn't own `conversation_id`.", "No such conversation"),
        **error(409, "The task already has a pending interaction.", "this task already has a pending request"),
        **error(413, "`message` is over 16 KiB.", "message exceeds 16384 bytes"),
        **error(
            422,
            "`message` is empty, or `timeout_seconds` is NaN or infinite.",
            "message is empty",
            "timeout_seconds must be a finite number",
        ),
        **error(
            429,
            "The user already has the maximum number of pending interactions.",
            "user already has 20 pending requests",
        ),
    },
)
async def create_interaction(
    body: CreateInteractionRequest,
    user_token: Annotated[
        Optional[str],
        Header(alias="X-User-Token", description="The user identity JWT the agent received for this turn."),
    ] = None,
    caller: AgentCaller = Depends(require_agent_caller),
    store: InteractionStore = Depends(get_interaction_store),
    redis: RedisClient = Depends(get_redis),
) -> CreateInteractionResponse:
    """Record a question for the user of the current turn, who sees it as an Accept/Decline card.

    The user comes from `X-User-Token`, so an agent can only ask the user it works for.
    Poll `GET /v1/interactions/{interaction_id}/answer` with the returned `agent_token`
    for the answer. A request nobody answers becomes `expired` at `expires_at`.
    """
    user_id = await verify_user_token(user_token or "")
    if user_id is None:
        raise HTTPException(status_code=401, detail="Missing or invalid user identity token")
    if not await redis.sismember(f"user:convs:{user_id}", body.conversation_id):
        raise HTTPException(status_code=404, detail="No such conversation")
    try:
        created = await store.create(
            user_id=user_id,
            agent=caller.name,
            conversation_id=body.conversation_id,
            task_id=body.task_id,
            skill=body.skill,
            message=body.message,
            timeout_seconds=body.timeout_seconds,
        )
    except InteractionError as exc:
        raise _http(exc) from exc
    return CreateInteractionResponse(
        id=created.record.id, expires_at=created.record.expires_at, agent_token=created.agent_token
    )


@agent_router.get(
    "/{interaction_id}/answer",
    summary="Wait for the user's answer",
    response_model=InteractionAnswer,
    responses={204: {"description": "Still pending after `wait` seconds; poll again."}, **_NO_INTERACTION},
)
async def wait_for_answer(
    interaction_id: _INTERACTION_ID,
    wait: Annotated[
        float, Query(ge=0, le=MAX_WAIT_SECONDS, description="Seconds to hold the request open for an answer.")
    ] = 30.0,
    agent_token: _AGENT_TOKEN = "",
    caller: AgentCaller = Depends(require_agent_caller),
    store: InteractionStore = Depends(get_interaction_store),
) -> Response | InteractionAnswer:
    """Long-poll for the interaction to leave `pending`.

    Answers as soon as the user accepts or declines, the request expires or it is
    cancelled, with the final state. Answers 204 if it is still pending after `wait`
    seconds.
    """
    try:
        await store.get_for_agent(interaction_id, agent=caller.name, agent_token=agent_token)
        record = await store.wait(interaction_id, wait)
    except InteractionError as exc:
        raise _http(exc) from exc
    if record.state == "pending":
        return Response(status_code=204)
    return InteractionAnswer(state=record.state)


@agent_router.delete(
    "/{interaction_id}",
    summary="Withdraw a question",
    response_model=InteractionAnswer,
    responses=_NO_INTERACTION,
)
async def cancel_interaction(
    interaction_id: _INTERACTION_ID,
    agent_token: _AGENT_TOKEN = "",
    caller: AgentCaller = Depends(require_agent_caller),
    store: InteractionStore = Depends(get_interaction_store),
) -> InteractionAnswer:
    """Cancel a pending interaction, for example when the agent's task is cancelled.

    Returns the final state. If the user answered first, that answer stands and is
    returned instead of `cancelled`.
    """
    try:
        await store.get_for_agent(interaction_id, agent=caller.name, agent_token=agent_token)
        record = (await store.resolve(interaction_id, "cancelled", "agent")).record
    except InteractionError as exc:
        raise _http(exc) from exc
    except NotPending as exc:
        record = exc.record
    return InteractionAnswer(state=record.state)


# --------------------------------------------------------------------------- #
# Browser-facing
# --------------------------------------------------------------------------- #


@browser_router.get("", summary="List the user's pending questions", response_model=list[Interaction])
async def list_interactions(
    state: Annotated[Literal["pending"], Query(description="Which interactions to list; only `pending`.")] = "pending",
    claims: TokenClaims = Depends(current_claims),
    store: InteractionStore = Depends(get_interaction_store),
) -> list[Interaction]:
    """The signed-in user's pending interactions across all conversations, oldest first.

    Expired requests are left out.
    """
    return await store.list_pending(claims.sub)


@browser_router.post(
    "/{interaction_id}",
    summary="Accept or decline a question",
    response_model=Interaction,
    responses={
        **error(404, "No such interaction, or it belongs to another user.", "No such interaction"),
        409: {
            "model": Interaction,
            "description": "The interaction already left `pending`; the body is the record with its final state.",
        },
    },
)
async def answer_interaction(
    interaction_id: Annotated[str, Path(description="The interaction's id.")],
    body: InteractionDecisionRequest,
    claims: TokenClaims = Depends(current_claims),
    store: InteractionStore = Depends(get_interaction_store),
) -> Interaction | JSONResponse:
    """Record the user's answer and wake the waiting agent.

    Answers 409 with the record when the request was already answered, expired or
    cancelled, so the card can show what happened.
    """
    try:
        return await store.answer(interaction_id, user_id=claims.sub, accept=body.decision == "accept")
    except InteractionError as exc:
        raise _http(exc) from exc
    except NotPending as exc:
        # The actual outcome, so the card can show it.
        return JSONResponse(status_code=409, content=exc.record.model_dump())
