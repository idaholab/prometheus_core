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

"""The orchestrator's task plan: a to-do list the user approves (pure logic, no I/O).

A plan is a plain dict, stored as ``state["task_plan"]``::

    {"goal": str, "version": int,
     "tasks": [{"id": str, "title": str, "status": str, "depends_on": [str, ...]}]}

The model proposes a plan, then keeps it current with whole-list updates. :func:`diff`
decides whether an update is a structural change (a task added, removed, newly skipped,
brought back from skipped, or retitled), which the user must approve, or only progress,
which applies at once.
Design: ``docs/design/orchestrator-task-plan.md``.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Dict, List, Mapping, Optional, Tuple

STATUSES = ("pending", "in_progress", "completed", "failed", "skipped")
OPEN_STATUSES = frozenset({"pending", "in_progress"})
MAX_TASKS = 20
# The plan goes back into the system prompt on every step, so its text stays short.
MAX_TITLE = 200  # the goal and each task title
MAX_REASON = 500


class PlanError(ValueError):
    """A proposal or update the model must correct; the message is its tool result."""


@dataclass(frozen=True)
class Changes:
    """Task ids that changed structurally against the approved plan."""

    added: Tuple[str, ...] = ()
    removed: Tuple[str, ...] = ()
    skipped: Tuple[str, ...] = ()
    retitled: Tuple[str, ...] = ()
    restored: Tuple[str, ...] = ()  # skipped before, not any more

    @property
    def structural(self) -> bool:
        return bool(self.added or self.removed or self.skipped or self.retitled or self.restored)

    def as_dict(self) -> Dict[str, List[str]]:
        return {
            "added": list(self.added),
            "removed": list(self.removed),
            "skipped": list(self.skipped),
            "retitled": list(self.retitled),
            "restored": list(self.restored),
        }


def _text(value: Any) -> str:
    return " ".join(str(value).split()) if value is not None else ""


def _short(value: Any, limit: int, what: str) -> str:
    text = _text(value)
    if len(text) > limit:
        raise PlanError(f"{what} is {len(text)} characters long; the limit is {limit}.")
    return text


def _same_title(a: str, b: str) -> bool:
    return _text(a).casefold() == _text(b).casefold()


def _raw_tasks(raw: Any) -> List[Mapping[str, Any]]:
    if not isinstance(raw, list) or not raw:
        raise PlanError("tasks must be a non-empty list.")
    if len(raw) > MAX_TASKS:
        raise PlanError(f"A plan has at most {MAX_TASKS} tasks; merge related steps.")
    if not all(isinstance(item, Mapping) for item in raw):
        raise PlanError("Every task must be an object with an id and a title.")
    ids = [_text(item.get("id")) for item in raw]
    if not all(ids):
        raise PlanError("Every task needs a non-empty id.")
    duplicates = sorted({task_id for task_id in ids if ids.count(task_id) > 1})
    if duplicates:
        raise PlanError(f"Task ids must be unique: {', '.join(duplicates)}.")
    return list(raw)


def _depends_on(item: Mapping[str, Any], default: List[str]) -> List[str]:
    raw = item.get("depends_on")
    if raw is None:
        return list(default)
    if not isinstance(raw, list):
        raise PlanError(f"depends_on of task {_text(item.get('id'))} must be a list of task ids.")
    # A dependency named twice counts once, in the order given.
    return list(dict.fromkeys(_text(dep) for dep in raw if _text(dep)))


def _check_dependencies(tasks: List[Dict[str, Any]]) -> None:
    known = {task["id"] for task in tasks}
    for task in tasks:
        unknown = [dep for dep in task["depends_on"] if dep not in known]
        if unknown:
            raise PlanError(f"Task {task['id']} depends on unknown task(s) {', '.join(unknown)}.")
        if task["id"] in task["depends_on"]:
            raise PlanError(f"Task {task['id']} cannot depend on itself.")
    graph = {task["id"]: task["depends_on"] for task in tasks}
    done: set[str] = set()

    def visit(task_id: str, path: Tuple[str, ...]) -> None:
        if task_id in path:
            raise PlanError(f"Tasks depend on each other in a cycle: {' -> '.join((*path, task_id))}.")
        if task_id in done:
            return
        for dep in graph[task_id]:
            visit(dep, (*path, task_id))
        done.add(task_id)

    for task_id in graph:
        visit(task_id, ())


def propose(goal: Any, raw_tasks: Any) -> Dict[str, Any]:
    """A validated new plan, every task pending, not yet approved (version 0)."""
    goal_text = _short(goal, MAX_TITLE, "goal")
    if not goal_text:
        raise PlanError("goal must describe what the plan achieves.")
    tasks: List[Dict[str, Any]] = []
    for item in _raw_tasks(raw_tasks):
        title = _short(item.get("title"), MAX_TITLE, f"The title of task {_text(item.get('id'))}")
        if not title:
            raise PlanError(f"Task {_text(item.get('id'))} needs a title.")
        tasks.append(
            {"id": _text(item["id"]), "title": title, "status": "pending", "depends_on": _depends_on(item, [])}
        )
    _check_dependencies(tasks)
    return {"goal": goal_text, "version": 0, "tasks": tasks}


def update(approved: Mapping[str, Any], raw_tasks: Any) -> Dict[str, Any]:
    """The whole-list update applied over the approved plan (same goal and version).

    A task already in the plan keeps its title, status and dependencies unless the update
    gives new ones. A new task needs a title and has not run yet: it may be pending, or
    in_progress when a call in the same message starts it (that call waits for the user's
    approval too); any other status the update gives it becomes pending.
    """
    existing = {task["id"]: task for task in approved.get("tasks") or []}
    tasks: List[Dict[str, Any]] = []
    for item in _raw_tasks(raw_tasks):
        task_id = _text(item["id"])
        before = existing.get(task_id)
        title = _short(item.get("title"), MAX_TITLE, f"The title of task {task_id}") or (
            before["title"] if before else ""
        )
        if not title:
            raise PlanError(f"New task {task_id} needs a title.")
        status = _text(item.get("status")) or (before["status"] if before else "pending")
        if status not in STATUSES:
            raise PlanError(f"Task {task_id} has unknown status '{status}'; use one of {', '.join(STATUSES)}.")
        if before is None and status not in OPEN_STATUSES:
            status = "pending"
        depends_on = _depends_on(item, before["depends_on"] if before else [])
        tasks.append({"id": task_id, "title": title, "status": status, "depends_on": depends_on})
    _check_dependencies(tasks)
    return {"goal": approved.get("goal") or "", "version": int(approved.get("version") or 0), "tasks": tasks}


def diff(approved: Mapping[str, Any], updated: Mapping[str, Any]) -> Changes:
    """What changed structurally from *approved* to *updated*; statuses and dependencies don't count."""
    before = {task["id"]: task for task in approved.get("tasks") or []}
    after = {task["id"]: task for task in updated.get("tasks") or []}
    return Changes(
        added=tuple(task_id for task_id in after if task_id not in before),
        removed=tuple(task_id for task_id in before if task_id not in after),
        skipped=tuple(
            task_id
            for task_id, task in after.items()
            if task_id in before and task["status"] == "skipped" and before[task_id]["status"] != "skipped"
        ),
        retitled=tuple(
            task_id
            for task_id, task in after.items()
            if task_id in before and not _same_title(task["title"], before[task_id]["title"])
        ),
        restored=tuple(
            task_id
            for task_id, task in after.items()
            if task_id in before and before[task_id]["status"] == "skipped" and task["status"] != "skipped"
        ),
    )


def approve(plan: Mapping[str, Any], previous: Optional[Mapping[str, Any]]) -> Dict[str, Any]:
    """*plan* as the approved plan, one version after *previous*."""
    version = int((previous or {}).get("version") or 0) + 1
    return {"goal": plan["goal"], "version": version, "tasks": [dict(task) for task in plan["tasks"]]}


def has_open_tasks(plan: Optional[Mapping[str, Any]]) -> bool:
    return bool(plan) and any(task["status"] in OPEN_STATUSES for task in plan.get("tasks") or [])


def render(plan: Optional[Mapping[str, Any]]) -> str:
    """The plan as the model sees it in the system prompt."""
    if not plan:
        return "(no approved plan)"
    lines = [f"Goal: {plan.get('goal') or ''}"]
    for task in plan.get("tasks") or []:
        after = f" (after {', '.join(task['depends_on'])})" if task["depends_on"] else ""
        lines.append(f"{task['id']}. [{task['status']}] {task['title']}{after}")
    return "\n".join(lines)


def progress(plan: Mapping[str, Any]) -> str:
    """One status line, e.g. ``Plan: 2 of 4 tasks done.``"""
    tasks = plan.get("tasks") or []
    done = sum(1 for task in tasks if task["status"] == "completed")
    return f"Plan: {done} of {len(tasks)} tasks done."


def approval(
    plan: Mapping[str, Any],
    *,
    previous: Optional[Mapping[str, Any]] = None,
    changes: Optional[Changes] = None,
    reason: str = "",
) -> Dict[str, Any]:
    """The ``plan_ready`` payload for a proposal (no *changes*) or a revision of *previous*.

    ``steps`` are display strings, which every plan card renders; ``task_plan`` carries the
    structure (tasks, statuses, changes, the old titles) for the plan card's task list.
    """
    changes = changes or Changes()
    tasks = plan.get("tasks") or []
    position = {task["id"]: index for index, task in enumerate(tasks, start=1)}
    old = {task["id"]: task for task in (previous or {}).get("tasks") or []}
    steps: List[str] = []
    for task in tasks:
        marks: List[str] = []
        if task["depends_on"]:
            marks.append("after " + ", ".join(str(position[dep]) for dep in task["depends_on"]))
        if task["id"] in changes.added:
            marks.append("new")
        elif task["id"] in changes.skipped:
            marks.append("skipped")
        elif task["id"] in changes.restored:
            marks.append("restored")
        elif changes.structural and task["status"] not in OPEN_STATUSES:
            marks.append(task["status"])
        if task["id"] in changes.retitled:
            marks.append(f"was: {old[task['id']]['title']}")
        steps.append(task["title"] + (f" ({'; '.join(marks)})" if marks else ""))
    steps.extend(f"{old[task_id]['title']} (removed)" for task_id in changes.removed)
    return {
        "kind": "task_plan",
        "intent": _short(reason, MAX_REASON, "reason") or plan.get("goal") or "",
        "steps": steps,
        "task_plan": {
            **dict(plan),
            "changes": changes.as_dict(),
            # The approved titles of removed and retitled tasks, which the new list no longer has.
            "previous_titles": {task_id: old[task_id]["title"] for task_id in (*changes.removed, *changes.retitled)},
        },
    }
