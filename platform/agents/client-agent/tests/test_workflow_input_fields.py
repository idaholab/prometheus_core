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

"""Unit tests for workflow input field metadata precedence (override, then schema, then path)."""

from __future__ import annotations

import importlib.util
import sys
from pathlib import Path
from typing import Any, Dict, Optional, get_args

import pytest
import yaml

from capability_cache import AgentCapability
from workflow_library.compiler import compile_workflow
from workflow_library import input_fields
from workflow_library.input_fields import describe_inputs
from workflow_library.registry import WorkflowRegistry

SKILL_ID = "analyze_thermal"
BACKEND_CONTRACT = Path(__file__).resolve().parents[3] / "backend" / "app" / "contract.py"


def _load_backend_contract() -> Any:
    """Load the backend wire contract from its file; it imports only pydantic and the standard library."""
    spec = importlib.util.spec_from_file_location("_backend_wire_contract", BACKEND_CONTRACT)
    assert spec is not None and spec.loader is not None, f"cannot load {BACKEND_CONTRACT}"
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


_BACKEND = _load_backend_contract()
WorkflowInputField = _BACKEND.WorkflowInputField


def test_field_input_types_match_the_backend_wire_list() -> None:
    # A hand copy (the client-agent does not import the backend); this catches drift.
    assert input_fields._FIELD_INPUT_TYPES == frozenset(get_args(_BACKEND.FieldInputType))


def _capability(input_schema: Dict[str, Any]) -> AgentCapability:
    return AgentCapability(
        agent_id=f"{SKILL_ID}-agent",
        agent_name=f"{SKILL_ID} agent",
        agent_url=f"http://{SKILL_ID}:8000",
        skill_id=SKILL_ID,
        skill_name=SKILL_ID,
        description=f"Skill {SKILL_ID}",
        input_schema=input_schema,
    )


def _workflow_raw(required: list[str], overrides: Dict[str, Dict[str, Any]]) -> Dict[str, Any]:
    return {
        "id": "input_fields_test",
        "name": "Input Fields Test",
        "version": "1.0.0",
        "description": "test",
        "matching": {"patterns": ["input fields"]},
        "inputs": {"required": required},
        "execution": {"mode": "sequential", "on_error": "fail_fast"},
        "steps": [{"id": "analyze", "skill_id": SKILL_ID}],
        "ui": {"input_overrides": overrides},
    }


@pytest.mark.parametrize(
    ("path", "override", "schema_property", "expected"),
    [
        pytest.param(
            "temperature_c",
            {"label": "Coolant temperature"},
            {"type": "number", "title": "Temperature"},
            {"label": "Coolant temperature", "input_type": "number"},
            id="override_label_beats_schema_title",
        ),
        pytest.param(
            "temperature_c",
            {"type": "textarea", "unit": "K", "example": 600},
            {"type": "string", "unit": "C", "example": 300},
            {"input_type": "textarea", "unit": "K", "example": 600, "options": None},
            id="override_type_unit_example_beat_schema",
        ),
        pytest.param(
            "temperature_c",
            {"options": [{"label": "Low", "value": "low"}]},
            {"type": "number", "enum": ["high"]},
            {"input_type": "select", "options": [{"label": "Low", "value": "low"}]},
            id="override_options_beat_schema_enum_and_number_type_gives_select",
        ),
        pytest.param(
            "material_id",
            None,
            {"type": "string", "enum": ["316L", 2]},
            {
                "input_type": "select",
                "options": [{"label": "316L", "value": "316L"}, {"label": "2", "value": "2"}],
            },
            id="schema_enum_gives_select_with_label_value_options",
        ),
        pytest.param(
            "coolant",
            None,
            {"enum": ["a", "b"]},
            {"input_type": "select", "options": [{"label": "a", "value": "a"}, {"label": "b", "value": "b"}]},
            id="schema_enum_without_type_gives_select",
        ),
        pytest.param(
            "loop_count",
            None,
            {"type": "number", "enum": [1, 2]},
            {"input_type": "select", "options": [{"label": "1", "value": "1"}, {"label": "2", "value": "2"}]},
            id="schema_enum_with_number_type_gives_select_with_string_options",
        ),
        pytest.param(
            "operating_hours",
            None,
            {"type": "integer"},
            {"input_type": "number", "step": 1},
            id="integer_gives_number_with_step_1",
        ),
        pytest.param(
            "temperature_c",
            None,
            {"type": "float"},
            {"input_type": "number", "step": None},
            id="float_gives_number_without_step",
        ),
        pytest.param(
            "scram_enabled",
            None,
            {"type": "boolean"},
            {"input_type": "checkbox"},
            id="boolean_gives_checkbox",
        ),
        pytest.param(
            "pressure_mpa",
            None,
            {"type": "number", "description": "Primary pressure", "x-unit": "MPa", "examples": [15.5, 7.0]},
            {"unit": "MPa", "example": 15.5, "help": "Primary pressure"},
            id="x_unit_and_examples_0_fill_unit_and_example_and_help_has_no_unit",
        ),
        pytest.param(
            "pressure_mpa",
            None,
            {"type": "number", "minimum": 0, "maximum": 1000},
            {"min": 0, "max": 1000},
            id="minimum_and_maximum_fill_min_and_max",
        ),
        pytest.param(
            "context.flux",
            None,
            {"type": "number", "title": "Neutron flux"},
            {"label": "Neutron flux", "input_type": "number"},
            id="dotted_path_falls_back_to_part_after_first_dot",
        ),
        pytest.param(
            "geometry",
            None,
            {"type": "vector3"},
            {"input_type": "text"},
            id="unknown_type_gives_text",
        ),
        pytest.param(
            "pressure_mpa",
            None,
            {"type": "number", "minimum": "0 K", "maximum": True},
            {"min": None, "max": None},
            id="non_numeric_minimum_and_bool_maximum_give_null",
        ),
        pytest.param(
            "pressure_mpa",
            None,
            {"type": "number", "title": 7},
            {"label": "Pressure Mpa"},
            id="numeric_title_is_skipped_for_path_label",
        ),
        pytest.param(
            "pressure_mpa",
            None,
            {"type": "number", "unit": ["C"], "x-unit": "MPa"},
            {"unit": "MPa"},
            id="list_unit_is_skipped_for_next_unit_key",
        ),
        pytest.param(
            "pressure_mpa",
            None,
            {"type": "number", "description": 3},
            {"help": None},
            id="non_string_description_gives_null_help",
        ),
        pytest.param(
            "context.pressure_mpa",
            None,
            None,
            {
                "id": "context.pressure_mpa",
                "label": "Pressure Mpa",
                "input_type": "text",
                "required": True,
                "options": None,
                "default": None,
                "help": None,
                "placeholder": None,
                "rows": None,
                "min": None,
                "max": None,
                "step": None,
                "unit": None,
                "example": None,
            },
            id="no_override_no_schema_gives_path_label_and_null_help",
        ),
    ],
)
def test_describe_inputs_takes_override_then_schema_then_path(
    path: str,
    override: Optional[Dict[str, Any]],
    schema_property: Optional[Dict[str, Any]],
    expected: Dict[str, Any],
) -> None:
    properties = {path.split(".")[-1]: schema_property} if schema_property else {}
    capabilities = {SKILL_ID: _capability({"type": "object", "properties": properties})}
    workflow = compile_workflow(
        raw=_workflow_raw([path], {path: override} if override else {}),
        source_path=Path("test.yaml"),
        capabilities_by_skill=capabilities,
        strict=True,
    )

    described = describe_inputs(workflow, capabilities)

    assert described["optional"] == []
    assert len(described["required"]) == 1
    field = described["required"][0]
    assert {key: field[key] for key in expected} == expected
    WorkflowInputField.model_validate(field)


def test_build_input_form_keeps_fallback_description_unit_suffix_and_source(tmp_path: Path) -> None:
    raw = _workflow_raw(
        ["context.temperature_c", "context.pressure_mpa", "material_id"],
        {
            "context.temperature_c": {
                "label": "Coolant temperature",
                "description": "Operating coolant temperature.",
                "type": "number",
                "unit": "C",
            }
        },
    )
    (tmp_path / "input_fields_test.yaml").write_text(yaml.safe_dump(raw), encoding="utf-8")
    input_schema = {
        "type": "object",
        "properties": {
            "context": {
                "type": "object",
                "properties": {
                    "temperature_c": {"type": "number", "title": "Temperature", "description": "Temperature"},
                    "pressure_mpa": {"type": "number", "title": "System pressure", "x-unit": "MPa"},
                },
            }
        },
    }
    capabilities = [_capability(input_schema)]

    registry = WorkflowRegistry(workflows_dir=str(tmp_path), strict=True)
    refresh_result = registry.refresh(capabilities)
    assert refresh_result["errors"] == []

    form = registry.build_input_form(
        workflow_id="input_fields_test",
        version="1.0.0",
        capabilities_by_skill={cap.skill_id: cap for cap in capabilities},
        params={},
        context={},
    )

    assert form == {
        "workflow_id": "input_fields_test",
        "workflow_version": "1.0.0",
        "fields": [
            {
                "field": "context.temperature_c",
                "label": "Coolant temperature",
                "description": "Operating coolant temperature. Unit: C.",
                "type": "number",
                "required": True,
                "options": None,
                "unit": "C",
                "source": "workflow_override",
            },
            {
                "field": "context.pressure_mpa",
                "label": "System pressure",
                "description": "Provide value for context.pressure_mpa Unit: MPa.",
                "type": "number",
                "required": True,
                "options": None,
                "unit": "MPa",
                "source": "agent_card",
            },
            {
                "field": "material_id",
                "label": "Material Id",
                "description": "Provide value for material_id",
                "type": "text",
                "required": True,
                "options": None,
                "unit": None,
                "source": "fallback",
            },
        ],
    }
