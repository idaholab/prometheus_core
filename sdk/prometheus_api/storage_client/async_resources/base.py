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

"""Base resource class for asynchronous API operations."""

from typing import TYPE_CHECKING, Any

from ..nexus_routing import generated_client

if TYPE_CHECKING:
    from ..async_client import AsyncStorageClient


class AsyncBaseResource:
    """Base class for all asynchronous resource handlers.

    Provides common functionality and access to the client instance.
    """

    def __init__(self, client: "AsyncStorageClient"):
        self._client = client

    @property
    def _base_path(self) -> str:
        """Get the base API path including organization and project."""
        return (
            f"/organizations/{self._client.config.organization_id}"
            f"/projects/{self._client.config.project_id}"
        )

    def _scope(self) -> tuple:
        """The organization and project IDs this client is bound to."""
        config = self._client.config
        return config.organization_id, config.project_id

    def _generated(self) -> Any:
        """The generated Nexus client whose requests go through this client's ``_request``."""
        return generated_client(self._client, asynchronous=True)
