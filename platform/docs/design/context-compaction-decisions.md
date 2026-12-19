# Context Compaction: Design Decisions

| | |
| --- | --- |
| **Status** | A record of decisions. It changes when a decision changes, not when code does. |
| **Approver** | Daniel Schwen |
| **Related** | [Context Compaction for Agent Loops](context-compaction.md) (the design), [Context Compaction Benchmark](context-compaction-eval.md) (method and results), SDK spec [015](../../../sdk/specs/015-llm-context-compaction.md) |

The design page says what is built. This page says why. For every decision
made after the first design it gives who made it, what was measured before
it, and what the same measurement showed afterwards. The design was built in
many small steps and revised twice after benchmark runs; this page keeps
that path, so the design page and the code history do not have to.

Readers: reviewers of the compaction changes, and whoever changes a
threshold or a default later.

## 1. How to read it

- **Numbering.** C-1 to C-5 are the architecture decisions in
  [design section 3](context-compaction.md#3-architecture-decisions). They
  were made on 2026-12-15, before anything was measured. This page continues
  with C-6.
- **Who decided.** "Approver" means the approver decided it. "While
  building" means it was chosen during the work, under a direction the
  approver gave, and has not been confirmed on its own. Review of the code
  changes is where such a choice is confirmed or changed.
- **Where the numbers are.** Every number is from the
  [benchmark page](context-compaction-eval.md): the pilot (section 8), the
  full replay (section 9) and the live runs (section 10). The rows behind
  them are written to `eval_runs/`, which git ignores, so they are not in
  the repository. The benchmark can be run again; model answers vary from
  run to run.
- **Two kinds of token.** The replay counts four characters per token
  ("estimated tokens"). The live runs use the provider's count. The provider
  counts 2.0 to 2.3 times the estimate, so a 16K window of the replay is
  about 34K provider tokens.
- **What all of it is measured on.** Ten scripted orchestrator
  conversations of 138 to 179 messages, with simulated skills and made-up
  data, on `claude-sonnet-5-5` (`small` is `claude-haiku-5-5`) through the
  `inl_litellm` profile. Nothing here is measured for the gmsh or build123d
  loops, or for another model.

## 2. Overview

| # | Decision | Decided | Measured before | Measured after |
| --- | --- | --- | --- | --- |
| C-6 | A summary has a length it is asked to keep, and its call has an output limit | While building, after the pilot | 17 of 66 summaries cut off and rejected at 16K, 28 of 33 at 32K | None cut off; 1 of 554 rejected |
| C-7 | The verbatim tail leaves room for what a compaction keeps | While building, after the pilot | 62% and 72% of requests above the threshold at 16K (C-6 to C-8 together) | 0% for the same two conversations; 4.5% over all ten |
| C-8 | A compaction that did not help is tried again once the list has grown | While building, after the pilot | Compaction ended for good by call 22 of 69 and call 35 of 88 | No rule ends it any more |
| C-9 | The trigger can be set in tokens; no small number is built in | Approver | Not a measurement | – |
| C-10 | No message limit while the flag is on | Approver | 75% of stated facts kept, 72 of 90 follow-ups right | 96%, 86 of 90 |
| C-11 | Local token counts are scaled to the provider's count | Approver | 27% of requests above the trigger | 0.9% |
| C-12 | Default trigger: 70 % of the window or 400,000 tokens, whichever is lower | Approver | Not measured | Not measured |
| C-13 | A deployment's threshold has priority over the 400,000 | Approver | Not a measurement | – |
| C-14 | The message limit stays where nothing triggers a compaction | Approver | Not a measurement | Tests only |
| C-15 | No guard for a system prompt and tools that alone exceed the trigger | Approver | One scratch test and one size estimate | – |
| C-16 | The summary stays on the loop's own alias | C-4 kept | `small` 93% against 89% at 16K, ranges overlap | – |
| C-17 | Every artifact stays listed; retrieval is a plan only | Approver | No artifact id lost in any run | – |
| C-18 | Covered messages are kept in DeepLynx; the lock key joins the ACL | Approver | Not a measurement | Not built |

## 3. After the pilot

The pilot ran two conversations at windows of 16K, 32K and 64K estimated
tokens ([benchmark section 8](context-compaction-eval.md#8-pilot-results-2026-12-17)).
Recall was fine: every fact that went through a summary was answered. The
window was not held: at 16K the compacting arm sent 62% (`screening`) and
72% (`corrections`) of its requests above the threshold, and ended at 22K to
25K tokens against a threshold of 8,332.

The approver's direction on 2026-12-17 was to fix what the pilot found and
then do the full run, without regard to token cost. The three fixes below
were chosen while building. The full run measured them together, so the
"after" numbers are shared.

### C-6 A summary has a length it is asked to keep, and its call has an output limit

- **Decision.** `ContextBudget.summary_tokens` is 2.5 % of the window,
  between 1,500 and 3,000 tokens, and at most an eighth of the threshold.
  The summariser is asked for at most half as many words, for a first
  summary and for an update alike, and told what to shorten first. The
  summary call sends `max_tokens` of 16,000, or what the window leaves when
  that is less.
- **Before.** A summary grew with every generation: from 1,003 to 2,484
  estimated tokens over four generations of `corrections`, because an update
  was told to keep every item. The call sent no output limit, the reply
  stopped at 4,096 provider tokens, and the compactor rejects a summary
  that was cut off: 17 of 66 summary calls at 16K and 28 of 33 at 32K.
- **After.** In the full run no summary was cut off, and 1 of 554 summary
  calls was rejected (it did not shrink the list).
- **What it does not do.** The length is a request, not a limit. At 16K the
  summaries were 27% longer than asked on the loop's alias and 66% longer
  on `small`. In the live runs 9 of 11 and 2 of 3 updates of an earlier
  summary ran over the 1,500 words they were asked for.
- **Why 16,000.** It only stops a reply that runs away. In the full run a
  summary call at 16K took 3,067 provider output tokens on average on the
  loop's alias, for a summary of 1,327 estimated tokens, and 5,076 on
  `small`, which reasons before it writes. The largest reply at 16K took
  9,007 (10,325 at 32K).

### C-7 The verbatim tail leaves room for what a compaction keeps

- **Decision.** `ContextBudget.tail_for(kept)` is half of what the kept part
  leaves under the threshold, and never more than `tail_tokens`. The kept
  part is the system prompt, the tool schemas, the pinned messages and the
  summary.
- **Before.** A compaction kept the newest `tail_tokens` whatever else
  stayed. At 16K that is 4,166 of 8,332 tokens. The orchestrator's system
  prompt and tools take 2,231 to 5,963 more and a summary 1,000 to 2,000, so
  a list was over the threshold again right after it was compacted. With C-6
  in place and the old tail, 38 to 62% of the calls of the two pilot
  conversations were still above the threshold. That number was measured
  while building the change and is not in the benchmark's tables.
- **After.** See C-8.

### C-8 A compaction that did not help is tried again once the list has grown

- **Decision.** A compaction that fails, or that leaves the request above
  the threshold, sets a mark: that size plus `retry_tokens` (half of the
  tail). No compaction is made before a call until the request is estimated
  above the mark. Overflow recovery ignores the mark.
- **Before.** After two such compactions in a row a loop made no other
  compaction for the rest of the conversation. In the pilot that happened by
  call 22 of 69 (`corrections`) and call 35 of 88 (`screening`) at 16K, and
  every later request grew unchecked.
- **After, C-6 to C-8 together** ([benchmark section 9.3](context-compaction-eval.md#93-the-window)):

  | Requests above the threshold, compacting arm | Pilot | Full run |
  | --- | --- | --- |
  | `screening`, 16K | 62% | 0% |
  | `corrections`, 16K | 72% | 0% |
  | All ten conversations, 16K | not run | 4.5% |
  | All ten conversations, 32K | not run | 0.5% |

  The 4.5% is two conversations. `artifacts` lists 137 artifacts in its
  system prompt, which no compaction shrinks (C-17). `long-task` has single
  exchanges larger than the window.
- **Recall.** The two pilot conversations kept every stated fact before
  and after (36 of 36 and 39 of 39 at 16K in the full run). The other
  eight conversations have no number from before the change. Over all ten,
  recall at 16K is 89% (87 to 93% over three repeats) and 99% from 32K up.

## 4. After the live runs

The live runs put the same ten conversations through the real loop three
times per arm, with a trigger of 32,000 provider tokens
([benchmark section 10](context-compaction-eval.md#10-live-run-results-2026-12-17)).

### C-9 The trigger can be set in tokens; no small number is built in

- **Decision** (approver, 2026-12-17). Test with a trigger of 32,000 tokens,
  and do not build that number in. `ContextBudget.threshold_tokens` and the
  client-agent's `ORCHESTRATOR_COMPACTION_THRESHOLD_TOKENS` set the trigger;
  with compaction on, a value that is not a positive whole number stops the
  service at startup.
- **Why.** Real windows are too large for the benchmark to reach their
  share. Uncompacted, the live conversations end at 94,000 to 167,000
  provider tokens. The default trigger of a 200,000-token window is 137,132,
  which only `long-task` would reach.

### C-10 No message limit while the flag is on

- **Decision** (approver, 2026-12-18). With `ORCHESTRATOR_COMPACTION` on,
  the loop's 80-message limit (`trim_transcript`) does not run. It is
  removed, not raised.
- **Before and after** ([benchmark section 10.1](context-compaction-eval.md#101-results)):

  | Three runs of ten conversations | Flag off | Flag on, limit kept | Flag on, no limit |
  | --- | --- | --- | --- |
  | Stated facts answered right | 386 of 538 (72%) | 392 of 520 (75%) | 523 of 543 (96%) |
  | Follow-up calls right, of 90 | 61 | 72 | 86 |
  | Conversations that wrote a summary | 0 of 30 | 9 of 30 | 30 of 30 |
  | Prompt tokens, share of flag off | 100% | 70% | 65% |

- **Why the limit hurt.** A stub lowers a request's tokens, not its number
  of messages. 225 of the 253 compactions with the limit kept only stubbed
  tool results. The list stayed near the trigger while it grew to 80
  messages, and the limit then dropped turns that no summary had covered.

### C-11 Local token counts are scaled to the provider's count

- **Decision** (approver, 2026-12-18). A budget carries a calibration: the
  provider's count of a request over the local count of the same request.
  Every local count is multiplied by it. `Compactor.chat` learns it from
  each call that reports usage. The client-agent keeps it in the
  conversation's state, so a new turn starts with it.
- **Before.** The trigger was compared with the provider's count after a
  call of the same turn, and with the local count before a turn's first
  call. Whether stubs are enough, and how long the tail is, were decided in
  local counts. The provider counted 1.53 to 1.57 times LiteLLM's tokenizer.
  In one traced conversation 18 of 19 compactions only stubbed, and the one
  summary came when storage held 120 messages.
- **Options considered.** Scale every local count (chosen). Keep only the
  provider's count of the last call, which fixes the trigger and leaves the
  stub and tail decisions in local counts. Leave it and call the trigger
  approximate.
- **Before and after** (flag on, no limit, trigger 32,000):

  | | Uncalibrated, three runs | Trial patch, three runs | Built loop, one run |
  | --- | --- | --- | --- |
  | Requests above the trigger | 641 of 2,380 (27%) | 21 of 2,377 (0.9%) | 7 of 793 (0.9%) |
  | Largest request outside `long-task` | 43,006 | 32,184 | 32,420 |
  | Stated facts answered right | 523 of 543 (96%) | 519 of 539 (96%) | 178 of 181 (98%) |
  | Follow-up calls right | 86 of 90 | 90 of 90 | 30 of 30 |
  | Prompt tokens, loop calls | 63.8M | 57.1M | 19.1M (21.3M for the first uncalibrated run) |

  Most requests still above the trigger are the parallel batches of
  `long-task`, where one exchange stays whole. Outside it there were 6 in
  the trial, by at most 184 tokens, and 3 in the built loop (`artifacts`,
  by 30, 61 and 420 tokens).
- **What it assumes.** One ratio for a whole request. It stayed between 1.53
  and 1.67 on this model. Other models, and content with many images, are
  not measured.

### C-12 Default trigger: 70 % of the window or 400,000 tokens, whichever is lower

- **Decision** (approver, 2026-12-18). A 200,000-token model compacts at
  137,132 tokens, a 1,000,000-token model at 400,000 and not at 697,132.
- **Not measured.** The 400,000 is the approver's direction. No benchmark
  conversation reaches that size, so nothing measured says what a later
  trigger costs in tokens and latency or what an earlier one loses.

### C-13 A deployment's threshold has priority over the 400,000

- **Decision** (approver, 2026-12-18). A threshold that a loop or a
  deployment sets takes the place of the 400,000, so it may also be later.
  With a 1,000,000-token window the trigger is 400,000 with nothing set,
  600,000 with 600,000 set, and 697,132 with 900,000 set.
- **Chosen while building.** The last case: a set threshold never raises
  the trigger above the window's share, where a request would no longer
  fit.

### C-14 The message limit stays where nothing triggers a compaction

- **Decision** (approver, 2026-12-18). With the flag on, a model whose
  window is unknown and no threshold set, nothing would bound the stored
  transcript. There the 80-message limit stays, and the loop logs a warning
  once per conversation.
- **Where that is.** The loop's model has no known window in the `registry`,
  `ollama`, `amsc`, `genesis` and `inl_hpc` profiles. It has one in
  `anthropic` (1,000,000), `openai` and `anl_asksage` (922,000) and
  `inl_litellm` (200,000).
- **Checked by tests only.** No benchmark run covers it.

### C-15 No guard for a system prompt and tools that alone exceed the trigger

- **Decision** (approver, 2026-12-18). Nothing is built for that case.
  Compaction is then off for the conversation, a warning is logged, and the
  message limit is off as well.
- **Why that is acceptable.** Three checks, none of them a benchmark run:
  - When the provider refuses a request, the loop summarises and tries
    again. In a scratch test of exactly this case 8 stored messages became 3
    and the turn answered.
  - Above 90 % of the window every request is sent with its old tool
    results stubbed.
  - At the default trigger it takes about 2,800 listed artifacts for the
    artifact list alone to reach 137,132 tokens. In the `artifacts`
    recording one listed artifact is about 48 provider tokens.

## 5. Kept as they were

### C-16 The summary stays on the loop's own alias

C-4 puts the summary on the loop's alias. The full run measured the
alternative ([benchmark section 9.8](context-compaction-eval.md#98-q-2-is-a-summary-on-small-as-good)).

| | The loop's alias | `small` |
| --- | --- | --- |
| Recall at 16K | 89% (87–93) | 93% (89–95) |
| Recall at 32K | 99% | 99% |
| Seconds per summary call at 16K | 16.4 | 16.3 |
| Provider output tokens per call at 16K | 3,067 | 5,076 |

A summary on `small` keeps as many facts, is no faster and is 30% longer.
The run gives no reason of quality to keep summaries off `small` and none
of speed to move them there. Whether it is cheaper depends on the price of
the two models, which the benchmark does not know. The default is
unchanged.

### C-17 Every artifact stays listed; retrieval is a plan only

- **Decision** (approver, 2026-12-17). The system prompt keeps listing every
  artifact of the conversation. Long conversations rely on large windows and
  the trigger. Finding an artifact that the context no longer names is a
  plan ([Artifact Retrieval After Compaction](artifact-retrieval.md)), and
  nothing of it is built.
- **Measured.** No artifact id was lost in any arm of the live runs, and
  none by a summary in the replay at 16K, because the prompt lists them.
  The price shows only at a small window: with 137
  artifacts the prompt and the tools grow from 2,231 to 5,963 estimated
  tokens, 72% of a 16K threshold, and `artifacts` sent 37% of its requests
  above that threshold.

### C-18 Covered messages are kept in DeepLynx; the lock key joins the ACL

- **Decision** (approver, 2026-12-17). A compaction removes messages from
  Valkey. They are to be kept as message records in DeepLynx, a failed write
  fails the run, and retention is permanent: decisions R-1 to R-5 in
  [design section 13.2](context-compaction.md#132-decisions). Not built.
- **Decision** (approver, 2026-12-17). The client-agent's Valkey ACL gets
  the `compaction-lock:*` pattern, in place of moving the lock to a key the
  ACL already allows. ADR-004 section 10 records it.
- Neither rests on a measurement.

## 6. Decisions about the benchmark

All from the plan the approver accepted on 2026-12-16, except where noted.

| Decision | Why |
| --- | --- |
| Scripted user turns through the real loop with a real model; skills answered by simulators | Repeatable, and it needs no live stack. The approver's choice. |
| Grading by rule, with no judge model | A fact is an id, a number with its unit, a name or one of a few options, so a rule can grade it and a grade means the same in every run. |
| The kit is one SDK module | The agent loops live in other repositories and get shared code only through the base image. |
| Recordings are committed | Every strategy is replayed on the same conversation, so comparisons are paired. They hold made-up data only. |
| Three controls with every result | `full` must score near 100%, `tail-only` and a damaged summary must score clearly worse, or the benchmark cannot fail. |
| Windows of 16K, 32K and 64K estimated tokens | Real windows are never reached. 16K was added for the pilot, with the approver's agreement. |
| Both agent loops, build123d first | The approver's order. Neither is built. |

## 7. Measured and not decided

Nobody has decided anything about these. Each is in the benchmark's open
points.

- **A stub keeps the first line of a tool result.** A value that only the
  rest of the result holds is gone once it is stubbed, and a summary is
  written from the stubs. `long-task` loses one to three result values in
  nearly every run of every arm that stubs, at every window, and in the
  live runs. In one run the summary then said the tool had returned nothing
  else.
- **About one conversation in thirty lost 8 to 13 facts at once** after a
  summary: 2 of 60 live conversations without the message limit. The
  summary texts were not kept, so the cause is not known. The live runner
  still does not keep them.
- **A turn larger than the window.** One exchange stays whole. The two
  batches of 24 and 25 parallel calls in `long-task` make requests of 55,000
  to 84,000 provider tokens whatever was compacted before.
- **The summary length is asked for, not enforced** (C-6).
- **Whether the pilot's pass thresholds gate turning the flag on.** At 16K
  the recall and follow-up rows fail; from 32K up only `long-task` fails,
  and it fails with stubs alone as well
  ([benchmark section 9.6](context-compaction-eval.md#96-the-thresholds-of-section-8)).

## 8. What to measure again

| When this changes | Run |
| --- | --- |
| The summary prompt, `summary_tokens` or the stub text | The replay at 16K and 32K: recall by category and the share of requests above the threshold. |
| The trigger, the tail or the calibration | The live run with a trigger the conversations reach: requests above the trigger, stated facts, follow-ups. |
| The loop's model or its profile | Both. The ratio of C-11 and the summary lengths of C-6 are measured on one model. |
| The default trigger of C-12 | Conversations long enough to reach it. The corpus has none. |
