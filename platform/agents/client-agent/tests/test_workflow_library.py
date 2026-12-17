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

"""Unit tests for workflow library compile/execute behavior."""

from __future__ import annotations

import asyncio
import logging
from dataclasses import dataclass, field
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Any, Dict

import pytest

from workflow_library.compiler import WorkflowCompileError, compile_workflow
from workflow_library.executor import execute_workflow
from workflow_library.naming import find_workflow_by_command, workflow_tool_name
from workflow_library.registry import WorkflowRegistry


@dataclass
class _Capability:
    """Minimal capability shape required by workflow compiler/registry."""

    agent_id: str
    agent_name: str
    agent_url: str
    skill_id: str
    skill_name: str
    description: str
    input_schema: Dict[str, Any] = field(default_factory=dict)


def _capability(skill_id: str, input_schema: Dict[str, Any] | None = None) -> _Capability:
    return _Capability(
        agent_id=f"{skill_id}-agent",
        agent_name=f"{skill_id} agent",
        agent_url=f"http://{skill_id}:8000",
        skill_id=skill_id,
        skill_name=skill_id,
        description=f"Skill {skill_id}",
        input_schema=input_schema or {"type": "object", "properties": {}, "required": []},
    )


def _compile(raw: Dict[str, Any]) -> Any:
    capabilities = {step["skill_id"]: _capability(step["skill_id"]) for step in raw.get("steps", [])}
    return compile_workflow(raw=raw, source_path=Path("test.yaml"), capabilities_by_skill=capabilities, strict=True)


def test_compile_detects_dependency_cycles() -> None:
    raw = {
        "id": "cycle_workflow",
        "name": "Cycle",
        "version": "1.0.0",
        "description": "test",
        "matching": {"priority": 1, "patterns": ["cycle"]},
        "execution": {"mode": "dag", "on_error": "fail_fast"},
        "steps": [
            {"id": "a", "skill_id": "s_a", "depends_on": ["b"]},
            {"id": "b", "skill_id": "s_b", "depends_on": ["a"]},
        ],
    }
    with pytest.raises(WorkflowCompileError):
        _compile(raw)


def test_compile_does_not_promote_optional_input_bindings_to_required() -> None:
    workflow = _compile(
        {
            "id": "optional_inputs",
            "name": "Optional Inputs",
            "version": "1.0.0",
            "description": "test",
            "matching": {"patterns": ["optional"]},
            "inputs": {
                "required": ["material_id"],
                "optional": ["context.temperature_c"],
            },
            "execution": {"mode": "sequential", "on_error": "fail_fast"},
            "steps": [
                {
                    "id": "analyze",
                    "skill_id": "analyze_thermal",
                    "params": {
                        "material_id": {"from": "input.material_id"},
                        "context": {
                            "temperature_c": {
                                "from": "input.context.temperature_c",
                                "optional": True,
                            },
                            "pressure_mpa": {
                                "from": "input.context.pressure_mpa",
                                "optional": True,
                            },
                        },
                    },
                }
            ],
        }
    )

    assert workflow.required_input_paths == ["material_id"]


def test_compile_infers_required_inputs_from_step_skill_requirements() -> None:
    input_schema = {
        "type": "object",
        "properties": {
            "material_id": {"type": "string"},
            "context": {
                "type": "object",
                "properties": {
                    "temperature_c": {"type": "number"},
                    "pressure_mpa": {"type": "number"},
                    "operating_hours": {"type": "integer"},
                },
                "required": ["temperature_c", "pressure_mpa", "operating_hours"],
            },
        },
        "required": ["material_id", "context"],
    }

    capabilities = {
        "analyze_thermal": _capability("analyze_thermal", input_schema=input_schema),
        "get_material_data": _capability("get_material_data"),
    }

    workflow = compile_workflow(
        raw={
            "id": "schema_required_inputs",
            "name": "Schema Required Inputs",
            "version": "1.0.0",
            "description": "test",
            "matching": {"patterns": ["schema"]},
            "inputs": {"required": ["material_id"], "optional": ["context.temperature_c"]},
            "execution": {"mode": "dag", "on_error": "fail_fast"},
            "steps": [
                {
                    "id": "retrieve",
                    "skill_id": "get_material_data",
                    "params": {"material_id": {"from": "input.material_id"}},
                    "outputs": [{"to_context": "material_data", "from": "result"}],
                },
                {
                    "id": "thermal",
                    "skill_id": "analyze_thermal",
                    "depends_on": ["retrieve"],
                    "params": {
                        "material_id": {"from": "input.material_id"},
                        "context": {
                            "temperature_c": {"from": "input.context.temperature_c", "optional": True},
                            "pressure_mpa": {"from": "input.context.pressure_mpa", "optional": True},
                            "operating_hours": {"from": "input.context.operating_hours", "optional": True},
                        },
                    },
                },
            ],
        },
        source_path=Path("test.yaml"),
        capabilities_by_skill=capabilities,
        strict=True,
    )

    assert workflow.required_input_paths == [
        "context.operating_hours",
        "context.pressure_mpa",
        "context.temperature_c",
        "material_id",
    ]


def test_registry_prefers_highest_semver_default_version() -> None:
    workflow_v12 = """
id: versioned_workflow
name: Versioned Workflow
version: "1.2.0"
description: test
matching:
  patterns: ["versioned"]
execution:
  mode: sequential
  on_error: fail_fast
steps:
  - id: s1
    skill_id: analyze_thermal
"""
    workflow_v110 = workflow_v12.replace('version: "1.2.0"', 'version: "1.10.0"')

    with TemporaryDirectory() as tmpdir:
        base = Path(tmpdir)
        (base / "wf-1.2.0.yaml").write_text(workflow_v12, encoding="utf-8")
        (base / "wf-1.10.0.yaml").write_text(workflow_v110, encoding="utf-8")

        registry = WorkflowRegistry(workflows_dir=str(base), strict=True)
        registry.refresh([_capability("analyze_thermal")])

        selected = registry.get("versioned_workflow")

    assert selected is not None
    assert selected.definition.version == "1.10.0"


def test_registry_loads_agent_card_workflows() -> None:
    capabilities = [_capability("analyze_thermal")]
    agent_cards = [
        {
            "agent_id": "thermal-agent",
            "agent_name": "Thermal Agent",
            "direct_url": "http://thermal-agent:8000",
            "agent_card": {
                "name": "Thermal Agent",
                "workflows": [
                    {
                        "id": "thermal_agent.quick_check",
                        "name": "Quick Thermal Check",
                        "version": "1.0.0",
                        "description": "Run a quick thermal analysis.",
                        "matching": {"patterns": ["quick thermal check"]},
                        "execution": {"mode": "sequential", "on_error": "fail_fast"},
                        "steps": [{"id": "analyze", "skill_id": "analyze_thermal"}],
                        "ui": {
                            "category": "Thermal",
                            "display_name": "Quick Thermal Check",
                            "summary": "Quick thermal analysis",
                        },
                    }
                ],
            },
        }
    ]

    with TemporaryDirectory() as tmp_dir:
        registry = WorkflowRegistry(workflows_dir=tmp_dir, strict=True)
        refresh_result = registry.refresh(capabilities, agent_cards=agent_cards)

    assert refresh_result["count"] == 1
    assert refresh_result["errors"] == []

    workflow = registry.get("thermal_agent.quick_check", version="1.0.0")
    assert workflow is not None
    assert workflow.definition.metadata.owner == "thermal-agent"
    assert workflow.definition.metadata.source_agent_id == "thermal-agent"
    assert workflow.definition.metadata.source_agent_url == "http://thermal-agent:8000"

    catalog = registry.get_catalog()
    assert catalog == [
        {
            "id": "thermal_agent.quick_check",
            "version": "1.0.0",
            "display_name": "Quick Thermal Check",
            "summary": "Quick thermal analysis",
            "category": "Thermal",
            "complexity": None,
            "speedup": None,
            "requires_approval": False,
            "estimated_duration_seconds": None,
            "owner": "thermal-agent",
            "source": "agent_card",
        }
    ]


def test_workflow_command_aliases_resolve_short_names() -> None:
    workflow = _compile(
        {
            "id": "artifact_debug.patriotic_usa_png",
            "name": "Patriotic USA PNG",
            "version": "1.0.0",
            "description": "test",
            "execution": {"mode": "sequential", "on_error": "fail_fast"},
            "steps": [{"id": "s1", "skill_id": "create_svg_artifact"}],
        }
    )

    assert workflow_tool_name(workflow.definition.id) == "workflow_artifact_debug_patriotic_usa_png"
    assert find_workflow_by_command("patriotic_usa_png", [workflow]) is workflow
    assert find_workflow_by_command("artifact_debug_patriotic_usa_png", [workflow]) is workflow
    assert find_workflow_by_command("artifact_debug.patriotic_usa_png", [workflow]) is workflow


def test_registry_keeps_local_workflow_on_agent_card_duplicate_key() -> None:
    workflow_yaml = """
id: duplicate_workflow
name: Local Duplicate Workflow
version: "1.0.0"
description: local
matching:
  patterns: ["duplicate"]
execution:
  mode: sequential
  on_error: fail_fast
steps:
  - id: analyze
    skill_id: analyze_thermal
"""
    agent_cards = [
        {
            "agent_id": "remote-agent",
            "agent_card": {
                "name": "Remote Agent",
                "workflows": [
                    {
                        "id": "duplicate_workflow",
                        "name": "Remote Duplicate Workflow",
                        "version": "1.0.0",
                        "description": "remote",
                        "steps": [{"id": "analyze", "skill_id": "analyze_thermal"}],
                    }
                ],
            },
        }
    ]

    with TemporaryDirectory() as tmp_dir:
        path = Path(tmp_dir) / "duplicate_workflow.yaml"
        path.write_text(workflow_yaml, encoding="utf-8")

        registry = WorkflowRegistry(workflows_dir=tmp_dir, strict=True)
        refresh_result = registry.refresh([_capability("analyze_thermal")], agent_cards=agent_cards)

    assert refresh_result["count"] == 1
    assert any("duplicate workflow key 'duplicate_workflow:1.0.0'" in err for err in refresh_result["errors"])

    selected = registry.get("duplicate_workflow", version="1.0.0")
    assert selected is not None
    assert selected.definition.name == "Local Duplicate Workflow"
    assert registry.get_catalog()[0]["source"] == "local"


def test_registry_input_form_uses_overrides_then_agent_metadata() -> None:
    workflow_yaml = """
id: workflow_form_test
name: Workflow Form Test
version: "1.0.0"
description: test
matching:
  patterns: ["test"]
inputs:
  required:
    - context.temperature_c
    - context.pressure_mpa
execution:
  mode: sequential
  on_error: fail_fast
steps:
  - id: analyze
    skill_id: analyze_thermal
ui:
  input_overrides:
    context.temperature_c:
      label: Coolant temperature
      description: Operating coolant temperature in Celsius.
      type: number
      unit: C
"""
    input_schema = {
        "type": "object",
        "properties": {
            "context": {
                "type": "object",
                "properties": {
                    "temperature_c": {
                        "type": "number",
                        "title": "Temperature",
                        "description": "Temperature in Celsius",
                    },
                    "pressure_mpa": {
                        "type": "number",
                        "title": "System pressure",
                        "description": "Primary pressure in MPa",
                    },
                },
                "required": ["temperature_c", "pressure_mpa"],
            }
        },
        "required": ["context"],
    }
    capabilities = [_capability("analyze_thermal", input_schema=input_schema)]

    with TemporaryDirectory() as tmp_dir:
        path = Path(tmp_dir) / "workflow_form_test.yaml"
        path.write_text(workflow_yaml, encoding="utf-8")

        registry = WorkflowRegistry(workflows_dir=tmp_dir, strict=True)
        refresh_result = registry.refresh(capabilities)
        assert refresh_result["count"] == 1
        assert refresh_result["errors"] == []

        form = registry.build_input_form(
            workflow_id="workflow_form_test",
            version="1.0.0",
            capabilities_by_skill={cap.skill_id: cap for cap in capabilities},
            params={},
            context={},
        )

    fields = {field["field"]: field for field in form["fields"]}
    assert fields["context.temperature_c"]["label"] == "Coolant temperature"
    assert fields["context.temperature_c"]["source"] == "workflow_override"
    assert fields["context.pressure_mpa"]["label"] == "System pressure"
    assert fields["context.pressure_mpa"]["description"] == "Primary pressure in MPa"
    assert fields["context.pressure_mpa"]["source"] == "agent_card"


def test_registry_input_form_descriptions_include_units() -> None:
    workflow_yaml = """
id: workflow_unit_desc_test
name: Workflow Unit Description Test
version: "1.0.0"
description: test
matching:
  patterns: ["unit test"]
inputs:
  required:
    - context.temperature_c
    - context.pressure_mpa
execution:
  mode: sequential
  on_error: fail_fast
steps:
  - id: analyze
    skill_id: analyze_thermal
ui:
  input_overrides:
    context.temperature_c:
      label: Coolant temperature
      description: Operating coolant temperature.
      type: number
      unit: C
"""
    input_schema = {
        "type": "object",
        "properties": {
            "context": {
                "type": "object",
                "properties": {
                    "temperature_c": {
                        "type": "number",
                        "title": "Temperature",
                        "description": "Temperature",
                    },
                    "pressure_mpa": {
                        "type": "number",
                        "title": "System pressure",
                        "description": "Primary pressure",
                        "unit": "MPa",
                    },
                },
                "required": ["temperature_c", "pressure_mpa"],
            }
        },
        "required": ["context"],
    }
    capabilities = [_capability("analyze_thermal", input_schema=input_schema)]

    with TemporaryDirectory() as tmp_dir:
        path = Path(tmp_dir) / "workflow_unit_desc_test.yaml"
        path.write_text(workflow_yaml, encoding="utf-8")

        registry = WorkflowRegistry(workflows_dir=tmp_dir, strict=True)
        refresh_result = registry.refresh(capabilities)
        assert refresh_result["count"] == 1
        assert refresh_result["errors"] == []

        form = registry.build_input_form(
            workflow_id="workflow_unit_desc_test",
            version="1.0.0",
            capabilities_by_skill={cap.skill_id: cap for cap in capabilities},
            params={},
            context={},
        )

    fields = {field["field"]: field for field in form["fields"]}
    assert fields["context.temperature_c"]["description"].endswith("Unit: C.")
    assert fields["context.pressure_mpa"]["description"].endswith("Unit: MPa.")


def test_executor_error_policy_fail_fast_vs_continue_with_partial() -> None:
    async def invoke(skill_id: str, params: Dict[str, Any], conversation_id: str) -> Dict[str, Any]:
        if skill_id == "fail_skill":
            return {"error": "boom"}
        return {"result": {"ok": skill_id, "conversation_id": conversation_id, "params": params}}

    base_steps = [
        {"id": "first", "skill_id": "fail_skill"},
        {"id": "second", "skill_id": "ok_skill"},
        {"id": "third", "skill_id": "ok_skill_2", "depends_on": ["second"]},
    ]

    fail_fast_workflow = _compile(
        {
            "id": "fail_fast",
            "name": "Fail Fast",
            "version": "1.0.0",
            "description": "test",
            "matching": {"patterns": ["x"]},
            "execution": {"mode": "sequential", "on_error": "fail_fast"},
            "steps": base_steps,
        }
    )
    continue_workflow = _compile(
        {
            "id": "continue_partial",
            "name": "Continue Partial",
            "version": "1.0.0",
            "description": "test",
            "matching": {"patterns": ["x"]},
            "execution": {"mode": "sequential", "on_error": "continue_with_partial"},
            "steps": base_steps,
        }
    )

    fail_fast_result = asyncio.run(
        execute_workflow(
            workflow=fail_fast_workflow,
            input_params={},
            context={},
            invoke_skill=invoke,
            conversation_id="conv-1",
        )
    )
    continue_result = asyncio.run(
        execute_workflow(
            workflow=continue_workflow,
            input_params={},
            context={},
            invoke_skill=invoke,
            conversation_id="conv-2",
        )
    )

    assert fail_fast_result["step_statuses"]["first"] == "failed"
    assert fail_fast_result["step_statuses"]["second"] == "blocked"
    assert fail_fast_result["step_statuses"]["third"] == "blocked"

    assert continue_result["step_statuses"]["first"] == "failed"
    assert continue_result["step_statuses"]["second"] == "succeeded"
    assert continue_result["step_statuses"]["third"] == "succeeded"


def test_executor_converts_step_exception_to_failed_status() -> None:
    """A step coroutine raising must not abort concurrently running siblings."""

    async def invoke(skill_id: str, params: Dict[str, Any], conversation_id: str) -> Dict[str, Any]:
        if skill_id == "raise_skill":
            raise RuntimeError("kaboom")
        return {"result": {"ok": skill_id}}

    workflow = _compile(
        {
            "id": "parallel_exception",
            "name": "Parallel Exception",
            "version": "1.0.0",
            "description": "test",
            "matching": {"patterns": ["x"]},
            "execution": {"mode": "parallel", "max_concurrency": 2, "on_error": "continue_with_partial"},
            "steps": [
                {"id": "bad", "skill_id": "raise_skill"},
                {"id": "good", "skill_id": "ok_skill"},
            ],
        }
    )

    result = asyncio.run(
        execute_workflow(
            workflow=workflow,
            input_params={},
            context={},
            invoke_skill=invoke,
            conversation_id="conv-1",
        )
    )

    assert result["step_statuses"]["bad"] == "failed"
    assert result["step_statuses"]["good"] == "succeeded"
    assert any("kaboom" in err["error"] for err in result["errors"])


def test_executor_collects_all_parallel_input_required_steps() -> None:
    async def invoke(skill_id: str, params: Dict[str, Any], conversation_id: str) -> Dict[str, Any]:
        return {
            "input_required": {
                "missing_inputs": [{"name": f"param_for_{skill_id}", "type": "string"}],
            },
            "_a2a_context_id": f"context-{skill_id}",
            "_a2a_task_id": f"task-{skill_id}",
            "_task_graph_root_id": "root-1",
            "_task_graph_node_id": f"node-{skill_id}",
        }

    workflow = _compile(
        {
            "id": "parallel_ir",
            "name": "Parallel Input Required",
            "version": "1.0.0",
            "description": "test",
            "matching": {"patterns": ["x"]},
            "execution": {"mode": "parallel", "max_concurrency": 2, "on_error": "continue_with_partial"},
            "steps": [
                {"id": "first", "skill_id": "skill_a"},
                {"id": "second", "skill_id": "skill_b"},
            ],
        }
    )

    result = asyncio.run(
        execute_workflow(
            workflow=workflow,
            input_params={},
            context={},
            invoke_skill=invoke,
            conversation_id="conv-1",
        )
    )

    assert len(result["input_required_steps"]) == 2
    assert {entry["step_id"] for entry in result["input_required_steps"]} == {"first", "second"}
    assert {
        (entry["_task_graph_root_id"], entry["_task_graph_node_id"]) for entry in result["input_required_steps"]
    } == {
        ("root-1", "node-skill_a"),
        ("root-1", "node-skill_b"),
    }


def test_executor_stops_sequential_workflow_on_input_required() -> None:
    invoked: list[str] = []

    async def invoke(skill_id: str, params: Dict[str, Any], conversation_id: str) -> Dict[str, Any]:
        invoked.append(skill_id)
        if skill_id == "author_equipment_geometry":
            return {
                "input_required": {
                    "missing_inputs": [{"name": "input_data", "type": "string"}],
                    "hint": "rod_diameter is required.",
                }
            }
        raise AssertionError("Dependent mesh step must wait for the requested input.")

    workflow = _compile(
        {
            "id": "bim_geometry",
            "name": "BIM Geometry",
            "version": "1.0.0",
            "description": "test",
            "matching": {"patterns": ["geometry"]},
            "execution": {"mode": "sequential", "on_error": "fail_fast"},
            "steps": [
                {
                    "id": "author",
                    "skill_id": "author_equipment_geometry",
                },
                {
                    "id": "mesh",
                    "skill_id": "mesh_geometry",
                    "depends_on": ["author"],
                },
            ],
        }
    )

    result = asyncio.run(
        execute_workflow(
            workflow=workflow,
            input_params={},
            context={},
            invoke_skill=invoke,
            conversation_id="conv-1",
        )
    )

    assert invoked == ["author_equipment_geometry"]
    assert result["step_statuses"] == {
        "author": "input_required",
        "mesh": "blocked",
    }
    assert result["input_required_steps"][0]["skill_id"] == "author_equipment_geometry"


def test_executor_continues_from_completed_steps() -> None:
    invoked: list[tuple[str, Dict[str, Any]]] = []

    async def invoke(skill_id: str, params: Dict[str, Any], conversation_id: str) -> Dict[str, Any]:
        invoked.append((skill_id, params))
        return {"result": {"ok": skill_id}}

    workflow = _compile(
        {
            "id": "continue_run",
            "name": "Continue Run",
            "version": "1.0.0",
            "description": "test",
            "matching": {"patterns": ["x"]},
            "execution": {"mode": "dag", "on_error": "continue_with_partial"},
            "steps": [
                {"id": "author", "skill_id": "author_skill", "outputs": [{"from": "result", "to_context": "authored"}]},
                {"id": "broken", "skill_id": "broken_skill"},
                {
                    "id": "mesh",
                    "skill_id": "mesh_skill",
                    "depends_on": ["author"],
                    "params": {"shape": {"from": "context.authored.shape"}},
                },
                {"id": "report", "skill_id": "report_skill", "depends_on": ["broken"]},
            ],
        }
    )

    result = asyncio.run(
        execute_workflow(
            workflow=workflow,
            input_params={},
            context={},
            invoke_skill=invoke,
            conversation_id="conv-1",
            completed_steps={
                "author": {"status": "succeeded", "result": {"shape": "cylinder"}},
                "broken": {"status": "failed", "error": "boom"},
            },
        )
    )

    # Finished steps are not invoked again; their outputs still feed dependents.
    assert [skill for skill, _ in invoked] == ["mesh_skill"]
    assert invoked[0][1]["shape"] == "cylinder"
    assert result["step_results"]["mesh"]["params"] == {"shape": "cylinder"}
    assert result["step_statuses"] == {
        "author": "succeeded",
        "broken": "failed",
        "mesh": "succeeded",
        "report": "blocked",
    }
    assert result["errors"] == [{"step_id": "broken", "skill_id": "broken_skill", "error": "boom"}]


_UNKNOWN_MISSING = "Workflow 'bad_source' step 'second' reads unknown step 'missing' in source 'step.missing.result'"


@pytest.mark.parametrize(
    ("second_params", "expected"),
    [
        pytest.param({"material": {"data": {"from": "step.missing.result"}}}, _UNKNOWN_MISSING, id="nested_dict"),
        pytest.param(
            {"materials": [{"from": "step.first.result"}, {"from": "step.missing.result"}]},
            _UNKNOWN_MISSING,
            id="list",
        ),
        pytest.param(
            {"material": {"from": "step."}},
            "Workflow 'bad_source' step 'second' reads unknown step '' in source 'step.'",
            id="empty_id",
        ),
        pytest.param(
            {"material": {"from": "step..result"}},
            "Workflow 'bad_source' step 'second' reads unknown step '' in source 'step..result'",
            id="empty_id_with_path",
        ),
    ],
)
def test_compile_rejects_step_source_from_unknown_step(second_params: Dict[str, Any], expected: str) -> None:
    raw = {
        "id": "bad_source",
        "name": "Bad Source",
        "version": "1.0.0",
        "description": "test",
        "matching": {"patterns": ["bad source"]},
        "execution": {"mode": "dag", "on_error": "fail_fast"},
        "steps": [
            {"id": "first", "skill_id": "s_first"},
            {"id": "second", "skill_id": "s_second", "depends_on": ["first"], "params": second_params},
        ],
    }

    with pytest.raises(WorkflowCompileError) as exc_info:
        _compile(raw)

    assert str(exc_info.value) == expected


def test_compile_rejects_step_id_with_a_dot() -> None:
    raw = {
        "id": "dotted_id",
        "name": "Dotted Id",
        "version": "1.0.0",
        "description": "test",
        "matching": {"patterns": ["dotted id"]},
        "execution": {"mode": "dag", "on_error": "fail_fast"},
        "steps": [
            {"id": "a.b", "skill_id": "s_first"},
            {"id": "c", "skill_id": "s_second", "depends_on": ["a.b"], "params": {"x": {"from": "step.a.b.result"}}},
        ],
    }

    with pytest.raises(WorkflowCompileError) as exc_info:
        _compile(raw)

    assert str(exc_info.value) == "Workflow 'dotted_id' step id 'a.b' contains a '.'"


def test_compile_ignores_step_source_inside_literal() -> None:
    workflow = _compile(
        {
            "id": "literal_source",
            "name": "Literal Source",
            "version": "1.0.0",
            "description": "test",
            "matching": {"patterns": ["literal source"]},
            "execution": {"mode": "dag", "on_error": "fail_fast"},
            "steps": [
                {"id": "only", "skill_id": "s_only", "params": {"tpl": {"literal": {"from": "step.zzz.result"}}}},
            ],
        }
    )

    assert workflow.definition.steps[0].params == {"tpl": {"literal": {"from": "step.zzz.result"}}}


@pytest.mark.parametrize("mode", ["dag", "parallel", "sequential"])
def test_compile_rejects_step_source_from_non_ancestor_step(mode: str) -> None:
    raw = {
        "id": "sibling_source",
        "name": "Sibling Source",
        "version": "1.0.0",
        "description": "test",
        "matching": {"patterns": ["sibling source"]},
        "execution": {"mode": mode, "on_error": "fail_fast"},
        "steps": [
            {"id": "first", "skill_id": "s_first"},
            {"id": "second", "skill_id": "s_second", "params": {"material": {"from": "step.first.result"}}},
        ],
    }

    with pytest.raises(WorkflowCompileError) as exc_info:
        _compile(raw)

    assert str(exc_info.value) == (
        "Workflow 'sibling_source' step 'second' reads source 'step.first.result' "
        "but 'first' is not an ancestor through depends_on"
    )


def test_compile_rejects_step_source_from_non_ancestor_step_when_not_strict() -> None:
    raw = {
        "id": "sibling_source",
        "name": "Sibling Source",
        "version": "1.0.0",
        "description": "test",
        "matching": {"patterns": ["sibling source"]},
        "execution": {"mode": "dag", "on_error": "fail_fast"},
        "steps": [
            {"id": "first", "skill_id": "s_first"},
            {"id": "second", "skill_id": "s_second", "params": {"material": {"from": "step.first.result"}}},
        ],
    }
    capabilities = {step["skill_id"]: _capability(step["skill_id"]) for step in raw["steps"]}

    with pytest.raises(WorkflowCompileError) as exc_info:
        compile_workflow(raw=raw, source_path=Path("test.yaml"), capabilities_by_skill=capabilities, strict=False)

    assert str(exc_info.value) == (
        "Workflow 'sibling_source' step 'second' reads source 'step.first.result' "
        "but 'first' is not an ancestor through depends_on"
    )


@pytest.mark.parametrize("mode", ["dag", "parallel", "sequential"])
def test_compile_accepts_step_source_from_transitive_ancestor(mode: str) -> None:
    workflow = _compile(
        {
            "id": "transitive_source",
            "name": "Transitive Source",
            "version": "1.0.0",
            "description": "test",
            "matching": {"patterns": ["transitive source"]},
            "execution": {"mode": mode, "on_error": "fail_fast"},
            "steps": [
                {"id": "a", "skill_id": "s_a"},
                {"id": "b", "skill_id": "s_b", "depends_on": ["a"]},
                {"id": "c", "skill_id": "s_c", "depends_on": ["b"], "params": {"material": {"from": "step.a.result"}}},
            ],
        }
    )

    assert workflow.step_ids == ["a", "b", "c"]
    assert workflow.definition.execution.mode == mode


@pytest.mark.parametrize(
    ("steps", "source", "source_id"),
    [
        pytest.param(
            [
                {"id": "a", "skill_id": "s_a", "params": {"material": {"from": "step.b.result"}}},
                {"id": "b", "skill_id": "s_b", "depends_on": ["a"]},
            ],
            "step.b.result",
            "b",
            id="reads_descendant",
        ),
        pytest.param(
            [{"id": "a", "skill_id": "s_a", "params": {"material": {"from": "step.a.result"}}}],
            "step.a.result",
            "a",
            id="reads_itself",
        ),
    ],
)
def test_compile_rejects_step_source_that_closes_a_cycle(
    steps: list[Dict[str, Any]], source: str, source_id: str
) -> None:
    raw = {
        "id": "cycle_source",
        "name": "Cycle Source",
        "version": "1.0.0",
        "description": "test",
        "matching": {"patterns": ["cycle source"]},
        "execution": {"mode": "dag", "on_error": "fail_fast"},
        "steps": steps,
    }

    with pytest.raises(WorkflowCompileError) as exc_info:
        _compile(raw)

    assert str(exc_info.value) == (
        f"Workflow 'cycle_source' step 'a' reads source '{source}' "
        f"but '{source_id}' is not an ancestor through depends_on"
    )


def _final_output_workflow(workflow_id: str, final_source: str) -> Dict[str, Any]:
    return {
        "id": workflow_id,
        "name": "Final Output",
        "version": "1.0.0",
        "description": "test",
        "matching": {"patterns": ["final output"]},
        "execution": {"mode": "dag", "on_error": "fail_fast"},
        "steps": [
            {"id": "first", "skill_id": "s_first"},
            {"id": "second", "skill_id": "s_second", "depends_on": ["first"]},
        ],
        "outputs": {"final": {"from": final_source}},
    }


@pytest.mark.parametrize("final_source", ["step.ghost.result", "ghost.result"], ids=["step_prefix", "bare"])
def test_compile_rejects_final_output_from_unknown_step(final_source: str) -> None:
    with pytest.raises(WorkflowCompileError) as exc_info:
        _compile(_final_output_workflow("bad_final", final_source))

    assert str(exc_info.value) == (
        f"Workflow 'bad_final' outputs.final reads unknown step 'ghost' in source '{final_source}'"
    )


@pytest.mark.parametrize("final_source", ["step.first.result", "first.result"], ids=["step_prefix", "bare"])
def test_compile_accepts_final_output_from_known_step_that_is_not_last(final_source: str) -> None:
    workflow = _compile(_final_output_workflow("good_final", final_source))

    assert workflow.step_ids == ["first", "second"]
    assert workflow.definition.outputs.final == {"from": final_source}


def test_registry_drops_workflow_with_bad_step_source() -> None:
    good_workflow = """
id: good_source
name: Good Source
version: "1.0.0"
description: test
matching:
  patterns: ["good source"]
execution:
  mode: dag
  on_error: fail_fast
steps:
  - id: s1
    skill_id: analyze_thermal
"""
    bad_workflow = """
id: bad_source
name: Bad Source
version: "1.0.0"
description: test
matching:
  patterns: ["bad source"]
execution:
  mode: dag
  on_error: fail_fast
steps:
  - id: s1
    skill_id: analyze_thermal
    params:
      material:
        from: step.ghost.result
"""

    with TemporaryDirectory() as tmpdir:
        base = Path(tmpdir)
        (base / "good.yaml").write_text(good_workflow, encoding="utf-8")
        (base / "bad.yaml").write_text(bad_workflow, encoding="utf-8")

        registry = WorkflowRegistry(workflows_dir=str(base), strict=False)
        registry.refresh([_capability("analyze_thermal")])

    assert registry.get("good_source") is not None
    assert registry.get("bad_source") is None
    errors = registry.snapshot.errors
    assert len(errors) == 1
    assert errors[0].startswith("bad.yaml: ")
    assert "reads unknown step" in errors[0]


def test_registry_logs_each_new_drop_once(caplog: pytest.LogCaptureFixture) -> None:
    bad_workflow = """
id: bad_source
name: Bad Source
version: "1.0.0"
description: test
matching:
  patterns: ["bad source"]
execution:
  mode: sequential
  on_error: fail_fast
steps:
  - id: a
    skill_id: analyze_thermal
  - id: b
    skill_id: analyze_thermal
    params:
      material:
        from: step.a.result
"""

    with TemporaryDirectory() as tmpdir:
        base = Path(tmpdir)
        (base / "bad.yaml").write_text(bad_workflow, encoding="utf-8")
        registry = WorkflowRegistry(workflows_dir=str(base), strict=False)

        with caplog.at_level(logging.WARNING, logger="workflow_library.registry"):
            registry.refresh([_capability("analyze_thermal")])
            first = [r for r in caplog.records if r.name == "workflow_library.registry"]
            caplog.clear()
            registry.refresh([_capability("analyze_thermal")])
            second = [r for r in caplog.records if r.name == "workflow_library.registry"]

    assert registry.get("bad_source") is None
    assert len(first) == 1
    assert first[0].levelno == logging.WARNING
    assert first[0].getMessage().startswith("Workflow library error: bad.yaml: ")
    assert "is not an ancestor through depends_on" in first[0].getMessage()
    assert second == []


def test_registry_logs_a_repeated_error_once_per_refresh(caplog: pytest.LogCaptureFixture) -> None:
    with TemporaryDirectory() as tmpdir:
        registry = WorkflowRegistry(workflows_dir=tmpdir, strict=False)

        with caplog.at_level(logging.WARNING, logger="workflow_library.registry"):
            registry.refresh([_capability("analyze_thermal")], agent_cards=["not a record", "not a record"])

    records = [r for r in caplog.records if r.name == "workflow_library.registry"]
    assert registry.snapshot.errors == ["agent_card: expected agent-card record object"] * 2
    assert [r.getMessage() for r in records] == [
        "Workflow library error: agent_card: expected agent-card record object"
    ]


def test_registry_drops_agent_card_workflow_with_bad_step_source() -> None:
    capabilities = [_capability("analyze_thermal")]
    agent_cards = [
        {
            "agent_id": "thermal-agent",
            "agent_name": "Thermal Agent",
            "direct_url": "http://thermal-agent:8000",
            "agent_card": {
                "name": "Thermal Agent",
                "workflows": [
                    {
                        "id": "thermal_agent.good_source",
                        "name": "Good Source",
                        "version": "1.0.0",
                        "description": "test",
                        "matching": {"patterns": ["good source"]},
                        "execution": {"mode": "dag", "on_error": "fail_fast"},
                        "steps": [{"id": "analyze", "skill_id": "analyze_thermal"}],
                    },
                    {
                        "id": "thermal_agent.bad_source",
                        "name": "Bad Source",
                        "version": "1.0.0",
                        "description": "test",
                        "matching": {"patterns": ["bad source"]},
                        "execution": {"mode": "dag", "on_error": "fail_fast"},
                        "steps": [
                            {"id": "first", "skill_id": "analyze_thermal"},
                            {
                                "id": "second",
                                "skill_id": "analyze_thermal",
                                "params": {"material": {"from": "step.first.result"}},
                            },
                        ],
                    },
                ],
            },
        }
    ]

    with TemporaryDirectory() as tmp_dir:
        registry = WorkflowRegistry(workflows_dir=tmp_dir, strict=False)
        registry.refresh(capabilities, agent_cards=agent_cards)

    assert registry.get("thermal_agent.good_source") is not None
    assert registry.get("thermal_agent.bad_source") is None
    assert registry.snapshot.errors == [
        "agent_card:thermal-agent:workflows[1]: Workflow 'thermal_agent.bad_source' step 'second' "
        "reads source 'step.first.result' but 'first' is not an ancestor through depends_on"
    ]
