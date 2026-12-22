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

"""Route the generated Nexus client's HTTP calls through the storage client.

Generated operations call ``client.get_httpx_client().request(...)`` and
``client.get_async_httpx_client().request(...)``. The httpx clients built here route those
calls through the storage client's own ``_request``, so authentication, token refresh,
retries and the mapping of HTTP errors to storage exceptions stay in one place. Because
``_request`` raises on non-2xx statuses, generated operations only ever parse successes.
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any, Dict, Tuple

import httpx
from deeplynx_nexus_client import Client
from urllib.parse import urlsplit

from .exceptions import StorageClientError

if TYPE_CHECKING:
    from .async_client import AsyncStorageClient
    from .client import StorageClient


def _relative_path(url: Any) -> str:
    """Return ``url`` as a path under the storage client's ``base_url``.

    ``_request`` sends the path to an httpx client that carries ``base_url``, and httpx ignores
    ``base_url`` for an absolute URL, so an absolute (or ``//host``) URL would go to another host
    with the storage client's ``Authorization`` header attached. Generated operations only emit
    relative paths; refuse anything else instead of sending it.
    """
    text = str(url)
    parts = urlsplit(text)
    if parts.scheme or parts.netloc or not text.startswith("/") or text.startswith("//"):
        raise StorageClientError(
            f"Refusing to send a generated request to a non-relative URL: {text!r}"
        )
    return text


def generated_request(operation: Any, *args: Any, **kwargs: Any) -> Tuple[str, str, Dict[str, Any]]:
    """``(method, path, request kwargs)`` from a generated operation's ``_get_kwargs``.

    The path goes through ``_relative_path``, so a generated absolute URL is refused.
    """
    built = operation._get_kwargs(*args, **kwargs)
    method, url = built.pop("method"), built.pop("url")
    return str(method).upper(), _relative_path(url), built


class _RoutedClient(httpx.Client):
    """An httpx client whose requests are sent by ``StorageClient._request``."""

    def __init__(self, owner: "StorageClient"):
        super().__init__()
        self._owner = owner

    def request(self, method: str, url: Any, **kwargs: Any) -> httpx.Response:  # type: ignore[override]
        return self._owner._request(str(method).upper(), _relative_path(url), **kwargs)


class _RoutedAsyncClient(httpx.AsyncClient):
    """An httpx async client whose requests are sent by ``AsyncStorageClient._request``."""

    def __init__(self, owner: "AsyncStorageClient"):
        super().__init__()
        self._owner = owner

    async def request(self, method: str, url: Any, **kwargs: Any) -> httpx.Response:  # type: ignore[override]
        return await self._owner._request(str(method).upper(), _relative_path(url), **kwargs)


def generated_client(owner: Any, *, asynchronous: bool = False) -> Any:
    """Return a generated ``Client`` whose requests go through ``owner._request``.

    The result is cached on ``owner`` (one per sync or async owner).
    """
    cached = getattr(owner, "_generated_client", None)
    if cached is not None:
        return cached
    client = Client(base_url=owner.config.base_url)
    if asynchronous:
        client.set_async_httpx_client(_RoutedAsyncClient(owner))
    else:
        client.set_httpx_client(_RoutedClient(owner))
    owner._generated_client = client
    return client


def close_generated_client(owner: Any) -> None:
    """Close the generated client cached on ``owner`` (sync) and forget it."""
    cached = getattr(owner, "_generated_client", None)
    owner._generated_client = None
    if cached is not None:
        cached.get_httpx_client().close()


async def aclose_generated_client(owner: Any) -> None:
    """Close the generated client cached on ``owner`` (async) and forget it."""
    cached = getattr(owner, "_generated_client", None)
    owner._generated_client = None
    if cached is not None:
        await cached.get_async_httpx_client().aclose()
