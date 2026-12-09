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

"""
PrometheusAgent - Base class for A2A agents with built-in authentication and registry support.

This module provides a base class that handles all the boilerplate for creating
A2A-enabled agents, allowing you to focus on your agent's core logic.
"""

import os
import json
import logging
import uuid
import asyncio
import time
from contextlib import asynccontextmanager, suppress
from contextvars import ContextVar
from dataclasses import asdict, dataclass, field
from typing import (
    Any,
    AsyncContextManager,
    AsyncIterator,
    Awaitable,
    Callable,
    Dict,
    List,
    Mapping,
    Optional,
    Sequence,
    Tuple,
    cast,
)
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlparse
from google.protobuf.json_format import MessageToDict, ParseDict
from google.protobuf.struct_pb2 import Value
from starlette.applications import Starlette
from starlette.responses import JSONResponse
from starlette.routing import Route
from starlette.staticfiles import StaticFiles
import yaml

from a2a.server.agent_execution import AgentExecutor
from a2a.server.agent_execution.context import RequestContext
from a2a.server.events import EventQueue

from .identity import (
    IdentityError,
    UserIdentity,
    USER_TOKEN_METADATA_KEY,
    identity_scope,
    get_current_identity,
    verify_user_token,
)
from a2a.server.request_handlers import DefaultRequestHandler
from a2a.server.routes import create_agent_card_routes, create_jsonrpc_routes
from a2a.server.tasks import InMemoryTaskStore

from .task_store import RedisTaskStore
from a2a.types import (
    AgentCard,
    AgentInterface,
    Artifact,
    Message,
    Part,
    Role,
    TaskArtifactUpdateEvent,
    TaskState,
    TaskStatus,
    TaskStatusUpdateEvent,
)
from .middleware import HEALTH_PATH, A2AContentSizeLimitMiddleware, BearerTokenMiddleware
from .hooks import (
    ExecuteContext,
    ExecuteHook,
    load_env_execute_hooks,
    run_error_hooks,
    run_event_hooks,
    run_request_hooks,
    run_result_hooks,
    run_task_hooks,
    validate_execute_hook,
)
from .artifact_resolver import ArtifactResolver
from .artifacts import ArtifactReference, ArtifactRegistry
from .agent_state import AgentStateClient, AgentStateError
from .debug_routes import add_debug_chat_route
from .events import (
    build_artifact_metadata as _build_artifact_metadata,
    build_data_artifact_event,
    build_initial_task,
    context_id as event_context_id,
    context_task_id,
    emit_status_update,
    is_stopping_status_event,
    normalize_producer_agent_id as _normalize_producer_agent_id,
    status_event_message_text,
    task_state_name,
)
from .worker import PrometheusWorker
from .registry import AgentRegistryClient
from .interactions import ApprovalUnavailable, InteractionsClient
from ..storage_client.async_client import AsyncStorageClient
from ..storage_client.connection import ConnectionConfig
from ..storage_client.exceptions import APIError, StorageClientError
from ..storage_client.models.item import ItemCreate, ItemUpdate
from ..storage_client.models.relationship import RelationshipCreate
from ..storage_client.uri import item_uri, parse_item_uri
from ..llm_client.security import redact_secrets
import uvicorn

logger = logging.getLogger(__name__)
# A caller's CancelTask waits this long for the agent's on_cancel().
ON_CANCEL_TIMEOUT_SECONDS = 10.0
_WORKFLOW_FILE_SUFFIXES = {".json", ".yaml", ".yml"}


_ExecutionScope = Callable[
    [Dict[str, Any], RequestContext],
    AsyncContextManager[None],
]
_UNSET_EXECUTION_RECORD = object()
# DeepLynx edge names for execution lineage. Edges run input -> execution -> output:
# an artifact the execution fetched is ``input_to`` it, and the execution
# ``generated`` each artifact it emitted.
INPUT_TO_RELATIONSHIP = "input_to"
GENERATED_RELATIONSHIP = "generated"


class _TrackedEventQueue:
    """Event queue wrapper that tracks finalization-related events."""

    def __init__(self, event_queue: EventQueue):
        self._event_queue = event_queue
        self.seen_final_status = False
        # The stopping event's state name and message text, for the ``on_task``
        # middleware snapshot. One branch per event, written at most a couple
        # of times per task.
        self.final_state: Optional[str] = None
        self.final_message: str = ""
        self.canceled = False

    def end_canceled(self) -> None:
        """Drop later status events: the cancel handler has ended the task."""
        self.canceled = True
        self.seen_final_status = True
        self.final_state = task_state_name(TaskState.TASK_STATE_CANCELED)
        self.final_message = ""

    async def enqueue_event(self, event: Any) -> None:
        """Forward event to wrapped queue while tracking task-finalization signals."""
        if self.canceled and not isinstance(event, TaskArtifactUpdateEvent):
            return
        if is_stopping_status_event(event):
            self.seen_final_status = True
            self.final_state = task_state_name(event.status.state)
            self.final_message = status_event_message_text(event)

        await self._event_queue.enqueue_event(event)

    def __getattr__(self, name: str) -> Any:
        return getattr(self._event_queue, name)


class _HookedEventQueue(_TrackedEventQueue):
    """Tracked queue that runs the middleware's sync ``on_event`` chain.

    Wraps the executor's tracked queue and is handed to ``_execute`` in its
    place only when middleware is registered, so the framework's own emits
    (initial task, working status, automatic finalization) — which use the
    outer queue — never reach ``on_event``; only the agent's own progress
    does. Message-less events (heartbeats) and structured messages carry no
    single rewritable text and pass through untouched.
    """

    def __init__(
        self,
        event_queue: EventQueue,
        chain: Sequence[Tuple[ExecuteHook, bool]],
        exec_context: ExecuteContext,
    ):
        super().__init__(event_queue)
        self._chain = chain
        self._exec_context = exec_context

    async def enqueue_event(self, event: Any) -> None:
        text = status_event_message_text(event)
        if text:
            rewritten = run_event_hooks(self._chain, self._exec_context, text)
            if rewritten != text:
                parts = event.status.message.parts
                if len(parts) == 1:
                    parts[0].text = rewritten
        await super().enqueue_event(event)


@dataclass
class MissingInput:
    """Canonical missing-input descriptor for INPUT_REQUIRED responses."""

    name: str
    description: str
    user_prompt: str
    type: str
    options: Optional[List[str]] = None
    resolvable_from_context: bool = False
    required: bool = True


@dataclass
class AgentEndpoint:
    """Metadata for an agent-owned HTTP endpoint advertised in the raw agent card."""

    id: str
    path: str
    methods: List[str]
    purpose: str = "custom"
    auth_required: bool = True
    description: str = ""
    content_types: List[str] = field(default_factory=list)
    cache_control: Optional[str] = None
    metadata: Dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> Dict[str, Any]:
        """Serialize endpoint metadata into the raw agent-card extension shape."""
        payload: Dict[str, Any] = {
            "id": self.id,
            "path": self.path,
            "methods": list(self.methods),
            "purpose": self.purpose,
            "auth_required": self.auth_required,
        }
        if self.description:
            payload["description"] = self.description
        if self.content_types:
            payload["content_types"] = list(self.content_types)
        if self.cache_control:
            payload["cache_control"] = self.cache_control
        if self.metadata:
            payload["metadata"] = dict(self.metadata)
        return payload


@dataclass
class _AgentHTTPRoute:
    """Pending custom route registration applied during app construction."""

    path: str
    endpoint: Callable[..., Any]
    methods: List[str]
    name: Optional[str]
    metadata: AgentEndpoint


@dataclass
class _AgentStaticEndpoint:
    """Pending static endpoint registration applied during app construction."""

    path: str
    directory: Path
    html: bool
    check_dir: bool
    name: Optional[str]
    metadata: AgentEndpoint


def build_input_required_payload(
    missing_inputs: List[MissingInput],
    hint: str,
) -> Dict[str, Any]:
    """Serialize missing-input requirements into the canonical payload shape."""
    return {
        "missing_inputs": [asdict(item) for item in missing_inputs],
        "hint": str(hint or "").strip(),
    }


class PrometheusAgentExecutor(AgentExecutor):
    """
    Base executor for Prometheus agents.

    Handles parameter extraction, status updates, and error handling.
    Subclasses only need to implement _execute().
    """

    def __init__(
        self,
        agent_name: str = "Agent",
        execute_hooks: Optional[Sequence[Tuple[ExecuteHook, bool]]] = None,
        execution_record_id_fn: Optional[Callable[[], Optional[int]]] = None,
    ):
        """
        Initialize the agent executor.

        Args:
            agent_name: Name of the agent (for logging)
            execute_hooks: Ordered execution middleware chain — ``(hook,
                strict)`` pairs. Empty/None means no interception.
            execution_record_id_fn: Optional callable reading the owning
                agent's active execution-record ID, for the ``on_task``
                snapshot. Best-effort: ``None`` when no execution scope is
                active or the run is process-isolated.
        """
        super().__init__()
        self.agent_name = agent_name
        self._execute_hooks: List[Tuple[ExecuteHook, bool]] = list(execute_hooks or [])
        self._execution_record_id_fn = execution_record_id_fn
        self._running_queues: Dict[str, _TrackedEventQueue] = {}
        logger.info(f"Initialized {agent_name}")

    async def execute(self, context: RequestContext, event_queue: EventQueue) -> None:
        """
        Execute the agent task.

        This method handles the standard A2A execution flow:
        1. Extract parameters from message
        2. Send "working" status
        3. Call _execute() (implemented by subclass)
        4. Send completion status with the canonical final structured response
        5. Handle errors

        Args:
            context: A2A request context containing the message and parameters
            event_queue: Queue for sending status updates
        """
        tracked_queue: Optional[_TrackedEventQueue] = None
        # Execution middleware state, initialized before the try so the error
        # paths can fire the observing points for failures at any stage:
        # ``exec_context`` stays None until parameter extraction succeeds
        # (identity failures precede middleware and are not observed), and
        # ``record_id`` is captured inside the execution-record scope, so it
        # is available after the scope has exited on both terminal paths.
        exec_context: Optional[ExecuteContext] = None
        record_id: Optional[int] = None
        try:
            logger.info(f"Starting {self.agent_name} execution")

            tracked_queue = _TrackedEventQueue(event_queue)
            self._running_queues[context_task_id(context)] = tracked_queue

            # A2A v1 task streams must begin with the Task before any updates. A
            # follow-up to an existing task (e.g. an answered INPUT_REQUIRED form) is
            # already stored and continues with status updates. Re-sending the stored
            # task would end a blocking send at once with the old form.
            if context.current_task is None:
                await tracked_queue.enqueue_event(build_initial_task(context))

            # Verify the caller's user identity (from message.metadata["userToken"]).
            # Wraps the entire execution in an identity_scope so that subclass
            # _execute() code can call current_user_id() at any point.
            # When USER_IDENTITY_REQUIRED=false (dev / smoke-test), fall back to
            # a synthetic "local" identity rather than rejecting the request.
            identity = self._extract_identity(context)

            with identity_scope(identity):
                # Extract parameters from the message (injects params["user_id"])
                params = self._extract_params(context)

                # Execution middleware. The agent-facing queue is swapped for
                # the hook-aware wrapper only when hooks are registered, and
                # only for the queue handed into _execute: the framework's own
                # emits (initial task, working status, automatic finalization)
                # keep using the plain tracked queue, so ``on_event`` sees the
                # agent's progress and nothing else.
                agent_queue: _TrackedEventQueue = tracked_queue
                if self._execute_hooks:
                    exec_context = ExecuteContext(
                        agent_name=self.agent_name,
                        context_id=event_context_id(context),
                        task_id=context_task_id(context),
                        skill_id=str(params.get("skill_id") or ""),
                        user_id=identity.user_id,
                    )
                    params = await run_request_hooks(self._execute_hooks, exec_context, params)
                    agent_queue = _HookedEventQueue(
                        cast(EventQueue, tracked_queue), self._execute_hooks, exec_context
                    )

                # Standard delegating executors may establish request-scoped state
                # before any work status or agent code runs. The bare executor's
                # default scope is a storage-independent no-op.
                async with self._establish_request_scope(params, context):
                    # Bind the execution-record ID for the middleware snapshot
                    # while the scope (and the ContextVar it sets) is active.
                    if self._execute_hooks and self._execution_record_id_fn is not None:
                        try:
                            record_id = self._execution_record_id_fn()
                        except Exception:
                            logger.warning(
                                "Failed to read the execution record ID for middleware",
                                exc_info=True,
                            )
                            record_id = None

                    # Send "working" status
                    await emit_status_update(
                        context=context,
                        event_queue=tracked_queue,
                        state=TaskState.TASK_STATE_WORKING,
                        final=False,
                    )

                    # Perform the main analysis (implemented by subclass), with a
                    # background keepalive so streaming connections do not time out
                    # during long gaps between substantive status updates.
                    result = await self._execute_with_heartbeat(params, context, agent_queue)
                    if self._execute_hooks and exec_context is not None:
                        result = await run_result_hooks(self._execute_hooks, exec_context, result)

            # Agent can fully control finalization for advanced/streaming use cases.
            # If it already emitted a final status, skip automatic completion events.
            if not tracked_queue.seen_final_status:
                await emit_status_update(
                    context=context,
                    event_queue=tracked_queue,
                    state=TaskState.TASK_STATE_COMPLETED,
                    final=True,
                    message=json.dumps(result, default=str),
                )
            else:
                logger.debug(
                    "%s emitted final status in _execute(); skipping automatic finalization",
                    self.agent_name,
                )

            # Middleware observes the finished task after finalization, with the
            # state the task actually ended in (the agent may have self-finalized
            # with e.g. input_required).
            if self._execute_hooks and exec_context is not None:
                await run_task_hooks(
                    self._execute_hooks,
                    exec_context,
                    outcome=tracked_queue.final_state
                    or task_state_name(TaskState.TASK_STATE_COMPLETED),
                    message=tracked_queue.final_message,
                    result=result,
                    error=None,
                    execution_record_id=record_id,
                )

            logger.info(f"{self.agent_name} execution completed successfully")

        except IdentityError as e:
            # Identity failures are always terminal — fail the task with the reason.
            # Middleware does not observe them: they precede parameter extraction,
            # so no execution context exists yet.
            logger.warning("Identity verification failed for %s: %s", self.agent_name, e)
            if not tracked_queue or not tracked_queue.seen_final_status:
                await emit_status_update(
                    context=context,
                    event_queue=tracked_queue or event_queue,
                    state=TaskState.TASK_STATE_FAILED,
                    final=True,
                    message=f"Identity verification failed: {e}",
                )
            raise
        except asyncio.CancelledError:
            # tasks/cancel cancels the producer task, so execute() unwinds
            # with CancelledError. Observers still see the run — exactly once,
            # like any other final state: cancellation is not a failure, so
            # on_error does not fire and the snapshot carries no error text.
            # The canceled final status belongs to the framework's cancel
            # handler (executor.cancel()); emitting one here would race the
            # cancel response's own consumption of the queue.
            logger.warning("%s execution canceled", self.agent_name)
            if self._execute_hooks and exec_context is not None and tracked_queue is not None:
                await run_task_hooks(
                    self._execute_hooks,
                    exec_context,
                    outcome=tracked_queue.final_state
                    or task_state_name(TaskState.TASK_STATE_CANCELED),
                    message=tracked_queue.final_message,
                    result=None,
                    error=None,
                    execution_record_id=record_id,
                )
            raise
        except Exception as e:
            logger.error(f"Error during execution: {str(e)}", exc_info=True)
            # Observers fire before the failed status: the error is known, and
            # ``on_task`` afterwards captures the task's actual final state.
            if self._execute_hooks and exec_context is not None:
                await run_error_hooks(self._execute_hooks, exec_context, e)
            # Avoid sending contradictory terminal states if the agent already finalized.
            if not tracked_queue or not tracked_queue.seen_final_status:
                await emit_status_update(
                    context=context,
                    event_queue=tracked_queue or event_queue,
                    state=TaskState.TASK_STATE_FAILED,
                    final=True,
                )
            if self._execute_hooks and exec_context is not None and tracked_queue is not None:
                await run_task_hooks(
                    self._execute_hooks,
                    exec_context,
                    outcome=tracked_queue.final_state
                    or task_state_name(TaskState.TASK_STATE_FAILED),
                    message=tracked_queue.final_message,
                    result=None,
                    error=str(e),
                    execution_record_id=record_id,
                )
            if tracked_queue is not None and tracked_queue.canceled:
                # a2a-sdk 1.1 would turn the canceled task into a failed one.
                raise asyncio.CancelledError from e
            raise
        finally:
            self._running_queues.pop(context_task_id(context), None)

    @asynccontextmanager
    async def _establish_request_scope(
        self,
        params: Dict[str, Any],
        context: RequestContext,
    ) -> AsyncIterator[None]:
        """Establish optional request state before working status and agent work."""
        yield

    @staticmethod
    def _heartbeat_interval() -> float:
        """Seconds between automatic keepalive events.

        Configured via ``PROMETHEUS_HEARTBEAT_INTERVAL`` (seconds, default 15),
        comfortably below typical proxy/idle-connection timeouts. Must be a
        positive number: a non-numeric or non-positive value raises
        ``ValueError`` rather than silently defaulting. Heartbeats cannot be
        disabled -- a long ``_execute`` must not run without keepalives.
        """
        raw = (os.getenv("PROMETHEUS_HEARTBEAT_INTERVAL") or "15").strip()
        value = float(raw)
        if value <= 0:
            raise ValueError("PROMETHEUS_HEARTBEAT_INTERVAL must be a positive number of seconds")
        return value

    async def _execute_with_heartbeat(
        self,
        params: Dict[str, Any],
        context: RequestContext,
        tracked_queue: "_TrackedEventQueue",
    ) -> Dict[str, Any]:
        """Run ``_execute`` while emitting periodic keepalive status events."""
        interval = self._heartbeat_interval()
        stop_event = asyncio.Event()
        heartbeat_task = asyncio.create_task(
            self._heartbeat_loop(context, tracked_queue, interval, stop_event)
        )
        try:
            return await self._execute(params, context, cast(EventQueue, tracked_queue))
        finally:
            stop_event.set()
            heartbeat_task.cancel()
            with suppress(asyncio.CancelledError):
                await heartbeat_task

    async def _heartbeat_loop(
        self,
        context: RequestContext,
        tracked_queue: "_TrackedEventQueue",
        interval: float,
        stop_event: asyncio.Event,
    ) -> None:
        """Emit non-final, message-less ``working`` events at a fixed interval.

        These keep the streaming HTTP connection alive (and reset idle timers in
        intermediary proxies) without surfacing UI text: consumers ignore status
        updates that carry no message and are tagged ``metadata.heartbeat``.
        """
        try:
            while True:
                try:
                    # Sleep for the interval, waking early if work has finished.
                    await asyncio.wait_for(stop_event.wait(), timeout=interval)
                    return
                except asyncio.TimeoutError:
                    pass

                # Never emit after the task has been finalized.
                if tracked_queue.seen_final_status:
                    return

                try:
                    await emit_status_update(
                        context=context,
                        event_queue=tracked_queue,
                        state=TaskState.TASK_STATE_WORKING,
                        final=False,
                        metadata={"heartbeat": True},
                    )
                except Exception as exc:  # a keepalive must never break execution
                    # A transient emit failure shouldn't permanently stop the
                    # keepalive; log and retry on the next interval.
                    logger.debug("Heartbeat emit failed for %s: %s", self.agent_name, exc)
                    continue
        except asyncio.CancelledError:
            raise

    def _extract_identity(self, context: RequestContext) -> UserIdentity:
        """Extract and verify the caller's user identity from A2A message metadata.

        Reads ``message.metadata["userToken"]`` and verifies the platform JWT.
        When ``USER_IDENTITY_REQUIRED=false`` (dev / smoke-test mode) and the
        token is absent or invalid, falls back to a synthetic ``"local"`` identity
        so single-user and CI smoke-test deployments keep working.

        This method is called at the top of :meth:`execute` before
        :meth:`_extract_params`, so the verified ``user_id`` is available for
        the entire lifetime of the request.

        Raises:
            IdentityError: When the token is present but invalid, or when it
                is absent and ``USER_IDENTITY_REQUIRED=true`` (the default).
        """
        required_raw = os.getenv("USER_IDENTITY_REQUIRED", "true").strip().lower()
        identity_required = required_raw not in ("false", "0", "no")

        raw_token: Optional[str] = None
        message = getattr(context, "message", None)
        if message:
            metadata = MessageToDict(message.metadata)
            raw_token = metadata.get(USER_TOKEN_METADATA_KEY)
            if isinstance(raw_token, str):
                raw_token = raw_token.strip() or None

        if raw_token:
            # Always verify when a token is present — even in non-required mode.
            return verify_user_token(raw_token)

        if identity_required:
            raise IdentityError(
                f"No {USER_TOKEN_METADATA_KEY!r} found in message metadata and "
                "USER_IDENTITY_REQUIRED=true"
            )

        # Non-required mode (dev/smoke-test): synthesise a "local" identity.
        logger.debug(
            "USER_IDENTITY_REQUIRED=false and no userToken — using synthetic 'local' identity"
        )
        return UserIdentity(user_id="local", claims={}, raw_token="")

    def identity_metadata(self) -> Dict[str, str]:
        """Return message metadata carrying the current request's user token.

        Use this when building outbound A2A requests to downstream agents so
        the verified identity propagates through the call chain::

            metadata = self.identity_metadata()
            # merge into the outbound A2A message.metadata dict

        Returns an empty dict when no identity is bound (e.g. during startup).
        """
        identity = get_current_identity()
        if identity is None or not identity.raw_token:
            return {}
        return {USER_TOKEN_METADATA_KEY: identity.raw_token}

    def _extract_params(self, context: RequestContext) -> Dict[str, Any]:
        """
        Extract parameters from the A2A message context.

        Args:
            context: A2A request context

        Returns:
            Dict of extracted parameters. Always includes ``skill_id`` when
            the caller placed a ``skillId`` key in the message metadata, and
            ``user_id`` when a verified identity is bound (see
            :meth:`_extract_identity`).

        Raises:
            ValueError: If message format is invalid
        """
        # Get user input text from the context
        text = context.get_user_input()

        if not text:
            params: Dict[str, Any] = {}
        else:
            try:
                params = json.loads(text)
            except json.JSONDecodeError:
                # If not valid JSON, treat the text as a plain message
                logger.debug("Message is not JSON; treating it as plain text")
                params = {"message": text}
            else:
                if not isinstance(params, dict):
                    params = {"value": params}

        # Inject skill_id from message metadata so agents can dispatch on
        # which skill was invoked without needing an explicit 'action' param.
        message = getattr(context, "message", None)
        if message:
            message_metadata = MessageToDict(message.metadata)
            skill_id = message_metadata.get("skillId")
            if skill_id and "skill_id" not in params:
                params["skill_id"] = str(skill_id)

        # Inject the verified user_id (set by _extract_identity via identity_scope).
        # Subclass _execute() implementations can read params["user_id"] without
        # touching the a2a RequestContext directly.
        from .identity import current_user_id as _current_user_id

        uid = _current_user_id()
        if uid is not None and "user_id" not in params:
            params["user_id"] = uid

        logger.info("Extracted parameter keys: %s", sorted(params.keys()))
        return params

    async def _execute(
        self,
        params: Dict[str, Any],
        context: RequestContext,
        event_queue: EventQueue,
    ) -> Dict[str, Any]:
        """
        Process the analysis request.

        OVERRIDE THIS METHOD in your agent subclass to implement your agent's logic.

        Args:
            params: Parameters extracted from the A2A message
            context: A2A request context
            event_queue: Queue for sending progress updates

        Returns:
            Dict containing the analysis results

        Example:
            ```python
            async def _execute(self, params, context, event_queue):
                input_data = params.get("input_data")

                await emit_status_update(
                    context=context,
                    event_queue=event_queue,
                    state=TaskState.TASK_STATE_WORKING,
                    final=False,
                    message="Running analysis.",
                )

                # Do your work
                result = do_something(input_data)

                return {
                    "status": "success",
                    "result": result
                }
            ```
        """
        raise NotImplementedError(
            "Subclasses must implement _execute() method. "
            "This is where your agent's core logic should go."
        )

    async def cancel(self, context: RequestContext, event_queue: EventQueue) -> None:
        """
        Handle ``CancelTask``: end the task as canceled, then run :meth:`on_cancel`.

        The a2a-sdk cancels the coroutine running :meth:`execute` before or after this
        call, depending on its version. So the canceled status goes out first, while the
        event queue is surely open, and no status :meth:`execute` still emits can replace it.

        Args:
            context: A2A request context
            event_queue: Queue for sending status updates
        """
        logger.info(f"Cancellation requested for {self.agent_name}")
        task_id = context_task_id(context)
        running_queue = self._running_queues.get(task_id)
        if running_queue is not None:
            running_queue.end_canceled()
        await emit_status_update(
            context=context,
            event_queue=event_queue,
            state=TaskState.TASK_STATE_CANCELED,
            final=True,
        )
        # In its own asyncio task, so neither an error, a CancelledError nor a hang in
        # agent code reaches the a2a-sdk's cancel handling.
        # wait_for() keeps the limit if the caller of this method is itself cancelled.
        hook = asyncio.create_task(
            asyncio.wait_for(self.on_cancel(context), ON_CANCEL_TIMEOUT_SECONDS)
        )
        done, _ = await asyncio.wait({hook}, timeout=ON_CANCEL_TIMEOUT_SECONDS)
        if not done:
            hook.cancel()
            logger.warning(
                "%s on_cancel() for task %s took longer than %ss",
                self.agent_name,
                task_id,
                ON_CANCEL_TIMEOUT_SECONDS,
            )
        elif hook.cancelled() or hook.exception() is not None:
            logger.warning(
                "%s on_cancel() failed for task %s",
                self.agent_name,
                task_id,
                exc_info=None if hook.cancelled() else hook.exception(),
            )

    async def on_cancel(self, context: RequestContext) -> None:
        """Stop work that outlives the task's coroutine. Does nothing by default."""


class DelegatingPrometheusAgentExecutor(PrometheusAgentExecutor):
    """Executor that delegates agent work to a provided async callback."""

    def __init__(
        self,
        *,
        agent_name: str,
        execute_fn: Callable[
            [Dict[str, Any], RequestContext, EventQueue],
            Awaitable[Dict[str, Any]],
        ],
        execution_scope: Optional[_ExecutionScope] = None,
        execute_hooks: Optional[Sequence[Tuple[ExecuteHook, bool]]] = None,
        execution_record_id_fn: Optional[Callable[[], Optional[int]]] = None,
        cancel_fn: Optional[Callable[[RequestContext], Awaitable[None]]] = None,
    ):
        super().__init__(
            agent_name=agent_name,
            execute_hooks=execute_hooks,
            execution_record_id_fn=execution_record_id_fn,
        )
        self._cancel_fn = cancel_fn
        self._execute_fn = execute_fn
        self._execution_scope = execution_scope

    @asynccontextmanager
    async def _establish_request_scope(
        self,
        params: Dict[str, Any],
        context: RequestContext,
    ) -> AsyncIterator[None]:
        """Enter the optional owning-agent scope before work begins."""
        if self._execution_scope is None:
            yield
            return
        async with self._execution_scope(params, context):
            yield

    async def _execute(
        self,
        params: Dict[str, Any],
        context: RequestContext,
        event_queue: EventQueue,
    ) -> Dict[str, Any]:
        """Delegate to the owning agent's `_execute` implementation."""
        return await self._execute_fn(params, context, event_queue)

    async def on_cancel(self, context: RequestContext) -> None:
        """Delegate to the owning agent's `on_cancel` implementation."""
        if self._cancel_fn is not None:
            await self._cancel_fn(context)


class PrometheusAgent:
    """
    Base class for Prometheus A2A agents.

    This class handles all the boilerplate:
    - Loading agent card from JSON
    - Setting up Bearer token authentication
    - Registering with the registry
    - Starting the HTTP server with A2A protocol

    To create an agent:
    1. Inherit from PrometheusAgent
    2. Override _execute() method
    3. Call run()

    Example:
        ```python
        from prometheus_api.agent import PrometheusAgent

        class MyAgent(PrometheusAgent):
            async def _execute(self, params, context, event_queue):
                # Your logic here
                return {"status": "success"}

        if __name__ == "__main__":
            agent = MyAgent(agent_name="My Agent")
            agent.run()
        ```

    Per-user process isolation
    --------------------------
    Set ``requires_user_isolation = True`` on a subclass to opt into
    credential-level process isolation.  When set, every ``_execute`` call is
    routed through :class:`~prometheus_api.agent.worker_pool.UserWorkerPool`
    so that each user's live credentials are confined to a dedicated OS process.

    This flag is ``False`` by default because most agents do not hold long-lived
    per-user secrets.  Enable it on agents that call :meth:`get_credential` and
    hold credentials across async operations.
    """

    #: Set to ``True`` on subclasses that fetch per-user credentials and need
    #: OS-process-level isolation.  Controlled by ``USER_WORKER_IDLE_TTL`` and
    #: ``USER_WORKER_MAX`` env vars (see :mod:`prometheus_api.agent.worker_pool`).
    requires_user_isolation: bool = False

    @staticmethod
    def registry_url() -> str:
        """Return the configured LiteLLM registry URL with the agent default applied."""
        return (os.getenv("REGISTRY_URL") or "http://litellm:4000").strip()

    def __init__(self, agent_name: str = "Agent", agent_card_path: Optional[str] = None):
        """
        Initialize the Prometheus agent.

        Args:
            agent_name: Name of the agent (for logging and metadata)
            agent_card_path: Path to agent_card.json (defaults to ./agent_card.json)
        """
        self.agent_name = agent_name
        self.agent_card_path = agent_card_path or "agent_card.json"

        # Will be set during initialization
        self.agent_card: Optional[AgentCard] = None
        self.agent_card_dict: Optional[Dict[str, Any]] = None  # Raw dict for registry registration
        self._resolved_agent_card_path: Optional[Path] = None
        self._custom_http_routes: List[_AgentHTTPRoute] = []
        # Task ids with an approval request in flight (one at a time per task).
        self._approval_tasks: set[str] = set()
        self._custom_static_endpoints: List[_AgentStaticEndpoint] = []
        self.executor: Optional[PrometheusAgentExecutor] = None
        self._execution_record_id: ContextVar[object] = ContextVar(
            f"prometheus_execution_record_id_{id(self)}",
            default=_UNSET_EXECUTION_RECORD,
        )
        # DeepLynx items already linked ``input_to`` the active execution record.
        self._linked_input_items: ContextVar[Optional[set[int]]] = ContextVar(
            f"prometheus_linked_input_items_{id(self)}",
            default=None,
        )
        # (organization_id, project_id) of the active execution record: the DeepLynx
        # project bound to this run. Lineage edges never leave it.
        self._execution_record_project: ContextVar[Optional[tuple[int, int]]] = ContextVar(
            f"prometheus_execution_record_project_{id(self)}",
            default=None,
        )
        # Execution middleware: platform-mandated hooks from
        # PROMETHEUS_AGENT_MIDDLEWARE first (a malformed entry raises here —
        # mandatory middleware fails loudly at construction), author hooks
        # registered through add_execute_hook append after them.
        self._execute_hooks: List[Tuple[ExecuteHook, bool]] = load_env_execute_hooks()
        self.artifact_registry = ArtifactRegistry()
        self.artifact_resolver = ArtifactResolver(self.artifact_registry)
        # Versions of the conversation state this request loaded, so save is a
        # compare-and-set against what the request read (per request, not on self).
        self._context_state_versions: ContextVar[Optional[Dict[str, Optional[int]]]] = ContextVar(
            f"prometheus_context_state_versions_{id(self)}", default=None
        )

    def get_raw_agent_card(self) -> Dict[str, Any]:
        """Return the canonical raw agent-card payload used for planning metadata."""
        if self.agent_card_dict is None:
            raise RuntimeError("Agent card has not been loaded yet")
        return self.agent_card_dict

    @staticmethod
    def _normalize_endpoint_path(path: str) -> str:
        """Return a route path with a leading slash."""
        normalized = str(path or "").strip()
        if not normalized:
            raise ValueError("endpoint path is required")
        if not normalized.startswith("/"):
            normalized = f"/{normalized}"
        return normalized

    @staticmethod
    def _normalize_endpoint_methods(methods: Optional[Sequence[str]]) -> List[str]:
        """Return uppercase route methods, defaulting to GET."""
        normalized = []
        for method in methods or ["GET"]:
            value = str(method or "").strip().upper()
            if value and value not in normalized:
                normalized.append(value)
        if not normalized:
            raise ValueError("at least one endpoint method is required")
        return normalized

    @staticmethod
    def _default_endpoint_id(path: str) -> str:
        """Build a stable default endpoint id from a path."""
        normalized = path.strip("/").replace("/", "_").replace("{", "").replace("}", "")
        normalized = "".join(
            ch if ch.isalnum() or ch in ("_", "-", ".") else "_" for ch in normalized
        )
        return normalized or "root"

    def _assert_unique_endpoint_id(self, endpoint_id: str) -> None:
        """Reject duplicate endpoint ids before they reach agent-card metadata."""
        existing_ids = {route.metadata.id for route in self._custom_http_routes} | {
            static.metadata.id for static in self._custom_static_endpoints
        }
        if endpoint_id in existing_ids:
            raise ValueError(f"duplicate custom endpoint id: {endpoint_id}")

    def add_http_endpoint(
        self,
        path: str,
        endpoint: Callable[..., Any],
        *,
        methods: Optional[Sequence[str]] = None,
        endpoint_id: Optional[str] = None,
        purpose: str = "custom",
        description: str = "",
        content_types: Optional[Sequence[str]] = None,
        cache_control: Optional[str] = None,
        metadata: Optional[Mapping[str, Any]] = None,
        name: Optional[str] = None,
    ) -> AgentEndpoint:
        """Register an authenticated custom HTTP route for this agent.

        The route is added during :meth:`build_app` before bearer-token
        middleware is attached, so it uses the same authentication policy as
        normal agent traffic. Metadata is inserted into the raw agent card under
        the Prometheus `endpoints` extension.
        """
        route_path = self._normalize_endpoint_path(path)
        route_methods = self._normalize_endpoint_methods(methods)
        resolved_id = str(endpoint_id or self._default_endpoint_id(route_path)).strip()
        if not resolved_id:
            raise ValueError("endpoint_id cannot be empty")
        self._assert_unique_endpoint_id(resolved_id)

        endpoint_metadata = AgentEndpoint(
            id=resolved_id,
            path=route_path,
            methods=route_methods,
            purpose=str(purpose or "custom").strip() or "custom",
            auth_required=True,
            description=str(description or "").strip(),
            content_types=[str(item) for item in (content_types or [])],
            cache_control=cache_control,
            metadata=dict(metadata or {}),
        )
        self._custom_http_routes.append(
            _AgentHTTPRoute(
                path=route_path,
                endpoint=endpoint,
                methods=route_methods,
                name=name,
                metadata=endpoint_metadata,
            )
        )
        return endpoint_metadata

    def add_static_endpoint(
        self,
        path: str,
        directory: Path | str,
        *,
        endpoint_id: Optional[str] = None,
        purpose: str = "viewer_plugin",
        description: str = "",
        content_types: Optional[Sequence[str]] = None,
        cache_control: Optional[str] = None,
        metadata: Optional[Mapping[str, Any]] = None,
        name: Optional[str] = None,
        html: bool = False,
        check_dir: bool = True,
    ) -> AgentEndpoint:
        """Register an authenticated static-file mount for this agent.

        Relative directories are resolved next to `agent_card.json`, matching
        workflow directory resolution. This keeps cards, workflow files, and
        endpoint assets relocatable as a packaged agent unit.
        """
        mount_path = self._normalize_endpoint_path(path)
        resolved_id = str(endpoint_id or self._default_endpoint_id(mount_path)).strip()
        if not resolved_id:
            raise ValueError("endpoint_id cannot be empty")
        self._assert_unique_endpoint_id(resolved_id)

        endpoint_metadata = AgentEndpoint(
            id=resolved_id,
            path=mount_path,
            methods=["GET", "HEAD"],
            purpose=str(purpose or "viewer_plugin").strip() or "viewer_plugin",
            auth_required=True,
            description=str(description or "").strip(),
            content_types=[str(item) for item in (content_types or [])],
            cache_control=cache_control,
            metadata=dict(metadata or {}),
        )
        self._custom_static_endpoints.append(
            _AgentStaticEndpoint(
                path=mount_path,
                directory=Path(directory).expanduser(),
                html=html,
                check_dir=check_dir,
                name=name,
                metadata=endpoint_metadata,
            )
        )
        return endpoint_metadata

    def _resolve_custom_static_directory(self, directory: Path) -> Path:
        """Resolve custom static directories relative to the loaded agent card."""
        if directory.is_absolute():
            return directory
        agent_card_path = self._resolved_agent_card_path or self._resolve_agent_card_path()
        return agent_card_path.parent / directory

    def _custom_endpoint_metadata(self) -> List[Dict[str, Any]]:
        """Return custom endpoint metadata in registration order."""
        return [route.metadata.to_dict() for route in self._custom_http_routes] + [
            static.metadata.to_dict() for static in self._custom_static_endpoints
        ]

    def _insert_custom_endpoint_metadata(self) -> None:
        """Merge registered endpoint metadata into the raw agent card."""
        if self.agent_card_dict is None:
            return
        metadata = self._custom_endpoint_metadata()
        if not metadata:
            return

        existing = self.agent_card_dict.get("endpoints", [])
        if existing in (None, ""):
            existing = []
        if not isinstance(existing, list):
            raise ValueError("agent_card.json field 'endpoints' must be a list")

        seen_ids = {str(item.get("id")) for item in existing if isinstance(item, dict)}
        merged = list(existing)
        for endpoint_metadata in metadata:
            endpoint_id = str(endpoint_metadata.get("id") or "")
            if endpoint_id in seen_ids:
                raise ValueError(f"duplicate custom endpoint id in agent card: {endpoint_id}")
            seen_ids.add(endpoint_id)
            merged.append(endpoint_metadata)
        self.agent_card_dict["endpoints"] = merged

    def _apply_custom_endpoints(self, app) -> None:
        """Install custom route and static endpoint registrations on the Starlette app."""
        for route in self._custom_http_routes:
            app.add_route(
                route.path,
                route.endpoint,
                methods=route.methods,
                name=route.name,
            )

        for static in self._custom_static_endpoints:
            directory = self._resolve_custom_static_directory(static.directory)
            app.mount(
                static.path,
                StaticFiles(
                    directory=str(directory),
                    html=static.html,
                    check_dir=static.check_dir,
                ),
                name=static.name or static.metadata.id,
            )

        self._insert_custom_endpoint_metadata()

    @staticmethod
    def _agent_card_payload_with_extensions(
        source_card: Dict[str, Any],
        agent_card: AgentCard,
    ) -> Dict[str, Any]:
        """Return an A2A-valid payload while preserving Prometheus card extensions."""
        normalized_card = MessageToDict(agent_card)
        payload = {**source_card, **normalized_card}

        source_skills = source_card.get("skills", [])
        normalized_skills = normalized_card.get("skills", [])
        if isinstance(source_skills, list) and isinstance(normalized_skills, list):
            merged_skills: List[Dict[str, Any]] = []
            for index, normalized_skill in enumerate(normalized_skills):
                source_skill = source_skills[index] if index < len(source_skills) else {}
                if isinstance(source_skill, dict) and isinstance(normalized_skill, dict):
                    merged_skills.append({**source_skill, **normalized_skill})
                elif isinstance(normalized_skill, dict):
                    merged_skills.append(normalized_skill)
            payload["skills"] = merged_skills

        return payload

    def _resolve_agent_card_path(self) -> Path:
        """Resolve the configured agent-card path using the existing script-relative rule."""
        agent_card_path = Path(self.agent_card_path)

        if not agent_card_path.is_absolute():
            import __main__

            if hasattr(__main__, "__file__"):
                agent_card_path = Path(__main__.__file__).parent / agent_card_path

        return agent_card_path

    @staticmethod
    def _workflow_directory(agent_card_path: Path) -> Path:
        """Return the workflow directory for an agent card.

        `AGENT_WORKFLOWS` may be absolute or relative. Relative paths are resolved
        next to the resolved agent card so packaged agents can keep
        `agent_card.json` and `workflows/` together.
        """
        raw_path = (os.getenv("AGENT_WORKFLOWS") or "workflows").strip()
        workflows_dir = Path(raw_path).expanduser()
        if not workflows_dir.is_absolute():
            workflows_dir = agent_card_path.parent / workflows_dir
        return workflows_dir

    @staticmethod
    def _workflow_definitions_from_payload(payload: Any, source_path: Path) -> List[Dict[str, Any]]:
        """Normalize one workflow file payload into workflow definition objects."""
        if payload is None:
            return []

        if isinstance(payload, dict):
            workflows = payload.get("workflows")
            if isinstance(workflows, list) and "id" not in payload:
                items = workflows
            else:
                items = [payload]
        elif isinstance(payload, list):
            items = payload
        else:
            raise ValueError(f"{source_path}: workflow file must contain an object or list")

        definitions: List[Dict[str, Any]] = []
        for index, item in enumerate(items):
            if not isinstance(item, dict):
                raise ValueError(f"{source_path}: workflow entry {index} must be an object")
            definitions.append(item)
        return definitions

    @classmethod
    def _load_workflow_file(cls, path: Path) -> List[Dict[str, Any]]:
        """Load workflow definitions from one JSON/YAML file."""
        text = path.read_text(encoding="utf-8")
        if path.suffix.lower() == ".json":
            payload = json.loads(text)
        else:
            payload = yaml.safe_load(text)
        return cls._workflow_definitions_from_payload(payload, path)

    @classmethod
    def _load_workflows_from_directory(cls, workflows_dir: Path) -> List[Dict[str, Any]]:
        """Load all workflow definitions from a directory, if it exists."""
        if not workflows_dir.exists():
            logger.debug("Agent workflow directory not found: %s", workflows_dir)
            return []
        if not workflows_dir.is_dir():
            raise ValueError(f"AGENT_WORKFLOWS must point to a directory: {workflows_dir}")

        workflows: List[Dict[str, Any]] = []
        workflow_files = sorted(
            path
            for path in workflows_dir.iterdir()
            if path.is_file() and path.suffix.lower() in _WORKFLOW_FILE_SUFFIXES
        )
        for path in workflow_files:
            workflows.extend(cls._load_workflow_file(path))
        return workflows

    def _insert_workflows_from_directory(
        self,
        agent_card_dict: Dict[str, Any],
        agent_card_path: Path,
    ) -> None:
        """Merge workflow files into the raw agent-card payload."""
        workflows_dir = self._workflow_directory(agent_card_path)
        loaded_workflows = self._load_workflows_from_directory(workflows_dir)
        if not loaded_workflows:
            return

        card_workflows = agent_card_dict.get("workflows", [])
        if card_workflows in (None, ""):
            card_workflows = []
        if not isinstance(card_workflows, list):
            raise ValueError("agent_card.json field 'workflows' must be a list")

        agent_card_dict["workflows"] = [*card_workflows, *loaded_workflows]
        logger.info(
            "Loaded %d workflow definition(s) from %s",
            len(loaded_workflows),
            workflows_dir,
        )

    def _agent_state_client(self) -> AgentStateClient:
        base_url = self.registry_url()
        if not base_url:
            raise AgentStateError("REGISTRY_URL is not set")
        # The registry key the backend knows this agent by (see register_with_registry).
        agent_key = (
            AgentRegistryClient.agent_name(self.agent_card)
            if self.agent_card is not None
            else self._producer_agent_id
        )
        return AgentStateClient.from_env(base_url, agent_name=agent_key)

    @staticmethod
    def _state_user_token() -> str:
        identity = get_current_identity()
        if identity is None or not identity.raw_token:
            raise AgentStateError("no verified user identity for this turn")
        return identity.raw_token

    def _state_versions(self) -> Dict[str, Optional[int]]:
        versions = self._context_state_versions.get()
        if versions is None:
            versions = {}
            self._context_state_versions.set(versions)
        return versions

    async def load_context_state(self, context_id: str) -> Dict[str, Any]:
        """Load this agent's state for one conversation (A2A ``contextId``); ``{}`` if none.

        Stored by the backend (``/v1/agent-state/conversations/{id}``), private to this
        agent and the turn's user, kept 24 h after the last save. Raises
        :class:`AgentStateError` when the backend can't be reached or refuses.
        """
        context_id = str(context_id or "")
        stored = await self._agent_state_client().load(
            "conversation", conversation_id=context_id, user_token=self._state_user_token()
        )
        self._state_versions()[context_id] = None if stored is None else stored.version
        return {} if stored is None else dict(stored.state)

    async def save_context_state(self, context_id: str, state: Dict[str, Any]) -> None:
        """Persist this agent's state for one conversation (A2A ``contextId``).

        Replaces the version this request loaded. Raises
        :class:`~prometheus_api.agent.agent_state.AgentStateConflict` if another
        request saved in between (or the state expired or was deleted since the
        load), so a concurrent write is never silently lost. The stale version is kept after a conflict, so call
        :meth:`load_context_state` again before retrying. Without a load in this
        request, the save reads the current version and replaces that; it can
        still raise ``AgentStateConflict`` if another save lands in between.
        """
        context_id = str(context_id or "")
        client = self._agent_state_client()
        token = self._state_user_token()
        versions = self._state_versions()
        if context_id in versions:
            version = versions[context_id]
        else:
            current = await client.load(
                "conversation", conversation_id=context_id, user_token=token
            )
            version = None if current is None else current.version
        versions[context_id] = await client.save(
            "conversation",
            dict(state or {}),
            version=version,
            conversation_id=context_id,
            user_token=token,
        )

    @staticmethod
    def get_input_sources(context: RequestContext) -> Dict[str, str]:
        """Who supplied each parameter, from the ``inputSources`` message metadata.

        Values are ``"model"`` (the orchestrator's tool call), ``"user"`` (a form
        answer, e.g. to this agent's INPUT_REQUIRED) or ``"context"`` (filled from
        the conversation). Every input itself arrives in ``params``; this only says
        where it came from. Returns ``{}`` when the caller sent no sources.
        """
        message = getattr(context, "message", None)
        if message is None:
            return {}
        sources = MessageToDict(message.metadata).get("inputSources")
        if not isinstance(sources, dict):
            return {}
        return {str(name): str(source) for name, source in sources.items()}

    def llm_client(self, context: RequestContext, **kwargs: Any) -> Any:
        """Create an AsyncLLMClient that inherits this agent's name for tracing.

        Credentials come from ``config`` or the environment, never from the A2A
        request.
        """
        from ..llm_client import AsyncLLMClient

        return AsyncLLMClient(app_name=self.agent_name, **kwargs)

    @staticmethod
    def pending_hint(
        pending_subagent_requests: Optional[Any],
        default: str = "I need some additional information to proceed:",
    ) -> str:
        """Extract the user-facing hint from a pending INPUT_REQUIRED request.

        Accepts either a single pending-request dict or a list of them.
        Returns the hint from the first entry that has one, or the default.
        """
        if not pending_subagent_requests:
            return default
        entries = (
            pending_subagent_requests
            if isinstance(pending_subagent_requests, list)
            else [pending_subagent_requests]
        )
        for entry in entries:
            hint = (entry or {}).get("hint")
            if hint:
                return str(hint)
        return default

    async def send_input_required(
        self,
        context: RequestContext,
        event_queue: EventQueue,
        *,
        missing_inputs: List[MissingInput],
        hint: str,
        metadata: Optional[Dict[str, Any]] = None,
    ) -> None:
        """Emit a canonical final INPUT_REQUIRED status message."""
        payload = build_input_required_payload(missing_inputs, hint=hint)
        task_id = context_task_id(context)
        context_id = event_context_id(context)
        await event_queue.enqueue_event(
            TaskStatusUpdateEvent(
                task_id=task_id,
                context_id=context_id,
                status=TaskStatus(
                    state=TaskState.TASK_STATE_INPUT_REQUIRED,
                    message=Message(
                        message_id=str(uuid.uuid4()),
                        role=Role.ROLE_AGENT,
                        parts=[
                            Part(
                                data=ParseDict(payload, Value()),
                                metadata={"mime_type": "application/json"},
                            )
                        ],
                        context_id=context_id,
                        task_id=task_id,
                    ),
                ),
                metadata=metadata,
            )
        )

    @staticmethod
    def _context_conversation_id(context: RequestContext) -> str:
        """Return the effective conversation scope key for registry operations."""
        return event_context_id(context)

    @property
    def _producer_agent_id(self) -> str:
        """Stable producer identifier for emitted artifacts and registry entries."""
        return _normalize_producer_agent_id(self.agent_name)

    def register_artifact_reference(
        self,
        context: RequestContext,
        reference: ArtifactReference,
    ) -> ArtifactReference:
        """Persist an artifact reference under the current conversation scope.

        Used by producer helpers and auto-registration in `send_json_artifact`.
        """
        if not reference.conversation_id:
            reference.conversation_id = self._context_conversation_id(context)
        if not reference.producer_agent_id:
            reference.producer_agent_id = self._producer_agent_id
        return self.artifact_registry.register(reference)

    async def _emit_text_artifact(
        self,
        context: RequestContext,
        event_queue: EventQueue,
        *,
        text: str,
        name: str,
        artifact_id: str,
        append: bool = False,
        last_chunk: Optional[bool] = None,
        metadata: Optional[Dict[str, Any]] = None,
    ) -> None:
        """Emit a text artifact from public helper methods."""
        task_id = context_task_id(context)
        context_id = event_context_id(context)
        await event_queue.enqueue_event(
            TaskArtifactUpdateEvent(
                task_id=task_id,
                context_id=context_id,
                artifact=Artifact(
                    artifact_id=artifact_id,
                    name=name,
                    metadata=_build_artifact_metadata(
                        context=context,
                        agent_name=self.agent_name,
                    ),
                    parts=[Part(text=text, metadata={"mime_type": "text/plain"})],
                ),
                append=append,
                last_chunk=last_chunk,
                metadata=metadata,
            )
        )

    async def _emit_file_artifact(
        self,
        context: RequestContext,
        event_queue: EventQueue,
        *,
        uri: str,
        name: str,
        mime_type: Optional[str],
        artifact_id: str,
        description: Optional[str] = None,
        append: bool = False,
        last_chunk: Optional[bool] = None,
        metadata: Optional[Dict[str, Any]] = None,
    ) -> None:
        """Emit a URI-backed file artifact from public helper methods."""
        task_id = context_task_id(context)
        context_id = event_context_id(context)
        await event_queue.enqueue_event(
            TaskArtifactUpdateEvent(
                task_id=task_id,
                context_id=context_id,
                artifact=Artifact(
                    artifact_id=artifact_id,
                    name=name,
                    description=description,
                    metadata=_build_artifact_metadata(
                        context=context,
                        agent_name=self.agent_name,
                    ),
                    parts=[
                        Part(
                            url=uri,
                            media_type=mime_type or "",
                            filename=name,
                            metadata=metadata,
                        )
                    ],
                ),
                append=append,
                last_chunk=last_chunk,
                metadata=metadata,
            )
        )

    def list_artifact_references(
        self,
        conversation_id: str,
        limit: Optional[int] = None,
    ) -> List[ArtifactReference]:
        """List known references for one conversation (newest-first)."""
        return self.artifact_registry.list(conversation_id, limit=limit)

    def resolve_artifact_reference(
        self,
        conversation_id: str,
        artifact_id: str,
    ) -> Optional[ArtifactReference]:
        """Resolve one artifact reference by canonical ID."""
        return self.artifact_registry.resolve_by_id(conversation_id, artifact_id)

    def resolve_artifact_by_name(
        self,
        conversation_id: str,
        name_or_alias: str,
    ) -> Optional[ArtifactReference]:
        """Resolve one artifact reference by user-facing name/alias."""
        return self.artifact_registry.resolve_by_name(conversation_id, name_or_alias)

    async def get_artifact_file_path(
        self,
        artifact_id: str,
        *,
        context: Optional[RequestContext] = None,
        conversation_id: Optional[str] = None,
        artifacts: Optional[Sequence[Mapping[str, Any]]] = None,
        cache_dir: Optional[Path] = None,
        allowed_file_roots: Optional[Sequence[Path | str]] = None,
        force_download: bool = False,
    ) -> Path:
        """Resolve an artifact ID to a reachable local file path.

        Delegates to :class:`ArtifactResolver`; see its docs for cache layout,
        local-file validation, and inline materialization semantics.
        """
        resolved_conversation_id = str(
            conversation_id
            or (self._context_conversation_id(context) if context is not None else "")
        ).strip()
        if not resolved_conversation_id:
            raise ValueError("conversation_id or context is required")

        reference = self.artifact_resolver.require_reference(
            artifact_id, conversation_id=resolved_conversation_id, artifacts=artifacts
        )
        path = await self.artifact_resolver.get_reference_file_path(
            reference,
            cache_dir=cache_dir,
            allowed_file_roots=allowed_file_roots,
            force_download=force_download,
        )
        await self._link_input_artifact(reference)
        return path

    async def _link_input_artifact(self, reference: ArtifactReference) -> None:
        """Link a fetched DeepLynx artifact ``input_to`` the active execution record.

        Each item is linked at most once per execution. Artifacts without a
        DeepLynx item (inline or local files) are skipped, and so are items in a
        different DeepLynx project than the execution record. Failures are logged and
        never fail the fetch.
        """
        record_id = self.execution_record_id
        linked = self._linked_input_items.get()
        record_project = self._execution_record_project.get()
        if record_id is None or linked is None or record_project is None:
            return
        artifact_id = reference.artifact_id
        try:
            item_ref = parse_item_uri(reference.uri)
            if item_ref is None:
                return
            org_id, project_id, item_id = item_ref
            if item_id in linked:
                return
            if (org_id, project_id) != record_project:
                logger.warning(
                    "Not linking artifact %s %s execution record %s: the artifact is in "
                    "DeepLynx org %s project %s, the record in org %s project %s",
                    artifact_id,
                    INPUT_TO_RELATIONSHIP,
                    record_id,
                    org_id,
                    project_id,
                    *record_project,
                )
                return
            credential = await self.get_credential("deeplynx")
            config = ConnectionConfig.from_credential(credential)
            async with AsyncStorageClient(config) as client:
                try:
                    await client.relationships.create(
                        RelationshipCreate(
                            from_item_id=item_id,
                            to_item_id=record_id,
                            relationship_type=INPUT_TO_RELATIONSHIP,
                        )
                    )
                except StorageClientError:
                    # DeepLynx allows one edge per ordered pair. A resumed task, or two
                    # fetches racing in one run, finds the edge already there: that is
                    # linked, not failed.
                    if await client.relationships.find_edge(item_id, record_id) is None:
                        raise
            linked.add(item_id)
        except Exception:
            logger.warning(
                "Failed to link artifact %s %s execution record %s",
                artifact_id,
                INPUT_TO_RELATIONSHIP,
                record_id,
                exc_info=True,
            )

    def load_agent_card(self) -> AgentCard:
        """
        Load the agent card from JSON file and update URL from environment.

        Returns:
            AgentCard object with runtime URL

        Raises:
            FileNotFoundError: If agent_card.json doesn't exist
            json.JSONDecodeError: If agent_card.json is invalid
        """
        agent_card_path = self._resolve_agent_card_path()
        self._resolved_agent_card_path = agent_card_path

        try:
            with open(agent_card_path, "r") as f:
                agent_card_dict = json.load(f)
        except FileNotFoundError:
            logger.error(f"agent_card.json not found at {agent_card_path}")
            raise
        except json.JSONDecodeError as e:
            logger.error(f"Invalid JSON in agent_card.json: {e}")
            raise

        # EXTERNAL_AGENT_URL, if set, is the full URL the registry uses to reach
        # this agent (use when the agent is port-mapped or on a different host).
        # Otherwise derive from the container hostname (Docker sets this to the
        # service name automatically) and AGENT_PORT.
        import socket

        port = os.getenv("AGENT_PORT", "8000")
        runtime_url = os.getenv("EXTERNAL_AGENT_URL") or f"http://{socket.gethostname()}:{port}"
        self._insert_workflows_from_directory(agent_card_dict, agent_card_path)

        # Normalize legacy cards into the protocol-v1 interface model. Existing
        # v1 non-JSON-RPC interfaces retain their configured URLs; the JSON-RPC
        # interface follows the runtime URL just as the v0.3 top-level URL did.
        interfaces: List[AgentInterface] = []
        has_jsonrpc = False
        source_interfaces = agent_card_dict.get("supportedInterfaces", [])
        if isinstance(source_interfaces, list):
            for source_interface in source_interfaces:
                if not isinstance(source_interface, dict):
                    continue
                protocol_binding = str(
                    source_interface.get("protocolBinding")
                    or source_interface.get("protocol_binding")
                    or ""
                ).upper()
                interface_url = str(source_interface.get("url") or "").strip()
                if protocol_binding == "JSONRPC":
                    interface_url = runtime_url
                    has_jsonrpc = True
                if not protocol_binding or not interface_url:
                    continue
                interfaces.append(
                    AgentInterface(
                        url=interface_url,
                        protocol_binding=protocol_binding,
                        protocol_version=str(
                            source_interface.get("protocolVersion")
                            or source_interface.get("protocol_version")
                            or "1.0"
                        ),
                        tenant=str(source_interface.get("tenant") or ""),
                    )
                )
        if not has_jsonrpc:
            interfaces.insert(
                0,
                AgentInterface(
                    url=runtime_url,
                    protocol_binding="JSONRPC",
                    protocol_version="1.0",
                ),
            )

        agent_card_dict.pop("url", None)
        agent_card_dict["supportedInterfaces"] = [MessageToDict(item) for item in interfaces]
        agent_card_dict.setdefault("version", "1.0.0")
        agent_card_dict.setdefault("defaultInputModes", ["text"])
        agent_card_dict.setdefault("defaultOutputModes", ["text"])

        capabilities_dict = dict(agent_card_dict.get("capabilities") or {})
        legacy_extended_card = agent_card_dict.pop("supportsAuthenticatedExtendedCard", None)
        if legacy_extended_card is not None:
            capabilities_dict.setdefault("extendedAgentCard", bool(legacy_extended_card))
        agent_card_dict["capabilities"] = capabilities_dict

        # Parse all official v1 fields while ignoring Prometheus extensions such
        # as workflows and tool input schemas retained in the raw card.
        agent_card = cast(
            AgentCard,
            ParseDict(
                agent_card_dict,
                AgentCard(),
                ignore_unknown_fields=True,
            ),
        )

        # Store the raw card for registry registration and HTTP routes. The A2A
        # model supplies required defaults while the source card keeps Prometheus
        # extensions such as workflows and tool input schemas.
        self.agent_card_dict = self._agent_card_payload_with_extensions(agent_card_dict, agent_card)

        logger.info(f"Loaded agent card: {agent_card.name} v{agent_card.version}")
        logger.info(f"Agent URL: {interfaces[0].url}")

        return agent_card

    def _registry_client(self) -> Optional[AgentRegistryClient]:
        """Return a LiteLLM registry client, or None when registration is disabled."""
        registry_url = self.registry_url()
        if not registry_url:
            logger.info("REGISTRY_URL not set - skipping agent registration")
            return None
        return AgentRegistryClient.from_env(registry_url)

    def register_with_registry(
        self,
        agent_card: AgentCard,
        *,
        max_retries: Optional[int] = None,
        initial_delay: float = 2.0,
        max_delay: float = 30.0,
        backoff_factor: float = 2.0,
    ) -> None:
        """
        Register this agent with LiteLLM's A2A gateway.

        Retries with exponential backoff until success or max_retries is
        exhausted. max_retries defaults to REGISTRY_MAX_RETRIES env var (default 10).
        On final failure the agent starts unregistered with a warning logged.
        """
        registry_client = self._registry_client()
        if registry_client is None:
            return
        registry_client.register_with_retries(
            agent_card,
            raw_agent_card=self.agent_card_dict,
            max_retries=max_retries,
            initial_delay=initial_delay,
            max_delay=max_delay,
            backoff_factor=backoff_factor,
        )

    async def register_with_registry_async(
        self,
        agent_card: AgentCard,
        *,
        max_retries: Optional[int] = None,
        initial_delay: float = 2.0,
        max_delay: float = 30.0,
        backoff_factor: float = 2.0,
    ) -> None:
        """
        Register this agent with LiteLLM's A2A gateway without blocking the event loop.

        This is the registration path used by `build_app()`/`run()` during Starlette lifespan
        startup. It keeps the same retry policy as `register_with_registry()`.
        """
        registry_client = self._registry_client()
        if registry_client is None:
            return
        await registry_client.register_with_retries_async(
            agent_card,
            raw_agent_card=self.agent_card_dict,
            max_retries=max_retries,
            initial_delay=initial_delay,
            max_delay=max_delay,
            backoff_factor=backoff_factor,
        )

    @property
    def execution_record_id(self) -> Optional[int]:
        """DeepLynx execution item ID for the active request, if any."""
        value = self._execution_record_id.get()
        return value if isinstance(value, int) else None

    def _get_execution_skill_label(self, params: Dict[str, Any]) -> Optional[str]:
        """Return the invoked skill's display name, ID fallback, or ``None``."""
        raw_skill_id = params.get("skill_id")
        skill_id = str(raw_skill_id).strip() if raw_skill_id is not None else ""
        if not skill_id:
            return None

        for skill in getattr(self.agent_card, "skills", []) or []:
            if str(skill.id) == skill_id:
                skill_name = str(skill.name).strip()
                return skill_name or skill_id
        return skill_id

    @staticmethod
    def _truncate_name_value(value: str, limit: int) -> str:
        """Truncate a quoted name value without breaking its surrounding syntax."""
        if len(value) <= limit:
            return value
        if limit <= 0:
            return ""
        if limit == 1:
            return "…"
        return value[: limit - 1] + "…"

    def _build_execution_record_name(
        self,
        params: Dict[str, Any],
        *,
        user_id: str,
        created_at: str,
    ) -> str:
        """Build a human-readable, skill-oriented execution item name."""
        skill_label = self._get_execution_skill_label(params)
        if skill_label is None:
            fixed_length = len("'' execution by '' at ''") + len(user_id) + len(created_at)
            agent_name = self._truncate_name_value(self.agent_name, 499 - fixed_length)
            return f"'{agent_name}' execution by '{user_id}' at '{created_at}'"

        fixed_length = len("'' executed skill '' by '' at ''") + len(user_id) + len(created_at)
        label_budget = max(0, 499 - fixed_length)
        agent_budget = min(len(self.agent_name), label_budget // 2)
        skill_budget = min(len(skill_label), label_budget - agent_budget)
        agent_budget = min(len(self.agent_name), label_budget - skill_budget)
        agent_name = self._truncate_name_value(self.agent_name, agent_budget)
        skill_name = self._truncate_name_value(skill_label, skill_budget)
        return f"'{agent_name}' executed skill '{skill_name}' by '{user_id}' at '{created_at}'"

    @staticmethod
    async def _find_execution_record(client: Any, original_id: Optional[str]):
        """Return the record whose ``original_id`` matches, or ``None``."""
        if not original_id:
            return None
        # ``items.list`` cannot filter on ``original_id`` (the paginated route ignores unknown
        # parameters, so the SDK rejects them). A resumed task's record is recent, so check
        # the newest records in one request before falling back to a full scan.
        for candidate in await client.search.recent(limit=500):
            if candidate.original_id == original_id:
                return candidate
        async for candidate in client.items.iter_all(page_size=200):
            if candidate.original_id == original_id:
                return candidate
        return None

    @asynccontextmanager
    async def _create_execution_record(
        self,
        params: Dict[str, Any],
        context: RequestContext,
    ) -> AsyncIterator[None]:
        """Create and bind the request's durable DeepLynx execution record."""
        identity = get_current_identity()
        if identity is None:
            raise RuntimeError("Execution records require a verified request identity")

        task_id = context_task_id(context)
        context_id = event_context_id(context)
        created_at = datetime.now(timezone.utc).isoformat()
        producer_id = self._producer_agent_id
        properties = {
            "agent_name": self.agent_name,
            "producer_agent_id": producer_id,
            "authenticated_user_id": identity.user_id,
            "task_id": task_id,
            "context_id": context_id,
            # DeepLynx limits record properties to three container levels. Agent
            # parameters are arbitrary JSON (artifact catalogs alone can exceed
            # that), so redact them while structured and persist the snapshot as
            # JSON text rather than embedding it in the properties tree.
            "parameters_json": json.dumps(
                redact_secrets(params),
                sort_keys=True,
                separators=(",", ":"),
                default=str,
            ),
            "created_at": created_at,
        }
        credential = await self.get_credential("deeplynx")
        config = ConnectionConfig.from_credential(credential)
        execution_name = self._build_execution_record_name(
            params,
            user_id=identity.user_id,
            created_at=created_at,
        )
        item_create = ItemCreate(
            name=execution_name,
            description=f"Execution record for task {task_id}",
            properties=properties,
            class_id=None,
            original_id=f"prometheus-execution:{producer_id}:{task_id}",
        )
        async with AsyncStorageClient(config) as client:
            try:
                item = await client.items.create(item_create)
            except APIError as exc:
                # Answering an INPUT_REQUIRED form resumes the same task, so its
                # record already exists (``original_id`` is unique per task).
                # Reuse it rather than fail the resumed request.
                existing = await self._find_execution_record(client, item_create.original_id)
                if existing is None:
                    raise
                logger.info(
                    "Reusing execution record %s for resumed task %s (%s)",
                    existing.id,
                    task_id,
                    exc.__class__.__name__,
                )
                item = existing

        token = self._execution_record_id.set(item.id)
        linked_token = self._linked_input_items.set(set())
        project_token = self._execution_record_project.set(
            (config.organization_id, config.project_id)
        )
        versions_token = self._context_state_versions.set({})
        try:
            yield
        finally:
            self._context_state_versions.reset(versions_token)
            self._execution_record_project.reset(project_token)
            self._linked_input_items.reset(linked_token)
            self._execution_record_id.reset(token)

    def add_execute_hook(self, hook: ExecuteHook, *, strict: bool = False) -> None:
        """Register author execution middleware, appended after platform-mandated hooks.

        The chain runs in registration order and composes: each rewriting hook
        (``on_request``/``on_event``/``on_result``) sees the previous hook's
        output. ``strict=True`` makes the rewriting points fail the task
        (fail-closed) when the hook raises or times out instead of degrading
        to the value entering the hook; the observing points (``on_error``/
        ``on_task``) never abort the task either way.

        Registration validates the hook's sync/async shape: only ``on_event``
        is sync, and a wrong shape would otherwise be silently ignored or
        fail at call time.
        """
        validate_execute_hook(hook)
        self._execute_hooks.append((hook, strict))

    def create_executor(self) -> PrometheusAgentExecutor:
        """
        Create the agent executor.

        Override this method only when you need to replace the standard
        Prometheus execution lifecycle. Normal agents should override
        `PrometheusAgent._execute()` instead. Note that replacing the
        executor also replaces its middleware seam — execution middleware
        only wraps the standard lifecycle.

        Returns:
            Agent executor instance
        """
        return DelegatingPrometheusAgentExecutor(
            agent_name=self.agent_name,
            execute_fn=self._execute,
            execution_scope=self._create_execution_record,
            execute_hooks=self._execute_hooks,
            execution_record_id_fn=lambda: self.execution_record_id,
            cancel_fn=self.on_cancel,
        )

    async def on_cancel(self, context: RequestContext) -> None:
        """
        Stop work the task started outside this process, such as a submitted HPC job.

        OVERRIDE THIS METHOD when unwinding `_execute()` is not enough. It runs only
        when a caller cancels the task (`CancelTask`), not on a shutdown or a lost
        connection. The canceled status has already been sent, and `_execute()` is
        cancelled too: before, during or after this call. It may also run for a task
        paused at an INPUT_REQUIRED form.

        The request carries no user identity: `get_current_identity()` is ``None``
        here. Find the job by ``context.task_id``. An error, or taking longer than
        ``ON_CANCEL_TIMEOUT_SECONDS``, is logged and changes nothing else.

        Args:
            context: A2A context of the cancel request, with ``task_id``,
                ``context_id`` and the stored ``current_task``
        """

    async def _execute(
        self,
        params: Dict[str, Any],
        context: RequestContext,
        event_queue: EventQueue,
    ) -> Dict[str, Any]:
        """
        Process the analysis request.

        OVERRIDE THIS METHOD to implement your agent's logic.

        Args:
            params: Parameters extracted from the A2A message
            context: A2A request context
            event_queue: Queue for sending progress updates

        Returns:
            Dict containing the analysis results

        Example:
            ```python
            async def _execute(self, params, context, event_queue):
                input_data = params.get("input_data")

                await self.send_status_update(
                    context,
                    event_queue,
                    message="Running analysis.",
                )

                # Your logic here
                result = do_work(input_data)

                return {"status": "success", "result": result}
            ```
        """
        raise NotImplementedError(
            "You must override _execute() in your agent subclass. "
            "This is where your agent's core logic should be implemented."
        )

    # ------------------------------------------------------------------
    # Identity helpers (available to subclass _execute implementations)
    # ------------------------------------------------------------------

    async def get_credential(
        self,
        resource: str,
        scope: Optional[dict] = None,
    ):
        """Fetch a just-in-time credential for the current user and *resource*.

        This is the primary way agent ``_execute`` implementations access
        per-user secrets for third-party systems (DeepLynx, SLURM, etc.).
        Credentials are never cached — call this per-operation.

        Args:
            resource: Logical resource name (e.g. ``"deeplynx"``, ``"slurm"``).
            scope: Optional extra parameters forwarded to the broker
                (e.g. ``{"org_id": "...", "project_id": "..."}``.

        Returns:
            A :class:`~prometheus_api.credentials.Credential` with ``resource``
            and ``value`` fields.  The ``value`` dict structure is
            resource-specific.

        Raises:
            RuntimeError: When called outside an identity scope (no current user).
            CredentialError: On authentication failure or policy denial.
        """
        from prometheus_api.credentials import get_broker, CredentialRequest

        identity = get_current_identity()
        if identity is None:
            raise RuntimeError(
                "get_credential() called outside an identity scope — "
                "no current user_id is available"
            )
        req = CredentialRequest(
            user_id=identity.user_id,
            resource=resource,
            scope=scope or {},
        )
        broker = get_broker()
        return await broker.get_credential(req, user_token=identity.raw_token)

    @staticmethod
    def current_user_id() -> Optional[str]:
        """Return the verified user_id for the current request, or ``None``.

        This delegates to the request-scoped ``ContextVar`` set by
        :meth:`PrometheusAgentExecutor._extract_identity` before ``_execute``
        is called.  Always returns ``None`` outside an active request context.
        """
        identity = get_current_identity()
        return identity.user_id if identity is not None else None

    def identity_metadata(self) -> Dict[str, str]:
        """Return A2A message metadata carrying the current user token.

        Use when building outbound A2A requests to downstream agents::

            metadata = self.identity_metadata()
            # merge into the outbound message.metadata dict

        Returns an empty dict when no identity is bound.
        """
        identity = get_current_identity()
        if identity is None or not identity.raw_token:
            return {}
        return {USER_TOKEN_METADATA_KEY: identity.raw_token}

    async def send_status_update(
        self,
        context: RequestContext,
        event_queue: EventQueue,
        state: TaskState = TaskState.TASK_STATE_WORKING,
        final: bool = False,
        message: Optional[str] = None,
        metadata: Optional[Dict[str, Any]] = None,
    ) -> None:
        """
        Send a task status event.

        This helper is optional and does not change `_execute` signature.
        """
        await emit_status_update(
            context=context,
            event_queue=event_queue,
            state=state,
            final=final,
            message=message,
            metadata=metadata,
        )

    async def declare_long_running(
        self,
        context: RequestContext,
        event_queue: EventQueue,
        *,
        estimate_seconds: Optional[float] = None,
        message: Optional[str] = None,
        metadata: Optional[Dict[str, Any]] = None,
    ) -> None:
        """Declare up front that this skill will run for a long time.

        Emits a non-final ``working`` status tagged ``metadata.background = True``
        so the orchestrator can *proactively* detach the turn — handing control
        back to the user immediately instead of waiting out its soft deadline —
        and deliver the result out-of-band when the work finishes. Call this near
        the start of ``_execute`` for simulation-class skills that you know will
        outlive a normal request.

        The task itself keeps running exactly as before; this only flags it as a
        background candidate. ``estimate_seconds`` (if given) is forwarded in the
        event metadata as a hint for UI/scheduling.
        """
        payload: Dict[str, Any] = {"background": True}
        if estimate_seconds is not None:
            payload["estimate_seconds"] = float(estimate_seconds)
        if metadata:
            payload.update(metadata)
        if message is None:
            if estimate_seconds is not None:
                message = f"Running in the background (estimated ~{int(estimate_seconds)}s)."
            else:
                message = "Running in the background."
        await emit_status_update(
            context=context,
            event_queue=event_queue,
            state=TaskState.TASK_STATE_WORKING,
            final=False,
            message=message,
            metadata=payload,
        )

    async def request_user_approval(
        self,
        context: RequestContext,
        event_queue: EventQueue,
        *,
        message: str,
        timeout_seconds: float = 900.0,
    ) -> bool:
        """Ask the user to Accept or Decline, and wait; return ``True`` only on Accept.

        Pauses ``_execute`` in place: the coroutine keeps all its state (open
        sessions, partial results, its place in a loop) while the user decides. The
        request is created in the backend (``POST /v1/interactions``), announced on
        this task's stream as a non-final ``working`` status tagged
        ``metadata.interaction`` (the stream stays open; heartbeats keep it alive),
        and answered out of band -- this method long-polls the backend for the
        answer. The user sees ``message`` (markdown) in a card with **Accept** and
        **Decline**.

        Declined, expired (``timeout_seconds``, default 15 min, capped by the
        backend, by default at 1 h) and cancelled requests all return ``False``. An
        Accept that reaches the backend just before the agent's own timeout still
        returns ``True``. If anything fails once the request exists (the task or
        coroutine is cancelled, the pause event or a poll raises), the backend request
        is cancelled before the error propagates.

        Raises:
            ApprovalUnavailable: the backend could not create the request (no user
                identity for this turn, backend unreachable or wrong at
                ``REGISTRY_URL``, auth failure). The error makes the failure visible,
                so a gated step is never skipped silently.
            RuntimeError: a request is already pending for this task.
        """
        task_id = str(context.task_id or "")
        if task_id in self._approval_tasks:
            raise RuntimeError(f"task {task_id} already has a pending approval request")
        identity = get_current_identity()
        if identity is None or not identity.raw_token:
            raise ApprovalUnavailable("no verified user identity for this turn")
        base_url = self.registry_url()
        if not base_url:
            raise ApprovalUnavailable("REGISTRY_URL is blank")

        # The registry key the backend knows this agent by (see register_with_registry).
        agent_key = (
            AgentRegistryClient.agent_name(self.agent_card)
            if self.agent_card is not None
            else self._producer_agent_id
        )
        client = InteractionsClient.from_env(base_url, agent_name=agent_key)
        request_message = getattr(context, "message", None)
        skill = ""
        if request_message is not None:
            skill = str(MessageToDict(request_message.metadata).get("skillId") or "")
        self._approval_tasks.add(task_id)
        try:
            created = await client.create(
                user_token=identity.raw_token,
                conversation_id=str(context.context_id or ""),
                task_id=task_id,
                skill=skill,
                message=message,
                timeout_seconds=timeout_seconds,
            )
            try:
                await emit_status_update(
                    context=context,
                    event_queue=event_queue,
                    state=TaskState.TASK_STATE_WORKING,
                    final=False,
                    message="Waiting for your approval",
                    metadata={
                        "interaction": {
                            "id": created.id,
                            "kind": "approval",
                            "message": message,
                            "expires_at": created.expires_at,
                        }
                    },
                )
                state = await client.wait_for_answer(
                    created, deadline=time.monotonic() + float(timeout_seconds)
                )
            except BaseException:
                # The backend already showed the card; withdraw it so nobody answers
                # a question nobody waits for.
                await asyncio.shield(client.cancel(created))
                raise
            if state == "expired":
                # Our own bound passed; withdraw the request. An answer that landed
                # first stands, and the backend returns it instead of "cancelled".
                state = await client.cancel(created) or state
            logger.info("Approval %s for task %s: %s", created.id, task_id, state)
            return state == "accepted"
        finally:
            self._approval_tasks.discard(task_id)

    async def run_worker(
        self,
        worker: PrometheusWorker,
        context: RequestContext,
        event_queue: EventQueue,
        *,
        poll_interval: float = 0.5,
    ) -> Dict[str, Any]:
        """Run a :class:`PrometheusWorker` on a worker thread, forwarding the
        events it emits to the A2A event queue from the event loop.

        Use this to run genuinely blocking work (a synchronous SDK, a legacy
        library, a CPU loop) without freezing the loop: the blocking ``run()``
        executes off-loop while this coroutine drains the worker's mailbox and
        enqueues each event, ``await``-ing a short sleep between polls so the
        keepalive heartbeat and streaming keep flowing.

        Returns the worker's ``run()`` result and re-raises any exception it
        raised (so the base executor still emits a ``failed`` status). On
        cancellation (e.g. the caller disconnects) the worker is asked to stop
        cooperatively via ``worker.cancel()`` — threads cannot be force-killed,
        so the worker must check ``self.cancelled``.
        """
        worker._bind(context, self.agent_name)
        task = asyncio.create_task(asyncio.to_thread(worker.run))
        try:
            while not task.done():
                await self._forward_worker_events(worker, event_queue)
                await asyncio.sleep(poll_interval)
            # Flush events emitted between the last poll and completion.
            await self._forward_worker_events(worker, event_queue)
            return await task
        except asyncio.CancelledError:
            worker.cancel()
            # Let the worker observe the flag and exit so we don't leak the
            # thread, then flush whatever it emitted on the way out.
            with suppress(Exception):
                await task
            await self._forward_worker_events(worker, event_queue)
            raise

    async def _forward_worker_events(
        self,
        worker: PrometheusWorker,
        event_queue: EventQueue,
    ) -> None:
        """Drain a worker's mailbox and enqueue each event on the loop."""
        for event in worker.drain():
            await event_queue.enqueue_event(event)

    async def send_json_artifact(
        self,
        context: RequestContext,
        event_queue: EventQueue,
        payload: Any,
        name: str = "result",
        description: Optional[str] = None,
        json_type: Optional[str] = None,
        catalog_artifact: bool = False,
        artifact_id: Optional[str] = None,
        append: bool = False,
        last_chunk: Optional[bool] = None,
        metadata: Optional[Dict[str, Any]] = None,
    ) -> str:
        """
        Send a JSON artifact event.

        Behavior:
        - Emits a native A2A data artifact.
        - Optionally registers inline JSON artifacts in the conversation catalog
          when `catalog_artifact=True`.

        Returns:
            The artifact_id used for this event (useful for chunked appends).
        """
        artifact_id = artifact_id or str(uuid.uuid4())

        if catalog_artifact:
            registered = self.register_artifact_reference(
                context,
                ArtifactReference(
                    artifact_id=artifact_id,
                    conversation_id=self._context_conversation_id(context),
                    name=name,
                    description=description or "",
                    mime_type="application/json",
                    json_type=json_type,
                    json_body=payload,
                    producer_agent_id=self._producer_agent_id,
                    metadata=dict(metadata or {}),
                ),
            )
            artifact_id = registered.artifact_id

        event, artifact_id = build_data_artifact_event(
            context=context,
            agent_name=self.agent_name,
            payload=payload,
            name=name,
            description=description,
            json_type=json_type,
            artifact_id=artifact_id,
            append=append,
            last_chunk=last_chunk,
            metadata=metadata,
        )
        await event_queue.enqueue_event(event)
        return artifact_id

    async def send_artifact_reference(
        self,
        context: RequestContext,
        event_queue: EventQueue,
        *,
        name: str,
        description: str,
        uri: str,
        mime_type: Optional[str] = None,
        size_bytes: Optional[int] = None,
        artifact_id: Optional[str] = None,
        tags: Optional[List[str]] = None,
        metadata: Optional[Dict[str, Any]] = None,
    ) -> ArtifactReference:
        """Register and emit a URI-backed artifact using a native A2A file part."""
        reference = ArtifactReference(
            artifact_id=artifact_id or str(uuid.uuid4()),
            conversation_id=self._context_conversation_id(context),
            name=name,
            description=description,
            uri=uri,
            mime_type=mime_type,
            size_bytes=size_bytes,
            producer_agent_id=self._producer_agent_id,
            tags=list(tags or []),
            metadata=dict(metadata or {}),
        )
        registered = self.register_artifact_reference(context, reference)
        await self._emit_file_artifact(
            context=context,
            event_queue=event_queue,
            name=name,
            uri=uri,
            mime_type=mime_type,
            artifact_id=registered.artifact_id,
            description=description,
            metadata=metadata,
        )
        return registered

    async def send_deeplynx_artifact(
        self,
        context: RequestContext,
        event_queue: EventQueue,
        *,
        file_path: Path,
        name: str,
        description: str,
        storage_config: ConnectionConfig,
        mime_type: Optional[str] = None,
        json_type: Optional[str] = None,
        artifact_id: Optional[str] = None,
        tags: Optional[List[str]] = None,
        metadata: Optional[Dict[str, Any]] = None,
    ) -> ArtifactReference:
        """Upload a local file to DeepLynx and emit a deeplynx:// artifact reference.

        Uploads the file, then creates a DeepLynx item whose ``properties`` carry
        the artifact metadata (``mime_type``, ``json_type``, ``file_id``, and any
        extra ``metadata`` keys).  The resulting URI encodes the item so downstream
        consumers can retrieve both metadata and the raw file via the storage client.

        URI format::

            deeplynx://organizations/{org_id}/projects/{proj_id}/items/{item_id}

        Args:
            file_path: Local path of the file to upload.
            name: Human-readable artifact name.
            description: Human-readable artifact description.
            storage_config: DeepLynx ``ConnectionConfig`` (org, project, credentials).
            mime_type: MIME type of the file.  Defaults to ``application/octet-stream``.
            json_type: Optional semantic type identifier stored in item properties
                (e.g. ``"prometheus.my_agent.result.v1"``).
            artifact_id: Explicit artifact ID; auto-generated when omitted.
            tags: Tag names applied to the DeepLynx item and the local artifact catalog.
            metadata: Extra key/value pairs merged into the item ``properties`` and
                the ``ArtifactReference.metadata``.

        Returns:
            The registered ``ArtifactReference`` with ``uri`` set to the
            ``deeplynx://`` address and ``metadata`` containing
            ``deeplynx_item_id`` and ``deeplynx_file_id`` for quick resolution.
        """
        resolved_mime = mime_type or "application/octet-stream"

        async with AsyncStorageClient(storage_config) as client:
            file_meta = await client.files.upload(
                file_path,
                name=name,
                description=description,
            )

            # File upload creates a record in DeepLynx; update its properties to
            # carry artifact metadata rather than creating a separate item record.
            existing = await client.items.get(file_meta.id)
            merged_properties: Dict[str, Any] = dict(existing.properties or {})
            merged_properties.update(
                {
                    "mime_type": resolved_mime,
                    "file_id": file_meta.id,
                }
            )
            if json_type:
                merged_properties["json_type"] = json_type
            if file_meta.uri:
                merged_properties["file_uri"] = file_meta.uri
            if metadata:
                merged_properties.update(metadata)

            await client.items.update(
                file_meta.id,
                ItemUpdate(
                    name=name,
                    description=description,
                    properties=merged_properties,
                    class_id=existing.class_id,
                    original_id=existing.original_id,
                ),
            )
            if tags:
                await client.items.add_tags(file_meta.id, list(tags))

            await self._link_generated_artifact(
                client, item_id=file_meta.id, storage_config=storage_config
            )

        uri = item_uri(storage_config.organization_id, storage_config.project_id, file_meta.id)
        return await self.send_artifact_reference(
            context=context,
            event_queue=event_queue,
            name=name,
            description=description,
            uri=uri,
            mime_type=resolved_mime,
            size_bytes=file_meta.size,
            artifact_id=artifact_id,
            tags=tags,
            metadata={
                **(metadata or {}),
                "deeplynx_item_id": file_meta.id,
                "deeplynx_file_id": file_meta.id,
            },
        )

    async def _link_generated_artifact(
        self,
        client: AsyncStorageClient,
        *,
        item_id: int,
        storage_config: ConnectionConfig,
    ) -> None:
        """Link the active execution record ``generated`` an uploaded DeepLynx item.

        Skipped outside an execution, and when the upload went to a different DeepLynx
        project than the execution record. Failures are logged and never fail the emit.
        """
        record_id = self.execution_record_id
        record_project = self._execution_record_project.get()
        if record_id is None or record_project is None:
            return
        artifact_project = (storage_config.organization_id, storage_config.project_id)
        if artifact_project != record_project:
            logger.warning(
                "Not linking execution record %s %s artifact item %s: the record is in "
                "DeepLynx org %s project %s, the artifact in org %s project %s",
                record_id,
                GENERATED_RELATIONSHIP,
                item_id,
                *record_project,
                *artifact_project,
            )
            return
        try:
            await client.relationships.create(
                RelationshipCreate(
                    from_item_id=record_id,
                    to_item_id=item_id,
                    relationship_type=GENERATED_RELATIONSHIP,
                )
            )
        except Exception:
            logger.warning(
                "Failed to link execution record %s %s artifact item %s",
                record_id,
                GENERATED_RELATIONSHIP,
                item_id,
                exc_info=True,
            )

    async def send_text_artifact(
        self,
        context: RequestContext,
        event_queue: EventQueue,
        text: str,
        name: str = "result",
        artifact_id: Optional[str] = None,
        append: bool = False,
        last_chunk: Optional[bool] = None,
        metadata: Optional[Dict[str, Any]] = None,
    ) -> str:
        """
        Send a text artifact event.

        Returns:
            The artifact_id used for this event (useful for chunked appends).
        """
        artifact_id = artifact_id or str(uuid.uuid4())
        await self._emit_text_artifact(
            context=context,
            event_queue=event_queue,
            text=text,
            name=name,
            artifact_id=artifact_id,
            append=append,
            last_chunk=last_chunk,
            metadata=metadata,
        )
        return artifact_id

    async def send_conversation_message(
        self,
        context: RequestContext,
        event_queue: EventQueue,
        message: str,
        metadata: Optional[Dict[str, Any]] = None,
    ) -> str:
        """Emit a durable conversation-visible message payload.

        Use this for user-facing messages that should appear in chat history.
        This is distinct from transient status updates intended for progress UI.
        """
        payload = {"message": str(message)}
        meta = {"kind": "conversation_message", **dict(metadata or {})}
        return await self.send_json_artifact(
            context=context,
            event_queue=event_queue,
            payload=payload,
            name="conversation_message",
            metadata=meta,
        )

    def configure_app(self, app) -> None:
        """
        Optional hook to register additional routes or middleware on the Starlette app.

        Override in subclasses that need custom HTTP endpoints beyond A2A + /healthz + /api/chat.
        Override `lifespan()` for startup/shutdown behavior.
        """
        return

    @asynccontextmanager
    async def lifespan(self, app) -> AsyncIterator[None]:
        """
        Optional Starlette lifespan hook for startup/shutdown work.

        Override in subclasses that need app lifecycle management under
        Starlette 1.x-compatible lifespan semantics.
        """
        yield

    @staticmethod
    def _log_background_registration_result(task: asyncio.Task[None]) -> None:
        """Log unexpected background registration task failures."""
        if task.cancelled():
            return
        try:
            task.result()
        except Exception:
            logger.exception("Background registry registration task failed unexpectedly")

    @staticmethod
    def _validate_deeplynx_configuration() -> None:
        """Fail startup when required DeepLynx environment values are invalid."""
        broker = os.getenv("CREDENTIAL_BROKER", "env").strip().lower()
        if broker not in ("env", ""):
            raise RuntimeError(f"Credential broker '{broker}' not implemented")

        jwt_token = os.getenv("DEEPLYNX_JWT_TOKEN", "").strip()
        key = os.getenv("DEEPLYNX_KEY", "").strip()
        secret = os.getenv("DEEPLYNX_SECRET", "").strip()
        if jwt_token and (key or secret):
            raise RuntimeError(
                "Invalid required DeepLynx configuration: set DEEPLYNX_JWT_TOKEN or "
                "DEEPLYNX_KEY + DEEPLYNX_SECRET, not both"
            )
        if not jwt_token and not (key and secret):
            raise RuntimeError(
                "Invalid required DeepLynx configuration: set DEEPLYNX_JWT_TOKEN or "
                "DEEPLYNX_KEY + DEEPLYNX_SECRET"
            )

        missing = [
            name
            for name in ("DEEPLYNX_ORG_ID", "DEEPLYNX_PROJECT_ID")
            if not os.getenv(name, "").strip()
        ]
        if missing:
            raise RuntimeError(
                "Invalid required DeepLynx configuration: missing " + ", ".join(missing)
            )

    @asynccontextmanager
    async def _application_lifespan(
        self,
        app,
        agent_card: AgentCard,
        *,
        register_on_startup: bool,
    ) -> AsyncIterator[None]:
        """Validate required storage config, run subclass lifespan, and register."""
        self._validate_deeplynx_configuration()
        registration_task: Optional[asyncio.Task[None]] = None
        async with self.lifespan(app):
            if register_on_startup:
                registration_task = asyncio.create_task(
                    self.register_with_registry_async(agent_card),
                    name=f"{self.agent_name}-registry-registration",
                )
                registration_task.add_done_callback(self._log_background_registration_result)
                with suppress(Exception):
                    app.state.registry_registration_task = registration_task

            try:
                yield
            finally:
                if registration_task and not registration_task.done():
                    registration_task.cancel()
                    with suppress(asyncio.CancelledError):
                        await registration_task

    @staticmethod
    def _agent_secret_required() -> bool:
        return os.getenv("AGENT_SECRET_REQUIRED", "true").lower() in ["true", "1", "yes"]

    def _configure_auth(self, app) -> None:
        """Attach bearer-token authentication or fail fast for unsafe required config."""
        agent_secret = os.getenv("AGENT_SECRET")
        agent_secret_required = self._agent_secret_required()

        if not agent_secret_required:
            logger.warning("Bearer token authentication disabled (AGENT_SECRET_REQUIRED=false)")
            return

        if not agent_secret:
            raise RuntimeError("AGENT_SECRET_REQUIRED=true but AGENT_SECRET is not set")

        app.add_middleware(
            BearerTokenMiddleware,
            secret=agent_secret,
            required=True,
        )
        logger.info("Bearer token authentication enabled")

    def build_app(
        self,
        *,
        register_on_startup: bool = True,
        max_content_length: Optional[int] = 10 * 1024 * 1024,
    ):
        """
        Build the Starlette app for this agent.

        This method:
        1. Loads the agent card
        2. Creates the executor
        3. Sets up the HTTP server with A2A protocol
        4. Adds Bearer token authentication
        5. Starts registry registration during app lifespan

        Args:
            register_on_startup: Whether to start background LiteLLM registry registration
                when the app lifespan starts.
            max_content_length: Maximum A2A request-body size in bytes. Set to
                ``None`` to disable the default 10 MiB limit.
        """
        logger.info(f"Starting {self.agent_name}")

        # Load agent card
        agent_card = self.load_agent_card()
        self.agent_card = agent_card

        # Create executor
        executor = self.create_executor()
        self.executor = executor

        # Create request handler. Tasks are persisted in Redis by default so
        # background / long-running tasks survive an agent restart and can be
        # re-attached to. RedisTaskStore degrades to an in-process dict when
        # Redis is unavailable; set PROMETHEUS_TASK_STORE=memory to force the
        # SDK's volatile in-memory store. See docs/dev-docs/background-tasks.md.
        task_store_kind = os.getenv("PROMETHEUS_TASK_STORE", "redis").strip().lower()
        if task_store_kind == "memory":
            task_store: Any = InMemoryTaskStore()
            logger.info("Using in-memory task store (PROMETHEUS_TASK_STORE=memory)")
        else:
            task_store = RedisTaskStore()
            logger.info("Using Redis-backed task store")
        request_handler = DefaultRequestHandler(
            agent_executor=executor,
            task_store=task_store,
            agent_card=agent_card,
        )

        jsonrpc_interface = next(
            (
                interface
                for interface in agent_card.supported_interfaces
                if interface.protocol_binding.upper() == "JSONRPC"
            ),
            agent_card.supported_interfaces[0],
        )
        rpc_url = urlparse(jsonrpc_interface.url).path or "/"
        if not rpc_url.startswith("/"):
            rpc_url = f"/{rpc_url}"

        @asynccontextmanager
        async def app_lifespan(app) -> AsyncIterator[None]:
            async with self._application_lifespan(
                app,
                agent_card,
                register_on_startup=register_on_startup,
            ):
                yield

        routes = [
            *create_agent_card_routes(agent_card),
            *create_jsonrpc_routes(request_handler, rpc_url=rpc_url),
        ]
        app = Starlette(routes=routes, lifespan=app_lifespan)

        # add health endpoint; /healthz matches the platform's other services
        app.add_route(
            HEALTH_PATH,
            lambda request: JSONResponse(
                {
                    "ok": True,
                    "status": "healthy",
                    "timestamp": datetime.utcnow().isoformat(),
                }
            ),
            methods=["GET"],
        )

        add_debug_chat_route(app, agent=self, executor=executor)

        async def api_agent_card(request):
            """Return the raw agent card with Prometheus-specific skill metadata."""
            return JSONResponse(self.get_raw_agent_card())

        async def legacy_agent_card(request):
            """Serve the canonical v1 card at the former discovery path."""
            return JSONResponse(MessageToDict(agent_card))

        async def jwks_endpoint(request):
            """Serve the platform's public key(s) as a JSON Web Key Set.

            Third-party agents fetch this endpoint to obtain the RSA public key
            for verifying platform-minted user tokens.  Returns an empty keyset
            when no key is configured.

            This endpoint is intentionally unauthenticated — it is public
            metadata, like the agent card.  Fingerprint the keys you receive
            before trusting them in production; the JWKS URL itself should be
            served over TLS.
            """
            from .identity import get_jwks_document

            return JSONResponse(get_jwks_document())

        app.router.routes.insert(
            0,
            Route("/.well-known/jwks.json", jwks_endpoint, methods=["GET"]),
        )
        app.router.routes.insert(
            0,
            Route("/.well-known/agent.json", legacy_agent_card, methods=["GET"]),
        )
        app.router.routes.insert(0, Route("/api/agent-card", api_agent_card, methods=["GET"]))

        async def api_list_artifacts(request):
            """List metadata references available to a conversation/session."""
            conversation_id = str(request.path_params.get("conversation_id") or "")
            refs = [ref.to_dict() for ref in self.list_artifact_references(conversation_id)]
            return JSONResponse(
                {
                    "ok": True,
                    "conversation_id": conversation_id,
                    "count": len(refs),
                    "artifacts": refs,
                }
            )

        app.add_route("/api/artifacts/{conversation_id}", api_list_artifacts, methods=["GET"])

        # Optional subclass hook for custom routes/endpoints.
        self.configure_app(app)
        self._apply_custom_endpoints(app)

        if max_content_length is not None:
            app.add_middleware(
                A2AContentSizeLimitMiddleware,
                max_content_length=max_content_length,
            )
        self._configure_auth(app)

        return app

    def run(self, host: str = "0.0.0.0", port: Optional[int] = None):
        """
        Start the agent HTTP server.

        Args:
            host: Host to bind to (default: 0.0.0.0)
            port: Port to listen on (default: from AGENT_PORT env var or 8000)
        """
        app = self.build_app(register_on_startup=True)

        # Start HTTP server
        if port is None:
            port = int(os.getenv("AGENT_PORT", "8000"))

        logger.info(f"Starting HTTP server on {host}:{port}")
        uvicorn.run(app, host=host, port=port)
