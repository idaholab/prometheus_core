# Context Compaction for Agent Loops

| | |
| --- | --- |
| **Status** | Design, not built. Proposed 2026-12-15. |
| **Approver** | Daniel Schwen |
| **Jira** | Not yet filed. Tasks are listed in [section 11](#11-implementation-plan). |
| **Related** | [Hierarchical Orchestration](hierarchical-orchestration.md) (the `OrchestratorBase` base class that will own this), [Request-Scoped Agent Objects and Backend Task State](request-scoped-agent.md) (the 256 KB state cap for sub-orchestrator loops), [agent-loop-orchestration.md](../docs/dev-docs/agent-loop-orchestration.md) (today's loop), SDK specs [005](../../../sdk/specs/005-llm-configuration-and-aliases.md), [006](../../../sdk/specs/006-llm-chat-and-embeddings.md) and [014](../../../sdk/specs/014-llm-tool-calling.md) |
| **Research** | Hermes and Pi context-compression studies (2026-10, kept outside the repo); their recommendations are folded into sections 5 to 7 |

Every LLM tool-calling loop in the platform grows its message list until the
provider refuses it, and none of them knows how close it is. This document
proposes **context compaction** as a reusable SDK utility: a stateless
function that shrinks an OpenAI-style message list to a token budget, first by
stubbing old tool results and then with one summary call, without ever sending
the provider an invalid list. The client-agent orchestrator uses it first, and
`OrchestratorBase` inherits it when the orchestration code moves into the
SDK. Specialist agents with their own inner loops, such as the gmsh meshing
agent and the build123d CAD agent, use the same utility through a small loop
helper.

Readers: SDK and client-agent developers, and authors of agents that run their
own LLM loop.

## 1. Problem today

**Client-agent.** The transcript is `llm_messages` in the Valkey document
`conversation:{id}`, reloaded and extended on every request.

- The only bound is a message count. `trim_transcript`
  (`agents/client-agent/orchestrator/agent_loop.py`) keeps the newest 80
  messages, cut at a user message. When the newest 80 contain no user message
  (one long turn with many parallel calls), it returns the list untrimmed.
- Results are bounded when written: `_compact_result` keeps a summary of up to
  2,000 characters and a result of up to 6,000. Error strings, `ask_user`
  replies, user messages and the number of artifacts per result are not
  bounded.
- Nothing reads `ChatResponse.usage`, and nothing knows the model's context
  window. A long conversation with large results fails with a provider 400
  that the loop reports as a generic error.

**SDK.** `prometheus_api.llm_client` has no token counting, no context-window
lookup and no compaction helper.

- No installed profile in `llm_configs/` declares a context window.
- A context-overflow error becomes a generic `LLMProviderError` whose `detail`
  is clipped to 300 characters. On the direct-provider path the original
  litellm `ContextWindowExceededError` survives only as `__cause__`.
- litellm, already a dependency, has `token_counter` and `get_model_info`, but
  nothing uses them. Its built-in model map is also unreliable for our
  profiles. Its values change between litellm versions: 1.102.1 reports 200K
  for `claude-sonnet-5-5` and the pinned 1.106.6 reports 1M. It also does not
  know the gateway and locally served model names of four profiles
  (`openai/claude-sonnet`, `hosted_vllm/...`, the Ollama aliases).

**Specialist loops.** The gmsh and build123d agents each run a loop inside one
`_execute`, over OpenAI-style dicts through `AsyncLLMClient`. gmsh allows 40
tool steps; idle turns don't count, so it can make more model calls than
that. build123d allows 30 model calls.

- Both bound each tool result (gmsh 4 KB, build123d 12 KB) and drop the pixels
  of old images.
- Neither prunes the code the model writes into tool-call arguments, and both
  start from large system prompts (about 33 KB and 44 KB).
- Neither counts tokens or recovers from a context-overflow error.

## 2. Goals and non-goals

Goals:

- One compaction utility in the SDK that every loop uses: the client-agent
  today, `OrchestratorBase` and sub-orchestrators after the refactor, and
  specialist inner loops.
- Trigger on tokens measured against the real context window, not on message
  counts.
- Never send a provider-invalid list: tool calls and their results stay
  together, and no open call is summarised.
- Never lose what later calls depend on: artifact ids, `deeplynx://` URIs,
  failed and rejected calls, user constraints and numbers with units.
- Recover from a context-overflow error with one compaction and one retry.
- Keep working with concurrent turns in one conversation
  ([agent-loop-orchestration §3.4a](../docs/dev-docs/agent-loop-orchestration.md)).

Non-goals for the first version:

- Background compaction (summarising while the user keeps working).
- A `search_conversation_history` tool. The messages themselves are kept: see
  [section 13](#13-conversation-record-in-deeplynx).
- Summarising part of a single over-long turn (see [section 8.5](#85-a-turn-larger-than-the-budget)).
- Prompt caching. The system prompt is still rebuilt on every call.
- Passing a token budget down the call chain
  ([hierarchical-orchestration Q-1](hierarchical-orchestration.md#12-open-questions)).
- A user-facing `/handoff` command that starts a new conversation from a brief.

## 3. Decisions (2026-12-15)

| # | Decision | Rationale |
| --- | --- | --- |
| C-1 | **Compaction is a stateless SDK utility** in `prometheus_api.llm_client`. It works on plain OpenAI-style message lists, takes the LLM client as an argument and never touches storage. | The orchestrator, sub-orchestrators and specialist loops store their transcripts in different places (Valkey, agent-state API, a local list). A pure function fits all of them, and it passes the orchestration package's import guard (no Valkey). |
| C-2 | **Integrate into the client-agent now**, not after the `OrchestratorBase` refactor. Refactor step 4c copies the loop into the base class, and with it `llm_view`, `trim_transcript`, `commit_batch` and the integration; step 5 moves the client-agent onto it. | The refactor is at step 4a and may take a while. The client-agent part is thin, because the logic lives in the SDK. |
| C-3 | **The orchestrator stores a compaction record**, not a rewritten transcript. Messages get stable ids. The record holds the summary and the ids it covers. It is committed with a compare-and-set in the same transaction that removes the covered messages from storage. `llm_view` places the summary before the uncovered messages. | Rewriting `llm_messages` in a turn's local state conflicts with the per-turn merge in two ways. `_merge_messages` takes other turns' messages from storage, so the next store brings the covered messages back. A summary message tagged with one turn would also be placed by that turn's start time. A record has no position in the transcript, and its commit changes storage directly. |
| C-4 | **The summariser uses the loop's own model alias** by default (`medium` for the client-agent, `vision` for gmsh, `large` for build123d), overridable per compactor. | Exact engineering values matter more than the cost of one extra call per compaction. |
| C-5 | **The context window comes from the profile YAML first** (`model_info.max_input_tokens` per alias, LiteLLM's own config format), then `litellm.get_model_info` for the provider model, else unknown. With an unknown window there is no proactive trigger; only overflow recovery runs. | litellm's built-in map is wrong or missing for most of our profiles (section 1), and the deployment decides which model sits behind a flavour. |

## 4. Architecture

```mermaid
flowchart TB
  subgraph SDK["prometheus_api.llm_client"]
    CW["context_window(alias)<br/>LLMContextWindowError"]
    TB["budget.py<br/>ContextBudget, estimate_tokens"]
    CP["compaction.py<br/>Compactor, CompactionRecord, project"]
    CH["Compactor.chat()<br/>loop helper"]
    CW --> TB --> CP --> CH
  end
  CA["client-agent<br/>agent_loop._advance + conversation_store"]
  PO["OrchestratorBase<br/>(after refactor step 5)"]
  GM["gmsh meshing_loop"]
  BD["build123d DesignSession.run"]
  CP --> CA
  CP -.-> PO
  CH --> GM
  CH --> BD
```

Two layers, both in the SDK:

- **`compact()`** is the core. It takes a message list, a budget, the previous
  summary and which messages may be summarised, and returns a
  `CompactionRecord` (JSON-serialisable) or raises `CompactionFailed`. It
  changes nothing in place. The orchestrator uses this layer, because it must
  persist the record its own way ([section 7](#7-orchestrator-integration)).
- **`Compactor.chat()`** is a loop helper for in-process loops that own a local
  list. Before each call it checks the budget, compacts and replaces the list
  in place when over the threshold, calls the model, and on a context-overflow
  error compacts and retries once. gmsh and build123d use this layer
  ([section 9](#9-specialist-loops)).

### 4.1 Interface sketch

```python
from prometheus_api.llm_client import ContextBudget, Compactor

budget = await ContextBudget.afor_alias(llm, "vision", reserve_output=4096)  # for_alias: sync client
# budget.window, budget.threshold (70 %, at most 400,000), budget.hard_limit (90 %), budget.tail_tokens

compactor = Compactor(
    llm,
    model="vision",                      # C-4: the loop's own alias, also for the summary
    pinned=lambda index, message: index < 2,  # never summarised (system, task, reference images)
    instructions=DOMAIN_RULES,           # extra rules for the summary prompt
    state_digest=lambda: digest(state),  # pasted into the summary verbatim
    describe_result=None,                # (tool_name, message) -> stub text; default: the first line
)

# In-process loop (gmsh, build123d): replaces the contents of `messages` in place
# when it compacts; pinned and tail entries stay the same objects.
response = await compactor.chat(messages, budget=budget, tools=TOOLS)
# At a point where older context has just lost its value (a kernel restart):
await compactor.compact_in_place(messages, budget=budget, force_summary=True)

# Orchestrator: returns a record to commit; `view` is left alone.
view, sources = llm_view(merged["llm_messages"], stored_record)
record = await compactor.compact(
    view,                                # the provider-valid list llm_view builds
    budget=budget,
    previous=stored_record,              # the newest committed record, for an iterative update
    eligible=lambda index, message: is_closed(sources[index]),
)
```

`ContextBudget`, `UsageAnchor`, `estimate_tokens`, `message_groups`, `select_tail`,
`stub_tool_results`, `Compactor`, `CompactionRecord`, `CompactionFailed`,
`project`, `summary_message` and `is_summary_message` are exported from `prometheus_api.llm_client`. The module imports
the client only under `TYPE_CHECKING`, like `tools.py` (REQ-014-12).

## 5. Measuring and triggering

### 5.1 Context window

- `LLMClient.context_window(alias)` / `AsyncLLMClient.context_window(alias)`
  returns `max_input_tokens` for the alias, or `None` when unknown.
- Lookup order: the alias's `model_info.max_input_tokens` in the selected
  profile YAML; then `litellm.get_model_info(provider_model)["max_input_tokens"]`;
  then `None`.
- `FallbackModelConfig` gains `max_input_tokens`, and `load_fallback_models`
  (`sdk/prometheus_api/llm_client/config.py`) reads it. Today both ignore
  `model_info`.
- The proxy path has no provider model, and its `registry` profile holds only
  `proxy_url`, so there the window is `None`. The platform rejects that
  profile anyway. gmsh still defaults to it
  ([section 9](#9-specialist-loops)).
- Profile values come from the provider's documentation for the deployed
  model, never from litellm's map. Step 1 can source one profile that way:

  | Profile | Window comes from | Input tokens |
  | --- | --- | --- |
  | `anthropic` | YAML, from Anthropic's model table | 1,000,000 |
  | `inl_litellm` | litellm's map (1.106.6) | 200,000 |
  | `openai`, `anl_asksage` | litellm's map (1.106.6) | 922,000 (272,000 for `gpt-5.4-nano`) |
  | `amsc`, `genesis`, `inl_hpc`, `ollama` | unknown | – |

- The last row's models are named by their gateway or served locally, so
  only the profile owners know their windows (Q-6). Until they add
  `model_info`, those profiles get overflow recovery only.

### 5.2 Token estimate

- **Anchor on real usage.** After every call the loop records
  `usage.prompt_tokens` (read through the SDK's usage normaliser when that
  lands; see [section 12](#12-open-questions)) together with how many messages it covered.
- **Estimate the rest.** Messages added since the anchor are counted with
  `litellm.token_counter(model=provider_model, messages=...)` when it works,
  falling back to characters / 4. An image block counts a fixed 1,600 tokens.
  Tool schemas are counted once per budget.
- **Edits invalidate the anchor.** After a compaction, or when the record or
  the view changed since the anchor, the whole view is estimated instead.
- **Calibrate the estimate.** A local count is not the provider's count: in
  the live run the provider counted 1.53 to 1.57 times LiteLLM's tokenizer
  and 2.1 times the four-characters rule (Q-8). A budget therefore carries a
  `calibration`, the provider's count of a request over the local count of
  the same request, and multiplies every local count by it.
  `budget.calibrated(response, messages, tools=...)` learns it from a call.
  `Compactor.chat` does so after every call that reports its usage. The
  thresholds themselves are not scaled: they are the provider's tokens.
- **One estimator for everything.** The trigger, the tail selection and the
  no-growth check all use `estimate_tokens`, so they cannot disagree about what
  fits. (Hermes saw 2–15× undercounts on parallel tool calls when two
  estimators were mixed.)

### 5.3 Thresholds

With `usable = window − reserve_output`:

| Threshold | Default | Effect |
| --- | --- | --- |
| `threshold` | 70 % of `usable`, or the trigger in tokens where that is lower: `threshold_tokens`, and 400,000 without one | Compact before the next call. |
| `threshold_tokens` | not set | A trigger in tokens, set by the loop or its deployment. It takes the place of the 400,000, never raises `threshold` above the window's share, and is the whole `threshold` when the window is unknown. |
| `hard_limit` | 90 % of `usable` | If compaction failed or was not allowed, stub tool results in the view only, then call anyway. |
| overflow | provider says no | `LLMContextWindowError`: summarise even when the estimate is under `threshold` (or stub, if this call already tried a summary), retry once, then fail. |
| `tail_tokens` | `clamp(5 % × window, 8K, 25K)`, at most half of `threshold` | The most a compaction keeps verbatim at the newest end. |
| `tail_for(kept)` | `min(tail_tokens, (threshold − kept) / 2)`, never below 0 | The tail of a list in which `kept` tokens stay through a compaction ([section 6.1](#61-what-may-be-touched)). |
| `summary_tokens` | `clamp(2.5 % × window, 1.5K, 3K)`, at most an eighth of `threshold` | The length the summariser is asked to stay within. |

- **The default is the window's share, capped at 400,000 tokens.** The cap
  is the SDK's `DEFAULT_THRESHOLD_TOKENS` (Q-7, decided 2026-12-18). It
  applies to windows above 575,524 tokens: a 200,000-token model compacts at
  137,132, a 1,000,000-token model at 400,000 and not at 697,132.
  - No small number of tokens is built in. A deployment that wants to
    compact earlier sets the trigger in tokens: the client-agent reads
    `ORCHESTRATOR_COMPACTION_THRESHOLD_TOKENS`
    ([section 7.3](#73-who-compacts-and-when)), and an agent loop passes
    `threshold_tokens` to its budget.
  - A trigger that is set takes the place of the 400,000, so it may also be
    later than that. It is never above the window's share.
  - `hard_limit` stays the window's: it is about what the provider accepts,
    not about when to tidy up.
  - The number is compared with the budget's estimate, which is calibrated
    to the provider's count ([section 5.2](#52-token-estimate)). Before
    that was built, the provider counted about 1.55 times the local count
    and about three requests in ten went above the trigger (Q-8).
  - `tail_tokens` and `summary_tokens` keep their caps of half and an
    eighth of `threshold`, so a low trigger gets a short tail and a short
    summary, as a small window does.
  - Nothing measured supports the 400,000: no benchmark run reaches that
    size (Q-7).
- The incompressible floor (system prompt + tool schemas + pinned messages) is
  measured once. If the floor alone is above `threshold`, compaction is turned
  off for that budget and a warning is logged, so it does not re-fire on
  every call.
- **Anti-thrash.** A compaction that leaves the next real `prompt_tokens`
  above `threshold`, or that fails, sets a mark: that size plus
  `retry_tokens` (half of `tail_tokens`). The compactor does not compact
  before a call until the list is estimated above the mark. New messages
  fill the tail first, so less growth than that leaves little more to take
  out than the last attempt found. A compaction that gets under `threshold`
  removes the mark, and overflow recovery ignores it. The orchestrator keeps
  the mark per conversation, in the record
  ([section 7.2](#72-the-compaction-record)).
  - An earlier version stopped for good after two such compactions in a
    row. In the pilot that ended compaction by call 22 of 69, and every
    later list grew unchecked ([evaluation](context-compaction-eval.md)).

### 5.4 Overflow detection

`LLMContextWindowError(LLMProviderError)` is raised when the provider rejects
a request for its size.

- **Direct path:** in `_raise_if_provider_error`
  (`sdk/prometheus_api/llm_client/client.py`), which has the litellm
  exception. `_provider_error` does not receive it. The error is raised when
  the exception is a `ContextWindowExceededError` or its body matches.
- **Proxy path:** in `_check_proxy_response`, which has the full response
  body.
- **A body matches** when the status is 400 or 413 and the text contains one
  of `ContextWindowExceededError`, `context_length_exceeded`,
  `context length`, `context window`, `maximum context`,
  `maximum model length`, `prompt is too long`, `input is too long` or
  `too many input tokens`.
- **A 429 never matches.** Our `-awsgov` models run on Bedrock, whose
  throttling message is "Too many tokens, please wait…".
- The check reads the full body before `summarize_body` clips it to 300
  characters.

## 6. The compaction algorithm

### 6.1 Groups and what may be summarised

- `message_groups(messages)` splits a provider-valid list into groups: a user
  message, an assistant message with all of its tool results, or a plain
  assistant message. A group is never split.
- A group is **eligible** when the caller's `pinned(index, message)` callback
  is false and its `eligible(index, message)` callback is true for all of the
  group's messages. In-process loops pass no `eligible` callback; the
  orchestrator passes one ([section 7.3](#73-who-compacts-and-when)).
- The **tail** is the newest run of groups that fits `budget.tail_for(kept)`,
  chosen newest first. It always contains the newest unpinned group, even
  when that exceeds the tail budget. A pinned group costs the tail nothing.
- `kept` is what a compaction leaves where it is: the system prompt, the tool
  schemas of the call, the pinned messages and the summary. The summary
  counts as the longer of the one in the list and `summary_tokens`, because
  a summariser that overran the length once does so again. The tail takes
  at most half of what `kept` leaves under `threshold`. A compacted list can
  then grow by as much as its tail holds before the next compaction, and a
  large system prompt shrinks the tail and not the room to work in. With
  the full `tail_tokens` a 16K window was over its threshold on 38 to 62 %
  of the calls of the pilot conversations
  ([evaluation](context-compaction-eval.md)).
- With `keep_last_exchange=True` (the orchestrator) the tail also reaches
  back to the newest unpinned user message and to the last plain assistant
  answer. In-process loops leave it off. There a user message or a plain
  answer appears only on render, idle or nudge turns, so the rule would
  stretch the tail back over most of the run. They pin the task instead.
- The **head** to summarise is every eligible group before the tail.
  Ineligible groups before the tail are kept verbatim, in their order, between
  the summary and the tail.

### 6.2 Phase 1: deterministic stubs

Before any LLM call, every tool result in the head becomes a one-line stub,
and every image block becomes a text placeholder:

```
[run_thermal_analysis] succeeded → artifacts a1b2… (application/x-exodus) "Peak temperature 612 K"
[corrosion_rate] FAILED: solver diverged at step 412
[radiation_dose] needs_approval → REJECTED by user, not run; do not retry
[image img-3 omitted]
```

- Stubs keep the tool name, the status, every artifact id with its MIME type
  and the first line of the summary. FAILED and REJECTED stay visible, or the
  model reports success it never had.
- The caller's `describe_result(tool_name, message)` callback words the stub
  when the results have a known shape. The client-agent's callback reads the status, artifacts
  and summary that `_compact_result` stored. The default keeps the tool name
  and the first line of the result.
- Tool-call arguments are never rewritten.
- A result identical to an earlier one becomes `[tool] same result as above`.
  It is never removed, because every call needs its own result.
- If the stubbed list fits under `threshold`, phase 1 is the whole
  compaction. No summary call is made, and the record keeps the previous
  summary unchanged ([section 7.2](#72-the-compaction-record)).

### 6.3 Phase 2: one summary call

The head (stubbed, then serialised as plain text with roles) and the previous
summary go to one call on the compactor's model. No tools are passed.

The summariser is told how long the summary may get: half as many words as
`summary_tokens`, for a first summary and for an update alike, and which
content to shorten first (the oldest completed calls; what the user stated,
corrected, decided or left open goes last). Without that bound a summary grew
with every generation ([benchmark, section 8](context-compaction-eval.md#8-pilot-results-2026-12-17)).
The call's `max_tokens` is 16,000, or what the window leaves after the
request when that is less. It only stops a reply that runs away: a model
overruns a word limit, numbers and ids take more tokens than the estimate
assumes, and some models think before they write. With an unknown window no
`max_tokens` is sent.

```text
## Goal
## Constraints & Requirements   ← user-stated constraints QUOTED VERBATIM
## Completed Calls              ← N. tool(key args) — outcome [artifacts: id, id]
## In Progress / Open
## Key Decisions (and why)
## Errors & Fixes               ← quote user corrections
## Resolved Questions           ← with the user's answers
## Critical Values              ← numbers WITH UNITS, ids, parameters — exact, never paraphrased
## Next Steps
```

- With a previous summary the prompt says: "Update this summary. PRESERVE every
  item, ADD the new information, continue the numbering." The result replaces
  the previous summary; summaries are never stacked.
- `instructions` from the caller are appended (for example gmsh's "entity tags
  are queried, never cached; never record a tag number as a fact").
- **Code-filled sections**, appended after the LLM output, never generated.
  The record keeps `summary` (the summariser's text alone), `anchors` and
  `state` apart, and `summary_message` joins them. An update therefore hands
  the summariser only its own earlier text:
  - `## Anchors`: every artifact id, `deeplynx://` URI and tool name in the
    head, merged with the previous record's list. Each kind keeps only its
    newest 100 entries. In the client-agent, older artifacts stay listed in
    the system prompt's artifact catalog, which has no cap.
  - `## State`: the caller's `state_digest()`, verbatim.
- **Checks.** The summary is rejected, and `CompactionFailed` raised, when the
  output is empty, `finish_reason == "length"`, the response has tool calls, or
  the projected list is not smaller than the input. `<think>` blocks are
  stripped, and the text goes through `redact_secrets`.
- **The record is required.** A list that already holds a summary message is
  compacted only with the record that made it (`previous`). Without it
  `compact` raises `CompactionFailed` and makes no call, because the summary
  message also carries the code-filled sections.
- An error of the summary call itself (provider error, overflow) is not
  wrapped. The caller treats it like `CompactionFailed`
  ([section 7.3](#73-who-compacts-and-when)).
- The summary call goes through `llm.chat` like every other call, so
  whatever records the usage of a loop's calls records it too. The
  client-agent keeps no usage totals today.

### 6.4 Placement

`project(messages, record)` returns
`[leading pinned..., summary message, kept groups..., tail...]`. The summary
goes before the first message that is neither a system message nor pinned
(`record.insert_at`), and replaces any earlier summary message. Everything
else keeps its order:

- The summary is its own `user` message with string content:
  `"[CONTEXT SUMMARY — reference only. Earlier turns were condensed. Your tools
  remain fully active.]\n\n{summary}\n\n[END OF SUMMARY]"`.
- The summary is never merged into a neighbour and never put in the system
  prompt, so the system prompt can become cache-stable later.
- Because the content is a string, neither agent's image pruning touches it.
  gmsh's `_prune_old_images` treats every list-content user message as a
  render. build123d's `_drop_old_images` rewrites every unpinned list-content
  user message.
- A pinned message later in the list keeps its place among the kept groups.
- Pinned and tail messages are the same objects as in the input, not copies.
  build123d recognises its reference-image message by identity
  (`message is keep`), and that check still works.
- **Valid** means:
  - each tool result comes directly after the assistant message that called
    it;
  - every call is answered, and there are no orphan results;
  - no message is empty;
  - the first message after the system prompt is a user message.
- Roles do not strictly alternate. The summary can sit next to a pinned or
  kept user message. Today's `llm_view` already produces two user messages in
  a row, for example when a failed turn leaves a bare user message. litellm
  merges consecutive user messages for Anthropic; see Q-5 for strict chat
  templates.

## 7. Orchestrator integration

### 7.1 Message ids

- Every message the current turn adds to `llm_messages` gets `msg_id`
  (`m_<hex12>`). It is assigned in `store_conversation` where `turn_id` and
  `turn_started_at` are, and only on messages that carry this turn's
  `turn_id`. A blanket `setdefault` over all local messages would give older
  messages ids that exist only in this turn's copy and never match storage.
- Messages stored before this change have no id. They are never covered. With
  the flag off they age out through `trim_transcript`; with it on they stay
  for as long as the conversation is stored
  ([section 7.4](#74-what-stays)). No migration (breaking changes are fine).
- `llm_view(messages, record)` strips the bookkeeping tags as it does today.
  It also returns a parallel `sources` list holding each view message's
  `msg_id` and `turn_id`, so `compact()` can name what it covered.
- A made-up `not_executed` result has no stored message. It takes its
  assistant message's entry, so the pair is eligible or ineligible together
  ([section 8.2](#82-superseded-calls)).

### 7.2 The compaction record

`state["compaction"]`, stored in `conversation:{id}` next to `llm_messages`:

```json
{
  "generation": 3,
  "based_on": 2,
  "summary": "## Goal\n...",
  "covered_ids": ["m_3f…", "m_91…"],
  "anchors": {"artifact_ids": ["…"], "uris": ["deeplynx://…"], "tools": ["…"]},
  "state": null,
  "tokens_before": 151230,
  "tokens_after": 38410,
  "model": "medium",
  "created_at": 1765800000.0,
  "turn_id": "t_…",
  "retry_above": null
}
```

- `generation` numbers committed records 1, 2, 3, … `based_on` is the
  generation the record was built on (0 for the first).
- `summary` is the summariser's text alone. `anchors` and `state` (the
  caller's `state_digest()`, unused by the client-agent) are stored beside it
  and joined to it only in the summary message.
- `created_at` is for display only. Wall clocks differ between replicas, so it
  never decides anything.
- `covered_ids` lists the messages this generation covered. Earlier
  generations' messages are already gone from storage, so the list does not
  grow from one compaction to the next.
- `retry_above` is set when the result was still estimated above
  `threshold`: `tokens_after` plus `retry_tokens`. No turn compacts the
  conversation proactively before its request is estimated above that
  ([section 5.3](#53-thresholds)). A compaction that gets under `threshold`
  stores `null`.
  - It uses the estimate, not the next call's `prompt_tokens`. The record is
    committed before that call returns, and the estimate is the one the
    trigger uses. Since step 6i that estimate is calibrated, so the mark is
    in the provider's tokens.
  - Overflow recovery compacts whatever the mark, and its record stores
    `null` when it gets under `threshold`.

**Commit.** `conversation_store.commit_compaction(conv_id, record, stubs)`
is one `_update_conversation` transaction (`WATCH`/`MULTI`, like every
store):

1. If the stored record's generation is no longer `based_on`, or nothing is
   stored, write nothing and discard the new record. Only the summary call is
   lost, never a message.
2. Otherwise write the record.
3. Remove the covered messages from the stored `llm_messages`.
4. Replace each stubbed tool result's content with its stub, keeping its
   `msg_id` and tags.

- The stubs and removals live in storage, so a phase-1-only compaction also
  shrinks the stored document. The record does not have to carry them.
- Only a tool result is rewritten. `llm_view` names a made-up result by its
  assistant message's id, and that message must keep its calls.
- The commit touches no other field. It takes no part in which turn owns the
  conversation's state (`state_turn_id`).
- Steps 3 and 4 are `compacted_messages(messages, record, stubs)`, which the
  merge and the compacting turn's local state use too.

With the conversation record on
([section 13](#13-conversation-record-in-deeplynx)), step 3 removes only
messages that DeepLynx has acknowledged.

**Merge.** `merge_conversation` takes `compaction` from whichever side,
stored or local, has the higher `generation`. It does this whatever side
owns the other top-level fields (`newer_owner`). Today `merged = dict(local)`
would let an older turn write its old record over a newer one.

- Commits are compare-and-set, so generations form one chain, and the higher
  record already covers everything the lower one did.
- The merge also drops any message in the winning record's `covered_ids`. A
  turn's own local copy can still hold one ([section 8.3](#83-concurrent-turns)).
- Then, with the flag off, `trim_transcript` runs as before.

`llm_view(messages, record)` drops messages in `record["covered_ids"]` (a
running turn's local copy can still have them) and places the summary as in
[section 6.4](#64-placement).

### 7.3 Who compacts, and when

- In `_advance`, before each LLM call: build the view, estimate it, and if it
  is above `threshold`, compact. `ORCHESTRATOR_COMPACTION` turns this on
  (default off; `runtime.compaction_enabled()` reads it per call). The steps
  are under "The trigger" at the end of this section.
- **The estimate is in the provider's tokens.** After each call that reports
  its usage the turn calibrates its budget
  ([section 5.2](#52-token-estimate)) and keeps the ratio with the model it
  was measured on in `state["token_calibration"]`
  (`{"model", "ratio"}`), next to the record. The next turn's budget starts
  from it, so its first call is measured as its later ones are. A ratio kept
  for another model is ignored.
  - The field merges like the other top-level fields: the turn that owns
    the state writes it. A turn that loses that merge loses its ratio and
    the conversation keeps the other turn's.
  - The record's `tokens_before`, `tokens_after` and `retry_above` are
    calibrated estimates as well.
- **The task in progress is never summarised.** `state["task_turn_ids"]`
  lists the turns of the task in progress. `begin_user_turn` sets it to the
  current turn (`task_tracking.current_turn()`). A resume (form answers,
  approval, free-text reply) appends the current turn.
  - A resume runs under a new turn id. Without this list, the paused turn's
    opening messages would look like an old, finished turn.
  - The list only works if every entry point begins a turn. The catalog's
    `POST /workflows/{id}/start` (`_workflow_start_endpoint`) calls `chat()`
    without `task_tracking.begin_turn`. Each of its stores then gets a fresh
    one-off turn id (`_current_turn`), which no list can name. Step 0 fixes
    that.
- **Open calls are never summarised.** A group with a call in `pending_calls`
  is ineligible.
- **Other turns need no check.** A running turn stores no `llm_messages`
  until it ends or pauses. `_store_turn_start` stores before
  `begin_user_turn` appends the user message. Any request that finds stored
  `pending_calls` is routed as a resume (`chat_flow.py`). So every other
  turn's messages in the loaded state belong to a turn that ended or paused,
  and the `pending_calls` rule catches a paused one.
- **One exception.** When a workflow starts over a pending call,
  `apply_reply` and `commit_batch` run before `_start_user_turn`. Its store
  therefore writes closed tool results tagged with the running turn. A
  concurrent fresh turn can cover them. Nothing is lost: the summary has them,
  and the merge drops the running turn's local copies
  ([section 8.3](#83-concurrent-turns)).
- The client-agent's `eligible` callback
  (`may_summarise(sources, state, stored)`) is therefore true when all of
  these hold:
  - the message's `sources` entry has a `msg_id`;
  - its `turn_id` is neither the current turn nor in `task_turn_ids`;
  - it neither makes nor answers a call in `pending_calls`. `llm_view` gives
    an open call a made-up result, and that result must stay with its call.
- `task_turn_ids` merges like `pending_calls` and the other top-level fields
  (`merge_conversation`): the turn whose pending input the user answers next
  owns it.
- The callback reads two states: the compacting turn's own, and the stored
  document it merged into (below). Storage can hold a pause that the turn's
  copy has never seen.
  - The stored `pending_calls` always count.
  - The stored `task_turn_ids` count only while the stored document has
    pending calls. Without them the list names a task that has ended.
    `_store_turn_start` stores before `begin_user_turn` starts the new list,
    so during a turn storage still names the turn before it. Counting that
    list would keep the newest finished turn out of every compaction.
  - The stored list never names a turn that is running, so the current turn
    is always refused.
- The client-agent's `describe_result` reads the JSON that `_finish` stored:
  `FAILED: <error>`, `REJECTED by the user, not run`, `not executed: …`,
  `the user answered: …`, or `<status> → artifacts <id> (<mime>) "<summary>"`.
  It also keeps `inputs`, the values the user or the context supplied after
  the model's call, because no tool-call argument has them.
- **One compactor per conversation.** Before compacting, the turn takes
  `compaction-lock:{id}`: a random token, set with `SET NX PX` for 120 s.
  Only the token's owner can release it, after the commit. If the lock is
  taken, the turn stubs in the view only for this call and compacts on a later
  one.
  - The lock only saves duplicate summary calls; correctness comes from the
    compare-and-set commit. A summary call that outlives the lease costs at
    most one wasted call.
  - The key must not start with `conversation:`. The backend's history
    fallback scans `conversation:*` and parses every value as a conversation
    (`backend/app/conversation_state.py`). One lock value would empty the
    whole Chat History list.
  - **Valkey ACL (decided 2026-12-17).** ADR-004 section 7.3 limits the
    client-agent's Valkey ACL user to `conversation:*`, `tasks:*` and its
    capability cache, and ADR-005 section 2.4 repeats that list. This design
    adds `compaction-lock:*` to it. The amendment is recorded as ADR-004
    section 10, and ADR-005 section 2.4 lists the pattern. The ACL user is not
    built yet (PPLT-349). It must carry the pattern from its first version, or
    taking the lock fails with `NOPERM`.
  - The key pattern is the whole amendment only if the lock is released
    without a Lua script. redis-py's `Lock.release` runs one (`EVALSHA`, and
    `SCRIPT LOAD` when Valkey has not cached it), and the ACL pattern that
    ADR-004 section 7.5 points to withholds the `@scripting` category. Nothing
    else in the client-agent runs a script. So the release is a
    compare-and-delete in a `WATCH` / `MULTI` transaction (`GET`, then `DEL`
    if the token is still the turn's own), the same commands the conversation
    store already uses (step 6e). This is proposed, and ADR-004 section 10.4
    lists it as open.
- **Build on the newest state.** After taking the lock, the turn re-reads the
  stored document and merges its own state into it, as `store_conversation`
  would, without writing (`merged_with_stored`). It rebuilds the view and
  `sources` from the result, then compacts that view with the stored record
  as `previous`. So it never summarises again what the stored record already
  covers.
  - The turn's own messages go last in that view. Storage orders the turns'
    blocks by turn start, so a turn that started later and has stored already
    comes after this one's block. The next LLM call must still end with this
    turn's messages. A store is not affected: it takes other turns' messages
    from storage.
  - The estimates count the system prompt and the tool schemas of the next
    call. The system message has no stored message behind it, so it is never
    summarised.
  - When the stored record is newer than the turn's own, the turn takes it
    and the merged transcript, whatever becomes of its own compaction. Its
    copy held messages that record covers, so its estimate was too high.
    `compact_transcript` returns true whenever the turn's record or
    transcript changed.
- **When there is nothing to do.** No summary call is made when no group
  before the tail is eligible, when nothing is stored (there is no document
  to commit to), or outside a turn (nothing then marks the request's own
  messages).
- **Commit.** The record is committed with the compare-and-set of
  [section 7.2](#72-the-compaction-record) right after compaction, so a crash
  before the turn's own store does not lose the paid summary. On success,
  local state takes the committed record and the compacted transcript, and
  the turn's next `store_conversation` carries the same generation.
- **Failure.** On `CompactionFailed`, a summariser error or a lost
  compare-and-set, the turn logs a warning, stubs in the view only and
  continues. Its state and the stored document stay as they were. With the
  flag on nothing else shortens the stored transcript
  ([section 7.4](#74-what-stays)).
- **Overflow recovery.** `compact_transcript(..., force_summary=True)`
  summarises even when stubs alone would fit the budget. Step 6d uses it
  when the provider refuses a request that the budget allowed.
- **User-visible status.** `store_status_update(conv_id, "Condensing earlier
  turns.")` once the turn holds the lock and has something to compact.
  "Deciding the next step." follows right before each model call.

**The trigger.** `agent_loop._ContextKeeper`, one per `_advance`:

1. **Budget.** `ContextBudget.afor_alias(llm, "medium", reserve_output=4096,
   threshold_tokens=runtime.compaction_threshold_tokens())`, looked up once.
   The reserve is the loop's `max_tokens`. The trigger in tokens is
   `ORCHESTRATOR_COMPACTION_THRESHOLD_TOKENS`: not set by default, and a
   value that is not a positive whole number stops the service at startup.
2. **Estimate.** The system prompt, the view and the tool schemas. The
   previous call's `prompt_tokens` anchors it while the messages that call
   counted still start the view. The system prompt is not compared: it gains
   a line per new artifact, which the next call's count picks up.
3. **Above `threshold`:** `compact_transcript`, when compacting can help:
   - the system prompt and the tool schemas alone are under `threshold`
     (checked once, with one warning);
   - the request is estimated above the record's `retry_above`, when it
     has one. That comparison uses the plain estimate, as the mark does,
     and not the provider's count;
   - the request has grown by `retry_tokens` since an attempt of this
     request that changed nothing. An attempt changes nothing when no
     closed turn is left, another turn holds the lock, or the summary fails.
4. **Still above `hard_limit`:** send a copy with the tool results before
   the tail stubbed. The copy is never stored, so it may stub the task in
   progress ([section 8.5](#85-a-turn-larger-than-the-budget)). Its tail is
   the newest `tail_tokens` only, whatever the system prompt takes. It does
   not reach back to the user's request as a compaction's tail does: a stub
   rewrites tool results only, and the request of a long task is its first
   message.
5. **The provider refuses the request for its size:**
   `compact_transcript(force_summary=True)`, then stub the copy, and send
   once more. If that changed nothing, or the provider refuses again, the
   turn ends with an error that names the context window. A record committed
   on the way stays.
6. A stubbed copy anchors nothing, because the next call starts from the
   view.

### 7.4 What stays

- **`trim_transcript` does not run while the flag is on and something
  triggers a compaction.** Decided 2026-12-18 (step 6g,
  `bounded_transcript`). With the flag off it runs as it does today, at 80
  messages.
  - With the limit in place, 21 of 30 live conversations never wrote a
    summary and kept no more than without compaction: stubs hold the
    tokens near the trigger while the message count reaches the limit
    ([live results](context-compaction-eval.md#102-the-message-trim)).
  - Without it, compaction is what bounds the stored transcript.
  - **Where nothing triggers a compaction, the limit stays** (decided
    2026-12-18, step 6j). That is a model whose context window is unknown
    in a deployment that sets no `ORCHESTRATOR_COMPACTION_THRESHOLD_TOKENS`:
    the budget's `threshold` is `None`. The turn's keeper notes it in
    `state["compaction_trigger"]` when it builds its budget, and logs a
    warning once per conversation. `bounded_transcript` trims while the
    field is `False`. The overflow recovery of
    [section 5.3](#53-thresholds) still runs there.
    - The field is `None` until a loop with the flag on has looked, and a
      turn's first user message is added before it looks. So the first
      turn after the flag is turned on, or after a deployment stops
      declaring a window, bounds that one message under the earlier
      answer. Its loop steps use the new one.
    - It merges like the other top-level fields: the turn that owns the
      state decides.
  - Not covered by the guard: a system prompt and tools that alone exceed
    the trigger. Compaction is then off for the conversation (a warning is
    logged), the limit is not, and the transcript grows until the provider
    refuses a request.
- `recent_skill_inputs` and the artifact catalog in the system prompt are
  unchanged; they already survive compaction because they are rebuilt from
  `conversation_history` and `context.artifacts`.
- `hooks.run_on_turn` still sees the turn's local `llm_messages`. Passing
  the record to `on_turn` as well is part of step 7.

### 7.5 After the refactor

Refactor step 4c copies the loop (`advance` and the functions it calls) into
`prometheus_api.orchestration`. `llm_view`, `trim_transcript` and
`commit_batch` are among them, and the compaction calls go with them. Step 5
moves the client-agent onto the base class, which gains:

- a `compactor` class attribute (default: the loop's own LLM flavour),
- a `summary_instructions` hook, so a domain sub-orchestrator can add its own
  rules (for example "keep mesh parameters verbatim"),
- `LoopStateStore` persisting the record next to the transcript.

The Valkey lock and the per-turn merge stay in the client-agent's
`ConversationLoopStore`. A sub-orchestrator's loop belongs to one A2A task, so
it has no concurrent turns and needs no lock.

Sub-orchestrator state lives in the backend agent-state API with a 256 KB cap
([request-scoped §6.3](request-scoped-agent.md)). The commit removes covered
messages and writes stubs into the stored messages. That keeps the stored
transcript near the token budget, and so keeps the state under that cap.

## 8. Edge cases

### 8.1 Paused turns

A turn paused for a form, an approval or a specialist `INPUT_REQUIRED` keeps
its open group: the calls are in `pending_calls`. When the user answers, the
resuming turn is added to `task_turn_ids`, so the paused turn's request and
earlier steps stay verbatim while the task continues.

### 8.2 Superseded calls

`llm_view` gives a call that never got a result a made-up `not_executed`
result. In `sources` that result takes its assistant message's `msg_id` and
`turn_id` ([section 7.1](#71-message-ids)).

- Once the call is no longer in `pending_calls` (it was superseded), the pair
  is eligible like any other group. It is stubbed as
  `[tool] not executed (superseded)`.
- When the group is covered, the commit removes the assistant message, and
  the made-up result goes with it.
- A superseded call therefore never blocks compaction.

### 8.3 Concurrent turns

- **Two turns pass the threshold.** The lock lets one compact; the other
  stubs for that call. If the lease ran out and both compact, the
  compare-and-set commits one record and discards the other. Both stores then
  merge the committed record, because it has the higher generation.
- **A turn was running during another turn's compaction.** It had nothing in
  storage yet, so none of its messages can be covered (apart from the
  workflow case in [section 7.3](#73-who-compacts-and-when)). When it stores,
  the merge keeps the higher generation and drops only covered messages.
- **A turn loaded the state before the compaction.** It still holds covered
  messages locally, and its own loop keeps seeing them until it reloads or
  compacts, which rebuilds the view from storage. Its store cannot bring
  other turns' messages back, because the merge takes those from storage. For
  its own messages, the merge drops any in the winning record's
  `covered_ids`.

### 8.4 Missing usage

Some providers omit `usage`. The estimate then covers the whole view every
time, and nothing calibrates it: the trigger is then held in local counts,
which the provider may count as half as much again or more
([section 5.2](#52-token-estimate)).

### 8.5 A turn larger than the budget

When the task in progress alone is above `threshold`, nothing in it is
eligible. The loop stubs that task's older tool results **in the view only**
(never persisted) and continues. Overflow recovery stays as the last resort,
and a turn that still overflows ends with a clear error naming the context
limit. Summarising a turn's prefix ("split-turn summary") is left for a later
version.

## 9. Specialist loops

`Compactor.chat` replaces each agent's bare `llm.chat` call. Each agent pins
what must never be summarised and adds a state digest.

| | gmsh meshing agent | build123d CAD agent |
| --- | --- | --- |
| Model | `vision` (`MESHING_LLM_MODEL`) | `large` (`CAD_MODEL_ALIAS`) |
| Pinned | system prompt, task message | system prompt, first user message, reference-image message |
| Instructions | Entity tags are queried, never cached; never record a tag number as a fact. | Image ids name files on disk; keep every `img-N` the `finish` call may cite. |
| State digest | Saved meshes (basename, quality, iteration), steps and seconds left, consecutive timeouts | Path of `model.py`, extracted parameters, last measurements, last error kind |
| Extra trigger | `compact_in_place(force_summary=True)` at a kernel restart, which already wipes the gmsh model | – |

- Each agent keeps its own image pruning; the compactor's image placeholders
  apply only to summarised messages.
- `Compactor.chat` replaces the contents of the agent's list in place. Pinned
  messages stay the same objects, and the summary is a string-content user
  message, so neither agent's pruning breaks it
  ([section 6.4](#64-placement)).
- gmsh defaults to `LLM_CONFIG_PROFILE=registry` (its `docker-compose.yml` and
  `.env.example`), where the window is unknown
  ([section 5.1](#51-context-window)). Step 8 moves that default to a direct
  profile. Until then gmsh gets overflow recovery only.
- Both agents build `FROM` `PROMETHEUS_API_BASE_IMAGE_HASH` and pin no hash of
  their own.
  - Under the platform they take its hash, so step 5 reaches them with no
    dependency change.
  - Built on their own, they default to `latest` of their default
    repository. For gmsh that is `containers.github.inl.gov/genesis/prometheus_api`,
    which also needs the new SDK image.
- Both live in their own repositories (on github.inl.gov); their changes are
  separate PRs there.

## 10. Testing

- **SDK unit tests** for every pure function: grouping, tail selection, stubs,
  projection, the anchor merge, the no-growth check, the threshold maths and
  the floor check. The summariser is a fake client returning fixed text.
- **Provider validity.** A property-style test builds random valid
  transcripts (parallel calls, superseded calls, images), compacts at random
  budgets and asserts that the projection is valid as defined in
  [section 6.4](#64-placement). It also asserts that pinned and tail entries
  are the same objects as in the input.
- **Overflow.** Fake litellm raises `ContextWindowExceededError`; the proxy
  path returns a 400 with an overflow body longer than 300 characters. Both
  map to `LLMContextWindowError`, and `Compactor.chat` retries exactly once.
- **Client-agent.** The `assert_transcript_valid` helper runs on every
  projected view. The tests cover:
  - Two concurrent turns where one compacts: the other turn's messages
    survive, both stores keep the same record, and the view stays valid.
  - The merge keeps the higher generation even when the other side owns the
    top-level fields.
  - A lost compare-and-set writes nothing.
  - A paused turn, including a catalog-started workflow, is never summarised.
  - The lock key is not listed by the backend's `conversation:*` scan.
- **Benchmark (step 10).** Recorded conversations are replayed under each
  strategy, and questions about the condensed region (artifact ids, parameter
  values, user constraints, decisions) are answered from the projected context
  only. It also measures size, cost and task quality, against today's
  80-message trim. Then the same conversations run live with the flag off
  and on. The method, the corpus, the steps and the results are in
  [Context Compaction Benchmark](context-compaction-eval.md).

## 11. Implementation plan

Each step stays under about 300 changed lines (not counting tests and
lockfiles), merges to `devel` on its own and leaves the build green. Steps 1–4
add SDK code with no callers. Steps 6a–6c add client-agent code that nothing
calls yet. Step 6d ships the trigger behind a flag, and step 7 turns it on.

| # | Step | Where | Depends on | Details |
| --- | --- | --- | --- | --- |
| 0 | **Begin a turn on catalog workflow starts.** `_workflow_start_endpoint` calls `task_tracking.begin_turn` as the A2A path does, so all stores of one request share one turn id. | client-agent | – | A fix to existing code, in its own PR. Needed by 6b. |
| 1 | **Context window and overflow error.** `model_info.max_input_tokens` per chat alias in the `anthropic` profile (section 5.1). `FallbackModelConfig` and `load_fallback_models` read it. `context_window(alias)` on both clients. `LLMContextWindowError` in `_raise_if_provider_error` and `_check_proxy_response` (section 5.4). | sdk | – | Amend spec 005 (REQ-005-21 to 23) and the interface list of 006. |
| 2 | **Token budget.** `budget.py`: `estimate_tokens`, `UsageAnchor`, `ContextBudget` (thresholds, floor check, `for_alias` via `context_window`), `message_groups`, `select_tail`. Pure, no LLM. | sdk | 1 | New SDK spec 015 "LLM context compaction", `draft` until step 4. |
| 3a | **Record, stubs and projection.** `compaction.py`: `CompactionRecord` (with `generation` and `based_on`), `stub_tool_results` with the `describe_result` callback, the anchor merge, `project`. Also a phase-1-only `compact()` with no LLM call. | sdk | 2 | Provider-validity property test. |
| 3b | **Summary call.** Summary prompt, iterative update, code-filled sections (`CompactionRecord.state`, `summary_message(summary, anchors=, state=)`), output checks, `CompactionFailed`. `Compactor(llm, model=…, instructions=…, state_digest=…)`. | sdk | 3a | Fake summariser in tests. |
| 4 | **Loop helper.** `Compactor.chat`: budget check, in-place compaction keeping object identity, one overflow retry, anti-thrash. `compact_in_place` for a loop's own trigger. SDK 0.18.0. | sdk | 1, 3b | Spec 015 becomes `implemented`. |
| 5 | **Base-image bump.** `PROMETHEUS_API_BASE_IMAGE_HASH` in the Makefile and `ctl/platformctl/config.py`. | platform | 4 merged and published | Its own PR, outside the stack (see below). |
| 6a | **Message ids and the record, inactive.** `msg_id` on the current turn's messages. `state["compaction"]`. `llm_view` returns `sources` and places the record. `merge_conversation` picks the record by generation and drops covered messages. No compaction yet. | client-agent | 4; merges after 5 | Tests with hand-made records. |
| 6b | **Eligibility, inactive.** `task_turn_ids` in `begin_user_turn` and the resume paths (`join_task`); the `eligible` callback over `sources`, the turn's state and the stored document (`may_summarise`); the client-agent's `describe_result`. | client-agent | 0, 6a | Paused-turn and catalog-workflow tests. |
| 6c | **Commit, inactive.** `compaction_lock` (`compaction-lock:{id}`); `merged_with_stored` re-reads and merges before compacting; `commit_compaction`, the compare-and-set that writes the record, removes covered messages and writes stubs; `agent_loop.compact_transcript`, which runs the three with the SDK's `Compactor`. | client-agent | 6b | Concurrent-turn and lost-CAS tests. |
| 6d | **Trigger behind a flag.** `ORCHESTRATOR_COMPACTION` (default off, passed through `docker-compose.yml`): `_ContextKeeper` in `_advance` with the usage anchor, the threshold trigger, view-only stubbing, one overflow retry and the status message; the record's `retry_above` mark. | client-agent | 6c | Loop tests with a fake provider that reports usage and refuses requests. Benchmark step 10j adds the trigger in tokens (`threshold_tokens`, `ORCHESTRATOR_COMPACTION_THRESHOLD_TOKENS`). |
| 6e | **Lock release without a script.** Release `compaction-lock:{id}` with a `WATCH` / `MULTI` compare-and-delete in place of redis-py's Lua release, so the client-agent's ACL user needs the key pattern and no `@scripting`. | client-agent | 6c | Release by the owner, by another turn, after expiry. |
| 6f | **Default trigger for large windows.** `threshold` is 70 % of `usable` or 400,000 tokens, whichever is lower. | sdk, client-agent docs | 6d | Decided 2026-12-18 (Q-7). |
| 6g | **No message limit while the flag is on.** `trim_transcript` runs only with `ORCHESTRATOR_COMPACTION` off. The live runner's arm without the trim becomes its `on` arm. | client-agent | 6d | Decided 2026-12-18 ([section 7.4](#74-what-stays)). |
| 6h | **Calibrated estimates, SDK.** A budget multiplies every local count by the ratio that the provider's count of the last request had to the local count of that request (`ContextBudget.calibration`, `calibrated`). `Compactor.chat` learns the ratio from each call. | sdk | 4 | Decided 2026-12-18 (Q-8). REQ-015-29 and 30. |
| 6i | **Calibrated estimates, client-agent.** `_ContextKeeper` learns the ratio from each call and keeps it in the conversation's state (`token_calibration`), so a new turn starts with it. | client-agent | 6h, 6d | Live check at a 32,000-token trigger: 7 of 793 requests above it, recall unchanged ([results](context-compaction-eval.md#107-check-of-the-built-loop-2026-12-18)). |
| 6j | **The message limit stays where nothing triggers a compaction.** With the flag on, an unknown window and no threshold set, `bounded_transcript` trims as it does with the flag off (`state["compaction_trigger"]`). | client-agent | 6g, 6i | Decided 2026-12-18 ([section 7.4](#74-what-stays)). |
| 7 | **On by default.** Flag default on; pass the record to `on_turn`; update `agent-loop-orchestration.md` §3.6 and the platform specs for the transcript; add compaction to the `TopLevelOrchestrator` bullet of [hierarchical-orchestration §4.1](hierarchical-orchestration.md#41-layering) that keeps the `conversation:{id}` store. | client-agent, docs | 6d, 6g, 6i, 6j, PR #554 | The platform specs land with PR #554. The message limit is already off with the flag (step 6g): with the limit at 80 the flag keeps no more facts than today ([live results](context-compaction-eval.md#106-what-the-run-shows)). |
| 8 | **gmsh meshing agent.** `Compactor.chat`, pins, instructions, digest, compaction at kernel restart. Default profile moves off `registry`. | gmsh-meshing-agent | 5 | Separate repository; needs the published image. |
| 9 | **build123d CAD agent.** `Compactor.chat`, pins (reference images), digest. | build123d-agent | 5 | Separate repository; needs the published image. |
| 10 | **Benchmark.** Recall, size, cost and task quality from replayed recordings, then live runs with the flag off and on. | sdk, client-agent, agent repositories | 4 (kit), 6d (live runs) | Steps 10a–10n in [Context Compaction Benchmark](context-compaction-eval.md). Its replay results come before step 7. |

```mermaid
flowchart LR
  S0["0 Turn on catalog start"] --> S6b
  S1["1 Window + overflow error"] --> S2["2 Token budget"]
  S1 --> S4["4 Loop helper"]
  S2 --> S3a["3a Record + stubs"]
  S3a --> S3b["3b Summary call"]
  S3b --> S4
  S4 --> S5["5 Base-image bump"]
  S4 --> S6a["6a Ids + record (inactive)"]
  S5 -. "merge order" .-> S6a
  S6a --> S6b["6b Eligibility (inactive)"]
  S6b --> S6c["6c Commit (inactive)"]
  S6c --> S6d["6d Trigger behind flag"]
  S6d --> S6f["6f Default trigger"]
  S6d --> S6g["6g No message limit with the flag"]
  S4 --> S6h["6h Calibrated estimates (SDK)"]
  S6h --> S6i["6i Calibrated estimates (client-agent)"]
  S6d --> S6i
  S6g --> S6j["6j Message limit without a trigger"]
  S6i --> S6j
  S6j --> S7["7 On by default + docs"]
  S6i --> S7
  S5 --> S8["8 gmsh"]
  S5 --> S9["9 build123d"]
  S4 --> S10["10 Benchmark"]
  S6d --> S10
  S10 -. "results" .-> S7
```

Step 0 can land at any time. Steps 8 and 9 do not wait for the client-agent.

Step 5 needs the image that `publish` builds once steps 1–4 are on `devel`,
so it cannot be part of the stacked PRs.

- CI does not wait for it. It tests the agents against the checked-out
  `sdk/` and brings the platform up with `LOCAL_SDK=true`.
- A deployment that pulls the pinned image does. From step 6a on, the
  client-agent imports `summary_message` from the SDK at module level. On an
  image older than step 4 it then fails to start. So step 6a is reviewed in
  the stack but merges after step 5.
- The bump is already due. The pinned `20261031-b999096` is SDK 0.15.0, and
  its `stream_a2a_request` has no `interaction_callback` parameter, which the
  client-agent on `devel` passes on every streaming skill call.

None of the steps depends on the orchestration refactor; refactor step 4c
picks the compaction calls up with the loop (C-2).

## 12. Open questions

- **Q-1 Usage normalisation.** The unmerged local branch
  `feature/llm-usage-recording` adds `normalize_usage` and claims SDK spec 015.
  If it lands first, the budget reads `prompt_tokens` through it; otherwise the
  budget reads the raw `usage` dict and switches over later.
- **Q-2 Summariser cost. Measured 2026-12-17.** C-4 uses the loop's own
  alias. In the [benchmark](context-compaction-eval.md#98-q-2-is-a-summary-on-small-as-good)
  a summary written by `small` kept as many facts as one written by the
  loop's alias: 93% against 89% of the stated facts at a 16K window, with
  overlapping ranges, and 99% for both at 32K. It was no faster, and it was
  30% longer. The default is unchanged. Whether a loop moves its summaries to
  `small` is a question of price, which the benchmark does not know.
- **Q-3 Archive. Decided 2026-12-17.** Covered messages are dropped from
  `llm_messages`, and kept in DeepLynx as message records
  ([section 13](#13-conversation-record-in-deeplynx)). No Valkey archive key
  is added. A `search_conversation_history` tool would read those records;
  it is still not planned.
- **Q-4 Prompt caching.** Once caching is enabled, the system prompt should be
  byte-stable per conversation, and the artifact catalog and recent inputs
  move into delta messages. Out of scope here.
- **Q-5 Strict role alternation.** Some chat templates require user and
  assistant messages to alternate. Gemma's template on vLLM (`inl_hpc`
  profile) can reject two user messages in a row. Today's `llm_view` already
  produces them, and the summary adds one more place where they can occur. A
  single SDK step that merges consecutive same-role messages before sending
  would fix both. Decide when an alternation-strict model is used for a tool
  loop.
- **Q-6 Windows for gateway and local profiles.** The `amsc`, `genesis`,
  `inl_hpc` and `ollama` profiles need `model_info.max_input_tokens` from
  whoever runs those deployments ([section 5.1](#51-context-window)). The
  `inl_litellm` value (200,000) comes from litellm's map and should be
  confirmed against the gateway.
- **Q-7 The default trigger on the largest windows. Decided 2026-12-18.**
  The default trigger is 70 % of the usable window or 400,000 tokens,
  whichever is lower: 137,132 tokens for a 200,000-token model and 400,000
  for a 1,000,000-token one (step 6f, `DEFAULT_THRESHOLD_TOKENS`).
  - The 400,000 is the approver's direction, not a measurement. From a 32K
    window up the benchmark measured no loss beyond what a stub loses
    ([results](context-compaction-eval.md#97-what-the-run-shows)), and
    neither it nor the live run reaches these sizes: uncompacted, the live
    conversations end at 94,000 to 167,000 provider tokens. So nothing
    measured says what a later trigger costs in tokens and latency or what
    an earlier one loses.
  - A `threshold_tokens` that a loop or a deployment sets has priority over
    the 400,000 (confirmed 2026-12-18): it takes its place, so a deployment
    can compact a 1,000,000-token model at 600,000. It still never raises
    the trigger above the window's share, where a request would no longer
    fit.
- **Q-8 Two units behind one trigger. Decided 2026-12-18:** the first
  option below; steps 6h and 6i build it, and the built loop held a
  32,000-token trigger in 786 of 793 requests
  ([check](context-compaction-eval.md#107-check-of-the-built-loop-2026-12-18)).
  Before: the trigger is compared with the
  provider's count after a call of the same turn and with the local count
  before the first call of a turn. Whether stubs are enough, and how long
  the tail is, are decided in local counts. In the live run the provider
  counted 1.53 to 1.57 times the local count (LiteLLM's tokenizer for the
  deployed model name), 27% to 32% of the requests went above a
  32,000-token trigger, and a summary was written only once nothing was
  left to stub
  ([live results](context-compaction-eval.md#104-requests-above-the-trigger)).
  Options:
  - Multiply every local count by the ratio the provider's count of the
    conversation's last call had to the local count of that request. A
    trial of this held the trigger (0.9% of the requests above it, all
    but 6 of them in the one conversation whose single turn is larger)
    with the same recall
    ([trial](context-compaction-eval.md#105-trial-calibrated-estimates)).
    The ratio would live in the budget, so agent loops get it too, and in
    the conversation's stored state, so a new turn starts with it.
  - Keep the provider's count of the last call in the conversation's
    state, so the first call of a turn is anchored as well. That fixes
    the trigger and leaves the stub and tail decisions in local counts.
  - Leave it and say that a trigger in tokens is approximate.

## 13. Conversation record in DeepLynx

| | |
| --- | --- |
| **Status** | Decided 2026-12-17 ([section 13.2](#132-decisions-2026-12-17)), not built. Everything marked *proposed* is not decided. Nothing here is prototyped against the deployed DeepLynx. |

Compaction removes messages from the stored transcript, and `trim_transcript`
does so today above 80 messages. Neither leaves a record of what was removed.
The review of this design (2026-12-15) asked for its provenance position:
after a compaction, nothing could show what a model was given when it made a
decision, which ConOps DR-2 requires ("an immutable, queryable provenance
record for every artifact sufficient to support regulatory submission and QA
audit"). The decision is to record every message a model was sent, and every
reply, in DeepLynx, as part of the lineage graph that execution records and
artifacts already form.

### 13.1 Today

- Each agent run, including each orchestrator turn, writes one DeepLynx
  execution record at its start (`PrometheusAgent._create_execution_record`,
  `original_id` `prometheus-execution:{producer}:{task_id}`). It is never
  updated: outcome, error and end time are not in it.
- Its properties are `agent_name`, `producer_agent_id`,
  `authenticated_user_id`, `task_id`, `context_id` (the conversation),
  `parameters_json` (redacted) and `created_at`. It has no DeepLynx class.
- The only edges are artifact `input_to` execution and execution `generated`
  artifact. The orchestrator's record is not linked to the specialist runs it
  starts ([hierarchical-orchestration section 1](hierarchical-orchestration.md)).
- No prompt and no reply is stored anywhere outside Valkey. MLflow tracing,
  when on, holds the messages of a call unredacted.

### 13.2 Decisions (2026-12-17)

| # | Decision | Note |
| --- | --- | --- |
| R-1 | **Message-level records.** An execution, a model call, a message and a compaction are each a DeepLynx record, linked by edges. | Not one file per model call: a file is not a node of the lineage graph. |
| R-2 | **All agents on the SDK's LLM client, behind a flag.** | Recorded where every such agent already passes: the SDK chat call. No agent code changes. |
| R-3 | **A failed DeepLynx write fails the run**, as a failed execution record does today (REQ-009-20). | "Carry on and skip compaction" was considered and rejected. |
| R-4 | **Retention is permanent.** | Provenance, not 30-day telemetry. |
| R-5 | **Readable project-wide for now.** Records are written with the shared service key until [per-user DeepLynx auth](deeplynx-user-auth.md) lands. Recording is not held back for it. | See [section 13.8](#138-risks-and-what-is-not-covered). |

It follows from R-1 and R-3 that **compaction removes from Valkey only what
DeepLynx has acknowledged**, and that the Valkey archive key of Q-3 is not
needed.

### 13.3 Records (proposed)

| Record | One per | `original_id` | Properties |
| --- | --- | --- | --- |
| **Execution** (exists) | agent run | `prometheus-execution:{producer}:{task_id}` (unchanged) | Adds a DeepLynx class, `turn_id` (orchestrator), `parent_execution` (the caller's record id) and a closing update: `outcome`, `error`, `ended_at`. |
| **Model call** | chat call, including summary and title calls | `prometheus-llm-call:{uuid}` | `execution_record_id`, `conversation_id`, `model_alias`, `provider_model`, `parameters_json` (sampling parameters, `tool_choice`), `message_ids` (the ordered ids of the message records it sent), `tools_id` (the record of its tool schemas), `usage`, `finish_reason`, `error`, `started_at`, `seconds`. |
| **Message** | distinct message of a conversation | `prometheus-message:{conversation_id}:{sha256}` | `conversation_id`, `role`, `content_json` (the message as JSON text), `sha256`, `first_sent_at`, and the `turn_id` and `msg_id` of its first occurrence where the loop sets them. The tool schemas of a call are stored the same way, with the role `tools`. |
| **Compaction** | committed generation | `prometheus-compaction:{conversation_id}:{generation}:{turn_id}` | `conversation_id`, `generation`, `based_on`, `summary`, `summary_message_id` (the record of the summary as later calls are sent it), `covered_message_ids`, `stubbed_json`, `model`, `tokens_before`, `tokens_after`, `turn_id`. |

- **A message is stored once.** Its id is the hash of its canonical JSON, so
  a message that fifty calls send is one record, and each call lists it.
  Measured on the two pilot conversations of the compaction benchmark: 636
  to 732 KB per conversation, against 10 to 15 MB if every call stored its
  whole prompt.
- **Nested content is JSON text**, as `parameters_json` is today: DeepLynx
  limits a record's properties to three container levels.
- **Each record type gets a DeepLynx class**, so a query can tell them apart
  and from artifacts.

### 13.4 Edges (proposed)

| Edge | From → to | Meaning |
| --- | --- | --- |
| `input_to` (exists) | artifact → execution | The run fetched the artifact. |
| `generated` (exists) | execution → artifact | The run emitted the artifact. |
| `dispatched` | execution → execution | The orchestrator's run started the specialist's run. Property: `tool_call_id`. |
| `made_call` | execution → model call | The run made the call. |
| `sent_in` | message → model call | The first call that sent the message. Later calls name it in `message_ids` only. |
| `replied` | model call → message | The call's reply. |
| `covers` | compaction → message | A message this generation newly covers. |
| `follows` | compaction → compaction | The generation it builds on. |
| `summarised_by` | compaction → model call | The summary call. |

`sent_in` is drawn once per message, not once per call and message: a
conversation of 180 messages and 90 calls would otherwise need thousands of
edges.

The walk that answers "what was the model given when this artifact was
made": artifact ← `generated` ← the specialist's execution ← `dispatched` ←
the orchestrator's execution → `made_call` → the model call whose reply holds
that `tool_call_id` → `message_ids` → exactly the messages of that call. A
DeepLynx graph query goes three levels deep, so the walk takes more than one
query.

### 13.5 Where it is recorded (proposed)

- **In the SDK chat call**: `AsyncLLMClient.chat` and `LLMClient.chat`,
  which `small`, `medium`, `large`, `vision` and `__call__` all go through.
  The compactor's summary call and the orchestrator's title call use the same
  client, so they are recorded too.
- **Scope.** The base agent's execution scope sets a context variable with
  the execution record id and the conversation id. A chat call outside one
  (start-up, a script, a test) records nothing.
- **Order of one call.** Before the provider is called: the messages not yet
  recorded for this conversation, in one bulk create. After the reply: the
  reply's message record, the call record and their edges.
- **Failure (R-3).** A write that fails raises from the chat call, and the
  run ends as it does when its execution record cannot be written. A reply
  whose record could not be written is not handed to the loop.
- **Flag.** Off by default; one environment variable for all SDK agents.
- The unmerged `feature/llm-usage-recording` branch adds a scope and a hook at
  the same place for token usage (Q-1). The two should share one scope.

### 13.6 Compaction and the trim

- **Invariant: nothing leaves Valkey that DeepLynx has not acknowledged.**
- With the flag on, a covered message was recorded when a call first sent it.
  The commit of [section 7.2](#72-the-compaction-record) checks that before it
  removes the message. A message that was never sent to a model stays.
- The compaction record is written to DeepLynx before the compare-and-set. A
  compare-and-set that is then lost leaves a compaction record that no stored
  generation `follows`; a reader ignores it.
- With the flag on `trim_transcript` does not run
  ([section 7.4](#74-what-stays)), so the commit of a compaction is the only
  place that removes a message.
- **A stubbed result keeps its full content.** Its message record is written
  when a call first sends it, before any stub. The stub replaces the content
  in Valkey only.
- **Every generation is kept.** Valkey holds the latest compaction record;
  DeepLynx holds one per committed generation, linked by `follows`.
- **A summary is tied to what it replaced and to what used it.** `covers`
  names the messages, `summarised_by` the model call that wrote it. The
  summary as sent is a message record itself (`summary_message_id`), so every
  later call that was given it lists it in `message_ids`.
- **Not covered:** which covered message a sentence of the summary came from.
  The model writes the summary; only its anchors are filled by code.
- With the flag off, compaction and the trim behave as in sections 7 and 8,
  and removed messages are gone.

### 13.7 What the design depends on in DeepLynx

Read in the local DeepLynx Nexus source (2026-09-28), not tested against the
deployed service. The SDK calls the v1 API; the limits were read in the v2
controllers and the data layer.

| Limit | Value | Used by |
| --- | --- | --- |
| Property depth | 3 container levels | `content_json`, `parameters_json`, `stubbed_json` as text |
| Edges per ordered pair of records | 1, whatever the type | No two edge types join the same two records in the same direction; `sent_in` and `replied` run opposite ways |
| Self-edges | not allowed | No record links to itself |
| `original_id` | unique per project and data source | Ids of all four records |
| Bulk record create | an upsert | Recording a message twice is harmless |
| Graph query depth | 3 | The walk of section 13.4 takes several queries |
| Page size | 500 | The reader pages |
| Size of one property value or record | none stated (`jsonb`) | Unknown for a 30,000-token tool result |
| Rate limit | none found | Unknown under load |

The SDK lacks three calls the design needs: a lookup by `original_id`
(DeepLynx has `POST records/by-original-ids`; `_find_execution_record` scans
instead), a way to create or find a class, and paging of an item's edges
(`get_item_relationships` returns one page of 100).

### 13.8 Risks and what is not covered

- **Access (R-5).** Every record is written with one service key. Whoever can
  read the DeepLynx project can read and search every conversation of every
  user. The user is a property (`authenticated_user_id`), not a permission.
- **Records can be changed.** A DeepLynx record can be updated and hard
  deleted. A hashed id makes a changed message detectable, not impossible, so
  this record alone does not meet "immutable" in ConOps DR-2. DeepLynx keeps a
  `historical_records` row per change and a hash-chained `provenance_records`
  row per action; the SDK exposes neither.
- **Secrets in message text.** `redact_secrets` is applied to
  `parameters_json`, not to messages. A user who pastes a key, or a tool
  result that carries one, would be recorded permanently. *Proposed:* store
  the redacted text and hash the redacted text, so a record always matches
  its id. The redaction is a short list of key names and `key=value`
  patterns; it will miss secrets. This is a decision to make before the flag
  is on anywhere.
- **Images.** A message can carry image data. *Proposed:* store the hash and
  size of inline image data, and the image itself only where it is an
  artifact.
- **The code agent is outside.** It runs the Claude Agent SDK, whose model
  calls do not pass the SDK chat call. So are `embed` calls, and any agent
  that uses another client.
- **Latency and volume.** Every chat call gains at least two synchronous
  DeepLynx requests (30 s timeout, three retries). A DeepLynx outage already
  stops every run at its execution record; with this it also stops a run
  halfway.
- **Edges that fail.** Today a failed lineage edge is logged and the run goes
  on. R-3 is read here as covering the edges of this record too.

### 13.9 Pages this conflicts with

Named here, not edited.

| Page | What it says | Conflict |
| --- | --- | --- |
| ConOps, PR-3 and SR-4 | Agent telemetry traces are kept at least 30 days; raw trace payloads are for the Platform Admin role only. | Full prompts and replies can be read as trace payloads. R-4 keeps them permanently and R-5 lets the project read them. |
| Platform Data Glossary and Storage Strategy, section 3.4 | Orchestration memory is "never written to the DeepLynx egress space". | The transcript is that memory. The record has to be presented as the Activity's context manifest (section 5.2), which does egress. |
| The same, sections 5.2 and 6.5 | The Activity has `prompt_references`, `tool_call_records`, `llm_ref` and `sampling_parameters`. LLM invocation history is LiteLLM's. | There is no field for a model's reply. ADR-004 says no proxy records LLM calls any more and leaves the source of record open; this record is a candidate. |
| Platform Database Schema | `sessions` and `messages` live in Platform Postgres, and "Valkey holds nothing persistent". | Two homes for messages. |
| ADR-002 | The audit log holds a hash of the context payload, in an append-only Postgres schema. | This record holds the payload, in DeepLynx. |

### 13.10 Steps (proposed, not confirmed)

No code is written until this sequence is confirmed. Each step merges on its
own and stays near 300 changed lines. Step 7 of
[section 11](#11-implementation-plan) (compaction on by default) waits for
R5: until then, a deployment that turns `ORCHESTRATOR_COMPACTION` on removes
covered messages for good, as the trim does today.

| # | Step | Where | Depends on |
| --- | --- | --- | --- |
| R0 | **Prototype against the deployed DeepLynx.** The limits of section 13.7, the size of one large message, the time of the writes of one call. | scratch | – |
| R1 | **Record model and ids.** The four records, canonical JSON and its hash, the `original_id` formats. No I/O. A new SDK spec. | sdk | R0 |
| R2 | **Storage-client calls.** Lookup by `original_id`, class lookup or create, paging of an item's edges. `_find_execution_record` uses the lookup. | sdk | – |
| R3 | **Execution record additions.** Class, `turn_id`, `parent_execution`, the closing update. | sdk, client-agent | R2; the call chain of [hierarchical orchestration](hierarchical-orchestration.md) for the parent |
| R4 | **Recording at the chat call, behind the flag.** The scope, the writes of section 13.5, the error. | sdk | R1, R2 |
| R5 | **Compaction record and the acknowledged removal.** The checks of section 13.6 in the commit of step 6c. | client-agent | R4, 6c |
| R6 | **Reader.** Rebuild a conversation, and the messages of one call, from DeepLynx. | sdk | R4 |
