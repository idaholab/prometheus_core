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

"""Tests for timeseries queries over tabular file records (no network)."""

from __future__ import annotations

from types import SimpleNamespace

import pytest

from prometheus_api.storage_client import AsyncStorageClient, StorageClient
from prometheus_api.storage_client.exceptions import StorageClientError
from prometheus_api.storage_client.async_resources.timeseries import AsyncTimeseriesResource
from prometheus_api.storage_client.models.timeseries import TimeseriesResult
from prometheus_api.storage_client.resources.timeseries import TimeseriesResource


class Response:
    def __init__(self, payload):
        self._payload = payload

    def json(self):
        return self._payload


class SyncClient:
    def __init__(self, payload):
        self.config = SimpleNamespace(organization_id=1, project_id=2)
        self.calls = []
        self._payload = payload

    def _request(self, method, path, **kwargs):
        self.calls.append((method, path, kwargs))
        return Response(self._payload)


class AsyncClient(SyncClient):
    async def _request(self, method, path, **kwargs):
        self.calls.append((method, path, kwargs))
        return Response(self._payload)


# What olap/query returned on a real server: a bare {columns, data} object, with `{}` for
# a missing cell and a column that mixes numbers and `{}`
QUERY_RESPONSE = {
    "columns": ["Timestamp", "power"],
    "data": [["2026-08-20 23:10:26.444", 5.5], ["2026-08-20 23:10:28.344", {}], ["x", 0]],
}


async def run_both(payload, *args, **kwargs):
    """Run the same query through the sync and async resources; return both clients/results."""
    sync_client = SyncClient(payload)
    async_client = AsyncClient(payload)
    sync_result = TimeseriesResource(sync_client).query(*args, **kwargs)
    async_result = await AsyncTimeseriesResource(async_client).query(*args, **kwargs)
    return sync_client, async_client, sync_result, async_result


async def test_query_posts_to_olap_route_with_defaults_in_sync_and_async():
    """Covers REQ-003-12: a bare query sends the view name and an empty body."""
    sync_client, async_client, sync_result, async_result = await run_both(QUERY_RESPONSE, 123)

    assert sync_client.calls == async_client.calls
    method, path, kwargs = sync_client.calls[0]
    assert method == "POST"
    assert path == "/organizations/1/projects/2/records/123/olap/query"
    assert kwargs["params"] == {"viewName": "data"}
    assert kwargs["json"] == {}
    assert kwargs["headers"] == {"Content-Type": "application/json"}
    assert sync_result == async_result


async def test_query_sends_only_the_options_given_in_camel_case():
    """Covers REQ-003-12: provided options are sent with the server's camelCase names."""
    sync_client, async_client, _, _ = await run_both(
        QUERY_RESPONSE,
        7,
        view_name="check_view",
        sql_query='SELECT "a.b" FROM check_view',
        limit=10,
        row_stride=2,
        start_row=5,
        stop_row=50,
        columns=["Timestamp", "power"],
    )

    assert sync_client.calls == async_client.calls
    _, _, kwargs = sync_client.calls[0]
    assert kwargs["params"] == {"viewName": "check_view"}
    assert kwargs["json"] == {
        "query": 'SELECT "a.b" FROM check_view',
        "limit": 10,
        "rowStride": 2,
        "startRow": 5,
        "stopRow": 50,
        "columns": ["Timestamp", "power"],
    }


async def test_query_keeps_zero_and_empty_string_options():
    """Covers REQ-003-12: only ``None`` is dropped; a falsy value the caller chose is sent."""
    sync_client, async_client, _, _ = await run_both(
        QUERY_RESPONSE,
        7,
        sql_query="",
        limit=0,
        row_stride=0,
        start_row=0,
        stop_row=0,
        columns=[],
    )

    assert sync_client.calls == async_client.calls
    assert sync_client.calls[0][2]["json"] == {
        "query": "",
        "limit": 0,
        "rowStride": 0,
        "startRow": 0,
        "stopRow": 0,
        "columns": [],
    }


async def test_query_returns_rows_untouched_in_sync_and_async():
    """Covers REQ-003-12: cells are not coerced, so ``{}`` and mixed types survive."""
    _, _, sync_result, async_result = await run_both(QUERY_RESPONSE, 123)

    assert isinstance(sync_result, TimeseriesResult)
    assert sync_result.model_dump() == async_result.model_dump()
    assert sync_result.columns == ["Timestamp", "power"]
    assert sync_result.data == QUERY_RESPONSE["data"]
    assert sync_result.data[1][1] == {}


@pytest.mark.parametrize(
    "payload",
    [
        {"columns": ["n"], "data": []},
        {"columns": ["n"], "data": None},
        {"columns": None, "data": None},
        {},
    ],
)
async def test_query_treats_an_empty_window_as_an_empty_result(payload):
    """Covers REQ-003-12: a window past the end is an empty result, not an error."""
    _, _, sync_result, async_result = await run_both(payload, 123, start_row=10_000_000)

    assert sync_result.data == [] and async_result.data == []
    assert sync_result.model_dump() == async_result.model_dump()


def test_timeseries_upload_was_removed():
    """Covers REQ-003-12: the removed upload route has no replacement method."""
    assert not hasattr(TimeseriesResource, "upload")
    assert not hasattr(AsyncTimeseriesResource, "upload")


@pytest.mark.parametrize("payload", [None, [1, 2], "text"])
async def test_query_rejects_a_response_that_is_not_a_json_object(payload):
    """Covers REQ-003-12: a body that is not an object is an error, not an empty result."""
    with pytest.raises(StorageClientError, match="expected a JSON object"):
        TimeseriesResource(SyncClient(payload)).query(1)
    with pytest.raises(StorageClientError, match="expected a JSON object"):
        await AsyncTimeseriesResource(AsyncClient(payload)).query(1)


async def test_query_accepts_a_numeric_string_record_id():
    """Covers REQ-003-12: the record ID goes into the path as an integer."""
    sync_client, async_client, _, _ = await run_both(QUERY_RESPONSE, "123")

    assert sync_client.calls == async_client.calls
    assert sync_client.calls[0][1] == "/organizations/1/projects/2/records/123/olap/query"


@pytest.mark.parametrize("record_id", ["1/../../x", "abc", "1?viewName=x", None])
async def test_query_rejects_a_record_id_that_is_not_a_whole_number(record_id):
    """Covers REQ-003-12: a bad ID cannot change the request path; nothing is sent."""
    sync_client = SyncClient(QUERY_RESPONSE)
    async_client = AsyncClient(QUERY_RESPONSE)

    with pytest.raises((ValueError, TypeError)):
        TimeseriesResource(sync_client).query(record_id)
    with pytest.raises((ValueError, TypeError)):
        await AsyncTimeseriesResource(async_client).query(record_id)

    assert sync_client.calls == [] and async_client.calls == []


async def test_old_style_positional_query_is_rejected():
    """Covers REQ-003-12: the old ``query(data_source_id, sql_query)`` call fails loudly.

    ``sql_query`` used to be the second positional argument. Only ``record_id`` is positional now,
    so a stale call cannot send its SQL as the view name.
    """
    with pytest.raises(TypeError):
        TimeseriesResource(SyncClient(QUERY_RESPONSE)).query(456, "SELECT * FROM data")
    with pytest.raises(TypeError):
        await AsyncTimeseriesResource(AsyncClient(QUERY_RESPONSE)).query(456, "SELECT * FROM data")


def test_clients_still_expose_the_timeseries_handlers():
    """Covers REQ-001-08: the ``timeseries`` property still builds its handler."""
    config = SimpleNamespace(organization_id=1, project_id=2)
    sync_client = StorageClient.__new__(StorageClient)
    sync_client.config = config
    sync_client._timeseries = None
    async_client = AsyncStorageClient.__new__(AsyncStorageClient)
    async_client.config = config
    async_client._timeseries = None

    assert isinstance(sync_client.timeseries, TimeseriesResource)
    assert sync_client.timeseries is sync_client.timeseries
    assert isinstance(async_client.timeseries, AsyncTimeseriesResource)


class NotJsonResponse:
    def json(self):
        raise ValueError("not json")


async def test_non_json_body_raises_storage_client_error():
    """A body that is not JSON is a StorageClientError, in sync and async."""
    sync_client = SyncClient(None)
    sync_client._request = lambda *a, **k: NotJsonResponse()
    with pytest.raises(StorageClientError, match="not JSON"):
        TimeseriesResource(sync_client).query(1)

    async_client = AsyncClient(None)

    async def bad(*a, **k):
        return NotJsonResponse()

    async_client._request = bad
    with pytest.raises(StorageClientError, match="not JSON"):
        await AsyncTimeseriesResource(async_client).query(1)


def test_build_query_payload_keeps_the_old_body_shape():
    """The helper from before the migration still returns the same body."""
    from prometheus_api.storage_client.resources.timeseries import build_query_payload

    assert build_query_payload(None, 0, None, None, None, []) == {"limit": 0, "columns": []}
    assert build_query_payload("q", None, 2, 5, 50, ["a"]) == {
        "query": "q",
        "rowStride": 2,
        "startRow": 5,
        "stopRow": 50,
        "columns": ["a"],
    }
