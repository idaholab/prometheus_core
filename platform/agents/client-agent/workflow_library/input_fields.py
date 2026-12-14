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

"""Describe workflow inputs as form fields (pure, no I/O).

Per input path, `ui.input_overrides` wins, then the skill `inputSchema` property, then a
label derived from the path.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import TYPE_CHECKING, Any, Dict, List, Optional, Tuple

from param_schema import flatten_schema_properties
from .schema import CompiledWorkflow

if TYPE_CHECKING:
    from capability_cache import AgentCapability
else:
    AgentCapability = Any

# The names of the backend wire `FieldInputType` (platform/backend/app/contract.py).
_FIELD_INPUT_TYPES = frozenset(
    {"text", "number", "email", "password", "date", "datetime", "textarea", "select", "checkbox"}
)
_NUMBER_TYPES = frozenset({"number", "float", "integer"})


@dataclass(frozen=True)
class InputMetadata:
    """The merged metadata of one workflow input path."""

    label: str
    description: Optional[str]
    type: str
    unit: Optional[str]
    options: Optional[List[Any]]
    example: Any
    minimum: Optional[float]
    maximum: Optional[float]
    source: str


def skill_input_properties(
    workflow: CompiledWorkflow,
    capabilities_by_skill: Dict[str, AgentCapability],
) -> Dict[str, Dict[str, Any]]:
    """Return the flattened `inputSchema` properties of every step skill, by dotted path."""
    properties: Dict[str, Dict[str, Any]] = {}
    for step in workflow.definition.steps:
        cap = capabilities_by_skill.get(step.skill_id)
        if not cap:
            continue
        properties.update(flatten_schema_properties(cap.input_schema))
    return properties


def _first_text(*values: Any) -> Optional[str]:
    """Return the first non-empty string; a schema value of another type is skipped."""
    return next((value for value in values if isinstance(value, str) and value), None)


def _number(value: Any) -> Optional[float]:
    """Return a schema bound if it is a number (a bool is not), else None."""
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return value
    return None


def input_metadata(workflow: CompiledWorkflow, path: str, properties: Dict[str, Dict[str, Any]]) -> InputMetadata:
    """Return the metadata of one input path: `ui.input_overrides` first, then the skill
    `inputSchema` property, then a label derived from the path."""
    override = workflow.definition.ui.input_overrides.get(path)
    prop = properties.get(path)
    if not prop and "." in path:
        prop = properties.get(path.split(".", 1)[1])
    prop = prop or {}

    examples = prop.get("examples")
    example = override.example if override and override.example is not None else prop.get("example")
    if example is None and isinstance(examples, list) and examples:
        example = examples[0]

    return InputMetadata(
        label=(
            _first_text(override.label if override else None, prop.get("title"))
            or path.split(".")[-1].replace("_", " ").title()
        ),
        description=_first_text(override.description if override else None, prop.get("description")),
        type=(override.type if override else None) or prop.get("type") or "text",
        unit=_first_text(override.unit if override else None, prop.get("unit"), prop.get("x_unit"), prop.get("x-unit")),
        options=(override.options if override and override.options else prop.get("enum")),
        example=example,
        minimum=_number(prop.get("minimum")),
        maximum=_number(prop.get("maximum")),
        source=(
            "workflow_override"
            if override and (override.label or override.description or override.type)
            else ("agent_card" if prop else "fallback")
        ),
    )


def _select_options(options: List[Any]) -> List[Dict[str, str]]:
    """Return each option as a `{label, value}` pair of strings."""
    pairs: List[Dict[str, str]] = []
    for option in options:
        if isinstance(option, dict):
            value = str(option.get("value", option.get("label", "")))
            pairs.append({"label": str(option.get("label", value)), "value": value})
        else:
            pairs.append({"label": str(option), "value": str(option)})
    return pairs


def _input_field(path: str, required: bool, metadata: InputMetadata) -> Dict[str, Any]:
    raw_type = str(metadata.type).strip().lower()
    if metadata.options:
        input_type = "select"
    elif raw_type in _FIELD_INPUT_TYPES:
        input_type = raw_type
    elif raw_type in _NUMBER_TYPES:
        input_type = "number"
    elif raw_type == "boolean":
        input_type = "checkbox"
    else:
        input_type = "text"

    return {
        "id": path,
        "label": metadata.label,
        "input_type": input_type,
        "required": required,
        "options": _select_options(metadata.options) if metadata.options else None,
        "default": None,
        "help": metadata.description,
        "placeholder": None,
        "rows": None,
        "min": metadata.minimum,
        "max": metadata.maximum,
        "step": 1 if raw_type == "integer" else None,
        "unit": metadata.unit,
        "example": metadata.example,
    }


def input_paths(workflow: CompiledWorkflow) -> Tuple[List[str], List[str]]:
    """Return `(required, optional)`, the input paths in the order every form lists them.

    `required` is `workflow.required_input_paths` in the declared order of `inputs.required`,
    then the paths the compiler added, sorted; `optional` is `inputs.optional` minus `required`.
    """
    inputs = workflow.definition.inputs
    required_paths = list(dict.fromkeys(inputs.required))
    required_paths += sorted(set(workflow.required_input_paths) - set(required_paths))
    optional_paths = [path for path in dict.fromkeys(inputs.optional) if path not in required_paths]
    return required_paths, optional_paths


def describe_inputs(
    workflow: CompiledWorkflow,
    capabilities_by_skill: Dict[str, AgentCapability],
) -> Dict[str, List[Dict[str, Any]]]:
    """Return `{"required": [...], "optional": [...]}`, one backend wire `WorkflowInputField` dict
    per path of `input_paths`, with every key present."""
    required_paths, optional_paths = input_paths(workflow)
    properties = skill_input_properties(workflow, capabilities_by_skill)
    return {
        "required": [_input_field(path, True, input_metadata(workflow, path, properties)) for path in required_paths],
        "optional": [_input_field(path, False, input_metadata(workflow, path, properties)) for path in optional_paths],
    }
