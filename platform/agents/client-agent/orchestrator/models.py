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

from typing import Any, Dict, List, Optional, TypedDict

# The frontend <-> client-agent wire contract is owned by prometheus_api;
# re-exported here so orchestrator modules keep importing from .models.
from prometheus_api.contract import (  # noqa: F401
    ConversationRequest,
    ConversationResponse,
    ConversationStatus,
)


class AgentState(TypedDict):
    """Persisted conversation record (Valkey key ``conversation:{id}``)."""

    conversation_id: Optional[str]
    # Latest user query; the backend's chat history falls back to it as a title.
    user_query: Optional[str]
    # Short LLM-generated title for chat history (set once, on the first turn).
    title: Optional[str]

    # User-visible transcript plus evidence (tool inputs/results, forms, plans).
    # The backend's chat history renders the user/assistant entries with content.
    conversation_history: List[Dict[str, Any]]
    # Conversation-scoped context; ``artifacts`` is the artifact catalog.
    context: Dict[str, Any]

    # Orchestration transcript replayed to the LLM (OpenAI message format).
    llm_messages: List[Dict[str, Any]]
    # The newest compaction of that transcript: a summary and the ``msg_id`` of each
    # message it replaced (``covered_ids``). ``None`` until a conversation is compacted.
    compaction: Optional[Dict[str, Any]]
    # How many tokens the provider counted for one that the loop counts itself, in the
    # conversation's last model call that reported its usage, and the model it was
    # measured on: ``{"model", "ratio"}``. A turn's context budget starts from it.
    token_calibration: Optional[Dict[str, Any]]
    # Whether anything triggers a compaction of this conversation. ``False`` when its
    # loop found the model's context window unknown and no threshold set: the transcript
    # then keeps its message limit. ``None`` until a loop with compaction on has looked.
    compaction_trigger: Optional[bool]
    # Unfinished tool calls of the latest assistant message (agent_loop call records).
    pending_calls: List[Dict[str, Any]]
    # Assistant text that accompanied the pending calls, shown with forms/plans.
    pending_note: str
    # Turn ids of the task in progress: the turn that took the user's request and
    # every turn that resumed it. A compaction never summarises their messages.
    task_turn_ids: List[str]
    # Result key (skill_id, then skill_id#2, ... for repeats) -> raw result / arguments
    # of every call in the current user turn.
    turn_tool_results: Dict[str, Any]
    turn_tool_inputs: Dict[str, Any]

    # Pause bookkeeping, also read by the backend to infer conversation status.
    plan: Optional[Dict[str, Any]]
    missing_info: List[str]
    awaiting_approval: bool
    final_report: Optional[str]

    # The approved task plan (orchestrator/task_plan.py), None without one.
    task_plan: Optional[Dict[str, Any]]
