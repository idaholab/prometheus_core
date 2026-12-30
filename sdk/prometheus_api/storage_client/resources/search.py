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

"""Search resource for synchronous operations."""

from typing import Any, Dict, List, Optional
from deeplynx_nexus_client.api.record import api_get_records_by_tags
from deeplynx_nexus_client.models import QueryRecordViewResponseDto
from ..exceptions import StorageClientError
from ..models.item import Item
from ..models.pagination import Page, PageInfo
from .. import paging
from ..paging import parse_paginated
from .base import BaseResource


class SearchResource(BaseResource):
    """Handles search and query operations."""

    def query(self, query: str, page: int = 1, page_size: int = 100) -> Page[Item]:
        """Perform a simple text search across items.

        Args:
            query: Search query string
            page: Page number (1-indexed)
            page_size: Number of results per page

        Returns:
            Paginated search results

        Example:
            ```python
            results = client.search.query("experiment data", page_size=50)
            for item in results.items:
                print(item.name)
            ```
        """
        params = {
            "userQuery": query,
            "projectIds": [self._client.config.project_id],
        }

        response = self._client._request(
            "GET",
            f"/organizations/{self._client.config.organization_id}/query/records",
            params=params,
        )

        data = response.json()

        # API returns list directly
        if isinstance(data, list):
            items = data
        else:
            items = data.get("records", [])

        return self._parse_search_results(items, page, page_size)

    def advanced_query(
        self,
        filters: List[Dict[str, Any]],
        project_ids: List[int],
        text_search: Optional[str] = None,
        page: int = 1,
        page_size: int = 25,
    ) -> Page:
        """Perform an advanced, server-paginated search with structured filters.

        Args:
            filters: List of filter component dicts matching CustomQueryRequestDto, e.g.
                [{"Filter": "properties", "Operator": "LIKE", "Value": "active"},
                 {"Filter": "priority", "Operator": ">", "Value": "5", "Connector": "AND"}]
            project_ids: Project IDs to search across
            text_search: Optional full text search phrase
            page: Page number (1-indexed)
            page_size: Results per page (server max is 500)

        Returns:
            Paginated search results
        """
        paging.check_page_size(page_size)
        if page < 1:
            raise ValueError("page must be 1 or greater")

        params: Dict[str, Any] = {
            "projects": project_ids,
            "PageNumber": page,
            "PageSize": page_size,
        }
        if text_search:
            params["textSearch"] = text_search

        response = self._client._request(
            "POST",
            f"/organizations/{self._client.config.organization_id}/query/records/advanced/paginated",
            params=params,
            json=filters,
        )

        return self._parse_paginated_results(response.json())

    def by_tags(
        self, tags: List[str], match_all: bool = False, page: int = 1, page_size: int = 100
    ) -> Page[Item]:
        """Search for items by tags.

        Looks the tag names up among the project's tags (it never creates a tag) and asks
        ``GET .../records/by-tags`` for the records with those tag IDs. That route returns every
        match and has no paging of its own, so the pages are cut here, ordered by item ID.

        Args:
            tags: List of tag names to search for. Blank and repeated names are ignored.
            match_all: If True, items must have all tags; if False, any tag matches
            page: Page number (1-indexed)
            page_size: Number of results per page (at least 1; the server's 500 cap does not apply)

        Returns:
            Paginated search results. A name that is not a tag of the project matches nothing:
            it is skipped when any tag may match, and makes the result empty when ``match_all``.
            An empty ``tags`` list gives an empty page.

        Raises:
            ValueError: If ``page`` or ``page_size`` is less than 1

        Example:
            ```python
            # Find items with any of these tags
            results = client.search.by_tags(["important", "urgent"])

            # Find items with all of these tags
            results = client.search.by_tags(["important", "urgent"], match_all=True)
            ```
        """
        paging.check_client_paging(page, page_size)
        names = paging.clean_tag_names(tags)
        ids: List[int] = []
        if names:
            project_tags = self._client.tags.list()
            ids = paging.tag_ids_to_query(names, project_tags, match_all)

        records: List[Any] = []
        for group in paging.tag_id_groups(ids, match_all):
            response = api_get_records_by_tags.sync_detailed(
                self._client.config.organization_id,
                self._client.config.project_id,
                client=self._generated(),
                tag_ids=list(group),
            )
            if not isinstance(response.parsed, list):
                raise StorageClientError(
                    f"Unexpected tag search response (HTTP {int(response.status_code)})"
                )
            records.extend(response.parsed)

        return paging.records_page(records, page, page_size)

    def recent(self, limit: int = 100) -> List[Item]:
        """Get the most recently updated items in the active project, newest first.

        Pages through ``GET /organizations/{org}/query/records/paginated`` sorted by date,
        ``MAX_PAGE_SIZE`` items at a time, until ``limit`` items are collected or the server
        has no further page.

        Args:
            limit: Maximum number of items to return (at least 1)

        Returns:
            List of recent items, most recently updated first

        Raises:
            ValueError: If ``limit`` is less than 1

        Example:
            ```python
            recent_items = client.search.recent(limit=50)
            ```
        """
        if limit < 1:
            raise ValueError(f"limit must be 1 or greater for search.recent, got {limit}")

        page_size = min(limit, paging.MAX_PAGE_SIZE)
        items: List[Item] = []
        page = 1
        while len(items) < limit:
            response = self._client._request(
                "GET",
                f"/organizations/{self._client.config.organization_id}/query/records/paginated",
                params={
                    "projectIds": [self._client.config.project_id],
                    "sortBy": paging.SORT_DATE_NEW,
                    "PageNumber": page,
                    "PageSize": page_size,
                },
            )
            result = self._parse_paginated_results(response.json())
            items.extend(result.items)
            # An empty page ends paging even if the server claims a next one, so a server
            # that never stops cannot hang the loop.
            if not result.items or not result.page_info.has_next:
                break
            page += 1

        return items[:limit]

    def _parse_search_results(
        self, item_list: List[Dict[str, Any]], page: int, page_size: int
    ) -> Page[Item]:
        """Parse a list of search results into a Page (the total is the list's length)."""
        total_count = len(item_list)

        items = [self._parse_item(item_data) for item_data in item_list]

        page_info = PageInfo(
            page_number=page,
            page_size=page_size,
            total_count=total_count,
            has_next=page * page_size < total_count,
            has_previous=page > 1,
        )

        return Page(items=items, page_info=page_info)

    def _parse_paginated_results(self, data: Any) -> Page[Item]:
        """Parse a ``PaginatedResponse<QueryRecordViewResponseDto>`` into a ``Page[Item]``."""
        return parse_paginated(data, "query/records/paginated", self._parse_item)

    def _parse_item(self, data: Dict[str, Any]) -> Item:
        """Parse one search result through the generated ``QueryRecordViewResponseDto``.

        Search results carry ``properties`` and ``tags`` as JSON strings; ``Item.from_generated``
        decodes both.
        """
        return Item.from_generated(QueryRecordViewResponseDto.from_dict(data))
