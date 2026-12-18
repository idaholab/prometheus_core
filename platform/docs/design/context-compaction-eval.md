# Context Compaction Benchmark

| | |
| --- | --- |
| **Status** | The SDK kit is built (steps 10a to 10f, SDK 0.19.0), and so are the orchestrator's simulated skills, script format, recorder, the 2 pilot conversations (10g), the replay runner and the pilot run (10h), the other 8 conversations and the full run (10i), and the orchestrator's live comparison (10j). The two agent loops (10k to 10n) are not. Proposed 2026-12-16. Pilot results: [section 8](#8-pilot-results-2026-12-17). Full-run results: [section 9](#9-full-run-results-2026-12-17). Live-run results: [section 10](#10-live-run-results-2026-12-17). |
| **Approver** | Daniel Schwen |
| **Jira** | Not yet filed. Tasks are listed in [section 7](#7-steps). |
| **Related** | [Context Compaction for Agent Loops](context-compaction.md) (the design this measures; this is its step 10), SDK spec [015](../../../sdk/specs/015-llm-context-compaction.md) |

Compaction replaces the older part of a loop's transcript with stubs and a
summary. This document says how we measure what that loses, what it costs and
whether it beats what the loops do today. The numbers serve three decisions:

- whether `ORCHESTRATOR_COMPACTION` can be on by default (design step 7),
- whether a summary written by `small` is as good as one written by the loop's
  own alias (design question Q-2),
- which pins, summary instructions and state digest the gmsh and build123d
  loops need (design steps 8 and 9).

Readers: whoever reviews the benchmark code, and whoever reads its results.

## 1. What shapes the method

1. **Real windows are too large to trigger compaction.** The `anthropic`
   profile declares 1,000,000 input tokens per alias and `inl_litellm`
   200,000. Today's conversations stay far below 70 % of that. The benchmark
   sets the window itself: 16K, 32K and 64K, and 200K where a conversation is
   long enough.
2. **The orchestrator's system prompt already keeps some facts.** It rebuilds
   the artifact catalog and the newest inputs of each skill on every call, so
   those survive any strategy. Every result is reported per fact category.
3. **Neither agent loop writes its message list anywhere.** A recording
   wrapper around the LLM client is needed.
4. **build123d starts a new message list per request** and passes earlier
   requests as text. Its seven eval cases take 2 to 5 model turns, so it needs
   long single requests. Most of its context is whole scripts in tool-call
   arguments, which stubbing never touches.
5. **gmsh runs up to 40 steps and one hour, and needs the sandbox.** It
   describes its seven STEP parts as a smoke corpus, not an evaluation set. It
   already reports a `final_score`.
6. **The agent loops do not call `Compactor` yet** (design steps 8 and 9).
   Recall can be measured by replay now; a live comparison comes after.

## 2. What is compared

| Strategy | What the model sees | LLM cost |
| --- | --- | --- |
| `full` | Everything. The ceiling; it also validates the probes. | none |
| `today` | Orchestrator: `trim_transcript` at 80 messages. Agent loops: the newest messages that fit the window. | none |
| `stubs` | Phase 1 only: old tool results and images become one-line stubs. | none |
| `compact` | Stubs, then a summary on the loop's own alias. | 1 call per compaction |
| `compact-small` | The same, with the summary on `small` (Q-2). | 1 call per compaction |
| `tail-only` | The verbatim tail with no summary. The floor; it catches answers that leak from outside the transcript. | none |

Each strategy runs at every window, three times.

The orchestrator's runner (`evals/run_compaction.py`) runs these as arms, plus
`damaged`, the control of [section 4](#4-method). Its compactor is the loop's
own, so the tail, the stubs and the summary prompt are what a turn would use.
Within one repeat, arms that leave the same context share one set of answers:
the model is asked once per distinct context, so two arms differ only where
what they kept differs.

## 3. What is measured

| Metric | How | Needs a model |
| --- | --- | --- |
| **Recall**, per category | A question about the condensed region, answered from the projected context only. | yes |
| **Fabrication rate** | Questions about things never said. The correct answer is "not stated". | yes |
| **Stale-value rate** | Facts the user corrected. The wrong answer is the old value. | yes |
| **Continuation accuracy** | A scripted follow-up ("redo the SS316 run at 600 C") is appended and the loop's model is called once with its tools. The first tool call's name and arguments are graded. | yes |
| **Literal survival** | Is the exact string (an id, a URI, a number with its unit) still in the projected context? This separates "gone" from "there, but not found". | no |
| **Size** | Tokens before and after, their ratio, and whether the result is still over the threshold. | no |
| **Cost** | Tokens and seconds of each summary call; prompt tokens summed over every later call of the loop, against `today`; calls until break-even. | usage only |
| **Decay** | Recall of a fact against the number of summaries it has been through. | yes |
| **Failures** | Rejected summaries by reason, provider rejections of a projected list, overflow errors. | yes |
| **Task quality** (live runs) | build123d: geometric pass rate and turns. gmsh: `final_score`, status and steps. | yes |

Fact categories: artifact ids, inputs of older runs, result values, user
constraints, decisions, errors and their fixes, corrections, open items.

Grading is by rule, with no judge model. Facts are chosen so a rule can grade
them: an id, a number with a unit, a name, one of a few options.

## 4. Method

**Record once.** Each conversation runs once with compaction off and trimming
disabled, through a client wrapper that stores every chat call: the messages
and tools sent, and the reply. Recordings are committed, gzipped. They hold
only made-up data.

**Replay.** The benchmark walks a recording call by call. Where the estimate
passes the threshold it compacts as the loop would, with `Compactor.compact`
and that loop's own configuration. A small window so produces several summary
generations. Then it asks the probes. Every strategy sees the same
conversation, so the comparisons are paired.

**Probes are bound to the recording.** A probe names a recorded tool call and
a field of its result or arguments, or a user turn. Its expected value is read
from the recording, so a re-recorded conversation needs no new answer key. The
probes of one conversation are asked in batches of up to 10 and answered as
JSON.

**Controls.** A benchmark that cannot fail proves nothing, so three checks
run with every result:

- `full` must score near 100 %. A probe that fails there is fixed or dropped.
- `tail-only` must score near 0 on facts that exist only in the transcript.
- A deliberately damaged compactor, whose summary is a placeholder, must show
  a clear drop.

**Live runs (after replay).** The same scripts run end to end with the feature
off and on, with a trigger low enough for these conversations to reach it. For
the orchestrator that takes `ORCHESTRATOR_COMPACTION` and
`ORCHESTRATOR_COMPACTION_THRESHOLD_TOKENS`
([design section 5.3](context-compaction.md#53-thresholds)). The model keeps
its real window, so only the trigger differs from a deployment. The first
live runs use 32,000 tokens. That is a setting of the run, not a value in the
code. The runs of 2026-12-17 had a third arm, `on-no-trim`, which compacted
and left out the loop's 80-message trim. Since design step 6g the loop does not
trim while the flag is on, so the runner's `on` arm is what `on-no-trim` was.

Model answers vary between runs, so every number is a mean with its range.
Pass thresholds are set after the pilot, once that spread is known.

## 5. Corpus

**Orchestrator: 10 scripts of 32 to 45 things the user says, 14 to 25 probes
each.**
The user turns are scripted and go through the real loop with a real model.
The skills are nine simulators modelled on the debug agents, in
`platform/agents/client-agent/evals/skills.py`: three for material data, a
thermal analysis and a temperature sweep, corrosion (which needs the user's
approval), radiation damage, a plot and a report. Each is an
`AgentCapability` plus a function that returns a bulky result. The same calls
in the same order give the same results, so a conversation can be recorded
again. A thermal run, a sweep, a corrosion analysis, a plot and a report
produce artifacts; a sweep produces up to twelve. An unknown material, a
temperature above a material's validated range and a sweep that is too long
fail, which gives the conversations errors to recover from. There is no live
stack and no exported conversation.

A script is a YAML file in `evals/scripts/`: the user's turns, then the probes
and follow-ups about the conversation. A turn is something the user says, an
approval, a rejection or the values of a form, and names the status it must
end with when that is not a reply. `evals/record.py` sends the turns through
`chat_flow.chat`, so the loop, its prompt, its argument checks, its forms and
its approvals are the real ones. The conversation is stored in memory,
compaction is off and no message is trimmed, so a recording holds the
conversation in full. A conversation that goes another way than its script is
not saved. A recording carries a digest of what its script sends; `--check`
binds a script's probes and follow-ups to the recording that is there, without
a model call, so they can be corrected without recording again.

A script that says `workflows: true` is also offered the workflow templates in
`evals/workflows/`, each as a tool, as a deployment with the workflow library
on offers its catalog. The library's own registry compiles them against the
simulated skills, and its executor runs their steps through those skills.
There are two: `material_qualification` (properties, thermal analysis,
radiation damage, report) and `coolant_compatibility` (regulatory limits,
corrosion), which needs the user's approval once for both steps. The loop
keeps of a workflow call what it keeps in production: the status of every
step, the errors, and the result of the final step. The results of the other
steps reach the model in no message, which is what case 9 is about.

All ten conversations are recorded, on `claude-sonnet-5-5` through the
`inl_litellm` profile. The first two, `screening` and `corrections`, were the
pilot. Recording them showed two things that every script now follows:

- **A conversation must not end on what its probes ask.** The model repeats a
  running table of the earlier results in most replies, and a closing recap
  repeats the rest. In the first recordings `tail-only` answered 15 of 15
  probes at the smallest window. Both scripts now end with ten turns on an
  unrelated topic and no recap, and the probes name the first topic.
- **A question about a corrected value asks for the value that holds now.**
  Otherwise the model answers "700 C (corrected from 650 C)", which names the
  old value and is graded as wrong even with the whole conversation in view.

Recording the other eight added three:

- **Telling the model that a rule no longer applies makes it repeat the
  rule.** A script that closes a topic says "do not mention it again".
- **The system prompt answers some questions under every arm.** It lists
  every artifact with its name and description, and the newest inputs of each
  skill. A temperature in an artifact's name, or the newest dose of the
  radiation skill, is there whatever the transcript holds. Probes about
  inputs therefore ask for an older run of a skill that was called again
  later.
- **Each script has exactly three follow-ups and ends with 10 to 15 turns on
  an unrelated topic.**

| # | Script | Case | Said | Loop calls | Messages | Tokens | Probes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | `screening` | Many materials in a row: repeated results of one tool. | 45 | 87 | 177 | 59,628 | 12 + 2 |
| 2 | `redo` | "Redo it with…" references to runs far back. 7 probes ask for the inputs of an older run. | 41 | 80 | 161 | 44,856 | 19 + 3 |
| 3 | `constraints` | 10 constraints stated at the start and needed at the end. | 42 | 80 | 162 | 46,099 | 21 + 2 |
| 4 | `corrections` | Values the user corrects midway. | 35 | 68 | 138 | 45,740 | 13 + 2 |
| 5 | `failures` | 5 failed calls, 3 rejected plans, and their fixes. | 45 | 85 | 174 | 50,336 | 23 + 2 |
| 6 | `forms` | Inputs supplied after the model's call: 22 form turns, 6 approvals, 4 replies to the loop's own questions. | 40 | 80 | 161 | 49,434 | 20 + 3 |
| 7 | `artifacts` | 137 artifacts, past the 100 that a summary's anchors keep. | 44 | 85 | 172 | 47,855 | 20 + 3 |
| 8 | `two-topics` | Two topics, returning to the first after a long second. | 44 | 84 | 169 | 46,008 | 18 + 3 |
| 9 | `workflow` | 11 calls of the two catalog workflows, one failed and one rejected. | 42 | 81 | 164 | 45,596 | 15 + 3 |
| 10 | `long-task` | Two turns of 30 tool calls each, about 29,500 and 25,500 tokens: larger than a 16K or 32K window's threshold. | 32 | 61 | 179 | 73,043 | 20 + 3 |

Said: what the user types (approvals, rejections and forms are further
turns). Messages: the transcript after the last reply. Tokens: the estimate
of the last loop call with its tools. Probes: stated facts plus
facts the conversation never states. In all: 181 stated facts and 26 that are
never stated, and 30 follow-ups.

Three things to know when reading a result:

- `long-task` has a probe (`pitting-t91`) whose answer is only inside a tool
  result's table. A stub drops it, so `stubs` and `compact` lose it by
  design. It measures what a stub costs.
- In `constraints` a provider content filter refuses the first probe batch on
  some contexts (`finish_reason: content_filter`). Those probes count as
  unanswered, not as lost.
- In `workflow` the result of a workflow call names no artifact of its inner
  steps, and "the newest inputs per skill" lists the step skills, not the
  workflow. The system prompt's artifact catalog still lists the inner steps'
  artifacts.

**build123d: its 7 cases plus 4 long single requests** (two harder STEP
reconstructions, a part from a drawing, a part that provokes lint errors and
repairs). Probes: measurements of the last good build, what failed and why,
which `img-N` ids exist. Pinned facts (the request, reference images) are
reported apart, because no strategy can lose them.

**gmsh: 3 of its parts** (cap nut, hex nut, corner bracket). Probes come from
the recording's `SAVE_MESH_MARKER` and `MESH_QUALITY_MARKER` lines (saved
meshes and their quality), failed decompositions and the steps left. One
negative probe asks for an entity tag, which the loop's instructions say must
never be recorded.

## 6. The shared kit

The two agent loops live in other repositories and get shared code only
through the base image. The kit is therefore one SDK module,
`prometheus_api.llm_client.compaction_eval`, described by SDK spec
[016](../../../sdk/specs/016-llm-compaction-evaluation.md). It
holds the recorder, the recording format, probes and graders, the strategies,
the replay and the report (JSON, and Markdown tables). It is imported by name and is not part of
`prometheus_api.llm_client`'s exports. The orchestrator's scripts, simulated
skills and recordings live in `platform/agents/client-agent/evals/`.

## 7. Steps

This is step 10 of the [design's plan](context-compaction.md#11-implementation-plan),
split. Each step is its own PR and stays near 300 changed lines, not counting
tests and recordings.

| # | Step | Where | Needs |
| --- | --- | --- | --- |
| 10a | **Recorder.** `RecordingClient` and the `Recording` format (save, load, the transcript of a loop). No model. | sdk | design step 4 |
| 10b | **Probes and graders.** `Probe`, binding to a recording, rule-based grading, literal survival. No model. | sdk | 10a |
| 10c | **Strategies and replay.** `full`, `today`, `stubs`, `compact` and `tail-only`; call-by-call replay that compacts where the loop would; size per call. `compact-small` and the damaged control are `compact` with another compactor. | sdk | 10b |
| 10d | **Probe and follow-up calls.** Probe batches answered as JSON; a scripted next turn and the grade of the tool call it leads to. | sdk | 10c |
| 10e | **Scores and report.** One JSON row per run. Per arm and window: recall (also by category, by what became of the fact and by the summaries it went through), fabrication, stale values, follow-up calls, size and cost, each as a mean with its range over the repeats. | sdk | 10d |
| 10f | **Report as Markdown.** The same report as tables. SDK 0.19.0; spec 016 becomes `implemented`. | sdk | 10e |
| 10g | **Orchestrator recorder.** In three PRs: the simulated skills; the script format and the recorder; 2 pilot scripts with their recordings. | client-agent | 10f, design step 6b |
| 10h | **Pilot.** In two PRs: the replay runner; the pilot run with the measured spread and the thresholds. | client-agent, docs | 10g |
| 10i | **Full run.** In several PRs: the three changes to the compactor that the pilot called for (a summary with a length bound and an output limit; a tail that leaves room for what a compaction keeps; another attempt once the list has grown, instead of none after two failures; SDK 0.20.0), catalog workflows in the recorder, the other 8 scripts and recordings, then the results ([section 9](#9-full-run-results-2026-12-17)) and the answer to Q-2 ([section 9.8](#98-q-2-is-a-summary-on-small-as-good)). | sdk, client-agent, docs | 10h |
| 10j | **Orchestrator, live.** Flag off against on. In several PRs: the trigger as a setting in tokens (`ContextBudget.threshold_tokens`, `ORCHESTRATOR_COMPACTION_THRESHOLD_TOKENS`); the live runner (arms `off` and `on`; a third, `on-no-trim`, until design step 6g made it what `on` does); the run at 32,000 tokens and its results ([section 10](#10-live-run-results-2026-12-17)). | sdk, client-agent, docs | 10i, design step 6d |
| 10k | **build123d, replay.** `--record` on its eval runner, the long cases, probes, replay with the configuration of design section 9. | cad-agent repository | 10f in an image |
| 10l | **gmsh, replay.** A recorder script, 3 parts, derived probes, replay. | gmsh repository | 10f in an image |
| 10m | **build123d, live.** Its geometric checks, off against on. | cad-agent repository | design step 9 |
| 10n | **gmsh, live.** `final_score` over 3 repeats per arm. | gmsh repository | design step 8 |

Rough sizes (estimates, not measurements): recording the orchestrator corpus
takes about 800 model calls, once. One full replay takes about 500 calls per
repeat. 10n is about 18 meshing runs of up to an hour each, so it runs only if
10l looks promising.

CI makes no model calls. It runs the kit's and the runner's tests against a
fake model.

## 8. Pilot results (2026-12-17)

Two conversations (`screening`, `corrections`), windows of 16K, 32K and 64K
estimated tokens, 3 repeats, 126 runs, on `claude-sonnet-5-5` (`small` is
`claude-haiku-5-5`) through the `inl_litellm` profile. The rows and reports
are in `eval_runs/`, which git ignores.

**A window here is in estimated tokens, about half of what the provider
counts.** The estimate is four characters per token. For the last call of
`screening` it is 59,628 where the provider counted 126,458 (2.1 times; 2.1
for `corrections` too). A 16K window of this benchmark is about 34K provider
tokens.

Recall of the stated facts, mean over 3 repeats, with the range where the
repeats differ:

| Arm | `screening` 16K | 32K | 64K | `corrections` 16K | 32K | 64K |
| --- | --- | --- | --- | --- | --- | --- |
| `full` | 100% | 100% | 100% | 100% | 100% | 100% |
| `today` | 53% (50–58) | 53% (50–58) | 53% (50–58) | 100% | 100% | 100% |
| `stubs` | 100% | 100% | 100% | 100% | 100% | 100% |
| `compact` | 100% | 100% | 100% | 100% | 100% | 100% |
| `compact-small` | 100% | 100% | 100% | 100% | 100% | 100% |
| `tail-only` | 8% (0–25) | 33% | 53% (50–58) | 23% | 92% | 31% |
| `damaged` | 25% | 33% | 100% | 23% | 100% | 100% |

No arm answered a never-stated fact, and no arm gave a corrected value's old
value. Every follow-up call was right in every `full`, `stubs`, `compact` and
`compact-small` run. `today` made two of the three right on `screening`.

What the pilot shows:

- **The probes are valid.** `full` answers all of them in every repeat.
- **Today's trim loses facts.** On `screening` (177 messages) the 80-message
  trim keeps half of the stated facts: the result values of the early runs,
  the dropped material and the failed run are gone.
- **A summary keeps what it covers.** Every fact that went through a summary
  was answered, at both summary models: 77 answers in `compact` and 18 in
  `compact-small`, after one to six generations.
- **The controls work only at 16K.** There `damaged` and `tail-only` fall to
  8–25%. At 32K and 64K few or no summaries are written (none at 64K), so
  `damaged` scores like `compact`. `tail-only` is not a steady floor either:
  its score depends on how long ago its last cut was (92% at 32K on
  `corrections`).
- **Compaction did not hold the window.** At 16K the `compact` arm sent 62%
  (`screening`) and 72% (`corrections`) of its lists above the threshold, and
  ended at 22K to 25K tokens against a threshold of 8,332. Four causes:
  1. *The fixed part grows.* The system prompt and the tool list grow from
     2,231 to 3,695 tokens over `corrections`, because the prompt lists every
     artifact and the newest inputs of each skill. With the 4,166-token tail,
     471 of the 8,332 tokens are left for a summary at the end. No summary
     holds a 16K window for a conversation of this length.
  2. *The summary grows with every generation*: from 1,003 to 2,484 tokens
     over four generations of `corrections`. "Completed Calls", "In Progress /
     Open" and "Critical Values" grow most.
  3. *The summary call sends no output limit, and the reply stops at 4,096
     provider tokens*, which the gateway or the provider applies. That is about
     9,900 characters, because text full of numbers and ids takes more tokens
     than the estimate assumes. The compactor rejects a summary that was cut
     off: 17 of the 66 summary calls of `compact` and `compact-small` at 16K,
     and 28 of 33 at 32K. At 32K a summary would have fit the window.
  4. *Two failures in a row end compaction for the conversation*
     (`MAX_INEFFECTIVE`). That happened by call 22 of 69 (`corrections`) and
     call 35 of 88 (`screening`) at 16K; every later list grew unchecked.
- **Stubs alone do not hold it either**: 78–80% of the lists above the
  threshold at 16K, 35–42% at 32K. They lost no probed fact, because a stub
  keeps the result's headline line and the model's replies repeat the values.
- **Q-2 is not answered.** `compact-small` recalled as much as `compact`, but
  its summaries were cut off more often (at 32K it never completed one), so
  the two arms compare the output limit, not the summary quality.
- **Cost.** At 16K the `compact` arm sent 59–64% of the tokens `today` sends,
  with five to seven summary calls and 67 to 100 seconds of summary time per
  conversation.

**Run-to-run spread.** Recall was the same in all three repeats for `full`,
`stubs`, `compact` and `compact-small`. Where it differed, it differed by one
probe (8 points with 12 or 13 stated facts). Three of the 126 runs lost a
probe batch because the reply held no JSON object; 12 further probe calls on
such a context did not reproduce it.

**Thresholds for the full run (proposed, to be confirmed):**

| Check | Threshold |
| --- | --- |
| Probes are valid | `full` recall at least 95% over the corpus; a probe that `full` misses in two of three repeats is fixed or dropped |
| The benchmark can fail | at the smallest window, `damaged` at least 50 points below `compact` |
| Recall | `compact` at most one probe per conversation below `full` |
| Corrected values | no old value in any `compact` run |
| Never-stated facts | no more answered than under `full` |
| Follow-up calls | at most one per conversation worse than `full` |
| Window held | at most 10% of the `compact` lists above the threshold; no summary cut off |

The last row failed in the pilot. The full run (10i) waited for three changes
to the compactor: a summary with a length bound, an output limit of its own on
the summary call, and a decision on what a loop does after a rejected summary.
They are made, and [section 9](#9-full-run-results-2026-12-17) checks every
row against the full run.

## 9. Full-run results (2026-12-17)

All ten conversations, windows of 16K, 32K and 64K estimated tokens, 3
repeats, 7 arms: 630 runs, on `claude-sonnet-5-5` (`small` is
`claude-haiku-5-5`) through the `inl_litellm` profile, with the compactor of
SDK 0.20.0 (the three changes of step 10i). The rows and reports are in
`eval_runs/`, which git ignores.

A window is in estimated tokens, as in the pilot. For the last call of each
conversation the provider counted 2.0 to 2.3 times the estimate, so 16K, 32K
and 64K are about 34K, 67K and 134K provider tokens.

### 9.1 Recall

Recall of the 181 stated facts, as a share of the graded answers: the mean
over 3 repeats, with the range where the repeats differ.

| Arm | 16K | 32K | 64K |
| --- | --- | --- | --- |
| `full` | 100% | 100% | 100% |
| `today` | 73% (72–73) | 73% (72–73) | 73% (72–73) |
| `stubs` | 99% (98–99) | 99% (98–99) | 99% (98–99) |
| `compact` | 89% (87–93) | 99% (99–100) | 99% (98–99) |
| `compact-small` | 93% (89–95) | 99% | 99% (98–99) |
| `tail-only` | 28% (28–29) | 42% (39–46) | 43% (40–47) |
| `damaged` | 29% (24–31) | 66% (64–67) | 99% (98–99) |

`today` is the 80-message trim, which does not depend on the window. At 64K
stubs alone keep every conversation under the threshold, so no summary is
written and `compact`, `compact-small` and `damaged` are the `stubs` arm.

A probe batch whose reply holds no JSON object leaves its probes unanswered,
and they are not graded. That happened in 63 probe calls, in 61 of the 630
runs, and never under `full`. With an unanswered probe counted as not
recalled, `compact` has 86%, 97% and 97%, `compact-small` 89%, 98% and 97%,
`stubs` 99%, 99% and 97%, and `today` 70%.

Facts lost (answered, and missing or wrong), of the graded answers of three
repeats:

| Arm | 16K | 32K | 64K |
| --- | --- | --- | --- |
| `today` | 141 of 520 | 141 of 520 | 141 of 520 |
| `stubs` | 7 of 543 | 7 of 543 | 5 of 533 |
| `compact` | 57 of 523 | 4 of 533 | 5 of 533 |
| `compact-small` | 37 of 522 | 4 of 534 | 5 of 533 |

**At 32K and 64K a summary loses nothing that a stub does not.** Every fact
lost there is one of three result values of `long-task` (`pitting-t91`,
`code-case`, `life-ht9`), and the `stubs` arm loses the same three.

**At 16K it loses 11% of the stated facts** (7% with `small`). Correct
answers of the graded ones, three repeats together:

| Conversation | `today` | `stubs` | `compact` | `compact-small` |
| --- | --- | --- | --- | --- |
| `artifacts` | 31 of 40 | 60 of 60 | 47 of 50 | 59 of 60 |
| `constraints` | 47 of 62 | 63 of 63 | 60 of 63 | 50 of 53 |
| `corrections` | 39 of 39 | 39 of 39 | 39 of 39 | 37 of 39 |
| `failures` | 48 of 69 | 69 of 69 | 66 of 69 | 68 of 69 |
| `forms` | 54 of 60 | 60 of 60 | 54 of 60 | 58 of 60 |
| `long-task` | 32 of 60 | 53 of 60 | 30 of 50 | 47 of 60 |
| `redo` | 42 of 57 | 57 of 57 | 39 of 57 | 36 of 48 |
| `screening` | 20 of 34 | 36 of 36 | 36 of 36 | 32 of 34 |
| `two-topics` | 27 of 54 | 54 of 54 | 50 of 54 | 54 of 54 |
| `workflow` | 39 of 45 | 45 of 45 | 45 of 45 | 44 of 45 |
| All | 379 of 520 | 536 of 543 | 466 of 523 | 485 of 522 |

What a 16K summary drops is mostly numbers:

| Category | `compact` lost | `compact-small` lost |
| --- | --- | --- |
| Result values | 41 of 144 | 21 of 135 |
| Inputs of older runs | 15 of 94 | 9 of 97 |
| Open items | 0 of 32 | 5 of 31 |
| Errors and fixes | 0 of 47 | 2 of 48 |
| Decisions | 1 of 46 | 0 of 43 |
| Artifact ids, constraints, corrections | 0 of 160 | 0 of 168 |

- 49 of the 57 facts that `compact` lost were no longer in the context at
  all; 8 were there and not found (30 and 7 of the 37 for `compact-small`).
- What differs from 32K is the summary. At 16K it is asked to stay within
  1,041 estimated tokens (1,500 at 32K) and it is rewritten 5 to 20 times per
  conversation (once or twice at 32K). `redo` and `long-task` lose the most:
  18 and 20 facts.
- Recall does not fall with the number of summaries a fact went through: 86%
  after 3 to 5, 91% after 6 to 8, 95% after 12 or more (`compact`, 16K).

### 9.2 Never-stated facts, corrected values, follow-ups

- **No arm answered a never-stated fact**, in any run (26 probes per repeat).
- **No `compact` or `compact-small` run gave a corrected value's old value**
  (7 probes per repeat).
- Follow-up calls that were right, of 90 (30 follow-ups, 3 repeats):

| Arm | 16K | 32K | 64K |
| --- | --- | --- | --- |
| `full` | 89 | 89 | 89 |
| `today` | 69 | 69 | 69 |
| `stubs` | 90 | 90 | 90 |
| `compact` | 79 | 90 | 90 |
| `compact-small` | 81 | 87 | 90 |
| `tail-only` | 44 | 51 | 45 |
| `damaged` | 42 | 59 | 90 |

The 11 that `compact` got wrong at 16K: 4 in `forms`, 3 in `redo`, 2 in
`corrections`, 1 each in `long-task` and `workflow`.

### 9.3 The window

Lists sent above the threshold, of the 2,403 loop calls of three repeats:

| Arm | 16K (threshold 8,332) | 32K (19,532) | 64K (41,932) |
| --- | --- | --- | --- |
| `full` | 88% | 65% | 19% |
| `today` | 88% | 64% | 0% |
| `stubs` | 71.5% | 31.8% | 0% |
| `compact` | 4.5% | 0.5% | 0% |
| `compact-small` | 5.5% | 0.5% | 0% |

In the pilot `compact` sent 62% and 72% of its lists above the 16K threshold.
Now eight of the ten conversations have none in any `compact` run at 16K, and
nine have none at 32K. The two that have:

- **`artifacts`, at 16K: 96 of 258 lists (37%), the largest 10,689 tokens.**
  The system prompt lists every artifact, so the prompt and the tools grow
  from 2,231 to 5,963 tokens over the conversation, 72% of the threshold. A
  compaction cannot shrink that part. In the other nine conversations it ends
  at 3,257 to 3,928 tokens.
- **`long-task`, at 16K and 32K: 4 of 62 lists in every run, the largest
  about 32,400 tokens.** They are the lists that carry the results of its two
  batches of 24 and 25 parallel tool calls. The results of one batch are one
  exchange, which stays whole. All four are larger than a 16K window, and two
  of them leave no room for the reply in a 32K one (27,904 tokens are usable
  there): a live loop is refused at those calls
  ([design section 8.5](context-compaction.md#85-a-turn-larger-than-the-budget)).

No summary was cut off. One of the 554 summary calls was rejected
(`compact-small`, `artifacts`, 16K: "The summary did not shrink the list: 8749
tokens before, 8793 after"); the next compaction of that run came five calls
later.

| Summaries | `compact` 16K | `compact-small` 16K | `compact` 32K | `compact-small` 32K |
| --- | --- | --- | --- | --- |
| Calls per conversation, mean (range) | 7.6 (5–20) | 8.3 (6–16) | 1.3 (1–2) | 1.3 (1–2) |
| Asked to stay within, estimated tokens | 1,041 | 1,041 | 1,500 | 1,500 |
| Written, estimated tokens, mean (largest) | 1,327 (1,960) | 1,725 (3,448) | 1,445 (2,289) | 1,742 (3,349) |
| Provider output tokens per call, mean (largest) | 3,067 (5,049) | 5,076 (9,007) | 3,260 (6,270) | 5,832 (10,325) |
| Seconds per call | 16.4 | 16.3 | 17.1 | 18.7 |
| Summary seconds per conversation, mean (longest) | 124 (346) | 135 (258) | 22 (54) | 24 (58) |

The length bound is a request, not a limit: at 16K both models wrote more
than they were asked for, 27% and 66% more on average.

### 9.4 Cost

Estimated tokens sent by the loop calls and the summary calls together, as a
share of what `today` sends:

| Arm | 16K | 32K | 64K |
| --- | --- | --- | --- |
| `full` | 139% | 139% | 139% |
| `stubs` | 65% | 84% | 117% |
| `compact` | 39% | 74% | 117% |
| `compact-small` | 40% | 74% | 117% |

The summary calls are 6% of the `compact` arm's tokens at 16K and 1% at 32K.
At 64K compaction sends more than today's trim, because the trim drops
messages that a 64K window has room for; the trim also loses 27% of the
facts.

### 9.5 Controls and spread

- **The probes are valid.** `full` answered all 543 in every window.
- **The benchmark can fail.** At 16K `damaged` has 29% against 89% for
  `compact`, and `tail-only` 28%. At 32K a conversation gets one or two
  summaries and `damaged` has 66%; at 64K it gets none.
- **Spread.** Over the corpus the three repeats of `compact` at 16K span 6
  points (87% to 93%), and 1 point at 32K and 64K. Within one conversation
  they differ by up to six facts (`long-task`: 8, 9 and 3 lost).

### 9.6 The thresholds of section 8

| Check | 16K | 32K | 64K |
| --- | --- | --- | --- |
| Probes are valid: `full` at least 95% | pass (100%) | pass (100%) | pass (100%) |
| The benchmark can fail: `damaged` at least 50 points below `compact` at the smallest window | pass (60 points) | – | – |
| Recall: `compact` at most one probe per conversation below `full` | **fail**: 11 of 30 runs, in 7 conversations | fail in `long-task` only (2 of 30 runs); `stubs` fails there too | fail in `long-task` only (1 of 30); it is the `stubs` arm |
| Corrected values: no old value | pass | pass | pass |
| Never-stated facts: no more answered than under `full` | pass (none) | pass (none) | pass (none) |
| Follow-up calls: at most one per conversation worse than `full` | **fail** in 1 of 30 runs (`forms`: two) | pass | pass |
| Window held: at most 10% of the lists above the threshold, no summary cut off | pass over the corpus (4.5%); `artifacts` alone has 37% | pass (0.5%) | pass (0%) |

With `compact-small`, recall fails in 7 of 30 runs at 16K (4 conversations)
and in `long-task` only at 32K and 64K; the follow-up check fails in one run
of `forms` at 16K as well.

### 9.7 What the run shows

- **From a 32K window up, compaction costs nothing that was measured.**
  `compact` loses only what a stub loses, gets every follow-up right and
  holds the window in every conversation whose single exchanges fit it. At
  32K it sends 74% of today's tokens. 32K estimated tokens are about 67K
  provider tokens.
- **At 16K it trades recall for the window.** 11% of the stated facts are
  lost, nearly all of them result values and inputs of older runs, and 11 of
  90 follow-ups go wrong. That is still better than today's trim on every
  count (27% lost, 21 of 90 wrong) at 39% of its tokens.
- **Today's trim is the worst of the real strategies at every window.** It
  loses 27% of the stated facts of these conversations, which have 138 to 179
  messages.
- **Stubs alone keep 99% of the facts and hold no window below 64K.**
- **A stub has a price.** One to three result values of `long-task` are lost
  in nearly every run of every arm that stubs, at every window.
- **The system prompt is outside the compactor's reach.** With 137 artifacts
  it takes 72% of a 16K threshold. A small window needs a bound on the
  catalog in the prompt as well
  ([design question Q-4](context-compaction.md#12-open-questions) moves it
  out of the prompt for another reason).
- **A turn larger than the window is not handled.** A turn of 30 tool calls
  whose messages come to 29,500 tokens overflows a 16K and a 32K window
  whatever was compacted before it.

### 9.8 Q-2: is a summary on `small` as good?

| | `compact` (the loop's alias) | `compact-small` |
| --- | --- | --- |
| Recall at 16K | 89% (87–93) | 93% (89–95) |
| Recall at 32K | 99% (99–100) | 99% |
| Follow-ups right at 16K, of 90 | 79 | 81 |
| Follow-ups right at 32K, of 90 | 90 | 87 |
| Lists above the threshold at 16K | 4.5% | 5.5% |
| Summary, estimated tokens at 16K | 1,327 | 1,725 |
| Provider output tokens per call at 16K | 3,067 | 5,076 |
| Seconds per call at 16K | 16.4 | 16.3 |
| Summaries rejected | 0 of 266 | 1 of 288 |

**Yes, on what it keeps.** A summary written by `small` kept as many facts
as one written by the loop's own alias: the ranges overlap at 16K and the
two are equal at 32K. It is not faster, and it is longer: `claude-haiku-5-5`
reasons before it writes, so it spends two thirds more output tokens for a
summary that is 30% larger. Whether it is cheaper depends on the price of the
two models, which the benchmark does not know. The run gives no reason of
quality to keep summaries off `small`, and none of speed to move them there.

## 10. Live-run results (2026-12-17)

The ten conversations, run end to end through the real loop, three times per
arm: 90 conversations and 7,142 loop calls on `claude-sonnet-5-5` through the
`inl_litellm` profile (a 200,000-token window), SDK 0.20.0.

| Arm | Compaction | The loop's 80-message trim |
| --- | --- | --- |
| `off` | off | on: today's behaviour |
| `on` | on | on: what the flag alone gives a deployment |
| `on-no-trim` | on | off: nothing leaves the list but through a compaction |

Since design step 6g the flag turns the trim off, so `on` as it is run today
is the `on-no-trim` arm of these tables. The `on` arm of these tables no
longer exists in the code.

- The trigger was `ORCHESTRATOR_COMPACTION_THRESHOLD_TOKENS=32000`, a setting
  of the run. With it the budget keeps a tail of at most 10,000 tokens and
  asks for a summary of at most 3,000 tokens (1,500 words).
- Sizes in this section are the provider's token counts, not the estimates
  of sections 8 and 9.
- Every conversation followed its script to the end and no model call of
  these rows failed. A network outage cut the second and third run of
  `redo` short; both were discarded and run again as a whole.
- Five question calls gave no usable reply. Their 27 probes are left out.
  A few probes could not be bound in a run where the model took another
  route. That is why the arms were asked 538, 520 and 543 stated facts.
- The rows and reports are in `eval_runs/`, which git ignores.

### 10.1 Results

| | `off` | `on` | `on-no-trim` |
| --- | --- | --- | --- |
| Stated facts answered right | 386 of 538, 72% (71–72 per run) | 392 of 520, 75% (75–76) | 523 of 543, 96% (92–99) |
| Never-stated facts answered "not stated" | 76 of 76 | 78 of 78 | 74 of 74 |
| Old value given for a corrected one | 0 | 0 | 0 |
| Follow-up calls right, of 90 | 61 (19–22 per run) | 72 (24) | 86 (28–30) |
| Prompt tokens, all loop calls | 97.8M | 68.0M (70% of `off`) | 63.8M (65%) |
| The same with the summary calls | 97.8M | 68.4M (70%) | 64.6M (66%) |
| Mean request | 41,067 | 28,581 | 26,790 |
| Largest request outside `long-task` | 65,107 | 50,223 | 43,006 |
| Requests above 32,000 | 72% | 32% (31–33) | 27% (26–28) |
| Requests above 36,000 | 67.8% | 13.5% | 6.5% |
| Compactions committed | 0 | 253 | 359 |
| of them with a summary | 0 | 28 | 53 |
| Conversations that wrote a summary | 0 of 30 | 9 of 30 | 30 of 30 |
| Messages left in storage at the end | 66–80 | 32–80 | 28–84 |
| Model seconds per conversation, median | 284 | 288 | 255 |

Stated facts lost, by category:

| Category | `off` | `on` | `on-no-trim` |
| --- | --- | --- | --- |
| Result values | 81 of 144 | 64 of 139 | 12 of 144 |
| Inputs of older runs | 17 of 97 | 13 of 88 | 5 of 99 |
| Errors and fixes | 27 of 46 | 22 of 44 | 0 of 48 |
| Decisions | 12 of 48 | 11 of 48 | 1 of 48 |
| Constraints | 10 of 63 | 14 of 62 | 1 of 63 |
| Open items | 5 of 32 | 4 of 33 | 1 of 33 |
| Corrections | 0 of 12 | 0 of 12 | 0 of 12 |
| Artifact ids | 0 of 96 | 0 of 94 | 0 of 96 |

Stated facts answered right, by conversation, and the summaries each run
wrote:

| Conversation | Messages | `off` | `on` | `on-no-trim` | Summaries, `on` | Summaries, `on-no-trim` |
| --- | --- | --- | --- | --- | --- | --- |
| `artifacts` | 171 | 52 of 60 | 56 of 60 | 60 of 60 | 5, 5, 0 | 4, 3, 4 |
| `constraints` | 161–163 | 46 of 62 | 44 of 63 | 63 of 63 | 0, 0, 0 | 1, 1, 1 |
| `corrections` | 137 | 38 of 39 | 39 of 39 | 39 of 39 | 2, 1, 2 | 2, 2, 1 |
| `failures` | 171–173 | 40 of 67 | 39 of 66 | 69 of 69 | 0, 0, 0 | 2, 2, 2 |
| `forms` | 160–162 | 53 of 58 | 43 of 50 | 47 of 60 | 0, 0, 0 | 2, 2, 2 |
| `long-task` | 177–179 | 29 of 60 | 50 of 60 | 53 of 60 | 4, 4, 4 | 3, 3, 3 |
| `redo` | 160–162 | 40 of 57 | 45 of 57 | 57 of 57 | 0, 0, 0 | 1, 1, 1 |
| `screening` | 176–179 | 20 of 36 | 14 of 26 | 36 of 36 | 0, 0, 1 | 1, 1, 2 |
| `two-topics` | 168 | 30 of 54 | 29 of 54 | 54 of 54 | 0, 0, 0 | 1, 1, 1 |
| `workflow` | 163–165 | 38 of 45 | 33 of 45 | 45 of 45 | 0, 0, 0 | 1, 1, 1 |

### 10.2 The message trim

With the flag on and the trim in place (`on`), 21 of 30 conversations never
wrote a summary, and they knew no more than without compaction.

| `on` conversations | Stated facts right | The same conversations under `off` |
| --- | --- | --- |
| The 21 that wrote no summary | 262 of 379 (69%) | 277 of 387 (72%) |
| The 9 that wrote one | 130 of 141 (92%) | 109 of 151 (72%) |

- A stub lowers a list's tokens, not its number of messages. 225 of the 253
  compactions of this arm only stubbed tool results.
- So the list stayed near the trigger while it grew to 80 messages. The
  loop's trim then dropped the oldest turns, which no summary had covered.
  All 21 conversations ended with 76 to 80 messages in storage.
- The nine that wrote a summary are `long-task` and `corrections` in every
  run, `artifacts` in two runs and `screening` in one.
- `on` still sent 70% of the tokens of `off`. It saved tokens and kept
  nothing more.

### 10.3 Without the trim

`on-no-trim` lost 20 of 543 stated facts.

- **7 in `long-task`:** `pitting-t91` and `code-case` in every run and
  `swelling-v4cr4ti` in one. They are values of a tool result that its
  stub does not keep. The replay lost one to three result values of
  `long-task` the same way ([section 9.7](#97-what-the-run-shows)).
- **13 in one run of `forms`,** among them the user's limit, the choice and
  the open item. That run's context was 12,469 estimated tokens when the
  questions were asked, against 14,667 and 15,157 in the other two runs.
  The rows do not keep the text of a summary, so what the summary left out
  is not known. Four more runs of `forms` that kept the text lost nothing.
- All four wrong follow-up calls are in `forms`, which gets 5 of 9 right
  with compaction off as well.

No arm made up an answer to a never-stated fact, and none gave an old value
for a corrected one. No artifact id was lost in any arm: the system prompt
lists every artifact.

### 10.4 Requests above the trigger

With compaction on, 27% to 32% of the requests were still counted above
32,000 tokens by the provider. The cause is two units behind one number.

- The loop counts a request in one of two ways. After a call of the same
  turn it takes the provider's count of that call and adds a local count
  of the newer messages. Before the first call of a turn it has only the
  local count. A new turn starts without the earlier turn's count.
- The local count is LiteLLM's tokenizer for the deployed model name. On
  six recorded requests the provider counted 1.53 to 1.57 times as much.
  (It counted 2.11 to 2.13 times the four-characters-per-token estimate
  of sections 8 and 9.)
- So the first call of a turn passes until the provider would count about
  49,600 tokens.
- A compaction decides in local counts whether stubs alone get the list
  under the trigger, and how long the tail is. A list the provider counts
  at 36,000 tokens is 23,000 by that count, so stubs "fit" nearly every
  time, and a summary is written only once nothing is left to stub.

One more `screening` conversation without the trim, traced call by call:

| | |
| --- | --- |
| Requests above 32,000 | 34 of 88, the largest 39,109 |
| Compactions | 19, every one triggered by a count that built on the provider's (32,110 to 39,558) |
| The same lists by local count | 20,231 to 25,641 |
| Stub-only compactions | 18, of 1 to 6 results each |
| Summaries | 1, of 93 messages, when storage held 120 |

The largest requests of every arm are in `long-task` (74,302 to 84,083
tokens): its two batches of 24 and 25 parallel calls. One exchange stays
whole, so no compaction shrinks them
([design section 8.5](context-compaction.md#85-a-turn-larger-than-the-budget)).

### 10.5 Trial: calibrated estimates

A trial, with a scratch patch that is not in the repository: every local
count is multiplied by the ratio that the provider's count of the
conversation's last call had to the local count of the same request. The
arm is `on-no-trim`, three runs, 30 conversations, 2,377 loop calls.

| | `on-no-trim` | `on-no-trim`, calibrated |
| --- | --- | --- |
| Requests above 32,000 | 641 of 2,380 (27%) | 21 of 2,377 (0.9%), 15 of them in `long-task` |
| Largest request outside `long-task` | 43,006 | 32,184 |
| Stated facts answered right | 523 of 543, 96% (92–99 per run) | 519 of 539, 96% (94–98) |
| Follow-up calls right, of 90 | 86 | 90 |
| Prompt tokens, all loop calls | 63.8M (65% of `off`) | 57.1M (58%) |
| Compactions, of them with a summary | 359, 53 | 273, 40 |

- The window is held: outside `long-task`, 6 of 2,194 requests were above
  the trigger, by at most 184 tokens.
- Recall is the same. The 20 facts lost are 10 in `long-task`, 8 in one run
  of `artifacts` and 2 in one run of `two-topics`.
  - For `two-topics` the summary was kept. It states both decisions
    ("V4CR4TI is primary and TZM is backup"), and both answers to "which
    material did the user choose" were still graded missing. There the
    summary held the fact and the model did not report it.
  - For `artifacts` the summary was not kept.
- Calibration does not replace lifting the trim. The traced conversation
  reached 99 stored messages before its first summary.
- The text of 35 summaries was kept (the second and third run of this
  trial, and four extra runs of `forms`). The 24 first summaries had 335
  to 1,475 words. 9 of the 11 that updated an earlier summary had more
  than the 1,500 words they were asked to stay within (1,318 to 1,874).

### 10.6 What the run shows

- **The flag alone does not help.** With the 80-message trim in place,
  compaction saves 30% of the tokens and keeps 75% of the stated facts,
  against 72% without it. The trim drops turns before a summary covers
  them.
- **Without the trim, compaction keeps 96% of the stated facts** at 65% of
  the tokens, and 86 of 90 follow-up calls are right, against 61. Decided
  2026-12-18: the trim does not run while the flag is on
  ([design section 7.4](context-compaction.md#74-what-stays), step 6g).
- **A trigger in tokens is not held as it stands.** About three requests
  in ten go above it, most by a few thousand tokens, because the provider's
  count and the local count are compared with the same number. Calibrating
  the local count held it in the trial. Decided 2026-12-18: the calibrated
  count is built (design question Q-8, steps 6h and 6i). The built loop
  holds it: 0.9% of the requests above the trigger
  ([section 10.7](#107-check-of-the-built-loop-2026-12-18)).
- **About one conversation in thirty lost 8 to 13 facts at once** after a
  summary (2 of the 60 without the trim). Three runs do not say how often
  that happens or why. The runner should keep the text of each summary.
- **Today's trim is as bad live as in the replay:** 72% of the stated
  facts, against 73% for the replay's `today` arm.
- **This run says nothing about large triggers.** Uncompacted, these
  conversations reach 94,000 to 167,000 provider tokens. With the default
  share of a 200,000-token window (137,132 tokens) only `long-task` would
  reach the trigger. A trigger of several hundred thousand tokens needs far
  longer conversations to be measured. The default trigger decided on
  2026-12-18, 70 % of the window or 400,000 tokens, is therefore not a
  measured number
  ([design question Q-7](context-compaction.md#12-open-questions)).

### 10.7 Check of the built loop (2026-12-18)

One run of the ten conversations with the repository's code after design
steps 6f to 6i: the flag on, no trim, calibrated estimates, the same trigger
of 32,000 tokens, the same model and profile. 793 loop calls. Every
conversation followed its script to the end and no model call failed.

| | `on-no-trim`, first run ([section 10.1](#101-results)) | Built loop |
| --- | --- | --- |
| Requests above 32,000 | 220 of 794 (28%) | 7 of 793 (0.9%) |
| Largest request outside `long-task` | 40,884 | 32,420 |
| Stated facts answered right | 178 of 181 | 178 of 181 |
| Never-stated facts answered "not stated" | 26 of 26 | 26 of 26 |
| Follow-up calls right, of 30 | 28 | 30 |
| Prompt tokens, all loop calls | 21.3M | 19.1M |
| Compactions, of them with a summary | 121, 18 | 87, 13 |

- **The trigger is held.** Three requests of `artifacts` were above it, by
  30, 61 and 420 tokens. The other four are the parallel batches of
  `long-task` (55,092 to 74,403 tokens), which no compaction shrinks.
- The ratio a conversation ended with was 1.54 to 1.60, and 1.67 in
  `long-task`.
- **Recall is the same,** as in the trial. It is one run; the three runs of
  section 10.1 spread from 92% to 99%.
- The three facts lost are result values of `long-task`: `life-ht9`,
  `pitting-t91` and `code-case`. None of them is in the first line of its
  result's message, which is all a stub keeps of a result's values, and a
  summary is written from the stubs. Such a value survives only while its
  result is in the tail, or where the assistant repeated it in a reply.
- The text of this run's 13 summaries was kept by a scratch wrapper. The
  second summary of `long-task` says that the thermal tool "returned only
  peak temperature and maximum stress" and that the assistant took back a
  table of fatigue lives as "not in any tool result". The tool does return
  a fatigue life; the stub does not keep it. The transcript was not kept,
  so whether the table's values were right is not known.
- The ten first summaries had 467 to 1,504 words. Two of the three that
  updated an earlier summary had more than the 1,500 words they were asked
  to stay within (1,183, 1,807 and 1,999).

## 11. Open points

- The context windows of the `amsc`, `genesis`, `inl_hpc` and `ollama`
  profiles are unknown (design question Q-6). Those are the deployments where
  the 16K to 64K results matter most.
- SDK spec number 015 is also claimed by the unpushed
  `feature/llm-usage-recording` branch. The kit takes 016 on the assumption
  that 015 stays with compaction.
- The live runner keeps no summary text, so a run that loses many facts at
  once cannot be explained afterwards
  ([section 10.3](#103-without-the-trim)).
- The corpus does not reach the trigger of a large window
  ([section 10.6](#106-what-the-run-shows)).
- A stub keeps the first line of a result's message. Values that only
  the full result holds are gone once it is stubbed. In one conversation
  the summary then said the tool had returned nothing else
  ([section 10.7](#107-check-of-the-built-loop-2026-12-18)).
