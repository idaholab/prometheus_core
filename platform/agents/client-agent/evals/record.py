# This file is part of Prometheus
# https://inl.gov/super-intelligence/prometheus/
#
# Copyright 2026 Battelle Energy Alliance, LLC
# All rights reserved, see NOTICE.txt for full restrictions
# https://github.com/idaholab/prometheus_core/blob/main/NOTICE.txt
#
# Licensed under the MIT License, please see LICENSE for details
# https://github.com/idaholab/prometheus_core/blob/main/LICENSE
#
# SPDX-License-Identifier: MIT

"""Record a scripted conversation of the orchestrator loop for the compaction benchmark.

A script (``evals/scripts/<name>.yaml``) is the user's side of one conversation, and what
the benchmark asks about it afterwards::

    rows: 60                    # optional: table rows of a simulated result
    workflows: true             # optional: offer the workflow templates as tools too
    turns:
      - Run the thermal analysis of SS316 at 550 C.      # what the user says
      - say: Now its corrosion in liquid sodium at 550 C.
        expect: plan_ready                               # the status the turn ends with
      - approve: true                                    # or  reject: true
      - answers: {exposure_hours: 20000}                 # the values of a form
    probes:                     # compaction_eval.Probe entries
      - id: peak
        category: result_value
        question: What was the peak temperature of SS316 at 550 C?
        kind: number
        unit: K
        source: {tool: analyze_thermal, where: {material_id: SS316}, result: result.peak_temperature_k}
    follow_ups:                 # compaction_eval.FollowUp entries
      - id: hotter
        message: Redo the SS316 run at 600 C.
        tool: analyze_thermal
        arguments: {material_id: SS316, temperature_c: 600}

A turn must end with a reply (``answer`` or ``completed``) unless ``expect`` names the
status, or the statuses, it may end with. A conversation that goes another way than its
script is not recorded: the next turn would mean something else.

``record`` sends the turns through ``chat_flow.chat``, so the loop, its prompt, its
argument checks, its forms and its approvals are the real ones, and so is the model.
The skills are the simulated ones (``evals/skills.py``) and the conversation is stored
in memory. Compaction is off and the transcript is never trimmed: a recording is the
conversation in full, and the replay applies each strategy to it. The task plan is off
as well, whatever ``ORCHESTRATOR_TASK_PLAN`` says where the recording is made.

With ``workflows: true`` the loop is also offered the templates in ``evals/workflows``
(YAML, the workflow library's format), each as a tool named ``workflow_<id>``. The
library's own registry compiles them against the simulated skills, and its executor
runs their steps through those skills. The transcript holds of such a call what the
loop keeps of a workflow: the status of every step, the errors, and the result of the
final step as ``final_output``. A probe reads that with
``result: final_output.artifacts.0.artifact_id``; the results of the other steps are in
no message.

Run it from this agent's directory, with the model profile in the environment
(``LLM_CONFIG_FILE``, ``LLM_CONFIG_PROFILE``)::

    .venv/bin/python -m evals.record evals/scripts/screening.yaml           # record, save, check
    .venv/bin/python -m evals.record evals/scripts/screening.yaml --check   # check only: no model call

``--check`` also runs the script again on the recorded replies (``stale``) and fails when
the code as it is now would send the model something else than the recording holds. It
still says first what the script binds to. Such a recording is recorded again, with the
first command: the corpus keeps no recording of a conversation the code no longer gives.

See ``docs/design/context-compaction-eval.md``, section 5.
"""

from __future__ import annotations

import argparse
import asyncio
import contextlib
import copy
import hashlib
import json
import sys
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, AsyncIterator, Callable, Dict, Iterator, List, Mapping, Optional, Sequence, Tuple

import yaml
from prometheus_api.llm_client import ChatResponse, ContextBudget, parse_tool_calls
from prometheus_api.llm_client.compaction_eval import (
    FULL,
    Fact,
    FollowUp,
    Probe,
    RecordedCall,
    Recording,
    RecordingClient,
    bind,
    replay,
)

import conversation_store
from orchestrator import agent_loop, chat_flow, runtime, task_tracking
from orchestrator.models import ConversationRequest, ConversationStatus
from workflow_library import WorkflowRegistry
from workflow_library import registry as workflow_registry
from workflow_library.health import workflow_source_agent_id, workflow_source_agent_url

from .skills import DEFAULT_ROWS, SimulatedSkills

# The alias of the loop's own calls (``agent_loop._advance``); a title is on ``small``.
LOOP_ALIAS = "medium"
RECORDINGS = Path(__file__).resolve().parent / "recordings"
# The workflow templates a script can ask for with ``workflows: true``.
WORKFLOWS = Path(__file__).resolve().parent / "workflows"
# The statuses of a turn that ended with the loop's reply.
REPLIED = ("answer", "completed")
# What a turn can be, and the type of its value in a script.
_ACTIONS: Dict[str, type] = {"say": str, "approve": bool, "reject": bool, "answers": dict}
_KEYS = ("rows", "workflows", "turns", "probes", "follow_ups")


class ScriptError(ValueError):
    """A script is malformed, or a conversation did not go the way its script says."""


class TurnError(ScriptError):
    """Turn number ``turn`` of a conversation ended with a status its script does not expect."""

    def __init__(self, message: str, turn: int):
        super().__init__(message)
        self.turn = turn


@dataclass(frozen=True)
class Turn:
    """One request of the user: a message, an approval, a rejection or a form's values."""

    say: str = ""
    approve: bool = False
    reject: bool = False
    answers: Mapping[str, Any] = field(default_factory=dict)
    expect: Tuple[str, ...] = REPLIED

    def request(self, conversation_id: str) -> ConversationRequest:
        return ConversationRequest(
            conversation_id=conversation_id,
            query=self.say,
            plan_approved=self.approve,
            plan_rejected=self.reject,
            followup_answers=dict(self.answers) or None,
        )


def _turn(entry: Any, where: str) -> Turn:
    """The turn of one script entry, where a text alone is something the user says."""
    entry = {"say": entry} if isinstance(entry, str) else entry
    if not isinstance(entry, dict):
        raise ScriptError(f"{where}: a turn is a text or a mapping, not {entry!r}")
    actions = [name for name, kind in _ACTIONS.items() if entry.get(name) and isinstance(entry[name], kind)]
    if len(actions) != 1 or set(entry) - {actions[0], "expect"}:
        raise ScriptError(f"{where}: a turn is one of {', '.join(_ACTIONS)}, with an optional expect; got {entry!r}")
    try:
        # As the digest writes them. YAML reads an unquoted date as a date, which is no JSON value.
        json.dumps(entry.get("answers"), sort_keys=True, allow_nan=False)
    except (TypeError, ValueError) as exc:
        raise ScriptError(f"{where}: the answers of a form are plain JSON values (a date needs quotes): {exc}") from exc
    expect = entry.get("expect", REPLIED)
    expect = tuple(expect) if isinstance(expect, (list, tuple)) else (expect,)
    if not expect or any(status not in ConversationStatus.values() for status in expect):
        raise ScriptError(f"{where}: expect is one or more of {', '.join(ConversationStatus.values())}")
    return Turn(**{**entry, "expect": expect})


@dataclass(frozen=True)
class Script:
    """One scripted conversation: the user's turns, and the probes and follow-ups about it.

    ``digest`` names what the script sets: it changes with the turns, with ``rows`` and
    with ``workflows``. It does not change with ``expect``, the probes or the
    follow-ups, which can be corrected after a recording without recording again.

    It does not cover the simulated skills (``evals/skills.py``), the templates in
    ``evals/workflows`` or the loop itself, so ``check`` can pass a recording made
    before one of them changed. ``stale`` finds that: it runs the script again on the
    recorded replies and compares. Record again after such a change: the old recording
    is still a whole conversation, with the tools it was offered and the results it
    got, but it is no longer the one this script gives.
    """

    name: str
    turns: Tuple[Turn, ...]
    probes: Tuple[Probe, ...] = ()
    follow_ups: Tuple[FollowUp, ...] = ()
    rows: int = DEFAULT_ROWS
    workflows: bool = False
    digest: str = ""

    @classmethod
    def from_dict(cls, name: str, data: Any) -> "Script":
        """The script of a parsed YAML document."""
        if not isinstance(data, dict) or set(data) - set(_KEYS):
            raise ScriptError(f"{name}: a script is a mapping with some of: {', '.join(_KEYS)}")
        entries, rows, workflows = data.get("turns"), data.get("rows", DEFAULT_ROWS), data.get("workflows", False)
        if not isinstance(entries, list) or not entries:
            raise ScriptError(f"{name}: a script needs a list of turns")
        if isinstance(rows, bool) or not isinstance(rows, int) or rows < 1:
            raise ScriptError(f"{name}: rows is a number of table rows, not {rows!r}")
        if not isinstance(workflows, bool):
            raise ScriptError(f"{name}: workflows is true or false, not {workflows!r}")
        turns = tuple(_turn(entry, f"{name}, turn {number}") for number, entry in enumerate(entries, start=1))
        probes, follow_ups = (data.get(key) or [] for key in ("probes", "follow_ups"))
        if not all(isinstance(entry, dict) for entry in (*probes, *follow_ups)):
            raise ScriptError(f"{name}: every probe and every follow-up is a mapping")
        try:
            asked = tuple(FollowUp(**entry) for entry in follow_ups)
        except TypeError as exc:
            raise ScriptError(f"{name}: a follow-up has id, message, tool and arguments: {exc}") from exc
        sent = [[turn.say, turn.approve, turn.reject, dict(turn.answers)] for turn in turns]
        # Named only when it is on: a script without it keeps the digest it had.
        named = [rows, sent, "workflows"] if workflows else [rows, sent]
        return cls(
            name=name,
            turns=turns,
            probes=tuple(Probe.from_dict(entry) for entry in probes),
            follow_ups=asked,
            rows=rows,
            workflows=workflows,
            digest=hashlib.sha256(json.dumps(named, sort_keys=True).encode()).hexdigest()[:16],
        )

    @classmethod
    def load(cls, path: Path) -> "Script":
        """The script in a YAML file, named after the file."""
        return cls.from_dict(path.stem, yaml.safe_load(path.read_text(encoding="utf-8")))


@dataclass(frozen=True)
class Live:
    """A conversation run as the service runs it, for ``evals/run_live.py``.

    The loop compacts when *compaction* says so, above *threshold_tokens* where the
    model's context window allows more: the two settings of a deployment
    (``ORCHESTRATOR_COMPACTION`` and ``ORCHESTRATOR_COMPACTION_THRESHOLD_TOKENS``).
    Without compaction it trims its transcript at its own limit, as a deployment does.
    """

    compaction: bool
    threshold_tokens: Optional[int] = None


class Memory:
    """Stands in for the Valkey client of ``conversation_store``, for the pipeline of
    its transactions and for its compaction lock. One conversation runs one turn at a
    time, so no ``WATCH`` fails and the lock is always free.

    ``messages`` keeps every LLM message that was ever stored, by its id, as it was
    first stored: a conversation in full, whatever a compaction or a trim took out
    later. ``document`` is what was stored last.
    """

    def __init__(self) -> None:
        self.values: Dict[str, str] = {}
        self.messages: Dict[str, Dict[str, Any]] = {}
        self.document: Dict[str, Any] = {}

    def get(self, key: str) -> Optional[str]:
        return self.values.get(key)

    def set(self, key: str, value: str) -> None:
        self.values[key] = value
        self.document = json.loads(value)
        for message in self.document.get("llm_messages") or []:
            self.messages.setdefault(message["msg_id"], message)

    def lock(self, name: str, **kwargs: Any) -> "Memory":
        return self

    def acquire(self, blocking: bool = True) -> bool:
        return True

    def release(self) -> None:
        """Nothing is held."""

    def multi(self) -> None:
        """Nothing to queue: ``set`` writes at once."""

    def transaction(self, func: Callable[[Any], None], *watches: str) -> None:
        func(self)


@contextlib.asynccontextmanager
async def _opened(llm: Any) -> AsyncIterator[Any]:
    """*llm* where the loop opens a client of its own. It stays open for the next turn."""
    yield llm


async def _library(skills: SimulatedSkills) -> WorkflowRegistry:
    """The workflow library of a recording: the templates in ``evals/workflows``.

    The library's own registry compiles them against *skills*. A template that does not
    compile is refused here, and so is one that names the agent it comes from: the loop
    asks that agent whether it is up before each run (``verify_workflow_source_health``),
    and a recording reaches no agent.
    """
    registry = WorkflowRegistry(str(WORKFLOWS), strict=True)
    problems = list(registry.refresh(await skills.get_capabilities())["errors"])
    problems += [
        f"{workflow.source_path.name}: names a source agent, which a recording does not reach"
        for workflow in registry.list_all()
        if workflow_source_agent_id(workflow) or workflow_source_agent_url(workflow)
    ]
    if problems:
        raise ScriptError(f"{WORKFLOWS}: {'; '.join(problems)}")
    return registry


@contextlib.contextmanager
def _harness(
    skills: SimulatedSkills,
    llm: Any,
    library: Optional[WorkflowRegistry] = None,
    *,
    memory: Optional[Memory] = None,
    live: Optional[Live] = None,
) -> Iterator[None]:
    """The loop's surroundings while one conversation runs; put back afterwards.

    - The skills are *skills*: no specialist agent and no gateway.
    - The workflow library is *library*, whose steps run through *skills* as well.
      Without one the library is off.
    - The conversation is stored in *memory* and status updates go nowhere: no Valkey.
    - Every model call goes to *llm*, the one recorded client of the conversation.
    - Compaction is off and no message is trimmed, so each call sends the whole list.
      With *live* the loop compacts as *live* says, and trims where it does not compact.
    - The task plan is off (``ORCHESTRATOR_TASK_PLAN``): with it the loop is offered two
      more tools and another system prompt, which is another conversation.
    """
    memory = Memory() if memory is None else memory
    replaced = [
        (agent_loop, "get_capability_cache", lambda: skills),
        (agent_loop, "invoke_skill", skills.invoke),
        (conversation_store, "_get_conversation_store_client", lambda: memory),
        (runtime, "create_llm", lambda: _opened(llm)),
        (runtime, "store_status_update", lambda *args, **kwargs: None),
        (runtime, "compaction_enabled", lambda: live is not None and live.compaction),
        (runtime, "compaction_threshold_tokens", lambda: live.threshold_tokens if live else None),
        (runtime, "ENABLE_WORKFLOW_LIBRARY", library is not None),
        # Read from the environment when the service starts; a conversation of the
        # benchmark is the same one wherever it runs.
        (runtime, "ENABLE_TASK_PLAN", False),
        # The registry that ``get_workflow_registry`` returns, whichever module asks.
        (workflow_registry, "_workflow_registry", library),
    ]
    if live is None:
        replaced.append((agent_loop, "MAX_TRANSCRIPT_MESSAGES", sys.maxsize))
    with contextlib.ExitStack() as stack:
        # No turn is left behind for whatever runs next in this context.
        stack.callback(task_tracking.begin_turn, "", "")
        for target, name, value in replaced:
            stack.callback(setattr, target, name, getattr(target, name))
            setattr(target, name, value)
        yield


async def converse(script: Script, llm: Any, *, memory: Optional[Memory] = None, live: Optional[Live] = None) -> None:
    """Send *script*'s turns through the orchestrator loop on *llm*, one after the other.

    *llm* is an open ``AsyncLLMClient``, or a ``RecordingClient`` around one. Raises
    ``TurnError`` at the first turn that ends with a status its script does not
    expect, and ``ScriptError`` before the first turn when the script asks for
    workflow templates that cannot be offered (``_library``). *memory* is where the conversation is stored,
    for a caller that reads it afterwards, and *live* runs the loop as the service does.
    """
    conversation_id = f"eval-{script.name}"
    skills = SimulatedSkills(script.rows)
    library = await _library(skills) if script.workflows else None
    with _harness(skills, llm, library, memory=memory, live=live):
        for number, turn in enumerate(script.turns, start=1):
            # As the service does around chat(): a turn's messages carry its id.
            task_tracking.begin_turn(conversation_id, turn.say)
            response = await chat_flow.chat(turn.request(conversation_id))
            if response.status not in turn.expect:
                raise TurnError(
                    f"{script.name}, turn {number}: ended with {response.status}, "
                    f"not {' or '.join(turn.expect)}: {response.message}",
                    number,
                )


async def record(script: Script, llm: Any) -> Recording:
    """The chat calls of *script*'s conversation, run through the orchestrator loop on *llm*.

    Compaction is off and nothing is trimmed (``converse`` without ``live``).
    """
    recorder = RecordingClient(llm, name=script.name, metadata={"script": script.digest})
    await converse(script, recorder)
    return recorder.recording


async def check(script: Script, recording: Recording) -> Tuple[List[Fact], List[FollowUp]]:
    """*script*'s probes and follow-ups, bound to *recording*.

    Raises when the recording is of other turns than the script's, when its loop calls
    are not one list that a replay can walk, or when a probe or a follow-up points at
    something the conversation does not hold. It does not notice a change of the
    simulated skills, of the templates or of the loop since the recording; ``stale``
    does.
    """
    if recording.metadata.get("script") != script.digest:
        raise ScriptError(f"{script.name}: the recording is of other turns than the script's; record it again")
    calls = recording.loop_calls(LOOP_ALIAS)
    transcript = (await replay(calls, FULL, budget=ContextBudget(window=None))).transcript
    offered = {tool["function"]["name"] for tool in calls[-1].tools}
    unknown = [follow_up.id for follow_up in script.follow_ups if follow_up.tool not in offered]
    if unknown:
        raise ScriptError(f"{script.name}: the loop has no tool for the follow-ups {', '.join(unknown)}")
    return bind(script.probes, transcript), [follow_up.bound(transcript) for follow_up in script.follow_ups]


class _Recorded:
    """Stands in for the model of a recording: it gives the recorded replies again, in
    their order, whatever it is sent. What is sent is what ``stale`` compares afterwards.

    A reply is given as the message the loop stored for it, which the next recorded
    call sent back. A recorded call keeps of its reply only what the kit reads, and a
    loop stores more of it (a provider's thinking blocks, for one). A reply the loop
    did not store (a title, an empty answer, the last of the conversation) is given as
    the recorded call has it. A call that failed when it was recorded fails again.
    """

    def __init__(self, recording: Recording) -> None:
        loop = recording.loop_calls(LOOP_ALIAS)
        later = [*(call.messages for call in loop[1:]), recording.transcript(LOOP_ALIAS)]
        self._stored = {
            id(call): sent[len(call.messages)]
            for call, sent in zip(loop, later)
            if len(sent) > len(call.messages) and sent[len(call.messages)].get("role") == "assistant"
        }
        self._calls = list(recording.calls)

    async def chat(self, messages: Any, model: Any = None, trace_tags: Any = None, **kwargs: Any) -> ChatResponse:
        if not self._calls:
            raise RuntimeError("the recording holds no further reply")
        call = self._calls.pop(0)
        if call.error is not None:
            raise RuntimeError(call.error)
        # A copy: the loop keeps the message as its own, and a recording is only read.
        raw = {"choices": [{"message": copy.deepcopy(self._stored.get(id(call)) or call.answer() or {})}]}
        return ChatResponse(
            text=call.text,
            model_alias=str(model),
            provider_model=call.provider_model,
            usage=call.usage,
            raw=raw,
            tool_calls=parse_tool_calls(raw),
            finish_reason=call.finish_reason,
        )


# What a call sends beside its messages, as ``stale`` names it.
_SENT = (("alias", "alias"), ("tools", "tools"), ("tool_choice", "tool choice"), ("kwargs", "settings"))


def _difference(number: int, old: RecordedCall, new: RecordedCall) -> Optional[str]:
    """Where call *number* now sends something else than it did, or ``None``."""
    for field_name, label in _SENT:
        if getattr(old, field_name) != getattr(new, field_name):
            return f"call {number} differs from the recorded call in its {label}"
    if len(old.messages) != len(new.messages):
        return f"call {number} sends {len(new.messages)} messages, the recorded call {len(old.messages)}"
    for position, (before, after) in enumerate(zip(old.messages, new.messages)):
        if before != after:
            return f"call {number} sends another message {position} ({before.get('role')}) than the recorded call"
    return None


async def stale(script: Script, recording: Recording) -> Optional[str]:
    """Why *recording* is no longer the conversation *script* gives, or ``None`` when it is.

    The script runs again through the loop with the recorded replies in place of the
    model, so no model is called. Everything the code adds is then made by the code as
    it is now: the system prompt, the offered tools and every tool result. Each call is
    compared with the recorded one and the first that sends something else is named.
    Where every call that was made sends the same, a conversation that ends another way
    or takes another number of calls is named instead. A template that no longer compiles
    is no stale recording: its ``ScriptError`` is raised, because recording again fails
    on it too.

    This notices what ``digest`` does not cover: a change of the simulated skills, of
    the templates and of the loop, also one that is meant. A recording it names is
    recorded again, which calls the model: the corpus's test asserts that every
    committed recording is current (``tests/test_compaction_eval_corpus.py``).
    """
    recorder = RecordingClient(_Recorded(recording), name=script.name)
    another_way = None
    try:
        await converse(script, recorder)
    except TurnError as exc:
        another_way = f"the conversation now goes another way: {exc}"
    again = recorder.recording.calls
    for number, (old, new) in enumerate(zip(recording.calls, again), start=1):
        difference = _difference(number, old, new)
        if difference:
            return difference
    if another_way or len(again) == len(recording.calls):
        return another_way
    return f"the conversation now takes {len(again)} model calls, the recording has {len(recording.calls)}"


async def _run(args: argparse.Namespace) -> int:
    try:
        script = Script.load(args.script)
        out = args.out or RECORDINGS / f"{script.name}.json.gz"
        if args.check:
            recording = Recording.load(out)
        else:
            async with runtime.create_llm() as llm:
                recording = await record(script, llm)
            out.parent.mkdir(parents=True, exist_ok=True)
            # Saved before it is checked: a probe that does not bind is fixed in the script.
            recording.save(out)
        facts, follow_ups = await check(script, recording)
        # Only of a recording that was there: one made a moment ago is the current code's.
        outdated = await stale(script, recording) if args.check else None
    except (ValueError, OSError, yaml.YAMLError) as exc:
        print(f"{args.script}: {exc}", file=sys.stderr)
        return 1
    calls = len(recording.loop_calls(LOOP_ALIAS))
    print(f"{out}: {calls} loop calls; {len(facts)} probes and {len(follow_ups)} follow-ups bound")
    if outdated:
        print(
            f"{args.script}: the recording is not what the script gives now; record it again: {outdated}",
            file=sys.stderr,
        )
        return 1
    return 0


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Record a scripted orchestrator conversation with a real model.")
    parser.add_argument("script", type=Path, help="a script, e.g. evals/scripts/screening.yaml")
    parser.add_argument("--out", type=Path, help="the recording (default: evals/recordings/<script name>.json.gz)")
    parser.add_argument("--check", action="store_true", help="check the recording that is there; no model call")
    return asyncio.run(_run(parser.parse_args(argv)))


if __name__ == "__main__":  # pragma: no cover
    sys.exit(main())
