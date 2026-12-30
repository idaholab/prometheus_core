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

"""What the sync and async resources share about DeepLynx's paginated records routes.

``GET .../records/paginated`` (items) and ``GET /organizations/{org}/query/records/paginated``
(search) answer with the same ``PaginatedResponse`` envelope and accept the same paging limits.
The sync and async resources must behave the same, so the rules live here once.
"""

from typing import Any, Callable, Dict, List, Optional

from .exceptions import StorageClientError
from .models.item import Item
from .models.pagination import Page, PageInfo

# The server refuses a PageSize above 500 with a bare HTTP 400.
MAX_PAGE_SIZE = 500

# ``sortBy`` of the query route is an enum: 0 NameAZ, 1 NameZA, 2 DateNew, 3 DateOld.
SORT_DATE_NEW = 2

# Query parameters ``GET .../records/paginated`` accepts besides the paging ones. The server
# ignores any other parameter without an error, so an unknown filter would silently return
# unfiltered results.
LIST_FILTER_KEYS = frozenset({"dataSourceId", "fileType", "hideArchived", "isInsightEligible"})

_PAGING_KEYS = ("pageNumber", "pageSize", "totalCount", "hasNext", "hasPrevious")


def check_list_filters(filters: Optional[Dict[str, Any]]) -> None:
    """Raise ``ValueError`` for a filter key the paginated records route does not accept."""
    unknown = sorted(set(filters or {}) - LIST_FILTER_KEYS)
    if unknown:
        names = ", ".join(sorted(LIST_FILTER_KEYS))
        raise ValueError(
            f"Unsupported item filter(s) {', '.join(unknown)}. Use only these filters: {names}. "
            "To filter on a property, use search.advanced_query(...). The server ignores "
            "filters it does not know and would return every item."
        )


def check_page_size(page_size: int) -> None:
    """Raise ``ValueError`` for a page size the records route rejects."""
    if not 1 <= page_size <= MAX_PAGE_SIZE:
        raise ValueError(f"page_size must be between 1 and {MAX_PAGE_SIZE}")


def check_paginated_body(data: Any, route: str) -> Dict[str, Any]:
    """Return ``data`` if it is a paginated JSON object, else raise ``StorageClientError``.

    A paginated route that answers 200 with a list, a string or an HTML page would otherwise
    fail later with an ``AttributeError`` that hides which route misbehaved. An object that
    lacks a paging field is rejected too: a missing ``hasNext`` read as false would end paging
    after one page with no error. ``items`` may be null or absent (an empty project).
    """
    if not isinstance(data, dict):
        raise StorageClientError(
            f"Unexpected {route} response: expected a JSON object, got {type(data).__name__}"
        )
    missing = [key for key in _PAGING_KEYS if key not in data]
    if missing:
        raise StorageClientError(f"Unexpected {route} response: missing {', '.join(missing)}")
    return data


def parse_paginated(
    data: Any, route: str, parse_item: Callable[[Dict[str, Any]], Item]
) -> Page[Item]:
    """Parse a ``PaginatedResponse`` of records into a ``Page[Item]``.

    The server returns ``items: null`` for an empty result, so a missing or null ``items`` is an
    empty page. The paging fields are required and are taken from the server.

    Raises:
        StorageClientError: If the body is not an object or lacks a paging field
    """
    data = check_paginated_body(data, route)
    items: List[Item] = [parse_item(item_data) for item_data in (data.get("items") or [])]
    page_info = PageInfo(
        page_number=data["pageNumber"],
        page_size=data["pageSize"],
        total_count=data["totalCount"],
        has_next=data["hasNext"],
        has_previous=data["hasPrevious"],
    )
    return Page(items=items, page_info=page_info)


def check_client_paging(page: int, page_size: int) -> None:
    """Raise ``ValueError`` for a page or page size of a result that is paged in the client.

    The by-tags route returns every match with no paging of its own, so ``search.by_tags`` slices
    the pages itself and the server's 500 page-size cap does not apply.
    """
    if page < 1:
        raise ValueError("page must be 1 or greater")
    if page_size < 1:
        raise ValueError("page_size must be 1 or greater")


def clean_tag_names(names: List[str]) -> List[str]:
    """Return ``names`` stripped, without blanks or repeats, in their first-seen order."""
    cleaned: List[str] = []
    for raw in names:
        name = str(raw or "").strip()
        if name and name not in cleaned:
            cleaned.append(name)
    return cleaned


def tag_ids_to_query(names: List[str], project_tags: List[Any], match_all: bool) -> List[int]:
    """Return the IDs of the project tags named ``names``, or ``[]`` if nothing can match.

    A name the project has no tag for cannot be on any record: it is skipped when any tag may
    match, and when every tag must match it leaves nothing to find, so the result is ``[]``.
    An empty result means the route must not be called: the server answers a request with no
    tag IDs with every record in the project.
    """
    by_name = {tag.name: int(tag.id) for tag in project_tags if tag.id is not None and tag.id > 0}
    ids = [by_name[name] for name in names if name in by_name]
    if match_all and len(ids) < len(names):
        return []
    return ids


def tag_id_groups(ids: List[int], match_all: bool) -> List[List[int]]:
    """Return the tag ID lists to send: one list of every ID, or one list per ID.

    The by-tags route returns the records that have every ID it is given, so "any tag" takes
    one request per tag. No IDs gives no requests: the route must never be sent an empty list.
    """
    if not ids:
        return []
    return [ids] if match_all else [[tag_id] for tag_id in ids]


def records_page(records: List[Any], page: int, page_size: int) -> Page[Item]:
    """Return one page of ``records`` (generated record models) as items, oldest ID first.

    A record found by more than one request is kept once. The order is by ID so that a record
    does not move between pages while the caller pages through the results.
    """
    unique = {int(record.id): record for record in records}
    items = [Item.from_generated(unique[record_id]) for record_id in sorted(unique)]
    start = (page - 1) * page_size
    return Page(
        items=items[start : start + page_size],
        page_info=PageInfo(
            page_number=page,
            page_size=page_size,
            total_count=len(items),
            has_next=start + page_size < len(items),
            has_previous=page > 1,
        ),
    )
