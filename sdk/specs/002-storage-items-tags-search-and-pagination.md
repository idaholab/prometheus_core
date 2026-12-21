# 002 — Storage items, tags, search, and pagination

status: implemented
sources: docs/storage-client/GUIDE.md, prometheus_api/storage_client/models/item.py, prometheus_api/storage_client/models/pagination.py, prometheus_api/storage_client/models/tag.py, prometheus_api/storage_client/nexus_routing.py, prometheus_api/storage_client/models/metadata.py, prometheus_api/storage_client/resources/items.py, prometheus_api/storage_client/resources/tags.py, prometheus_api/storage_client/resources/search.py, prometheus_api/storage_client/async_resources/items.py, prometheus_api/storage_client/async_resources/tags.py, prometheus_api/storage_client/async_resources/search.py, tests/test_models.py, tests/test_tags.py, tests/test_sync_async_parity.py, tests/test_integration.py
depends-on: 001

## Purpose
Expose DeepLynx records as typed `Item` objects with predictable CRUD, tagging, search, and pagination behavior for both sync and async callers.

## Requirements
- REQ-002-01: Item create MUST POST to `/organizations/{org}/projects/{project}/records` with `dataSourceId` and a snake_case payload containing `name`, `description`, `properties`, `original_id`, and optional `class_id`.
- REQ-002-02: Item create and bulk create MUST default a missing or empty `description` to the item's `name` (DeepLynx rejects an empty description with `400 The Description field is required`), and a missing `original_id` to a client-generated value.
- REQ-002-03: Item create with tag names MUST resolve/add those tags and refetch the created item.
- REQ-002-04: Item update MUST use `PUT /records/{item_id}` and include only fields explicitly provided on `ItemUpdate`.
- REQ-002-05: Item list MUST GET `/organizations/{org}/projects/{project}/records/paginated` with `PageNumber` and `PageSize` (plus caller filters, which MUST be limited to `dataSourceId`, `fileType`, `hideArchived` and `isInsightEligible`: any other key MUST raise `ValueError` before a request is sent, because the server ignores unknown parameters and would return unfiltered items; `page_size` MUST be between 1 and 500, else `ValueError`, because the server refuses larger pages with a bare HTTP 400), return `Page[Item]`, and take `total_count`, `has_next` and `has_previous` from the server's `PaginatedResponse` (`totalCount`, `hasNext`, `hasPrevious`). A null or missing `items` MUST be treated as an empty page.
- REQ-002-06: `iter_all(...)` MUST repeatedly call `list(...)` until `page_info.has_next` is false or a page has no items, so a server that keeps reporting a next page of empty results cannot loop forever.
- REQ-002-07: Bulk create MUST POST all item payloads to `/records/bulk` and parse both list-shaped and wrapped responses.
- REQ-002-08: Tag operations MUST use project-scoped `/projects/{project_id}/tags` endpoints, normalize whitespace, reject empty names, skip duplicate names, and require resolved IDs to be positive integers.
- REQ-002-09: `ItemsResource.add_tags(...)` and async equivalent MUST call `/records/{item_id}/tags` once per tag using singular `tagId` query parameters.
- REQ-002-10: `ItemsResource.remove_tags(...)` and async equivalent MUST remove resolved tag IDs using singular `tagId` query parameters. ⚠ untested
- REQ-002-11: Simple search MUST call `/organizations/{org}/query/records` with `userQuery` and the active project ID; advanced and tag search MUST return `Page[Item]`.
- REQ-002-12: Item/search parsing MUST accept DeepLynx camelCase fields and JSON-string `properties` or `tags`, producing typed `Item` and `Tag` values.
- REQ-002-13: Sync and async item create/update payloads and search query parsing MUST remain aligned.
- REQ-002-14: Sync and async advanced query MUST accept a list of structured filters and project IDs, optionally accept text search, validate page numbers and page sizes, POST matching payloads to `/organizations/{org}/query/records/advanced/paginated`, and parse server pagination into `Page[Item]`.
- REQ-002-15: `recent(limit=100)` MUST return up to `limit` items of the active project, most recently updated first, by paging `GET /organizations/{org}/query/records/paginated` (`projectIds`, `sortBy` = date-newest, `PageNumber`, `PageSize` of at most 500) until `limit` items are collected, `hasNext` is false or a page has no items; a null `items` MUST be an empty page and a `limit` below 1 MUST raise `ValueError`.
- REQ-002-16: `items.list`, `items.iter_all`, `search.recent` and `search.advanced_query`, sync and async, MUST raise `StorageClientError` naming the route and the received type when a paginated route answers with a body that is not a JSON object, instead of failing with an `AttributeError`.
- REQ-002-17: The paginated parsers MUST require `pageNumber`, `pageSize`, `totalCount`, `hasNext` and `hasPrevious` and raise `StorageClientError` naming the missing ones, instead of defaulting them (a missing `hasNext` read as false would end paging after one page with no error). `items` MAY be null or absent.
- REQ-002-18: Item get, create, update, delete and bulk create MUST go through the generated Nexus client (`record` operations); list sends its own request (caller filters are free-form) and parses its items through the generated record model. Every record response MUST be mapped to `Item` as follows: `properties` arrives as a JSON string and MUST be decoded (an invalid string, one that is nested too deeply or longer than 1,000,000 characters, or one that is not an object, becomes `{}`, and a warning that names the field but not its content MUST be logged); missing or null fields become `None` or the model default; `className` (not a declared field of the generated DTO) MUST populate `metatype_name`; `lastUpdatedAt` MUST populate both timestamps and default to the current time; a null `tags` list is an empty list. Search results (query views) use the same mapping: their `tags` arrive as a JSON string, which MUST be decoded, with an invalid string meaning no tags, logged in the same way. Item tag attach and detach MUST go through the generated `record` operations.
- REQ-002-19: Item get and delete MUST address `/organizations/{org}/projects/{project}/records/{item_id}`. A response that does not parse as a record, or whose `id`, class ID or data source ID is not a number, MUST raise `StorageClientError` (naming the field, not the value).
- REQ-002-20: `SearchResource.by_tags(...)` and the async equivalent MUST go through the generated `record` operation for `GET /organizations/{org}/projects/{project}/records/by-tags`, which takes tag IDs and returns every record that has all of them, with no paging. Tag names MUST be looked up among the project's tags and MUST NOT create a tag. With `match_all` the route MUST be asked once with every ID; otherwise once per ID, with a record found more than once kept once. A name that is not a project tag MUST match nothing (skipped when any tag may match, an empty result with `match_all`). With no tag IDs to send (an empty or blank list, or no known tag) the route MUST NOT be called, because the server answers an empty `tagIds` with every record in the project, and the result MUST be an empty page. Pages MUST be cut by the client from the full result, ordered by item ID, and `page` and `page_size` MUST each be at least 1 (the server's 500 page-size cap does not apply). An answer that does not parse as records MUST raise `StorageClientError`.

## Behavior
- BEH-002-01: GIVEN a tag list with duplicate and blank names WHEN IDs are resolved THEN each non-empty normalized name is resolved once.
- BEH-002-02: GIVEN search results with JSON-string properties and tags WHEN parsed THEN properties become a dict and tags become `Tag` models.
- BEH-002-03: GIVEN a full page from a list-shaped response WHEN total count is absent THEN `has_next` is conservatively true.
- BEH-002-04: GIVEN equivalent sync and async advanced queries WHEN they execute THEN they send the same filters and pagination parameters and return equivalent typed pages.

## Interfaces
- `Tag(id: int | None = None, name: str)`
- `TagModel(id: int | None = None, name: str)`
- `MetadataField(name: str, value: Any, type: str | None = None)`
- `ItemCreate(name: str, description: str | None = None, properties: dict = {}, class_id: int | None = None, original_id: str | None = None, tags: list[str] | None = None)`
- `BulkItemCreate(items: list[ItemCreate])`
- `ItemUpdate(name: str | None = None, description: str | None = None, properties: dict | None = None, class_id: int | None = None, original_id: str | None = None)`
- `Item(id: int, name: str, properties: dict, created_at: datetime, updated_at: datetime, tags: list[Tag] = [], ...)`
- `PageInfo(page_number: int, page_size: int, total_count: int, has_next: bool, has_previous: bool).total_pages -> int`
- `Page[T](items: list[T], page_info: PageInfo)`
- `TagsResource.list() -> list[TagModel]`, `create(name: str) -> TagModel`, `get_or_create(name: str) -> TagModel`, `resolve_ids(names: list[str]) -> list[int]`
- `AsyncTagsResource.list/create/get_or_create/resolve_ids`
- `ItemsResource.create/get/update/delete/list/iter_all/bulk_create/add_tags/remove_tags`
- `AsyncItemsResource.create/get/update/delete/list/iter_all/bulk_create/add_tags/remove_tags`
- `SearchResource.query(query: str, page: int = 1, page_size: int = 100) -> Page[Item]`
- `SearchResource.advanced_query(filters: list[dict], project_ids: list[int], text_search: str | None = None, page: int = 1, page_size: int = 25) -> Page[Item]`
- `SearchResource.by_tags(tags: list[str], match_all: bool = False, page: int = 1, page_size: int = 100) -> Page[Item]`
- `SearchResource.recent(limit: int = 100) -> list[Item]` (newest first; raises `ValueError` if `limit < 1`)
- `AsyncSearchResource.query/advanced_query/by_tags/recent` with an `advanced_query(...)` signature matching `SearchResource`
- `paginate_iterator(fetch_page: Callable[[int, int], list[T]], page_size: int = 100, start_page: int = 1) -> Iterator[T]`

## Constraints
- Endpoint behavior shared by sync and async resource pairs MUST be kept in parity when payload shape, parsing, aliases, or tag behavior changes.
- Public models SHOULD retain generic storage terminology (`Item`, `Relationship`, `Tag`) rather than leaking DeepLynx record naming into downstream code.
- Tag ID validation intentionally fails fast because record tag endpoints require numeric project tag IDs.

## Out of scope / Non-goals
- This package does not define DeepLynx query syntax beyond forwarding simple, advanced, and tag search payloads.
- Search result ranking and filtering correctness remain DeepLynx responsibilities.

## Open questions
- `by_tags(...)` fetches every matching record on each call, because the by-tags route has no paging, so a tag shared by very many records makes each page request expensive.
- Page totals are inferred for some list-shaped responses; callers needing exact totals must rely on backend response support.
