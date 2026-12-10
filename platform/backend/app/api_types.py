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

"""Constrained field types shared by the API's request and response models.

Each type carries its bounds once, so every model that uses it validates and documents
the same rule. The organization and project routers use them; later routers should too,
rather than restating the bounds.
"""

from __future__ import annotations

from typing import Annotated

from pydantic import Field, StringConstraints

# A display name. Leading and trailing spaces are dropped before the length check, so
# "   " is rejected.
Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)]

# A DeepLynx id: DeepLynx ids are int64 and start at 1, and the columns are BIGINT. Without
# the bound, a larger value passes validation and fails in Postgres as a 500. The server
# checks the bound exactly; FastAPI writes the maximum to openapi.json as a float, so the
# schema also says format int64, which client generators read as a 64-bit integer.
DeepLynxId = Annotated[int, Field(ge=1, le=2**63 - 1, json_schema_extra={"format": "int64"})]
