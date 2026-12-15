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

"""The names in the permission catalog, as code refers to them.

Route checks (PPLT-489) name a resource and an action from here, never a string
literal, so a typo fails at import rather than as a 403 for every caller. The
migrations seed the same names into ``resources``, ``actions`` and ``permissions``,
and ``tests/test_permission_catalog.py`` fails if the two drift apart.

The vocabulary follows DeepLynx Nexus, so a permission reads the same in both
systems:

* **Resources** are singular snake_case nouns, using Nexus's name wherever both
  systems have the same object.
* **Actions** are Nexus's three: ``read`` covers viewing and listing; ``write``
  covers creating **and deleting**; ``update`` covers changing an existing object.
  There is no separate delete action, so a role that can create something can also
  delete it.

Adding a resource is cheap: a migration inserts it and its permissions. Changing the
actions is not, because every role and route check refers to them, so they are fixed
here rather than grown per resource.

RBAC covers access to Prometheus's own resources only. Agents aren't in the catalog:
per-user agent access is ABAC, through sensitivity tags (PPLT-705).
"""

from __future__ import annotations

from typing import Final

# Actions
READ: Final = "read"
WRITE: Final = "write"
UPDATE: Final = "update"

ACTIONS: Final = (READ, WRITE, UPDATE)

# Resources
ARTIFACT: Final = "artifact"
ORGANIZATION: Final = "organization"
PERMISSION: Final = "permission"
PROJECT: Final = "project"
ROLE: Final = "role"
USER: Final = "user"
WORKFLOW: Final = "workflow"

RESOURCES: Final = (ARTIFACT, ORGANIZATION, PERMISSION, PROJECT, ROLE, USER, WORKFLOW)

# Every resource takes every action, except the catalog itself: it's read-only
# (app/routers/permissions.py), so granting write or update on it would mean nothing.
PERMISSIONS: Final = tuple(
    (resource, action) for resource in RESOURCES for action in ACTIONS if resource != PERMISSION or action == READ
)
