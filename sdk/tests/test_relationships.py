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

"""Tests for relationship parsing against DeepLynx edge responses."""

from __future__ import annotations

from types import SimpleNamespace

import httpx
import pytest

from prometheus_api.storage_client.async_resources.relationships import (
    AsyncRelationshipsResource,
)
from deeplynx_nexus_client.models import RelatedRecordsResponseDto

from prometheus_api.storage_client.exceptions import (
    APIError,
    ItemNotFoundError,
    StorageClientError,
)
from prometheus_api.storage_client.models.relationship import (
    Relationship,
    RelationshipCreate,
)
from prometheus_api.storage_client.resources.relationships import RelationshipsResource


# get/delete/list go through the generated Nexus client; create still uses the old transport


class Response(httpx.Response):
    """A real HTTP 200 response: the generated client parses status, headers and body."""

    def __init__(self, payload):
        super().__init__(200, json=payload)


class SyncClient:
    def __init__(self, payload):
        self.config = SimpleNamespace(
            organization_id=1, project_id=2, base_url="http://nexus.test/api/v1"
        )
        self.calls = []
        self._payload = payload
        # Types used by the parsing tests resolve from the cache, not the network.
        self._relationship_type_ids = {"probe": 3, "t": 3, "a": 4, "b": 5}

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


def edge_payload(**overrides):
    """An edge as the DeepLynx v1 API returns it: ``properties`` is a JSON string."""
    payload = {
        "id": 11,
        "originId": 58,
        "destinationId": 59,
        "relationshipId": None,
        "dataSourceId": 91,
        "projectId": 67,
        "organizationId": 1,
        "properties": '{"strength": "strong"}',
        "lastUpdatedAt": "2026-10-28T22:44:04.4340215Z",
        "isArchived": False,
    }
    payload.update(overrides)
    return payload


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ('{"strength": "strong"}', {"strength": "strong"}),
        ("{}", {}),
        ({"already": "a dict"}, {"already": "a dict"}),
        (None, {}),
        ("not json", {}),
        ("[1, 2]", {}),
    ],
)
def test_relationship_properties_accept_deeplynx_string_form(raw, expected):
    """Covers REQ-003-14: edge properties arrive as a JSON string or null."""
    relationship = Relationship(id=1, from_item_id=1, to_item_id=2, properties=raw)

    assert relationship.properties == expected


def test_relationship_create_still_requires_dict_properties():
    """The decoding applies to parsed responses, not to what callers send."""
    with pytest.raises(ValueError):
        RelationshipCreate(from_item_id=1, to_item_id=2, relationship_type="t", properties="{}")


async def test_create_parses_string_properties_in_sync_and_async():
    """Covers REQ-003-14: create must not fail on a stringified ``properties`` field."""
    request = RelationshipCreate(from_item_id=58, to_item_id=59, relationship_type="probe")

    sync = RelationshipsResource(SyncClient(edge_payload())).create(request)
    asynchronous = await AsyncRelationshipsResource(AsyncClient(edge_payload())).create(request)

    assert sync.model_dump() == asynchronous.model_dump()
    assert sync.id == 11
    assert (sync.from_item_id, sync.to_item_id) == (58, 59)
    assert sync.properties == {"strength": "strong"}
    assert sync.data_source_id == 91


async def test_get_parses_wrapped_and_string_properties_in_sync_and_async():
    """Covers REQ-003-10 and REQ-003-14: wrapped responses with string properties parse."""
    payload = {"value": edge_payload(properties="{}")}

    sync = RelationshipsResource(SyncClient(payload)).get(11)
    asynchronous = await AsyncRelationshipsResource(AsyncClient(payload)).get(11)

    assert sync.model_dump() == asynchronous.model_dump()
    assert sync.properties == {}


async def test_bulk_create_parses_string_properties_in_sync_and_async():
    """Covers REQ-003-14 for the bulk endpoint."""
    payload = [edge_payload(id=1), edge_payload(id=2, properties=None)]
    requests = [
        RelationshipCreate(from_item_id=58, to_item_id=59, relationship_type="a"),
        RelationshipCreate(from_item_id=59, to_item_id=58, relationship_type="b"),
    ]

    sync = RelationshipsResource(SyncClient(payload)).bulk_create(requests)
    asynchronous = await AsyncRelationshipsResource(AsyncClient(payload)).bulk_create(requests)

    assert [r.model_dump() for r in sync] == [r.model_dump() for r in asynchronous]
    assert [r.properties for r in sync] == [{"strength": "strong"}, {}]


async def test_item_relationship_listing_uses_the_record_edges_route_in_sync_and_async():
    """Covers REQ-003-09: the list route returns the related record and the relationship name."""
    payload = [
        {
            "relatedRecordName": "other",
            "relatedRecordId": 59,
            "relatedRecordProjectId": 67,
            "relationshipName": "linked",
        }
    ]
    sync_client, async_client = SyncClient(payload), AsyncClient(payload)

    sync = RelationshipsResource(sync_client).get_item_relationships(58, "outgoing")
    asynchronous = await AsyncRelationshipsResource(async_client).get_item_relationships(
        58, "outgoing"
    )

    assert [r.model_dump() for r in sync] == [r.model_dump() for r in asynchronous]
    assert sync_client.calls == async_client.calls
    method, path, kwargs = sync_client.calls[0]
    assert (method, path) == ("GET", "/organizations/1/projects/2/records/58/edges")
    assert kwargs["params"] == {"isOrigin": True, "page": 1, "pageSize": 100}
    assert (sync[0].from_item_id, sync[0].to_item_id) == (58, 59)
    assert sync[0].relationship_type == "linked"
    assert sync[0].properties == {}


class RoutedClient:
    """Fake DeepLynx with a project relationship-type table and an edge endpoint."""

    def __init__(self, types=None, create_error=None):
        self.config = SimpleNamespace(organization_id=1, project_id=2)
        self._relationship_type_ids = {}
        self.types = list(types or [])
        self.create_error = create_error
        self.calls = []

    def _get_data_source_id(self):
        return 7

    def _request(self, method, path, **kwargs):
        self.calls.append((method, path, kwargs))
        if path == "/projects/2/relationships" and method == "GET":
            return Response(list(self.types))
        if path == "/projects/2/relationships" and method == "POST":
            if self.create_error is not None:
                self.types.append({"id": 99, "name": kwargs["json"]["name"]})
                raise self.create_error
            created = {"id": 40 + len(self.types), "name": kwargs["json"]["name"]}
            self.types.append(created)
            return Response(created)
        body = kwargs.get("json")
        if path.endswith("/edges/bulk"):
            return Response([edge_payload(relationshipId=e.get("relationship_id")) for e in body])
        return Response(edge_payload(relationshipId=body.get("relationship_id")))

    def edge_bodies(self):
        return [kwargs["json"] for _, path, kwargs in self.calls if "/edges" in path]


class AsyncRoutedClient(RoutedClient):
    async def _get_data_source_id(self):
        return 7

    async def _request(self, method, path, **kwargs):
        return RoutedClient._request(self, method, path, **kwargs)


def _named(name="input_to", **kw):
    return RelationshipCreate(from_item_id=58, to_item_id=59, relationship_type=name, **kw)


async def test_create_sends_relationship_id_for_existing_type_in_sync_and_async():
    """Covers REQ-003-15: an edge's type is sent as the project relationship ID."""
    existing = [{"id": 5, "name": "input_to"}]
    sync = RoutedClient(types=existing)
    RelationshipsResource(sync).create(_named())
    asynchronous = AsyncRoutedClient(types=existing)
    await AsyncRelationshipsResource(asynchronous).create(_named())

    for client in (sync, asynchronous):
        body = client.edge_bodies()[0]
        assert body["relationship_id"] == 5
        assert "name" not in body
        assert not any(m == "POST" and p.endswith("/relationships") for m, p, _ in client.calls)


async def test_missing_type_is_created_once_and_cached():
    """Covers REQ-003-15: a missing type is created, then reused from the client cache."""
    client = AsyncRoutedClient()
    resource = AsyncRelationshipsResource(client)

    await resource.create(_named())
    await resource.create(_named())

    creates = [
        kw["json"] for m, p, kw in client.calls if m == "POST" and p.endswith("/relationships")
    ]
    assert creates == [{"name": "input_to", "description": "input_to"}]
    assert [b["relationship_id"] for b in client.edge_bodies()] == [40, 40]
    lookups = [p for m, p, _ in client.calls if m == "GET"]
    assert lookups == ["/projects/2/relationships"]


def test_type_created_concurrently_is_looked_up_instead_of_failing():
    """Covers REQ-003-15: losing the create race reuses the winner's type."""
    from prometheus_api.storage_client.exceptions import APIError

    client = RoutedClient(create_error=APIError("already exists", status_code=500))

    RelationshipsResource(client).create(_named())

    assert client.edge_bodies()[0]["relationship_id"] == 99


async def test_async_type_created_concurrently_is_looked_up_instead_of_failing():
    """Covers REQ-003-15 for the async client: losing the create race reuses the type."""
    from prometheus_api.storage_client.exceptions import APIError

    client = AsyncRoutedClient(create_error=APIError("already exists", status_code=500))

    await AsyncRelationshipsResource(client).create(_named())

    assert client.edge_bodies()[0]["relationship_id"] == 99


async def test_async_type_create_failure_propagates_when_type_still_missing():
    from prometheus_api.storage_client.exceptions import APIError

    class Failing(AsyncRoutedClient):
        async def _request(self, method, path, **kwargs):
            if method == "POST" and path.endswith("/relationships"):
                raise APIError("boom", status_code=500)
            return RoutedClient._request(self, method, path, **kwargs)

    with pytest.raises(APIError):
        await AsyncRelationshipsResource(Failing()).create(_named())


def test_type_create_failure_propagates_when_type_still_missing():
    from prometheus_api.storage_client.exceptions import APIError

    class Failing(RoutedClient):
        def _request(self, method, path, **kwargs):
            if method == "POST" and path.endswith("/relationships"):
                raise APIError("boom", status_code=500)
            return super()._request(method, path, **kwargs)

    with pytest.raises(APIError):
        RelationshipsResource(Failing()).create(_named())


def test_archived_type_is_not_reused():
    client = RoutedClient(types=[{"id": 5, "name": "input_to", "isArchived": True}])

    RelationshipsResource(client).create(_named())

    assert client.edge_bodies()[0]["relationship_id"] == 41


async def test_bulk_create_resolves_each_type_in_sync_and_async():
    """Covers REQ-003-15 for the bulk endpoint."""
    rels = [_named("input_to"), _named("generated"), _named("input_to")]
    sync = RoutedClient()
    RelationshipsResource(sync).bulk_create(rels)
    asy = AsyncRoutedClient()
    await AsyncRelationshipsResource(asy).bulk_create(rels)

    for client in (sync, asy):
        ids = [e["relationship_id"] for e in client.edge_bodies()[0]]
        assert ids == [40, 41, 40]


def test_untyped_edge_sends_no_relationship_id():
    client = RoutedClient()

    RelationshipsResource(client).create(_named(""))

    assert "relationship_id" not in client.edge_bodies()[0]
    assert not [c for c in client.calls if c[1].endswith("/relationships")]


def test_listed_edges_read_relationship_name():
    """Covers REQ-003-15: names come back from the record-edges listing."""
    listing = [{"relatedRecordId": 59, "relationshipName": "generated", "relationshipId": 3}]

    (edge,) = RelationshipsResource(SyncClient(listing)).get_item_relationships(58, "outgoing")

    assert edge.relationship_type == "generated"
    assert (edge.from_item_id, edge.to_item_id) == (58, 59)


async def test_find_edge_returns_the_edge_in_sync_and_async():
    """Covers REQ-003-16: an edge is looked up by its ordered pair."""
    sync_client = SyncClient(edge_payload())
    found = RelationshipsResource(sync_client).find_edge(58, 59)
    async_client = AsyncClient(edge_payload())
    found_async = await AsyncRelationshipsResource(async_client).find_edge(58, 59)

    for edge, client in ((found, sync_client), (found_async, async_client)):
        assert (edge.from_item_id, edge.to_item_id) == (58, 59)
        method, path, kwargs = client.calls[-1]
        assert (method, path) == ("GET", "/organizations/1/projects/2/edges/by-relationship")
        assert kwargs["params"] == {"originId": 58, "destinationId": 59}


async def test_find_edge_returns_none_when_deeplynx_has_no_such_edge():
    """Covers REQ-003-16: DeepLynx answers a missing edge with an error, not an empty body."""
    from prometheus_api.storage_client.exceptions import APIError

    class Missing(SyncClient):
        def _request(self, method, path, **kwargs):
            raise APIError("Edge not found", status_code=500)

    class AsyncMissing(AsyncClient):
        async def _request(self, method, path, **kwargs):
            raise APIError("Edge not found", status_code=500)

    assert RelationshipsResource(Missing(None)).find_edge(1, 2) is None
    assert await AsyncRelationshipsResource(AsyncMissing(None)).find_edge(1, 2) is None


async def test_find_edge_unwraps_a_value_envelope_in_sync_and_async():
    """Covers REQ-003-16 for endpoints that wrap the edge in ``value``."""
    payload = {"value": edge_payload()}

    edge = RelationshipsResource(SyncClient(payload)).find_edge(58, 59)
    edge_async = await AsyncRelationshipsResource(AsyncClient(payload)).find_edge(58, 59)

    assert edge.model_dump() == edge_async.model_dump()
    assert (edge.from_item_id, edge.to_item_id) == (58, 59)


async def test_item_relationship_listing_maps_incoming_and_combines_both_directions():
    """Covers REQ-003-09: incoming puts the item last; no direction concatenates both."""
    payload = [{"relatedRecordId": 59, "relationshipName": "linked"}]

    incoming = RelationshipsResource(SyncClient(payload)).get_item_relationships(58, "incoming")
    both_client = SyncClient(payload)
    both = RelationshipsResource(both_client).get_item_relationships(58)
    both_async_client = AsyncClient(payload)
    both_async = await AsyncRelationshipsResource(both_async_client).get_item_relationships(58)

    assert (incoming[0].from_item_id, incoming[0].to_item_id) == (59, 58)
    assert [c[2]["params"]["isOrigin"] for c in both_client.calls] == [True, False]
    assert both_client.calls == both_async_client.calls
    assert [(r.from_item_id, r.to_item_id) for r in both] == [(58, 59), (59, 58)]
    assert [r.model_dump() for r in both] == [r.model_dump() for r in both_async]


async def test_get_and_delete_use_edge_routes_in_sync_and_async():
    """Covers REQ-003-08: get and delete address /edges/{id} through the generated client."""
    sync_client, async_client = SyncClient(edge_payload()), AsyncClient(edge_payload())

    RelationshipsResource(sync_client).get(11)
    RelationshipsResource(sync_client).delete(11)
    await AsyncRelationshipsResource(async_client).get(11)
    await AsyncRelationshipsResource(async_client).delete(11)

    assert sync_client.calls == async_client.calls
    assert [c[:2] for c in sync_client.calls] == [
        ("GET", "/organizations/1/projects/2/edges/11"),
        ("DELETE", "/organizations/1/projects/2/edges/11"),
    ]


def test_get_without_node_ids_raises_value_error():
    """Covers REQ-003-10: an edge with no origin/destination is rejected, not half-built."""
    client = SyncClient(edge_payload(originId=None, destinationId=None))

    with pytest.raises(ValueError, match="missing required node ID"):
        RelationshipsResource(client).get(11)


GRAPH = {
    "nodes": [
        {"id": 249, "label": "a", "type": "root", "classId": None, "className": None},
        {"id": 250, "label": "b", "type": "node", "classId": 3, "className": "Sensor"},
    ],
    "links": [
        {
            "edgeId": 67,
            "relationshipId": 36,
            "relationshipName": "depends_on",
            "source": 249,
            "target": 250,
        }
    ],
}


async def test_item_graph_returns_the_server_graph_in_sync_and_async():
    """Covers REQ-003-11: the graph route is called with the depth and the graph is unchanged."""
    sync_client, async_client = SyncClient(GRAPH), AsyncClient(GRAPH)

    sync = RelationshipsResource(sync_client).get_item_graph(249, depth=2)
    asynchronous = await AsyncRelationshipsResource(async_client).get_item_graph(249, depth=2)

    assert sync == asynchronous == GRAPH
    assert sync_client.calls == async_client.calls
    method, path, kwargs = sync_client.calls[0]
    assert (method, path) == ("GET", "/organizations/1/projects/2/records/249/graph")
    assert kwargs["params"] == {"depth": 2}


@pytest.mark.parametrize(
    ("payload", "expected"),
    [
        ({}, {}),
        ({"nodes": None, "links": None}, {"nodes": None, "links": None}),
        (
            {"nodes": [], "links": [], "extra": {"k": 1}},
            {"nodes": [], "links": [], "extra": {"k": 1}},
        ),
        ([1, 2], {"result": [1, 2]}),
        ("text", {"result": "text"}),
    ],
)
def test_item_graph_handles_empty_null_and_non_object_bodies(payload, expected):
    """Covers REQ-003-11: an empty graph is a dict, and a non-object body is wrapped."""
    assert RelationshipsResource(SyncClient(payload)).get_item_graph(1) == expected


class EmptyAnswerClient(SyncClient):
    """Answers every request with HTTP 204, which the generated client does not parse."""

    def _request(self, method, path, **kwargs):
        self.calls.append((method, path, kwargs))
        return httpx.Response(204)


class AsyncEmptyAnswerClient(EmptyAnswerClient):
    async def _get_data_source_id(self):
        return 7

    async def _request(self, method, path, **kwargs):
        return super()._request(method, path, **kwargs)


async def test_get_and_list_reject_an_answer_the_generated_client_cannot_parse():
    """Covers REQ-003-08: an unparsed answer to get or list is a StorageClientError."""
    sync = RelationshipsResource(EmptyAnswerClient(None))
    asynchronous = AsyncRelationshipsResource(AsyncEmptyAnswerClient(None))

    with pytest.raises(StorageClientError, match="HTTP 204"):
        sync.get(11)
    with pytest.raises(StorageClientError, match="HTTP 204"):
        await asynchronous.get(11)
    with pytest.raises(StorageClientError, match="list relationships"):
        sync.get_item_relationships(5, direction="outgoing")
    with pytest.raises(StorageClientError, match="list relationships"):
        await asynchronous.get_item_relationships(5, direction="outgoing")


@pytest.mark.parametrize("payload", [[1, 2], "text"])
async def test_async_item_graph_wraps_a_non_object_body(payload):
    """Covers REQ-003-11: the async graph wraps a body that is not a JSON object too."""
    result = await AsyncRelationshipsResource(AsyncClient(payload)).get_item_graph(1)

    assert result == {"result": payload}


def test_related_record_without_an_id_raises_value_error():
    """Covers REQ-003-09: a listed relationship must name the related record."""
    dto = RelatedRecordsResponseDto.from_dict({"relationshipName": "contains"})

    with pytest.raises(ValueError, match="relatedRecordId"):
        Relationship.from_related_record(dto, item_id=5, outgoing=True)


@pytest.mark.parametrize("direction", ["outgoin", "both", ""])
async def test_item_relationship_listing_rejects_an_unknown_direction(direction):
    sync = RelationshipsResource(SyncClient([]))
    asynchronous = AsyncRelationshipsResource(AsyncClient([]))
    with pytest.raises(ValueError, match="direction"):
        sync.get_item_relationships(1, direction)
    with pytest.raises(ValueError, match="direction"):
        await asynchronous.get_item_relationships(1, direction)


class NotJsonClient(SyncClient):
    """Answers HTTP 200 with a body that is not JSON."""

    def _request(self, method, path, **kwargs):
        self.calls.append((method, path, kwargs))
        return httpx.Response(200, content=b"<html>not json</html>")


class AsyncNotJsonClient(NotJsonClient):
    async def _get_data_source_id(self):
        return 7

    async def _request(self, method, path, **kwargs):
        return super()._request(method, path, **kwargs)


async def test_graph_with_a_body_that_is_not_json_is_a_storage_client_error():
    """Covers REQ-003-11: a non-JSON graph body is a StorageClientError, not a JSONDecodeError."""
    with pytest.raises(StorageClientError, match="not JSON"):
        RelationshipsResource(NotJsonClient(None)).get_item_graph(1)
    with pytest.raises(StorageClientError, match="not JSON"):
        await AsyncRelationshipsResource(AsyncNotJsonClient(None)).get_item_graph(1)


async def test_graph_refuses_a_non_relative_generated_url(monkeypatch):
    """The hand-built graph request is checked like every routed generated request."""
    from deeplynx_nexus_client.api.record import api_get_graph_data_for_record as op

    monkeypatch.setattr(
        op,
        "_get_kwargs",
        lambda *a, **k: {"method": "get", "url": "https://evil.test/graph", "params": {}},
    )
    client, async_client = SyncClient(GRAPH), AsyncClient(GRAPH)
    with pytest.raises(StorageClientError, match="non-relative"):
        RelationshipsResource(client).get_item_graph(1)
    with pytest.raises(StorageClientError, match="non-relative"):
        await AsyncRelationshipsResource(async_client).get_item_graph(1)
    assert client.calls == async_client.calls == []


async def test_ids_are_coerced_to_int_before_they_reach_a_path():
    """A string id with path characters is rejected instead of being put into the URL."""
    client, async_client = SyncClient(edge_payload()), AsyncClient(edge_payload())
    for bad in ("1/../x", "abc"):
        with pytest.raises(ValueError):
            RelationshipsResource(client).get(bad)
        with pytest.raises(ValueError):
            RelationshipsResource(client).delete(bad)
        with pytest.raises(ValueError):
            RelationshipsResource(client).get_item_graph(bad)
        with pytest.raises(ValueError):
            await AsyncRelationshipsResource(async_client).get(bad)
    assert client.calls == async_client.calls == []


class FailingClient(SyncClient):
    def __init__(self, error):
        super().__init__(None)
        self.error = error

    def _request(self, method, path, **kwargs):
        raise self.error


class AsyncFailingClient(FailingClient):
    async def _get_data_source_id(self):
        return 7

    async def _request(self, method, path, **kwargs):
        raise self.error


@pytest.mark.parametrize(
    "error", [ItemNotFoundError(item_id=11), APIError("Edge with id 11 not found", status_code=500)]
)
async def test_get_and_delete_let_the_client_error_through(error):
    """Covers REQ-003-08: error mapping stays in _request; get and delete do not swallow it."""
    sync, asynchronous = (
        RelationshipsResource(FailingClient(error)),
        AsyncRelationshipsResource(AsyncFailingClient(error)),
    )
    for call in (sync.get, sync.delete):
        with pytest.raises(type(error)):
            call(11)
    for acall in (asynchronous.get, asynchronous.delete):
        with pytest.raises(type(error)):
            await acall(11)
