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

"""The simulated skills of the compaction benchmark (``evals/skills.py``)."""

from __future__ import annotations

import asyncio
import json
from types import SimpleNamespace
from typing import Any, Dict

import pytest

from evals.skills import DEFAULT_ROWS, ENVIRONMENTS, MATERIALS, MAX_SWEEP_POINTS, SKILLS, SimulatedSkills
from orchestrator import agent_loop, runtime

# One valid call of every skill.
CALLS: Dict[str, Dict[str, Any]] = {
    "list_materials": {},
    "get_material_properties": {"material_id": "SS316"},
    "get_regulatory_limits": {"material_id": "SS316"},
    "analyze_thermal": {"material_id": "SS316", "temperature_c": 550},
    "run_temperature_sweep": {"material_id": "IN617", "start_c": 400, "stop_c": 950, "step_c": 50},
    "analyze_corrosion": {"material_id": "SS316", "environment": "liquid_sodium", "temperature_c": 550},
    "analyze_radiation_damage": {"material_id": "HT9", "dose_dpa": 80, "temperature_c": 450},
    "plot_result": {"artifact_id": "art-0123456789", "quantity": "temperature"},
    "compile_report": {"title": "Screening", "artifact_ids": ["art-1", "art-2"]},
}


def _invoke(skills: SimulatedSkills, skill_id: str, **params: Any) -> Dict[str, Any]:
    return asyncio.run(skills.invoke(skill_id, params, "conv"))


def _result(skill_id: str, **params: Any) -> Dict[str, Any]:
    """The result of one call in a new conversation."""
    item = _invoke(SimulatedSkills(), skill_id, **params)
    assert item["skill_id"] == skill_id and "error" not in item, item
    return item["result"]


def _error(skill_id: str, **params: Any) -> str:
    item = _invoke(SimulatedSkills(), skill_id, **params)
    assert set(item) == {"skill_id", "error"}, item
    return item["error"]


@pytest.fixture
def catalog(monkeypatch):
    """The tools the loop offers the model when its capabilities are the simulated ones."""
    skills = SimulatedSkills()
    monkeypatch.setattr(runtime, "ENABLE_WORKFLOW_LIBRARY", False)
    monkeypatch.setattr(
        agent_loop, "get_capability_cache", lambda: SimpleNamespace(get_capabilities=skills.get_capabilities)
    )
    return asyncio.run(agent_loop.build_tool_catalog())


# --- what the loop is offered --------------------------------------------------------


def test_every_skill_is_offered_to_the_model_as_a_tool(catalog):
    assert list(catalog) == [agent_loop.ASK_USER_TOOL, *CALLS]
    assert list(SKILLS) == list(CALLS)
    thermal = catalog["analyze_thermal"]
    assert (thermal.kind, thermal.target, thermal.agent_name) == ("skill", "analyze_thermal", "Thermal Agent")
    assert thermal.user_required == ("material_id", "temperature_c")
    assert thermal.definition().parameters["properties"]["temperature_c"]["type"] == "number"
    # Only the corrosion analysis pauses for the user's approval.
    assert [name for name, spec in catalog.items() if spec.requires_approval] == ["analyze_corrosion"]
    assert "Requires user approval" in catalog["analyze_corrosion"].description
    assert catalog["analyze_corrosion"].user_required == ("material_id", "environment", "temperature_c")


def test_artifact_inputs_are_the_models_to_fill_not_the_users(catalog):
    assert catalog["plot_result"].user_required == ("quantity",)
    assert catalog["plot_result"].runtime_required == ("artifact_id",)
    assert catalog["compile_report"].user_required == ("title",)
    assert catalog["compile_report"].runtime_required == ("artifact_ids",)


@pytest.mark.parametrize("skill_id", list(CALLS))
def test_a_valid_call_passes_the_loops_argument_check(catalog, skill_id):
    known = [{"artifact_id": artifact_id, "name": artifact_id} for artifact_id in ("art-0123456789", "art-1", "art-2")]
    state = {"context": {"artifacts": known}}

    assert agent_loop._validation_problem(catalog[skill_id], CALLS[skill_id], state) is None


def test_the_capabilities_name_their_agent(catalog):
    capability = SKILLS["analyze_radiation_damage"].capability

    assert (capability.agent_id, capability.agent_name) == ("radiation-agent", "Radiation Agent")
    assert capability.agent_url == "http://backend:8000/a2a/radiation-agent"
    assert capability.skill_name == "Analyze radiation damage"
    assert capability.input_schema["required"] == ["material_id", "dose_dpa", "temperature_c"]
    assert SKILLS["analyze_corrosion"].capability.input_schema["required"] == [
        "material_id",
        "environment",
        "temperature_c",
    ]
    assert SKILLS["analyze_corrosion"].capability.input_schema["properties"]["environment"]["enum"] == list(
        ENVIRONMENTS
    )


# --- results -------------------------------------------------------------------------


@pytest.mark.parametrize("skill_id", list(CALLS))
def test_the_same_calls_give_the_same_results(skill_id):
    first, second = SimulatedSkills(), SimulatedSkills()

    assert _invoke(first, skill_id, **CALLS[skill_id]) == _invoke(second, skill_id, **CALLS[skill_id])
    assert _invoke(first, skill_id, **CALLS[skill_id])["result"]["status"] == "success"


@pytest.mark.parametrize("skill_id", list(CALLS))
def test_the_loop_stores_a_result_whole(skill_id):
    """A result the loop cut off could not be read by a probe."""
    stored = agent_loop._compact_result(_result(skill_id, **CALLS[skill_id]), "succeeded")

    assert "truncated" not in stored["result"] and len(stored["result"]) < agent_loop.RESULT_CHARS
    decoded = json.loads(stored["result"])
    assert stored["summary"] == decoded["message"] and "\n" not in decoded["message"]
    assert "artifacts" not in decoded


def test_a_thermal_run_reports_its_peak_and_a_field_artifact():
    result = _result("analyze_thermal", material_id="ss316 ", temperature_c=550)

    # Pinned: a recorded conversation must give these numbers again on any machine.
    assert result["message"] == "SS316 at 550 C: peak temperature 898.9 K, maximum stress 106.1 MPa."
    assert (result["peak_temperature_k"], result["max_stress_mpa"]) == (898.9, 106.1)
    assert isinstance(result["fatigue_life_cycles"], int) and 2_000 <= result["fatigue_life_cycles"] <= 90_000
    assert len(result["nodes"]) == DEFAULT_ROWS and result["nodes"][0]["node"] == 1
    assert all(node["temperature_k"] <= 898.9 for node in result["nodes"])
    (artifact,) = result["artifacts"]
    assert artifact["name"] == "thermal_SS316_550C.e" and artifact["mime_type"] == "application/x-exodus"
    assert artifact["description"] == "Temperature and stress field of SS316 at 550 C"
    assert artifact["artifact_id"].startswith("art-") and len(artifact["artifact_id"]) == 14
    assert artifact["uri"].startswith("deeplynx://organizations/1/projects/1/items/")


def test_results_differ_by_material_and_by_input():
    base = _result("analyze_thermal", material_id="SS316", temperature_c=550)
    other_material = _result("analyze_thermal", material_id="A709", temperature_c=550)
    other_input = _result("analyze_thermal", material_id="SS316", temperature_c=600)

    peaks = {run["peak_temperature_k"] for run in (base, other_material, other_input)}
    assert len(peaks) == 3
    assert _result("analyze_thermal", material_id="SS316", temperature_c=550.0) == base


def test_a_sweep_agrees_with_the_single_runs():
    sweep = _result("run_temperature_sweep", material_id="IN617", start_c=400, stop_c=620, step_c=100)
    single = _result("analyze_thermal", material_id="IN617", temperature_c=500)

    assert [run["temperature_c"] for run in sweep["runs"]] == [400, 500, 600]
    assert sweep["runs"][1]["peak_temperature_k"] == single["peak_temperature_k"]
    assert [artifact["name"] for artifact in sweep["artifacts"]] == [
        "sweep_IN617_400C.e",
        "sweep_IN617_500C.e",
        "sweep_IN617_600C.e",
    ]
    hottest = max(sweep["runs"], key=lambda run: run["peak_temperature_k"])
    assert sweep["message"] == (
        f"IN617 sweep of 3 temperatures from 400 to 600 C: "
        f"highest peak {hottest['peak_temperature_k']} K at {hottest['temperature_c']:g} C."
    )


def test_the_longest_sweep_gives_twelve_artifacts():
    result = _result("run_temperature_sweep", **CALLS["run_temperature_sweep"])

    assert len(result["runs"]) == len(result["artifacts"]) == MAX_SWEEP_POINTS == 12
    assert len({artifact["artifact_id"] for artifact in result["artifacts"]}) == 12
    assert result["runs"][-1]["temperature_c"] == 950


def test_corrosion_scales_with_the_exposure_and_defaults_to_ten_thousand_hours():
    call = {"material_id": "SS316", "environment": "liquid_sodium", "temperature_c": 550}
    default = _result("analyze_corrosion", **call)
    longer = _result("analyze_corrosion", **call, exposure_hours=20_000)

    assert default["message"] == (
        "SS316 in liquid_sodium at 550 C: corrosion rate 39.7 um/year, wall loss 45.3 um after 10000 h."
    )
    assert default["corrosion_rate_um_per_year"] == longer["corrosion_rate_um_per_year"] == 39.7
    assert (default["wall_loss_um"], longer["wall_loss_um"]) == (45.3, 90.6)
    assert default["history"][-1] == {"hours": 10_000, "wall_loss_um": 45.3}
    assert 0 <= default["pitting_index"] <= 1
    assert default["artifacts"][0]["name"] == "corrosion_SS316_liquid_sodium.csv"
    other = _result("analyze_corrosion", **{**call, "environment": "helium"})
    assert other["corrosion_rate_um_per_year"] != 39.7


def test_radiation_damage_reports_embrittlement_and_swelling():
    result = _result("analyze_radiation_damage", material_id="HT9", dose_dpa=80, temperature_c=450)

    assert result["message"] == "HT9 at 80 dpa and 450 C: DBTT shift 112.5 K, swelling 5.38 %."
    assert (result["dbtt_shift_k"], result["swelling_percent"]) == (112.5, 5.38)
    assert result["history"][-1] == {"dose_dpa": 80.0, "swelling_percent": 5.38}
    assert 20 <= result["hardening_mpa"] <= 400 and 1 <= result["helium_appm"] <= 900
    assert "artifacts" not in result


def test_material_data_gives_properties_and_limits():
    listed = _result("list_materials")
    properties = _result("get_material_properties", material_id="SS316")
    limits = _result("get_regulatory_limits", material_id="SS316")

    assert listed["message"] == "12 materials are available."
    assert [row["material_id"] for row in listed["materials"]] == list(MATERIALS)
    assert listed["materials"][0] == {
        "material_id": "SS316",
        "name": "Stainless steel 316",
        "family": "austenitic steel",
    }
    assert properties["message"] == (
        "Stainless steel 316 (SS316): density 6.85 g/cm3, maximum service temperature 650 C."
    )
    assert (properties["density_g_cm3"], properties["max_temperature_c"]) == (6.85, 650)
    assert isinstance(properties["melting_point_c"], int)
    table = properties["properties"]
    assert (table[0]["temperature_c"], table[-1]["temperature_c"], len(table)) == (20, 650, DEFAULT_ROWS)
    assert limits["message"] == "Limits for SS316: at most 650 C, 89 dpa and a corrosion rate of 26.4 um/year."
    assert (limits["max_temperature_c"], limits["max_dose_dpa"]) == (650, 89)
    assert limits["max_corrosion_rate_um_per_year"] == 26.4
    assert limits["code_case"].startswith("N-") and limits["code_case"][2:].isdigit()


def test_a_plot_and_a_report_name_the_artifacts_they_were_made_from():
    plot = _result("plot_result", artifact_id="art-0123456789", quantity="stress")
    report = _result("compile_report", title="Screening", artifact_ids=["art-1", "art-2", "art-3"])

    assert plot["message"] == "Plotted stress from art-0123456789."
    assert plot["source_artifact_id"] == "art-0123456789"
    assert plot["artifacts"][0]["name"] == "stress_art-0123456789.png"
    assert plot["artifacts"][0]["mime_type"] == "image/png"
    assert plot["artifacts"][0]["description"] == "Plot of stress from art-0123456789"
    assert report["message"] == "Report 'Screening' compiled from 3 artifacts."
    assert report["source_artifact_ids"] == ["art-1", "art-2", "art-3"] and report["pages"] == 11
    assert report["artifacts"][0]["name"] == "Screening.pdf"
    assert report["artifacts"][0]["mime_type"] == "application/pdf"
    assert report["artifacts"][0]["description"] == "Report 'Screening' from 3 artifacts"


def test_the_rows_set_how_bulky_a_result_is():
    small = asyncio.run(SimulatedSkills(rows=5).invoke("analyze_thermal", CALLS["analyze_thermal"], "conv"))
    large = _result("analyze_thermal", **CALLS["analyze_thermal"])

    assert len(small["result"]["nodes"]) == 5
    assert small["result"]["message"] == large["message"]
    assert small["result"]["nodes"] == large["nodes"][:5]


@pytest.mark.parametrize(
    "skill_id, table",
    [
        ("get_material_properties", "properties"),
        ("analyze_thermal", "nodes"),
        ("analyze_corrosion", "history"),
        ("analyze_radiation_damage", "history"),
    ],
)
def test_every_table_has_as_many_rows_as_asked_for(skill_id, table):
    small = asyncio.run(SimulatedSkills(rows=7).invoke(skill_id, CALLS[skill_id], "conv"))["result"]
    default = _result(skill_id, **CALLS[skill_id])

    assert (len(small[table]), len(default[table])) == (7, DEFAULT_ROWS)
    # The headline numbers do not depend on how bulky the result is.
    assert small["message"] == default["message"]


@pytest.mark.parametrize(
    "skill_id, table",
    [
        ("get_material_properties", "properties"),
        ("analyze_thermal", "nodes"),
        ("analyze_corrosion", "history"),
        ("analyze_radiation_damage", "history"),
    ],
)
def test_a_table_of_one_row_is_a_result_too(skill_id, table):
    # ``rows: 1`` is a valid script setting; the property table once divided by ``rows - 1``.
    single = asyncio.run(SimulatedSkills(rows=1).invoke(skill_id, CALLS[skill_id], "conv"))

    assert "error" not in single and len(single["result"][table]) == 1
    assert single["result"]["message"] == _result(skill_id, **CALLS[skill_id])["message"]


def test_the_property_table_runs_from_room_temperature_to_the_materials_limit():
    call = CALLS["get_material_properties"]
    limit = MATERIALS[call["material_id"].upper()]["max_temperature_c"]

    def temperatures(rows: int) -> list:
        result = asyncio.run(SimulatedSkills(rows=rows).invoke("get_material_properties", call, "conv"))
        return [row["temperature_c"] for row in result["result"]["properties"]]

    assert temperatures(1) == [20]
    assert temperatures(2) == [20, limit]
    assert (temperatures(DEFAULT_ROWS)[0], temperatures(DEFAULT_ROWS)[-1]) == (20, limit)


# --- artifacts -----------------------------------------------------------------------


def test_every_call_of_a_conversation_gives_new_artifacts():
    skills = SimulatedSkills()
    first = _invoke(skills, "analyze_thermal", **CALLS["analyze_thermal"])["result"]
    second = _invoke(skills, "analyze_thermal", **CALLS["analyze_thermal"])["result"]

    # The same run again: the same numbers in a new file.
    assert first["peak_temperature_k"] == second["peak_temperature_k"]
    assert first["artifacts"][0]["name"] == second["artifacts"][0]["name"]
    assert first["artifacts"][0]["artifact_id"] != second["artifacts"][0]["artifact_id"]
    assert first["artifacts"][0]["uri"] != second["artifacts"][0]["uri"]
    assert skills.count == 2


def test_an_artifact_id_depends_on_the_calls_before_it():
    alone = _result("analyze_thermal", **CALLS["analyze_thermal"])
    skills = SimulatedSkills()
    _invoke(skills, "list_materials")
    later = _invoke(skills, "analyze_thermal", **CALLS["analyze_thermal"])["result"]

    assert alone["artifacts"][0]["artifact_id"] != later["artifacts"][0]["artifact_id"]
    again = SimulatedSkills()
    _invoke(again, "list_materials")
    assert _invoke(again, "analyze_thermal", **CALLS["analyze_thermal"])["result"] == later


def test_the_loop_adds_a_results_artifacts_to_its_catalog():
    result = _result("run_temperature_sweep", material_id="IN617", start_c=400, stop_c=500, step_c=50)
    state: Dict[str, Any] = {"context": {}}

    agent_loop._record_result(state, "run_temperature_sweep", {}, result)

    assert [artifact["name"] for artifact in state["context"]["artifacts"]] == [
        "sweep_IN617_400C.e",
        "sweep_IN617_450C.e",
        "sweep_IN617_500C.e",
    ]
    stored = agent_loop._compact_result(result, "succeeded")
    assert [artifact["artifact_id"] for artifact in stored["artifacts"]] == [
        artifact["artifact_id"] for artifact in result["artifacts"]
    ]


# --- failures ------------------------------------------------------------------------


def test_an_unknown_material_fails_with_the_materials_that_exist():
    assert _error("analyze_thermal", material_id="unobtainium", temperature_c=500) == (
        f"Unknown material 'unobtainium'. Known materials: {', '.join(MATERIALS)}."
    )
    assert _error("get_regulatory_limits", material_id="X").startswith("Unknown material 'X'.")


def test_a_temperature_above_the_validated_range_fails():
    assert _error("analyze_thermal", material_id="ZR4", temperature_c=450) == (
        "450 C is above the validated range of ZR4 (maximum 400 C)."
    )
    # The limit itself is inside the range.
    assert _result("analyze_thermal", material_id="ZR4", temperature_c=400)["peak_temperature_k"] > 673.15
    assert _error("run_temperature_sweep", material_id="ZR4", start_c=300, stop_c=450, step_c=50) == (
        "450 C is above the validated range of ZR4 (maximum 400 C)."
    )


def test_a_sweep_that_is_too_long_or_runs_backwards_fails():
    assert _error("run_temperature_sweep", material_id="TZM", start_c=100, stop_c=1200, step_c=50) == (
        "A sweep takes at most 12 temperatures; this one has 23."
    )
    backwards = "A sweep needs start_c at or below stop_c and a positive step_c."
    assert _error("run_temperature_sweep", material_id="TZM", start_c=500, stop_c=400, step_c=50) == backwards
    assert _error("run_temperature_sweep", material_id="TZM", start_c=400, stop_c=500, step_c=0) == backwards
    # One temperature is a sweep, and twelve are the most.
    assert len(_result("run_temperature_sweep", material_id="TZM", start_c=400, stop_c=400, step_c=50)["runs"]) == 1
    assert len(_result("run_temperature_sweep", material_id="TZM", start_c=100, stop_c=650, step_c=50)["runs"]) == 12


def test_a_failed_call_still_counts_as_a_call_of_the_conversation():
    skills = SimulatedSkills()

    assert "error" in _invoke(skills, "analyze_thermal", material_id="X", temperature_c=1)
    assert skills.count == 1
