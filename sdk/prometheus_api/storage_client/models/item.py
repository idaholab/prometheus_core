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

"""Item models for the storage client."""

import json
import logging
from typing import Any, Dict, List, Optional
from datetime import datetime
from deeplynx_nexus_client.models import (
    CreateRecordRequestDto,
    JsonObject,
    RecordResponseDto,
    RecordTagDto,
    UpdateRecordRequestDto,
)
from deeplynx_nexus_client.types import Unset
from pydantic import BaseModel, Field

from ..exceptions import StorageClientError

logger = logging.getLogger(__name__)


class Tag(BaseModel):
    """Represents a tag associated with an item."""

    id: Optional[int] = Field(None, description="Tag ID")
    name: str = Field(..., description="Tag name")

    model_config = {"from_attributes": True}


class ItemBase(BaseModel):
    """Base model for item data."""

    name: str = Field(..., description="Item name")
    description: Optional[str] = Field(None, description="Item description")
    properties: Dict[str, Any] = Field(
        default_factory=dict, description="Custom properties/metadata for the item"
    )
    class_id: Optional[int] = Field(None, description="Class identifier for the item")
    original_id: Optional[str] = Field(None, description="Original identifier from source system")

    model_config = {"from_attributes": True}


class ItemCreate(ItemBase):
    """Model for creating a new item."""

    tags: Optional[List[str]] = Field(
        default=None, description="List of tag names to associate with the item"
    )

    def to_generated(self, original_id: str) -> Any:
        """Build a generated ``CreateRecordRequestDto``.

        Nexus rejects an empty description, so the name is used when none is given.
        """
        optional: Dict[str, Any] = {}
        if self.class_id:
            optional["class_id"] = self.class_id
        return CreateRecordRequestDto(
            name=self.name,
            description=self.description or self.name,
            properties=JsonObject.from_dict(self.properties),
            original_id=original_id,
            **optional,
        )


class ItemUpdate(BaseModel):
    """Model for updating an existing item. All fields are optional."""

    name: Optional[str] = Field(None, description="Item name")
    description: Optional[str] = Field(None, description="Item description")
    properties: Optional[Dict[str, Any]] = Field(None, description="Custom properties/metadata")
    class_id: Optional[int] = Field(None, description="Class identifier")
    original_id: Optional[str] = Field(None, description="Original identifier")

    model_config = {"from_attributes": True}

    def to_generated(self) -> Any:
        """Build a generated ``UpdateRecordRequestDto`` holding only the provided fields."""

        fields: Dict[str, Any] = {}
        if self.name is not None:
            fields["name"] = self.name
        if self.description is not None:
            fields["description"] = self.description
        if self.properties is not None:
            fields["properties"] = JsonObject.from_dict(self.properties)
        if self.class_id is not None:
            fields["class_id"] = self.class_id
        if self.original_id is not None:
            fields["original_id"] = self.original_id
        return UpdateRecordRequestDto(**fields)


class Item(ItemBase):
    """Full item model including system fields."""

    id: int = Field(..., description="Item ID")
    created_at: datetime = Field(..., description="Creation timestamp")
    updated_at: datetime = Field(..., description="Last update timestamp")
    tags: List[Tag] = Field(default_factory=list, description="Associated tags")

    # System fields (from DeepLynx)
    metatype_id: Optional[int] = Field(None, description="Internal metatype identifier")
    metatype_name: Optional[str] = Field(None, description="Internal metatype name")
    data_source_id: Optional[int] = Field(None, description="Source data identifier")

    model_config = {"from_attributes": True}

    @classmethod
    def from_generated(cls, dto: Any) -> "Item":
        """Build an item from a generated ``RecordResponseDto``.

        Unset fields become ``None`` (or the defaults of the hand-written parser): Nexus sends
        ``properties`` as a JSON string, which is decoded here (an invalid string becomes
        ``{}``); ``className`` is not a declared field of the DTO, so it is read from the
        extra properties; and ``lastUpdatedAt`` is used for both timestamps, falling back to now.
        """

        properties = value_of(dto, "properties") or {}
        if isinstance(properties, str):
            properties = _loads_json(properties, {}, "properties")
        if not isinstance(properties, dict):
            properties = {}

        timestamp = value_of(dto, "last_updated_at") or datetime.now()
        class_id = value_of(dto, "class_id")
        data_source_id = value_of(dto, "data_source_id")
        tags = _tags_from_generated(value_of(dto, "tags"))
        return cls(
            id=_int(dto.id, "id"),
            name=value_of(dto, "name") or "",
            description=value_of(dto, "description"),
            properties=properties,
            class_id=_optional_int(class_id, "class id"),
            original_id=value_of(dto, "original_id"),
            created_at=timestamp,
            updated_at=timestamp,
            tags=tags,
            metatype_id=_optional_int(class_id, "class id"),
            metatype_name=(getattr(dto, "additional_properties", None) or {}).get("className"),
            data_source_id=_optional_int(data_source_id, "data source id"),
        )


def _int(value: Any, what: str) -> int:
    """Convert a generated id field to ``int``, or raise ``StorageClientError`` naming the field.

    The message names only the field, never the value, so a bad answer can't leak into logs.
    """
    try:
        return int(value)
    except (TypeError, ValueError):
        raise StorageClientError(f"Record answer has no usable {what}") from None


def _optional_int(value: Any, what: str) -> Optional[int]:
    return None if value is None else _int(value, what)


# Longest JSON string decoded from a server answer; a longer one is treated as malformed.
MAX_JSON_STRING_CHARS = 1_000_000


def _loads_json(text: str, default: Any, what: str) -> Any:
    """Decode a JSON string from the server, returning ``default`` if it is malformed.

    Over-long and deeply nested strings (which raise ``RecursionError``) count as malformed,
    so a hostile or buggy answer can't crash the caller. A malformed value is logged as a
    warning naming ``what`` and the string's length, never its content.
    """
    if len(text) > MAX_JSON_STRING_CHARS:
        logger.warning("Ignoring over-long JSON in record %s (%d characters)", what, len(text))
        return default
    try:
        return json.loads(text)
    except (ValueError, RecursionError) as exc:
        logger.warning(
            "Ignoring malformed JSON in record %s (%d characters, %s)",
            what,
            len(text),
            type(exc).__name__,
        )
        return default


def record_from_raw(data: Dict[str, Any]) -> RecordResponseDto:
    """Parse one raw record dict into a generated ``RecordResponseDto``, tolerating odd values.

    The generated parser fails on a null ``tags``, ``labels``, ``description`` or
    ``lastUpdatedAt`` (it iterates, takes ``len`` of, or ``isoparse``s them), and on an
    unparseable ``lastUpdatedAt``. Null values are dropped (treated as absent) and an
    unparseable ``lastUpdatedAt`` is dropped, as the hand-written parser did, so one odd record
    does not fail a whole page.
    """
    record = {k: v for k, v in data.items() if v is not None}
    try:
        return RecordResponseDto.from_dict(record)
    except (TypeError, ValueError, OverflowError):
        if "lastUpdatedAt" not in record:
            raise
        del record["lastUpdatedAt"]
        return RecordResponseDto.from_dict(record)


def _tags_from_generated(raw: Any) -> List[Tag]:
    """Tags from a generated DTO: a list of tag DTOs (record) or a JSON string (query view)."""
    if isinstance(raw, str):
        raw = _loads_json(raw, [], "tags")
    if not isinstance(raw, list):
        return []
    tags = []
    for entry in raw:
        if isinstance(entry, dict):
            tags.append(Tag(id=entry.get("id"), name=entry.get("name") or ""))
        elif isinstance(entry, RecordTagDto):
            tags.append(Tag(id=value_of(entry, "id"), name=value_of(entry, "name") or ""))
        # Anything else (a number, a string, null, a nested list) is not a tag: skip it, so a
        # malformed answer gives no tag rather than a tag with an empty name.
    return tags


def value_of(obj: Any, name: str) -> Any:
    """Return an attribute of a generated DTO, or ``None`` when it is ``UNSET``."""
    found = getattr(obj, name, None)
    return None if isinstance(found, Unset) else found


class BulkItemCreate(BaseModel):
    """Wrapper for bulk item creation operations."""

    items: List[ItemCreate] = Field(..., description="List of items to create")

    model_config = {"from_attributes": True}
