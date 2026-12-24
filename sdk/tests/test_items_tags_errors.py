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

"""Tests for the item and tag paths that talk to several routes or reject odd answers (no network).

The fake serves a scripted list of responses in order, so each test names exactly which routes a
call makes and what the server answers to each.
"""

from __future__ import annotations

import json
from types import SimpleNamespace

import httpx
import pytest

from prometheus_api.storage_client.async_resources.items import AsyncItemsResource
from prometheus_api.storage_client.async_resources.tags import AsyncTagsResource
from prometheus_api.storage_client.exceptions import StorageClientError
from prometheus_api.storage_client.models.item import ItemCreate, record_from_raw
from prometheus_api.storage_client.resources.items import ItemsResource
from prometheus_api.storage_client.resources.tags import TagsResource


def ok(payload) -> httpx.Response:
    return httpx.Response(
        200, content=json.dumps(payload).encode(), headers={"content-type": "application/json"}
    )


def record(**overrides):
    payload = {"id": 123, "name": "Sample", "description": "d", "tags": [], "dataSourceId": 7}
    payload.update(overrides)
    return payload


class ScriptedClient:
    """Answers each request with the next scripted response and records the calls."""

    def __init__(self, responses):
        self.config = SimpleNamespace(
            organization_id=1, project_id=2, base_url="http://nexus.test/api/v1"
        )
        self.calls = []
        self._responses = list(responses)
        self.tags = TagsResource(self)
        self.items = ItemsResource(self)

    def _get_data_source_id(self):
        return 7

    def _request(self, method, path, **kwargs):
        self.calls.append((method, path))
        return self._responses.pop(0)


class AsyncScriptedClient(ScriptedClient):
    def __init__(self, responses):
        super().__init__(responses)
        self.tags = AsyncTagsResource(self)
        self.items = AsyncItemsResource(self)

    async def _get_data_source_id(self):
        return 7

    async def _request(self, method, path, **kwargs):
        return super()._request(method, path, **kwargs)


CREATE_WITH_TAG = [
    ok(record(id=5)),  # create the record
    ok([]),  # list project tags: "debug" is new
    ok({"id": 11, "name": "debug"}),  # create the tag
    ok(record(id=5)),  # attach the tag
    ok(record(id=5, tags=[{"id": 11, "name": "debug"}])),  # add_tags reads the record back
    ok(record(id=5, tags=[{"id": 11, "name": "debug"}])),  # create reads it back again
]
TAG_CALLS = [
    ("POST", "/organizations/1/projects/2/records"),
    ("GET", "/projects/2/tags"),
    ("POST", "/projects/2/tags"),
]


async def test_create_with_tags_attaches_them_and_returns_the_tagged_record():
    """Covers REQ-002-18: create with tags creates, tags the record, and returns the tagged record."""
    sync = ScriptedClient(CREATE_WITH_TAG)
    asynchronous = AsyncScriptedClient(CREATE_WITH_TAG)
    item = ItemCreate(name="Sample", description="d", tags=["debug"])

    sync_item = sync.items.create(item)
    async_item = await asynchronous.items.create(item)

    assert [t.name for t in sync_item.tags] == [t.name for t in async_item.tags] == ["debug"]
    assert sync.calls == asynchronous.calls
    assert sync.calls[:3] == TAG_CALLS
    assert sync.calls[3][0] == "POST" and "/records/5/" in sync.calls[3][1]
    assert sync.calls[4:] == [("GET", "/organizations/1/projects/2/records/5")] * 2


async def test_remove_tags_detaches_each_tag_then_reads_the_record_back():
    """Covers REQ-002-18: remove_tags resolves tag IDs, detaches each, and re-reads the record."""

    def script():
        return [
            ok([{"id": 11, "name": "debug"}]),  # list project tags
            ok(record()),  # detach
            ok(record()),  # read the record back
        ]

    sync, asynchronous = ScriptedClient(script()), AsyncScriptedClient(script())

    sync_item = sync.items.remove_tags(123, ["debug"])
    async_item = await asynchronous.items.remove_tags(123, ["debug"])

    assert sync_item.id == async_item.id == 123
    assert sync.calls == asynchronous.calls
    assert [c[0] for c in sync.calls] == ["GET", "DELETE", "GET"]
    assert "/records/123/" in sync.calls[1][1]


async def test_bulk_create_rejects_an_answer_that_is_not_a_list():
    """Covers REQ-002-19: a bulk create answer the client cannot parse as a list is an error."""
    sync = ScriptedClient([httpx.Response(204)])
    asynchronous = AsyncScriptedClient([httpx.Response(204)])
    items = [ItemCreate(name="A", description="d")]

    with pytest.raises(StorageClientError, match="bulk create"):
        sync.items.bulk_create(items)
    with pytest.raises(StorageClientError, match="bulk create"):
        await asynchronous.items.bulk_create(items)


async def test_item_answer_that_is_not_a_record_raises_storage_client_error():
    """Covers REQ-002-19: an empty answer to create is an error, not a half-built item."""
    sync = ScriptedClient([httpx.Response(204)])
    asynchronous = AsyncScriptedClient([httpx.Response(204)])
    item = ItemCreate(name="A", description="d")

    with pytest.raises(StorageClientError, match="create item"):
        sync.items.create(item)
    with pytest.raises(StorageClientError, match="create item"):
        await asynchronous.items.create(item)


async def test_tag_list_answer_that_is_not_a_list_raises_storage_client_error():
    """Covers REQ-002-18: a tag list the client cannot parse as a list is an error."""
    sync = ScriptedClient([httpx.Response(204)])
    asynchronous = AsyncScriptedClient([httpx.Response(204)])

    with pytest.raises(StorageClientError, match="tag list"):
        sync.tags.list()
    with pytest.raises(StorageClientError, match="tag list"):
        await asynchronous.tags.list()


async def test_tag_create_answer_that_is_not_a_tag_raises_storage_client_error():
    """Covers REQ-002-18: an empty answer to a tag create raises StorageClientError."""
    script = [ok([]), httpx.Response(204)]
    sync = ScriptedClient(list(script))
    asynchronous = AsyncScriptedClient(list(script))

    with pytest.raises(StorageClientError, match="tag create"):
        sync.tags.get_or_create("debug")
    with pytest.raises(StorageClientError, match="tag create"):
        await asynchronous.tags.get_or_create("debug")


@pytest.mark.parametrize(
    "extra",
    [
        {"description": None, "lastUpdatedAt": None},
        {"tags": None, "labels": None},
        {"lastUpdatedAt": "not a date"},
    ],
)
def test_item_list_record_with_null_or_odd_fields_still_parses(extra):
    """Covers REQ-002-18: one record with null fields or a bad timestamp parses, not fails the page."""
    from prometheus_api.storage_client.async_resources.items import AsyncItemsResource
    from prometheus_api.storage_client.resources.items import ItemsResource

    record = {"id": 1, "name": "n", "properties": "{}", **extra}
    for resource in (object.__new__(ItemsResource), object.__new__(AsyncItemsResource)):
        item = resource._parse_item(record)
        assert item.id == 1
        assert item.name == "n"


@pytest.mark.parametrize(
    "text",
    ["[" * 100_000 + "]" * 100_000, "[" + "1," * 600_000 + "1]", "{not json"],
)
def test_item_decodes_hostile_json_strings_as_empty(text):
    """Covers REQ-002-19: deeply nested, over-long or malformed JSON strings become empty."""
    from types import SimpleNamespace

    from prometheus_api.storage_client.models.item import Item

    item = Item.from_generated(SimpleNamespace(id=1, name="n", properties=text, tags=text))
    assert item.properties == {}
    assert item.tags == []


@pytest.mark.parametrize("bad", [{"tags": 5}, {"tags": "not a list"}])
def test_record_that_cannot_parse_and_has_no_timestamp_to_drop_still_raises(bad):
    """Covers REQ-002-18: only a bad ``lastUpdatedAt`` is dropped; other parse errors surface."""
    with pytest.raises((TypeError, ValueError)):
        record_from_raw({"id": 1, "name": "n", **bad})


def test_tag_with_an_unset_name_gets_an_empty_name_not_the_word_unset():
    """Covers REQ-002-18: an unset tag name is empty, not the string form of UNSET."""
    from deeplynx_nexus_client.models import TagResponseDto
    from deeplynx_nexus_client.types import UNSET

    from prometheus_api.storage_client.models.tag import TagModel

    tag = TagModel.from_generated(TagResponseDto(id=5, name=UNSET))
    assert (tag.id, tag.name) == (5, "")


async def test_record_answer_with_a_non_numeric_id_raises_storage_client_error():
    """Covers REQ-002-19: an id that is not a number is a StorageClientError, not a ValueError."""
    sync = ScriptedClient([ok(record(id="abc"))])
    asynchronous = AsyncScriptedClient([ok(record(id="abc"))])

    with pytest.raises(StorageClientError, match="usable id"):
        sync.items.get(123)
    with pytest.raises(StorageClientError, match="usable id"):
        await asynchronous.items.get(123)


@pytest.mark.parametrize("text", ["{not json", "[" * 100_000 + "]" * 100_000])
def test_malformed_json_string_is_logged_without_its_content(text, caplog):
    """Covers REQ-002-19: a malformed value becomes empty and is logged, without the content."""
    from prometheus_api.storage_client.models.item import Item

    secret = "SENTINEL-secret"
    with caplog.at_level("WARNING", logger="prometheus_api.storage_client.models.item"):
        item = Item.from_generated(
            SimpleNamespace(id=1, name="n", properties=text + secret, tags=None)
        )
    assert item.properties == {}
    assert "Ignoring" in caplog.text and "properties" in caplog.text
    assert secret not in caplog.text


async def test_blank_tag_names_are_rejected_or_skipped_in_sync_and_async():
    """Covers REQ-002-18: a blank tag name is an error to create, and is skipped when resolving."""
    tag_list = ok([{"id": 3, "name": "a"}])
    sync = ScriptedClient([tag_list])
    asynchronous = AsyncScriptedClient([tag_list])

    with pytest.raises(ValueError, match="non-empty"):
        sync.tags.create("   ")
    with pytest.raises(ValueError, match="non-empty"):
        await asynchronous.tags.create("   ")
    with pytest.raises(ValueError, match="non-empty"):
        sync.tags.get_or_create("")
    with pytest.raises(ValueError, match="non-empty"):
        await asynchronous.tags.get_or_create("")

    # Blank and repeated names are skipped, so the project's tags are listed once for "a".
    assert sync.tags.resolve_ids(["", " ", "a", "a"]) == [3]
    assert await asynchronous.tags.resolve_ids(["", " ", "a", "a"]) == [3]
    assert len(sync.calls) == 1 and len(asynchronous.calls) == 1


@pytest.mark.parametrize("method", ["add_tags", "remove_tags"])
async def test_changing_no_tags_just_reads_the_record_in_sync_and_async(method):
    """Covers REQ-002-18: with no tags to change, add_tags and remove_tags only get the record."""
    sync = ScriptedClient([ok(record())])
    asynchronous = AsyncScriptedClient([ok(record())])

    assert getattr(sync.items, method)(123, [" "]).id == 123
    assert (await getattr(asynchronous.items, method)(123, [" "])).id == 123
    assert [call[0] for call in sync.calls] == ["GET"]
    assert [call[0] for call in asynchronous.calls] == ["GET"]


async def test_resolving_a_tag_with_no_positive_id_raises_in_sync_and_async():
    """Covers REQ-002-18: a tag the server returns without a positive id cannot be attached."""
    tag_list = ok([{"id": 0, "name": "a"}])
    sync = ScriptedClient([tag_list])
    asynchronous = AsyncScriptedClient([tag_list])

    with pytest.raises(ValueError, match="valid positive id"):
        sync.tags.resolve_ids(["a"])
    with pytest.raises(ValueError, match="valid positive id"):
        await asynchronous.tags.resolve_ids(["a"])


@pytest.mark.parametrize(
    "properties, tags, expected_properties, expected_tag_names",
    [
        ('{"a": 1}', '[{"id": 1, "name": "x"}]', {"a": 1}, ["x"]),
        ({"a": 1}, [{"id": 1, "name": "x"}], {"a": 1}, ["x"]),
        (None, None, {}, []),
        ('"just a string"', '{"id": 1}', {}, []),
        ("[1, 2]", "42", {}, []),
        ("", "", {}, []),
    ],
)
def test_item_model_accepts_json_strings_decoded_values_and_nulls(
    properties, tags, expected_properties, expected_tag_names
):
    """Covers REQ-002-19: properties and tags may be JSON strings, decoded values or null."""
    from prometheus_api.storage_client.models.item import Item

    item = Item.from_generated(SimpleNamespace(id=1, name="n", properties=properties, tags=tags))
    assert item.properties == expected_properties
    assert [tag.name for tag in item.tags] == expected_tag_names


def test_tags_that_are_not_objects_are_skipped_not_made_into_empty_tags():
    """Covers REQ-002-19: a tags string whose entries are not tags gives no tag for them."""
    from prometheus_api.storage_client.models.item import Item

    tags = '[1, "x", null, [2], {"id": 3, "name": "ok"}]'
    item = Item.from_generated(SimpleNamespace(id=1, name="n", properties=None, tags=tags))
    assert [(tag.id, tag.name) for tag in item.tags] == [(3, "ok")]


def test_a_recursion_error_while_decoding_json_is_treated_as_malformed(monkeypatch, caplog):
    """Covers REQ-002-19: how deep json.loads can go depends on the Python build, so force it."""
    from prometheus_api.storage_client.models import item as item_module

    def too_deep(text):
        raise RecursionError("maximum recursion depth exceeded")

    monkeypatch.setattr(item_module.json, "loads", too_deep)
    with caplog.at_level("WARNING", logger="prometheus_api.storage_client.models.item"):
        item = item_module.Item.from_generated(
            SimpleNamespace(id=1, name="n", properties="{}", tags="[]")
        )

    assert item.properties == {} and item.tags == []
    assert "RecursionError" in caplog.text
