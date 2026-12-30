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

"""Integration tests for storage client with real DeepLynx connection.

These tests require a .env file with valid credentials.
All test items are marked with _test_suite_marker property for safe cleanup.
"""

import filecmp
import fsspec
import pytest
import time
import uuid
from pathlib import Path
from datetime import datetime
from prometheus_api.storage_client import (
    ConnectionConfig,
    StorageClient,
    ItemCreate,
    ItemUpdate,
    RelationshipCreate,
)
from prometheus_api.storage_client.exceptions import ItemNotFoundError

# Test marker to identify test items for safe cleanup
TEST_MARKER = "storage-client-test-suite"
TEST_RUN_ID = f"test-{int(time.time())}"


@pytest.fixture(scope="module")
def config():
    """Load configuration from .env file."""
    env_path = Path(".env")
    if not env_path.exists():
        pytest.skip("No .env file found - skipping integration tests")

    return ConnectionConfig.from_env()


@pytest.fixture(scope="module")
def client(config):
    """Create a storage client for the test session."""
    with StorageClient(config) as client:
        yield client


@pytest.fixture(scope="module")
def test_items(client):
    """Create test items and clean them up after tests."""
    created_items = []

    # Create test items
    test_data = [
        {
            "name": "Test Item Alpha",
            "description": "First test item for integration testing",
            "properties": {
                "_test_suite_marker": TEST_MARKER,
                "_test_run_id": TEST_RUN_ID,
                "category": "alpha",
                "priority": 1,
                "status": "active",
            },
        },
        {
            "name": "Test Item Beta",
            "description": "Second test item for integration testing",
            "properties": {
                "_test_suite_marker": TEST_MARKER,
                "_test_run_id": TEST_RUN_ID,
                "category": "beta",
                "priority": 2,
                "status": "active",
            },
        },
        {
            "name": "Test Item Gamma",
            "description": "Third test item for integration testing",
            "properties": {
                "_test_suite_marker": TEST_MARKER,
                "_test_run_id": TEST_RUN_ID,
                "category": "gamma",
                "priority": 3,
                "status": "pending",
            },
        },
        {
            "name": "Test Item Delta",
            "description": "Fourth test item for integration testing",
            "properties": {
                "_test_suite_marker": TEST_MARKER,
                "_test_run_id": TEST_RUN_ID,
                "category": "delta",
                "priority": 1,
                "status": "completed",
            },
        },
        {
            "name": "Test Item Epsilon",
            "description": "Fifth test item for integration testing",
            "properties": {
                "_test_suite_marker": TEST_MARKER,
                "_test_run_id": TEST_RUN_ID,
                "category": "epsilon",
                "priority": 2,
                "status": "active",
            },
        },
    ]

    for item_data in test_data:
        item = client.items.create(ItemCreate(**item_data))
        created_items.append(item)
        print(f"Created test item: {item.id} - {item.name}")

    yield created_items

    # Cleanup: Delete all test items from this run
    print(f"\nCleaning up {len(created_items)} test items...")
    for item in created_items:
        try:
            client.items.delete(item.id)
            print(f"Deleted test item: {item.id}")
        except Exception as e:
            print(f"Warning: Failed to delete item {item.id}: {e}")


class TestAuthentication:
    """Test authentication functionality."""

    def test_connection_with_env(self, config):
        """Test that configuration loads from .env."""
        assert config.organization_id is not None
        assert config.project_id is not None
        assert config.api_key is not None
        assert config.api_secret is not None

    def test_client_connection(self, client):
        """Test that client can connect successfully."""
        # If we got here, the fixture worked
        assert client is not None
        assert client.config is not None

    def test_data_source_fetching(self, client):
        """Test that data source can be fetched."""
        ds_id = client._get_data_source_id()
        assert ds_id is not None
        assert isinstance(ds_id, int)
        assert ds_id > 0


class TestItemCreation:
    """Test item creation functionality."""

    def test_create_single_item(self, client):
        """Test creating a single item."""
        item = client.items.create(
            ItemCreate(
                name="Single Test Item",
                description="A single test item",
                properties={
                    "_test_suite_marker": TEST_MARKER,
                    "_test_run_id": TEST_RUN_ID,
                    "test": "single_create",
                },
            )
        )

        assert item.id is not None
        assert item.name == "Single Test Item"
        assert item.properties["test"] == "single_create"

        # Cleanup
        client.items.delete(item.id)

    def test_create_item_with_all_fields(self, client):
        """Test creating an item with all available fields."""
        item = client.items.create(
            ItemCreate(
                name="Complete Test Item",
                description="Item with all fields populated",
                properties={
                    "_test_suite_marker": TEST_MARKER,
                    "_test_run_id": TEST_RUN_ID,
                    "string_field": "test",
                    "number_field": 42,
                    "boolean_field": True,
                    "nested_field": {"key": "value"},
                },
                original_id=f"test-original-{int(time.time())}",
            )
        )

        assert item.id is not None
        assert item.name == "Complete Test Item"
        assert item.properties["number_field"] == 42
        assert item.properties["nested_field"]["key"] == "value"

        # Cleanup
        client.items.delete(item.id)

    def test_bulk_create_items(self, client):
        """Test creating multiple items in bulk."""
        items_to_create = [
            ItemCreate(
                name=f"Bulk Item {i}",
                description=f"Bulk test item number {i}",
                properties={
                    "_test_suite_marker": TEST_MARKER,
                    "_test_run_id": TEST_RUN_ID,
                    "bulk_index": i,
                },
            )
            for i in range(3)
        ]

        items = client.items.bulk_create(items_to_create)

        assert len(items) == 3
        for i, item in enumerate(items):
            assert item.id is not None
            assert f"Bulk Item {i}" in item.name

        # Cleanup
        for item in items:
            client.items.delete(item.id)


class TestItemRetrieval:
    """Test item retrieval functionality."""

    def test_get_item_by_id(self, client, test_items):
        """Test retrieving an item by ID."""
        original_item = test_items[0]
        retrieved_item = client.items.get(original_item.id)

        assert retrieved_item.id == original_item.id
        assert retrieved_item.name == original_item.name
        assert retrieved_item.properties["_test_suite_marker"] == TEST_MARKER

    def test_list_items(self, client, test_items):
        """Test that paging ``items.list`` covers every record exactly once.

        The order of records is the server's business, so this does not look for the test items
        on a particular page. It walks all pages and checks that the pages agree with the
        server's own ``total_count`` and paging flags.
        """
        page_size = 10
        first = client.items.list(page=1, page_size=page_size)

        assert first.page_info.page_number == 1
        assert first.page_info.page_size == page_size
        assert first.page_info.has_previous is False
        total = first.page_info.total_count
        page_count = max(1, -(-total // page_size))

        seen_ids = [item.id for item in first.items]
        for number in range(2, page_count + 1):
            page = client.items.list(page=number, page_size=page_size)
            assert page.page_info.page_number == number
            assert page.page_info.has_previous is True
            assert page.items, f"page {number} of {page_count} is empty"
            seen_ids.extend(item.id for item in page.items)

        # has_next must be true on every page but the last
        assert first.page_info.has_next is (page_count > 1)
        last = client.items.list(page=page_count, page_size=page_size)
        assert last.page_info.has_next is False

        # Every record exactly once, including the ones this run created. Another writer on a
        # shared server can make the count move during the walk; that is not a failure of paging
        # but would show here, so run this against a quiet project.
        assert len(seen_ids) == len(set(seen_ids)) == total
        assert {item.id for item in test_items} <= set(seen_ids)


class TestListFilters:
    """The paginated records route applies its own filters and ignores any other parameter."""

    def test_file_type_filter_is_applied(self, client, test_items):
        """Covers REQ-002-05: ``fileType`` narrows the list; other keys are rejected up front."""
        everything = client.items.list(page_size=50)
        assert everything.page_info.total_count >= len(test_items)

        # None of the test items is a csv file, so the filter must exclude them. Do not
        # compare counts with the unfiltered list: on an empty or csv-only project, or a
        # shared database that changes under the test, they need not differ.
        csv_only = client.items.list(page_size=50, filters={"fileType": "csv"})
        csv_ids = {item.id for item in csv_only.items}
        assert csv_ids.isdisjoint(item.id for item in test_items)

        with pytest.raises(ValueError, match="Unsupported item filter"):
            client.items.list(filters={"properties.status": "active"})


class TestPagination:
    """Test pagination functionality."""

    def test_pagination_page_info(self, client, test_items):
        """Test that page info is correct."""
        page = client.items.list(page=1, page_size=2)

        assert page.page_info.page_number == 1
        assert page.page_info.page_size == 2
        # Note: API may return more items than page_size, so we just check it's positive
        assert page.page_info.total_count > 0
        assert page.page_info.has_previous is False

    def test_pagination_multiple_pages(self, client, test_items):
        """Test retrieving multiple pages."""
        # Note: API pagination may work differently than expected
        # This test just verifies the pagination API works
        page1 = client.items.list(page=1, page_size=2)
        page2 = client.items.list(page=2, page_size=2)

        # Both should return items
        assert len(page1.items) > 0
        assert len(page2.items) > 0

    def test_iter_all(self, client, test_items):
        """Test automatic pagination with iter_all."""
        # Count items from this test run
        count = 0
        found_test_items = []

        for item in client.items.iter_all(page_size=2):
            if item.properties.get("_test_run_id") == TEST_RUN_ID:
                count += 1
                found_test_items.append(item)

            # Stop after finding all our test items
            if count >= len(test_items):
                break

        assert count == len(test_items)

        # Verify we found all test items
        found_ids = {item.id for item in found_test_items}
        test_ids = {item.id for item in test_items}
        assert found_ids == test_ids


class TestItemUpdate:
    """Test item update functionality."""

    def test_update_item_name(self, client, test_items):
        """Test updating an item's name."""
        item = test_items[0]
        new_name = f"{item.name} - Updated"

        updated = client.items.update(item.id, ItemUpdate(name=new_name))

        assert updated.id == item.id
        assert updated.name == new_name
        # No need to restore - items will be cleaned up by fixture

    def test_update_item_properties(self, client, test_items):
        """Test updating an item's properties."""
        item = test_items[1]  # Use a different item to avoid conflicts

        new_props = item.properties.copy()
        new_props["updated"] = True
        new_props["update_time"] = datetime.now().isoformat()

        updated = client.items.update(item.id, ItemUpdate(properties=new_props))

        assert updated.properties["updated"] is True
        assert "update_time" in updated.properties
        # No need to restore - items will be cleaned up by fixture


class TestSearch:
    """Test search functionality."""

    def test_search_returns_results(self, client, test_items):
        """Test that search returns results."""
        # Search for items from our test run
        # Note: Search functionality may vary by DeepLynx configuration
        # This test just verifies the search endpoint works
        try:
            results = client.search.query("Test Item", page=1, page_size=10)
        except ItemNotFoundError as e:
            # Only a 404 means the endpoint is absent (search not enabled/configured). Any other
            # error, or a failed assertion below, is a real failure and must not be skipped.
            pytest.skip(f"Search endpoint not available on this DeepLynx instance: {e}")
        assert results.items is not None
        assert results.page_info is not None

    def test_search_recent(self, client, test_items):
        """Covers REQ-002-15: recent returns the newest items first, capped at ``limit``."""
        recent = client.search.recent(limit=10)
        assert 0 < len(recent) <= 10

        # Our test items should be recent
        recent_ids = {item.id for item in recent}
        test_ids = {item.id for item in test_items}
        assert len(recent_ids & test_ids) > 0

    def test_search_recent_is_newest_first_and_capped(self, client):
        """Covers REQ-002-15: the order and the cap, with items made a second apart."""
        made = []
        try:
            for n in range(3):
                made.append(
                    client.items.create(
                        ItemCreate(
                            name=f"recent-order-{TEST_RUN_ID}-{n}",
                            description="Created to check the order of search.recent",
                            properties={"_test_suite_marker": TEST_MARKER, "n": n},
                        )
                    )
                )
                time.sleep(1.1)  # keep the update times apart so the order is not a tie

            newest_two = client.search.recent(limit=2)
            assert [item.id for item in newest_two] == [made[2].id, made[1].id]
            assert len(client.search.recent(limit=1)) == 1

            with pytest.raises(ValueError):
                client.search.recent(limit=0)
        finally:
            # Try every delete so one failure does not leave the rest behind, then fail the
            # test: leftover test data should not pass silently.
            failures = []
            for item in made:
                try:
                    client.items.delete(item.id)
                except Exception as exc:  # noqa: BLE001 - collected and re-raised below
                    failures.append((item.id, exc))
            if failures:
                raise AssertionError(f"Could not delete test items: {failures}")


# The SDK cannot delete a project tag, so the tag tests use these two fixed names and reuse them on
# every run instead of leaving a new tag behind each time.
TAG_A = "storage-client-test-tag-a"
TAG_B = "storage-client-test-tag-b"


@pytest.fixture
def make_item(client):
    """Create marked test items, and delete every one at teardown (even if the test failed)."""
    made = []

    def make(name, tags=None):
        item = client.items.create(
            ItemCreate(
                name=f"{name}-{TEST_RUN_ID}",
                description="Created to check tags",
                properties={"_test_suite_marker": TEST_MARKER, "_test_run_id": TEST_RUN_ID},
                tags=tags,
            )
        )
        made.append(item)
        return item

    yield make

    # Try every delete so one failure does not leave the rest behind, then fail the test:
    # leftover test data should not pass silently.
    failures = []
    for item in made:
        try:
            client.items.delete(item.id)
        except Exception as exc:  # noqa: BLE001 - collected and re-raised below
            failures.append((item.id, exc))
    if failures:
        raise AssertionError(f"Could not delete test items: {failures}")


def tag_names(item):
    return sorted(tag.name for tag in item.tags)


class TestTags:
    """Test project tags, tagging items, and searching by tag (REQ-002-18)."""

    def test_get_or_create_reuses_a_tag_and_lists_it(self, client):
        """Covers REQ-002-18: get_or_create returns the same tag twice, and list shows it."""
        first = client.tags.get_or_create(TAG_A)
        second = client.tags.get_or_create(TAG_A)

        assert first.id is not None and first.id > 0
        assert first.name == TAG_A
        assert second.id == first.id
        assert TAG_A in {tag.name for tag in client.tags.list()}
        assert client.tags.resolve_ids([TAG_A, " ", TAG_A]) == [first.id]

    def test_create_with_tags_returns_the_tagged_item(self, client, make_item):
        """Covers REQ-002-18: create with tags attaches them, and a later get shows them."""
        item = make_item("tagged-on-create", tags=[TAG_A, TAG_B])

        assert tag_names(item) == [TAG_A, TAG_B]
        assert tag_names(client.items.get(item.id)) == [TAG_A, TAG_B]

    def test_add_and_remove_tags_change_the_items_tags(self, client, make_item):
        """Covers REQ-002-18: add_tags and remove_tags attach and detach, one tag at a time."""
        item = make_item("tag-changes")
        assert item.tags == []

        assert tag_names(client.items.add_tags(item.id, [TAG_A])) == [TAG_A]
        assert tag_names(client.items.add_tags(item.id, [TAG_B])) == [TAG_A, TAG_B]
        assert tag_names(client.items.remove_tags(item.id, [TAG_A])) == [TAG_B]
        assert tag_names(client.items.get(item.id)) == [TAG_B]
        assert client.items.remove_tags(item.id, [TAG_B]).tags == []

    def test_changing_no_tags_returns_the_item_unchanged(self, client, make_item):
        """Covers REQ-002-18: add_tags and remove_tags with nothing to change just read the item."""
        item = make_item("no-tag-changes", tags=[TAG_A])

        assert tag_names(client.items.add_tags(item.id, [" "])) == [TAG_A]
        assert tag_names(client.items.remove_tags(item.id, [])) == [TAG_A]

    def test_search_by_tags_finds_the_tagged_items(self, client, make_item):
        """Covers REQ-002-20: by_tags finds items with any tag, and match_all needs every tag."""
        only_a = make_item("by-tags-only-a", tags=[TAG_A])
        both = make_item("by-tags-both", tags=[TAG_A, TAG_B])
        untagged = make_item("by-tags-untagged")

        any_tag = {item.id for item in client.search.by_tags([TAG_A]).items}
        both_tags = client.search.by_tags([TAG_A, TAG_B], match_all=True)
        either = {item.id for item in client.search.by_tags([TAG_B, TAG_A]).items}

        assert {only_a.id, both.id} <= any_tag
        assert untagged.id not in any_tag
        assert both.id in {item.id for item in both_tags.items}
        assert only_a.id not in {item.id for item in both_tags.items}
        assert {only_a.id, both.id} <= either
        assert [tag.name for tag in client.items.get(both.id).tags] == [TAG_A, TAG_B]

    def test_search_by_tags_with_nothing_to_match_is_empty_not_everything(self, client):
        """Covers REQ-002-20: no usable tag gives an empty page, not every record in the project."""
        unknown = f"storage-client-test-no-such-tag-{TEST_RUN_ID}"

        for tags in ([], ["  "], [unknown]):
            for match_all in (False, True):
                result = client.search.by_tags(tags, match_all=match_all)
                assert result.items == []
                assert result.page_info.total_count == 0
        assert client.search.by_tags([TAG_A, unknown], match_all=True).items == []
        assert unknown not in {tag.name for tag in client.tags.list()}  # a search creates no tag

    def test_search_by_tags_pages_are_cut_from_the_full_result(self, client, make_item):
        """Covers REQ-002-20: pages of by_tags do not overlap and together hold every match."""
        made = [make_item(f"by-tags-page-{n}", tags=[TAG_B]) for n in range(3)]
        everything = client.search.by_tags([TAG_B], page_size=500)
        assert {item.id for item in made} <= {item.id for item in everything.items}

        paged = []
        page = 1
        while True:
            result = client.search.by_tags([TAG_B], page=page, page_size=2)
            assert len(result.items) <= 2
            assert result.page_info.total_count == everything.page_info.total_count
            paged.extend(item.id for item in result.items)
            if not result.page_info.has_next:
                break
            page += 1
        assert paged == sorted(set(paged))
        assert paged == [item.id for item in everything.items]


class TestRelationships:
    """Test relationship functionality."""

    def test_create_relationship(self, client, test_items):
        """Test creating a relationship between items."""
        # Use items 0 and 1 for this test
        item1 = test_items[0]
        item2 = test_items[1]

        rel_id = None
        try:
            rel = client.relationships.create(
                RelationshipCreate(
                    from_item_id=item1.id,
                    to_item_id=item2.id,
                    relationship_type="test_relationship",
                    properties={"_test_suite_marker": TEST_MARKER, "_test_run_id": TEST_RUN_ID},
                )
            )
            rel_id = rel.id

            assert rel.id is not None
            assert rel.from_item_id == item1.id
            assert rel.to_item_id == item2.id

        except ItemNotFoundError as e:
            # Only a 404 means the edge endpoints are absent; anything else is a real failure
            pytest.skip(f"Relationships not available or configured: {e}")
        finally:
            # Always attempt cleanup
            if rel_id:
                try:
                    client.relationships.delete(rel_id)
                except Exception as cleanup_error:
                    print(f"Warning: Failed to cleanup relationship {rel_id}: {cleanup_error}")

    def test_get_item_relationships(self, client, test_items):
        """Test retrieving relationships for an item."""
        # Use items 2 and 3 for this test (different from test_create_relationship)
        # This avoids constraint violations from DeepLynx's unique edge constraint
        item1 = test_items[2]
        item2 = test_items[3]

        rel_id = None
        try:
            # Create a relationship
            rel = client.relationships.create(
                RelationshipCreate(
                    from_item_id=item1.id,
                    to_item_id=item2.id,
                    relationship_type="test_link",
                    properties={"_test_suite_marker": TEST_MARKER, "_test_run_id": TEST_RUN_ID},
                )
            )
            rel_id = rel.id

            # Get relationships for item1
            rels = client.relationships.get_item_relationships(item1.id)

            assert len(rels) > 0
            # Verify our relationship is in the list (by node IDs, not relationship ID)
            # Note: Simplified format doesn't return relationship IDs, so compare by endpoints
            found = any(r.from_item_id == item1.id and r.to_item_id == item2.id for r in rels)
            assert found, f"Created relationship {item1.id}→{item2.id} not found in results"

        except ItemNotFoundError as e:
            pytest.skip(f"Relationships not available: {e}")
        finally:
            # Always attempt cleanup
            if rel_id:
                try:
                    client.relationships.delete(rel_id)
                except Exception as cleanup_error:
                    print(f"Warning: Failed to cleanup relationship {rel_id}: {cleanup_error}")

    def test_listed_relationship_shape_and_get_by_id(self, client):
        """A listed relationship has the endpoints and name but id 0; get(id) has the properties."""
        items = [
            client.items.create(
                ItemCreate(
                    name=f"Shape probe {n}",
                    description="relationship shape",
                    properties={"_test_suite_marker": TEST_MARKER, "_test_run_id": TEST_RUN_ID},
                )
            )
            for n in ("a", "b")
        ]
        origin, destination = items
        rel_id = None
        try:
            rel = client.relationships.create(
                RelationshipCreate(
                    from_item_id=origin.id,
                    to_item_id=destination.id,
                    relationship_type="test_shape",
                    properties={"weight": 7},
                )
            )
            rel_id = rel.id

            listed = client.relationships.get_item_relationships(origin.id, "outgoing")
            assert [(r.from_item_id, r.to_item_id, r.relationship_type) for r in listed] == [
                (origin.id, destination.id, "test_shape")
            ]
            # The list route sends no edge id or properties; get(id) has both.
            assert listed[0].id == 0
            assert listed[0].properties == {}
            fetched = client.relationships.get(rel_id)
            assert fetched.id == rel_id
            assert fetched.properties == {"weight": 7}
        finally:
            if rel_id:
                client.relationships.delete(rel_id)
            for item in items:
                client.items.delete(item.id)


class TestFileUpload:
    """Test file upload functionality."""

    def test_upload_small_binary_file(self, client, tmp_path):
        """Test uploading a small binary file."""
        # Create a small binary file with random data
        test_file = tmp_path / "test_binary.bin"
        binary_content = bytes([0x00, 0x01, 0x02, 0xFF, 0xFE, 0xFD, 0x89, 0x50, 0x4E, 0x47])
        test_file.write_bytes(binary_content)

        file_id = None
        try:
            # Upload the file
            file_meta = client.files.upload(
                test_file,
                name="test_binary.bin",
                description="Test binary file for integration tests",
            )
            file_id = file_meta.id

            # Verify metadata
            assert file_meta.id is not None
            assert file_meta.name == "test_binary.bin"

        finally:
            # Cleanup
            if file_id:
                try:
                    client.files.delete(file_id)
                except Exception as e:
                    print(f"Warning: Failed to delete test file {file_id}: {e}")

    def test_upload_stores_the_callers_description(self, client, tmp_path):
        """The description passed to ``upload`` reaches the file's record.

        The server's upload route has no top-level description field, so a description sent as
        a plain form field is dropped and the record gets the file name instead. It travels in
        the ``metadata`` part. This fails if that regresses.
        """
        source = tmp_path / "described_upload.txt"
        source.write_bytes(b"content with a description")

        file_meta = client.files.upload(
            source, name="described_upload.txt", description="Upload description"
        )
        try:
            assert client.items.get(file_meta.id).description == "Upload description"
        finally:
            client.files.delete(file_meta.id)

    def test_upload_chunked_round_trips_a_multi_chunk_file(self, client, tmp_path):
        """A file sent in several chunks comes back whole, with the caller's description.

        The server suggests one 100 MB chunk, so completing with that count would store only the
        first chunk, and it ignores a top-level description. This fails if either regresses.
        """
        chunk_size = 1024 * 1024
        content = bytes(range(256)) * (3 * chunk_size // 256) + b"tail"  # 3 chunks and a part
        source = tmp_path / "chunked_source.bin"
        source.write_bytes(content)

        file_meta = client.files.upload_chunked(
            source,
            name="chunked_roundtrip.bin",
            description="Chunked upload description",
            chunk_size=chunk_size,
        )
        try:
            downloaded = tmp_path / "chunked_back.bin"
            client.files.download(file_meta.id, downloaded)

            assert downloaded.read_bytes() == content
            assert file_meta.size == len(content)
            assert client.items.get(file_meta.id).description == "Chunked upload description"
        finally:
            client.files.delete(file_meta.id)

    def test_upload_and_download_binary_file(self, client, tmp_path):
        """Test uploading and downloading a binary file, verifying content integrity."""
        # Create a binary file with known content
        test_file = tmp_path / "upload_test.bin"
        binary_content = bytes(range(256))  # All possible byte values
        test_file.write_bytes(binary_content)

        file_id = None
        try:
            # Upload
            file_meta = client.files.upload(test_file)
            file_id = file_meta.id

            assert file_meta.id is not None

            # Download to a different location
            download_path = tmp_path / "downloaded.bin"
            client.files.download(file_id, download_path)

            # Verify content matches
            downloaded_content = download_path.read_bytes()
            assert downloaded_content == binary_content, (
                "Downloaded content does not match original"
            )

        finally:
            if file_id:
                try:
                    client.files.delete(file_id)
                except Exception as e:
                    print(f"Warning: Failed to delete test file {file_id}: {e}")

    def test_get_file_metadata(self, client, tmp_path):
        """Test retrieving file metadata after upload."""
        test_file = tmp_path / "metadata_test.bin"
        test_file.write_bytes(b"test content for metadata")

        file_id = None
        try:
            # Upload
            file_meta = client.files.upload(test_file, description="Metadata test file")
            file_id = file_meta.id

            # Retrieve metadata
            retrieved_meta = client.files.get(file_id)

            assert retrieved_meta.id == file_id
            assert retrieved_meta.name == "metadata_test.bin"

        finally:
            if file_id:
                try:
                    client.files.delete(file_id)
                except Exception as e:
                    print(f"Warning: Failed to delete test file {file_id}: {e}")


class TestTimeseries:
    """Query a tabular file through the OLAP route."""

    def test_query_uploaded_csv(self, client, tmp_path):
        """Covers REQ-003-12: upload a CSV, then read it back with and without options."""
        csv_file = tmp_path / f"timeseries_{TEST_RUN_ID}.csv"
        csv_file.write_text("timestamp,power,label\n1,10.5,a\n2,20.25,b\n3,30.0,c\n")

        file_id = None
        try:
            file_id = client.files.upload(csv_file, description="Timeseries test file").id

            everything = client.timeseries.query(file_id)
            assert everything.columns == ["timestamp", "power", "label"]
            assert everything.data == [[1, 10.5, "a"], [2, 20.25, "b"], [3, 30, "c"]]

            filtered = client.timeseries.query(
                file_id, sql_query="SELECT power FROM data WHERE power > 15"
            )
            assert filtered.columns == ["power"]
            assert filtered.data == [[20.25], [30]]

            window = client.timeseries.query(file_id, start_row=2, stop_row=3)
            assert window.data == [[2, 20.25, "b"], [3, 30, "c"]]

            past_end = client.timeseries.query(file_id, start_row=50, stop_row=60)
            assert past_end.data == []

        finally:
            # No try/except: a failed delete leaves test data behind and should fail the test.
            # If an assertion above already failed, pytest shows both errors.
            if file_id:
                client.files.delete(file_id)


class TestDeeplynxFileSystem:
    def test_moose_integration(self, client, tmp_path):
        """
        Test a MOOSE-like integration.
        This is the following emulation of an agent using MOOSE MCP:
        1. Agent(s) create input and supporting files like mesh and material properties and uploads as artifacts
        2. MOOSE MCP stages the inputs and supporting files locally
        3. MOOSE MCP runs, generates output files locally, and uploads the outputs
        4. Agent(s) retrieve outputs for analysis
        """
        fs = fsspec.filesystem("deeplynx", client=client)
        session_dir = "session-abc123"
        data_dir = "data"
        moose_dir = "moose"
        moose_run_dir = "run-" + str(uuid.uuid1())[:5]

        def write_file(path, data, is_bytes=False):
            path: Path = tmp_path / path
            path.parent.mkdir(parents=True, exist_ok=True)
            if not is_bytes:
                path.write_text(data, "utf-8")
            else:
                path.write_bytes(data)
            return path

        def create_uri(path):
            return f"deeplynx://{session_dir}/{path}"

        try:
            # 1. Upload data files and ensure they are listed
            mesh_file = write_file(f"{data_dir}/mesh.e", b"This is my mesh.", is_bytes=True)
            mesh_uri = create_uri(f"{data_dir}/mesh.e")
            fs.put(str(mesh_file), mesh_uri)
            csv_file = write_file(f"{data_dir}/data.csv", "foo,bar,baz")
            csv_uri = create_uri(f"{data_dir}/data.csv")
            fs.put(str(csv_file), csv_uri)
            input_file = write_file(f"{moose_dir}/input.i", "[Mesh]\n  file = mesh.e\n[]\n")
            input_uri = create_uri(f"{moose_dir}/input.i")
            fs.put(str(input_file), input_uri)
            ls_session = sorted(fs.glob(create_uri("**"), detail=False))
            ls_session_expected = sorted(
                [
                    f"{session_dir}",
                    f"{session_dir}/{data_dir}",
                    f"{session_dir}/{data_dir}/data.csv",
                    f"{session_dir}/{data_dir}/mesh.e",
                    f"{session_dir}/{moose_dir}",
                    f"{session_dir}/{moose_dir}/input.i",
                ]
            )
            assert ls_session == ls_session_expected

            # 2. Stage files locally and make sure they are equivalent to the original
            moose_run_path: Path = tmp_path / moose_run_dir
            moose_run_path.mkdir()
            for uri, file in zip([mesh_uri, csv_uri, input_uri], [mesh_file, csv_file, input_file]):
                fs.get(uri, str(moose_run_path))
                run_file = moose_run_path / file.name
                assert filecmp.cmp(str(run_file), str(file))

            # 3. Upload from MOOSE run
            exodus_file = write_file(
                f"{moose_run_dir}/input_out.e", b"This is my output.", is_bytes=True
            )
            fs.put(str(exodus_file.parent), create_uri(""), recursive=True)
            for file in ["input.i", "mesh.e", "data.csv", "input_out.e"]:
                assert fs.isfile(create_uri(f"{moose_run_dir}/{file}"))

            # 4. Retrieve exodus from the run
            moose_path = tmp_path / moose_dir
            fs.get(create_uri(f"{moose_run_dir}/{exodus_file.name}"), str(moose_path))
            assert filecmp.cmp(str(moose_path / exodus_file.name), str(exodus_file))

        finally:
            session_uri = create_uri("")
            if fs.isdir(session_uri):
                fs.rm(session_uri, recursive=True)


class TestCleanup:
    """Test cleanup functionality."""

    def test_delete_item(self, client):
        """Test deleting an item."""
        # Create a temporary item
        item = client.items.create(
            ItemCreate(
                name="Temporary Item",
                description="Will be deleted",
                properties={"_test_suite_marker": TEST_MARKER, "_test_run_id": TEST_RUN_ID},
            )
        )

        item_id = item.id

        # Delete it
        client.items.delete(item_id)

        # Verify it's deleted by trying to retrieve it
        with pytest.raises(Exception):
            client.items.get(item_id)


# Utility test to clean up any orphaned test items
def test_cleanup_orphaned_items(client):
    """Clean up any test items left from previous failed runs.

    This test looks for items with our test marker and cleans them up.
    It's helpful if previous test runs failed before cleanup.
    """
    print("\nChecking for orphaned test items...")

    # Try to find items with our test marker
    # Note: This may not work depending on search capabilities
    try:
        # Get recent items and check for test marker
        recent = client.search.recent(limit=100)
        orphaned = [
            item
            for item in recent
            if item.properties.get("_test_suite_marker") == TEST_MARKER
            and item.properties.get("_test_run_id") != TEST_RUN_ID
        ]

        if orphaned:
            print(f"Found {len(orphaned)} orphaned test items from previous runs")
            for item in orphaned:
                try:
                    client.items.delete(item.id)
                    print(f"Cleaned up orphaned item: {item.id}")
                except Exception as e:
                    print(f"Could not delete {item.id}: {e}")
        else:
            print("No orphaned test items found")
    except Exception as e:
        print(f"Could not check for orphaned items: {e}")
