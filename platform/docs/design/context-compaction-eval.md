# Context Compaction Benchmark

| | |
| --- | --- |
| **Status** | The SDK kit is built (steps 10a to 10f, SDK 0.19.0), and so are the orchestrator's simulated skills, script format, recorder, the 2 pilot conversations (10g), the replay runner and the pilot run (10h), and the other 8 conversations (10i). The results of the full run are not written up yet. Proposed 2026-12-16. Pilot results: [section 8](#8-pilot-results-2026-12-17). |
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
off and on at a reduced window. For the orchestrator that takes
`ORCHESTRATOR_COMPACTION` and an `LLM_CONFIG_FILE` whose
`model_info.max_input_tokens` is small; no code changes.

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
| 10i | **Full run.** In several PRs: the three changes to the compactor that the pilot called for (a summary with a length bound and an output limit; a tail that leaves room for what a compaction keeps; another attempt once the list has grown, instead of none after two failures; SDK 0.20.0), catalog workflows in the recorder, the other 8 scripts and recordings, then the results and the answer to Q-2 in this document. | sdk, client-agent, docs | 10h |
| 10j | **Orchestrator, live.** Flag off against on. | client-agent | 10i, design step 6d |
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

The last row fails today. The full run (10i) waits for three changes to the
compactor: a summary with a length bound, an output limit of its own on the
summary call, and a decision on what a loop does after a rejected summary.
The smallest window of the full run also has to leave room for the
orchestrator's growing system prompt.

## 9. Open points

- The context windows of the `amsc`, `genesis`, `inl_hpc` and `ollama`
  profiles are unknown (design question Q-6). Those are the deployments where
  the 16K to 64K results matter most.
- SDK spec number 015 is also claimed by the unpushed
  `feature/llm-usage-recording` branch. The kit takes 016 on the assumption
  that 015 stays with compaction.
