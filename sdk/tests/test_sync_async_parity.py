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

"""Regression tests that keep sync and async resource behavior aligned."""

from __future__ import annotations

import json
import re
from types import SimpleNamespace

import httpx
import pytest

from prometheus_api.storage_client.async_resources.items import AsyncItemsResource
from prometheus_api.storage_client.async_resources.search import AsyncSearchResource
from prometheus_api.storage_client.async_resources.tags import AsyncTagsResource
from prometheus_api.storage_client.exceptions import StorageClientError
from prometheus_api.storage_client.models.item import ItemCreate, ItemUpdate
from prometheus_api.storage_client.resources.items import ItemsResource
from prometheus_api.storage_client.resources.search import SearchResource
from prometheus_api.storage_client.resources.tags import TagsResource


class Response(httpx.Response):
    """A real HTTP 200 response: the generated client parses status, headers and body."""

    def __init__(self, payload):
        super().__init__(
            200, content=json.dumps(payload).encode(), headers={"content-type": "application/json"}
        )


class SyncClient:
    def __init__(self, payload):
        self.config = SimpleNamespace(
            organization_id=1, project_id=2, base_url="http://nexus.test/api/v1"
        )
        self.calls = []
        self._payload = payload

    def _get_data_source_id(self):
        return 7

    def _request(self, method, path, **kwargs):
        self.calls.append((method, path, kwargs))
        return Response(self._payload)


class AsyncClient(SyncClient):
    async def _get_data_source_id(self):
        return 7

    async def _request(self, method, path, **kwargs):
        self.calls.append((method, path, kwargs))
        return Response(self._payload)


def item_payload(**overrides):
    payload = {
        "id": 123,
        "name": "Sample",
        "description": "A sample item",
        "properties": {"kind": "test"},
        "classId": 9,
        "originalId": "orig-1",
        "lastUpdatedAt": "2026-04-25T12:00:00Z",
        "tags": [],
        "dataSourceId": 7,
    }
    payload.update(overrides)
    return payload


async def test_item_create_payloads_match_between_sync_and_async():
    sync_client = SyncClient(item_payload())
    async_client = AsyncClient(item_payload())

    item = ItemCreate(
        name="Sample",
        description="A sample item",
        properties={"kind": "test"},
        class_id=9,
        original_id="orig-1",
    )

    ItemsResource(sync_client).create(item)
    await AsyncItemsResource(async_client).create(item)

    assert sync_client.calls == async_client.calls
    method, path, kwargs = sync_client.calls[0]
    assert method == "POST"
    assert path == "/organizations/1/projects/2/records"
    assert kwargs["json"] == {
        "name": "Sample",
        "description": "A sample item",
        "properties": {"kind": "test"},
        "original_id": "orig-1",
        "class_id": 9,
    }
    assert kwargs["params"] == {"dataSourceId": 7}
    assert kwargs["headers"] == {"Content-Type": "application/json"}


@pytest.mark.parametrize("description", [None, ""])
async def test_item_create_defaults_missing_description_to_name(description):
    """Covers REQ-002-02: DeepLynx rejects an empty description, so default to the item name."""
    sync_client = SyncClient(item_payload())
    async_client = AsyncClient(item_payload())
    item = ItemCreate(name="Sample", description=description)

    ItemsResource(sync_client).create(item)
    await AsyncItemsResource(async_client).create(item)

    sync_json = sync_client.calls[0][2]["json"]
    async_json = async_client.calls[0][2]["json"]
    assert sync_json["description"] == "Sample"
    assert async_json["description"] == "Sample"


@pytest.mark.parametrize("description", [None, ""])
async def test_item_bulk_create_defaults_missing_description_to_name(description):
    """Covers REQ-002-02 for the bulk endpoint, sync and async."""
    sync_client = SyncClient([item_payload(id=1), item_payload(id=2)])
    async_client = AsyncClient([item_payload(id=1), item_payload(id=2)])
    items = [
        ItemCreate(name="First", description=description),
        ItemCreate(name="Second", description="Kept as given"),
    ]

    ItemsResource(sync_client).bulk_create(items)
    await AsyncItemsResource(async_client).bulk_create(items)

    for client in (sync_client, async_client):
        payload = client.calls[0][2]["json"]
        assert [entry["description"] for entry in payload] == ["First", "Kept as given"]


def paginated_payload(items, **overrides):
    """A ``PaginatedResponse<RecordResponseDto>`` as DeepLynx returns it."""
    payload = {
        "items": items,
        "pageNumber": 1,
        "pageSize": 2,
        "totalCount": 3,
        "totalCountIsApproximate": False,
        "totalPages": 2,
        "hasPrevious": False,
        "hasNext": True,
    }
    payload.update(overrides)
    return payload


async def test_item_list_uses_paginated_route_and_server_paging_in_sync_and_async():
    """Covers REQ-002-05: list calls /records/paginated and trusts the server's paging."""
    payload = paginated_payload([item_payload(id=1), item_payload(id=2)])
    sync_client = SyncClient(payload)
    async_client = AsyncClient(payload)

    sync_page = ItemsResource(sync_client).list(page=1, page_size=2)
    async_page = await AsyncItemsResource(async_client).list(page=1, page_size=2)

    assert sync_client.calls == async_client.calls
    method, path, kwargs = sync_client.calls[0]
    assert method == "GET"
    assert path == "/organizations/1/projects/2/records/paginated"
    assert kwargs["params"] == {"PageNumber": 1, "PageSize": 2}
    assert sync_page.model_dump() == async_page.model_dump()
    assert [item.id for item in sync_page.items] == [1, 2]
    assert sync_page.page_info.total_count == 3
    assert sync_page.page_info.has_next is True
    assert sync_page.page_info.has_previous is False


@pytest.mark.parametrize(
    "filters", [{"properties.status": "active"}, {"created_at": {"$gt": "2024"}}, {"nonsense": 1}]
)
async def test_item_list_rejects_filters_the_server_would_ignore(filters):
    """Covers REQ-002-05: an unsupported filter raises instead of returning unfiltered items."""
    sync_client = SyncClient(paginated_payload([]))
    async_client = AsyncClient(paginated_payload([]))

    bad_key = next(iter(filters))
    # The message names the bad key, the filters to use instead, and the next step.
    match = (
        rf"Unsupported item filter\(s\) {re.escape(bad_key)}\. Use only these filters: "
        r"dataSourceId, fileType, hideArchived, isInsightEligible\. .*search\.advanced_query"
    )

    with pytest.raises(ValueError, match=match):
        ItemsResource(sync_client).list(filters=filters)
    with pytest.raises(ValueError, match=match):
        await AsyncItemsResource(async_client).list(filters=filters)
    with pytest.raises(ValueError, match=match):
        list(ItemsResource(sync_client).iter_all(filters=filters))

    assert sync_client.calls == [] and async_client.calls == []


@pytest.mark.parametrize("page_size", [0, -1, 501, 1000])
async def test_item_list_rejects_a_page_size_the_server_would_refuse(page_size):
    """Covers REQ-002-05: a page size outside 1-500 raises before any request is sent."""
    sync_client = SyncClient(paginated_payload([]))
    async_client = AsyncClient(paginated_payload([]))
    message = "page_size must be between 1 and 500"

    with pytest.raises(ValueError, match=message):
        ItemsResource(sync_client).list(page_size=page_size)
    with pytest.raises(ValueError, match=message):
        await AsyncItemsResource(async_client).list(page_size=page_size)
    with pytest.raises(ValueError, match=message):
        list(ItemsResource(sync_client).iter_all(page_size=page_size))
    with pytest.raises(ValueError, match=message):
        [i async for i in AsyncItemsResource(async_client).iter_all(page_size=page_size)]

    assert sync_client.calls == [] and async_client.calls == []


@pytest.mark.parametrize("page_size", [1, 500])
async def test_item_list_accepts_the_page_size_limits(page_size):
    """Covers REQ-002-05: 1 and 500 are the smallest and largest page sizes sent unchanged."""
    payload = paginated_payload([], totalCount=0, hasNext=False)
    sync_client = SyncClient(payload)
    async_client = AsyncClient(payload)

    ItemsResource(sync_client).list(page_size=page_size)
    await AsyncItemsResource(async_client).list(page_size=page_size)

    assert sync_client.calls[0][2]["params"]["PageSize"] == page_size
    assert async_client.calls[0][2]["params"]["PageSize"] == page_size


async def test_item_list_passes_filters_through_in_sync_and_async():
    """Covers REQ-002-05: extra filters are sent alongside the paging parameters."""
    payload = paginated_payload([], totalCount=0, hasNext=False)
    sync_client = SyncClient(payload)
    async_client = AsyncClient(payload)

    ItemsResource(sync_client).list(page=2, page_size=5, filters={"fileType": "csv"})
    await AsyncItemsResource(async_client).list(page=2, page_size=5, filters={"fileType": "csv"})

    assert sync_client.calls == async_client.calls
    assert sync_client.calls[0][2]["params"] == {
        "PageNumber": 2,
        "PageSize": 5,
        "fileType": "csv",
    }


@pytest.mark.parametrize("empty_items", [None, []])
async def test_item_list_treats_null_or_empty_items_as_empty_page(empty_items):
    """Covers REQ-002-05: the server returns ``items: null`` for an empty result."""
    payload = paginated_payload(empty_items, totalCount=0, hasNext=False, totalPages=0)

    sync_page = ItemsResource(SyncClient(payload)).list()
    async_page = await AsyncItemsResource(AsyncClient(payload)).list()

    assert sync_page.items == [] and async_page.items == []
    assert sync_page.page_info.total_count == 0
    assert sync_page.page_info.has_next is False


async def test_item_iter_all_follows_has_next_across_pages_in_sync_and_async():
    """Covers REQ-002-06: iteration stops when the server says there is no next page."""
    pages = {
        1: paginated_payload([item_payload(id=1), item_payload(id=2)], pageNumber=1),
        2: paginated_payload([item_payload(id=3)], pageNumber=2, hasNext=False, hasPrevious=True),
    }

    class PagedSync(SyncClient):
        def _request(self, method, path, **kwargs):
            self.calls.append((method, path, kwargs))
            return Response(pages[kwargs["params"]["PageNumber"]])

    class PagedAsync(AsyncClient):
        async def _request(self, method, path, **kwargs):
            self.calls.append((method, path, kwargs))
            return Response(pages[kwargs["params"]["PageNumber"]])

    sync_client = PagedSync(None)
    async_client = PagedAsync(None)

    sync_ids = [item.id for item in ItemsResource(sync_client).iter_all(page_size=2)]
    async_ids = [item.id async for item in AsyncItemsResource(async_client).iter_all(page_size=2)]

    assert sync_ids == async_ids == [1, 2, 3]
    assert len(sync_client.calls) == len(async_client.calls) == 2


def recent_page(items, *, page, has_next):
    """A ``PaginatedResponse<QueryRecordViewResponseDto>`` page for the recent-items route."""
    return {
        "items": items,
        "pageNumber": page,
        "pageSize": 2,
        "totalCount": 99,
        "totalCountIsApproximate": False,
        "totalPages": 50,
        "hasPrevious": page > 1,
        "hasNext": has_next,
    }


class PagedSearchSync(SyncClient):
    """Serves a canned page per ``PageNumber`` and records every request."""

    def __init__(self, pages):
        super().__init__(None)
        self._pages = pages

    def _request(self, method, path, **kwargs):
        self.calls.append((method, path, kwargs))
        return Response(self._pages[kwargs["params"]["PageNumber"]])


class PagedSearchAsync(AsyncClient):
    def __init__(self, pages):
        super().__init__(None)
        self._pages = pages

    async def _request(self, method, path, **kwargs):
        self.calls.append((method, path, kwargs))
        return Response(self._pages[kwargs["params"]["PageNumber"]])


async def test_search_recent_uses_sorted_paginated_query_route_in_sync_and_async():
    """Covers REQ-002-15: recent asks for the newest records, sorted by date, newest first."""
    pages = {1: recent_page([item_payload(id=9), item_payload(id=8)], page=1, has_next=False)}
    sync_client = PagedSearchSync(pages)
    async_client = PagedSearchAsync(pages)

    sync_items = SearchResource(sync_client).recent(limit=2)
    async_items = await AsyncSearchResource(async_client).recent(limit=2)

    assert sync_client.calls == async_client.calls
    method, path, kwargs = sync_client.calls[0]
    assert method == "GET"
    assert path == "/organizations/1/query/records/paginated"
    assert kwargs["params"] == {
        "projectIds": [2],
        "sortBy": 2,
        "PageNumber": 1,
        "PageSize": 2,
    }
    assert [item.id for item in sync_items] == [9, 8] == [item.id for item in async_items]


async def test_search_recent_pages_until_limit_and_truncates_in_sync_and_async(monkeypatch):
    """Covers REQ-002-15: recent follows hasNext and returns exactly ``limit`` items."""
    import prometheus_api.storage_client.paging as paging

    monkeypatch.setattr(paging, "MAX_PAGE_SIZE", 2)
    pages = {
        1: recent_page([item_payload(id=5), item_payload(id=4)], page=1, has_next=True),
        2: recent_page([item_payload(id=3), item_payload(id=2)], page=2, has_next=True),
        3: recent_page([item_payload(id=1)], page=3, has_next=False),
    }
    sync_client = PagedSearchSync(pages)
    async_client = PagedSearchAsync(pages)

    sync_items = SearchResource(sync_client).recent(limit=3)
    async_items = await AsyncSearchResource(async_client).recent(limit=3)

    assert [item.id for item in sync_items] == [5, 4, 3] == [item.id for item in async_items]
    assert [call[2]["params"]["PageNumber"] for call in sync_client.calls] == [1, 2]
    assert sync_client.calls == async_client.calls
    assert sync_client.calls[0][2]["params"]["PageSize"] == 2


async def test_search_recent_stops_when_server_has_no_next_page(monkeypatch):
    """Covers REQ-002-15: fewer records than ``limit`` is not an error and ends paging."""
    import prometheus_api.storage_client.paging as paging

    monkeypatch.setattr(paging, "MAX_PAGE_SIZE", 2)
    pages = {1: recent_page([item_payload(id=7)], page=1, has_next=False)}
    sync_client = PagedSearchSync(pages)
    async_client = PagedSearchAsync(pages)

    sync_items = SearchResource(sync_client).recent(limit=50)
    async_items = await AsyncSearchResource(async_client).recent(limit=50)

    assert [item.id for item in sync_items] == [7] == [item.id for item in async_items]
    assert len(sync_client.calls) == len(async_client.calls) == 1


async def test_search_recent_treats_null_items_as_empty_in_sync_and_async():
    """Covers REQ-002-15: the server returns ``items: null`` for an empty project."""
    pages = {1: recent_page(None, page=1, has_next=False)}

    sync_items = SearchResource(PagedSearchSync(pages)).recent()
    async_items = await AsyncSearchResource(PagedSearchAsync(pages)).recent()

    assert sync_items == [] and async_items == []


@pytest.mark.parametrize("limit", [0, -1])
async def test_search_recent_rejects_non_positive_limit_in_sync_and_async(limit):
    """Covers REQ-002-15: a limit below 1 is rejected before any request is made."""
    sync_client = PagedSearchSync({})
    async_client = PagedSearchAsync({})

    match = rf"limit must be 1 or greater for search\.recent, got {limit}"
    with pytest.raises(ValueError, match=match):
        SearchResource(sync_client).recent(limit=limit)
    with pytest.raises(ValueError, match=match):
        await AsyncSearchResource(async_client).recent(limit=limit)

    assert sync_client.calls == [] and async_client.calls == []


async def test_item_update_payloads_match_between_sync_and_async():
    sync_client = SyncClient(item_payload(name="Updated"))
    async_client = AsyncClient(item_payload(name="Updated"))

    update = ItemUpdate(
        name="Updated",
        description="Updated description",
        properties={"kind": "updated"},
        class_id=10,
        original_id="orig-2",
    )

    ItemsResource(sync_client).update(123, update)
    await AsyncItemsResource(async_client).update(123, update)

    assert sync_client.calls == async_client.calls
    assert sync_client.calls[0] == (
        "PUT",
        "/organizations/1/projects/2/records/123",
        {
            "json": {
                "name": "Updated",
                "description": "Updated description",
                "properties": {"kind": "updated"},
                "class_id": 10,
                "original_id": "orig-2",
            },
            "headers": {"Content-Type": "application/json"},
        },
    )


async def test_search_query_payloads_and_parsing_match_between_sync_and_async():
    response_payload = [
        item_payload(
            properties='{"kind": "search"}',
            tags='[{"id": 4, "name": "indexed"}]',
        )
    ]
    sync_client = SyncClient(response_payload)
    async_client = AsyncClient(response_payload)

    sync_result = SearchResource(sync_client).query("sample")
    async_result = await AsyncSearchResource(async_client).query("sample")

    assert sync_client.calls == async_client.calls
    assert sync_client.calls[0] == (
        "GET",
        "/organizations/1/query/records",
        {"params": {"userQuery": "sample", "projectIds": [2]}},
    )
    assert sync_result.items[0] == async_result.items[0]
    assert async_result.items[0].properties == {"kind": "search"}
    assert async_result.items[0].tags[0].name == "indexed"


async def test_advanced_query_payloads_and_parsing_match_between_sync_and_async():
    """Covers REQ-002-14 and BEH-002-04."""
    response_payload = {
        "items": [item_payload(properties='{"metadata": {"nexus": {"test_id": "abc"}}}')],
        "pageNumber": 2,
        "pageSize": 10,
        "totalCount": 11,
        "totalPages": 2,
        "hasPrevious": True,
        "hasNext": False,
    }
    sync_client = SyncClient(response_payload)
    async_client = AsyncClient(response_payload)
    filters = [
        {
            "filter": "properties",
            "operator": "KEY_VALUE",
            "json": '{"metadata": {"nexus": {"test_id": "abc"}}}',
        }
    ]

    sync_result = SearchResource(sync_client).advanced_query(
        filters=filters,
        project_ids=[2],
        text_search="sample",
        page=2,
        page_size=10,
    )
    async_result = await AsyncSearchResource(async_client).advanced_query(
        filters=filters,
        project_ids=[2],
        text_search="sample",
        page=2,
        page_size=10,
    )

    assert sync_client.calls == async_client.calls
    assert sync_client.calls[0] == (
        "POST",
        "/organizations/1/query/records/advanced/paginated",
        {
            "params": {
                "projects": [2],
                "PageNumber": 2,
                "PageSize": 10,
                "textSearch": "sample",
            },
            "json": filters,
        },
    )
    assert sync_result == async_result
    assert async_result.items[0].properties == {"metadata": {"nexus": {"test_id": "abc"}}}
    assert async_result.page_info.has_previous is True
    assert async_result.page_info.has_next is False


@pytest.mark.parametrize(
    ("page", "page_size", "message"),
    [
        (0, 25, "page must be 1 or greater"),
        (1, 0, "page_size must be between 1 and 500"),
        (1, 501, "page_size must be between 1 and 500"),
    ],
)
async def test_advanced_query_validation_matches_between_sync_and_async(page, page_size, message):
    """Covers REQ-002-14."""
    sync_resource = SearchResource(SyncClient({}))
    async_resource = AsyncSearchResource(AsyncClient({}))

    with pytest.raises(ValueError, match=message):
        sync_resource.advanced_query([], [2], page=page, page_size=page_size)
    with pytest.raises(ValueError, match=message):
        await async_resource.advanced_query([], [2], page=page, page_size=page_size)


class StuckServerError(AssertionError):
    """A paging loop kept asking a server that never ends the listing."""


def stuck_page(page, *, items):
    """An empty or repeating page that still claims there is a next one."""
    return recent_page(items, page=page, has_next=True)


class StuckSync(SyncClient):
    def _request(self, method, path, **kwargs):
        self.calls.append((method, path, kwargs))
        if len(self.calls) > 5:
            raise StuckServerError("paging did not stop")
        return Response(stuck_page(kwargs["params"]["PageNumber"], items=[]))


class StuckAsync(AsyncClient):
    async def _request(self, method, path, **kwargs):
        self.calls.append((method, path, kwargs))
        if len(self.calls) > 5:
            raise StuckServerError("paging did not stop")
        return Response(stuck_page(kwargs["params"]["PageNumber"], items=[]))


async def test_search_recent_stops_on_an_empty_page_that_claims_a_next_one():
    """Covers REQ-002-15: a server that keeps saying hasNext with no items cannot hang recent."""
    sync_client = StuckSync(None)
    async_client = StuckAsync(None)

    assert SearchResource(sync_client).recent(limit=50) == []
    assert await AsyncSearchResource(async_client).recent(limit=50) == []
    assert len(sync_client.calls) == len(async_client.calls) == 1


async def test_items_iter_all_stops_on_an_empty_page_that_claims_a_next_one():
    """Covers REQ-002-06: a server that keeps saying hasNext with no items cannot hang iter_all."""
    sync_client = StuckSync(None)
    async_client = StuckAsync(None)

    assert list(ItemsResource(sync_client).iter_all(page_size=2)) == []
    assert [i async for i in AsyncItemsResource(async_client).iter_all(page_size=2)] == []
    assert len(sync_client.calls) == len(async_client.calls) == 1


@pytest.mark.parametrize("body", [[], "<html>502 Bad Gateway</html>", None, 7])
async def test_paginated_routes_reject_a_body_that_is_not_a_json_object(body):
    """Covers REQ-002-16: a non-object body is a StorageClientError, not an AttributeError."""
    from prometheus_api.storage_client.exceptions import StorageClientError

    kind = type(body).__name__
    for route, call in [
        ("records/paginated", lambda c: ItemsResource(c).list()),
        ("records/paginated", lambda c: list(ItemsResource(c).iter_all())),
        ("query/records/paginated", lambda c: SearchResource(c).recent(limit=5)),
        ("query/records/paginated", lambda c: SearchResource(c).advanced_query([], [2])),
    ]:
        with pytest.raises(StorageClientError, match=f"Unexpected {route} response.*got {kind}"):
            call(SyncClient(body))

    async_client = AsyncClient(body)
    with pytest.raises(StorageClientError, match=f"Unexpected records/paginated response.*{kind}"):
        await AsyncItemsResource(async_client).list()
    with pytest.raises(StorageClientError, match=f"Unexpected records/paginated response.*{kind}"):
        [i async for i in AsyncItemsResource(async_client).iter_all()]
    with pytest.raises(StorageClientError, match=f"Unexpected query/records.*response.*{kind}"):
        await AsyncSearchResource(async_client).recent(limit=5)
    with pytest.raises(StorageClientError, match=f"Unexpected query/records.*response.*{kind}"):
        await AsyncSearchResource(async_client).advanced_query([], [2])


@pytest.mark.parametrize(
    "missing", ["pageNumber", "pageSize", "totalCount", "hasNext", "hasPrevious"]
)
async def test_paginated_routes_reject_a_body_that_lacks_a_paging_field(missing):
    """Covers REQ-002-17: a missing paging field is an error, not a silent one-page listing."""
    from prometheus_api.storage_client.exceptions import StorageClientError

    body = paginated_payload([item_payload(id=1)])
    del body[missing]
    match = f"Unexpected .*paginated response: missing {missing}"

    for call in (
        lambda c: ItemsResource(c).list(),
        lambda c: list(ItemsResource(c).iter_all()),
        lambda c: SearchResource(c).recent(limit=5),
        lambda c: SearchResource(c).advanced_query([], [2]),
    ):
        with pytest.raises(StorageClientError, match=match):
            call(SyncClient(body))

    async_client = AsyncClient(body)
    with pytest.raises(StorageClientError, match=match):
        await AsyncItemsResource(async_client).list()
    with pytest.raises(StorageClientError, match=match):
        [i async for i in AsyncItemsResource(async_client).iter_all()]
    with pytest.raises(StorageClientError, match=match):
        await AsyncSearchResource(async_client).recent(limit=5)
    with pytest.raises(StorageClientError, match=match):
        await AsyncSearchResource(async_client).advanced_query([], [2])


async def test_paginated_routes_accept_a_body_without_items():
    """Covers REQ-002-17: ``items`` may be absent or null, as for an empty project."""
    body = paginated_payload(None, hasNext=False, totalCount=0)
    del body["items"]

    assert ItemsResource(SyncClient(body)).list().items == []
    assert (await AsyncItemsResource(AsyncClient(body)).list()).items == []
    assert SearchResource(SyncClient(body)).recent(limit=5) == []


def _wire_clients(urls):
    """Real sync and async storage clients whose HTTP layer records the URLs they request."""
    import httpx

    from prometheus_api.storage_client import AsyncStorageClient, StorageClient
    from prometheus_api.storage_client.connection import ConnectionConfig

    def handler(request):
        urls.append(str(request.url))
        return httpx.Response(200, json=paginated_payload([], hasNext=False, totalCount=0))

    config = ConnectionConfig(
        base_url="http://deeplynx.test/api/v1",
        api_key="k",
        api_secret="s",
        organization_id=1,
        project_id=2,
    )
    sync = StorageClient(config)
    sync._http_client = httpx.Client(
        base_url=config.base_url, transport=httpx.MockTransport(handler)
    )
    sync._auth_handler = SimpleNamespace(get_headers=lambda: {})
    async_client = AsyncStorageClient(config)
    async_client._http_client = httpx.AsyncClient(
        base_url=config.base_url, transport=httpx.MockTransport(handler)
    )

    async def no_headers():
        return {}

    async_client._auth_handler = SimpleNamespace(get_headers=no_headers)
    return sync, async_client


async def test_recent_and_list_encode_their_query_strings_as_the_server_expects():
    """Covers REQ-002-05, REQ-002-15: the URL on the wire, not just the params dict.

    The project filter is a repeated key and booleans are lowercase; the dict the resources
    build would still look right if either encoding changed.
    """
    urls: list[str] = []
    sync, async_client = _wire_clients(urls)

    sync.search.recent(limit=3)
    sync.items.list(page=2, page_size=5, filters={"hideArchived": True, "isInsightEligible": False})
    await async_client.search.recent(limit=3)
    await async_client.items.list(
        page=2, page_size=5, filters={"hideArchived": True, "isInsightEligible": False}
    )

    recent = (
        "/organizations/1/query/records/paginated?projectIds=2&sortBy=2&PageNumber=1&PageSize=3"
    )
    listed = (
        "/organizations/1/projects/2/records/paginated"
        "?PageNumber=2&PageSize=5&hideArchived=true&isInsightEligible=false"
    )
    base = "http://deeplynx.test/api/v1"
    assert urls == [base + recent, base + listed, base + recent, base + listed]


async def test_item_get_and_delete_use_record_routes_in_sync_and_async():
    """Covers REQ-002-19: get and delete address the record route through the generated client."""
    sync_client = SyncClient(item_payload())
    async_client = AsyncClient(item_payload())

    sync_item = ItemsResource(sync_client).get(123)
    async_item = await AsyncItemsResource(async_client).get(123)
    ItemsResource(sync_client).delete(123)
    await AsyncItemsResource(async_client).delete(123)

    assert sync_item == async_item
    assert sync_item.id == 123 and sync_item.class_id == 9 and sync_item.data_source_id == 7
    assert sync_client.calls == async_client.calls
    assert sync_client.calls[0][:2] == ("GET", "/organizations/1/projects/2/records/123")
    assert sync_client.calls[1][:2] == ("DELETE", "/organizations/1/projects/2/records/123")


@pytest.mark.parametrize(
    ("overrides", "expected"),
    [
        ({"properties": '{"a": 1}'}, {"a": 1}),
        ({"properties": "not json"}, {}),
        ({"properties": "[1, 2]"}, {}),
        ({"properties": None}, {}),
    ],
)
def test_item_from_generated_decodes_json_string_properties(overrides, expected):
    """Covers REQ-002-18: Nexus sends properties as a JSON string; bad values become empty."""
    client = SyncClient(item_payload(**overrides))

    assert ItemsResource(client).get(123).properties == expected


def test_item_from_generated_tolerates_missing_and_null_fields():
    """Covers REQ-002-18: absent fields and a null classId become None/defaults, not errors."""
    client = SyncClient({"id": 5, "classId": None})

    item = ItemsResource(client).get(5)

    assert item.id == 5 and item.name == ""
    assert item.class_id is None and item.original_id is None
    assert item.tags == [] and item.properties == {}
    assert item.created_at == item.updated_at


def test_item_from_generated_keeps_class_name_and_tags():
    """Covers REQ-002-18: className (not a declared DTO field) and tags are preserved."""
    payload = item_payload(className="Sensor", tags=[{"id": 4, "name": "debug"}])
    del payload["lastUpdatedAt"]
    client = SyncClient(payload)

    item = ItemsResource(client).get(123)

    assert item.metatype_name == "Sensor"
    assert [(t.id, t.name) for t in item.tags] == [(4, "debug")]


async def test_item_list_and_bulk_create_accept_null_tags_in_sync_and_async():
    """Covers REQ-002-16: a record whose ``tags`` is null parses as an item with no tags."""
    page = paginated_payload([item_payload(id=1, tags=None)], hasNext=False)

    sync_page = ItemsResource(SyncClient(page)).list()
    async_page = await AsyncItemsResource(AsyncClient(page)).list()
    created = ItemsResource(SyncClient([item_payload(id=2)])).bulk_create([ItemCreate(name="A")])

    assert sync_page.items[0].tags == [] and async_page.items[0].tags == []
    assert [item.id for item in created] == [2]


@pytest.mark.parametrize(
    ("tags", "expected"),
    [
        ('[{"id": 4, "name": "debug"}]', [(4, "debug")]),
        ("not json", []),
        (None, []),
        ([{"id": 5, "name": "svg"}], [(5, "svg")]),
    ],
)
async def test_search_results_decode_json_string_tags_in_sync_and_async(tags, expected):
    """Covers REQ-002-16: search views send tags as a JSON string; bad values become no tags."""
    payload = paginated_payload([item_payload(id=1, tags=tags)], hasNext=False)

    sync_page = SearchResource(SyncClient(payload)).advanced_query([], [2])
    async_page = await AsyncSearchResource(AsyncClient(payload)).advanced_query([], [2])

    for page in (sync_page, async_page):
        assert [(t.id, t.name) for t in page.items[0].tags] == expected


@pytest.mark.parametrize("answer_kind", ["list", "records_object"])
async def test_search_query_accepts_a_list_or_a_records_object_in_sync_and_async(answer_kind):
    """Covers REQ-002-16: query answers a bare list or a ``records`` object (its total is unused)."""
    records = [item_payload(properties='{"kind": "search"}', tags="[]")]
    payload = records if answer_kind == "list" else {"records": records, "total": 5}

    sync_result = SearchResource(SyncClient(payload)).query("sample", page=1, page_size=2)
    async_result = await AsyncSearchResource(AsyncClient(payload)).query(
        "sample", page=1, page_size=2
    )

    assert sync_result == async_result
    assert [item.id for item in async_result.items] == [123]
    assert async_result.page_info.total_count == 1


PROJECT_TAGS = [{"id": 11, "name": "a"}, {"id": 12, "name": "b"}]
BY_TAGS_PATH = "/organizations/1/projects/2/records/by-tags"


def tagged(item_id, *tag_ids):
    return item_payload(
        id=item_id, tags=[{"id": tag_id, "name": str(tag_id)} for tag_id in tag_ids]
    )


class TagSearchClient(SyncClient):
    """Serves the project's tag list and the by-tags route, and records every request.

    ``answers`` maps the tag IDs a by-tags request carries to the records the route returns.
    """

    def __init__(self, answers, tags=PROJECT_TAGS):
        super().__init__(None)
        self.tags = TagsResource(self)
        self.search = SearchResource(self)
        self._answers = answers
        self._tag_list = tags

    def _answer(self, method, path, kwargs):
        self.calls.append((method, path, kwargs))
        if path == "/projects/2/tags":
            return Response(self._tag_list)
        assert path == BY_TAGS_PATH, path
        answer = self._answers[tuple(kwargs["params"]["tagIds"])]
        return answer if isinstance(answer, httpx.Response) else Response(answer)

    def _request(self, method, path, **kwargs):
        return self._answer(method, path, kwargs)


class AsyncTagSearchClient(TagSearchClient):
    def __init__(self, answers, tags=PROJECT_TAGS):
        super().__init__(answers, tags)
        self.tags = AsyncTagsResource(self)
        self.search = AsyncSearchResource(self)

    async def _request(self, method, path, **kwargs):
        return self._answer(method, path, kwargs)


async def by_tags_both_ways(answers, *args, tags=PROJECT_TAGS, **kwargs):
    """Run by_tags on the sync and async resources, check they agree, and return both runs."""
    sync_client = TagSearchClient(answers, tags)
    async_client = AsyncTagSearchClient(answers, tags)
    sync_result = sync_client.search.by_tags(*args, **kwargs)
    async_result = await async_client.search.by_tags(*args, **kwargs)
    assert sync_client.calls == async_client.calls
    assert sync_result == async_result
    return async_result, async_client.calls


def by_tags_requests(calls):
    return [call[2]["params"] for call in calls if call[1] == BY_TAGS_PATH]


async def test_search_by_tags_all_sends_one_request_with_every_tag_id():
    """Covers REQ-002-20: match_all asks the by-tags route once with every tag ID."""
    answers = {(11, 12): [tagged(5, 11, 12)]}

    result, calls = await by_tags_both_ways(answers, ["a", "b"], match_all=True)

    assert by_tags_requests(calls) == [{"tagIds": [11, 12], "hideArchived": True}]
    assert [item.id for item in result.items] == [5]
    assert [tag.name for tag in result.items[0].tags] == ["11", "12"]
    assert result.page_info.total_count == 1


async def test_search_by_tags_any_sends_one_request_per_tag_and_merges_by_id():
    """Covers REQ-002-20: any-tag search asks per tag, keeps a record once, and orders by ID."""
    answers = {(11,): [tagged(9, 11), tagged(5, 11, 12)], (12,): [tagged(5, 11, 12), tagged(7, 12)]}

    result, calls = await by_tags_both_ways(answers, ["a", "b", " ", "a"])

    assert by_tags_requests(calls) == [
        {"tagIds": [11], "hideArchived": True},
        {"tagIds": [12], "hideArchived": True},
    ]
    assert [item.id for item in result.items] == [5, 7, 9]
    assert result.page_info.total_count == 3


async def test_search_by_tags_cuts_pages_from_the_full_result():
    """Covers REQ-002-20: the route has no paging, so pages are cut from every match."""
    answers = {(11,): [tagged(i, 11) for i in (3, 1, 2)]}

    first, _ = await by_tags_both_ways(answers, ["a"], page=1, page_size=2)
    second, _ = await by_tags_both_ways(answers, ["a"], page=2, page_size=2)

    assert [item.id for item in first.items] == [1, 2]
    assert (first.page_info.has_next, first.page_info.has_previous) == (True, False)
    assert [item.id for item in second.items] == [3]
    assert (second.page_info.has_next, second.page_info.has_previous) == (False, True)
    assert second.page_info.total_count == 3


async def test_search_by_tags_skips_an_unknown_tag_unless_all_must_match():
    """Covers REQ-002-20: a name that is not a project tag matches nothing."""
    answers = {(11,): [tagged(5, 11)]}

    skipped, calls = await by_tags_both_ways(answers, ["a", "nope"])
    assert [item.id for item in skipped.items] == [5]
    assert by_tags_requests(calls) == [{"tagIds": [11], "hideArchived": True}]

    nothing, calls = await by_tags_both_ways(answers, ["a", "nope"], match_all=True)
    assert nothing.items == [] and nothing.page_info.total_count == 0
    assert by_tags_requests(calls) == []


@pytest.mark.parametrize("tags", [[], ["", "  "], ["nope"]])
@pytest.mark.parametrize("match_all", [False, True])
async def test_search_by_tags_never_asks_the_route_without_tag_ids(tags, match_all):
    """Covers REQ-002-20: a request with no tag IDs would return every record in the project."""
    result, calls = await by_tags_both_ways({}, tags, match_all=match_all)

    assert result.items == []
    assert by_tags_requests(calls) == []


@pytest.mark.parametrize("page, page_size", [(0, 10), (1, 0), (-1, 10)])
async def test_search_by_tags_rejects_a_page_or_size_below_one(page, page_size):
    """Covers REQ-002-20: page and page_size start at 1."""
    with pytest.raises(ValueError, match="1 or greater"):
        TagSearchClient({}).search.by_tags(["a"], page=page, page_size=page_size)
    with pytest.raises(ValueError, match="1 or greater"):
        await AsyncTagSearchClient({}).search.by_tags(["a"], page=page, page_size=page_size)


async def test_search_by_tags_answer_that_is_not_a_list_raises_storage_client_error():
    """Covers REQ-002-20: a by-tags answer the client cannot read as records is an error."""
    answers = {(11,): httpx.Response(204)}

    with pytest.raises(StorageClientError, match="tag search"):
        TagSearchClient(answers).search.by_tags(["a"])
    with pytest.raises(StorageClientError, match="tag search"):
        await AsyncTagSearchClient(answers).search.by_tags(["a"])
