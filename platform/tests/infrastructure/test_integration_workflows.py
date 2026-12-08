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

"""Stack test: the backend serves the client-agent's workflow library through /api/workflows.

Talks to the already-running Compose stack through the backend's published host port
(``BACKEND_PORT`` in platform/.env). It never starts or stops a container, so it does not
use ``docker_compose_up`` or ``env_test_file``: with no stack running, those start one and
tear it down with its volumes.

The workflow tests only read. The workflow-input tests write: each one creates a session, a
conversation and its chat turns. Their fixture removes every Valkey key named with that
session's or that conversation's id, and that conversation's entry in its owner's index,
through Valkey's published host port (``REDIS_LOCAL_PORT``, ``REDIS_PASSWORD`` in .env).

The two workflow-input tests that send a chat turn need a stack with a local DeepLynx
(``LOCAL_DEEPLYNX=true``). Every agent request writes a DeepLynx execution record first, so
against the stub DeepLynx credentials of CI's ``platform: up`` job every chat turn ends in
``error``. Without a local DeepLynx they skip; the detail test sends no turn and always runs.
"""

import os
import time
from pathlib import Path
from typing import NoReturn

import httpx
import jwt
import pytest
import redis as redis_lib

from .test_integration_backend import _env, _session_cookie


pytestmark = pytest.mark.integration

LOCAL = "comprehensive_material_analysis"
# The library's own host: the client-agent drops its own card from discovery, so the
# workflows its card ships are `local`, not `agent_card`.
LIBRARY_HOST = "client-agent"
# The client-agent compiles agent-card workflows on its discovery refresh, every
# DISCOVERY_REFRESH_SECONDS (default 300, at least 30): a stack that just started lists
# them only after the first refresh. The client-agent publishes no host port, so the
# test cannot trigger a refresh; it polls the list for one interval plus a margin.
CARD_WORKFLOW_WAIT_S = 330
# The wire's FieldInputType (platform/backend/app/contract.py).
FIELD_INPUT_TYPES = {"text", "number", "email", "password", "date", "datetime", "textarea", "select", "checkbox"}
# The inputs the local template declares (workflows/comprehensive_material_analysis.yaml). Which of them is
# required moves with the cached agent cards, whose required paths the compiler adds, so no test fixes the split.
LOCAL_INPUT_IDS = (
    "material_id",
    "context.temperature_c",
    "context.pressure_mpa",
    "context.neutron_flux_n_cm2_s",
    "context.operating_hours",
)


def _unavailable(reason: str) -> NoReturn:
    """Fail under CI, which starts the stack before this suite, so a skip would hide a regression; else skip."""
    if os.environ.get("CI"):
        pytest.fail(reason)
    pytest.skip(reason)


@pytest.fixture
def stack(project_root: Path) -> tuple[str, dict[str, str], Path]:
    """The running stack's backend URL, its .env values and the .env path."""
    env_path = project_root / ".env"
    if not env_path.is_file():
        _unavailable(f"{env_path} does not exist: no stack was started from this checkout")
    env = _env(env_path)
    url = f"http://localhost:{env.get('BACKEND_PORT') or '8600'}"
    try:
        httpx.get(f"{url}/healthz", timeout=5, follow_redirects=True).raise_for_status()
    except httpx.HTTPError as exc:
        _unavailable(f"Backend stack does not answer at {url}: {type(exc).__name__}")
    for name in ("BACKEND_JWT_SECRET", "AGENT_SECRET"):
        if not env.get(name):
            _unavailable(f"{name} is not in the stack's .env")
    return url, env, env_path


def _cookies(env_path: Path) -> dict[str, str]:
    name, value = _session_cookie(env_path)
    return {name: value}


def _registered(url: str, env: dict[str, str]) -> list[dict]:
    resp = httpx.get(f"{url}/v1/agents", headers={"Authorization": f"Bearer {env['AGENT_SECRET']}"}, timeout=15)
    resp.raise_for_status()
    return resp.json()


def test_workflows_served_from_library_list(stack):
    """The list holds the local template with its approval flag and every workflow a registered card ships."""
    url, env, env_path = stack
    expected_from_cards = {
        workflow["id"]
        for entry in _registered(url, env)
        if entry["agent_name"] != LIBRARY_HOST
        for workflow in entry["agent_card_params"].get("workflows") or []
    }

    deadline = time.monotonic() + CARD_WORKFLOW_WAIT_S
    while True:
        resp = httpx.get(f"{url}/api/workflows", cookies=_cookies(env_path), timeout=30)
        listed = {row["workflow_id"] for row in resp.json().get("workflows", [])} if resp.status_code == 200 else set()
        if expected_from_cards <= listed or time.monotonic() >= deadline:
            break
        time.sleep(10)

    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["available"] is True, body
    rows = {row["workflow_id"]: row for row in body["workflows"]}
    assert LOCAL in rows, f"{LOCAL} missing from /api/workflows: {sorted(rows)}"
    assert rows[LOCAL]["source"] == "local"
    assert rows[LOCAL]["requires_approval"] is True
    assert all("graph" not in row and "graph_id" not in row for row in body["workflows"])
    missing = sorted(expected_from_cards - set(rows))
    assert missing == [], f"registered agent-card workflows not listed: {missing}"
    not_from_cards = sorted(wid for wid in expected_from_cards if rows[wid]["source"] != "agent_card")
    assert not_from_cards == [], f"agent-card workflows listed with another source: {not_from_cards}"
    ownerless = sorted(wid for wid, row in rows.items() if row["source"] == "agent_card" and not row["owner"])
    assert ownerless == [], f"agent-card workflows without an owner: {ownerless}"


def test_workflows_served_from_library_detail(stack):
    """The detail of the local template is a consistent graph that agrees with its list row."""
    url, env, env_path = stack
    cookies = _cookies(env_path)
    registered = {entry["agent_name"] for entry in _registered(url, env)}

    resp = httpx.get(f"{url}/api/workflows/{LOCAL}", cookies=cookies, timeout=30)

    assert resp.status_code == 200, resp.text
    detail = resp.json()
    assert detail["workflow_id"] == LOCAL
    assert detail["requires_approval"] is True
    assert set(detail["inputs"]) == {"required", "optional"}
    graph = detail["graph"]
    assert graph["workflow_id"] == LOCAL
    assert "graph_id" not in detail and "graph_id" not in graph
    nodes = {node["node_id"]: node for node in graph["nodes"]}
    assert nodes and len(nodes) == len(graph["nodes"]), "node ids must be present and unique"
    assert all("graph_id" not in item for item in [*graph["nodes"], *graph["edges"]])

    skill_agents = {node["agent_name"] for node in nodes.values() if node["kind"] == "skill" and node["agent_name"]}
    assert detail["agent_count"] == len(skill_agents)
    assert detail["checkpoint_count"] == sum(1 for node in nodes.values() if node["kind"] == "checkpoint")
    assert skill_agents <= registered, f"nodes name unregistered agents: {sorted(skill_agents - registered)}"

    assert [edge["edge_id"] for edge in graph["edges"]] == [f"{LOCAL}-e{n}" for n in range(1, len(graph["edges"]) + 1)]
    for edge in graph["edges"]:
        assert edge["from_node"] in nodes and edge["to_node"] in nodes, edge
        if edge["kind"] == "data":
            sources = {
                item["port"]: item["source"] for item in nodes[edge["to_node"]]["inputs"] if item["source"] is not None
            }
            assert edge["port"] in sources, edge
            assert sources[edge["port"]].startswith(f"step.{edge['from_node']}."), edge
        else:
            assert edge["kind"] == "order" and edge["port"] is None, edge

    listed = httpx.get(f"{url}/api/workflows", cookies=cookies, timeout=30).json()["workflows"]
    row = next(item for item in listed if item["workflow_id"] == LOCAL)
    assert {key: value for key, value in detail.items() if key not in ("inputs", "graph")} == row


def test_workflows_served_from_library_unknown_id_is_404(stack):
    url, _, env_path = stack

    resp = httpx.get(f"{url}/api/workflows/nope", cookies=_cookies(env_path), timeout=30)

    assert resp.status_code == 404, resp.text
    assert resp.json()["detail"] == "Workflow not found"


def test_workflows_served_from_library_refuses_a_request_without_a_session(stack):
    url, _, _ = stack
    for path in ("/api/workflows", f"/api/workflows/{LOCAL}"):
        resp = httpx.get(f"{url}{path}", timeout=15)

        assert resp.status_code == 401, f"{path}: {resp.status_code} {resp.text}"


def _input_fields(url: str, cookies: dict[str, str]) -> tuple[list[dict], list[dict]]:
    resp = httpx.get(f"{url}/api/workflows/{LOCAL}", cookies=cookies, timeout=30)
    assert resp.status_code == 200, resp.text
    inputs = resp.json()["inputs"]
    return inputs["required"], inputs["optional"]


def _value(field: dict):
    """The value the test sends for an input: the example the detail gives, else its default."""
    value = field["example"] if field["example"] is not None else field["default"]
    assert value is not None, f"{field['id']} has neither an example nor a default to send"
    return value


@pytest.fixture
def chat_cookies(stack):
    """Cookies of a fresh test session with its own conversation; its Valkey records are removed after the test."""
    url, env, env_path = stack
    if not env.get("REDIS_PASSWORD"):
        _unavailable("REDIS_PASSWORD is not in the stack's .env")
    valkey = redis_lib.Redis(
        host="localhost", port=int(env.get("REDIS_LOCAL_PORT") or "6379"), password=env["REDIS_PASSWORD"]
    )
    try:
        valkey.ping()
    except redis_lib.RedisError as exc:
        valkey.close()
        _unavailable(f"Valkey does not answer on its host port: {type(exc).__name__}")
    cookies = _cookies(env_path)
    # The cookie is this test's own token; its unique sid names the session's keys.
    sid = jwt.decode(next(iter(cookies.values())), options={"verify_signature": False})["sid"]
    conversation_id = None
    try:
        resp = httpx.post(f"{url}/api/sessions", cookies=cookies, timeout=30)
        assert resp.status_code == 200, resp.text
        conversation_id = resp.json()["conversation_id"]
        yield cookies
    finally:
        _remove_records(valkey, sid, conversation_id)
        valkey.close()


@pytest.fixture
def local_deeplynx(stack) -> None:
    """Skip unless the stack runs a local DeepLynx, which a chat turn needs for its execution record.

    LOCAL_DEEPLYNX is resolved as the Makefile resolves it: the .env line, else the environment
    (CI's ``platform: up deeplynx`` job sets it there and .env has no line), else false.
    """
    _, env, _ = stack
    if (env.get("LOCAL_DEEPLYNX") or os.environ.get("LOCAL_DEEPLYNX")) != "true":
        pytest.skip(
            "the stack runs no local DeepLynx (LOCAL_DEEPLYNX is not true): every agent request "
            "writes a DeepLynx execution record, so a chat turn ends in error"
        )


def _remove_records(valkey: redis_lib.Redis, sid: str, conversation_id: str | None) -> None:
    """Delete only what this test made: keys named with its unique sid or conversation id, and its index entry."""
    if conversation_id:
        owner = valkey.get(f"conv_owner:{conversation_id}")
        if owner is not None:
            valkey.srem(f"user:convs:{owner.decode()}", conversation_id)
    for unique in (sid, conversation_id):
        if unique:
            keys = list(valkey.scan_iter(match=f"*{unique}*", count=500))
            if keys:
                valkey.delete(*keys)


def _start(url: str, cookies: dict[str, str], workflow_inputs: dict) -> dict:
    resp = httpx.post(
        f"{url}/api/chat/messages",
        cookies=cookies,
        json={"query": "", "workflow_id": LOCAL, "workflow_inputs": workflow_inputs},
        timeout=180,
    )
    assert resp.status_code == 200, resp.text
    return resp.json()


def test_workflow_inputs_run_on_stack_detail_describes_fields(stack):
    """The detail of the local template gives each of its inputs once, as a labelled form field."""
    url, _, env_path = stack

    required, optional = _input_fields(url, _cookies(env_path))

    listed = [field["id"] for field in [*required, *optional]]
    assert {input_id: listed.count(input_id) for input_id in LOCAL_INPUT_IDS} == dict.fromkeys(LOCAL_INPUT_IDS, 1), (
        listed
    )
    for field in [*required, *optional]:
        assert isinstance(field["label"], str) and field["label"].strip(), field
        assert field["input_type"] in FIELD_INPUT_TYPES, field
    assert all(field["required"] is True for field in required), required
    assert all(field["required"] is False for field in optional), optional


def test_workflow_inputs_run_on_stack_with_every_required_input_asks_nothing(stack, local_deeplynx, chat_cookies):
    """A start that carries every input of the template asks for none of them; this template then waits for approval."""
    url, _, _ = stack
    required, optional = _input_fields(url, chat_cookies)
    fields = {field["id"]: field for field in [*required, *optional]}
    assert set(LOCAL_INPUT_IDS) <= set(fields), sorted(fields)

    body = _start(url, chat_cookies, {input_id: _value(fields[input_id]) for input_id in LOCAL_INPUT_IDS})

    assert not body.get("followup_questions"), body
    assert body["status"] == "plan_ready", body


def test_workflow_inputs_run_on_stack_with_one_input_asks_only_the_rest(stack, local_deeplynx, chat_cookies):
    """A start that carries only material_id asks for the other required inputs and nothing else."""
    url, _, _ = stack
    required, _ = _input_fields(url, chat_cookies)
    material = next(field for field in required if field["id"] == "material_id")

    body = _start(url, chat_cookies, {"material_id": _value(material)})

    assert body["status"] == "needs_info", body
    asked = [question["id"] for question in body["followup_questions"] or []]
    assert sorted(asked) == sorted(field["id"] for field in required if field["id"] != "material_id"), body
