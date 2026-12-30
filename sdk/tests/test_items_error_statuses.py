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

"""Item calls that discard the answer must still raise on an error status (no network).

``delete``, ``add_tags`` and ``remove_tags`` ignore the generated operation's parsed answer, so
they rely on the storage client's ``_request`` raising on a non-2xx status. These tests use the
real client over a mock transport (not the scripted fake, which never raises) to keep it so.
"""

from __future__ import annotations

import httpx
import pytest

from prometheus_api.storage_client.exceptions import APIError, ItemNotFoundError

from .test_client_errors import async_client, sync_client

TAG_LIST = [{"id": 11, "name": "t"}]


def handler_failing_writes(status: int):
    """Serve the tag list, and answer every other request with ``status``."""

    def handler(request: httpx.Request) -> httpx.Response:
        if request.method == "GET":
            return httpx.Response(200, json=TAG_LIST)
        return httpx.Response(status, json={"error": "nope"})

    return handler


CASES = [(404, ItemNotFoundError), (500, APIError)]


@pytest.mark.parametrize("status, expected", CASES)
@pytest.mark.parametrize(
    "method, args", [("delete", (5,)), ("add_tags", (5, ["t"])), ("remove_tags", (5, ["t"]))]
)
def test_sync_discarded_answers_still_raise_on_error_status(status, expected, method, args):
    client = sync_client(handler_failing_writes(status), max_retries=0)
    with pytest.raises(expected):
        getattr(client.items, method)(*args)


@pytest.mark.parametrize("status, expected", CASES)
@pytest.mark.parametrize(
    "method, args", [("delete", (5,)), ("add_tags", (5, ["t"])), ("remove_tags", (5, ["t"]))]
)
async def test_async_discarded_answers_still_raise_on_error_status(status, expected, method, args):
    client = async_client(handler_failing_writes(status), max_retries=0)
    with pytest.raises(expected):
        await getattr(client.items, method)(*args)
