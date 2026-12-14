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

"""GET /api/commands (app/routers/commands.py).

The client-agent is a fake installed on the router's ``_get_a2a_client`` seam; its
``list_commands()`` returns a canned ``GET /commands`` body or raises, so no live agent runs.
"""

from __future__ import annotations

from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient

from app.routers import commands as commands_mod

# Two rows as the client-agent's GET /commands lists them: a built-in command, then a
# workflow template's command.
TASKS_ROW = {
    "name": "tasks",
    "usage": "/tasks [id]",
    "description": "List the tasks of this conversation.",
    "kind": "builtin",
}
MESH_ROW = {
    "name": "mesh-review",
    "usage": "/mesh-review <file>",
    "description": "Run the mesh review workflow.",
    "kind": "workflow",
}


class _FakeA2AClient:
    """Stands in for ``A2AClient``: ``list_commands()`` returns ``payload`` or raises ``error``."""

    def __init__(self, payload: dict[str, Any] | None = None, error: Exception | None = None) -> None:
        self.payload = payload
        self.error = error

    async def list_commands(self) -> dict[str, Any]:
        if self.error is not None:
            raise self.error
        assert self.payload is not None
        return self.payload


def _install_fake(monkeypatch, fake: _FakeA2AClient) -> None:
    monkeypatch.setattr(commands_mod, "_get_a2a_client", lambda: fake)


def _authed_client(monkeypatch) -> TestClient:
    """Build a TestClient with a valid session cookie."""
    from app import security
    from app.config import settings
    from app.main import app

    monkeypatch.setattr(settings, "jwt_secret", "test-secret", raising=False)
    monkeypatch.setattr(security.settings, "jwt_secret", "test-secret", raising=False)

    token = security.issue_token(security.User(identifier="alice"), sid="sid-commands")
    client = TestClient(app)
    client.cookies.set(settings.cookie_name, token)
    return client


def test_api_commands_relays_client_agent(monkeypatch):
    _install_fake(monkeypatch, _FakeA2AClient(payload={"commands": [TASKS_ROW, MESH_ROW]}))
    client = _authed_client(monkeypatch)

    resp = client.get("/api/commands")

    assert resp.status_code == 200
    assert resp.json() == {"available": True, "commands": [TASKS_ROW, MESH_ROW]}


_COMMANDS_REQUEST = httpx.Request("GET", "http://client-agent:8000/commands")


@pytest.mark.parametrize(
    "fake",
    [
        _FakeA2AClient(error=httpx.ConnectError("connection refused", request=_COMMANDS_REQUEST)),
        _FakeA2AClient(
            error=httpx.HTTPStatusError(
                "502 Bad Gateway",
                request=_COMMANDS_REQUEST,
                response=httpx.Response(502, request=_COMMANDS_REQUEST),
            )
        ),
        _FakeA2AClient(payload={"commands": [{"name": 1}]}),
        _FakeA2AClient(error=httpx.ReadTimeout("timed out", request=_COMMANDS_REQUEST)),
        # A2AClient.list_commands raises this for a non-JSON or non-object body.
        _FakeA2AClient(error=ValueError("Command list response is not a JSON object")),
        _FakeA2AClient(payload={}),
    ],
    ids=["unreachable", "status-502", "malformed-row", "timeout", "non-object-body", "missing-commands"],
)
def test_api_commands_degrades(monkeypatch, fake):
    _install_fake(monkeypatch, fake)
    client = _authed_client(monkeypatch)

    resp = client.get("/api/commands")

    assert resp.status_code == 200
    assert resp.json() == {"available": False, "commands": []}


def test_api_commands_requires_session(monkeypatch):
    from app.main import app

    _install_fake(monkeypatch, _FakeA2AClient(payload={"commands": [TASKS_ROW]}))
    client = TestClient(app)

    resp = client.get("/api/commands")

    assert resp.status_code == 401
    assert resp.json()["detail"] == "Not authenticated"


def test_get_a2a_client_targets_the_configured_client_agent(monkeypatch):
    """The real seam builds its client from the settings the backend runs with."""
    monkeypatch.setattr(commands_mod.settings, "agent_url", "http://client-agent.test:8000/")
    monkeypatch.setattr(commands_mod.settings, "agent_secret", "relay-secret")

    client = commands_mod._get_a2a_client()

    assert client.agent_url == "http://client-agent.test:8000"
    assert client.agent_secret == "relay-secret"
