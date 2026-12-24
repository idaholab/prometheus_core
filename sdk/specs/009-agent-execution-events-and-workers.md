# 009 — Agent execution, events, and workers

status: implemented
sources: docs/agent/GUIDE.md, prometheus_api/agent/base.py, prometheus_api/agent/events.py, prometheus_api/agent/hooks.py, prometheus_api/agent/request.py, prometheus_api/agent/worker.py, tests/test_agent.py, tests/test_a2a_payloads.py, tests/test_execute_hooks.py, tests/test_request.py, prometheus_api/agent/interactions.py, tests/test_user_approval.py
depends-on: none

## Purpose
Define the standard A2A task lifecycle for Prometheus agents, including parameter extraction, status/finalization, heartbeats, background hints, cancellation, blocking-work offload, and the optional request-scoped agent surface (`PrometheusRequestAgent` / `PrometheusRequest`).

## Requirements
- REQ-009-01: `PrometheusAgentExecutor._extract_params(...)` MUST parse JSON object text as params, wrap JSON non-objects as `{"value": ...}`, wrap invalid JSON/plain text as `{"message": text}`, and return `{}` for empty input.
- REQ-009-02: Parameter extraction MUST inject `skill_id` from `message.metadata.skillId` when present and not already provided.
- REQ-009-03: Parameter extraction logs MUST include only sorted parameter keys and MUST NOT log prompt or credential values.
- REQ-009-04: Executor `execute(...)` MUST emit an initial non-final `working` status before calling `_execute(...)`.
- REQ-009-05: Executor `execute(...)` MUST emit a final `completed` status whose text message is JSON serialized from the returned dict, unless `_execute(...)` already emitted a final status.
- REQ-009-06: If `_execute(...)` raises before finalization, executor `execute(...)` MUST emit a final `failed` status and re-raise the exception.
- REQ-009-07: `cancel(...)` MUST emit a final `canceled` status event.
- REQ-009-08: Heartbeat interval MUST default to 15 seconds and MUST reject non-numeric or non-positive `PROMETHEUS_HEARTBEAT_INTERVAL` values.
- REQ-009-09: While `_execute(...)` is running, the executor MUST emit silent non-final `working` heartbeat events tagged `metadata.heartbeat=True`; heartbeat emit failures MUST NOT fail task execution.
- REQ-009-10: `send_status_update(...)` MUST route status construction through shared event helpers.
- REQ-009-11: `declare_long_running(...)` MUST emit a non-final `working` status tagged `metadata.background=True`, include optional `estimate_seconds`, merge extra metadata, and provide a default message when none is supplied.
- REQ-009-12: `PrometheusAgent.create_executor()` MUST return a `DelegatingPrometheusAgentExecutor` that delegates work to the agent's `_execute(...)`.
- REQ-009-13: `PrometheusAgent.run_worker(...)` MUST execute `PrometheusWorker.run()` off the event loop, forward queued worker events, return the worker result, propagate worker exceptions, and set cooperative cancellation on caller cancellation.
- REQ-009-14: `PrometheusWorker.emit_status_update(...)` MUST queue non-final status events only after the worker has been bound through `run_worker(...)`.
- REQ-009-15: `PrometheusWorker.emit_json_artifact(...)` MUST queue inline JSON artifact events and return/reuse the artifact ID, but MUST NOT perform catalog registration or loop-bound I/O.
- REQ-009-16: A standard `PrometheusAgent` execution MUST create one DeepLynx item after identity verification and parameter extraction, but before emitting the initial `working` status or invoking `_execute(...)`.
- REQ-009-17: Using a just-in-time `deeplynx` credential, the executor MUST create an execution item containing the agent name, normalized producer agent ID, authenticated user ID, task ID, context ID, creation timestamp, and a JSON snapshot of the effective parameters passed to `_execute(...)`.
- REQ-009-18: Before serializing parameters into the scalar `parameters_json` property, the executor MUST recursively redact secrets with the shared LLM security redactor. Decoding the property MUST recover the redacted structure, while `_execute(...)` MUST receive the unredacted effective parameters.
- REQ-009-19: The executor MUST inject the verified identity as `user_id` when the effective parameters do not already contain that key. Execution-record identity metadata MUST derive the user from the active verified identity, not request data.
- REQ-009-20: If credential acquisition, storage configuration, or execution-item creation fails, the executor MUST emit its normal terminal failure and MUST NOT invoke `_execute(...)`.
- REQ-009-21: `PrometheusAgent.execution_record_id` MUST expose the created item ID only during the active execution, isolate concurrent executions, and reset after success or failure.
- REQ-009-22: Execution-item names MUST identify the invoked skill using its agent-card name when available, fall back to its nonblank skill ID when unresolved, use a natural agent-level execution name when no skill is supplied, remain within 499 characters, and MUST NOT contain the task ID. Task IDs remain in the description, properties, and `original_id` for correlation.
- REQ-009-23: A resumed task (a request continuing an `INPUT_REQUIRED` task, so with the same task ID) MUST reuse that task's existing execution item instead of failing on the duplicate `original_id`. When item creation fails, the executor MUST look up the item with the same `original_id` and bind its ID; only when no such item exists MUST the creation failure propagate as REQ-009-20 describes.
- REQ-009-24: Executor `execute(...)` MUST emit the initial `Task` only for a new task. For a follow-up request to an existing task (`RequestContext.current_task` present), such as resuming an `INPUT_REQUIRED` or `AUTH_REQUIRED` task, execution MUST continue the stored task with status updates and MUST NOT enqueue that task again. The stored task is still in its interrupted state, and a blocking `SendMessage` returns at the first interrupted task, so re-emitting it would answer the caller with the old form while the resumed work runs unseen.
- REQ-009-25: While an execution item is bound, `get_artifact_file_path(...)` MUST create an `input_to` edge from each fetched artifact's DeepLynx item (parsed from a `deeplynx://organizations/{org}/projects/{project}/items/{item}` URI) to the execution item, at most once per item per execution. Artifacts without such a URI MUST NOT be linked. A failed edge MUST be logged, MUST NOT fail the fetch, and MUST NOT count as linked, unless the edge turns out to exist already (DeepLynx allows one edge per ordered pair), in which case it counts as linked and is not logged.
- REQ-009-26: While an execution item is bound, `send_deeplynx_artifact(...)` MUST create a `generated` edge from the execution item to the emitted artifact's DeepLynx item. A failed edge MUST be logged and MUST NOT prevent the artifact from being emitted.
- REQ-009-27: Lineage edges MUST stay within the DeepLynx organization and project of the run's execution item (the project bound to the run). An `input_to` edge MUST be skipped when the fetched artifact's URI names a different organization or project than the execution item, and a `generated` edge MUST be skipped when the upload's storage configuration does. Each skip MUST be logged and MUST NOT fail the fetch or the emit.
- REQ-009-28: `PrometheusAgent` MUST load platform-mandated execution middleware from `PROMETHEUS_AGENT_MIDDLEWARE` (comma-separated `module:ClassName` entries, class entries instantiated) at construction, in listed order, ahead of any author-registered hook. A malformed entry, an unimportable module, a missing attribute, or a wrong-shape hook MUST raise `ValueError` at construction.
- REQ-009-29: `PrometheusAgent.add_execute_hook(hook, strict=False)` MUST append the hook after platform-mandated hooks and MUST reject wrong sync/async shapes at registration (only `on_event` is sync; wrong shapes would otherwise be silently ignored or fail at call time). The chain runs in registration order, and each rewriting hook (`on_request`/`on_event`/`on_result`) MUST observe the previous hook's output.
- REQ-009-30: `on_request` MUST run after parameter extraction and before the execution-record scope opens, so the durable record snapshots the params the middleware left behind. The framework's reserved keys (`conversation_id`, `skill_id`, `user_id`, and every `_`-prefixed key) MUST be stripped before hooks run and re-applied after, so hooks can neither drop nor forge them. A non-strict hook failure (raising, timing out, or returning a non-dict) MUST degrade to the value entering that hook; a strict hook failure MUST fail the task by raising `ExecuteHookError` with the hook's exception as its cause.
- REQ-009-31: `on_event` MUST run (sync) only on the agent's own single-text-part status-update messages emitted during `_execute(...)`; the framework's own emits (initial task, working status, automatic finalization), message-less heartbeats, and structured (non-single-text-part) messages MUST pass through untouched. Failure rules follow REQ-009-30's degrade/strict split.
- REQ-009-32: `on_result` MUST run on the payload `_execute(...)` returned, before automatic finalization, so the finalized status carries the rewritten result. Reserved-key and failure rules follow REQ-009-30.
- REQ-009-33: The observing points MUST NOT alter a task's outcome, not even when strict: `on_error` MUST fire on task failure (before the failed status), and `on_task` MUST fire exactly once per executor run — after finalization, or when the run unwinds from cancellation — with a deep-copied snapshot — the final task state's canonical proto name (a canceled run that reached no final status reports `TASK_STATE_CANCELED`), the final status message text, a deep copy of the final payload (`None` on failure or cancellation), the failure text (`None` otherwise), and a best-effort execution-record ID. An observer failure or an un-deepcopyable payload MUST be logged and MUST NOT affect the task's outcome or status.
- REQ-009-34: Async hook calls MUST be awaited under a 10-second ceiling, a timeout behaving like any other hook failure. With no middleware configured, execution MUST proceed exactly as it would without the seam (no interception work).
- REQ-009-35: `request_user_approval(...)` MUST create the request through the backend's `POST /v1/interactions` (sending `AGENT_SECRET`, the agent's registry name, and the verified user identity token), and only then emit a non-final `working` status with the text "Waiting for your approval" and `metadata.interaction = {id, kind: "approval", message, expires_at}`. It MUST NOT access Valkey/Redis directly.
- REQ-009-36: `request_user_approval(...)` MUST wait in the same coroutine by long-polling `GET /v1/interactions/{id}/answer` with the per-request token, retrying connection errors and 5xx with backoff, bounded by `timeout_seconds` (default 900). It MUST return `True` only for `accepted`; `declined`, `expired`, `cancelled`, a refused poll, and its own timeout MUST return `False`.
- REQ-009-37: `request_user_approval(...)` MUST raise `ApprovalUnavailable` when no verified user identity is bound, or when the backend at `REGISTRY_URL` refuses the create, can't be reached, or answers it with a body that breaks the contract, and MUST NOT emit the pause event in that case.
- REQ-009-38: `request_user_approval(...)` MUST raise `RuntimeError` for a second request while one is pending for the same task, and MUST send `DELETE /v1/interactions/{id}` (best effort) when anything fails after the create (cancellation, or an error from the pause event or a poll) before re-raising, and when its own timeout passes. After its own timeout it MUST return `True` if the `DELETE` reports `accepted`.
- REQ-009-39: `PrometheusRequestAgent` (a `PrometheusAgent` subclass) MUST raise `TypeError` at construction unless its `request_class` is a `PrometheusRequest` subclass. Its `_execute(...)` MUST build one new `request_class(agent, params, context, event_queue)` per call, await its `execute()` and return the result, so the executor lifecycle (REQ-009-04 to REQ-009-34) is unchanged. Agents that override `PrometheusAgent._execute(...)` MUST keep working.
- REQ-009-40: Each public `PrometheusAgent` helper that takes `context`, `event_queue` or `conversation_id`, plus `get_credential`, `identity_metadata`, `current_user_id` and `pending_hint`, MUST have a `PrometheusRequest` method of the same name with the same remaining parameters and defaults, which forwards to the agent helper with the request's context, event queue and conversation ID filled in. `load_context_state` and `save_context_state` are not wrapped yet.
- REQ-009-41: After `execute()` returns or raises, the request MUST be closed: every wrapper call MUST raise `RequestClosedError`, and so MUST every event enqueued on the request's `event_queue`, including by a helper that was already running when the request closed.
- REQ-009-42: `PrometheusRequest` MUST expose `agent`, `params`, `context`, `event_queue`, `task_id` and `conversation_id` (from the context) as attributes, and `identity`, `user_id` and `execution_record_id` as properties over the active request's verified identity and execution record.
- REQ-009-43: `PrometheusAgentExecutor.cancel(...)` MUST emit the `canceled` status, drop every status the running `_execute(...)` emits afterwards, and then await the agent's `on_cancel(context)`. An `on_cancel(...)` that raises, is cancelled or runs longer than 10 seconds MUST be logged and MUST NOT change the task's `canceled` state. `on_cancel(...)` MUST NOT run for any other end of `_execute(...)`, such as a shutdown.

## Behavior
- BEH-009-01: GIVEN a slow `_execute(...)` and a short heartbeat interval WHEN execution runs THEN at least one silent non-final heartbeat is emitted before the final completed event.
- BEH-009-02: GIVEN `_execute(...)` emits a final status WHEN it returns a dict THEN the executor skips automatic finalization and does not emit a contradictory terminal event.
- BEH-009-03: GIVEN a worker emits status, artifact, and status events WHEN `run_worker(...)` completes THEN those events are forwarded in order and the worker result is returned.
- BEH-009-04: GIVEN an authenticated standard agent request WHEN execution begins THEN one execution item is created before agent work and `_execute(...)` can read that item's ID from `self.execution_record_id`.
- BEH-009-05: GIVEN request parameters containing `user_id` and nested credentials WHEN the execution item is created THEN the decoded `parameters_json` snapshot and `_execute(...)` retain the supplied user ID, execution-record identity metadata uses the verified identity, and only the persisted snapshot has credential values redacted.
- BEH-009-06: GIVEN concurrent requests on one agent instance WHEN both execute THEN each invocation observes only its own execution-record ID and neither ID remains bound after its invocation ends.
- BEH-009-07: GIVEN DeepLynx execution-item creation fails WHEN execution begins THEN the task fails before `_execute(...)` runs.
- BEH-009-08: GIVEN arbitrarily nested effective parameters WHEN the execution item is created THEN their redacted structure is recoverable from `parameters_json` without adding nested containers to the DeepLynx properties tree.
- BEH-009-09: GIVEN an invoked skill WHEN its execution item is created THEN the item name uses the skill's human-readable card name, or its ID when unresolved; GIVEN no skill THEN the name describes a general agent execution. In every case the name excludes the task ID while correlation metadata retains it.
- BEH-009-10: GIVEN a task whose execution item already exists WHEN the user answers its `INPUT_REQUIRED` form and the same task ID executes again THEN execution proceeds, `self.execution_record_id` is the existing item's ID, and no second item is created.
- BEH-009-11: GIVEN a task paused at an `INPUT_REQUIRED` form WHEN a blocking or streaming request answers it THEN the first emitted event is the `working` status rather than the stored task, the caller receives the resumed work's next state (such as a second form or the completed result) instead of the answered form, and the resume message is kept in the task history.
- BEH-009-12: GIVEN an execution that fetches the same DeepLynx item several times, including through two catalog entries with the same URI, WHEN it runs THEN exactly one `input_to` edge per item points at the execution item, and a later execution links its own fetches again.
- BEH-009-13: GIVEN an execution that emits a DeepLynx artifact WHEN the upload completes THEN a `generated` edge runs from the execution item to the artifact item; GIVEN no bound execution item THEN neither fetches nor emits create edges.
- BEH-009-14: GIVEN an `input_to` edge that already exists, as when a resumed task or a second concurrent fetch in one run fetches the same input, WHEN linking is refused THEN the edge is found, counted as linked, and no failure is logged.
- BEH-009-15: GIVEN a chain of rewriting hooks WHEN execution runs THEN each hook observes the previous hook's output, reserved keys never reach the hooks yet always reach `_execute(...)`, and a hook that raises, times out, or returns junk leaves the entering value in place unless it was registered strict.
- BEH-009-16: GIVEN middleware registered WHEN the task finishes THEN `on_task` fires exactly once with the state the task ended in (including an agent-emitted `TASK_STATE_INPUT_REQUIRED` final, or `TASK_STATE_CANCELED` when the run is canceled), and a failing observer or an un-deepcopyable payload leaves the task's outcome and statuses untouched.
- BEH-009-17: GIVEN a skill awaiting `request_user_approval(...)` WHEN the user accepts THEN the call returns `True` in the same coroutine, with its local state intact, and the task's stream stayed open throughout.
- BEH-009-18: GIVEN a pending approval WHEN the A2A task is cancelled THEN the coroutine's `CancelledError` propagates and the backend request is cancelled.
- BEH-009-19: GIVEN two concurrent requests to one `PrometheusRequestAgent` WHEN each stores a value on its request's `self` THEN each returns its own value.
- BEH-009-20: GIVEN a request object kept beyond its `execute()` (for example by a leftover background task) WHEN it calls any helper THEN `RequestClosedError` is raised and nothing is written to the finished stream.

## Interfaces
- `MissingInput` is owned by spec 010.
- `PrometheusAgentExecutor(agent_name: str = "Agent", execute_hooks: Sequence[tuple[ExecuteHook, bool]] | None = None, execution_record_id_fn: Callable[[], int | None] | None = None)`
- `PrometheusAgentExecutor.execute(context: RequestContext, event_queue: EventQueue) -> None`
- `PrometheusAgentExecutor.cancel(context: RequestContext, event_queue: EventQueue) -> None`
- `PrometheusAgentExecutor._execute(params: dict[str, Any], context: RequestContext, event_queue: EventQueue) -> dict[str, Any]`
- `DelegatingPrometheusAgentExecutor(agent_name: str, execute_fn: Callable[..., Awaitable[dict[str, Any]]], execution_scope: Callable[..., AsyncContextManager[None]] | None = None, execute_hooks: Sequence[tuple[ExecuteHook, bool]] | None = None, execution_record_id_fn: Callable[[], int | None] | None = None)`
- `PrometheusAgent.add_execute_hook(hook: ExecuteHook, *, strict: bool = False) -> None`
- `PrometheusAgent.execution_record_id -> int | None`
- `prometheus_api.agent.hooks`: `ExecuteHook` (protocol: `on_request`/`on_result`/`on_error`/`on_task` async, `on_event` sync), `ExecuteContext(agent_name, context_id, task_id, skill_id, user_id)`, `TaskSnapshot(outcome, message, result, error, execution_record_id)`, `NoopExecuteHook`, `ExecuteHookError`, `load_env_execute_hooks() -> list[tuple[ExecuteHook, bool]]`, `validate_execute_hook(hook) -> None`
- `utc_now_iso() -> str`, `normalize_producer_agent_id(agent_name: str) -> str`, `build_artifact_metadata(...) -> dict`, `context_task_id(context) -> str`, `context_id(context) -> str`, `task_state_name(state) -> str`, `status_event_message_text(event) -> str`
- `PrometheusAgent._execute(params: dict[str, Any], context: RequestContext, event_queue: EventQueue) -> dict[str, Any]`
- `PrometheusAgent.send_status_update(context, event_queue, state: TaskState = TaskState.working, final: bool = False, message: str | None = None, metadata: dict | None = None) -> None`
- `PrometheusAgent.declare_long_running(context, event_queue, *, estimate_seconds: float | None = None, message: str | None = None, metadata: dict | None = None) -> None`
- `PrometheusAgent.request_user_approval(context, event_queue, *, message: str, timeout_seconds: float = 900.0) -> bool`
- `PrometheusAgent.on_cancel(context: RequestContext) -> None`
- `ApprovalUnavailable(RuntimeError)` (exported from `prometheus_api.agent`)
- `InteractionsClient(base_url: str, *, agent_name: str, agent_secret: str, timeout: float = 15.0)` with `create(...)`, `wait_for_answer(created, *, deadline: float) -> str`, `cancel(created) -> str | None`
- `PrometheusAgent.run_worker(worker: PrometheusWorker, context: RequestContext, event_queue: EventQueue, *, poll_interval: float = 0.5) -> dict[str, Any]`
- `PrometheusRequestAgent(PrometheusAgent)` with `request_class: type[PrometheusRequest]`
- `PrometheusRequest[AgentT](agent: AgentT, params: dict[str, Any], context: RequestContext, event_queue: EventQueue)`; override `execute() -> dict[str, Any]`; `close() -> None`; helpers per REQ-009-29 (e.g. `send_status_update(state=..., final=..., message=..., metadata=...)`, `resolve_artifact_reference(artifact_id)`, `llm_client(**kwargs)`)
- `RequestClosedError(RuntimeError)`
- `PrometheusWorker(mailbox_size: int = 256)`
- `PrometheusWorker.drain() -> list[Any]`, `cancel() -> None`, `cancelled -> bool`
- `PrometheusWorker.emit_status_update(message: str | None = None, *, state: TaskState = TaskState.working, metadata: dict | None = None) -> None`
- `PrometheusWorker.emit_json_artifact(payload: Any, *, name: str = "result", description: str | None = None, json_type: str | None = None, artifact_id: str | None = None, append: bool = False, last_chunk: bool | None = None, metadata: dict | None = None) -> str`
- `PrometheusWorker.run() -> dict[str, Any]`
- `utc_now_iso() -> str`, `normalize_producer_agent_id(agent_name: str) -> str`, `build_artifact_metadata(...) -> dict`, `context_task_id(context) -> str`, `context_id(context) -> str`
- `build_status_update_event(...) -> TaskStatusUpdateEvent`, `emit_status_update(...) -> None`, `build_data_artifact_event(...) -> tuple[TaskArtifactUpdateEvent, str]`

## Constraints
- Blocking SDK calls and CPU work SHOULD be run through `run_worker(...)` or another off-loop mechanism so A2A streaming and heartbeat events keep flowing.
- Status updates are transient progress; durable user-visible messages should use artifact/conversation helpers in spec 010.
- Worker APIs intentionally expose only pure event construction; operations requiring async I/O must stay on the event loop.

## Out of scope / Non-goals
- The executor does not validate the semantic content of returned result dicts.
- Worker threads cannot be force-killed; cancellation is cooperative only.

## Open questions
- Runtime enforcement that `_execute(...)` returns a dict is not explicit; non-dict returns serialize but violate the guide.
- Heartbeats are silent by design, but downstream UIs must continue ignoring `metadata.heartbeat` events to avoid progress noise.
