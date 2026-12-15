# 015 — LLM context compaction

status: draft
sources: prometheus_api/llm_client/budget.py, prometheus_api/llm_client/__init__.py, tests/test_llm_budget.py, ../platform/docs/design/context-compaction.md
depends-on: 005, 006, 014

## Purpose
Let any LLM tool-calling loop measure its message list against the model's context window and shrink it before the provider refuses it, with one utility shared by the client-agent orchestrator and by specialist agents that run their own loop. This spec is `draft` until the compaction steps of the design land; it grows with each of them.

## Requirements
- REQ-015-01: `estimate_tokens(messages, *, model=None, tools=None, anchor=None)` MUST return LiteLLM's local `token_counter` result for the messages and the tool schemas when `model` is given and the count succeeds. Otherwise it MUST count one token per four characters of role, content and tool calls, plus four tokens per message. It MUST NOT raise when the tokenizer fails and MUST NOT change the messages.
- REQ-015-02: Every image block (`type` of `image_url`, `image` or `input_image`) MUST count a fixed 1,600 tokens and MUST NOT be passed to the tokenizer.
- REQ-015-03: With `anchor`, a `UsageAnchor(prompt_tokens, message_count)`, the estimate MUST be `prompt_tokens` plus the estimate of the messages after the first `message_count`, without counting `tools` again. An anchor that covers more messages than the list holds MUST be ignored. `UsageAnchor.from_response(response, message_count)` MUST return `None` unless the response reports a positive integer `usage["prompt_tokens"]`.
- REQ-015-04: `ContextBudget(window, reserve_output=4096, model=None, threshold_fraction=0.70, hard_limit_fraction=0.90)` MUST expose `usable = max(window - reserve_output, 0)`, `threshold` and `hard_limit` as those fractions of `usable`, and `tail_tokens = clamp(5 % of window, 8,000, 25,000)` capped at half of `threshold`. It MUST reject a non-positive window, a negative reserve, and fractions outside `0 < threshold_fraction <= hard_limit_fraction <= 1` with `ValueError`.
- REQ-015-05: With `window=None` (unknown) `usable`, `threshold` and `hard_limit` MUST be `None`, `over_threshold(...)` and `over_hard_limit(...)` MUST be false, `floor_fits(...)` MUST be true and `tail_tokens` MUST be 8,000. With a known window `floor_fits(floor_tokens)` MUST be true only while `floor_tokens < threshold`.
- REQ-015-06: `ContextBudget.for_alias(llm, alias, *, reserve_output=4096)` and `ContextBudget.afor_alias(...)` MUST build the budget from the client's `context_window(alias)` and `resolve_model(alias)`, and MUST produce equal budgets for a sync and an async client on the same configuration.
- REQ-015-07: `message_groups(messages)` MUST return consecutive index ranges that cover every message once, in order, where each group is one message plus the `tool` messages directly after it. It MUST never separate an assistant message from its tool results.
- REQ-015-08: `select_tail(messages, groups, budget, *, pinned=None, keep_last_exchange=False)` MUST return the index of the first group of the verbatim tail: the newest run of groups whose estimates fit `budget.tail_tokens`, and at least the newest group without a pinned message. A group with a pinned message MUST cost nothing. With `keep_last_exchange` the tail MUST also reach back to the newest unpinned user message and to the newest plain assistant message (no tool calls), and MUST NOT reach past them when the tail already holds them.
- REQ-015-09: `llm_client/budget.py` MUST NOT import `llm_client/client.py` at runtime and MUST NOT call a model.
- REQ-015-10: `prometheus_api.llm_client.__all__` MUST export `ContextBudget`, `UsageAnchor`, `estimate_tokens`, `message_groups` and `select_tail`.

## Behavior
- BEH-015-01: GIVEN a user message with one text block and two image blocks WHEN it is estimated with a model THEN the tokenizer receives only the text block and the estimate is its count plus 3,200.
- BEH-015-02: GIVEN a transcript whose newest call group alone exceeds `tail_tokens` WHEN the tail is selected THEN the tail is that one group.
- BEH-015-03: GIVEN a 200,000-token window and a 4,096-token reserve THEN `threshold` is 137,132, `hard_limit` is 176,313 and `tail_tokens` is 10,000.

## Interfaces
- `UsageAnchor(prompt_tokens: int, message_count: int)`
- `UsageAnchor.from_response(response: ChatResponse, message_count: int) -> UsageAnchor | None`
- `estimate_tokens(messages: Sequence[Mapping[str, Any]], *, model: str | None = None, tools: Sequence[ToolDefinition | Mapping[str, Any]] | None = None, anchor: UsageAnchor | None = None) -> int`
- `ContextBudget(window: int | None, reserve_output: int = 4096, model: str | None = None, threshold_fraction: float = 0.70, hard_limit_fraction: float = 0.90)`
- `ContextBudget.for_alias(llm: LLMClient, alias: str, *, reserve_output: int = 4096) -> ContextBudget`
- `ContextBudget.afor_alias(llm: AsyncLLMClient, alias: str, *, reserve_output: int = 4096) -> ContextBudget` (coroutine)
- `ContextBudget.usable`, `.threshold`, `.hard_limit` (`int | None`), `.tail_tokens` (`int`)
- `ContextBudget.estimate(messages, *, tools=None, anchor=None) -> int`
- `ContextBudget.over_threshold(tokens: int) -> bool`, `over_hard_limit(tokens: int) -> bool`, `floor_fits(floor_tokens: int) -> bool`
- `message_groups(messages: Sequence[Mapping[str, Any]]) -> list[range]`
- `select_tail(messages, groups: Sequence[range], budget: ContextBudget, *, pinned: Callable[[int, Mapping[str, Any]], bool] | None = None, keep_last_exchange: bool = False) -> int`

## Constraints
- The trigger, the tail selection and every later check MUST use `estimate_tokens`, through the same budget, so they cannot disagree about what fits.
- An estimate is local and deterministic for a given LiteLLM version. It MUST NOT send a request to a provider.
- Messages are OpenAI-style dictionaries, as `normalize_messages` accepts them (006). The helpers read them and never change or copy the caller's objects, apart from the image-free copies handed to the tokenizer.

## Out of scope / Non-goals
- The compaction itself (stubs, the summary call, the record and its placement) and the `Compactor.chat` loop helper. They are added to this spec by the steps that build them.
- Persisting a compaction. The client-agent stores its record in `conversation:{id}`; that is a platform concern.
- Normalising `usage` across providers. `UsageAnchor.from_response` reads `prompt_tokens` only.

## Open questions
- A local branch (`feature/llm-usage-recording`, not pushed) also numbers its spec 015. Whichever lands second takes the next free number.
- Providers that report cached prompt tokens outside `prompt_tokens` would make the anchor undercount. No installed profile does so through LiteLLM today.
