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

"""Simulated skills for the compaction benchmark's orchestrator conversations.

The benchmark records scripted conversations through the real orchestrator loop with a
real model. The skills the loop calls are answered here: no specialist agent runs, and
the same calls in the same order give the same results, so a conversation can be
recorded again. Every material value in this file is made up.

A result has a one-line ``message`` with its headline numbers, further values, and a
table that makes it as bulky as a specialist's. See
``docs/design/context-compaction-eval.md``, section 5.
"""

from __future__ import annotations

import hashlib
from dataclasses import dataclass
from typing import Any, Callable, Dict, List, Tuple

from capability_cache import AgentCapability

MATERIALS: Dict[str, Dict[str, Any]] = {
    "SS316": {"name": "Stainless steel 316", "family": "austenitic steel", "max_temperature_c": 650},
    "SS304": {"name": "Stainless steel 304", "family": "austenitic steel", "max_temperature_c": 600},
    "A709": {"name": "Alloy 709", "family": "austenitic steel", "max_temperature_c": 700},
    "IN617": {"name": "Inconel 617", "family": "nickel alloy", "max_temperature_c": 950},
    "IN718": {"name": "Inconel 718", "family": "nickel alloy", "max_temperature_c": 700},
    "H230": {"name": "Haynes 230", "family": "nickel alloy", "max_temperature_c": 900},
    "T91": {"name": "Grade 91 steel", "family": "ferritic-martensitic steel", "max_temperature_c": 620},
    "HT9": {"name": "HT9 steel", "family": "ferritic-martensitic steel", "max_temperature_c": 600},
    "ZR4": {"name": "Zircaloy-4", "family": "zirconium alloy", "max_temperature_c": 400},
    "A533B": {"name": "SA-533 Grade B steel", "family": "low-alloy steel", "max_temperature_c": 370},
    "TZM": {"name": "TZM molybdenum alloy", "family": "refractory alloy", "max_temperature_c": 1200},
    "V4CR4TI": {"name": "V-4Cr-4Ti", "family": "vanadium alloy", "max_temperature_c": 750},
}
ENVIRONMENTS = ("pwr_primary", "liquid_sodium", "molten_salt", "helium", "steam")
MAX_SWEEP_POINTS = 12
# Table rows per result: about 1,000 tokens of the loop's transcript for an analysis.
DEFAULT_ROWS = 60


class SkillError(Exception):
    """A simulated skill's failure. The loop gets its message as the call's error."""


def _value(low: float, high: float, *key: Any, digits: int = 1) -> float:
    """A number between *low* and *high* that depends on *key* and nothing else."""
    digest = hashlib.sha256("|".join(map(str, key)).encode()).digest()
    return round(low + (high - low) * int.from_bytes(digest[:8], "big") / 2**64, digits)


def _material(params: Dict[str, Any]) -> Tuple[str, Dict[str, Any]]:
    material_id = str(params["material_id"]).strip().upper()
    if material_id not in MATERIALS:
        raise SkillError(f"Unknown material '{params['material_id']}'. Known materials: {', '.join(MATERIALS)}.")
    return material_id, MATERIALS[material_id]


def _peak(material_id: str, temperature: float) -> float:
    """The peak temperature of a thermal run, the same in a single run and in a sweep."""
    return round(temperature + 273.15 + _value(15, 90, material_id, f"{temperature:g}", "peak"), 1)


def _validated(material_id: str, material: Dict[str, Any], temperature: float) -> None:
    if temperature > material["max_temperature_c"]:
        raise SkillError(
            f"{temperature:g} C is above the validated range of {material_id} "
            f"(maximum {material['max_temperature_c']} C)."
        )


def _list_materials(skills: "SimulatedSkills", params: Dict[str, Any]) -> Dict[str, Any]:
    rows = [{"material_id": key, "name": entry["name"], "family": entry["family"]} for key, entry in MATERIALS.items()]
    return {"message": f"{len(rows)} materials are available.", "materials": rows}


def _properties(skills: "SimulatedSkills", params: Dict[str, Any]) -> Dict[str, Any]:
    material_id, material = _material(params)
    limit = material["max_temperature_c"]
    density = _value(6.4, 10.2, material_id, "density", digits=2)
    table = [
        {
            # From 20 C to the limit; a table of one row is the row at 20 C.
            "temperature_c": round(20 + (limit - 20) * row / max(skills.rows - 1, 1)),
            "yield_strength_mpa": _value(120, 900, material_id, row, "yield"),
            "thermal_conductivity_w_mk": _value(8, 45, material_id, row, "conductivity"),
        }
        for row in range(skills.rows)
    ]
    return {
        "message": f"{material['name']} ({material_id}): density {density} g/cm3, "
        f"maximum service temperature {limit} C.",
        "density_g_cm3": density,
        "max_temperature_c": limit,
        "melting_point_c": int(_value(1300, 2600, material_id, "melting", digits=0)),
        "properties": table,
    }


def _limits(skills: "SimulatedSkills", params: Dict[str, Any]) -> Dict[str, Any]:
    material_id, material = _material(params)
    dose = int(_value(20, 200, material_id, "dose limit", digits=0))
    rate = _value(5, 50, material_id, "corrosion limit")
    return {
        "message": f"Limits for {material_id}: at most {material['max_temperature_c']} C, {dose} dpa "
        f"and a corrosion rate of {rate} um/year.",
        "max_temperature_c": material["max_temperature_c"],
        "max_dose_dpa": dose,
        "max_corrosion_rate_um_per_year": rate,
        "code_case": f"N-{int(_value(200, 899, material_id, 'code case', digits=0))}",
    }


def _thermal(skills: "SimulatedSkills", params: Dict[str, Any]) -> Dict[str, Any]:
    material_id, material = _material(params)
    temperature = float(params["temperature_c"])
    _validated(material_id, material, temperature)
    key = (material_id, f"{temperature:g}")
    peak = _peak(material_id, temperature)
    stress = _value(80, 320, *key, "stress")
    nodes = [
        {
            "node": node,
            "temperature_k": round(peak - _value(0, 60, *key, node), 1),
            "stress_mpa": _value(40, 80, *key, node, "stress"),
        }
        for node in range(1, skills.rows + 1)
    ]
    artifact = skills.artifact(
        f"thermal_{material_id}_{temperature:g}C.e",
        "application/x-exodus",
        f"Temperature and stress field of {material_id} at {temperature:g} C",
    )
    return {
        "message": f"{material_id} at {temperature:g} C: peak temperature {peak} K, maximum stress {stress} MPa.",
        "peak_temperature_k": peak,
        "max_stress_mpa": stress,
        "fatigue_life_cycles": int(_value(2_000, 90_000, *key, "life", digits=0)),
        "nodes": nodes,
        "artifacts": [artifact],
    }


def _sweep(skills: "SimulatedSkills", params: Dict[str, Any]) -> Dict[str, Any]:
    material_id, material = _material(params)
    start, stop, step = (float(params[name]) for name in ("start_c", "stop_c", "step_c"))
    if step <= 0 or stop < start:
        raise SkillError("A sweep needs start_c at or below stop_c and a positive step_c.")
    count = int((stop - start) // step) + 1
    if count > MAX_SWEEP_POINTS:
        raise SkillError(f"A sweep takes at most {MAX_SWEEP_POINTS} temperatures; this one has {count}.")
    temperatures = [start + index * step for index in range(count)]
    _validated(material_id, material, temperatures[-1])
    runs = [{"temperature_c": value, "peak_temperature_k": _peak(material_id, value)} for value in temperatures]
    artifacts = [
        skills.artifact(
            f"sweep_{material_id}_{value:g}C.e",
            "application/x-exodus",
            f"Temperature field of {material_id} at {value:g} C (sweep)",
        )
        for value in temperatures
    ]
    hottest = max(runs, key=lambda run: run["peak_temperature_k"])
    return {
        "message": f"{material_id} sweep of {len(runs)} temperatures from {start:g} to {temperatures[-1]:g} C: "
        f"highest peak {hottest['peak_temperature_k']} K at {hottest['temperature_c']:g} C.",
        "runs": runs,
        "artifacts": artifacts,
    }


def _corrosion(skills: "SimulatedSkills", params: Dict[str, Any]) -> Dict[str, Any]:
    material_id, _ = _material(params)
    environment = str(params["environment"])
    temperature = float(params["temperature_c"])
    hours = float(params.get("exposure_hours") or 10_000)
    key = (material_id, environment, f"{temperature:g}")
    rate = _value(0.5, 60, *key, "rate")
    loss = round(rate * hours / 8_760, 1)
    history = [
        {"hours": round(hours * row / skills.rows), "wall_loss_um": round(loss * row / skills.rows, 2)}
        for row in range(1, skills.rows + 1)
    ]
    artifact = skills.artifact(
        f"corrosion_{material_id}_{environment}.csv",
        "text/csv",
        f"Wall loss of {material_id} in {environment} at {temperature:g} C over {hours:g} h",
    )
    return {
        "message": f"{material_id} in {environment} at {temperature:g} C: corrosion rate {rate} um/year, "
        f"wall loss {loss} um after {hours:g} h.",
        "corrosion_rate_um_per_year": rate,
        "wall_loss_um": loss,
        "pitting_index": _value(0, 1, *key, "pitting", digits=2),
        "history": history,
        "artifacts": [artifact],
    }


def _radiation(skills: "SimulatedSkills", params: Dict[str, Any]) -> Dict[str, Any]:
    material_id, _ = _material(params)
    dose, temperature = float(params["dose_dpa"]), float(params["temperature_c"])
    key = (material_id, f"{dose:g}", f"{temperature:g}")
    shift = _value(5, 180, *key, "dbtt")
    swelling = _value(0, 6, *key, "swelling", digits=2)
    history = [
        {"dose_dpa": round(dose * row / skills.rows, 2), "swelling_percent": round(swelling * row / skills.rows, 3)}
        for row in range(1, skills.rows + 1)
    ]
    return {
        "message": f"{material_id} at {dose:g} dpa and {temperature:g} C: DBTT shift {shift} K, swelling {swelling} %.",
        "dbtt_shift_k": shift,
        "swelling_percent": swelling,
        "hardening_mpa": _value(20, 400, *key, "hardening"),
        "helium_appm": _value(1, 900, *key, "helium"),
        "history": history,
    }


def _plot(skills: "SimulatedSkills", params: Dict[str, Any]) -> Dict[str, Any]:
    source, quantity = str(params["artifact_id"]), str(params["quantity"])
    artifact = skills.artifact(f"{quantity}_{source}.png", "image/png", f"Plot of {quantity} from {source}")
    return {"message": f"Plotted {quantity} from {source}.", "source_artifact_id": source, "artifacts": [artifact]}


def _report(skills: "SimulatedSkills", params: Dict[str, Any]) -> Dict[str, Any]:
    title, sources = str(params["title"]), [str(item) for item in params["artifact_ids"]]
    artifact = skills.artifact(f"{title}.pdf", "application/pdf", f"Report '{title}' from {len(sources)} artifacts")
    return {
        "message": f"Report '{title}' compiled from {len(sources)} artifacts.",
        "source_artifact_ids": sources,
        "pages": 2 + 3 * len(sources),
        "artifacts": [artifact],
    }


@dataclass(frozen=True)
class Skill:
    capability: AgentCapability
    run: Callable[["SimulatedSkills", Dict[str, Any]], Dict[str, Any]]


_MATERIAL = {"type": "string", "description": "Material id, such as SS316."}
_TEMPERATURE = {"type": "number", "description": "Operating temperature in degrees Celsius."}


def _skill(
    skill_id: str,
    agent: str,
    description: str,
    properties: Dict[str, Dict[str, Any]],
    run: Callable[["SimulatedSkills", Dict[str, Any]], Dict[str, Any]],
    *,
    optional: Tuple[str, ...] = (),
    requires_approval: bool = False,
) -> Skill:
    capability = AgentCapability(
        agent_id=agent.lower().replace(" ", "-"),
        agent_name=agent,
        agent_url=f"http://backend:8000/a2a/{agent.lower().replace(' ', '-')}",
        skill_id=skill_id,
        skill_name=skill_id.replace("_", " ").capitalize(),
        description=description,
        input_schema={
            "type": "object",
            "properties": properties,
            "required": [name for name in properties if name not in optional],
        },
        requires_approval=requires_approval,
    )
    return Skill(capability, run)


SKILLS: Dict[str, Skill] = {
    skill.capability.skill_id: skill
    for skill in (
        _skill("list_materials", "Material Data Agent", "List the materials in the database.", {}, _list_materials),
        _skill(
            "get_material_properties",
            "Material Data Agent",
            "Density, melting point and temperature-dependent properties of one material.",
            {"material_id": _MATERIAL},
            _properties,
        ),
        _skill(
            "get_regulatory_limits",
            "Material Data Agent",
            "The temperature, dose and corrosion limits that apply to one material.",
            {"material_id": _MATERIAL},
            _limits,
        ),
        _skill(
            "analyze_thermal",
            "Thermal Agent",
            "Thermal analysis of one material at one temperature: peak temperature, stress and fatigue life. "
            "Produces the temperature field as an artifact.",
            {"material_id": _MATERIAL, "temperature_c": _TEMPERATURE},
            _thermal,
        ),
        _skill(
            "run_temperature_sweep",
            "Thermal Agent",
            f"Thermal analyses of one material over a temperature range, at most {MAX_SWEEP_POINTS} temperatures. "
            "Produces one temperature field per temperature.",
            {
                "material_id": _MATERIAL,
                "start_c": {"type": "number", "description": "First temperature in degrees Celsius."},
                "stop_c": {"type": "number", "description": "Last temperature in degrees Celsius."},
                "step_c": {"type": "number", "exclusiveMinimum": 0, "description": "Temperature step."},
            },
            _sweep,
        ),
        _skill(
            "analyze_corrosion",
            "Corrosion Agent",
            "Corrosion rate and wall loss of one material in one environment.",
            {
                "material_id": _MATERIAL,
                "environment": {"type": "string", "enum": list(ENVIRONMENTS), "description": "Coolant environment."},
                "temperature_c": _TEMPERATURE,
                "exposure_hours": {"type": "number", "description": "Exposure time in hours. Default 10,000."},
            },
            _corrosion,
            optional=("exposure_hours",),
            requires_approval=True,
        ),
        _skill(
            "analyze_radiation_damage",
            "Radiation Agent",
            "Embrittlement, swelling and hardening of one material at one dose and temperature.",
            {
                "material_id": _MATERIAL,
                "dose_dpa": {"type": "number", "description": "Dose in displacements per atom."},
                "temperature_c": _TEMPERATURE,
            },
            _radiation,
        ),
        _skill(
            "plot_result",
            "Plot Agent",
            "Plot one quantity of a result artifact as a PNG image.",
            {
                "artifact_id": {"type": "string", "description": "The result to plot.", "x_artifact_ref": "single"},
                "quantity": {"type": "string", "description": "What to plot, such as temperature or stress."},
            },
            _plot,
        ),
        _skill(
            "compile_report",
            "Synthesis Agent",
            "Compile result artifacts into one PDF report.",
            {
                "title": {"type": "string", "description": "Report title."},
                "artifact_ids": {
                    "type": "array",
                    "items": {"type": "string"},
                    "minItems": 1,
                    "description": "The artifacts to include.",
                    "x_artifact_ref": "multiple",
                },
            },
            _report,
        ),
    )
}


class SimulatedSkills:
    """The skills of one recorded conversation: what the loop is offered, and its results.

    ``invoke`` stands in for ``orchestrator.skills.invoke_skill`` and ``get_capabilities``
    for the capability cache's. Use one instance per conversation: an artifact id depends
    on how many calls came before it, as a new artifact does at a real agent.
    """

    def __init__(self, rows: int = DEFAULT_ROWS) -> None:
        self.rows = rows
        self.count = 0

    async def get_capabilities(self) -> List[AgentCapability]:
        return [skill.capability for skill in SKILLS.values()]

    def artifact(self, name: str, mime_type: str, description: str) -> Dict[str, Any]:
        digest = hashlib.sha256(f"{self.count}|{name}".encode()).hexdigest()
        return {
            "artifact_id": f"art-{digest[:10]}",
            "name": name,
            "mime_type": mime_type,
            "description": description,
            "uri": f"deeplynx://organizations/1/projects/1/items/{int(digest[10:16], 16)}",
        }

    async def invoke(
        self, skill_id: str, params: Dict[str, Any], conversation_id: str, emit_status: bool = True
    ) -> Dict[str, Any]:
        self.count += 1
        try:
            result = SKILLS[skill_id].run(self, params)
        except SkillError as exc:
            return {"skill_id": skill_id, "error": str(exc)}
        return {"skill_id": skill_id, "result": {"status": "success", **result}}
