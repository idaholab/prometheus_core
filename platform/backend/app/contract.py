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

"""Frozen wire contract for the backend HTTP/SSE API.

This module is the single source of truth for the JSON shapes the React frontend
codes against. It is defined **independently** of ``prometheus_api.contract``
(``ConversationRequest`` / ``ConversationResponse``): the backend normalizes
at its service boundary and never leaks base-image types onto its own wire. The
mapping between the two lives in the turn orchestrator (task 04); this file only
declares our public shapes.

Design decisions (from tasks/01-contract.md open questions):

- ``render_hint`` — every artifact carries a classifier-derived ``render_hint``
  (``classify_render_hint`` in ``services/artifacts.py`` fills it) so a thin
  frontend can route without re-implementing MIME/json_type/extension dispatch.
  Raw ``mime_type`` / ``json_type`` / ``tags`` are kept alongside it so the
  frontend can override.
- Session identity — the SSE session token is the auth JWT's subject/session id;
  ``conversation_id`` is carried in session state, never in the request body.
- ``POST /api/sessions`` — sessions are created explicitly, not implicitly on the
  first message.
"""

from __future__ import annotations

from enum import Enum
from typing import Annotated, Any, Literal, Optional, Union, cast, get_args

from pydantic import BaseModel, ConfigDict, Field, WithJsonSchema, field_validator

# Any JSON value, including null. Pydantic writes ``Optional[Any]`` as
# ``anyOf: [{}, {type: null}]``, and the ``{}`` branch already matches null, so that
# anyOf says nothing. This writes the same meaning as a plain schema with a
# description. Validation is unchanged: every value is accepted as is.
AnyJson = Annotated[Optional[Any], WithJsonSchema({"description": "Any JSON value, or null."})]

# --------------------------------------------------------------------------- #
# Status enum
# --------------------------------------------------------------------------- #


class ChatStatus(str, Enum):
    """Public status set, mirroring ``prometheus_api``'s ``ConversationStatus``.

    String-valued so ``response.status == "completed"`` comparisons work on both
    sides of the wire.
    """

    NEEDS_INFO = "needs_info"  # follow-up questions for the user
    PLAN_READY = "plan_ready"  # plan awaiting user approval
    EXECUTING = "executing"  # plan execution in progress
    COMPLETED = "completed"  # multi-step plan finished, report ready
    RECOMMENDATION = "recommendation"  # direct recommendation answer
    ANSWER = "answer"  # direct single-agent answer
    BACKGROUNDED = "backgrounded"  # turn detached to a background task
    ERROR = "error"  # request failed


# --------------------------------------------------------------------------- #
# DynamicForm field schema (needs_info)
# --------------------------------------------------------------------------- #

FieldInputType = Literal[
    "text",
    "number",
    "email",
    "password",
    "date",
    "datetime",
    "textarea",
    "select",
    "checkbox",
]


_ALLOWED_INPUT_TYPES: frozenset[str] = frozenset(get_args(FieldInputType))


def _coerce_input_type(value: Any) -> FieldInputType:
    """Coerce a raw agent field ``type`` to a known :data:`FieldInputType`.

    Agents emit historically-varying / free-form types (``radio``, ``slider``,
    ``multiselect``, ``""`` …). The old Chainlit form defaulted unknown types to a
    text input (its JSX ``switch`` fell through to ``text``); mirror that here so a
    nonstandard type can never fail contract validation and turn a legitimate
    ``needs_info`` turn into an ``error`` (T-3).
    """
    candidate = str(value).strip().lower() if value else ""
    if candidate in _ALLOWED_INPUT_TYPES:
        return cast("FieldInputType", candidate)
    return "text"


class SelectOption(BaseModel):
    """One option for a ``select`` field."""

    label: str
    value: str


class FormField(BaseModel):
    """A single follow-up form field.

    Matches the props consumed by ``frontend/src/components/chat/FollowupForm.tsx``
    and the normalized shape produced by ``normalize_followup_questions`` below
    (ported from ``message_handler._handle_needs_info``).
    """

    model_config = ConfigDict(extra="ignore")

    id: str = Field(description="The key the field's answer is sent under.")
    label: str = Field(description="The question or label shown with the field.")
    input_type: FieldInputType = Field(
        default="text", description="The kind of input to show; an unknown agent type becomes `text`."
    )
    required: bool = Field(default=True, description="Whether the form needs a value before it is sent.")
    options: Optional[list[SelectOption]] = Field(
        default=None, description="The choices of a `select` field; null for other fields."
    )
    default: AnyJson = Field(default=None, description="The value the field starts with; null when none.")
    help: Optional[str] = Field(default=None, description="Help text shown with the field; null when none.")
    placeholder: Optional[str] = Field(default=None, description="Placeholder text for an empty field; null when none.")
    rows: Optional[int] = Field(
        default=None, description="The height in rows of a `textarea` field; null for the default."
    )
    min: Optional[float] = Field(default=None, description="The lowest value of a `number` field; null when none.")
    max: Optional[float] = Field(default=None, description="The highest value of a `number` field; null when none.")
    step: Optional[float] = Field(default=None, description="The step of a `number` field; null for any step.")


def normalize_followup_questions(questions: list[dict[str, Any]]) -> list[FormField]:
    """Normalize raw agent ``followup_questions`` into ``FormField`` objects.

    Ports the field-building loop from ``message_handler._handle_needs_info``
    (frontend/components/message_handler.py ~500-518). Agents emit follow-up
    questions with loose, historically-varying key names; this collapses them to
    the frozen schema:

    - ``id``      ← ``field`` | ``id`` | ``question``
    - ``label``   ← ``question`` | ``label``
    - ``input_type`` ← ``type`` | ``input_type`` (default ``text``)
    - ``options`` — bare scalars become ``{label, value}`` pairs
    - ``help``    ← ``description``
    """
    fields: list[FormField] = []
    for q in questions:
        raw_options = q.get("options")
        options: Optional[list[SelectOption]] = None
        if isinstance(raw_options, list):
            options = []
            for opt in raw_options:
                if isinstance(opt, dict):
                    value = str(opt.get("value", opt.get("label", "")))
                    label = str(opt.get("label", value))
                    options.append(SelectOption(label=label, value=value))
                else:
                    options.append(SelectOption(label=str(opt), value=str(opt)))

        fields.append(
            FormField(
                id=str(q.get("field") or q.get("id") or q.get("question") or ""),
                label=str(q.get("question") or q.get("label") or ""),
                input_type=_coerce_input_type(q.get("type") or q.get("input_type")),
                required=bool(q.get("required", True)),
                options=options,
                default=q.get("default"),
                help=q.get("description") or q.get("help"),
                placeholder=q.get("placeholder"),
                rows=q.get("rows"),
                min=q.get("min"),
                max=q.get("max"),
                step=q.get("step"),
            )
        )
    return fields


# --------------------------------------------------------------------------- #
# Artifact metadata
# --------------------------------------------------------------------------- #

RenderHint = Literal[
    "pdf",  # PDF → PdfViewer
    "image",  # raster image or SVG → ImageViewer (SVG folds into image; no separate svg hint)
    "json",  # JSON → JSONViewer (CollapsibleJson)
    "ifc",  # IFC → IFCViewer
    "cad",  # STEP / IGES / BREP → CadViewer (three.js, OpenCascade wasm in the browser)
    "mesh",  # Exodus/STL → MeshViewer (shared VTK viewer)
    "mermaid",  # Mermaid diagram → MermaidViewer
    "thermal",  # prometheus.thermal_analysis.result.v1 → ThermalAnalysisViewer
    "report",  # markdown / plain-text report → markdown renderer (rendered inline, not downloaded)
    "html",  # self-contained HTML page → HtmlViewer (sandboxed, no scripts)
    "code",  # source / config text (YAML, MOOSE .i, Python, ...) → CodeViewer (syntax-highlighted inline, not Markdown)
    "table",  # CSV / TSV → TableViewer (sortable table, raw-text toggle)
    "reference",  # citation / external reference (frontend formats from ``ArtifactMeta.citation``)
    "file",  # generic downloadable file (archives, octet-stream)
    "unknown",  # no viewer; offer download
]
"""Frontend viewer routing hint. This ``Literal`` is the single authoritative list —
``backend/CONTRACT.md`` mirrors it, and ``test_contract_matrix.py`` asserts every
value is reachable so the two cannot drift. Filled by ``classify_render_hint`` in
``services/artifacts.py``. The React adapter (see ``tasks/frontend/README.md`` Step 05)
maps each value onto a viewer; ``report`` renders markdown, ``reference`` a citation card.
Raw ``mime_type`` / ``json_type`` / ``tags`` travel alongside so the frontend can override."""


class Citation(BaseModel):
    """Source / section / page for a ``reference`` (citation) artifact.

    Ported from the old inline citation renderer ``_render_reference_artifact``
    (frontend/components/message_handler.py:1004), which read these from the raw
    artifact ``metadata``. The frontend's citation card formats from these fields;
    without them a ``reference`` artifact loses its provenance on the wire (CON-1).
    (The ``uri`` link and ``name``/``description`` the old renderer also used are
    already top-level :class:`ArtifactMeta` fields.)
    """

    model_config = ConfigDict(extra="ignore")

    source: Optional[str] = None
    section: Optional[str] = None
    page: Optional[str] = None


ArtifactDisplay = Literal["inline", "panel"]


class ArtifactMeta(BaseModel):
    """Conversation-scoped artifact reference on our wire.

    Snake_case per the Prometheus catalog convention (see
    docs/docs/dev-docs/artifacts.md). Superset of ``prometheus_api``'s
    ``ArtifactReference`` fields the frontend needs, plus the derived
    ``render_hint``. ``json_body`` is inline-only; bytes are fetched from
    ``content_url``.
    """

    model_config = ConfigDict(extra="ignore")

    artifact_id: str
    name: str = ""
    mime_type: Optional[str] = None
    json_type: Optional[str] = None
    description: str = ""
    uri: Optional[str] = None
    tags: list[str] = Field(default_factory=list)
    json_body: AnyJson = None  # inline only
    render_hint: RenderHint = "unknown"
    content_url: str = Field(
        default="",
        description="Where to fetch the artifact's bytes: "
        "`GET /api/conversations/{conversation_id}/artifacts/{artifact_id}/content`. "
        "Empty when the backend knows no conversation; the client then uses "
        "`GET /api/artifacts/{artifact_id}/content`.",
    )
    mesh_url: str = Field(
        default="",
        description="For a mesh artifact with a URI: where to fetch its MeshViewer props, converted on first request "
        "(`GET /api/conversations/{conversation_id}/artifacts/{artifact_id}/mesh`). Empty for any other artifact, "
        "for a mesh without a URI, and when the backend knows no conversation; the client then uses `json_body`.",
    )
    citation: Optional[Citation] = None  # populated for reference/citation artifacts
    producer_agent_id: Optional[str] = None
    created_at: Optional[str] = None
    # Where the frontend shows it: ``inline`` in the message body (default) or
    # ``panel``, only in the side artifact panel. Set by the producing agent
    # through ``metadata.display``; anything else is ``inline``.
    display: ArtifactDisplay = Field(
        default="inline",
        description="Where to show the artifact: `inline` in the message body, or `panel`, only in the "
        "side artifact panel.",
    )


# --------------------------------------------------------------------------- #
# Uploads
# --------------------------------------------------------------------------- #


class UploadDescriptor(BaseModel):
    """Returned by ``POST /api/uploads``; echoed back in the next chat request."""

    model_config = ConfigDict(extra="ignore")

    upload_id: str
    name: str
    mime_type: str
    size_bytes: int


class UploadStatus(BaseModel):
    """One file the user attached to a turn, and whether DeepLynx saved it."""

    model_config = ConfigDict(extra="ignore")

    name: str = Field(description="The file name the user attached, for display only.")
    mime_type: str = Field(default="", description="The file's MIME type, or empty when unknown.")
    size_bytes: Optional[int] = Field(default=None, description="The file size in bytes, or null when unknown.")
    saved: bool = Field(description="Whether DeepLynx saved the file.")
    artifact_id: Optional[str] = Field(
        default=None, description="The saved file's artifact id in the conversation catalog; null when not saved."
    )
    artifact: Optional[ArtifactMeta] = Field(
        default=None,
        description="The saved file's catalog entry, for the thumbnail and the viewer; null when not saved or "
        "when the catalog does not hold it.",
    )


# --------------------------------------------------------------------------- #
# Chat request / response
# --------------------------------------------------------------------------- #


TURN_ID_PATTERN = r"^[A-Za-z0-9-]{8,64}$"


class ChatMessageRequest(BaseModel):
    """Frontend → backend body for ``POST /api/chat/messages``.

    Mirrors the args ``A2AClient.send()`` accepts (frontend/utils/a2a_client.py:81).
    ``conversation_id`` is **not** in the body — it comes from session state.
    """

    model_config = ConfigDict(extra="ignore")

    query: str = ""
    followup_answers: Optional[dict[str, Any]] = None
    plan_approved: bool = False
    plan_rejected: bool = False
    workflow_id: Optional[str] = None
    # Input values for the run that `workflow_id` starts, keyed by `WorkflowInputField.id`. The
    # client-agent asks (needs_info) only for required inputs this leaves out.
    workflow_inputs: Optional[dict[str, Any]] = Field(
        default=None,
        description="Input values for the run that `workflow_id` starts, keyed by `WorkflowInputField.id`; "
        "needs `workflow_id`, and cannot be sent with `followup_answers` or with `plan_approved` or "
        "`plan_rejected`.",
    )
    # How the user chose `workflow_id`. `composer`: attached to the message in the chat
    # composer, so the client-agent's model fills the inputs from `query`.
    selection_source: Optional[Literal["composer"]] = Field(
        default=None,
        description="How the user chose `workflow_id`: `composer` for a workflow attached to the message in "
        "the chat composer, whose inputs the model fills from `query`; null to start the workflow with "
        "`workflow_inputs` alone. Ignored without `workflow_id`.",
    )
    upload_ids: Optional[list[UploadDescriptor]] = None
    # Client-made id for this turn. The POST reply, the turn's ``status`` events, its
    # ``turn_done`` event and ``GET /api/chat/turns/{turn_id}`` all carry it, so the
    # client can settle the turn from whichever reaches it first. Minted by the server
    # when absent.
    turn_id: Optional[str] = Field(default=None, pattern=TURN_ID_PATTERN)


class ChatMessageResponse(BaseModel):
    """backend → frontend body for ``POST /api/chat/messages``.

    A normalized view of ``prometheus_api``'s ``ConversationResponse``. Fields are
    grouped by the ``status`` that populates them; all are optional so a single
    model round-trips every variant.
    """

    model_config = ConfigDict(extra="ignore", use_enum_values=True)

    turn_id: str
    status: ChatStatus
    message: Optional[str] = None

    # status == needs_info
    followup_questions: Optional[list[FormField]] = None

    # status == plan_ready
    plan: Optional[dict[str, Any]] = None
    auto_approve: bool = False

    # status == completed | answer | recommendation
    report: Optional[str] = None
    response_text: Optional[str] = None
    # Also set on needs_info: a turn that pauses at a follow-up form can still have
    # produced artifacts (e.g. a workflow step published outputs, then a review gate paused).
    artifacts: Optional[list[ArtifactMeta]] = None
    recommended_materials: Optional[list[str]] = None
    follow_up_suggestions: Optional[list[str]] = None

    # status == backgrounded
    task_id: Optional[str] = None

    # Every status, when the turn carried files: one entry per attached file, saved or
    # not. Uploads never appear in ``artifacts``: the Artifact Contract renders an
    # upload only on the user turn that carried it.
    uploads: Optional[list[UploadStatus]] = Field(
        default=None,
        description="The files the user attached to this turn, saved or not, on every status; null when the turn "
        "carried no files.",
    )


# --------------------------------------------------------------------------- #
# SSE events (discriminated union on ``type``)
# --------------------------------------------------------------------------- #


class StatusEvent(BaseModel):
    """Streamed progress line for the in-flight turn."""

    type: Literal["status"] = "status"
    turn_id: str
    message: str
    history: Optional[list[str]] = None


class TaskProgressEvent(BaseModel):
    """Progress line for a detached (backgrounded) task."""

    type: Literal["task_progress"] = "task_progress"
    task_id: str
    message: str


class TaskDoneEvent(BaseModel):
    """Terminal event for a detached task, carrying the final response.

    ``response`` is populated only for ``state == "completed"`` (the mapped answer).
    For non-completed terminal states (failed/canceled/rejected), ``message`` carries
    a human-readable line for the frontend to render (E-5)."""

    type: Literal["task_done"] = "task_done"
    task_id: str
    state: str
    message: Optional[str] = None
    response: Optional[ChatMessageResponse] = None


class TurnDoneEvent(BaseModel):
    """A chat turn finished. ``response`` is the same body the turn's POST returns.

    Published to every stream of the session, so a client whose POST reply was dropped
    still settles the turn. A client settles on whichever of the two arrives first and
    ignores ids it isn't waiting on."""

    type: Literal["turn_done"] = "turn_done"
    turn_id: str
    response: ChatMessageResponse


class TurnStateResponse(BaseModel):
    """``GET /api/chat/turns/{turn_id}``: a turn's state, for a client that lost track of it
    (POST failed at the network level, or its event stream reconnected)."""

    turn_id: str
    state: Literal["running", "done"]
    response: Optional[ChatMessageResponse] = None


class ApprovalRequestedEvent(BaseModel):
    """A running agent asks the user to Accept or Decline (docs/design/user-approval.md).

    Sent to every session of the user when the request is created, and again on every
    stream (re)connect while it is still pending. ``interaction`` is the full record;
    answer with ``POST /api/interactions/{id}``."""

    type: Literal["approval_requested"] = "approval_requested"
    interaction: "Interaction"


class ApprovalResolvedEvent(BaseModel):
    """A request left ``pending``: answered, expired, or cancelled. Sent to every session."""

    type: Literal["approval_resolved"] = "approval_resolved"
    interaction_id: str
    state: "InteractionState"
    resolved_by: "InteractionResolvedBy"


ServerEvent = Annotated[
    Union[
        StatusEvent,
        TaskProgressEvent,
        TaskDoneEvent,
        TurnDoneEvent,
        ApprovalRequestedEvent,
        ApprovalResolvedEvent,
    ],
    Field(discriminator="type"),
]
"""Discriminated union of JSON SSE events.

A ``heartbeat`` is sent as an SSE comment line (``: ping``), not a JSON event, so
it is intentionally not part of this union.
"""


# --------------------------------------------------------------------------- #
# Session / config (POST /api/sessions, GET /api/config)
# --------------------------------------------------------------------------- #


class ChatProfile(BaseModel):
    """A selectable chat profile, mirroring Chainlit's ``cl.ChatProfile``.

    Ported from ``frontend/main.py`` ``set_chat_profiles``. The frontend picks one
    at session creation; ``POST /api/sessions`` echoes the chosen ``profile`` and,
    for the beginner profile, includes ``workflow_suggestions``.
    """

    name: str
    markdown_description: str = ""
    icon: Optional[str] = None


class SessionResponse(BaseModel):
    """Returned by ``POST /api/sessions`` — starts a conversation."""

    conversation_id: str
    profile: str = ""
    chat_intro: str = ""
    chat_suggestion_title: str = ""
    workflow_suggestions: list[str] = Field(default_factory=list)
    auto_approve_steps: bool = False


class ConfigResponse(BaseModel):
    """Returned by ``GET /api/config`` — static, non-session settings."""

    profiles: list[ChatProfile] = Field(default_factory=list)
    chat_intro: str = ""
    chat_suggestion_title: str = ""
    workflow_suggestions: list[str] = Field(default_factory=list)
    auto_approve_steps: bool = False
    max_upload_bytes: int = 0


# --------------------------------------------------------------------------- #
# Conversation history (GET /api/conversations/recent)
# --------------------------------------------------------------------------- #


class ConversationSummary(BaseModel):
    """One recent-conversation row.

    Mirrors the dict shape produced by
    ``ConversationStateClient.get_conversation_history`` (ported from the Chainlit
    ``/history`` command); ``status`` is the client's inferred user-facing status.
    ``title`` is the effective title: a user rename wins over the client-agent's
    LLM-generated title, which wins over the raw first query (``query``).
    ``pending`` is true while a turn is actively running against this
    conversation (``agent:status:{id}.final is False``) — a conversation the
    caller isn't currently viewing may still have work in flight.
    """

    model_config = ConfigDict(extra="ignore")

    conversation_id: str
    title: str = ""
    query: str = ""
    status: str = "unknown"
    timestamp: str = ""
    pending: bool = False


class ConversationHistoryResponse(BaseModel):
    """Returned by ``GET /api/conversations/recent``.

    ``available`` is ``False`` when Redis is unreachable — the endpoint degrades to
    an empty list with a 200 rather than erroring (parallels the Chainlit "History
    unavailable" message).
    """

    available: bool = False
    conversations: list[ConversationSummary] = Field(default_factory=list)


class ConversationMessage(BaseModel):
    """One normalized chat turn, as returned by the conversation-detail/resume
    endpoints. Distinct from the richer live ``ChatMessageResponse``: this is a
    display-only replay of a past turn, not a re-playable turn result."""

    model_config = ConfigDict(extra="ignore")

    role: Literal["user", "assistant"]
    content: str = ""
    timestamp: str = ""
    #: Ids of the artifacts this turn produced, each resolvable in the detail's
    #: ``artifacts``. The frontend renders a restored turn from these alone, never
    #: from the whole catalog. Empty for user turns and for turns stored before
    #: the client-agent recorded them.
    artifact_ids: list[str] = Field(default_factory=list)
    #: The files the user attached to this turn, saved or not. User turns only.
    uploads: list[UploadStatus] = Field(
        default_factory=list,
        description="The files the user attached to this turn, saved or not. Empty on assistant turns.",
    )


class ConversationDetailResponse(BaseModel):
    """Returned by ``GET /api/conversations/{id}`` and ``POST
    /api/conversations/{id}/resume`` — a past conversation's transcript plus
    enough session-bootstrap info for the frontend to resume it.
    """

    model_config = ConfigDict(extra="ignore")

    conversation_id: str
    title: str = ""
    profile: str = ""
    auto_approve_steps: bool = False
    messages: list[ConversationMessage] = Field(default_factory=list)
    artifacts: list[ArtifactMeta] = Field(default_factory=list)


class TaskNodeOut(BaseModel):
    """One Task Graph node, as returned by ``GET /api/conversations/{id}/tasks``.

    Mirrors the client-agent's ``TaskNode`` (agents/client-agent/task_graph.py), minus
    ``conversation_id`` (the request's scope) and ``child_task_ids`` (replaced by the
    nested ``children``). A root is one chat turn; its children are the specialist
    skill dispatches it made. ``state`` is the effective state after the children
    percolate up (an A2A ``TaskState`` string: ``submitted``, ``working``,
    ``input-required``, ``completed``, ``failed``, ``canceled``, ``rejected``);
    ``own_state`` is the node's own. ``is_background`` marks a turn the client-agent
    detached, and the skill that asked for it. Timestamps are ISO-8601 strings.
    """

    model_config = ConfigDict(extra="ignore")

    task_id: str
    parent_task_id: Optional[str] = None
    agent: Optional[str] = None
    skill: Optional[str] = None
    title: str = ""
    state: str
    own_state: Optional[str] = None
    is_background: bool = False
    waiting_on: list[str] = Field(default_factory=list)
    created_at: Optional[str] = None
    started_at: Optional[str] = None
    updated_at: Optional[str] = None
    finished_at: Optional[str] = None
    last_status_message: Optional[str] = None
    progress: Optional[float] = None
    result_ref: Optional[str] = None
    error: Optional[str] = None
    children: list[TaskNodeOut] = Field(default_factory=list)


class ConversationTasksResponse(BaseModel):
    """Returned by ``GET /api/conversations/{id}/tasks``: the conversation's Task
    Graph as a tree of root turns, newest first. Includes finished tasks until their
    nodes expire (24 h by default); filter on ``state`` / ``is_background`` client-side.

    ``available`` is ``False`` when Valkey is unreachable, matching ``recent``.
    """

    available: bool = False
    conversation_id: str
    tasks: list[TaskNodeOut] = Field(default_factory=list)


class ConversationRenameRequest(BaseModel):
    """Body for ``PATCH /api/conversations/{id}``."""

    model_config = ConfigDict(extra="ignore")

    title: str


class ConversationResumeRequest(BaseModel):
    """Optional body for ``POST /api/conversations/{id}/resume``.

    ``bind_seq`` orders session rebinds by click, not by arrival: a resume or new
    session whose seq is not greater than the last one applied leaves the session where
    it is. The frontend sends a strictly increasing value (``Date.now()``-based).
    ``POST /api/sessions`` takes the same field in :class:`CreateSessionRequest`.
    """

    model_config = ConfigDict(extra="ignore")

    bind_seq: Optional[int] = None


class CreateSessionRequest(BaseModel):
    """Optional body for ``POST /api/sessions`` — the selected chat profile, plus the
    ``bind_seq`` that orders this rebind against in-flight resumes (see
    :class:`ConversationResumeRequest`)."""

    profile: Optional[str] = None
    bind_seq: Optional[int] = None


# --------------------------------------------------------------------------- #
# Agent status (GET /api/agents, GET /api/agents/{agent_name})
# --------------------------------------------------------------------------- #


class AgentSkillSummary(BaseModel):
    """One skill of a registered agent's card. ``inputSchema`` and the other card
    fields are dropped; a skill without ``tags`` has ``[]``."""

    model_config = ConfigDict(extra="ignore")

    id: str = Field(description="The skill's id in the agent card.")
    name: str = Field(default="", description="The skill's display name.")
    description: str = Field(default="", description="What the skill does, from the agent card.")
    tags: list[str] = Field(default_factory=list, description="The skill's tags; `[]` if the card lists none.")


class AgentStatus(BaseModel):
    """One agent registry entry and its live reachability.

    ``agent_name`` is the registry key. ``registered_at`` is the ISO 8601 UTC time of
    the agent's last registration, ``None`` for an entry stored before the backend
    recorded it. ``reachable`` is true when the agent's ``GET /healthz`` answered 2xx
    within 2 s when the probes finished, at ``checked_at``. ``checked_at`` has the same
    meaning on both routes: each list row carries the list's ``checked_at``.
    ``static_headers`` and the card ``url`` are never returned.
    """

    model_config = ConfigDict(extra="ignore")

    agent_name: str = Field(description="The agent's name in the registry, used in its routes.")
    name: str = Field(default="", description="The display name from the agent card.")
    description: str = Field(default="", description="What the agent does, from the agent card.")
    version: str = Field(default="", description="The agent card's version.")
    registered_at: Optional[str] = Field(
        default=None,
        description="ISO 8601 UTC time of the agent's last registration; null for an entry stored before "
        "the backend recorded it.",
    )
    reachable: bool = Field(description="Whether the agent's `GET /healthz` answered 2xx within 2 s.")
    checked_at: str = Field(description="ISO 8601 UTC time the reachability probes finished.")
    skills: list[AgentSkillSummary] = Field(default_factory=list, description="The skills on the agent card.")


class AgentListResponse(BaseModel):
    """Returned by ``GET /api/agents``, sorted by ``agent_name``.

    ``available`` is ``False`` when Valkey is unreachable: the endpoint degrades to an
    empty list with a 200, as ``GET /api/conversations/recent`` does.
    """

    available: bool = Field(description="False when the registry (Valkey) is unreachable; `agents` is then empty.")
    checked_at: str = Field(description="ISO 8601 UTC time the reachability probes finished.")
    agents: list[AgentStatus] = Field(default_factory=list, description="The registered agents, by `agent_name`.")


# ---------------------------------------------------------------------------
# Workflows (GET /api/workflows, GET /api/workflows/{workflow_id})
# ---------------------------------------------------------------------------

Complexity = Literal["complex", "moderate", "simple"]


class GraphNodeInput(BaseModel):
    """One input port of a graph node and where its value comes from."""

    port: str = Field(description="The step parameter the value fills; nested parameters join with `.`.")
    source: Optional[str] = Field(
        description="Where the value comes from: `input.<path>` for a workflow input, `context.<key>` for a "
        "conversation context value, or `step.<step_id>.<path>` for another node's output (a step id holds "
        "no `.`, so split at the second dot); null for a literal value."
    )
    optional: bool = Field(
        description="Whether the step runs without this value; false when the path is under the workflow's "
        "required inputs."
    )


class GraphNode(BaseModel):
    """One node of a workflow graph: one step of the template."""

    node_id: str = Field(description="The step id, unique within the workflow; it holds no `.`.")
    kind: Literal["skill", "checkpoint", "qa_gate"] = Field(description="What the node does.")
    skill_id: Optional[str] = Field(description="The skill the step calls; null for a node that calls none.")
    label: str = Field(description="The skill's name from its agent card when known, else the step id.")
    agent_name: Optional[str] = Field(
        description="The registry key of the agent that serves the skill; null when no registered agent does."
    )
    is_final: bool = Field(description="Whether the step's output is the workflow's result.")
    inputs: list[GraphNodeInput] = Field(description="The step's input ports, in parameter order.")


class GraphEdge(BaseModel):
    """One edge of a workflow graph."""

    edge_id: str = Field(description="The edge's id, `<workflow_id>-e<n>`.")
    from_node: str = Field(description="The `node_id` the edge starts at.")
    to_node: str = Field(description="The `node_id` the edge ends at.")
    kind: Literal["data", "order"] = Field(
        description="`data` when the target reads the source's output, `order` when it only runs after it."
    )
    port: Optional[str] = Field(description="The target input port of a `data` edge; null for an `order` edge.")


class WorkflowGraph(BaseModel):
    """The nodes and edges of one workflow template."""

    workflow_id: str = Field(description="The workflow the graph belongs to.")
    mode: Literal["dag", "sequential", "parallel"] = Field(description="How the workflow runs its steps.")
    nodes: list[GraphNode] = Field(description="The steps, in definition order.")
    edges: list[GraphEdge] = Field(description="The data and order edges between the steps.")


class WorkflowInputField(FormField):
    """One workflow input as a form field: the follow-up form's `FormField` plus a unit and an example.

    `id` is the input path. An unknown `input_type` validates as `text`, as in `normalize_followup_questions`.
    """

    unit: Optional[str] = Field(
        default=None, description="The unit of the value, for example `C` or `MPa`; null when none is known."
    )
    example: AnyJson = Field(default=None, description="An example value for the input; null when none is known.")

    @field_validator("input_type", mode="before")
    @classmethod
    def _known_input_type(cls, value: Any) -> FieldInputType:
        return _coerce_input_type(value)


class WorkflowInputs(BaseModel):
    """The inputs a workflow declares, as form fields."""

    required: list[WorkflowInputField] = Field(
        description="The inputs the workflow needs before it runs, each with `required: true`."
    )
    optional: list[WorkflowInputField] = Field(
        description="The inputs the workflow uses when they are given, each with `required: false`."
    )


class Workflow(BaseModel):
    """One row of ``GET /api/workflows``, sorted by ``name``, then ``workflow_id``."""

    workflow_id: str = Field(
        description="The library id of the workflow; the value `ChatMessageRequest.workflow_id` takes to run it."
    )
    name: str = Field(description="The display name.")
    summary: str = Field(description="What the workflow does.")
    category: str = Field(description="The group the workflow is listed under; `General` when none is set.")
    version: str = Field(description="The workflow definition's version.")
    source: Literal["local", "agent_card"] = Field(
        description="`local` for a client-agent workflow file, `agent_card` for a workflow an agent card declares."
    )
    owner: Optional[str] = Field(description="Who maintains the workflow; null when not set.")
    complexity: Optional[Complexity] = Field(description="How complex the workflow is; null when not set.")
    estimated_runtime_seconds: Optional[int] = Field(description="The expected run time in seconds; null when not set.")
    speedup: Optional[float] = Field(
        description="The speed-up over the manual baseline, unformatted; null when not set."
    )
    requires_approval: bool = Field(
        description="Whether chat pauses for the user's approval of the workflow before it runs."
    )
    agent_count: int = Field(description="The number of distinct agents over the `skill` nodes.")
    checkpoint_count: int = Field(description="The number of `checkpoint` nodes.")


class WorkflowDetail(Workflow):
    """Returned by ``GET /api/workflows/{workflow_id}``: one template with its inputs and graph."""

    inputs: WorkflowInputs = Field(description="The inputs the workflow declares, as form fields.")
    graph: WorkflowGraph = Field(description="The workflow's steps and the edges between them.")


class WorkflowListResponse(BaseModel):
    """Returned by ``GET /api/workflows``.

    ``available`` is ``False`` when the client-agent workflow library cannot be read
    or is off: the endpoint degrades to an empty list with a 200, as ``GET /api/agents`` does.
    """

    available: bool = Field(
        description="False when the workflow library is unreachable or off; `workflows` is then empty."
    )
    workflows: list[Workflow] = Field(description="The workflows, by `name`, then `workflow_id`.")


# --------------------------------------------------------------------------- #
# Mid-execution user approval (GET/POST /api/interactions)
# --------------------------------------------------------------------------- #

InteractionState = Literal["pending", "accepted", "declined", "expired", "cancelled"]
InteractionResolvedBy = Literal["user", "timeout", "agent", "system"]


class Interaction(BaseModel):
    """A specialist agent's yes/no question to the user (docs/design/user-approval.md)."""

    id: str = Field(description="The interaction's id, `ia_` followed by 32 hex digits.")
    kind: Literal["approval"] = Field(default="approval", description="What the agent asks for; only `approval`.")
    conversation_id: str = Field(description="The conversation the asking agent works in.")
    task_id: str = Field(description="The A2A task that asked; it has at most one pending interaction.")
    turn_id: Optional[str] = Field(
        default=None, description="The turn that raised the request, which places its card; null when not known."
    )
    agent: str = Field(description="The registry name of the agent that asked.")
    skill: str = Field(default="", description="The skill the agent was running; empty when not given.")
    message: str = Field(description="The question, in markdown.")
    state: InteractionState = Field(description="`pending` until the user answers, it expires or it is cancelled.")
    created_at: str = Field(description="ISO 8601 UTC time the agent asked.")
    expires_at: str = Field(description="ISO 8601 UTC time a pending request becomes `expired`.")
    resolved_at: Optional[str] = Field(
        default=None, description="ISO 8601 UTC time the request left `pending`; null while pending."
    )
    resolved_by: Optional[InteractionResolvedBy] = Field(
        default=None, description="Who ended the request; null while pending."
    )


class InteractionDecisionRequest(BaseModel):
    """Body for ``POST /api/interactions/{id}``."""

    decision: Literal["accept", "decline"] = Field(description="The user's answer.")


# --------------------------------------------------------------------------- #
# Slash commands (GET /api/commands)
# --------------------------------------------------------------------------- #


class SlashCommand(BaseModel):
    """One slash command the chat composer offers, from the client-agent's list."""

    name: str = Field(description="The command's name, without the leading `/`.")
    usage: str = Field(description="How to type the command, such as `/tasks [id]`.")
    description: str = Field(description="What the command does.")
    kind: Literal["builtin", "workflow"] = Field(
        description="`builtin` for a command of the orchestrator, `workflow` for a workflow template's command."
    )


class CommandListResponse(BaseModel):
    """Returned by ``GET /api/commands``, in the client-agent's order.

    ``available`` is ``False`` when the client-agent is unreachable, answers non-2xx, or
    sends a malformed list: the endpoint degrades to an empty list with a 200, as
    ``GET /api/agents`` does.
    """

    available: bool = Field(
        description="False when the client-agent could not list its commands; `commands` is then empty."
    )
    commands: list[SlashCommand] = Field(description="The slash commands, in the client-agent's order.")


ApprovalRequestedEvent.model_rebuild()
ApprovalResolvedEvent.model_rebuild()
