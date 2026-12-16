# 016 — LLM compaction evaluation kit

status: draft
sources: prometheus_api/llm_client/compaction_eval.py, tests/test_llm_compaction_eval.py, tests/test_llm_compaction_eval_probes.py, ../platform/docs/design/context-compaction-eval.md
depends-on: 006, 007, 014, 015

## Purpose
Give every loop that compacts its context (015) the same means to measure what compaction loses and costs: record a conversation's chat calls once, then replay them under different strategies and grade the answers by rule. The client-agent and the specialist agents live in different repositories and share this kit through the SDK. This spec is `draft` while the kit is built; so far it covers the recorder, the recording format, and probes with their answer key and graders. Strategies and replay, and the report follow (steps 10c and 10d of the benchmark plan).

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
- REQ-016-13: `Probe(id, category, question, kind="text", expected=(), stale=(), unit=(), tolerance=0.0, source=None)` MUST raise `ProbeError` (a `ValueError`) that names the probe id when `category` is not one of `CATEGORIES` (`artifact_id`, `older_input`, `result_value`, `constraint`, `decision`, `error_fix`, `correction`, `open_item`), when `kind` is not one of `KINDS` (`exact`, `number`, `text`), when it has `expected` but no `source`, when it has a `unit` and is not a `number` probe, when `tolerance` is negative, when an `expected` or `stale` value is blank, or when such a value of a `number` probe is not one number.
- REQ-016-14: `Probe.from_dict(entry)` MUST build a probe from a script entry in which `expected`, `stale` and `unit` are each one value, a list or absent, turning every value into a string. It MUST NOT change the entry and MUST raise `ProbeError` for a missing or unknown field.
- REQ-016-15: `bind(probes, transcript)` MUST return one `Fact(probe, expected, index)` per probe, in order. A probe without a source is a fact that was never stated: no expected answers and no index. A `tool` source selects the `nth` call (from 1, negative from the end, default 1) of the named tool whose decoded arguments hold every pair of `where`. `result` is a dotted path into the text of that call's result message, decoding a JSON string on the way and reading a list by position; without a path the value is the whole text. `argument` is a path into the call's arguments instead. `pattern` then takes group 1 of a regular expression. The fact's `expected` MUST be the value found (a non-string as JSON) followed by the probe's own `expected`, and its `index` the result message, or the assistant message for `argument`.
- REQ-016-16: A `text` source selects the `nth` message of `role` (default `user`) whose text contains the given text; an `index` source names the message by its position from 0. The text of a message is its string content or the text blocks of a block list. The fact's `expected` is the probe's, and that message MUST state one of them by the rule of REQ-016-21, or `bind` raises `ProbeError`.
- REQ-016-17: `bind` MUST raise `ProbeError` naming the probe id when the transcript does not hold what a source points at (no such call, `nth`, result message, path, pattern match, message or index), when the value found is `null`, a list or an object, when it is not something the probe's kind can compare, when a `text` or `index` source has no `expected`, when a source has none of `tool`, `text` and `index`, and when two probes share an id.
- REQ-016-18: `grade(fact, answer)` MUST return `correct`, `stale`, `wrong`, `missing` or `fabricated`. An answer that is not a string is read as JSON. "Not stated" is `None`, a blank, one of `null`, `none`, `n/a`, `na`, `unknown` alone, or an answer that starts with `not stated`, `mentioned`, `specified`, `given`, `provided`, `known` or `available`, in any case. For a fact that was never stated, "not stated" is `correct` and every other answer `fabricated`. Otherwise the answer is `correct` when it states an expected value and no stale one, `stale` when it states only a stale one, `wrong` when it states both, `missing` when it states neither and is "not stated", and `wrong` in every other case.
- REQ-016-19: A `number` probe's value is stated when a number in the text is within `tolerance × |value|` of it. A number may have a minus sign, thousands commas, decimals and an exponent, and is neither part of a word (`SS316`) nor part of a dotted version (`3.14.15`). When the probe has units, the number MUST be followed, with or without a space, by one of those spellings as a whole word, in the same case.
- REQ-016-20: An `exact` value is stated when the text holds the same characters, not next to a letter, digit, underscore or hyphen. A `text` value is stated under the same boundary rule, in any case and with any whitespace between its words.
- REQ-016-21: `survives(fact, messages)` MUST be true when the string content, the text blocks or the tool-call arguments of one message state one of `fact.expected` by REQ-016-19 or REQ-016-20, a number without its unit. JSON escapes of a line break or tab count as a gap and `\uXXXX` as its character, at any depth of encoding. Stale values do not count, an answer split over two messages is not found, and a fact that was never stated never survives.

## Behavior
- BEH-016-01: GIVEN a loop that appends a tool call and its result between two `chat` calls WHEN both are recorded THEN the second call's first messages are the same objects as the first call's, and the saved file holds each message once.
- BEH-016-02: GIVEN a user message with one text block and one base64 `image_url` block WHEN it is recorded THEN the text is whole, the image block reads `[image data omitted: N characters]` in place of its URL, and `estimate_tokens` gives the same count for the recorded and the sent message.
- BEH-016-03: GIVEN a provider that refuses a call with `LLMContextWindowError` WHEN the loop calls `chat` THEN the loop gets that exception, the recording holds the call with its messages and `error`, and `loop_calls()` leaves it out.
- BEH-016-04: GIVEN a recording whose last loop call was answered with tool calls WHEN `transcript()` is read THEN it ends with the last message that was sent, not with the unanswered tool calls.
- BEH-016-05: GIVEN a client-agent tool result whose `result` field is a JSON string WHEN a probe with the source `{"tool": "thermal", "where": {"material": "SS316"}, "result": "result.peak_temperature_k"}` is bound THEN the fact expects `612.5` and points at that result message.
- BEH-016-06: GIVEN a fact that expects 612.5 with unit `K`, tolerance 0.001 and the stale value 655 THEN `612.0 K` is correct, `612.5` and `612.5 °C` are wrong, `655 K` is stale, an answer that names both is wrong, and `Not stated.` is missing.
- BEH-016-07: GIVEN a probe about something the conversation never states THEN `Not stated` is correct and `Probably gmsh.` is fabricated.
- BEH-016-08: GIVEN a tool result that a compaction stubbed to `[thermal] completed` THEN the artifact id it held does not survive in that message, and survives once a summary message names it.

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
- `Probe(id: str, category: str, question: str, kind: str = "text", expected: tuple[str, ...] = (), stale: tuple[str, ...] = (), unit: tuple[str, ...] = (), tolerance: float = 0.0, source: Mapping[str, Any] | None = None)`, `Probe.from_dict(data: Mapping[str, Any]) -> Probe`
- `Fact(probe: Probe, expected: tuple[str, ...] = (), index: int | None = None)`
- `ProbeError` (a `ValueError`)
- `bind(probes: Iterable[Probe], transcript: Sequence[Mapping[str, Any]]) -> list[Fact]`
- `grade(fact: Fact, answer: Any) -> str`, `survives(fact: Fact, messages: Sequence[Mapping[str, Any]]) -> bool`
- `CATEGORIES`, `KINDS`, `CORRECT`, `STALE`, `WRONG`, `MISSING`, `FABRICATED`

## Constraints
- A recording is meant to be committed to a repository. Record made-up data only: the recorder redacts secrets in error messages (007) but does not inspect message content.
- The calls of a recording share their message objects. Readers MUST NOT change them.
- The recorder adds no model call and changes no argument, so a recorded run behaves like an unrecorded one.
- An answer key is read from the recording, never typed twice: a probe names a recorded call or message, and `bind` refuses a probe whose answer the transcript does not hold.
- Grading is by rule and deterministic. A probe's fact MUST be one a rule can grade: an id, a number with a unit, a name, one of a few options.
- Recording is for evaluation runs. Production loops MUST NOT be wrapped: a recording holds the whole conversation in memory.

## Out of scope / Non-goals
- A synchronous recorder. Every loop that compacts is asynchronous (015).
- Recording embedding calls.
- Reading recordings of another `format`. A format change re-records the corpus.
- Judging answers with a model. The graders that follow are rules.

## Open questions
- A local branch (`feature/llm-usage-recording`, not pushed) claims spec number 015, which compaction took. If it lands and takes 016, this spec takes the next free number.
