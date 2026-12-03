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

"""Client for the backend's agent-facing interaction API (``/v1/interactions``).

Used by :meth:`PrometheusAgent.request_user_approval`. The agent never touches
Valkey: the backend owns the record and the wait
(``platform/docs/design/user-approval.md``).

Every call sends ``Bearer <AGENT_SECRET>`` and ``X-Agent-Name``. Under Istio the
backend ignores the name and identifies the agent from its mTLS certificate.
Create also sends the turn's user identity JWT (``X-User-Token``). Poll and cancel
send the per-request ``X-Interaction-Token`` that create returned.
"""

from __future__ import annotations

import asyncio
import logging
import os
import time
from typing import Any, Dict, Literal, Optional

import httpx
from pydantic import BaseModel, ConfigDict, ValidationError

logger = logging.getLogger(__name__)

#: Seconds each long-poll asks the backend to hold the request open.
POLL_WAIT_SECONDS = 30.0
_RETRY_INITIAL = 1.0
_RETRY_MAX = 15.0
_MIN_POLL_GAP = 0.5


class ApprovalUnavailable(RuntimeError):
    """The backend refused or couldn't create the approval request.

    Raised instead of returning ``False``, so a misconfiguration (backend unreachable
    or wrong at ``REGISTRY_URL``, no user identity, wrong secret) fails loudly instead
    of silently skipping the gated step.
    """


class CreatedInteraction(BaseModel):
    """What ``POST /v1/interactions`` returns."""

    model_config = ConfigDict(frozen=True)

    id: str
    expires_at: str
    agent_token: str


class InteractionAnswer(BaseModel):
    """What the poll (``200``) and cancel return: the interaction's state."""

    state: Literal["pending", "accepted", "declined", "expired", "cancelled"]


class InteractionsClient:
    """Thin async client; one short-lived ``httpx.AsyncClient`` per call, like the registry client."""

    def __init__(
        self,
        base_url: str,
        *,
        agent_name: str,
        agent_secret: str,
        timeout: float = 15.0,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.agent_name = agent_name
        self.agent_secret = agent_secret
        self.timeout = timeout

    @classmethod
    def from_env(cls, base_url: str, *, agent_name: str) -> "InteractionsClient":
        return cls(base_url, agent_name=agent_name, agent_secret=os.getenv("AGENT_SECRET", ""))

    def _headers(self, **extra: str) -> Dict[str, str]:
        return {
            "Authorization": f"Bearer {self.agent_secret}",
            "X-Agent-Name": self.agent_name,
            **extra,
        }

    def _client(self, timeout: Optional[float] = None) -> httpx.AsyncClient:
        return httpx.AsyncClient(timeout=timeout or self.timeout)

    async def create(
        self,
        *,
        user_token: str,
        conversation_id: str,
        task_id: str,
        skill: str,
        message: str,
        timeout_seconds: float,
    ) -> CreatedInteraction:
        body = {
            "kind": "approval",
            "conversation_id": conversation_id,
            "task_id": task_id,
            "skill": skill,
            "message": message,
            "timeout_seconds": timeout_seconds,
        }
        try:
            async with self._client() as client:
                resp = await client.post(
                    f"{self.base_url}/v1/interactions",
                    json=body,
                    headers=self._headers(**{"X-User-Token": user_token}),
                )
        except httpx.HTTPError as exc:
            raise ApprovalUnavailable(f"backend unreachable: {exc}") from exc
        if resp.status_code != 200:
            raise ApprovalUnavailable(
                f"backend refused the approval request ({resp.status_code}): {_detail(resp)}"
            )
        try:
            return CreatedInteraction.model_validate_json(resp.content)
        except ValidationError as exc:
            raise ApprovalUnavailable(f"backend sent an unexpected create response: {exc}") from exc

    async def wait_for_answer(self, created: CreatedInteraction, *, deadline: float) -> str:
        """Long-poll until the request leaves ``pending``; return its final state.

        ``deadline`` is a ``time.monotonic()`` bound on the whole wait (the agent's own
        timeout). Connection errors and 5xx are retried with backoff until then, so a
        backend restart costs one retry. Past the deadline returns ``"expired"``; the
        backend applies expiry on its side independently. A ``200`` whose body
        breaks the contract raises :class:`pydantic.ValidationError`.
        """
        delay = _RETRY_INITIAL
        url = f"{self.base_url}/v1/interactions/{created.id}/answer"
        headers = self._headers(**{"X-Interaction-Token": created.agent_token})
        while (remaining := deadline - time.monotonic()) > 0:
            wait = min(POLL_WAIT_SECONDS, max(remaining, 0.0))
            try:
                async with self._client(timeout=wait + self.timeout) as client:
                    resp = await client.get(url, params={"wait": wait}, headers=headers)
            except httpx.HTTPError as exc:
                logger.warning(
                    "approval %s: poll failed (%s); retrying in %.0fs", created.id, exc, delay
                )
                await asyncio.sleep(min(delay, max(deadline - time.monotonic(), 0.0)))
                delay = min(delay * 2, _RETRY_MAX)
                continue
            if resp.status_code == 204:
                delay = _RETRY_INITIAL
                # The backend held the poll for ``wait`` seconds. If something in
                # between answers 204 at once, don't spin.
                await asyncio.sleep(_MIN_POLL_GAP)
                continue
            if resp.status_code == 200:
                return InteractionAnswer.model_validate_json(resp.content).state
            if resp.status_code >= 500:
                logger.warning(
                    "approval %s: backend %s; retrying in %.0fs",
                    created.id,
                    resp.status_code,
                    delay,
                )
                await asyncio.sleep(min(delay, max(deadline - time.monotonic(), 0.0)))
                delay = min(delay * 2, _RETRY_MAX)
                continue
            # 4xx: the record is gone or no longer ours. Nothing to wait for.
            logger.warning(
                "approval %s: poll refused (%s): %s", created.id, resp.status_code, _detail(resp)
            )
            return "cancelled"
        return "expired"

    async def cancel(self, created: CreatedInteraction) -> Optional[str]:
        """Best effort: tell the backend nobody is waiting any more.

        Returns the final state the backend reports, which is the user's answer if
        it landed first, or ``None`` if the cancel failed.
        """
        try:
            async with self._client() as client:
                resp = await client.delete(
                    f"{self.base_url}/v1/interactions/{created.id}",
                    headers=self._headers(**{"X-Interaction-Token": created.agent_token}),
                )
            resp.raise_for_status()
            return InteractionAnswer.model_validate_json(resp.content).state
        except Exception as exc:  # noqa: BLE001 - best effort
            logger.debug("approval %s: cancel failed: %s", created.id, exc)
            return None


def _detail(resp: httpx.Response) -> Any:
    try:
        return resp.json().get("detail", resp.text)
    except ValueError:
        return resp.text
