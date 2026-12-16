# 016 — LLM compaction evaluation kit

status: draft
sources: prometheus_api/llm_client/compaction_eval.py, tests/test_llm_compaction_eval.py, ../platform/docs/design/context-compaction-eval.md
depends-on: 006, 007, 014, 015

## Purpose
Give every loop that compacts its context (015) the same means to measure what compaction loses and costs: record a conversation's chat calls once, then replay them under different strategies and grade the answers by rule. The client-agent and the specialist agents live in different repositories and share this kit through the SDK. This spec is `draft` while the kit is built; so far it covers the recorder and the recording format. Probes and graders, strategies and replay, and the report follow (steps 10b to 10d of the benchmark plan).

## Requirements
- REQ-016-01: `RecordingClient(llm, *, name="", metadata=None, keep_image_data=False, clock=time.perf_counter)` MUST stand in for an `AsyncLLMClient`. Its `chat(text_or_messages, model=None, trace_tags=None, *, tools=None, tool_choice=None, **kwargs)` MUST call `llm.chat` once with those same arguments (the caller's own message list and tools, not copies) and return its response unchanged. `small`, `medium`, `large`, `vision` and calling the client MUST go through `chat` as they do on `AsyncLLMClient`. Every other attribute MUST be the wrapped client's.
- REQ-016-02: Every `chat` call MUST append one `RecordedCall` to `RecordingClient.recording.calls`, in call order, with: `alias` (`model`, or `"default"` without one), `messages` as sent, `tools` as function schemas (`tool_schemas`; `[]` without tools), `tool_choice`, the remaining keyword arguments as `kwargs`, the response's `text`, `tool_calls` as `{"id", "name", "arguments"}` dictionaries, `finish_reason`, `usage` and `provider_model`, and `seconds` from `clock`, rounded to milliseconds. `trace_tags` are not recorded. A prompt string MUST be recorded as one user message. Input that is not a list, and list entries that are not dictionaries, MUST be left out of `messages` without raising, so the wrapped client reports them.
- REQ-016-03: Recorded messages MUST be JSON-only copies taken before the call, so a loop that changes or empties its list afterwards does not change the recording. Messages that are equal as JSON, in one call or across calls of one `RecordingClient`, MUST be recorded as the same object.
- REQ-016-04: Unless `keep_image_data` is true, every string longer than 200 characters inside an image block (`type` of `image_url`, `image` or `input_image`) MUST be recorded as `[image data omitted: N characters]`. The block's `type`, its other fields and every non-image block MUST be kept, so the token estimate (REQ-015-02) of a recorded message equals that of the message sent. The caller's message MUST NOT change.
- REQ-016-05: When `llm.chat` raises, the call MUST be recorded with `error` set to `"<exception type>: <message>"` after `redact_secrets` and with no reply fields, and the same exception MUST be raised.
- REQ-016-06: `RecordingClient.recording` MUST be a `Recording` with the given `name` and a JSON-only copy of `metadata`.
- REQ-016-07: `RecordedCall.answer()` MUST return the reply as an assistant message a provider accepts: `{"role": "assistant", "content": text}` for a plain reply; for a reply with tool calls, `content` (the text, or `None` when it is blank) plus `tool_calls` in the OpenAI shape with JSON-encoded `arguments`. It MUST return `None` for a reply with neither text nor tool calls.
- REQ-016-08: `Recording.loop_calls(alias=None)` MUST return, in order, the calls that offered tools and did not raise, limited to `alias` when one is given.
- REQ-016-09: `Recording.transcript(alias=None)` MUST return a new list: the messages of the last loop call (REQ-016-08) plus its `answer()` when that reply has no tool calls. A reply with tool calls MUST be left out, because its results were never sent. Without loop calls it MUST return `[]`.
- REQ-016-10: `Recording.to_dict()` MUST return JSON-serialisable data with `format` (1), `name`, `metadata`, one `messages` table and one `tools` table holding each distinct message and each distinct tool list once (equality as JSON, whatever the key order), and `calls` whose `messages` are positions in the table and whose `tools` is a position or `None`. `Recording.from_dict(data)` MUST return an equal recording in which a table entry is one object in every call that sent it, and MUST raise `ValueError` for any other `format`.
- REQ-016-11: `Recording.save(path)` MUST write that data as UTF-8 JSON with non-ASCII characters as written, gzipped when the path ends in `.gz`. Saving the same recording twice MUST give the same bytes: the gzip header carries no file name and no modification time. `Recording.load(path)` MUST read both forms and return an equal recording.
- REQ-016-12: `llm_client/compaction_eval.py` MUST NOT import `llm_client/client.py` at runtime, and its names MUST NOT be in `prometheus_api.llm_client.__all__`: the kit is imported by its module name.

## Behavior
- BEH-016-01: GIVEN a loop that appends a tool call and its result between two `chat` calls WHEN both are recorded THEN the second call's first messages are the same objects as the first call's, and the saved file holds each message once.
- BEH-016-02: GIVEN a user message with one text block and one base64 `image_url` block WHEN it is recorded THEN the text is whole, the image block reads `[image data omitted: N characters]` in place of its URL, and `estimate_tokens` gives the same count for the recorded and the sent message.
- BEH-016-03: GIVEN a provider that refuses a call with `LLMContextWindowError` WHEN the loop calls `chat` THEN the loop gets that exception, the recording holds the call with its messages and `error`, and `loop_calls()` leaves it out.
- BEH-016-04: GIVEN a recording whose last loop call was answered with tool calls WHEN `transcript()` is read THEN it ends with the last message that was sent, not with the unanswered tool calls.

## Interfaces
- `prometheus_api.llm_client.compaction_eval.RecordingClient(llm: AsyncLLMClient, *, name: str = "", metadata: Mapping[str, Any] | None = None, keep_image_data: bool = False, clock: Callable[[], float] = time.perf_counter)`
- `RecordingClient.chat(text_or_messages, model=None, trace_tags=None, *, tools=None, tool_choice=None, **kwargs) -> ChatResponse` (coroutine), `.small`, `.medium`, `.large`, `.vision`, `.__call__`
- `RecordingClient.recording: Recording`
- `RecordedCall(alias: str, messages: list[dict[str, Any]], tools: list[dict[str, Any]] = [], tool_choice: Any = None, kwargs: dict[str, Any] = {}, text: str = "", tool_calls: list[dict[str, Any]] = [], finish_reason: str | None = None, usage: dict[str, Any] | None = None, provider_model: str | None = None, error: str | None = None, seconds: float = 0.0)`
- `RecordedCall.answer() -> dict[str, Any] | None`
- `Recording(name: str = "", metadata: dict[str, Any] = {}, calls: list[RecordedCall] = [])`
- `Recording.loop_calls(alias: str | None = None) -> list[RecordedCall]`, `Recording.transcript(alias: str | None = None) -> list[dict[str, Any]]`
- `Recording.to_dict() -> dict[str, Any]`, `Recording.from_dict(data: Mapping[str, Any]) -> Recording`
- `Recording.save(path: str | Path) -> None`, `Recording.load(path: str | Path) -> Recording`
- `FORMAT_VERSION = 1`

## Constraints
- A recording is meant to be committed to a repository. Record made-up data only: the recorder redacts secrets in error messages (007) but does not inspect message content.
- The calls of a recording share their message objects. Readers MUST NOT change them.
- The recorder adds no model call and changes no argument, so a recorded run behaves like an unrecorded one.
- Recording is for evaluation runs. Production loops MUST NOT be wrapped: a recording holds the whole conversation in memory.

## Out of scope / Non-goals
- A synchronous recorder. Every loop that compacts is asynchronous (015).
- Recording embedding calls.
- Reading recordings of another `format`. A format change re-records the corpus.
- Judging answers with a model. The graders that follow are rules.

## Open questions
- A local branch (`feature/llm-usage-recording`, not pushed) claims spec number 015, which compaction took. If it lands and takes 016, this spec takes the next free number.
