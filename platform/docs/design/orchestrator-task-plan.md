# Orchestrator Task Plan: Draft, Approve, Track, Re-approve on Deviation

| | |
| --- | --- |
| **Status** | Steps 1–4 built behind `ORCHESTRATOR_TASK_PLAN` (off by default); steps 5–6 open. Proposed 2026-12-17. |
| **Approver** | Daniel Schwen |
| **Scope** | `agents/client-agent/` orchestrator loop; `frontend/` plan card. |
| **Related** | [Client-Agent Orchestration as a Tool-Calling Loop](../docs/dev-docs/agent-loop-orchestration.md), [Mid-Execution User Approval](user-approval.md), [Hierarchical Orchestration](hierarchical-orchestration.md) |

For a request that needs several skill calls, the orchestrator first drafts a short
list of tasks, the **task plan**, and shows it to the user for approval. The loop stays
dynamic: the model still picks each next call after the previous result arrives. But it
sees the approved plan on every step, keeps the task statuses current, and when it wants
to change the plan itself (add, drop, skip or reword a task) the user is asked again.

## 1. Problem

The orchestrator is a tool-calling loop ([agent-loop-orchestration.md][loop]). Approval
covers only the *next batch* of calls, and only when a skill or workflow is flagged
`requires_approval` (§4 of that doc: "the honest version"). That leaves two gaps:

1. **The user never sees the approach.** "Mesh the bracket, run a thermal analysis and
   write a report" starts calling skills straight away. The user learns what the
   orchestrator decided to do only from the results.
2. **Nothing anchors the loop.** After each result the model decides afresh. When a step
   fails or returns something unexpected, it may change course, drop a part of the
   request, or add work the user did not ask for, and the user is not consulted.

An up-front, fully parameterized plan is not the answer: the planner it replaced failed
because later inputs depend on earlier results ([loop doc §1][loop]). The plan here is at
the level of *tasks* (outcomes), not tool calls with arguments.

## 2. Decisions

| # | Decision |
| --- | --- |
| D-1 | **The plan is a flat list of tasks** with optional `depends_on` between tasks. No nesting, at most 20 tasks. The plan card lists the tasks so that each comes after the tasks it depends on, without numbers (tasks that don't depend on each other may run in any order or at the same time), and shows each task's state with the Jobs Console's step icons. |
| D-2 | **Plan only multi-step requests.** The model proposes a plan when a request needs more than one skill call. Single-skill requests and conversational answers run as today, with no extra approval. |
| D-3 | **The model keeps the list current** with an `update_plan` tool that takes the whole list (status per task). |
| D-4 | **Deviation is a structural diff**, decided by the platform, not the model. Against the approved list: a task *added*, *removed*, newly *skipped*, brought back from skipped (*restored*), or *retitled* is a deviation and pauses for approval. Status changes (`pending` → `in_progress` → `completed`, or `failed`) and `depends_on` changes apply silently. |
| D-5 | **Per-skill `requires_approval` still asks**, even for a call inside an approved plan. The plan approval covers the approach; the specialist's flag covers the exact call (cost, irreversibility). |
| D-6 | **Behind a flag.** `ORCHESTRATOR_TASK_PLAN` (default `false`). Off, the tool catalog, system prompt and behaviour are exactly today's. |
| D-7 | **No wire change.** The approval reuses `status="plan_ready"` and the opaque `plan` dict; its `steps` are strings that today's plan card already renders. |

## 3. Design

### 3.1 State

The approved plan lives in the conversation record (`conversation:{id}` in Valkey):

```jsonc
"task_plan": {
  "goal": "PNG image with the word Popelnase",
  "version": 1,                      // +1 on every approved proposal or revision
  "tasks": [
    {"id": "1", "title": "Create an SVG with the word", "status": "completed", "depends_on": []},
    {"id": "2", "title": "Convert the SVG to PNG",      "status": "pending",   "depends_on": ["1"]}
  ]
}
```

`status` is one of `pending`, `in_progress`, `completed`, `failed`, `skipped`.
`task_plan` is a plain top-level key, so `conversation_store.merge_conversation` treats
it like `plan` and `pending_calls` (the newest turn that owns the state wins). When a new
user turn starts and the plan has no open task left (every task is `completed`, `failed`
or `skipped`), it is dropped, so a finished plan does not steer the next request.

### 3.2 Tools

Two orchestrator tools of kind `plan`, advertised only when the flag is on:

**`propose_plan(goal, tasks[{id, title, depends_on?}])`**: a new plan, or one that
replaces the current plan (a new, unrelated request).

- Validated: at least one task, at most 20, unique non-empty ids, non-empty titles,
  `depends_on` names only ids in the list and never the task itself. A problem is an
  error result the model can correct, as with any malformed call.
- A valid proposal pauses for approval (`needs_approval`).
- **It must be the only call in its message.** Any other call in the same message ends at
  once with `not_executed`: "Wait for the plan to be approved before running steps."
  Nothing runs before the user has seen the plan.

**`update_plan(tasks[{id, title?, status, depends_on?}], reason?)`**: the whole list, in
the style of a to-do tool. `title` may be left out for a task already in the plan (it
keeps its title). Without an approved plan the result is an error ("call propose_plan
first"). The platform diffs the list against the approved plan (D-4):

| Change against the approved plan | What happens |
| --- | --- |
| Only statuses, `failed`, or `depends_on` | Applied at once. Result `succeeded` with the rendered plan. The status line shows "Plan: 2 of 4 tasks done." |
| A task added, removed, newly `skipped`, back from `skipped`, or retitled | Pauses for approval, showing the changes. |

The status-only path is meant to ride in the same assistant message as the next skill
call, so tracking costs no extra LLM turn. A revision that pauses keeps its batch-mates
waiting with it (the existing batch rule), so "the mesh failed; use the coarse mesher
instead" is approved together with the first call of the new approach.

Titles are compared after collapsing whitespace and case. The prompt asks the model to
keep titles stable, so a reworded title is a deliberate change.

### 3.3 Loop integration

All in `orchestrator/agent_loop.py`, with the pure plan logic (validation, diff,
rendering) in a new `orchestrator/task_plan.py`:

- **Catalog**: `build_tool_catalog` adds the two tools when the flag is on.
- **New call**: a `plan` call is validated and diffed when it is created. A status-only
  update finishes there; a proposal or a structural revision becomes `needs_approval`,
  with the proposed plan and its changes on the call.
- **Pause**: `_drive_batch` shows a pending plan approval *before* any skill approval in
  the same batch. `approve_pending` then approves only the plan calls, so a batch-mate
  with `requires_approval` gets its own card next (D-5). Without a plan call it approves
  everything, as today.
- **Run**: an approved `plan` call applies its plan (`version + 1`) and returns
  `{"status": "approved", "plan": "<rendered>"}`.
- **Reject and reply** need no change. `plan_rejected` rejects the whole batch, so the
  previously approved plan stays as it was. A free-text reply ("skip the PNG step")
  marks the proposal `not_executed` with the reply, and the model proposes again.
- **Prompt**: when the flag is on, `prompts/orchestrator_task_plan.txt` is appended to the
  system prompt, with the rules and the current plan:

  ```
  Goal: PNG image with the word Popelnase
  1. [completed] Create an SVG with the word
  2. [pending] Convert the SVG to PNG (after 1)
  ```

  The rules: propose a plan first when the request needs more than one skill call, alone
  in its message; plan at the level of outcomes, not of every call; keep statuses current
  with `update_plan` in the same message as the next call; never deviate silently, revise
  with `update_plan` and a reason instead; keep titles unchanged; propose a new plan for a
  new, unrelated request.

### 3.4 What the user sees

The approval is a normal `plan_ready` response. The `plan` dict is opaque at every layer
(SDK `ConversationResponse.plan`, backend `ChatMessageResponse.plan`, frontend
`Record<string, unknown>`), so no contract changes:

```jsonc
{
  "kind": "task_plan",
  "intent": "PNG image with the word Popelnase",   // a revision: its reason
  "steps": ["Create an SVG with the word", "Convert the SVG to PNG (after 1)"],
  "task_plan": {
    "goal": "...", "version": 1, "tasks": [ ... ],
    "changes": {"added": [], "removed": [], "skipped": [], "retitled": [], "restored": []},
    "previous_titles": {}            // id -> approved title, for removed and retitled tasks
  }
}
```

`steps` are strings, which today's `PlanCard` (`frontend/src/features/chat/Chat.tsx`)
renders as a numbered list with Approve and Reject. A revision marks its tasks
"(new)", "(removed)", "(skipped)", "(restored)" or "(was: old title)". The structured `task_plan`
feeds the task list in the plan card (step 5). The backend's
`auto_approve` applies to a task plan like any other plan.

## 4. Consequences

- **One more approval click** for multi-step requests, and one more LLM turn (the
  proposal) per request. Single-skill requests are unaffected (D-2).
- **A revision the user asked for still asks.** "Also make it blue" in a follow-up turn
  adds a task, which is a structural change. This is deliberate in the first iteration;
  see open question Q-1.
- **Approving a plan approves its tasks, not each call.** The user sees task titles, not
  skill arguments. A skill without `requires_approval` then runs with the arguments the
  model picks, as it does without a plan, and a call held back with a change of plan runs
  with arguments the card didn't show. Plan approval is not consent to each action; a
  skill that needs that keeps `requires_approval` (D-5).
- **The plan relies on the model to report deviations.** D-4 makes the *judgement*
  deterministic, but a model that never calls `update_plan` and just calls other skills
  is not caught. A guard that bounces calls not covered by an open task was considered
  and left out (it needs tasks to name their tools, and false positives cost turns).
- **An abandoned plan lingers.** A plan stays until every task is completed, failed or
  skipped. If the model drops a plan without marking its tasks, the open tasks stay in
  every later system prompt and can steer an unrelated request; the prompt asks for a new
  `propose_plan` then, but nothing enforces it.
- **Restore.** A reloaded conversation does not re-render plan cards today
  (`get_transcript` keeps only text entries); task plans inherit that.

## 5. Implementation plan

Each step is its own PR, mergeable on its own; the flag stays off until step 6.

1. This document.
2. `orchestrator/task_plan.py` with unit tests: validate a proposal, normalize an update,
   diff, apply, render for the prompt and for the approval payload. Not wired.
3. Propose and approve: flag, `propose_plan`, `plan` calls in the loop, propose-alone
   rule, prompt section, dropping a finished plan.
4. Track and revise: `update_plan`, the silent status path and progress line, structural
   revision approval, plan-before-skill approval order.
5. Frontend: the plan card renders `plan.task_plan` as a list of tasks in dependency
   order, with the Jobs Console's step icons (`StepIcon`, moved to `components/ui` first)
   and change marks; other plans render as today. How changes and the goal look waits
   for a Figma design.
6. Turn the flag on by default after a trial with a real model.

## 6. Open questions

- **Q-1** Should a revision made in the first LLM step after a new user message be
  approved implicitly, since the user just asked for it?
- **Q-2** Should restored conversations show plan cards (shared with every plan, not only
  task plans)?
- **Q-3** A live plan panel beside the chat that ticks tasks off as they complete.
- **Q-4** Where the plan lives once the orchestrator moves into the SDK
  ([hierarchical-orchestration.md](hierarchical-orchestration.md)); a sub-orchestrator's
  plan would be a natural brief for its parent.

[loop]: ../docs/dev-docs/agent-loop-orchestration.md
