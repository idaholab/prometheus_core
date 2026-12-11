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

from __future__ import annotations

import json
from typing import Any, Dict

from capability_cache import get_capability_cache
from orchestration.param_schema import (
    extract_required_param_paths,
    has_param_path,
    normalize_params_for_input_schema,
)

from . import hooks, runtime, task_tracking

# The "'<skill>' failed: ..." status line is shown in the browser, so it carries a
# short, single-line summary of the error. The full error stays in the tool result
# for the model.
_STATUS_ERROR_MAX_CHARS = 200


def _failed_status(skill_id: str, error: Any) -> str:
    summary = " ".join(str(error).split())
    if len(summary) > _STATUS_ERROR_MAX_CHARS:
        summary = summary[: _STATUS_ERROR_MAX_CHARS - 3].rstrip() + "..."
    return f"'{skill_id}' failed: {summary or 'unknown error'}"


async def find_tool_for_skill(skill_id: str, refresh_on_miss: bool = True):
    """Find tool by skill id and optionally refresh discovery once on cache miss."""
    for tool in runtime.create_tools():
        if tool.name == skill_id:
            return tool

    if refresh_on_miss:
        await runtime.refresh_dynamic_components(trigger=f"tool_miss:{skill_id}")
        for tool in runtime.create_tools():
            if tool.name == skill_id:
                return tool

    return None


async def invoke_skill(
    skill_id: str,
    params: Dict[str, Any],
    conversation_id: str,
    emit_status: bool = True,
) -> Dict[str, Any]:
    """Invoke a single discovered skill, tracking it as a Task Graph node."""
    invoke_params = dict(params)
    resume_node_id = invoke_params.pop("_task_graph_node_id", None)
    resume_root_id = invoke_params.pop("_task_graph_root_id", None)
    async with task_tracking.track_skill(
        conversation_id,
        skill_id,
        title=skill_id,
        resume_node_id=resume_node_id,
        resume_root_id=resume_root_id,
    ) as tracker:
        result = await _invoke_skill_impl(skill_id, invoke_params, conversation_id, tracker, emit_status)
        task_tracking.apply_result_outcome(tracker, result)
        if result.get("input_required") and tracker.active:
            result = {
                **result,
                "_task_graph_node_id": tracker.node_id,
                "_task_graph_root_id": task_tracking.current_root_id() or tracker.node_id,
            }
        return result


async def _invoke_skill_impl(
    skill_id: str,
    params: Dict[str, Any],
    conversation_id: str,
    tracker: task_tracking.SkillTracker,
    emit_status: bool = True,
) -> Dict[str, Any]:
    """Invoke a single discovered skill with validation and normalized output."""
    if emit_status:
        runtime.store_status_update(conversation_id, f"Invoking '{skill_id}'.")
    tool = await find_tool_for_skill(skill_id, refresh_on_miss=True)
    if not tool:
        if emit_status:
            runtime.store_status_update(conversation_id, f"Capability '{skill_id}' is currently unavailable.")
        return {
            "skill_id": skill_id,
            "error": f"Capability '{skill_id}' is not currently available.",
        }

    cache = get_capability_cache()
    capability = await cache.get_capability_by_skill_id(skill_id)

    required_params = extract_required_param_paths(capability.input_schema) if capability else []
    material_ids = params.get("material_ids")

    # Dispatch middleware identity: routing id and display name resolved here;
    # the AgentCallContext itself is built per dispatch attempt (invoke_once),
    # so batch materials and parallel calls each get their own call_id.
    agent_id = getattr(capability, "agent_id", None) or skill_id
    agent_name = getattr(capability, "agent_name", None) or skill_id

    async def invoke_once(single_params: Dict[str, Any]) -> Dict[str, Any]:
        call_context = hooks.AgentCallContext(
            conversation_id=conversation_id,
            skill_id=skill_id,
            agent_id=str(agent_id),
            agent_name=str(agent_name),
            node_id=tracker.node_id or None,
        )
        input_schema = capability.input_schema if capability else None
        invoke_params = normalize_params_for_input_schema(dict(single_params), input_schema=input_schema)
        invoke_params["conversation_id"] = conversation_id
        # Every dispatch reports the artifacts it produced to the current turn.
        invoke_params["_artifact_callback"] = task_tracking.record_produced_artifacts
        if capability and getattr(capability, "supports_streaming", False):

            async def _status_callback(message: str) -> None:
                # Middleware on_event is sync by decision: progress events are
                # latency-sensitive and fire inside the stream-consume loop, so
                # the rewrite happens inline and cannot backpressure the stream.
                text = hooks.run_on_event(call_context, str(message or "").strip())
                if text:
                    tracker.progress(text)
                    runtime.store_status_update(conversation_id, f"[{skill_id}] {text}")

            async def _background_callback(metadata: Dict[str, Any]) -> None:
                # The agent declared itself long-running: ask the orchestrator to
                # detach this turn. The skill node is resolved from the current
                # task-tracking context.
                task_tracking.request_background()
                runtime.store_status_update(conversation_id, f"[{skill_id}] running in the background.")

            async def _interaction_callback(metadata: Dict[str, Any]) -> None:
                # A specialist paused for the user's approval. The backend already
                # holds the request and shows it; relay the pause upstream with the
                # skill and agent attached so it lands in this turn. The answer goes
                # agent <-> backend directly, never through here.
                interaction = dict(metadata.get("interaction") or {})
                interaction.setdefault("skill", skill_id)
                agent = getattr(capability, "agent_name", None)
                if agent:
                    interaction.setdefault("agent", agent)
                tracker.progress("Waiting for your approval")
                runtime.store_status_update(
                    conversation_id,
                    f"[{skill_id}] Waiting for your approval",
                    metadata={"interaction": interaction},
                )

            invoke_params["_status_callback"] = _status_callback
            invoke_params["_background_callback"] = _background_callback
            invoke_params["_interaction_callback"] = _interaction_callback
        missing = [param for param in required_params if not has_param_path(invoke_params, param)]
        if missing:
            if emit_status:
                runtime.store_status_update(
                    conversation_id,
                    f"Missing required parameters for '{skill_id}': {', '.join(missing)}.",
                )
            return {
                "error": f"Missing required parameters for '{skill_id}': {missing}",
                "missing_required_params": missing,
            }
        # Middleware on_request: normalized params entering the agent, with
        # the framework's reserved ``_*`` keys stripped and re-applied.
        invoke_params = await hooks.run_on_request(call_context, invoke_params)
        try:
            raw_result = await tool.ainvoke(invoke_params)
            if isinstance(raw_result, str):
                try:
                    result_data = json.loads(raw_result)
                except json.JSONDecodeError:
                    result_data = {"raw_response": raw_result}
            else:
                result_data = raw_result
            if isinstance(result_data, dict) and result_data.get("status") == "input_required":
                return await hooks.run_on_result(
                    call_context,
                    {
                        "input_required": result_data.get("input_required", {}),
                        "_a2a_context_id": result_data.get("_a2a_context_id"),
                        "_a2a_task_id": result_data.get("_a2a_task_id"),
                    },
                )
            if isinstance(result_data, dict) and result_data.get("error"):
                missing = [param for param in required_params if not has_param_path(invoke_params, param)]
                payload = {"error": str(result_data.get("error"))}
                if missing:
                    payload["missing_required_params"] = missing
                if emit_status:
                    # Same line as the exception path below: an unreachable agent
                    # comes back as an error *result* (call_agent catches it), and
                    # without this the status stream goes silent after "Invoking".
                    runtime.store_status_update(conversation_id, _failed_status(skill_id, payload["error"]))
                # A real dispatch failure is an error *result* (call_agent catches
                # every exception), so on_error fires here too; on_result still
                # receives the payload so a hook can rewrite it.
                await hooks.run_on_error(call_context, hooks.DispatchError(payload["error"]))
                return await hooks.run_on_result(call_context, payload)
            if emit_status:
                runtime.store_status_update(conversation_id, f"'{skill_id}' completed.")
            return await hooks.run_on_result(call_context, {"result": result_data})
        except Exception as e:
            await hooks.run_on_error(call_context, e)
            if emit_status:
                runtime.store_status_update(conversation_id, _failed_status(skill_id, e))
            return {"error": str(e)}

    # Batch path for comparison-style queries with multiple material IDs
    if "material_id" in required_params and isinstance(material_ids, list) and len(material_ids) > 1:
        by_material: Dict[str, Any] = {}
        errors: Dict[str, Any] = {}
        for material_id in material_ids:
            single = dict(params)
            single.pop("material_ids", None)
            single["material_id"] = material_id
            one = await invoke_once(single)
            if "input_required" in one:
                return {
                    "skill_id": skill_id,
                    "input_required": one["input_required"],
                    "_a2a_context_id": one.get("_a2a_context_id"),
                    "_a2a_task_id": one.get("_a2a_task_id"),
                }
            if "error" in one:
                errors[material_id] = one["error"]
            else:
                by_material[material_id] = one.get("result")

        if errors and not by_material:
            return {"skill_id": skill_id, "error": json.dumps(errors)}

        result_payload: Dict[str, Any] = {
            "materials": material_ids,
            "by_material": by_material,
        }
        if errors:
            result_payload["partial_errors"] = errors
        return {"skill_id": skill_id, "result": result_payload}

    one = await invoke_once(params)
    if "input_required" in one:
        return {
            "skill_id": skill_id,
            "input_required": one["input_required"],
            "_a2a_context_id": one.get("_a2a_context_id"),
            "_a2a_task_id": one.get("_a2a_task_id"),
        }
    if "error" in one:
        item = {"skill_id": skill_id, "error": one["error"]}
        if one.get("missing_required_params"):
            item["missing_required_params"] = one["missing_required_params"]
        return item
    return {"skill_id": skill_id, "result": one.get("result")}
