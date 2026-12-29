# Artifact Retrieval After Compaction

| | |
| --- | --- |
| **Status** | Plan only. Nothing here is built, and by decision of 2026-12-17 nothing is to be built yet. Proposed 2026-12-17; its direction was accepted on 2026-12-18 (D-4). |
| **Approver** | Daniel Schwen |
| **Jira** | Not filed. Related: epic PPLT-153 (agentic memory, retrieval and context management), PPLT-283 (DeepLynx RAG interface), PPLT-158 (retrieval best practices for agent developers). |
| **Related** | [Context Compaction for Agent Loops](context-compaction.md), [Context Compaction Benchmark](context-compaction-eval.md), [Hierarchical Orchestration](hierarchical-orchestration.md), [artifacts.md](../docs/dev-docs/artifacts.md), SDK specs [006](../../../sdk/specs/006-llm-chat-and-embeddings.md), [010](../../../sdk/specs/010-agent-artifacts-input-and-context-state.md) and [015](../../../sdk/specs/015-llm-context-compaction.md) |

A long conversation produces more artifacts than a model should be told about
on every call. This page plans how a loop finds an artifact again once it is
no longer in its context: a search over the conversation's artifacts that the
model calls as a tool (retrieval-augmented generation, RAG). It says what is
lost today, what would be indexed, where, how the model reaches it, how to
measure it before building it, and in which steps.

Readers: client-agent and SDK developers, and whoever decides when to build
this.

## 1. Decisions (2026-12-17, 2026-12-18)

| # | Decision |
| --- | --- |
| D-1 | **Every artifact stays listed for now.** The client-agent's system prompt keeps the whole artifact catalog. No bound is added. |
| D-2 | **Long conversations rely on large context windows and the compaction trigger**, which a deployment sets in tokens ([compaction section 5.3](context-compaction.md#53-thresholds)). |
| D-3 | **Retrieval is planned and not implemented.** This page is the plan. |
| D-4 | **The plan's direction is accepted (2026-12-18):** the model reaches artifacts through a `find_artifacts` tool ([section 4.2](#42-how-the-model-reaches-it)), a query is matched on words and fields before embeddings are considered ([section 4.3](#43-how-a-query-is-matched)), and the loss is measured before anything is built ([section 5](#5-measure-first)). D-3 stands: none of it is started. |

What D-4 names is accepted. The rest from section 3 on is proposed and
unconfirmed: where the index lives ([section 4.4](#44-where-the-index-lives)),
the order of the steps ([section 7](#7-steps-proposed)) and the open
questions ([section 9](#9-open-questions)).

## 2. What is lost today

### 2.1 The client-agent loses no artifact id

- The system prompt lists every artifact of the conversation on every call:
  `- {artifact_id}: {name} ({mime_type}) — {description}`, with the
  description cut to 280 characters (`_system_prompt`,
  `summarize_artifacts_for_context`).
- The list is `state["context"]["artifacts"]`. Results and uploads append to
  it (`merge_artifacts_into_context`). Nothing removes an entry and nothing
  caps it.
- Compaction does not touch the system prompt. So a compaction drops no
  artifact from the model's view.
- The benchmark confirms it. Its `artifacts` conversation has 137 artifacts.
  At a 16K window `compact` lost 0 of 160 facts in the category that holds
  artifact ids ([results 9.1](context-compaction-eval.md#91-recall)).

### 2.2 What compaction does drop

| Where the model saw it | Before | After compaction |
| --- | --- | --- |
| Tool result | id, name, type and description of each artifact; a summary of up to 2,000 characters; the result, up to 6,000 characters | A stub: status, each id with its type, the first line of the summary (200 characters), inputs added after the call (`describe_result`) |
| Covered turns | The user's request, the call with its arguments, the answer | One summary. Its `## Anchors` list keeps artifact ids, `deeplynx://` URIs and tool names: the newest 100 of each, oldest dropped first (`MAX_ANCHORS`) |

So what goes is not the id. It is what the artifact is: which run made it,
with which inputs, and what that run found. The catalog line keeps only the
name and a short description.

- In the full run at a 16K window, `compact` lost 41 of 144 result values and
  15 of 94 inputs of older runs. It lost 0 artifact ids.

### 2.3 What the full catalog costs

- In the `artifacts` conversation the system prompt and the tool schemas grew
  from 2,231 to 5,963 estimated tokens over 137 artifacts. That is about 27
  estimated tokens per artifact
  ([results 9.3](context-compaction-eval.md#93-the-window)).
- The provider counted 2.0 to 2.3 times the estimate in these conversations.
  At that rate 1,000 artifacts add about 55,000 to 62,000 provider tokens to
  every request. That is an extrapolation, not a measurement.
- The compactor cannot shrink this part. At a 16K window it took 72 % of the
  threshold.
- The whole catalog is also sent to every specialist with every skill call
  (`params["artifacts"]`), and stored in each execution record's
  `parameters_json`.

With a trigger of several hundred thousand tokens (D-2) none of this forces
a bound. It does at small windows and at low triggers.

### 2.4 Where artifacts will drop out of context

| Case | Why | When |
| --- | --- | --- |
| A bound on the catalog in the prompt | Small windows and low triggers ([results 9.7](context-compaction-eval.md#97-what-the-run-shows)) | When a deployment needs it; not now (D-1) |
| The catalog moves out of the system prompt | Prompt caching needs a stable system prompt, so the catalog becomes messages ([compaction Q-4](context-compaction.md#12-open-questions)). Messages are compacted, and the anchors keep 100 ids | With prompt caching |
| Sub-orchestrators | A child's prompt lists only the artifacts its brief names and those it makes ([hierarchical orchestration 7.1](hierarchical-orchestration.md#71-the-brief)) | With the orchestration refactor |
| Specialist loops (gmsh, build123d) | They have no catalog. After a compaction only the anchors name older artifacts | Once those loops compact ([compaction section 11](context-compaction.md#11-what-is-built-and-what-is-left)) |

### 2.5 What exists to build on

| Piece | State |
| --- | --- |
| Artifact registry in Valkey (`artifacts:conv:{id}:by_id`, `:name_to_id`, `:order`) | Lookup by id or exact normalised name, list newest first. No search. The platform sets `ARTIFACT_REGISTRY_TTL_SECONDS=0`, so entries live as long as their conversation (ADR-004 section 8); the SDK default outside the platform is 7 days. |
| A tool for the model to list, search or read artifacts | None. `/artifacts` is for the user only. |
| Check of artifact arguments | The loop accepts only ids in the conversation's catalog (`_validation_problem`). |
| DeepLynx | A file artifact is an item with name, description, properties and tags, linked `generated` from the execution record and `input_to` the executions that read it. |
| DeepLynx search in the SDK | `search.query` (text), `advanced_query` (property filters, optional text), `by_tags`, `recent`. Not used by the client-agent or the backend. Whether its text search covers file content is not known. |
| Embeddings in the SDK | `embed` on both clients, alias `embedding`. Every direct profile declares one. No code in the monorepo calls it. |
| Vector storage | None in use. DeepLynx's own database image has pgvector; the platform's Postgres does not. Whether the Valkey image's search module is loaded has not been checked. |
| Text of an artifact | Not extracted or stored anywhere. Inline JSON and text artifacts are in the registry entry. |

## 3. Goals and non-goals

**Goals**

- A loop can find an artifact of its conversation that its context no longer
  names, from a description of it: "the stress field of the IN617 run at
  850 C".
- What it gets back is enough to use the artifact: the id, and which run
  made it with which inputs.
- One search, usable by the client-agent, by sub-orchestrators and by
  specialist loops.
- The loss and the gain are measured before anything is turned on.

**Non-goals**

- Search across conversations or across a project. It needs per-user
  DeepLynx access first. PPLT-283 covers that interface.
- Search inside artifact content (the text of a report, the values of a
  mesh). It needs text extraction, which does not exist.
- Finding summarised messages again. The conversation record in DeepLynx
  will hold them ([compaction design](context-compaction.md), section 13,
  which is still in its docs PR). A search over it is a second step that
  can share this page's tool.
- Agent knowledge retrieval from documents (PPLT-158).

## 4. Proposed design

### 4.1 The artifact card

One entry per artifact and conversation. It is what a search matches and
what it returns.

| Field | From | Used for |
| --- | --- | --- |
| `artifact_id`, `name`, `description`, `mime_type`, `json_type`, `tags`, `producer_agent_id`, `created_at` | The catalog entry | Match, filter, result |
| `produced_by`: skill or workflow, its inputs, the first line of its result | The call that returned the artifact (`_record_result`) | Match, result. This is what a stub and a summary lose. |
| `turn_id` | The turn of that call | Link to the conversation record |
| `used_by`: skills that took it as input | Later calls | Result |
| `embedding` | The card's text, if embeddings are on | Match |

- The card is stored beside the catalog entry, not in it. The entry goes to
  every specialist; the card does not.
- Identity is the `artifact_id`. Two artifacts with one name are two cards.

### 4.2 How the model reaches it

A built-in tool of the loop, next to `ask_user`:

```text
find_artifacts(query, mime_type?, produced_by?, limit=5)
  -> [{artifact_id, name, mime_type, description, produced_by, created_at}]
```

- The model calls it when it needs an artifact it cannot see. It then passes
  the id to a skill as it does today.
- An id it returns is in the conversation's catalog, so the loop's argument
  check accepts it. The check reads the stored catalog, not the prompt.
- Its result is a tool result. A stub of it keeps the ids.

**Why a tool and not automatic injection.** The alternative retrieves on
every turn from the user's message and adds the hits to the prompt.

| | Tool | Automatic injection |
| --- | --- | --- |
| Cost when nothing is missing | None | A search, and tokens, on every turn |
| System prompt | Stable | Changes every turn, which defeats prompt caching |
| A reference the user makes without naming it ("plot it") | The model must notice it lacks the id | Found if the search finds it |
| Extra model call | One, when it searches | None |

Accepted (D-4): the tool first. Add injection only if the benchmark shows
that the model fails to search when it should.

### 4.3 How a query is matched

Accepted (D-4): two stages, the second only if the first measures short.

1. **Words and fields.** Tokens of the query against the card's name,
   description and `produced_by`, plus the filters. A conversation has
   hundreds of cards, so this needs no index. Material names, temperatures
   and file names are exact tokens, which this matches well.
2. **Embeddings.** One vector per card, written when the card is. A query is
   embedded and ranked by cosine similarity, combined with the word score.
   For a few thousand cards per conversation a full scan is enough; no
   vector index is needed. This finds paraphrases: "the hot one".

Which stage is enough is a measurement (section 5), not a claim.

### 4.4 Where the index lives

| Option | For | Against |
| --- | --- | --- |
| **A. In the conversation state**, searched in the client-agent's process | No new service or storage. The catalog is already there. | Grows the stored state. Sub-orchestrators and specialists cannot reach it. |
| **B. Backend API** over its own store (`/v1/artifacts/search`) | One search for every agent. Fits the rule that agents hold no Valkey access. Ownership is checked where it is today. | A new endpoint and its storage. A network call per search. |
| **C. Valkey search module** | Vector and text search without another service. | Unverified that the module is loaded. Only the client-agent may use Valkey. |
| **D. DeepLynx** (its search, or the RAG interface of PPLT-283) | Permanent. Also the path to project-wide search. | Text search coverage unknown. One shared service key until per-user access lands. PPLT-283 is unassigned. |

Proposed: A for the first version and the measurement, B when a second
consumer exists (a sub-orchestrator or a specialist loop). D is the later
path for search beyond one conversation.

### 4.5 The catalog in the prompt, once it is bounded

Not now (D-1). When a deployment sets a bound, the prompt lists:

- the artifacts of the task in progress and of this turn's uploads,
- the artifacts named in the verbatim tail,
- the newest ones up to the bound,
- and one line: how many older artifacts are not listed, and that
  `find_artifacts` finds them.

The bound is a setting with no default value, as the compaction trigger is.

### 4.6 Other loops

- **Sub-orchestrators** get the tool from the orchestrator base class. A
  child sees the whole conversation's artifacts through it, which the design
  already allows by id.
- **Specialist loops** get an SDK helper over option B. Their own ids
  (build123d's `img-N`) are not conversation artifacts and stay with their
  pins and state digest.

## 5. Measure first

Nothing is built for production before these numbers exist.

1. **The loss without retrieval.** A replay arm that bounds the catalog in
   each recorded system prompt to the newest N lines. The `artifacts` and
   `workflow` conversations ask for old ids, so their probes and follow-ups
   should fail. If they do not, retrieval is not needed at that bound.
2. **Retrieval alone.** For each probe and follow-up that names an artifact,
   a query and the expected id. Metric: the expected id is in the top 1, top
   3 and top 5. Stage 1 against stage 2 of section 4.3.
3. **End to end.** The same arm with `find_artifacts` offered. Metrics:
   probes right, follow-ups right, searches made, searches that were needed
   and not made, added tokens and seconds.

- The kit grades the first tool call of a follow-up. With a search in front
  it must grade the first skill call after up to a few searches.
- The corpus has 34 probes about artifact ids and 9 follow-ups whose call
  takes an artifact id, 10 and 3 of them in `artifacts`. That is enough to
  see a large loss, not to compare two matchers that are close.

## 6. Security and privacy

- **Card text is data.** Names and descriptions are written by agents and
  users. A search result can carry text that reads like an instruction. It
  is returned as a tool result, marked as retrieved data, and never added to
  the system prompt.
- **Scope.** A search covers one conversation. The caller's right to that
  conversation is checked where artifact content is checked today.
- **Embedding providers.** Under the `anthropic` and `anl_asksage` profiles
  the `embedding` alias is a third party's service, with its own key
  (`EMBEDDING_API_KEY`). Embedding a card sends its text there. Stage 2 is
  off unless a deployment turns it on, and it never embeds artifact content.
- **Lifetime.** The platform keeps registry entries as long as their
  conversation (`ARTIFACT_REGISTRY_TTL_SECONDS=0`, ADR-004 section 8); the
  SDK default outside the platform is 7 days. A card must live as long as
  its conversation, as the catalog entry does.

## 7. Steps (proposed)

None is started. Each is one PR of about 300 changed lines, behind a flag or
unwired, and the sequence is to be confirmed before any code.

| # | Step | Where | Depends on |
| --- | --- | --- | --- |
| A0 | **Measure the loss.** The bounded-catalog arm in the kit and the runner; results in the benchmark page. | sdk, client-agent, docs | The benchmark's full replay ([results](context-compaction-eval.md#9-full-run-results-2026-12-17)) |
| A1 | **Cards.** The producing call, kept beside each catalog entry. Nothing reads it. | client-agent | – |
| A2 | **`find_artifacts`, stage 1,** behind a flag that is off by default. | client-agent | A1 |
| A3 | **Benchmark with the tool.** Retrieval alone and end to end; the decision on stage 2. | sdk, client-agent, docs | A0, A2 |
| A4 | **Catalog bound** as a setting that is not set by default. | client-agent | A2 |
| A5 | **Embeddings (stage 2),** only if A3 says so: vectors with the cards, a ranking helper in the SDK. | sdk, client-agent | A3 |
| A6 | **Backend search API** and the SDK helper, for sub-orchestrators and specialist loops. | backend, sdk | A2, the orchestration refactor |
| A7 | **Beyond one conversation,** through DeepLynx. Not planned here. | – | PPLT-283, per-user DeepLynx access |

A0 is worth doing even if nothing follows: it says at which bound the
catalog starts to cost facts.

## 8. Alternatives considered

- **Only larger windows and a later trigger.** This is today's decision
  (D-1, D-2). It holds while the catalog is a small share of the trigger.
- **A higher anchor cap.** Keeps more ids, not what they are, and grows
  every summary.
- **An artifact table written by the summariser.** A model would copy ids,
  which it can misquote. The anchors are filled by code for that reason.
- **A vector database.** Not needed at the size of one conversation.

## 9. Open questions

- **Q-1 What counts as found.** The id alone, or also the result values of
  the run that made it? The benchmark's losses are result values. Finding
  those means searching the summarised messages, not only the cards.
- **Q-2 Who owns the search.** The client-agent (option A), the backend
  (B), or the DeepLynx RAG interface (PPLT-283, in progress and unassigned;
  a comment on it says it may duplicate another effort).
- **Q-3 Content.** Whether reports and tables should be searchable by what
  they say. That needs text extraction and a decision on where the text may
  be sent.
- **Q-4 Embedding provider.** Whether card text may go to the embedding
  provider of each profile.
- **Q-5 Valkey search.** Whether the module is loaded in the deployed image
  and whether the client-agent's ACL may use it.
- **Q-6 Corpus.** Whether the benchmark gets more artifact questions before
  stage 1 and stage 2 are compared.
