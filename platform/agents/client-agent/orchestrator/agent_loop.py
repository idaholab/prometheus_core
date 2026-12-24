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

"""Tool-calling orchestration loop.

Every registered skill (and workflow template) is a tool. The LLM sees the
whole conversation — user turns, its own earlier tool calls, and their compact
results with artifact ids — and decides the next fully parameterized call after
each result arrives. Decomposition, chaining, and data flow between steps are
ordinary tool-calling behavior; there is no up-front plan of calls. With
``ORCHESTRATOR_TASK_PLAN`` on, a multi-step request first gets a task-level to-do
list the user approves (``task_plan``), which the model sees on every step.

The unfinished tool calls of the latest assistant message ("pending calls")
persist in conversation state, so the loop can pause for a form, an approval,
or a specialist's INPUT_REQUIRED and resume on a later request. See
``docs/docs/dev-docs/agent-loop-orchestration.md``.
"""

from __future__ import annotations

import asyncio
import contextlib
import copy
import json
import logging
import math
import re
import time
import uuid
from dataclasses import dataclass, field, replace
from pathlib import Path
from typing import Any, Callable, Dict, List, Literal, Mapping, NamedTuple, Optional, Sequence, Tuple, cast

from jsonschema import Draft202012Validator
from prometheus_api import load_prompt
from prometheus_api.llm_client import (
    CompactionRecord,
    Compactor,
    ContextBudget,
    LLMClientError,
    LLMContextWindowError,
    ToolCall,
    ToolDefinition,
    UsageAnchor,
    assistant_message,
    message_groups,
    select_tail,
    stub_tool_results,
    summary_message,
    tool_result_message,
)

import conversation_store

from artifact_handling import (
    extract_artifact_field_paths,
    merge_artifacts_into_context,
    summarize_artifacts_for_context,
)
from capability_cache import AgentCapability, get_capability_cache
from param_schema import (
    extract_required_param_paths,
    flatten_schema_properties,
    get_nested_value,
    has_param_path,
    normalize_params_for_input_schema,
    set_nested_value,
)
from workflow_library import (
    execute_workflow,
    get_workflow_registry,
    verify_workflow_source_health,
    workflow_tool_name,
)

from . import runtime, task_plan, task_tracking
from .skills import invoke_skill
from .utils import extract_result_text

logger = logging.getLogger(__name__)

PROMPTS_DIR = Path(__file__).resolve().parent.parent / "prompts"
SYSTEM_PROMPT_TEMPLATE = load_prompt("orchestrator_system.txt", prompts_dir=PROMPTS_DIR)
TASK_PLAN_PROMPT_TEMPLATE = load_prompt("orchestrator_task_plan.txt", prompts_dir=PROMPTS_DIR)

MAX_LLM_TURNS = 12
#: ``max_tokens`` of a loop call, and what a context budget reserves for the answer.
MAX_OUTPUT_TOKENS = 4096
CONTEXT_LIMIT_MESSAGE = (
    "This conversation no longer fits the model's context window, even after condensing "
    "its earlier turns. Start a new conversation, or ask for a smaller step."
)
MAX_TRANSCRIPT_MESSAGES = 80
SUMMARY_CHARS = 2000
RESULT_CHARS = 6000
# How much of a tool result's first line (summary, error, answer or inputs) its stub keeps.
STUB_CHARS = 200
# Newest-inputs digest in the system prompt: skills listed, chars per skill.
MAX_DIGEST_SKILLS = 20
DIGEST_INPUT_CHARS = 400
ASK_USER_TOOL = "ask_user"
PROPOSE_PLAN_TOOL = "propose_plan"
UPDATE_PLAN_TOOL = "update_plan"
# Attached by the orchestrator on every invocation; never model-authored.
ORCHESTRATOR_PARAMS = {"artifacts", "conversation_id"}

_TOOL_NAME_RE = re.compile(r"[^a-zA-Z0-9_-]+")
_SCHEMA_MAP_KEYS = {"properties", "patternProperties", "$defs", "definitions"}

ToolKind = Literal["skill", "workflow", "ask_user", "plan"]
CallStatus = Literal[
    "needs_args",  # required user-input parameters missing → form
    "needs_answer",  # ask_user question → form
    "needs_approval",  # skill/workflow requires approval, or a task plan → plan_ready
    "ready",  # validated, runnable
    "resume",  # INPUT_REQUIRED answered, resume the same A2A task
    "waiting_input",  # specialist returned INPUT_REQUIRED → form
    "done",  # has a tool-result message
]
USER_BLOCKING = {"needs_args", "needs_answer", "waiting_input"}


@dataclass(frozen=True)
class ToolSpec:
    """One tool advertised to the orchestrator LLM."""

    name: str
    kind: ToolKind
    target: str
    label: str
    agent_name: str
    description: str
    parameters: Dict[str, Any]
    input_schema: Dict[str, Any] = field(default_factory=dict)
    user_required: Tuple[str, ...] = ()
    runtime_required: Tuple[str, ...] = ()
    requires_approval: bool = False
    expected_duration_seconds: int = 30
    # Workflow tools only: form metadata per required input path.
    form_fields: Tuple[Dict[str, Any], ...] = ()
    # Workflow tools only: form metadata per optional input path; never asked for.
    optional_fields: Tuple[Dict[str, Any], ...] = ()

    def definition(self) -> ToolDefinition:
        return ToolDefinition(name=self.name, description=self.description, parameters=self.parameters)


@dataclass
class LoopOutcome:
    """Where :func:`advance` stopped."""

    kind: Literal["final", "needs_info", "needs_approval", "error"]
    message: str = ""
    questions: List[Dict[str, Any]] = field(default_factory=list)
    plan: Optional[Dict[str, Any]] = None


ASK_USER_SPEC = ToolSpec(
    name=ASK_USER_TOOL,
    kind="ask_user",
    target=ASK_USER_TOOL,
    label="Ask user",
    agent_name="orchestrator",
    description=(
        "Ask the user open clarification questions that no skill parameter captures. "
        "The questions are shown as a form; the answers come back as this tool's result. "
        "Set required=false on a follow-up that only applies to some answers of another "
        "question (e.g. 'If Other, describe ...'), so the form can be submitted without it."
    ),
    parameters={
        "type": "object",
        "properties": {
            "questions": {
                "type": "array",
                "minItems": 1,
                "items": {
                    "type": "object",
                    "properties": {
                        "field": {"type": "string", "description": "snake_case key for the answer."},
                        "question": {"type": "string", "description": "Question shown to the user."},
                        "type": {"type": "string", "enum": ["text", "number", "select", "checkbox"]},
                        "options": {"type": "array", "items": {"type": "string"}},
                        "required": {
                            "type": "boolean",
                            "description": "Must be answered before submitting (default true).",
                        },
                    },
                    "required": ["field", "question"],
                },
            }
        },
        "required": ["questions"],
    },
)


PROPOSE_PLAN_SPEC = ToolSpec(
    name=PROPOSE_PLAN_TOOL,
    kind="plan",
    target=PROPOSE_PLAN_TOOL,
    label="Propose plan",
    agent_name="orchestrator",
    description=(
        "Propose the plan for a request that needs more than one skill call, as a short to-do "
        "list of outcomes, before calling any skill. The user approves it before anything runs, "
        "so make this the only call in its message. Also use it to replace the plan when the "
        "user starts a new, unrelated request."
    ),
    parameters={
        "type": "object",
        "properties": {
            "goal": {"type": "string", "description": "What the plan achieves, in one sentence."},
            "tasks": {
                "type": "array",
                "minItems": 1,
                "maxItems": task_plan.MAX_TASKS,
                "items": {
                    "type": "object",
                    "properties": {
                        "id": {"type": "string", "description": "Short stable id, e.g. '1'."},
                        "title": {"type": "string", "description": "The task's outcome, e.g. 'Mesh the bracket'."},
                        "depends_on": {
                            "type": "array",
                            "items": {"type": "string"},
                            "description": "Ids of the tasks whose results this task needs.",
                        },
                    },
                    "required": ["id", "title"],
                },
            },
        },
        "required": ["goal", "tasks"],
    },
)


UPDATE_PLAN_SPEC = ToolSpec(
    name=UPDATE_PLAN_TOOL,
    kind="plan",
    target=UPDATE_PLAN_TOOL,
    label="Update plan",
    agent_name="orchestrator",
    description=(
        "Keep the approved plan current: send the whole task list with each task's status. Status "
        "and depends_on changes apply at once. Adding, removing, skipping, bringing back a skipped "
        "task or retitling a task is a change of plan the user must approve; give the reason, and "
        "put the first call of the new approach in the same message."
    ),
    parameters={
        "type": "object",
        "properties": {
            "tasks": {
                "type": "array",
                "minItems": 1,
                "maxItems": task_plan.MAX_TASKS,
                "items": {
                    "type": "object",
                    "properties": {
                        "id": {"type": "string", "description": "The task's id; a new id adds a task."},
                        "title": {"type": "string", "description": "Leave out to keep the current title."},
                        "status": {"type": "string", "enum": list(task_plan.STATUSES)},
                        "depends_on": {"type": "array", "items": {"type": "string"}},
                    },
                    "required": ["id", "status"],
                },
            },
            "reason": {"type": "string", "description": "Why the plan changes, shown to the user."},
        },
        "required": ["tasks"],
    },
)


# --------------------------------------------------------------------------- #
# Tool catalog
# --------------------------------------------------------------------------- #


def _tool_name(raw: str) -> str:
    name = _TOOL_NAME_RE.sub("_", str(raw or "")).strip("_") or "tool"
    return name[:64]


def _unique_tool_name(base: str, taken: Mapping[str, Any]) -> str:
    name = base
    index = 2
    while name in taken:
        suffix = f"_{index}"
        name = f"{base[: 64 - len(suffix)]}{suffix}"
        index += 1
    return name


def _clean_schema(node: Any) -> Any:
    """Drop vendor keywords (``x_*`` / ``x-*``) so providers see plain JSON Schema."""
    if isinstance(node, list):
        return [_clean_schema(item) for item in node]
    if not isinstance(node, dict):
        return node
    cleaned: Dict[str, Any] = {}
    for key, value in node.items():
        if key in _SCHEMA_MAP_KEYS and isinstance(value, dict):
            cleaned[key] = {name: _clean_schema(sub) for name, sub in value.items()}
        elif key.startswith(("x_", "x-")):
            continue
        else:
            cleaned[key] = _clean_schema(value)
    return cleaned


def _advertised_parameters(input_schema: Dict[str, Any]) -> Dict[str, Any]:
    schema = copy.deepcopy(input_schema) if isinstance(input_schema, dict) else {}
    properties_by_path = flatten_schema_properties(schema)
    for path, mode in extract_artifact_field_paths(schema).items():
        prop = properties_by_path.get(path)
        if prop is None:
            continue
        hint = (
            "List of artifact_ids of existing conversation artifacts."
            if mode == "multiple"
            else "artifact_id of an existing conversation artifact."
        )
        prop["description"] = f"{prop.get('description', '')} {hint}".strip()
    schema = _clean_schema(schema)
    properties = dict(schema.get("properties") or {})
    for name in ORCHESTRATOR_PARAMS:
        properties.pop(name, None)
    schema["type"] = "object"
    schema["properties"] = properties
    required = [name for name in schema.get("required") or [] if name in properties]
    if required:
        schema["required"] = required
    else:
        schema.pop("required", None)
    return schema


def _skill_spec(name: str, capability: AgentCapability) -> ToolSpec:
    input_schema = capability.input_schema if isinstance(capability.input_schema, dict) else {}
    # Users never type artifact ids: a missing artifact reference is the model's to fill.
    artifact_paths = extract_artifact_field_paths(input_schema)
    user_required = [
        path
        for path in extract_required_param_paths(input_schema)
        if path.split(".", 1)[0] not in ORCHESTRATOR_PARAMS and path not in artifact_paths
    ]
    all_required = [
        path
        for path in extract_required_param_paths(input_schema, include_internal=True)
        if path.split(".", 1)[0] not in ORCHESTRATOR_PARAMS
    ]
    description = capability.description or capability.skill_name
    if capability.usage_notes:
        description = f"{description}\nUsage: {capability.usage_notes}"
    if capability.requires_approval:
        description = f"{description}\nRequires user approval before it runs."
    return ToolSpec(
        name=name,
        kind="skill",
        target=capability.skill_id,
        label=capability.skill_name or capability.skill_id,
        agent_name=capability.agent_name,
        description=description,
        parameters=_advertised_parameters(input_schema),
        input_schema=input_schema,
        user_required=tuple(user_required),
        runtime_required=tuple(path for path in all_required if path not in user_required),
        requires_approval=bool(capability.requires_approval),
        expected_duration_seconds=int(capability.expected_duration_seconds or 30),
    )


def _json_type(field_type: Any) -> str:
    text = str(field_type or "").strip().lower()
    if text in {"number", "float"}:
        return "number"
    if text == "integer":
        return "integer"
    if text in {"boolean", "checkbox"}:
        return "boolean"
    return "string"


def _workflow_spec(
    name: str,
    workflow: Any,
    capabilities_by_skill: Dict[str, AgentCapability],
) -> ToolSpec:
    definition = workflow.definition
    form = get_workflow_registry().build_input_form(
        workflow_id=definition.id,
        version=definition.version,
        capabilities_by_skill=capabilities_by_skill,
        include_optional=True,
    )
    fields = form.get("fields", [])
    required_fields = [form_field for form_field in fields if form_field.get("required", True)]
    properties: Dict[str, Any] = {}
    for form_field in required_fields:
        prop: Dict[str, Any] = {
            "type": _json_type(form_field.get("type")),
            "description": str(form_field.get("description") or form_field.get("label") or ""),
        }
        if isinstance(form_field.get("options"), list) and form_field["options"]:
            prop["enum"] = [str(option) for option in form_field["options"]]
        properties[str(form_field["field"])] = prop
    steps = ", ".join(step.skill_id for step in definition.steps)
    description = f"{definition.name}: {definition.description}\nSteps: {steps}"
    if definition.metadata.requires_approval:
        description = f"{description}\nRequires user approval before it runs."
    return ToolSpec(
        name=name,
        kind="workflow",
        target=definition.id,
        label=definition.ui.display_name or definition.name,
        agent_name="workflow",
        description=description,
        parameters={"type": "object", "properties": properties},
        user_required=tuple(workflow.required_input_paths),
        requires_approval=bool(definition.metadata.requires_approval),
        expected_duration_seconds=int(definition.metadata.estimated_duration_seconds or 120),
        form_fields=tuple(required_fields),
        optional_fields=tuple(form_field for form_field in fields if not form_field.get("required", True)),
    )


async def build_tool_catalog() -> Dict[str, ToolSpec]:
    """Advertise every registered skill and workflow template as a tool."""
    capabilities = await get_capability_cache().get_capabilities()
    specs: Dict[str, ToolSpec] = {ASK_USER_TOOL: ASK_USER_SPEC}
    if runtime.ENABLE_TASK_PLAN:
        specs[PROPOSE_PLAN_TOOL] = PROPOSE_PLAN_SPEC
        specs[UPDATE_PLAN_TOOL] = UPDATE_PLAN_SPEC
    for capability in capabilities:
        name = _unique_tool_name(_tool_name(capability.skill_id), specs)
        specs[name] = _skill_spec(name, capability)
    if runtime.ENABLE_WORKFLOW_LIBRARY:
        capabilities_by_skill = {cap.skill_id: cap for cap in capabilities}
        seen_ids: set[str] = set()
        # list_all() is sorted by (id, version); the last entry per id is the newest.
        for workflow in reversed(get_workflow_registry().list_all()):
            if workflow.definition.id in seen_ids:
                continue
            seen_ids.add(workflow.definition.id)
            name = _unique_tool_name(workflow_tool_name(workflow.definition.id), specs)
            specs[name] = _workflow_spec(name, workflow, capabilities_by_skill)
    return specs


def workflow_tool_for(catalog: Mapping[str, ToolSpec], workflow_id: str) -> Optional[ToolSpec]:
    for spec in catalog.values():
        if spec.kind == "workflow" and spec.target == workflow_id:
            return spec
    return None


# --------------------------------------------------------------------------- #
# Transcript
# --------------------------------------------------------------------------- #


def _call_record(call: ToolCall) -> Dict[str, Any]:
    return {
        "id": call.id or f"call_{uuid.uuid4().hex[:16]}",
        "name": call.name,
        "arguments": dict(call.arguments),
        "arguments_error": call.arguments_error,
    }


def upload_note(
    state: Dict[str, Any],
    uploaded_artifact_ids: Optional[List[str]] = None,
    received_files: Optional[List[Dict[str, Any]]] = None,
) -> str:
    """The transcript note that names this message's uploads; "" without uploads."""
    note = ""
    catalog = {
        artifact["artifact_id"]: artifact
        for artifact in summarize_artifacts_for_context((state.get("context") or {}).get("artifacts"))
    }
    uploaded = [
        f"{artifact_id} ({catalog[artifact_id]['name']})" if artifact_id in catalog else artifact_id
        for artifact_id in uploaded_artifact_ids or []
    ]
    if uploaded:
        note += "\n\n[Files uploaded with this message: " + ", ".join(uploaded) + "]"
    unstored = [str(item.get("name") or "") for item in received_files or [] if isinstance(item, dict)]
    if any(unstored):
        note += "\n\n[Files received but not stored: " + ", ".join(filter(None, unstored)) + "]"
    return note


def begin_user_turn(
    state: Dict[str, Any],
    query: str,
    *,
    uploaded_artifact_ids: Optional[List[str]] = None,
    received_files: Optional[List[Dict[str, Any]]] = None,
) -> None:
    """Append a user message and reset per-turn bookkeeping."""
    content = str(query or "").strip() + upload_note(state, uploaded_artifact_ids, received_files)
    messages = state.setdefault("llm_messages", [])
    messages.append({"role": "user", "content": content or "(empty message)"})
    state["llm_messages"] = bounded_transcript(messages, state)
    # A new task: the turns of the previous one are closed.
    state["task_turn_ids"] = []
    join_task(state)
    state["pending_calls"] = []
    state["pending_note"] = ""
    state["turn_tool_results"] = {}
    state["turn_tool_inputs"] = {}
    if not runtime.ENABLE_TASK_PLAN or not task_plan.has_open_tasks(state.get("task_plan")):
        # A finished plan must not steer the next request, nor one kept from before the flag went off.
        state["task_plan"] = None
    unused = state.pop("start_inputs", None)
    if unused:
        # The model never called the workflow the values were sent with; names only, no values.
        logger.warning(
            "Dropping the start inputs held for %s (%s): the model never called it",
            unused["tool"],
            ", ".join(sorted(unused["values"])),
        )


def join_task(state: Dict[str, Any]) -> None:
    """Add the current turn to the task in progress (``state["task_turn_ids"]``).

    A task is one user request with every reply that resumes it: each resume runs
    under a turn id of its own. The list names the turns whose messages a compaction
    must leave verbatim (``may_summarise``). Outside a turn nothing is added.
    """
    turn_id = task_tracking.current_turn_id()
    turn_ids = state.setdefault("task_turn_ids", [])
    if turn_id and turn_id not in turn_ids:
        turn_ids.append(turn_id)


def bounded_transcript(messages: List[Dict[str, Any]], state: Mapping[str, Any]) -> List[Dict[str, Any]]:
    """*messages* as the loop keeps them for the conversation *state*: trimmed, unless
    compaction is what bounds them.

    With ``runtime.compaction_enabled()`` nothing is dropped here. The trim counts
    messages and drops whole turns without a summary. A compaction lowers tokens, not
    the number of messages, so the trim would take a turn before any summary held it.

    Not where nothing triggers a compaction: the model's context window is unknown and
    the deployment set no threshold (``state["compaction_trigger"]`` is ``False``).
    There the transcript would only grow, so the trim runs as it does without compaction.
    """
    compacting = runtime.compaction_enabled() and state.get("compaction_trigger") is not False
    return messages if compacting else trim_transcript(messages)


def trim_transcript(messages: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Drop the oldest turns, cutting only at user messages so no tool result is orphaned."""
    if len(messages) <= MAX_TRANSCRIPT_MESSAGES:
        return messages
    start = len(messages) - MAX_TRANSCRIPT_MESSAGES
    for index in range(start, len(messages)):
        if messages[index].get("role") == "user":
            return messages[index:]
    return messages


def inject_tool_call(
    state: Dict[str, Any],
    catalog: Mapping[str, ToolSpec],
    spec: ToolSpec,
    values: Mapping[str, Any],
    note: str,
    *,
    workflow_version: Optional[str] = None,
    selection_source: Optional[str] = None,
) -> None:
    """Record a platform-chosen call (explicit workflow start) as if the model made it.

    ``values`` are the inputs sent with the start, matched and coerced by ``start_values``.
    """
    inputs, extra = start_values(spec, values)
    arguments = {**extra, **{path: value for path, value in inputs.items() if value is not None}}
    call_id = f"call_{uuid.uuid4().hex[:16]}"
    state["llm_messages"].append(
        {
            "role": "assistant",
            "content": None,
            "tool_calls": [
                {
                    "id": call_id,
                    "type": "function",
                    "function": {"name": spec.name, "arguments": json.dumps(arguments)},
                }
            ],
        }
    )
    state["pending_note"] = note
    call = _new_call(
        {"id": call_id, "name": spec.name, "arguments": arguments, "arguments_error": None},
        catalog,
        state,
        source="user",
    )
    if "input_sources" in call:
        # Only the values that filled an input are the user's answers.
        call["input_sources"] = {path: "user" for path, value in inputs.items() if value is not None}
    _note_unparsed(call, [path for path, value in inputs.items() if value is None])
    if workflow_version:
        call["workflow_version"] = workflow_version
    if selection_source:
        call["selection_source"] = selection_source
    state["pending_calls"] = [call]


def hold_start_inputs(state: Dict[str, Any], spec: ToolSpec, values: Mapping[str, Any]) -> None:
    """Keep the inputs sent with a workflow slash command for the model's call of that workflow."""
    state["start_inputs"] = {"tool": spec.name, "values": dict(values)}


def _fill_start_inputs(state: Dict[str, Any], catalog: Mapping[str, ToolSpec]) -> None:
    """Put the held start inputs into the model's first call of their workflow.

    The given values replace the model's, in the call and in its stored tool call, so every
    later turn reads the values that ran. The model fills only the inputs the values leave
    out; a value that does not parse counts as left out, and the form asks for the input if
    the model did not fill it either.
    """
    held = state.get("start_inputs")
    if not held:
        return
    for call in state.get("pending_calls") or []:
        spec = catalog.get(call["name"])
        if call["name"] != held["tool"] or call["status"] == "done" or spec is None:
            continue
        inputs, extra = start_values(spec, held["values"])
        call["arguments"].update(extra)
        _note_unparsed(call, [path for path, value in inputs.items() if value is None])
        for path, value in inputs.items():
            if value is not None:
                _pop_nested(call["arguments"], path)
                call["arguments"][path] = value
                call.setdefault("input_sources", {})[path] = "user"
        for message in reversed(state["llm_messages"]):
            for tool_call in message.get("tool_calls") or []:
                if tool_call.get("id") == call["id"]:
                    tool_call["function"]["arguments"] = json.dumps(call["arguments"])
        _refresh_status(call, spec)
        state.pop("start_inputs")
        return


# Bookkeeping keys conversation_store adds to persisted messages; never sent to the LLM.
_MESSAGE_TAGS = ("turn_id", "turn_started_at", "msg_id")
_SUPERSEDED_RESULT = json.dumps(
    {"status": "not_executed", "message": "This call was superseded by a later turn and never ran."}
)


class MessageSource(NamedTuple):
    """The stored message behind one message of ``llm_view``: its id and its turn.

    Both are ``None`` for the summary message, which has no stored message, and
    ``msg_id`` is ``None`` for a message stored before messages had ids.
    """

    msg_id: Optional[str]
    turn_id: Optional[str]


def _source(message: Mapping[str, Any]) -> MessageSource:
    return MessageSource(message.get("msg_id"), message.get("turn_id"))


def _untagged(message: Mapping[str, Any]) -> Dict[str, Any]:
    return {key: value for key, value in message.items() if key not in _MESSAGE_TAGS}


def llm_view(
    messages: List[Dict[str, Any]], record: Optional[Mapping[str, Any]] = None
) -> Tuple[List[Dict[str, Any]], List[MessageSource]]:
    """The persisted transcript as a provider-valid message list, and where each
    of its messages came from.

    Turns of one conversation can run concurrently and are stored as per-turn blocks
    (``conversation_store``), so a tool result can be separated from its call (a
    turn resumed after another turn ran in between) or never arrive (a superseded
    pending call). Each call gets exactly one result, directly after its assistant
    message: the stored one when it exists, otherwise a "not executed" result.
    Results with no call are dropped. Bookkeeping tags are stripped.

    *record* is the conversation's compaction record (``state["compaction"]``). The
    messages it covers are left out, which this turn's copy can still hold, and its
    summary comes first as a user message of its own.

    The second list is parallel to the first. A "not executed" result has no stored
    message and takes the entry of its assistant message, so the pair stays together.
    """
    covered = set((record or {}).get("covered_ids") or [])
    kept = [message for message in messages if message.get("msg_id") not in covered]
    results: Dict[str, Dict[str, Any]] = {}
    for message in kept:
        if message.get("role") == "tool":
            results.setdefault(str(message.get("tool_call_id") or ""), message)
    view: List[Dict[str, Any]] = []
    sources: List[MessageSource] = []
    if record and record.get("summary"):
        view.append(summary_message(record["summary"], anchors=record.get("anchors"), state=record.get("state")))
        sources.append(MessageSource(None, None))
    for message in kept:
        if message.get("role") == "tool":
            continue
        view.append(_untagged(message))
        sources.append(_source(message))
        for tool_call in message.get("tool_calls") or []:
            call_id = str(tool_call.get("id") or "")
            stored = results.pop(call_id, None)
            if stored is None:
                view.append(tool_result_message(call_id, _SUPERSEDED_RESULT))
                sources.append(_source(message))
            else:
                view.append(_untagged(stored))
                sources.append(_source(stored))
    return view, sources


def may_summarise(
    sources: Sequence[MessageSource],
    state: Mapping[str, Any],
    stored: Optional[Mapping[str, Any]] = None,
) -> Callable[[int, Mapping[str, Any]], bool]:
    """The compactor's ``eligible`` callback for a message list parallel to *sources*.

    *state* is the current turn's. *stored* is the stored document, when the list was
    built from it: it can hold a pause this turn's copy has never seen. A message may
    be summarised when all of these hold:

    - It has a stored message with an id. The summary has none, and neither has a
      message stored before messages had ids; a record could not name it.
    - Its turn is not the current turn, not part of this turn's task
      (``task_turn_ids``), and not part of a task that is paused in storage. A paused
      turn's request and earlier steps stay verbatim while the task continues.
    - It neither makes nor answers an open call (``pending_calls`` of either). A turn
      paused for a form, an approval or a specialist's question keeps its calls
      there, and ``llm_view`` gives each of them a made-up result.

    The stored task list counts only while the stored document has pending calls.
    Without them it names a task that has ended, which the next turn may summarise.

    The compactor summarises an assistant message and its tool results together, and
    only when all of them are eligible.
    """
    task_turns = {task_tracking.current_turn_id(), *(state.get("task_turn_ids") or [])}
    open_calls = {str(call.get("id") or "") for call in state.get("pending_calls") or []}
    if stored and stored.get("pending_calls"):
        task_turns.update(stored.get("task_turn_ids") or [])
        open_calls.update(str(call.get("id") or "") for call in stored["pending_calls"])

    def eligible(index: int, message: Mapping[str, Any]) -> bool:
        source = sources[index]
        if source.msg_id is None or source.turn_id in task_turns:
            return False
        call_ids = [call.get("id") for call in message.get("tool_calls") or []]
        return not any(str(call_id or "") in open_calls for call_id in (*call_ids, message.get("tool_call_id")))

    return eligible


async def compact_transcript(
    state: Dict[str, Any],
    *,
    system: Dict[str, Any],
    compactor: Compactor,
    budget: ContextBudget,
    tools: Sequence[ToolDefinition] = (),
    force_summary: bool = False,
) -> bool:
    """Compact this conversation's transcript and store the result.

    Returns whether *state*'s record or transcript changed.

    *system* is the system message of the next LLM call, so the estimates count it.
    *force_summary* summarises even when stubbing the tool results would fit the
    budget, for a provider that has just refused a request the budget allowed.
    Under the conversation's compaction lock:

    1. Read the stored document and merge *state* into it, as a store would. The
       record is built on what is stored now, and on the stored record, not on the
       copy this turn loaded when it started. This turn's own messages go last
       (``_own_turn_last``).
    2. Compact that view (``Compactor.compact``). Only closed turns are touched
       (``may_summarise``).
    3. Commit the record by compare-and-set (``conversation_store.commit_compaction``),
       before the turn's own store, so a crash in between does not lose the summary.

    On success *state* takes the record and the compacted transcript. No record is
    committed when another turn holds the lock, no closed turn is left to compact, the
    compaction fails (``CompactionFailed`` or an error of the summary call), or another
    turn committed a record first.

    A turn that loaded the conversation before another turn compacted it still holds
    the messages that record covers. Step 1 shows that, and *state* then takes the
    stored record and the merged transcript, whatever becomes of its own compaction.
    """
    if task_tracking.current_turn() is None:
        # Outside a turn nothing names this request's own messages, so none is safe.
        return False
    conv_id = str(state.get("conversation_id") or "")
    with conversation_store.compaction_lock(conv_id) as acquired:
        if not acquired:
            logger.info("Conversation %s is being compacted by another turn", conv_id)
            return False
        merged, stored = conversation_store.merged_with_stored(conv_id, state)
        if stored is None:
            # Nothing is stored (any more), so there is nothing to commit a record to.
            return False
        previous = merged.get("compaction")
        transcript = _own_turn_last(merged["llm_messages"])
        # Another turn compacted after this one loaded: take what it committed.
        adopted = _generation(previous) > _generation(state.get("compaction"))
        if adopted:
            state["compaction"], state["llm_messages"] = previous, transcript
        view, sources = llm_view(transcript, previous)
        messages = [system, *view]
        # Index 0 is the system message, which has no stored message behind it.
        sources = [MessageSource(None, None), *sources]
        eligible = may_summarise(sources, state, stored)
        if not compactor.head_groups(messages, budget, eligible, tools=tools):
            return adopted
        runtime.store_status_update(conv_id, "Condensing earlier turns.")
        try:
            record = await compactor.compact(
                messages,
                budget=budget,
                previous=_compaction_record(previous) if previous else None,
                eligible=eligible,
                tools=tools,
                force_summary=force_summary,
            )
        except LLMClientError as exc:
            logger.warning("Compaction of conversation %s failed: %s", conv_id, exc)
            return adopted
        document = {
            "generation": record.generation,
            "based_on": record.based_on,
            "summary": record.summary,
            # A made-up result shares its assistant message's id: name each message once.
            "covered_ids": list(dict.fromkeys(sources[index].msg_id for index in record.covered)),
            "anchors": record.anchors,
            "state": record.state,
            "tokens_before": record.tokens_before,
            "tokens_after": record.tokens_after,
            "model": record.model,
            # Still over the threshold: the next call would compact again and gain nothing,
            # so no turn compacts before the list is estimated above this.
            "retry_above": (
                record.tokens_after + budget.retry_tokens if budget.over_threshold(record.tokens_after) else None
            ),
            "created_at": time.time(),
            "turn_id": task_tracking.current_turn_id(),
        }
        stubs = {sources[index].msg_id: content for index, content in record.stubs.items()}
        if not conversation_store.commit_compaction(conv_id, document, stubs):
            logger.warning("Compaction of conversation %s was discarded: another turn compacted it first", conv_id)
            return adopted
    state["compaction"] = document
    state["llm_messages"] = conversation_store.compacted_messages(transcript, document, stubs)
    logger.info(
        "Compacted conversation %s (generation %d): %d -> %d tokens, %d messages summarised, %d results stubbed",
        conv_id,
        record.generation,
        record.tokens_before,
        record.tokens_after,
        len(document["covered_ids"]),
        len(stubs),
    )
    return True


def _own_turn_last(messages: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """*messages* with the current turn's block moved to the end.

    Storage orders the turns' blocks by turn start. A turn that started after this one
    and has stored already therefore comes after this one's block. The next LLM call
    must still end with this turn's own messages, as it did before the compaction. A
    store is not affected: it takes other turns' messages from storage.
    """
    turn_id = task_tracking.current_turn_id()
    others = [message for message in messages if message.get("turn_id") != turn_id]
    return others + [message for message in messages if message.get("turn_id") == turn_id]


def _generation(document: Optional[Mapping[str, Any]]) -> int:
    return int((document or {}).get("generation") or 0)


def _compaction_record(document: Mapping[str, Any]) -> CompactionRecord:
    """The stored record as the compactor's ``previous``: what the next one builds on."""
    return CompactionRecord(
        generation=_generation(document),
        based_on=int(document.get("based_on") or 0),
        summary=document.get("summary"),
        anchors={kind: list(values) for kind, values in (document.get("anchors") or {}).items()},
        model=document.get("model"),
    )


class _ContextKeeper:
    """Keeps the LLM calls of one ``_advance`` inside the model's context window.

    Used when ``runtime.compaction_enabled()``. Before a call:

    - over ``budget.threshold``: compact the conversation (``compact_transcript``);
    - still over ``budget.hard_limit``: send a copy with the older tool results
      stubbed. The copy is never stored, so it may stub the task in progress too.

    When the provider refuses the request for its size, it summarises whatever the
    budget allowed to stay, stubs the copy, and retries once. An unknown context
    window (``budget.window is None``) leaves only that recovery, unless the deployment
    sets a threshold in tokens (``runtime.compaction_threshold_tokens``). Without
    either nothing triggers a compaction, and the transcript keeps its message limit
    (``state["compaction_trigger"]``, ``bounded_transcript``).

    Every estimate is in the provider's tokens: the budget is calibrated on each call
    that reports its usage (``ContextBudget.calibrated``). The calibration is kept in
    the conversation (``state["token_calibration"]``), so the first call of the next
    turn is measured with it too.
    """

    def __init__(self, llm: Any):
        self._llm = llm
        self.compactor = Compactor(llm, model="medium", keep_last_exchange=True, describe_result=describe_result)
        self.budget: Optional[ContextBudget] = None
        # The provider's token count of the previous call, and the messages it counted.
        self.anchor: Optional[Tuple[UsageAnchor, List[Dict[str, Any]]]] = None
        # Set by an attempt that changed nothing (nothing was eligible, another turn held
        # the lock, or the summary failed): no other before the list is estimated above this.
        self.retry_above: Optional[int] = None
        # Whether the system prompt and the tools fit under the threshold, and the
        # budget that said so.
        self._floor: Optional[Tuple[ContextBudget, bool]] = None

    def _usage_anchor(self, messages: List[Dict[str, Any]]) -> Optional[UsageAnchor]:
        """The previous call's count, while the messages it counted still start the view.

        The system prompt is not compared. It gains a line per new artifact, which the
        next call's count picks up.
        """
        if self.anchor is None:
            return None
        usage, counted = self.anchor
        return usage if messages[1 : usage.message_count] == counted[1:] else None

    def _may_compact(
        self, state: Mapping[str, Any], messages: List[Dict[str, Any]], tools: Sequence[ToolDefinition], tokens: int
    ) -> bool:
        """Whether a compaction before the call of *messages*, estimated at *tokens*, can help."""
        budget = cast(ContextBudget, self.budget)
        if self._floor is None or self._floor[0] != budget:
            floor = budget.estimate(messages[:1], tools=tools)
            fits = budget.floor_fits(floor)
            # Each call's calibration makes a new budget: warn when compaction goes off,
            # not on every call while it is.
            if not fits and (self._floor is None or self._floor[1]):
                logger.warning(
                    "Context compaction is off: the system prompt and tools take %d tokens, the threshold is %s",
                    floor,
                    budget.threshold,
                )
            self._floor = (budget, fits)
        if not self._floor[1] or (self.retry_above is not None and tokens <= self.retry_above):
            return False
        # The conversation's last compaction left it over the threshold: wait until there
        # is more to take out. The record's mark is an estimate of the whole list, so
        # this one is too.
        mark = (state.get("compaction") or {}).get("retry_above")
        return mark is None or budget.estimate(messages, tools=tools) > int(mark)

    def _stubbed(self, messages: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
        """A copy with the tool results before the tail stubbed; *messages* when none are.

        The tail does not reach back to the user's request as a compaction's does: a
        stub rewrites tool results only, and the request of a long task is its first
        message.
        """
        groups = message_groups(messages)
        tail = select_tail(messages, groups, cast(ContextBudget, self.budget))
        stubs = stub_tool_results(messages, groups[:tail], describe_result=describe_result)
        if not stubs:
            return messages
        return [
            {**message, "content": stubs[index]} if index in stubs else message
            for index, message in enumerate(messages)
        ]

    async def ready(self, state: Dict[str, Any]) -> ContextBudget:
        """The budget of this ``_advance``, built before its first call.

        Notes in *state* whether the budget has a trigger, for ``bounded_transcript``.
        """
        if self.budget is None:
            self.budget = await ContextBudget.afor_alias(
                self._llm,
                "medium",
                reserve_output=MAX_OUTPUT_TOKENS,
                threshold_tokens=runtime.compaction_threshold_tokens(),
            )
            kept = _kept_calibration(state, self.budget.model)
            if kept is not None:
                self.budget = replace(self.budget, calibration=kept)
            # Once for a conversation, not on every turn of it.
            warned = state.get("compaction_trigger") is False
            state["compaction_trigger"] = self.budget.threshold is not None
            if self.budget.threshold is None and not warned:
                logger.warning(
                    "Nothing triggers a context compaction: the context window of %r is unknown and "
                    "ORCHESTRATOR_COMPACTION_THRESHOLD_TOKENS is not set. The transcript keeps its limit of %d messages",
                    self.budget.model,
                    MAX_TRANSCRIPT_MESSAGES,
                )
        return self.budget

    async def chat(
        self,
        state: Dict[str, Any],
        system: Dict[str, Any],
        tools: Sequence[ToolDefinition],
        send: Callable[[List[Dict[str, Any]]], Any],
    ) -> Any:
        """One loop call for *state*: ``await send(messages)`` with messages that fit."""
        budget = await self.ready(state)

        def view() -> List[Dict[str, Any]]:
            return [system, *llm_view(state["llm_messages"], state.get("compaction"))[0]]

        async def compact(force_summary: bool = False) -> bool:
            return await compact_transcript(
                state, system=system, compactor=self.compactor, budget=budget, tools=tools, force_summary=force_summary
            )

        messages = view()
        tokens = budget.estimate(messages, tools=tools, anchor=self._usage_anchor(messages))
        if budget.over_threshold(tokens) and self._may_compact(state, messages, tools, tokens):
            if await compact():
                messages = view()
                tokens = budget.estimate(messages, tools=tools)
                # What this compaction left is the record's to judge (``retry_above`` there).
                self.retry_above = None
            else:
                self.retry_above = tokens + budget.retry_tokens
        sent = self._stubbed(messages) if budget.over_hard_limit(tokens) else messages
        try:
            response = await send(sent)
        except LLMContextWindowError:
            # The estimate or the configured window was wrong, so being under the
            # threshold means nothing here: take out everything that may go.
            if await compact(force_summary=True):
                messages = view()
            retry = self._stubbed(messages)
            if retry == sent:
                raise
            sent = retry
            response = await send(sent)
        # A stubbed copy is not what the next call starts from, so it anchors nothing.
        usage = UsageAnchor.from_response(response, len(messages)) if sent is messages else None
        self.anchor = (usage, messages) if usage is not None else None
        # It does calibrate: the provider counted exactly what was sent.
        learned = budget.calibrated(response, sent, tools=tools)
        if learned is not budget:
            self.budget = learned
            state["token_calibration"] = {"model": learned.model, "ratio": learned.calibration}
        return response


def _kept_calibration(state: Mapping[str, Any], model: Optional[str]) -> Optional[float]:
    """The calibration the conversation kept from its last call, when it is for *model*.

    A ratio that was measured on another model says nothing about this one, and one
    that is not a positive number is not a ratio.
    """
    kept = state.get("token_calibration")
    if not isinstance(kept, Mapping) or kept.get("model") != model:
        return None
    ratio = kept.get("ratio")
    if isinstance(ratio, bool) or not isinstance(ratio, (int, float)):
        return None
    return float(ratio) if math.isfinite(ratio) and ratio > 0 else None


def describe_result(tool_name: str, message: Mapping[str, Any]) -> str:
    """What a stub keeps of one tool result of this loop, for the compactor.

    The results are the JSON this module stored (``_finish``): the status, which a
    summary must never turn into a success it was not, every artifact id with its
    MIME type, the first line of the summary or the error, and the inputs the model
    did not supply itself.
    """
    content = message.get("content")
    try:
        payload = json.loads(content) if isinstance(content, str) else None
    except ValueError:
        payload = None
    if not isinstance(payload, dict):
        return _first_line(str(content or ""))
    status = str(payload.get("status") or "")
    if status == "failed":
        detail = (
            payload.get("error") or "; ".join(str(e) for e in payload.get("errors") or []) or payload.get("summary")
        )
        return f"FAILED: {_first_line(str(detail or 'no error message'))}"
    if status == "rejected":
        return "REJECTED by the user, not run; do not retry without asking"
    if status == "not_executed":
        return f"not executed: {_first_line(str(payload.get('message') or 'superseded'))}"
    if status == "answered":
        answer = payload.get("reply") if "reply" in payload else json.dumps(payload.get("answers"), default=str)
        return f"the user answered: {_first_line(str(answer))}"
    parts = [status or "done"]
    artifacts = [a for a in payload.get("artifacts") or [] if isinstance(a, dict) and a.get("artifact_id")]
    if artifacts:
        listed = ", ".join(f"{a['artifact_id']} ({a.get('mime_type') or 'unknown type'})" for a in artifacts)
        parts.append(f"→ artifacts {listed}")
    summary = _first_line(str(payload.get("summary") or ""))
    if summary:
        parts.append(json.dumps(summary, ensure_ascii=False))
    if payload.get("inputs"):
        # Supplied by the user or the context after the model's call, so they are in
        # no tool-call argument: the stub is the only place left that names them.
        parts.append(f"(inputs added after the call: {_first_line(json.dumps(payload['inputs'], default=str))})")
    return " ".join(parts)


def _first_line(text: str) -> str:
    line = next((part.strip() for part in text.splitlines() if part.strip()), "")
    return _truncate(line, STUB_CHARS)


def _system_prompt(state: Dict[str, Any], catalog: Mapping[str, ToolSpec]) -> str:
    artifacts = summarize_artifacts_for_context((state.get("context") or {}).get("artifacts"))
    lines = [
        f"- {artifact['artifact_id']}: {artifact['name']}"
        f" ({artifact.get('mime_type') or 'unknown type'})"
        + (f" — {artifact['description']}" if artifact.get("description") else "")
        for artifact in artifacts
    ]
    prompt = SYSTEM_PROMPT_TEMPLATE.replace("{artifact_catalog}", "\n".join(lines) or "(none)").replace(
        "{recent_skill_inputs}", "\n".join(recent_skill_inputs(state, catalog)) or "(none)"
    )
    if any(spec.kind == "plan" for spec in catalog.values()):
        prompt += "\n" + TASK_PLAN_PROMPT_TEMPLATE.replace("{task_plan}", task_plan.render(state.get("task_plan")))
    return prompt


def _restrict_to_schema(value: Any, schema: Any) -> Any:
    """Keep only the fields ``schema`` declares; parts without declared properties pass through."""
    if not isinstance(schema, dict):
        return value
    properties = schema.get("properties")
    if isinstance(value, dict) and isinstance(properties, dict):
        return {key: _restrict_to_schema(item, properties[key]) for key, item in value.items() if key in properties}
    if isinstance(value, list) and isinstance(schema.get("items"), dict):
        return [_restrict_to_schema(item, schema["items"]) for item in value]
    return value


def recent_skill_inputs(state: Dict[str, Any], catalog: Mapping[str, ToolSpec]) -> List[str]:
    """The newest successful inputs of each skill across the whole conversation.

    The transcript is trimmed or compacted (``bounded_transcript``), so a follow-up such as "redo
    it with 6 holes" can refer to a call the model no longer sees. The history
    keeps every turn's ``tool_inputs``; the newest entry per skill wins. Entries
    are cut to the skill's current input schema, and skills no longer in the
    catalog are left out, so the model never copies a field a skill dropped.
    """
    schemas = {spec.target: spec.input_schema for spec in catalog.values() if spec.kind == "skill"}
    newest: Dict[str, Dict[str, Any]] = {}
    for entry in reversed(state.get("conversation_history") or []):
        tool_inputs = entry.get("tool_inputs") if isinstance(entry, dict) else None
        if not isinstance(tool_inputs, dict):
            continue
        # Within one turn, the highest repeat (skill#3) is the newest call.
        for key in sorted(tool_inputs, key=_repeat_index, reverse=True):
            skill_id = key.split("#", 1)[0]
            if skill_id not in newest and skill_id in schemas and isinstance(tool_inputs[key], dict):
                inputs = {name: value for name, value in tool_inputs[key].items() if name not in ORCHESTRATOR_PARAMS}
                newest[skill_id] = _restrict_to_schema(inputs, schemas[skill_id])
        if len(newest) >= MAX_DIGEST_SKILLS:
            break
    return [
        f"- {skill_id}: {_truncate(json.dumps(inputs, default=str), DIGEST_INPUT_CHARS)}"
        for skill_id, inputs in list(newest.items())[:MAX_DIGEST_SKILLS]
    ]


def _repeat_index(key: str) -> int:
    _, _, index = key.partition("#")
    return int(index) if index.isdigit() else 1


# --------------------------------------------------------------------------- #
# Call validation and status
# --------------------------------------------------------------------------- #


def _finish(call: Dict[str, Any], payload: Dict[str, Any]) -> None:
    call["status"] = "done"
    call["content"] = json.dumps(payload, default=str)


def _known_artifact_ids(state: Dict[str, Any]) -> List[str]:
    return [
        artifact["artifact_id"]
        for artifact in summarize_artifacts_for_context((state.get("context") or {}).get("artifacts"))
    ]


def _validation_problem(spec: ToolSpec, arguments: Dict[str, Any], state: Dict[str, Any]) -> Optional[str]:
    """Return an error for the model, or None. Missing user inputs are not errors."""
    if spec.kind != "skill":
        return None
    missing_runtime = [path for path in spec.runtime_required if not has_param_path(arguments, path)]
    if missing_runtime:
        return (
            f"Missing required input(s) {', '.join(missing_runtime)}. These are produced by other "
            "skills; call the upstream skill first and pass its result, or pass an artifact_id "
            "from the artifact catalog."
        )
    try:
        errors = list(Draft202012Validator(_clean_schema(spec.input_schema)).iter_errors(arguments))
    except Exception:  # a malformed agent-card schema must not block the call
        errors = []
    problems = [
        f"{'/'.join(str(part) for part in error.absolute_path) or '(root)'}: {error.message}"
        for error in errors
        if error.validator != "required"
    ]
    if problems:
        return "Invalid arguments: " + "; ".join(problems[:5])
    known = set(_known_artifact_ids(state))
    for path, mode in extract_artifact_field_paths(spec.input_schema).items():
        value = get_nested_value(arguments, path)
        if value is None:
            continue
        values = value if mode == "multiple" and isinstance(value, list) else [value]
        unknown = [str(item) for item in values if str(item) not in known]
        if unknown:
            return (
                f"Unknown artifact_id {', '.join(unknown)} for '{path}'. Use an artifact_id from a "
                f"tool result or the artifact catalog. Known: {', '.join(sorted(known)) or 'none'}."
            )
    return None


def _missing_user_inputs(spec: ToolSpec, arguments: Dict[str, Any]) -> List[str]:
    return [path for path in spec.user_required if not has_param_path(arguments, path)]


def _refresh_status(call: Dict[str, Any], spec: ToolSpec) -> None:
    missing = _missing_user_inputs(spec, call["arguments"])
    call["missing"] = missing
    if missing:
        call["status"] = "needs_args"
    elif spec.requires_approval and not call.get("approved"):
        call["status"] = "needs_approval"
    else:
        call["status"] = "ready"


def _normalize_questions(raw: Any) -> List[Dict[str, Any]]:
    questions: List[Dict[str, Any]] = []
    for item in raw if isinstance(raw, list) else []:
        if not isinstance(item, dict):
            continue
        name = str(item.get("field") or "").strip()
        text = str(item.get("question") or "").strip()
        if not name or not text:
            continue
        question: Dict[str, Any] = {"field": name, "question": text, "type": item.get("type") or "text"}
        if isinstance(item.get("options"), list) and item["options"]:
            question["options"] = [str(option) for option in item["options"]]
            question["type"] = "select"
        if item.get("required") is False:
            question["required"] = False
        questions.append(question)
    return questions


def _new_call(
    tool_call: Dict[str, Any],
    catalog: Mapping[str, ToolSpec],
    state: Dict[str, Any],
    *,
    source: str = "model",
) -> Dict[str, Any]:
    name = str(tool_call.get("name") or "")
    spec = catalog.get(name)
    call: Dict[str, Any] = {
        "id": tool_call["id"],
        "name": name,
        "kind": spec.kind if spec else None,
        "target": spec.target if spec else None,
        "arguments": dict(tool_call.get("arguments") or {}),
        "status": "ready",
        "content": None,
    }
    if tool_call.get("arguments_error"):
        _finish(call, {"status": "failed", "error": f"Invalid tool-call arguments: {tool_call['arguments_error']}"})
        return call
    if spec is None:
        _finish(call, {"status": "failed", "error": f"Unknown tool '{name}'."})
        return call
    if spec.kind == "ask_user":
        questions = _normalize_questions(call["arguments"].get("questions"))
        if not questions:
            _finish(
                call, {"status": "failed", "error": "ask_user needs at least one question with field and question."}
            )
            return call
        call["questions"] = questions
        call["status"] = "needs_answer"
        return call
    if spec.kind == "plan":
        _new_plan_call(call, state)
        return call
    if spec.kind == "skill":
        call["arguments"] = normalize_params_for_input_schema(call["arguments"], spec.input_schema)
    problem = _validation_problem(spec, call["arguments"], state)
    if problem:
        _finish(call, {"status": "failed", "error": problem})
        return call
    call["input_sources"] = {key: source for key in call["arguments"]}
    _refresh_status(call, spec)
    return call


# --------------------------------------------------------------------------- #
# User input: forms, free text, approval
# --------------------------------------------------------------------------- #


def coerce_answer(value: Any, value_type: Any) -> Any:
    """Coerce a form-submitted value to the requested type; blank means absent."""
    if value is None or (isinstance(value, str) and not value.strip()):
        return None
    kind = str(value_type or "").strip().lower()
    try:
        if kind in {"number", "float", "integer"}:
            # Unparseable (a bool, a non-finite or, for an integer, a fractional value):
            # treat as absent so the form asks again.
            if isinstance(value, bool):
                return None
            if kind == "integer":
                if isinstance(value, int):
                    return value
                if isinstance(value, str):
                    try:
                        return int(value.strip())  # exact, even past 2**53
                    except ValueError:
                        pass  # "3.0" and "1e3" are parsed below
            number = float(value)
            if not math.isfinite(number):
                return None
            if kind != "integer":
                return number
            return int(number) if number.is_integer() else None
    except (TypeError, ValueError, OverflowError):
        return None  # unparseable: treat as absent so the form asks again
    if kind in {"boolean", "checkbox"} and not isinstance(value, bool):
        return str(value).strip().lower() in {"true", "yes", "1", "on"}
    return value


def _answer_for(answers: Mapping[str, Any], path: str) -> Any:
    if path in answers:
        return answers[path]
    leaf = path.rsplit(".", 1)[-1]
    return answers.get(leaf)


def _is_given(value: Any) -> bool:
    """Whether a sent value is there at all; None and blank text are not."""
    return value is not None and not (isinstance(value, str) and not value.strip())


def _note_unparsed(call: Dict[str, Any], paths: Sequence[str]) -> None:
    """Remember the inputs whose sent value did not parse, so the form says why it asks again."""
    unparsed = set(call.get("unparsed") or []) | set(paths)
    if unparsed:
        call["unparsed"] = sorted(unparsed)


def _unparsed_help(description: Optional[str], value_type: Any) -> str:
    """Prefix a re-asked input's help with why its earlier value was not taken."""
    kind = "a whole number" if str(value_type or "").strip().lower() == "integer" else "a number"
    note = f"The value you sent isn't {kind}."
    return f"{note} {description}" if description else note


def start_values(spec: ToolSpec, values: Mapping[str, Any]) -> Tuple[Dict[str, Any], Dict[str, Any]]:
    """Match the values sent with a workflow start onto the workflow's declared inputs.

    Returns ``(inputs, extra)``. ``inputs`` maps each required or optional input the values
    name, by full path, as a nested object or by its leaf key, to its value coerced by the
    input's type as a form answer is; an unparseable value maps to None, so a required
    input stays missing and an optional one is dropped. A blank value is left out. ``extra`` holds the rest of the
    values, nested as given.
    """
    types: Dict[str, Any] = {path: None for path in spec.user_required}
    for form_field in (*spec.form_fields, *spec.optional_fields):
        types[str(form_field["field"])] = form_field.get("type")
    inputs: Dict[str, Any] = {}
    extra = copy.deepcopy(dict(values))
    for path, value_type in types.items():
        raw = get_nested_value(values, path)
        if raw is None:
            raw = _answer_for(values, path)
        if _is_given(raw):
            inputs[path] = coerce_answer(raw, value_type)
        extra.pop(path, None)
        extra.pop(path.rsplit(".", 1)[-1], None)
        _pop_nested(extra, path)
    return inputs, extra


def _pop_nested(data: Dict[str, Any], path: str) -> None:
    """Remove a dotted path from nested dicts, and every parent the removal leaves empty."""
    head, _, rest = path.partition(".")
    if not rest:
        data.pop(head, None)
        return
    child = data.get(head)
    if isinstance(child, dict):
        _pop_nested(child, rest)
        if not child:
            data.pop(head)


def apply_answers(
    state: Dict[str, Any],
    catalog: Mapping[str, ToolSpec],
    answers: Mapping[str, Any],
) -> None:
    """Route submitted form values to every pending call that asked for them."""
    context = state.setdefault("context", {})
    for call in state.get("pending_calls") or []:
        spec = catalog.get(call["name"])
        status = call["status"]
        if status == "needs_args" and spec is not None:
            properties = (
                flatten_schema_properties(spec.input_schema)
                if spec.kind == "skill"
                else {str(form_field["field"]): form_field for form_field in spec.form_fields}
            )
            for path in list(call.get("missing") or []):
                raw = _answer_for(answers, path)
                value = coerce_answer(raw, (properties.get(path) or {}).get("type"))
                if value is None:
                    _note_unparsed(call, [path] if _is_given(raw) else [])
                    continue
                if spec.kind == "skill":
                    set_nested_value(call["arguments"], path, value)
                else:
                    call["arguments"][path] = value
                call.setdefault("input_sources", {})[path] = "user"
            problem = _validation_problem(spec, call["arguments"], state)
            if problem:
                _finish(call, {"status": "failed", "error": problem})
                continue
            _refresh_status(call, spec)
        elif status == "needs_answer":
            provided = {
                question["field"]: answers[question["field"]]
                for question in call.get("questions") or []
                if question["field"] in answers
            }
            if provided:
                _finish(call, {"status": "answered", "answers": provided})
        elif status == "waiting_input":
            provided: Dict[str, Any] = {}
            for item in call.get("missing_inputs") or []:
                name = str(item.get("name") or "").strip()
                if not name or name not in answers:
                    continue
                value = coerce_answer(answers[name], item.get("type"))
                if value is None:
                    continue
                provided[name] = value
                call.setdefault("input_sources", {})[name] = "user"
                context[name] = value
                call["arguments"][name] = value
            if provided:
                call["pending_answers"] = provided
                call["status"] = "resume"


def apply_reply(
    state: Dict[str, Any],
    text: str,
    *,
    uploaded_artifact_ids: Optional[List[str]] = None,
    received_files: Optional[List[Dict[str, Any]]] = None,
) -> None:
    """A free-text reply answers ask_user and supersedes every other unfinished call."""
    text += upload_note(state, uploaded_artifact_ids, received_files)
    for call in state.get("pending_calls") or []:
        if call["status"] == "done":
            continue
        if call["status"] == "needs_answer":
            _finish(call, {"status": "answered", "reply": text})
        else:
            _finish(
                call,
                {
                    "status": "not_executed",
                    "message": f"Not executed: the user replied instead: {text}",
                },
            )


def approve_pending(state: Dict[str, Any]) -> None:
    """Approve what the last card showed: a plan if one was pending, else the skill calls."""
    calls = state.get("pending_calls") or []
    plan_shown = any(call["kind"] == "plan" and call["status"] == "needs_approval" for call in calls)
    for call in calls:
        if call["status"] == "needs_approval" and (call["kind"] == "plan" or not plan_shown):
            call["approved"] = True
            call["status"] = "ready"


def reject_pending(state: Dict[str, Any]) -> None:
    for call in state.get("pending_calls") or []:
        if call["status"] != "done":
            _finish(call, {"status": "rejected", "message": "The user rejected this call."})
    commit_batch(state)


def commit_batch(state: Dict[str, Any]) -> None:
    """Append one tool-result message per call, in call order, and clear the batch."""
    for call in state.get("pending_calls") or []:
        state["llm_messages"].append(tool_result_message(call["id"], call.get("content") or ""))
    state["pending_calls"] = []
    state["pending_note"] = ""


# --------------------------------------------------------------------------- #
# Execution
# --------------------------------------------------------------------------- #


def _truncate(text: str, limit: int) -> str:
    return text if len(text) <= limit else text[:limit] + f"… [truncated {len(text) - limit} chars]"


def _compact_result(result: Any, status: str) -> Dict[str, Any]:
    """What the model sees of a skill result: summary, artifact ids, bounded payload."""
    payload: Dict[str, Any] = {"status": status}
    artifacts = summarize_artifacts_for_context(result.get("artifacts") if isinstance(result, dict) else None)
    if artifacts:
        payload["artifacts"] = [
            {key: artifact.get(key) for key in ("artifact_id", "name", "mime_type", "description")}
            for artifact in artifacts
        ]
    summary = extract_result_text(result)
    if isinstance(result, dict):
        remainder = {key: value for key, value in result.items() if key not in {"artifacts", "artifact"}}
        encoded = json.dumps(remainder, default=str)
        if summary.strip() != json.dumps(result, indent=2):
            payload["summary"] = _truncate(summary, SUMMARY_CHARS)
        payload["result"] = _truncate(encoded, RESULT_CHARS)
    else:
        payload["summary"] = _truncate(summary, SUMMARY_CHARS)
    return payload


def _result_key(state: Dict[str, Any], base: str) -> str:
    """A turn-unique result key: ``base`` first, then ``base#2``, ``base#3``..."""
    taken = state.setdefault("turn_tool_results", {})
    if base not in taken:
        return base
    index = 2
    while f"{base}#{index}" in taken:
        index += 1
    return f"{base}#{index}"


def _record_result(state: Dict[str, Any], key: str, arguments: Dict[str, Any], result: Any) -> None:
    artifacts = result.get("artifacts") if isinstance(result, dict) else None
    state["context"] = merge_artifacts_into_context(state.get("context") or {}, artifacts or [])
    state.setdefault("turn_tool_results", {})[key] = result
    state.setdefault("turn_tool_inputs", {})[key] = copy.deepcopy(arguments)


def _resolve_from_context(
    missing_inputs: List[Dict[str, Any]],
    arguments: Dict[str, Any],
    context: Dict[str, Any],
) -> Tuple[Dict[str, Any], List[Dict[str, Any]]]:
    """Answer ``resolvable_from_context`` inputs from the call's arguments or state context."""
    resolved: Dict[str, Any] = {}
    unresolved: List[Dict[str, Any]] = []
    for item in missing_inputs or []:
        name = str(item.get("name") or "").strip()
        if not name:
            continue
        value = None
        if item.get("resolvable_from_context"):
            for source in (arguments, context):
                if has_param_path(source, name):
                    value = get_nested_value(source, name)
                    break
        if value is None:
            unresolved.append(item)
        else:
            resolved[name] = value
    return resolved, unresolved


def _a2a_resume_fields(record: Mapping[str, Any]) -> Dict[str, Any]:
    fields = {
        "_a2a_context_id": record.get("a2a_context_id"),
        "_a2a_task_id": record.get("a2a_task_id"),
        "_task_graph_root_id": record.get("task_graph_root_id"),
        "_task_graph_node_id": record.get("task_graph_node_id"),
    }
    return {key: value for key, value in fields.items() if value}


def _blocked_record(skill_id: str, item: Mapping[str, Any], missing: List[Dict[str, Any]], hint: Any) -> Dict[str, Any]:
    return {
        "skill_id": skill_id,
        "a2a_context_id": item.get("_a2a_context_id"),
        "a2a_task_id": item.get("_a2a_task_id"),
        "task_graph_root_id": item.get("_task_graph_root_id"),
        "task_graph_node_id": item.get("_task_graph_node_id"),
        "missing_inputs": missing,
        "hint": hint,
    }


def _invocation_params(call: Dict[str, Any], state: Dict[str, Any]) -> Dict[str, Any]:
    params = copy.deepcopy(call["arguments"])
    if call.get("input_sources"):
        params["_input_sources"] = dict(call["input_sources"])
    artifacts = summarize_artifacts_for_context((state.get("context") or {}).get("artifacts"))
    if artifacts:
        params["artifacts"] = artifacts
    return params


async def _settle_skill_item(
    call: Dict[str, Any],
    item: Dict[str, Any],
    state: Dict[str, Any],
) -> None:
    """Turn one invoke_skill outcome into a finished call or an INPUT_REQUIRED pause."""
    skill_id = call["target"]
    conversation_id = str(state.get("conversation_id") or "")
    if item.get("input_required"):
        payload = item.get("input_required") or {}
        missing = payload.get("missing_inputs", []) if isinstance(payload, dict) else []
        resolved, unresolved = _resolve_from_context(missing, call["arguments"], state.get("context") or {})
        if resolved and not call.get("auto_resumed"):
            call["auto_resumed"] = True
            call["arguments"].update(resolved)
            call.setdefault("input_sources", {}).update({name: "context" for name in resolved})
            resumed = await invoke_skill(
                skill_id,
                {**_invocation_params(call, state), **_a2a_resume_fields(_blocked_record(skill_id, item, [], None))},
                conversation_id,
                emit_status=False,
            )
            await _settle_skill_item(call, resumed, state)
            return
        hint = payload.get("hint") if isinstance(payload, dict) else None
        call.update(_blocked_record(skill_id, item, unresolved or missing, hint))
        call["status"] = "waiting_input"
        return
    if "error" in item:
        state.setdefault("turn_tool_results", {})[_result_key(state, skill_id)] = {"error": item["error"]}
        _finish(call, {"status": "failed", "error": str(item["error"])})
        return
    result = item.get("result")
    _record_result(state, _result_key(state, skill_id), call["arguments"], result)
    payload = _compact_result(result, "succeeded")
    # Inputs supplied after the call was made are part of what ran; the model
    # must see them and who supplied each, or it credits the skill with the
    # user's choice. Its own arguments are already in the tool call.
    sources = call.get("input_sources") or {}
    supplied = {name: call["arguments"][name] for name, source in sources.items() if source != "model"}
    if supplied:
        encoded = json.dumps(supplied, default=str)
        payload["inputs"] = (
            copy.deepcopy(supplied) if len(encoded) <= SUMMARY_CHARS else _truncate(encoded, SUMMARY_CHARS)
        )
        payload["input_sources"] = dict(sources)
    _finish(call, payload)


async def _run_skill(call: Dict[str, Any], state: Dict[str, Any]) -> None:
    params = _invocation_params(call, state)
    conversation_id = str(state.get("conversation_id") or "")
    if call["status"] == "resume":
        # The answers are already in the arguments; the resume only needs the task ids.
        call.pop("pending_answers", None)
        item = await invoke_skill(
            call["target"],
            {**params, **_a2a_resume_fields(call)},
            conversation_id,
        )
    else:
        item = await invoke_skill(call["target"], params, conversation_id)
    await _settle_skill_item(call, item, state)


async def _run_workflow(call: Dict[str, Any], state: Dict[str, Any]) -> None:
    conversation_id = str(state.get("conversation_id") or "")
    workflow = get_workflow_registry().get(call["target"], version=call.get("workflow_version"))
    if workflow is None:
        _finish(call, {"status": "failed", "error": f"Workflow '{call['target']}' is unavailable."})
        return

    # step_id -> outcome of every finished step; a resumed run never invokes them again.
    completed = call.setdefault("completed_steps", {})
    step_keys = call.setdefault("step_result_keys", {})
    if call["status"] == "resume":
        # Finish the blocked specialist tasks first, then continue the template
        # from where it stopped. The answers also reach later steps.
        provided = call.pop("pending_answers", {})
        still_blocked: List[Dict[str, Any]] = []
        for record in call.get("blocked_steps") or []:
            step_id = str(record.get("step_id") or record["skill_id"])
            names = {str(item.get("name") or "") for item in record.get("missing_inputs") or []}
            step_inputs = {name: value for name, value in provided.items() if name in names}
            # The call's arguments now hold every answer; a step gets only its own.
            step_params = {key: value for key, value in _invocation_params(call, state).items() if key not in provided}
            sources = {key: src for key, src in step_params.pop("_input_sources", {}).items() if key not in provided}
            resumed = await invoke_skill(
                record["skill_id"],
                {
                    **step_params,
                    **step_inputs,
                    "_input_sources": {**sources, **{name: "user" for name in step_inputs}},
                    **_a2a_resume_fields(record),
                },
                conversation_id,
            )
            if resumed.get("input_required"):
                payload = resumed.get("input_required") or {}
                still_blocked.append(
                    {
                        **_blocked_record(
                            record["skill_id"], resumed, payload.get("missing_inputs") or [], payload.get("hint")
                        ),
                        "step_id": step_id,
                        "params": record.get("params") or {},
                    }
                )
            elif "error" in resumed:
                completed[step_id] = {"status": "failed", "error": str(resumed["error"])}
            else:
                params = {**(record.get("params") or {}), **step_inputs}
                completed[step_id] = {"status": "succeeded", "result": resumed.get("result"), "params": params}
                _record_step(state, step_keys, step_id, record["skill_id"], params, resumed.get("result"))
        if still_blocked:
            _pause_workflow(call, still_blocked)
            return

    health_error = await verify_workflow_source_health(workflow)
    if health_error:
        _finish(call, {"status": "failed", "error": health_error})
        return
    runtime.store_status_update(
        conversation_id,
        f"Running workflow '{workflow.definition.id}' ({len(workflow.definition.steps)} steps).",
    )
    context = dict(state.get("context") or {})
    inputs = normalize_params_for_input_schema(call["arguments"])
    artifacts = summarize_artifacts_for_context(context.get("artifacts"))
    if artifacts:
        inputs["artifacts"] = artifacts
    execution = await execute_workflow(
        workflow=workflow,
        input_params=inputs,
        context=context,
        invoke_skill=invoke_skill,
        conversation_id=conversation_id,
        completed_steps=completed,
    )
    # Siblings in the same batch may have merged artifacts into state meanwhile.
    state["context"] = merge_artifacts_into_context(context, (state.get("context") or {}).get("artifacts") or [])
    for step_id, payload in (execution.get("step_results") or {}).items():
        if isinstance(payload, dict) and step_id not in completed:
            params = payload.get("params") or {}
            completed[step_id] = {"status": "succeeded", "result": payload.get("result"), "params": params}
            _record_step(
                state, step_keys, step_id, str(payload.get("skill_id") or step_id), params, payload.get("result")
            )
    for error in execution.get("errors") or []:
        if error.get("step_id") and error["step_id"] not in completed:
            completed[error["step_id"]] = {"status": "failed", "error": error.get("error")}

    blocked = [
        {
            **_blocked_record(
                str(step["skill_id"]),
                step,
                (step.get("input_required") or {}).get("missing_inputs") or [],
                (step.get("input_required") or {}).get("hint"),
            ),
            "step_id": step.get("step_id"),
            "params": step.get("params") or {},
        }
        for step in execution.get("input_required_steps") or []
    ]
    if blocked:
        _pause_workflow(call, blocked)
        return

    statuses = execution.get("step_statuses") or {}
    failed = any(status == "failed" for status in statuses.values())
    _finish(
        call,
        {
            "status": "failed" if failed else "succeeded",
            "step_statuses": statuses,
            "errors": execution.get("errors") or [],
            "summary": _truncate(extract_result_text(execution.get("final_output")), SUMMARY_CHARS),
            "final_output": _truncate(json.dumps(execution.get("final_output"), default=str), RESULT_CHARS),
        },
    )


def _record_step(
    state: Dict[str, Any],
    step_keys: Dict[str, str],
    step_id: str,
    skill_id: str,
    params: Dict[str, Any],
    result: Any,
) -> None:
    """Record one workflow step's result under its skill, keeping the key it got first."""
    key = step_keys.get(step_id) or _result_key(state, skill_id)
    step_keys[step_id] = key
    _record_result(state, key, params, result)


def _pause_workflow(call: Dict[str, Any], blocked: List[Dict[str, Any]]) -> None:
    call["blocked_steps"] = blocked
    call["missing_inputs"] = [item for record in blocked for item in record["missing_inputs"]]
    call["hint"] = next((record["hint"] for record in blocked if record.get("hint")), None)
    call["status"] = "waiting_input"


def _new_plan_call(call: Dict[str, Any], state: Dict[str, Any]) -> None:
    """A proposal, or a structural revision, waits for approval; progress applies at once."""
    arguments = call["arguments"]
    approved = state.get("task_plan")
    try:
        if call["target"] == PROPOSE_PLAN_TOOL:
            proposed = task_plan.propose(arguments.get("goal"), arguments.get("tasks"))
            call["approval"] = task_plan.approval(proposed)
            call["pause_message"] = f"Proposed plan: {proposed['goal']}"
        elif not approved:
            raise task_plan.PlanError("There is no approved plan to update; call propose_plan first.")
        else:
            proposed = task_plan.update(approved, arguments.get("tasks"))
            changes = task_plan.diff(approved, proposed)
            if not changes.structural:
                # Progress applies when its batch runs, so a held or rejected batch leaves the plan alone.
                call["proposed_plan"] = proposed
                call["status"] = "ready"
                return
            reason = " ".join(str(arguments.get("reason") or "").split())
            call["approval"] = task_plan.approval(proposed, previous=approved, changes=changes, reason=reason)
            call["pause_message"] = f"Change of plan: {reason}" if reason else "Please review the change of plan:"
    except task_plan.PlanError as exc:
        _finish(call, {"status": "failed", "error": str(exc)})
        return
    call["proposed_plan"] = proposed
    call["status"] = "needs_approval"


def _apply_plan(call: Dict[str, Any], state: Dict[str, Any]) -> None:
    """Make an approved proposal or revision the conversation's task plan."""
    state["task_plan"] = task_plan.approve(call["proposed_plan"], state.get("task_plan"))
    _finish(call, {"status": "approved", "plan": task_plan.render(state["task_plan"])})


def _apply_progress(call: Dict[str, Any], state: Dict[str, Any]) -> None:
    """Apply a status-only update now that its batch runs."""
    state["task_plan"] = call["proposed_plan"]
    runtime.store_status_update(str(state.get("conversation_id") or ""), task_plan.progress(state["task_plan"]))
    _finish(call, {"status": "succeeded", "plan": task_plan.render(state["task_plan"])})


def _hold_for_plan(calls: List[Dict[str, Any]]) -> None:
    """A plan proposal runs alone, and a message changes the plan at most once.

    Nothing else in a proposal's message runs before it is approved. Of several
    update_plan calls only the first counts, so the card shows the change that applies.
    """
    plan_calls = [call for call in calls if call["kind"] == "plan"]
    proposal = next((call for call in plan_calls if call["target"] == PROPOSE_PLAN_TOOL), None)
    if proposal is None:
        for extra in plan_calls[1:]:
            if extra["status"] != "done":
                _finish(
                    extra,
                    {"status": "not_executed", "message": "Send one update_plan per message, with the whole list."},
                )
        return
    for call in calls:
        if call is not proposal and call["status"] != "done":
            _finish(
                call,
                {"status": "not_executed", "message": "Wait for the plan to be approved before running steps."},
            )


async def _run_call(call: Dict[str, Any], state: Dict[str, Any]) -> None:
    try:
        if call["kind"] == "workflow":
            await _run_workflow(call, state)
        else:
            await _run_skill(call, state)
    except Exception as exc:  # one failing call must not sink its siblings
        logger.exception("Tool call %s (%s %s) failed", call["id"], call["kind"], call["target"])
        _finish(call, {"status": "failed", "error": str(exc)})


# --------------------------------------------------------------------------- #
# Pauses: forms and approval
# --------------------------------------------------------------------------- #


def _question_type(prop: Mapping[str, Any]) -> str:
    kind = str(prop.get("type") or "string").lower()
    if prop.get("enum"):
        return "select"
    if kind in {"number", "integer"}:
        return "number"
    if kind == "boolean":
        return "checkbox"
    return "text"


def _form_questions(state: Dict[str, Any], catalog: Mapping[str, ToolSpec]) -> List[Dict[str, Any]]:
    """Union of every blocking call's questions; one field answers all calls sharing it."""
    questions: List[Dict[str, Any]] = []
    seen: set[str] = set()

    def add(question: Dict[str, Any]) -> None:
        if question["field"] not in seen:
            seen.add(question["field"])
            questions.append(question)

    for call in state.get("pending_calls") or []:
        spec = catalog.get(call["name"])
        if call["status"] == "needs_answer":
            for question in call.get("questions") or []:
                add(question)
        elif call["status"] == "needs_args" and spec is not None:
            unparsed = set(call.get("unparsed") or [])
            if spec.kind == "workflow":
                missing = set(call.get("missing") or [])
                for form_field in spec.form_fields:
                    if form_field["field"] not in missing:
                        continue
                    description = form_field.get("description")
                    if form_field["field"] in unparsed:
                        description = _unparsed_help(description, form_field.get("type"))
                    add(
                        {
                            "field": form_field["field"],
                            "question": form_field.get("label") or form_field["field"],
                            "description": description,
                            "type": _question_type({"type": form_field.get("type"), "enum": form_field.get("options")}),
                            "options": form_field.get("options"),
                        }
                    )
                continue
            properties = flatten_schema_properties(spec.input_schema)
            for path in call.get("missing") or []:
                prop = properties.get(path) or {}
                question = {
                    "field": path,
                    "question": prop.get("title") or path.replace(".", " ").replace("_", " ").capitalize(),
                    "description": (
                        _unparsed_help(prop.get("description"), prop.get("type"))
                        if path in unparsed
                        else prop.get("description")
                    ),
                    "type": _question_type(prop),
                }
                if prop.get("enum"):
                    question["options"] = list(prop["enum"])
                add(question)
        elif call["status"] == "waiting_input":
            for item in call.get("missing_inputs") or []:
                name = str(item.get("name") or "").strip()
                if not name:
                    continue
                kind = str(item.get("type") or "string").strip().lower()
                add(
                    {
                        "field": name,
                        "question": item.get("user_prompt") or item.get("description") or name,
                        "description": item.get("description"),
                        "type": "select" if kind == "enum" or item.get("options") else _question_type({"type": kind}),
                        "options": item.get("options"),
                        "required": bool(item.get("required", True)),
                        "value_type": kind,
                    }
                )
    return questions


def _plan(state: Dict[str, Any], catalog: Mapping[str, ToolSpec]) -> Dict[str, Any]:
    # A plan call never shows on a skill card: a change of plan has its own, progress needs none.
    calls = [call for call in state.get("pending_calls") or [] if call["status"] != "done" and call["kind"] != "plan"]
    steps: List[Dict[str, Any]] = []
    duration = 0
    for call in calls:
        spec = catalog.get(call["name"])
        if spec is None:
            continue
        duration += spec.expected_duration_seconds
        arguments = ", ".join(f"{key}={json.dumps(value, default=str)}" for key, value in call["arguments"].items())
        steps.append(
            {
                "name": spec.label,
                "agent": spec.agent_name,
                "description": _truncate(f"{spec.target}({arguments})", 400),
            }
        )
    plan: Dict[str, Any] = {
        "intent": state.get("pending_note") or "Review the next step(s) before they run.",
        "steps": steps,
        "skills": [call["target"] for call in calls],
        "workflow_type": "parallel" if len(calls) > 1 else "single",
        "estimated_duration_seconds": duration,
        "required_params": [],
        "param_metadata": {},
    }
    workflow_call = next((call for call in calls if call.get("kind") == "workflow"), None)
    if workflow_call is not None:
        # PlanViewerElement's details panel shows which workflow runs and who chose it.
        plan["workflow_id"] = workflow_call["target"]
        plan["selection_source"] = workflow_call.get("selection_source") or "model"
        if workflow_call.get("workflow_version"):
            plan["workflow_version"] = workflow_call["workflow_version"]
    return plan


def _pause_message(state: Dict[str, Any], default: str) -> str:
    for call in state.get("pending_calls") or []:
        if call["status"] == "waiting_input" and call.get("hint"):
            return str(call["hint"])
    return state.get("pending_note") or default


async def _drive_batch(state: Dict[str, Any], catalog: Mapping[str, ToolSpec]) -> Optional[LoopOutcome]:
    """Run the pending batch as far as possible; return an outcome when the user is needed."""
    calls = state.get("pending_calls") or []
    if any(call["status"] in USER_BLOCKING for call in calls):
        return LoopOutcome(
            "needs_info",
            message=_pause_message(state, "I need some additional information to proceed:"),
            questions=_form_questions(state, catalog),
        )
    plan_call = next((call for call in calls if call["kind"] == "plan" and call["status"] == "needs_approval"), None)
    if plan_call is not None:
        return LoopOutcome(
            "needs_approval",
            # Without text from the model, say what the plan is for or why it changes.
            message=_pause_message(state, plan_call["pause_message"]),
            plan=plan_call["approval"],
        )
    for call in calls:
        if call["kind"] == "plan" and call["status"] == "ready" and call.get("approved"):
            # The approved change of plan holds from now on, before any skill approval.
            _apply_plan(call, state)
    if any(call["status"] == "needs_approval" for call in calls):
        return LoopOutcome(
            "needs_approval",
            message=_pause_message(state, "Please review and approve the next step(s):"),
            plan=_plan(state, catalog),
        )
    for call in calls:
        if call["kind"] == "plan" and call["status"] == "ready":
            _apply_progress(call, state)
    runnable = [call for call in calls if call["status"] in {"ready", "resume"}]
    if runnable:
        await asyncio.gather(*(_run_call(call, state) for call in runnable))
    if any(call["status"] == "waiting_input" for call in calls):
        return LoopOutcome(
            "needs_info",
            message=_pause_message(state, "A specialist needs additional information to proceed:"),
            questions=_form_questions(state, catalog),
        )
    return None


# --------------------------------------------------------------------------- #
# The loop
# --------------------------------------------------------------------------- #


async def advance(state: Dict[str, Any], catalog: Mapping[str, ToolSpec]) -> LoopOutcome:
    """Drive pending calls and LLM turns until a final answer or a user pause."""
    async with contextlib.AsyncExitStack() as stack:
        return await _advance(state, catalog, stack)


async def _advance(
    state: Dict[str, Any],
    catalog: Mapping[str, ToolSpec],
    stack: contextlib.AsyncExitStack,
) -> LoopOutcome:
    conversation_id = str(state.get("conversation_id") or "")
    llm: Any = None  # created on the first LLM turn, reused for the rest of this advance
    keeper: Optional[_ContextKeeper] = None
    turns = 0
    while True:
        if state.get("pending_calls"):
            paused = await _drive_batch(state, catalog)
            if paused is not None:
                return paused
            commit_batch(state)
        if turns >= MAX_LLM_TURNS:
            return LoopOutcome(
                "error",
                message=f"Stopped after {MAX_LLM_TURNS} orchestration steps without reaching an answer.",
            )
        turns += 1
        if llm is None:
            llm = await stack.enter_async_context(runtime.create_llm())
            keeper = _ContextKeeper(llm) if runtime.compaction_enabled() else None
            if keeper is not None:
                # Before the bound below, which asks whether anything triggers a compaction.
                await keeper.ready(state)
        state["llm_messages"] = bounded_transcript(state["llm_messages"], state)
        system = {"role": "system", "content": _system_prompt(state, catalog)}
        tools = [spec.definition() for spec in catalog.values()]

        async def send(messages: List[Dict[str, Any]]) -> Any:
            # Here, not before the loop step: a compaction reports a status of its own.
            runtime.store_status_update(conversation_id, "Deciding the next step.")
            return await llm.medium(messages, tools=tools, tool_choice="auto", max_tokens=MAX_OUTPUT_TOKENS)

        if keeper is None:
            response = await send([system, *llm_view(state["llm_messages"], state.get("compaction"))[0]])
        else:
            try:
                response = await keeper.chat(state, system, tools, send)
            except LLMContextWindowError as exc:
                logger.warning("Conversation %s is over the context window: %s", conversation_id, exc)
                return LoopOutcome("error", message=CONTEXT_LIMIT_MESSAGE)
        # The absence of tool calls is the only terminator (never finish_reason).
        if not response.tool_calls:
            answer = response.text.strip()
            if not answer:
                return LoopOutcome("error", message="The orchestrator returned an empty answer.")
            state["llm_messages"].append(assistant_message(response))
            return LoopOutcome("final", message=answer)
        records = [_call_record(tool_call) for tool_call in response.tool_calls]
        message = assistant_message(response)
        stored_calls = message.get("tool_calls") or []
        if len(stored_calls) == len(records):
            # Generated ids must match in the transcript, or llm_view drops the real result.
            for stored, record in zip(stored_calls, records):
                if not stored.get("id"):
                    stored["id"] = record["id"]
        state["llm_messages"].append(message)
        state["pending_note"] = response.text.strip()
        state["pending_calls"] = [_new_call(record, catalog, state) for record in records]
        _hold_for_plan(state["pending_calls"])
        _fill_start_inputs(state, catalog)
        for call in state["pending_calls"]:
            # Not the plan tools: they are the orchestrator's own, and a plan card or the progress line shows them.
            if call["kind"] != "plan" and call["status"] in {"ready", "needs_args", "needs_approval"}:
                runtime.store_status_update(conversation_id, f"Next step: '{call['target']}'.")
