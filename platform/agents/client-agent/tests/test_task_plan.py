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

"""Task plan: validation, whole-list updates, structural diff, rendering."""

from __future__ import annotations

from typing import Any, Dict

import pytest

from orchestrator import task_plan
from orchestrator.task_plan import Changes, PlanError

TASKS = [
    {"id": "1", "title": "Create the SVG"},
    {"id": 2, "title": "  Convert   to PNG ", "depends_on": [1]},
]


def approved() -> Dict[str, Any]:
    return task_plan.approve(task_plan.propose("A PNG with the word", TASKS), None)


def test_propose_normalizes_ids_titles_and_starts_pending() -> None:
    plan = task_plan.propose(" A PNG  with the word ", TASKS)

    assert plan == {
        "goal": "A PNG with the word",
        "version": 0,
        "tasks": [
            {"id": "1", "title": "Create the SVG", "status": "pending", "depends_on": []},
            {"id": "2", "title": "Convert to PNG", "status": "pending", "depends_on": ["1"]},
        ],
    }


@pytest.mark.parametrize(
    ("goal", "tasks", "error"),
    [
        ("", TASKS, "goal"),
        ("g", [], "non-empty list"),
        ("g", "1. do it", "non-empty list"),
        ("g", [{"id": str(i), "title": "t"} for i in range(task_plan.MAX_TASKS + 1)], "at most"),
        ("g", ["do it"], "object"),
        ("g", [{"title": "t"}], "non-empty id"),
        ("g", [{"id": "1", "title": "a"}, {"id": "1", "title": "b"}], "unique: 1"),
        ("g", [{"id": "1", "title": " "}], "needs a title"),
        ("g", [{"id": "1", "title": "a", "depends_on": "2"}], "list of task ids"),
        ("g", [{"id": "1", "title": "a", "depends_on": ["9"]}], "unknown task(s) 9"),
        ("g", [{"id": "1", "title": "a", "depends_on": ["1"]}], "itself"),
        (
            "g",
            [
                {"id": "1", "title": "a", "depends_on": ["3"]},
                {"id": "2", "title": "b", "depends_on": ["1"]},
                {"id": "3", "title": "c", "depends_on": ["2"]},
            ],
            "cycle: 1 -> 3 -> 2 -> 1",
        ),
    ],
)
def test_propose_rejects_malformed_plans(goal: str, tasks: Any, error: str) -> None:
    with pytest.raises(PlanError, match=error.replace("(", r"\(").replace(")", r"\)")):
        task_plan.propose(goal, tasks)


def test_a_dependency_named_twice_counts_once() -> None:
    plan = task_plan.propose(
        "g",
        [
            {"id": "1", "title": "a"},
            {"id": "2", "title": "b"},
            {"id": "3", "title": "c", "depends_on": ["2", 1, "2", "1"]},
        ],
    )

    assert plan["tasks"][2]["depends_on"] == ["2", "1"]


def test_text_that_goes_into_every_prompt_has_a_length_cap() -> None:
    long_title = "x" * (task_plan.MAX_TITLE + 1)

    with pytest.raises(PlanError, match="goal is 201 characters long; the limit is 200"):
        task_plan.propose(long_title, TASKS)
    with pytest.raises(PlanError, match="title of task 1 is 201"):
        task_plan.propose("g", [{"id": "1", "title": long_title}])
    with pytest.raises(PlanError, match="title of task 3 is 201"):
        task_plan.update(approved(), [{"id": "1"}, {"id": "2"}, {"id": "3", "title": long_title}])
    with pytest.raises(PlanError, match="reason is 501"):
        task_plan.approval(approved(), reason="x" * (task_plan.MAX_REASON + 1))


def test_approve_bumps_the_version_of_the_previous_plan() -> None:
    first = approved()
    second = task_plan.approve(task_plan.propose("other", TASKS), first)

    assert (first["version"], second["version"]) == (1, 2)


def test_update_keeps_what_it_leaves_out() -> None:
    plan = approved()

    updated = task_plan.update(plan, [{"id": "1", "status": "completed"}, {"id": "2"}])

    assert updated["goal"] == plan["goal"] and updated["version"] == 1
    assert updated["tasks"] == [
        {"id": "1", "title": "Create the SVG", "status": "completed", "depends_on": []},
        {"id": "2", "title": "Convert to PNG", "status": "pending", "depends_on": ["1"]},
    ]
    assert task_plan.diff(plan, updated) == Changes()


@pytest.mark.parametrize(
    ("status", "kept"),
    [
        ("pending", "pending"),
        ("in_progress", "in_progress"),
        ("completed", "pending"),
        ("failed", "pending"),
        ("skipped", "pending"),
    ],
)
def test_a_new_task_has_not_run_yet(status: str, kept: str) -> None:
    updated = task_plan.update(approved(), [{"id": "1"}, {"id": "2"}, {"id": "3", "title": "c", "status": status}])

    assert updated["tasks"][2]["status"] == kept


@pytest.mark.parametrize(
    ("tasks", "error"),
    [
        ([{"id": "1", "status": "done"}], "unknown status 'done'"),
        ([{"id": "1"}, {"id": "3"}], "New task 3 needs a title"),
        ([{"id": "1"}, {"id": "2", "depends_on": ["7"]}], "unknown task"),
    ],
)
def test_update_rejects_malformed_lists(tasks: Any, error: str) -> None:
    with pytest.raises(PlanError, match=error):
        task_plan.update(approved(), tasks)


def test_status_and_dependency_changes_are_not_structural() -> None:
    plan = approved()
    updated = task_plan.update(
        plan,
        [
            {"id": "1", "status": "failed", "title": "create  the svg"},  # same title, other spacing/case
            {"id": "2", "status": "in_progress", "depends_on": []},
        ],
    )

    assert not task_plan.diff(plan, updated).structural


def test_structural_changes_are_detected() -> None:
    plan = task_plan.approve(
        task_plan.propose(
            "g",
            [
                {"id": "1", "title": "a"},
                {"id": "2", "title": "b"},
                {"id": "3", "title": "c"},
                {"id": "4", "title": "d"},
            ],
        ),
        None,
    )
    plan["tasks"][3]["status"] = "skipped"  # skipped before: not a new skip
    updated = task_plan.update(
        plan,
        [
            {"id": "1", "title": "A different task"},
            {"id": "2", "status": "skipped"},
            {"id": "4"},
            {"id": "5", "title": "e"},
        ],
    )

    changes = task_plan.diff(plan, updated)

    assert changes == Changes(added=("5",), removed=("3",), skipped=("2",), retitled=("1",))
    assert changes.structural
    assert changes.as_dict() == {"added": ["5"], "removed": ["3"], "skipped": ["2"], "retitled": ["1"], "restored": []}


def test_bringing_back_a_skipped_task_is_structural() -> None:
    plan = approved()
    plan["tasks"][1]["status"] = "skipped"
    updated = task_plan.update(plan, [{"id": "1"}, {"id": "2", "status": "pending"}])

    changes = task_plan.diff(plan, updated)

    assert changes == Changes(restored=("2",)) and changes.structural
    payload = task_plan.approval(updated, previous=plan, changes=changes)
    assert payload["steps"] == ["Create the SVG", "Convert to PNG (after 1; restored)"]


def test_has_open_tasks() -> None:
    plan = approved()
    assert task_plan.has_open_tasks(plan)
    assert not task_plan.has_open_tasks(None)
    for task, status in zip(plan["tasks"], ("completed", "skipped")):
        task["status"] = status
    assert not task_plan.has_open_tasks(plan)


def test_render_and_progress() -> None:
    plan = task_plan.update(approved(), [{"id": "1", "status": "completed"}, {"id": "2"}])

    assert task_plan.render(plan) == (
        "Goal: A PNG with the word\n1. [completed] Create the SVG\n2. [pending] Convert to PNG (after 1)"
    )
    assert task_plan.render(None) == "(no approved plan)"
    assert task_plan.progress(plan) == "Plan: 1 of 2 tasks done."


def test_approval_of_a_proposal_lists_tasks_with_positions() -> None:
    plan = task_plan.propose("g", [{"id": "b", "title": "First"}, {"id": "a", "title": "Second", "depends_on": ["b"]}])

    payload = task_plan.approval(plan)

    assert payload["kind"] == "task_plan"
    assert payload["intent"] == "g"
    assert payload["steps"] == ["First", "Second (after 1)"]
    assert payload["task_plan"]["tasks"] == plan["tasks"]
    assert payload["task_plan"]["changes"] == Changes().as_dict()
    assert payload["task_plan"]["previous_titles"] == {}


def test_approval_of_a_revision_marks_every_change() -> None:
    plan = task_plan.approve(
        task_plan.propose("g", [{"id": "1", "title": "a"}, {"id": "2", "title": "b"}, {"id": "3", "title": "c"}]),
        None,
    )
    updated = task_plan.update(
        plan,
        [
            {"id": "1", "status": "completed"},
            {"id": "2", "title": "b, coarser"},
            {"id": "4", "title": "d", "depends_on": ["1"]},
        ],
    )
    changes = task_plan.diff(plan, updated)

    payload = task_plan.approval(updated, previous=plan, changes=changes, reason="  The fine mesh failed. ")

    assert payload["intent"] == "The fine mesh failed."
    assert payload["steps"] == ["a (completed)", "b, coarser (was: b)", "d (after 1; new)", "c (removed)"]
    assert payload["task_plan"]["changes"] == {
        "added": ["4"],
        "removed": ["3"],
        "skipped": [],
        "retitled": ["2"],
        "restored": [],
    }
    assert payload["task_plan"]["previous_titles"] == {"3": "c", "2": "b"}


def test_approval_marks_a_new_skip() -> None:
    plan = approved()
    updated = task_plan.update(plan, [{"id": "1"}, {"id": "2", "status": "skipped"}])

    payload = task_plan.approval(updated, previous=plan, changes=task_plan.diff(plan, updated))

    assert payload["steps"] == ["Create the SVG", "Convert to PNG (after 1; skipped)"]
