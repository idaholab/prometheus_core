# 015 — LLM context compaction

status: draft
sources: prometheus_api/llm_client/budget.py, prometheus_api/llm_client/__init__.py, tests/test_llm_budget.py, ../platform/docs/design/context-compaction.md
depends-on: 005, 006, 014

## Purpose
Let any LLM tool-calling loop measure its message list against the model's context window and shrink it before the provider refuses it, with one utility shared by the client-agent orchestrator and by specialist agents that run their own loop. This spec is `draft`: it holds the token budget, which measures and decides. The compactor that shrinks a list is added by the change that builds it.

## Requirements
- REQ-015-01: `estimate_tokens(messages, *, model=None, tools=None, anchor=None)` MUST return LiteLLM's local `token_counter` result for the messages and the tool schemas when `model` is given and the count succeeds. Otherwise it MUST count one token per four characters of role, content, tool calls and tool schemas, plus four tokens per message. It MUST NOT raise when the tokenizer fails and MUST NOT change the messages.
- REQ-015-02: Every image block (`type` of `image_url`, `image` or `input_image`) MUST count a fixed 1,600 tokens and MUST NOT be passed to the tokenizer.
- REQ-015-03: With `anchor`, a `UsageAnchor(prompt_tokens, message_count)`, the estimate MUST be `prompt_tokens` plus the estimate of the messages after the first `message_count`, without counting `tools` again. An anchor that covers more messages than the list holds MUST be ignored. `UsageAnchor.from_response(response, message_count)` MUST return `None` unless the response reports a positive integer `usage["prompt_tokens"]`.
- REQ-015-04: `ContextBudget(window, reserve_output=4096, model=None, threshold_fraction=0.70, hard_limit_fraction=0.90, threshold_tokens=None)` MUST expose `usable = max(window - reserve_output, 0)`, `hard_limit` as `hard_limit_fraction` of `usable`, `threshold` as REQ-015-13 says, and `tail_tokens = clamp(5 % of window, 8,000, 25,000)` capped at half of `threshold`, and `summary_tokens = clamp(2.5 % of window, 1,500, 3,000)` capped at an eighth of `threshold`. It MUST reject a non-positive window, a negative reserve, a non-positive `threshold_tokens`, and fractions outside `0 < threshold_fraction <= hard_limit_fraction <= 1` with `ValueError`.
- REQ-015-05: With `window=None` (unknown) and no `threshold_tokens`, `usable`, `threshold` and `hard_limit` MUST be `None`, `over_threshold(...)` and `over_hard_limit(...)` MUST be false, `floor_fits(...)` MUST be true, `tail_tokens` MUST be 8,000, `tail_for(...)` MUST be 8,000, `retry_tokens` MUST be 4,000 and `summary_tokens` MUST be 1,500. With a known window `floor_fits(floor_tokens)` MUST be true only while `floor_tokens < threshold`.
- REQ-015-06: `ContextBudget.for_alias(llm, alias, *, reserve_output=4096, threshold_tokens=None, calibration=1.0)` and `ContextBudget.afor_alias(...)` MUST build the budget from the client's `context_window(alias)` and `resolve_model(alias)` with the given `reserve_output` and `threshold_tokens`, and MUST produce equal budgets for a sync and an async client on the same configuration.
- REQ-015-07: `message_groups(messages)` MUST return consecutive index ranges that cover every message once, in order, where each group is one message plus the `tool` messages directly after it. It MUST never separate an assistant message from its tool results.
- REQ-015-08: `select_tail(messages, groups, budget, *, pinned=None, keep_last_exchange=False, tail_tokens=None)` MUST return the index of the first group of the verbatim tail: the newest run of groups whose estimates fit `tail_tokens` (`budget.tail_tokens` when it is `None`), and at least the newest group without a pinned message. A group with a pinned message MUST cost nothing. With `keep_last_exchange` the tail MUST also reach back to the newest unpinned user message and to the newest plain assistant message (no tool calls), and MUST NOT reach past them when the tail already holds them.
- REQ-015-09: `llm_client/budget.py` MUST NOT import `llm_client/client.py` at runtime and MUST NOT call a model.
- REQ-015-10: `prometheus_api.llm_client.__all__` MUST export `ContextBudget`, `UsageAnchor`, `estimate_tokens`, `message_groups` and `select_tail`.
- REQ-015-11: `ContextBudget.retry_tokens` MUST be half of `tail_tokens`.
- REQ-015-12: `ContextBudget.tail_for(kept_tokens)` MUST return `min(tail_tokens, max(threshold − kept_tokens, 0) // 2)`.
- REQ-015-13: With a known window, `threshold` MUST be the smaller of the window's share (`threshold_fraction` of `usable`) and a trigger in tokens: `threshold_tokens` when it is given, `DEFAULT_THRESHOLD_TOKENS` (400,000) when it is not. With an unknown window it MUST be `threshold_tokens`, and `None` without one. `hard_limit` and `usable` MUST NOT depend on either. `tail_tokens` and `summary_tokens` MUST keep their caps of half and an eighth of `threshold`, starting from 8,000 and 1,500 when the window is unknown.
- REQ-015-14: `estimate_tokens(..., calibration=1.0)` MUST multiply every local count by `calibration` and round the product, and with an anchor MUST scale only the estimate of the messages after it. `ContextBudget(..., calibration=1.0)` MUST pass its calibration to every `estimate`, MUST reject one that is not a positive finite number with `ValueError`, and its `threshold`, `hard_limit`, `tail_tokens` and `summary_tokens` MUST NOT depend on it. `for_alias` and `afor_alias` MUST pass a given `calibration` on.
- REQ-015-15: `ContextBudget.calibrated(response, messages, *, tools=None)` MUST return the budget with `calibration` set to the response's `usage["prompt_tokens"]` divided by the uncalibrated estimate of `messages` and `tools` on the budget's model, and MUST return the budget itself when the response reports no positive integer `prompt_tokens` or the estimate is zero.

## Behavior
- BEH-015-01: GIVEN a user message with one text block and two image blocks WHEN it is estimated with a model THEN the tokenizer receives only the text block and the estimate is its count plus 3,200.
- BEH-015-02: GIVEN a transcript whose newest call group alone exceeds `tail_tokens` WHEN the tail is selected THEN the tail is that one group.
- BEH-015-03: GIVEN a 200,000-token window and a 4,096-token reserve WHEN the budget is built THEN `threshold` is 137,132, `hard_limit` is 176,313 and `tail_tokens` is 10,000.
- BEH-015-04: GIVEN a 1,000,000-token window, a 4,096-token reserve and `threshold_tokens=32000` WHEN the budget is built THEN `threshold` is 32,000, `hard_limit` is 896,313, `tail_tokens` is 16,000 and `summary_tokens` is 3,000.
- BEH-015-05: GIVEN a 1,000,000-token window, a 4,096-token reserve and `threshold_tokens=600000` WHEN the budget is built THEN `threshold` is 600,000, above the default 400,000.
- BEH-015-06: GIVEN a 1,000,000-token window, a 4,096-token reserve and `threshold_tokens=800000` WHEN the budget is built THEN `threshold` is the window's share, 697,132.
- BEH-015-07: GIVEN a 1,000,000-token window, a 4,096-token reserve and no `threshold_tokens` WHEN the budget is built THEN `threshold` is 400,000 and `hard_limit` stays 896,313.
- BEH-015-08: GIVEN a 2,000,000-token window, a 4,096-token reserve and no `threshold_tokens` WHEN the budget is built THEN `threshold` is 400,000 and `hard_limit` stays 1,796,313.
- BEH-015-09: GIVEN a request whose uncalibrated estimate with its tools is N WHEN the call reports `prompt_tokens` of 2N THEN `budget.calibrated(response, messages, tools=tools)` has a calibration of 2.0 and estimates that request at 2N, and it is equal to the same budget built with `calibration=2.0`.

## Interfaces
- `UsageAnchor(prompt_tokens: int, message_count: int)`
- `UsageAnchor.from_response(response: ChatResponse, message_count: int) -> UsageAnchor | None`
- `estimate_tokens(messages: Sequence[Mapping[str, Any]], *, model: str | None = None, tools: Sequence[ToolDefinition | Mapping[str, Any]] | None = None, anchor: UsageAnchor | None = None, calibration: float = 1.0) -> int`
- `ContextBudget(window: int | None, reserve_output: int = 4096, model: str | None = None, threshold_fraction: float = 0.70, hard_limit_fraction: float = 0.90, threshold_tokens: int | None = None, calibration: float = 1.0)`
- `ContextBudget.for_alias(llm: LLMClient, alias: str, *, reserve_output: int = 4096, threshold_tokens: int | None = None, calibration: float = 1.0) -> ContextBudget`
- `ContextBudget.afor_alias(llm: AsyncLLMClient, alias: str, *, reserve_output: int = 4096, threshold_tokens: int | None = None, calibration: float = 1.0) -> ContextBudget` (coroutine)
- `ContextBudget.usable`, `.threshold`, `.hard_limit` (`int | None`), `.tail_tokens`, `.summary_tokens`, `.retry_tokens` (`int`)
- `ContextBudget.estimate(messages, *, tools=None, anchor=None) -> int`
- `ContextBudget.calibrated(response: ChatResponse, messages, *, tools=None) -> ContextBudget`
- `ContextBudget.over_threshold(tokens: int) -> bool`, `over_hard_limit(tokens: int) -> bool`, `floor_fits(floor_tokens: int) -> bool`, `tail_for(kept_tokens: int) -> int`
- `message_groups(messages: Sequence[Mapping[str, Any]]) -> list[range]`
- `select_tail(messages, groups: Sequence[range], budget: ContextBudget, *, pinned: Callable[[int, Mapping[str, Any]], bool] | None = None, keep_last_exchange: bool = False, tail_tokens: int | None = None) -> int`

## Constraints
- The trigger, the tail selection and every later check MUST use `estimate_tokens`, through the same budget, so they cannot disagree about what fits.
- An estimate is local and deterministic for a given LiteLLM version. It MUST NOT send a request to a provider.
- Messages are OpenAI-style dictionaries, as `normalize_messages` accepts them (006). The helpers read them and never change or copy the caller's objects, apart from the image-free copies handed to the tokenizer.
- `DEFAULT_THRESHOLD_TOKENS` is the approver's decision of 2026-12-18 for very large windows, not a measured number. It applies to windows above 575,524 tokens at the default reserve.
- `threshold_tokens` and `DEFAULT_THRESHOLD_TOKENS` count what the budget's estimate counts. With a calibration that is the provider's tokens; without one it is the local estimate.
- A calibration is one ratio for a whole request. It assumes that the provider and the local tokenizer differ by about the same factor for every kind of content. In the live run of 2026-12-17 the ratio stayed between 1.53 and 1.57 over 30 conversations on one model; other models and content with many images are not measured.

## Out of scope / Non-goals
- The compaction itself (stubs, the summary call, the record and its placement) and the `Compactor.chat` loop helper. The change that builds them adds them to this spec and makes it `implemented`.
- Persisting a compaction. The client-agent stores its record in `conversation:{id}`; that is a platform concern.
- Normalising `usage` across providers. `UsageAnchor.from_response` reads `prompt_tokens` only.

## Open questions
- Two specs that are not in the repository also use the number 015. `platform/docs/design/credential-plane.md` cites REQ-015-xx and BEH-015-xx of a draft `015-credential-broker-and-grants.md`; those IDs are not this spec's. A local branch (`feature/llm-usage-recording`, not pushed) numbers its spec 015 too. This spec is the first of the three in the repository, so each of the others takes the next free number when it lands, and the design page is updated with it.
- Providers that report cached prompt tokens outside `prompt_tokens` would make the anchor undercount. No installed profile does so through LiteLLM today.
