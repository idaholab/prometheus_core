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

The vocabulary:

* **Resources** are singular snake_case nouns, one per kind of Prometheus object.
* **Actions** are the four CRUD operations, each mapped to its HTTP methods:
  ``create`` (POST), ``read`` (GET, including lists), ``update`` (PATCH or PUT on an
  existing object, including archiving it) and ``delete`` (DELETE). Keeping them separate
  lets a role edit something without being able to delete it; a role that should
  do both holds both.

Adding a resource is cheap: a migration inserts it and its permissions. Changing the
actions is not, because every role and route check refers to them, so they are fixed
here rather than grown per resource.

RBAC covers access to Prometheus's own resources only. Agents aren't in the catalog:
per-user agent access is ABAC, through sensitivity tags (PPLT-705).
"""

from __future__ import annotations

from typing import Final

# Actions
CREATE: Final = "create"
READ: Final = "read"
UPDATE: Final = "update"
DELETE: Final = "delete"

ACTIONS: Final = (CREATE, READ, UPDATE, DELETE)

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
# (app/routers/permissions.py), so granting any other action on it would mean nothing.
PERMISSIONS: Final = tuple(
    (resource, action) for resource in RESOURCES for action in ACTIONS if resource != PERMISSION or action == READ
)
