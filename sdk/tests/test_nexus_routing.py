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

"""Tests for routing generated Nexus client calls through the storage client (no network)."""

from __future__ import annotations

from types import SimpleNamespace

import httpx
import pytest
from deeplynx_nexus_client.api.project_tag import api_get_all_tags_project

from prometheus_api.storage_client import AsyncStorageClient, ConnectionConfig, StorageClient
from prometheus_api.storage_client.async_resources.base import AsyncBaseResource
from prometheus_api.storage_client.exceptions import StorageClientError
from prometheus_api.storage_client.nexus_routing import generated_client
from prometheus_api.storage_client.resources.base import BaseResource


class RecordingOwner:
    def __init__(self):
        self.config = SimpleNamespace(base_url="http://nexus.test/api/v1")
        self.calls = []

    def _request(self, method, path, **kwargs):
        self.calls.append((method, path, kwargs))
        return httpx.Response(200, json=[{"id": 3, "name": "a"}])


class AsyncRecordingOwner(RecordingOwner):
    async def _request(self, method, path, **kwargs):
        return super()._request(method, path, **kwargs)


def test_generated_operation_is_sent_through_the_owners_request():
    """Covers REQ-001-13: generated calls reach ``_request`` so auth and errors stay in one place."""
    owner = RecordingOwner()

    result = api_get_all_tags_project.sync_detailed(5, client=generated_client(owner))

    assert owner.calls[0][0] == "GET"
    assert owner.calls[0][1] == "/projects/5/tags"
    assert result.parsed[0].name == "a"
    assert generated_client(owner) is generated_client(owner)


async def test_generated_async_operation_is_sent_through_the_owners_request():
    """Covers REQ-001-13: the async variant is routed through the async ``_request``."""
    owner = AsyncRecordingOwner()

    result = await api_get_all_tags_project.asyncio_detailed(
        5, client=generated_client(owner, asynchronous=True)
    )

    assert owner.calls[0][:2] == ("GET", "/projects/5/tags")
    assert result.parsed[0].id == 3


@pytest.mark.parametrize(
    "url",
    ["http://evil.test/projects/5", "https://evil.test/x", "//evil.test/x", "projects/5"],
)
def test_non_relative_urls_are_refused_before_reaching_request(url):
    """The routed client must not send the storage client's bearer token to another host."""
    owner = RecordingOwner()

    with pytest.raises(StorageClientError):
        generated_client(owner).get_httpx_client().request("GET", url)

    assert owner.calls == []


@pytest.mark.parametrize("url", ["http://evil.test/projects/5", "//evil.test/x"])
async def test_async_non_relative_urls_are_refused_before_reaching_request(url):
    owner = AsyncRecordingOwner()

    with pytest.raises(StorageClientError):
        await (
            generated_client(owner, asynchronous=True).get_async_httpx_client().request("GET", url)
        )

    assert owner.calls == []


def test_exiting_the_sync_client_closes_and_forgets_the_routed_client():
    client = StorageClient(
        ConnectionConfig(
            organization_id=1, project_id=2, jwt_token="t", base_url="http://nexus.test/api/v1"
        )
    )
    assert client._generated_client is None

    with client:
        routed = generated_client(client).get_httpx_client()
        assert client._generated_client is not None
        assert not routed.is_closed

    assert routed.is_closed
    assert client._generated_client is None


async def test_exiting_the_async_client_closes_and_forgets_the_routed_client():
    client = AsyncStorageClient(
        ConnectionConfig(
            organization_id=1, project_id=2, jwt_token="t", base_url="http://nexus.test/api/v1"
        )
    )
    assert client._generated_client is None

    async with client:
        routed = generated_client(client, asynchronous=True).get_async_httpx_client()
        assert not routed.is_closed

    assert routed.is_closed
    assert client._generated_client is None


def test_resource_generated_client_sends_through_the_owners_request():
    """Covers REQ-001-13: a resource's ``_generated()`` routes calls through its client."""
    owner = RecordingOwner()

    result = api_get_all_tags_project.sync_detailed(5, client=BaseResource(owner)._generated())

    assert [call[:2] for call in owner.calls] == [("GET", "/projects/5/tags")]
    assert result.parsed[0].name == "a"


async def test_async_resource_generated_client_sends_through_the_owners_request():
    """Covers REQ-001-13: an async resource's ``_generated()`` routes through the async client."""
    owner = AsyncRecordingOwner()

    result = await api_get_all_tags_project.asyncio_detailed(
        5, client=AsyncBaseResource(owner)._generated()
    )

    assert [call[:2] for call in owner.calls] == [("GET", "/projects/5/tags")]
    assert result.parsed[0].name == "a"
