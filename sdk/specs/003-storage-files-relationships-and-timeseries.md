# 003 — Storage files, relationships, and timeseries

status: implemented
sources: docs/storage-client/GUIDE.md, prometheus_api/storage_client/models/file.py, prometheus_api/storage_client/models/relationship.py, prometheus_api/storage_client/models/timeseries.py, prometheus_api/storage_client/nexus_routing.py, prometheus_api/storage_client/resources/files.py, prometheus_api/storage_client/resources/relationships.py, prometheus_api/storage_client/resources/timeseries.py, prometheus_api/storage_client/utils/streaming.py, prometheus_api/storage_client/async_resources/files.py, prometheus_api/storage_client/async_resources/relationships.py, prometheus_api/storage_client/async_resources/timeseries.py, tests/test_models.py, tests/test_relationships.py, tests/test_timeseries.py, tests/test_integration.py, tests/test_chunked_upload.py, tests/test_files.py
depends-on: 001, 002

## Purpose
Support non-record storage workflows: binary files, large chunked uploads, relationships between items, and queries over tabular (timeseries) file records.

## Requirements
- REQ-003-01: File upload MUST reject missing local paths, default the remote name to `Path.name`, include optional description, and return `FileMetadata`. The upload request MUST be built from the generated `api_upload_file` operation and `ApiUploadFileBody` (a multipart `file` part carrying the stored name) and sent through the client's own `_request`.
- REQ-003-02: File metadata lookup MUST retrieve the backing record through `/records/{file_id}` (the generated `api_get_a_record` operation) and map it to `FileMetadata`: `fileType`, `fileSize`, `uri` and `lastUpdatedAt` fill `file_type`, `size`, `uri` and `updated_at`; `created_at` is `None` because a record carries no creation time. A response that is not a record MUST raise `StorageClientError`.
- REQ-003-03: File download MUST request `/files/{file_id}` (the generated `api_download_file` operation), create parent directories for the target path, and write response bytes to disk.
- REQ-003-04: File delete MUST call `/files/{file_id}` (the generated `api_delete_file` operation) and return `None` on success.
- REQ-003-05: Chunked upload MUST be built from the generated Nexus client's file operations (`api_start_file_upload`, `api_upload_file_chunk`, `api_complete_file_upload`, `api_cancel_file_upload`) and send camelCase bodies. It MUST start a session, send zero-based chunks of at most `chunk_size` bytes, complete with `totalChunks` equal to the number of chunks actually sent (never the count the start response suggests: the server accepts smaller chunks and, completing with a lower count, silently drops the remaining chunks while answering 200), and best-effort cancel the session if an intermediate step fails, re-raising the original error. A `chunk_size` below 1 MUST raise `ValueError` before any request. Before this requirement was rewritten the uploader sent snake_case bodies the server rejected with 400, so chunked upload never worked against a current server.
- REQ-003-06: Chunked upload MUST use a generated UUID when the start response omits an `uploadId`.
- REQ-003-07: Relationship create/bulk create MUST map generic model fields to DeepLynx `origin_id`, `destination_id`, `name`, `properties`, and include `dataSourceId`.
- REQ-003-08: Relationship get/delete MUST address `/organizations/{org}/projects/{project}/edges/{relationship_id}` through the generated Nexus client. A response with no origin or destination ID MUST raise `ValueError`.
- REQ-003-09: `get_item_relationships(item_id, direction=None)` MUST combine outgoing and incoming relationships; explicit `outgoing`/`incoming` MUST map to `isOrigin=true/false`. The list route (`GET .../records/{item_id}/edges`, via the generated client) returns only the related record and the relationship's name, so listed relationships have `id` 0, empty `properties` and the name as `relationship_type`; `get` returns the edge without a name, so its `relationship_type` is empty.
- REQ-003-10: Relationship parsing MUST accept wrapped DeepLynx responses and MUST raise `ValueError` if required origin/destination IDs are absent. ⚠ untested
- REQ-003-11: `get_item_graph(item_id, depth=1)` MUST `GET /organizations/{org}/projects/{project}/records/{item_id}/graph` with `depth` and return the server's graph as a dict (`nodes` and `links`, camelCase keys, unchanged), wrapping a body that is not a JSON object under `{"result": ...}`. The request is built from the generated operation and sent through the client's own `_request`, because the generated parser fails on non-object bodies.
- REQ-003-12: Timeseries query MUST convert `record_id` with `int()` before building the path, so a value that is not a whole number raises `ValueError` or `TypeError` and sends nothing, and MUST `POST /organizations/{org}/projects/{project}/records/{record_id}/olap/query` with `viewName` as a query parameter and a JSON body holding only the options the caller provided (the request is built from the generated Nexus client's `api_execute_olap_query` operation and `OlapQueryRequestDto`, and sent through the client's own `_request`) (`query`, `limit`, `rowStride`, `startRow`, `stopRow`, `columns`), and MUST return a `TimeseriesResult` of `columns` and `data` with cells uncoerced (a missing value can arrive as `{}`). A missing or null `columns` or `data`, as for a window past the end of the data, MUST be an empty result and not an error, but a response body that is not a JSON object MUST raise `StorageClientError`. There is no timeseries upload: tabular files are uploaded through the file API.
- REQ-003-13: Sync and async file, chunked upload, relationship, and timeseries resource pairs SHOULD remain behaviorally aligned. ⚠ untested
- REQ-003-14: `Relationship` MUST accept `properties` as the JSON-encoded string (or `null`) that DeepLynx edge endpoints return, decoding it to a dict; a string that is not valid JSON or does not decode to an object MUST become an empty dict.
- REQ-003-15: Relationship `create` and `bulk_create` MUST send a nonblank `relationship_type` as the `relationship_id` of the project's relationship type with that name, creating the type at `/projects/{project_id}/relationships` when no unarchived type has that name, and MUST NOT send the name in a field the edge endpoint ignores. Type IDs MUST be cached per client. If creating the type fails, the type MUST be looked up again and reused when present; otherwise the failure MUST propagate. An empty `relationship_type` sends no `relationship_id`. Parsed relationships MUST read the type name from `relationshipName`.
- REQ-003-16: `find_edge(from_item_id, to_item_id)` MUST return the edge for that ordered pair from `/edges/by-relationship`, and MUST return `None` when the lookup fails, because DeepLynx answers a missing edge with an error rather than an empty result.
- REQ-003-17: Chunked upload start, chunk and complete requests MUST use the camelCase names DeepLynx accepts (`fileName`, `fileSize`, `chunkSize`, `uploadId`, `chunkNumber`, `totalChunks`) and read the session ID from the start response's `uploadId`. A description MUST travel in the completion request's `metadata` (`Name`, `Description`, `Properties`) and not as a top-level field, and no `metadata` is sent without one.
- REQ-003-18: When `upload` is given a non-empty description, the request MUST include a `metadata` multipart part (a `metadata.json` file of `application/json`) holding `{"Name": <stored name>, "Description": <description>, "Properties": {}}`: the server's upload route has no description field, requires all three keys with exactly that casing, and uses `Name` for the record name. Without a description there MUST be no `metadata` part. Before this requirement the description was sent as a form field the server ignores, so uploaded files always got the file name as their description.

## Behavior
- BEH-003-01: GIVEN a file path that does not exist WHEN upload is requested THEN `ValueError` is raised before any API request.
- BEH-003-02: GIVEN `direction=None` WHEN item relationships are requested THEN outgoing and incoming relationship lists are concatenated.
- BEH-003-04: GIVEN a project without an `input_to` relationship type WHEN two `input_to` edges are created through one client THEN the type is created once, both edges carry its ID, and listing the origin's edges returns `relationship_type == "input_to"`.
- BEH-003-03: GIVEN a chunk upload failure WHEN cancellation also fails THEN the original upload failure is re-raised.

## Interfaces
- `FileMetadata(id: int, name: str, description: str | None = None, file_type: str | None = None, size: int | None = None, uri: str | None = None, created_at: datetime | None = None, updated_at: datetime | None = None)`
- `FileUpload(file_path: Path, name: str | None = None, description: str | None = None)`
- `ChunkedUploadSession(upload_id: str, file_name: str, total_chunks: int, chunks_uploaded: int = 0)`
- `FilesResource.upload(file_path: Path, name: str | None = None, description: str | None = None) -> FileMetadata`
- `FilesResource.upload_chunked(file_path: Path, chunk_size: int = 5242880, name: str | None = None, description: str | None = None) -> FileMetadata`
- `FilesResource.get(file_id: int) -> FileMetadata`, `download(file_id: int, output_path: Path) -> None`, `delete(file_id: int) -> None`
- `AsyncFilesResource.upload/upload_chunked/get/download/delete`
- `ChunkedUploader(client: StorageClient, chunk_size: int = 5242880).upload(file_path: Path, name: str | None = None, description: str | None = None) -> FileMetadata`
- `AsyncChunkedUploader(client: AsyncStorageClient, chunk_size: int = 5242880).upload(...) -> FileMetadata`
- `RelationshipCreate(from_item_id: int, to_item_id: int, relationship_type: str, properties: dict = {})`
- `Relationship(id: int = 0, from_item_id: int, to_item_id: int, relationship_type: str = "", properties: dict = {}, ...)`
- `BulkRelationshipCreate(relationships: list[RelationshipCreate])`
- `RelationshipsResource.create/get/delete/bulk_create/get_item_relationships/get_item_graph`
- `AsyncRelationshipsResource.create/get/delete/bulk_create/get_item_relationships/get_item_graph`
- `RelationshipsResource.get_or_create_relationship_type(name: str) -> int` (async: awaitable)
- `RelationshipsResource.find_edge(from_item_id: int, to_item_id: int) -> Relationship | None` (async: awaitable)
- `TimeseriesResource.query(record_id: int, *, view_name: str = "data", sql_query: str | None = None, limit: int | None = None, row_stride: int | None = None, start_row: int | None = None, stop_row: int | None = None, columns: Sequence[str] | None = None) -> TimeseriesResult`
- `TimeseriesResult(columns: list[str] = [], data: list[list[Any]] = [])`
- `AsyncTimeseriesResource.query` with the same signature

## Constraints
- File APIs expose file IDs as DeepLynx record IDs; downstream code must not assume a separate file-record ID namespace.
- Chunked upload does not define resumability; cancellation is best-effort cleanup only.
- Timeseries SQL validation and execution are backend responsibilities. The server accepts one statement that mentions the view name, rejects a list of keywords (`COPY`, `UPDATE`, `ATTACH` and others) as substrings, and opens a fresh query engine per request, so large files can take many seconds.
- DeepLynx allows at most one edge per ordered (origin, destination) pair in a project, whatever its type.
- Deleting a relationship type clears it from every edge that used it: those edges keep their endpoints but lose their name. Do not delete a type that is in use.

## Out of scope / Non-goals
- This package does not implement local file locking, checksum verification, or automatic MIME detection.
- Relationship graph traversal semantics beyond forwarding `depth` are not defined here.

## Open questions
- The relationship parser's error paths need focused unit tests.
- The sync/async parity suite currently covers item and search behavior more directly than file/relationship/timeseries behavior.
