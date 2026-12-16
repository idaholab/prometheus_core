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

"""POST /api/sessions tests — profile validation (remediation step 05, AU-8)."""

from fastapi.testclient import TestClient


def _authed(monkeypatch, *, sid: str = "sid-session") -> TestClient:
    from app import security
    from app.config import settings
    from app.main import app

    monkeypatch.setattr(settings, "jwt_secret", "test-secret", raising=False)
    monkeypatch.setattr(security.settings, "jwt_secret", "test-secret", raising=False)

    token = security.issue_token(security.User(identifier="alice"), sid=sid)
    client = TestClient(app)
    client.cookies.set(settings.cookie_name, token)
    return client


def test_create_session_defaults_to_beginner(monkeypatch):
    client = _authed(monkeypatch)
    resp = client.post("/api/sessions", json={})
    assert resp.status_code == 200
    body = resp.json()
    assert body["profile"] == "Beginner Chat"
    assert body["conversation_id"]


def test_shipped_config_sends_no_suggestions(monkeypatch):
    """The shipped config.yml sets no suggestion cards (PPLT-640)."""
    from app.config import CONFIG_PATH, read_config

    shipped = read_config(CONFIG_PATH)
    assert shipped["workflow-suggestions"] == []
    assert shipped["chat-suggestion-title"] == ""
    client = _authed(monkeypatch)
    body = client.post("/api/sessions", json={}).json()
    assert body["workflow_suggestions"] == []
    assert body["chat_suggestion_title"] == ""


def test_beginner_gets_a_deployments_suggestions(monkeypatch):
    """A deployment that sets workflow-suggestions still sends them to Beginner."""
    from app.config import settings

    monkeypatch.setattr(settings, "workflow_suggestions", ["Run a thermal analysis"])
    monkeypatch.setattr(settings, "chat_suggestion_title", "Try one")
    client = _authed(monkeypatch)
    body = client.post("/api/sessions", json={}).json()
    assert body["workflow_suggestions"] == ["Run a thermal analysis"]
    assert body["chat_suggestion_title"] == "Try one"


def test_create_session_accepts_valid_profile(monkeypatch):
    from app.config import settings

    monkeypatch.setattr(settings, "workflow_suggestions", ["Run a thermal analysis"])
    client = _authed(monkeypatch)
    resp = client.post("/api/sessions", json={"profile": "Advanced Chat"})
    assert resp.status_code == 200
    assert resp.json()["profile"] == "Advanced Chat"
    assert resp.json()["workflow_suggestions"] == []  # advanced: no suggestions


def test_create_session_rejects_unknown_profile(monkeypatch):
    client = _authed(monkeypatch)
    resp = client.post("/api/sessions", json={"profile": "Bogus Profile"})
    assert resp.status_code == 422


# --------------------------------------------------------------------------- #
# SessionStore atomicity — writes that used to be read-then-write across an await
# --------------------------------------------------------------------------- #


async def test_ensure_conversation_mints_one_id_under_concurrency(interleaving_redis):
    """Parallel first uploads/turns on a fresh sid must agree on one conversation id.

    ``interleaving_redis`` suspends before each command, so a read-then-write
    (``HGET``, then ``HSET`` when empty) would let every caller mint its own id.
    """
    import asyncio

    from app.sessions import SessionStore

    store = SessionStore(interleaving_redis)
    ids = await asyncio.gather(*(store.ensure_conversation("sid-new", f"cand-{i}") for i in range(8)))

    assert len(set(ids)) == 1
    assert (await store.get_or_create("sid-new")).conversation_id == ids[0]


async def test_ensure_conversation_keeps_an_existing_binding(session_store):
    await session_store.reset("sid-bound", "c1")
    assert await session_store.ensure_conversation("sid-bound", "c-other") == "c1"


async def test_guarded_write_is_skipped_after_a_rebind_on_another_worker(session_store, valkey_server):
    from fakeredis.aioredis import FakeRedis

    from app.sessions import SessionStore

    worker_b = SessionStore(FakeRedis(server=valkey_server, decode_responses=True))
    await session_store.reset("sid-g", "c1")
    await worker_b.reset("sid-g", "c2", artifacts=[{"artifact_id": "c2-art"}])

    assert await session_store.set_artifacts("sid-g", [{"artifact_id": "c1-art"}], conversation_id="c1") is False
    assert await session_store.await_task("sid-g", "t-c1", conversation_id="c1") is False
    assert await session_store.bump_needs_info("sid-g", conversation_id="c1") is None

    snapshot = await session_store.get_or_create("sid-g")
    assert snapshot.artifacts == [{"artifact_id": "c2-art"}]
    assert not snapshot.awaited_task_ids
    assert snapshot.consecutive_needs_info == 0


async def test_reset_with_a_lower_bind_seq_is_ignored(session_store):
    """A slow, superseded resume must not rebind the session after a newer one landed."""
    assert await session_store.reset("sid-seq", "B", bind_seq=20) is True
    assert await session_store.reset("sid-seq", "A", bind_seq=10) is False
    assert (await session_store.get_or_create("sid-seq")).conversation_id == "B"

    # Equal is not newer either; strictly greater wins.
    assert await session_store.reset("sid-seq", "A", bind_seq=20) is False
    assert await session_store.reset("sid-seq", "A", bind_seq=21) is True
    assert (await session_store.get_or_create("sid-seq")).conversation_id == "A"


async def test_reset_to_the_same_conversation_keeps_awaited_tasks(session_store):
    await session_store.reset("sid-same", "c1")
    await session_store.await_task("sid-same", "t1", conversation_id="c1")

    await session_store.reset("sid-same", "c1")
    assert await session_store.is_awaiting("sid-same", "t1")

    await session_store.reset("sid-same", "c2")
    assert not await session_store.is_awaiting("sid-same", "t1")


def test_create_session_honours_bind_seq_ordering(monkeypatch, session_store):
    client = _authed(monkeypatch, sid="sid-bind")
    first = client.post("/api/sessions", json={"bind_seq": 200})
    assert first.status_code == 200
    stale = client.post("/api/sessions", json={"bind_seq": 100})
    assert stale.status_code == 200

    import asyncio

    stored = asyncio.run(session_store.get_or_create("sid-bind"))
    assert stored.conversation_id == first.json()["conversation_id"]
