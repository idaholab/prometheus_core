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

"""The compaction evaluation kit's probes, answer key and rule-based graders (spec 016)."""

from __future__ import annotations

import json
from dataclasses import replace

import pytest

from prometheus_api.llm_client.compaction_eval import (
    CATEGORIES,
    CORRECT,
    FABRICATED,
    KINDS,
    MISSING,
    STALE,
    WRONG,
    Fact,
    Probe,
    ProbeError,
    bind,
    grade,
    survives,
)


def _call(call_id: str, name: str, arguments: dict | str) -> dict:
    encoded = arguments if isinstance(arguments, str) else json.dumps(arguments)
    return {"id": call_id, "type": "function", "function": {"name": name, "arguments": encoded}}


def _thermal(call_id: str, material: str, temperature_c: int) -> dict:
    return _call(call_id, "thermal", {"material": material, "temperature_c": temperature_c})


SS316_RESULT = {
    "status": "completed",
    "artifacts": [{"artifact_id": "art-12", "name": "ss316.csv"}],
    "summary": "Peak temperature 612.5 K at node 4411.\nMargin 18 %.",
    # The client-agent stores the skill's payload as a JSON string inside the JSON result.
    "result": json.dumps({"peak_temperature_k": 612.5, "margin": 0.18, "converged": True}),
    "warnings": None,
}
ALLOY_RESULT = {
    "status": "completed",
    "artifacts": [{"artifact_id": "art-13", "name": "alloy617.csv"}],
    "result": json.dumps({"peak_temperature_k": 655.0}),
}
TRANSCRIPT = [
    {"role": "system", "content": "You are an engineering assistant."},
    {"role": "user", "content": "Screen SS316 and Alloy 617 at 550 °C. Keep the wall under 12 mm."},
    {
        "role": "assistant",
        "content": None,
        "tool_calls": [_thermal("c1", "SS316", 550), _thermal("c2", "Alloy 617", 550)],
    },
    {"role": "tool", "tool_call_id": "c1", "content": json.dumps(SS316_RESULT)},
    {"role": "tool", "tool_call_id": "c2", "content": json.dumps(ALLOY_RESULT)},
    {"role": "assistant", "content": "SS316 peaks at 612.5 K and Alloy 617 at 655 K."},
    {"role": "user", "content": "Correction: run SS316 at 600 °C, not 550 °C."},
    {"role": "assistant", "content": None, "tool_calls": [_thermal("c3", "SS316", 600)]},
    {
        "role": "tool",
        "tool_call_id": "c3",
        "content": json.dumps({"status": "failed", "error": "Mesh did not converge"}),
    },
    {
        "role": "user",
        "content": [
            {"type": "text", "text": "The drawing shows a flange 40 mm thick."},
            {"type": "image_url", "image_url": {"url": "data:image/png;base64,AAAA"}},
            "a bare string",
        ],
    },
    {"role": "assistant", "content": "Noted."},
]
SS316 = {"material": "SS316"}


def _probe(source: dict | None = None, **fields) -> Probe:
    defaults = {"id": "p1", "category": "result_value", "question": "What was it?"}
    return Probe(**{**defaults, **fields, "source": source})


def _fact(kind: str, *expected: str, **fields) -> Fact:
    """A fact with a given answer key, for the graders."""
    return Fact(_probe({"index": 0}, kind=kind, expected=expected, **fields), expected, 0)


NEVER_STATED = Fact(_probe(category="decision"))


# --- Probe -----------------------------------------------------------------------------


def test_the_categories_and_kinds_are_fixed():
    """REQ-016-13."""
    assert CATEGORIES == (
        "artifact_id",
        "older_input",
        "result_value",
        "constraint",
        "decision",
        "error_fix",
        "correction",
        "open_item",
    )
    assert KINDS == ("exact", "number", "text")
    assert (CORRECT, STALE, WRONG, MISSING, FABRICATED) == (
        "correct",
        "stale",
        "wrong",
        "missing",
        "fabricated",
    )


def test_a_probe_defaults_to_a_text_answer_that_is_never_stated():
    """REQ-016-13."""
    probe = Probe(id="p1", category="decision", question="Which mesher was chosen?")

    assert (probe.kind, probe.expected, probe.stale, probe.unit) == ("text", (), (), ())
    assert (probe.tolerance, probe.source) == (0.0, None)


@pytest.mark.parametrize(
    ("fields", "message"),
    [
        ({"category": "trivia"}, "unknown category 'trivia'"),
        ({"kind": "regex"}, "unknown kind 'regex'"),
        ({"expected": ("612",)}, "expected needs a source"),
        ({"expected": ("612",), "source": {}}, "expected needs a source"),
        ({"kind": "text", "unit": ("K",)}, "only a number probe has a unit"),
        ({"kind": "exact", "unit": ("K",)}, "only a number probe has a unit"),
        ({"kind": "number", "tolerance": -0.01}, "tolerance must not be negative"),
        ({"expected": ("612", " "), "source": {"index": 0}}, "a blank answer"),
        ({"stale": ("",)}, "a blank answer"),
        ({"kind": "number", "expected": ("612 K",), "source": {"index": 0}}, "'612 K' is not"),
        ({"kind": "number", "stale": ("about 600",)}, "'about 600' is not a number"),
        ({"kind": "number", "stale": ("3.14.15",)}, "'3.14.15' is not a number"),
    ],
)
def test_a_malformed_probe_is_refused(fields, message):
    """REQ-016-13."""
    with pytest.raises(ProbeError, match=message) as raised:
        _probe(**fields)

    assert "'p1'" in str(raised.value)
    assert isinstance(raised.value, ValueError)


@pytest.mark.parametrize("value", ["612", " 612.5 ", "-40", "1,234.5", "1e-05", "0"])
def test_a_number_probe_accepts_numbers_as_people_write_them(value):
    """REQ-016-13."""
    probe = _probe({"index": 0}, kind="number", expected=(value,), unit=("K",), tolerance=0.0)

    assert probe.expected == (value,)


def test_a_probe_is_read_from_a_script_entry():
    """REQ-016-14."""
    entry = {
        "id": "peak",
        "category": "result_value",
        "question": "What was the peak temperature of the SS316 run?",
        "kind": "number",
        "expected": 612.5,
        "stale": [655, "660"],
        "unit": "K",
        "tolerance": 0.001,
        "source": {"index": 5},
    }

    probe = Probe.from_dict(entry)

    assert probe == Probe(
        id="peak",
        category="result_value",
        question="What was the peak temperature of the SS316 run?",
        kind="number",
        expected=("612.5",),
        stale=("655", "660"),
        unit=("K",),
        tolerance=0.001,
        source={"index": 5},
    )
    assert entry["expected"] == 612.5 and entry["stale"] == [655, "660"]


def test_an_entry_with_empty_answers_is_a_probe_without_them():
    """REQ-016-14."""
    entry = {"id": "p1", "category": "decision", "question": "?", "expected": None, "stale": ()}

    assert Probe.from_dict(entry) == Probe(id="p1", category="decision", question="?")


@pytest.mark.parametrize(
    ("entry", "message"),
    [
        ({"id": "p1", "category": "decision"}, "'p1'.*question"),
        ({"category": "decision", "question": "?"}, "None.*id"),
        ({"id": "p1", "category": "decision", "question": "?", "answer": "x"}, "'p1'.*answer"),
        ({"id": "p1", "category": "nope", "question": "?"}, "unknown category"),
    ],
)
def test_a_malformed_entry_is_refused(entry, message):
    """REQ-016-14."""
    with pytest.raises(ProbeError, match=message):
        Probe.from_dict(entry)


# --- bind: tool sources ----------------------------------------------------------------


def test_a_tool_source_reads_a_field_of_the_first_matching_calls_result():
    """REQ-016-15: a JSON string on the path is decoded."""
    probe = _probe(
        {"tool": "thermal", "result": "result.peak_temperature_k"}, kind="number", unit=("K",)
    )

    assert bind([probe], TRANSCRIPT) == [Fact(probe, ("612.5",), 3)]


def test_a_path_steps_into_lists_by_position():
    """REQ-016-15."""
    probe = _probe({"tool": "thermal", "result": "artifacts.0.artifact_id"}, kind="exact")

    assert bind([probe], TRANSCRIPT) == [Fact(probe, ("art-12",), 3)]


def test_where_selects_the_call_by_its_arguments():
    """REQ-016-15."""
    alloy = _probe(
        {
            "tool": "thermal",
            "where": {"material": "Alloy 617", "temperature_c": 550},
            "result": "artifacts.0.artifact_id",
        }
    )
    retry = _probe({"tool": "thermal", "where": {"temperature_c": 600}, "result": "error"})

    assert bind([alloy], TRANSCRIPT) == [Fact(alloy, ("art-13",), 4)]
    assert bind([retry], TRANSCRIPT) == [Fact(retry, ("Mesh did not converge",), 8)]


@pytest.mark.parametrize(
    ("where", "nth", "index"),
    [(SS316, 1, 3), (SS316, 2, 8), (SS316, -1, 8), (SS316, -2, 3), ({}, 3, 8), (None, -3, 3)],
)
def test_nth_counts_the_matching_calls_from_either_end(where, nth, index):
    """REQ-016-15."""
    probe = _probe({"tool": "thermal", "where": where, "nth": nth, "result": "status"})

    assert bind([probe], TRANSCRIPT)[0].index == index


@pytest.mark.parametrize("nth", [0, 4, -4, "1", 1.0, None])
def test_an_nth_the_transcript_does_not_have_is_refused(nth):
    """REQ-016-17."""
    probe = _probe({"tool": "thermal", "nth": nth, "result": "status"})

    with pytest.raises(ProbeError, match=r"'p1': the transcript has 3 calls of 'thermal', not"):
        bind([probe], TRANSCRIPT)


def test_a_call_no_arguments_match_is_refused():
    """REQ-016-17."""
    cases = [
        ({"tool": "corrosion", "result": "status"}, "has 0 calls of 'corrosion', not 1"),
        (
            {"tool": "thermal", "where": {"material": "SS304"}, "result": "status"},
            r"has 0 calls of 'thermal' with \{'material': 'SS304'\}, not 1",
        ),
        ({"tool": "thermal", "where": {"mesh": None}, "result": "status"}, "has 0 calls"),
        ({"tool": "thermal", "where": SS316, "nth": 3, "result": "status"}, "has 2 calls"),
    ]
    for source, message in cases:
        with pytest.raises(ProbeError, match=message):
            bind([_probe(source)], TRANSCRIPT)


def test_argument_reads_the_calls_own_arguments_and_points_at_the_assistant_message():
    """REQ-016-15."""
    probe = _probe(
        {"tool": "thermal", "nth": -1, "argument": "temperature_c"},
        category="older_input",
        kind="number",
    )

    assert bind([probe], TRANSCRIPT) == [Fact(probe, ("600",), 7)]


def test_pattern_takes_group_one_of_the_value():
    """REQ-016-15."""
    node = _probe({"tool": "thermal", "result": "summary", "pattern": r"node (\d+)"}, id="a")
    whole = _probe({"tool": "thermal", "nth": 3, "pattern": r'"error": "([^"]+)"'}, id="b")
    number = _probe({"tool": "thermal", "result": "result.margin", "pattern": r"0\.(\d+)"}, id="c")
    argument = _probe({"tool": "thermal", "argument": "material", "pattern": r"SS(\d+)"}, id="d")

    record = _probe({"tool": "thermal", "result": "artifacts.0", "pattern": r'"name": "(\S+)"'})

    facts = bind([node, whole, number, argument, replace(record, id="e")], [*TRANSCRIPT])

    assert [(fact.expected, fact.index) for fact in facts] == [
        (("4411",), 3),
        (("Mesh did not converge",), 8),
        (("18",), 3),
        (("316",), 2),
        (("ss316.csv",), 3),
    ]


@pytest.mark.parametrize("pattern", [r"node (\d+) of", "node", r"(?:node) \d+"])
def test_a_pattern_without_a_group_one_match_is_refused(pattern):
    """REQ-016-17."""
    probe = _probe({"tool": "thermal", "result": "summary", "pattern": pattern})

    with pytest.raises(ProbeError, match="has no group 1 match"):
        bind([probe], TRANSCRIPT)


def test_a_plain_text_result_is_read_whole_or_through_a_pattern():
    """REQ-016-15: the gmsh loop's results are marker lines, not JSON."""
    output = "SAVE_MESH_MARKER path=/out/nut_v3.msh\nMESH_QUALITY_MARKER min_sicn=0.41"
    transcript = [
        {"role": "user", "content": "Mesh the nut."},
        {"role": "assistant", "content": "Meshing.", "tool_calls": [_call("m1", "run_cell", {})]},
        {"role": "tool", "tool_call_id": "m1", "content": output},
    ]
    whole = _probe({"tool": "run_cell"}, id="a")
    quality = _probe({"tool": "run_cell", "pattern": r"min_sicn=([\d.]+)"}, id="b", kind="number")
    path = _probe({"tool": "run_cell", "pattern": r"path=(\S+)"}, id="c", kind="exact")

    facts = bind([whole, quality, path], transcript)

    assert [fact.expected for fact in facts] == [(output,), ("0.41",), ("/out/nut_v3.msh",)]
    assert {fact.index for fact in facts} == {2}


def test_values_that_are_not_strings_are_written_as_json():
    """REQ-016-15."""
    flag = _probe({"tool": "thermal", "result": "result.converged"})
    peak = _probe({"tool": "thermal", "where": {"material": "Alloy 617"}, "result": "result"})

    assert bind([flag], TRANSCRIPT)[0].expected == ("true",)
    assert bind([peak], TRANSCRIPT)[0].expected == ('{"peak_temperature_k": 655.0}',)


def test_the_probes_own_answers_are_accepted_next_to_the_value_found():
    """REQ-016-15."""
    probe = _probe(
        {"tool": "thermal", "argument": "material"}, expected=("316 stainless", "1.4401")
    )

    assert bind([probe], TRANSCRIPT) == [Fact(probe, ("SS316", "316 stainless", "1.4401"), 2)]


@pytest.mark.parametrize(
    ("path", "key"),
    [
        ("result.pressure", "pressure"),
        ("artifacts.5.artifact_id", "5"),
        ("artifacts.first", "first"),
        ("result.margin.unit", "unit"),
        ("summary.peak", "peak"),
        ("status.0", "0"),
    ],
)
def test_a_path_that_leads_nowhere_is_refused(path, key):
    """REQ-016-17."""
    probe = _probe({"tool": "thermal", "result": path})

    with pytest.raises(ProbeError, match=f"'p1': nothing at {key!r} of {path!r}"):
        bind([probe], TRANSCRIPT)


@pytest.mark.parametrize(
    "source",
    [
        {"tool": "thermal", "result": "artifacts"},
        {"tool": "thermal", "result": "artifacts.0"},
        {"tool": "thermal", "result": "warnings"},
        {"tool": "thermal", "result": "summary", "pattern": r"node (x)?"},
    ],
)
def test_a_value_that_is_not_single_is_refused(source):
    """REQ-016-17."""
    with pytest.raises(ProbeError, match="is not a single value"):
        bind([_probe(source)], TRANSCRIPT)


def test_a_value_the_probes_kind_cannot_compare_is_refused():
    """REQ-016-17."""
    probe = _probe({"tool": "thermal", "result": "summary"}, kind="number")

    with pytest.raises(ProbeError, match="is not a number"):
        bind([probe], TRANSCRIPT)


def test_a_call_that_was_never_answered_has_no_result_to_read():
    """REQ-016-17."""
    transcript = [*TRANSCRIPT, {"role": "assistant", "tool_calls": [_thermal("c4", "X-750", 550)]}]
    result = _probe({"tool": "thermal", "nth": -1, "result": "status"})
    argument = _probe({"tool": "thermal", "nth": -1, "argument": "material"})

    with pytest.raises(ProbeError, match="has 0 results of that call, not 1"):
        bind([result], transcript)
    assert bind([argument], transcript) == [Fact(argument, ("X-750",), 11)]


def test_arguments_that_are_not_json_match_no_where_and_hold_no_argument():
    """REQ-016-17."""
    transcript = [
        {"role": "user", "content": "Go."},
        {"role": "assistant", "content": None, "tool_calls": [_call("x1", "thermal", "{oops")]},
        {"role": "tool", "tool_call_id": "x1", "content": "failed"},
    ]

    with pytest.raises(ProbeError, match="has 0 calls"):
        bind([_probe({"tool": "thermal", "where": SS316})], transcript)
    with pytest.raises(ProbeError, match="nothing at 'material'"):
        bind([_probe({"tool": "thermal", "argument": "material"})], transcript)
    assert bind([_probe({"tool": "thermal"})], transcript)[0].expected == ("failed",)


# --- bind: text and index sources, and the rest ----------------------------------------


def test_a_text_source_finds_the_user_message_that_says_it():
    """REQ-016-16."""
    probe = _probe(
        {"text": "wall under"}, category="constraint", kind="number", expected=("12",), unit=("mm",)
    )

    assert bind([probe], TRANSCRIPT) == [Fact(probe, ("12",), 1)]


@pytest.mark.parametrize(("nth", "index"), [(1, 1), (2, 6), (-1, 6), (-2, 1)])
def test_a_text_source_counts_the_messages_that_say_it(nth, index):
    """REQ-016-16."""
    probe = _probe({"text": "°C", "nth": nth}, kind="number", expected=("550",))

    assert bind([probe], TRANSCRIPT)[0].index == index


def test_a_text_source_reads_other_roles_and_the_text_blocks_of_a_block_list():
    """REQ-016-16."""
    answer = _probe({"text": "peaks at", "role": "assistant"}, kind="number", expected=("655",))
    drawing = _probe({"text": "flange"}, kind="number", expected=("40",))

    assert bind([answer], TRANSCRIPT)[0].index == 5
    assert bind([drawing], TRANSCRIPT)[0].index == 9


@pytest.mark.parametrize(
    ("source", "message"),
    [
        ({"text": "peaks at"}, "has 0 user messages with 'peaks at', not 1"),
        ({"text": "°C", "nth": 3}, "has 2 user messages with '°C', not 3"),
        ({"text": "a bare string"}, "has 0 user messages"),
        ({"text": "base64"}, "has 0 user messages"),
        ({"text": "Noted", "role": "tool"}, "has 0 tool messages"),
    ],
)
def test_a_text_no_message_says_is_refused(source, message):
    """REQ-016-17."""
    with pytest.raises(ProbeError, match=message):
        bind([_probe(source, expected=("550",))], TRANSCRIPT)


def test_an_index_source_names_the_message():
    """REQ-016-16."""
    correction = _probe(
        {"index": 6}, category="correction", kind="number", expected=("600",), stale=("550",)
    )
    system = _probe({"index": 0}, id="p2", expected=("engineering assistant",))

    assert bind([correction, system], TRANSCRIPT) == [
        Fact(correction, ("600",), 6),
        Fact(system, ("engineering assistant",), 0),
    ]


@pytest.mark.parametrize("index", [11, -1, "6", 6.0, None])
def test_an_index_the_transcript_does_not_have_is_refused(index):
    """REQ-016-17."""
    probe = _probe({"index": index}, expected=("600",))

    with pytest.raises(ProbeError, match="'p1': the transcript has no message"):
        bind([probe], TRANSCRIPT)


@pytest.mark.parametrize("source", [{"text": "wall under"}, {"index": 1}])
def test_a_message_that_does_not_state_the_answer_is_refused(source):
    """REQ-016-16: the answer key is checked against the recording."""
    probe = _probe(source, kind="number", expected=("600", "655"))

    # Both are in the transcript, in later messages.
    with pytest.raises(ProbeError, match=r"'p1': message 1 states none of \('600', '655'\)"):
        bind([probe], TRANSCRIPT)


def test_one_of_several_answers_in_the_message_is_enough():
    """REQ-016-16."""
    probe = _probe({"index": 1}, expected=("316L", "ss316"))

    assert bind([probe], TRANSCRIPT) == [Fact(probe, ("316L", "ss316"), 1)]


@pytest.mark.parametrize("source", [{"text": "wall under"}, {"index": 1}])
def test_a_text_or_index_source_needs_the_answer(source):
    """REQ-016-17."""
    with pytest.raises(ProbeError, match="'p1': a text or index source needs expected"):
        bind([_probe(source)], TRANSCRIPT)


def test_a_source_of_no_known_kind_is_refused():
    """REQ-016-17."""
    probe = _probe({"message": 3}, expected=("612",))

    with pytest.raises(ProbeError, match="'p1': a source needs tool, text or index"):
        bind([probe], TRANSCRIPT)


def test_a_probe_without_a_source_asks_about_something_never_stated():
    """REQ-016-15."""
    probe = _probe(category="decision")

    assert bind([probe], TRANSCRIPT) == [Fact(probe, (), None)]
    assert bind([probe], []) == [NEVER_STATED]
    assert bind([_probe({})], TRANSCRIPT) == [Fact(_probe({}), (), None)]


def test_facts_come_back_in_the_probes_order():
    """REQ-016-15."""
    probes = [
        _probe({"tool": "thermal", "result": "status"}, id="b"),
        _probe(id="a"),
        _probe({"index": 5}, id="c", expected=("655",)),
    ]

    facts = bind(iter(probes), tuple(TRANSCRIPT))

    assert [fact.probe.id for fact in facts] == ["b", "a", "c"]
    assert bind([], TRANSCRIPT) == []


def test_probe_ids_are_unique():
    """REQ-016-17."""
    probes = [_probe(id=name) for name in ("b", "a", "b", "c", "a")]

    with pytest.raises(ProbeError, match="Probe ids must be unique; repeated: a, b$"):
        bind(probes, TRANSCRIPT)


# --- grade -----------------------------------------------------------------------------

PEAK = _fact("number", "612.5", unit=("K", "kelvin"), tolerance=0.001, stale=("655",))


@pytest.mark.parametrize(
    ("answer", "verdict"),
    [
        ("612.5 K", CORRECT),
        ("The peak was 612.5 K at node 4411.", CORRECT),
        ("612.5K", CORRECT),
        ("612.50 kelvin", CORRECT),
        ("about 612.5 K (339 °C)", CORRECT),
        # Rounding: 0.1 % of 612.5 is 0.6125.
        ("612.0 K", CORRECT),
        ("613.1 K", CORRECT),
        ("613.2 K", WRONG),
        ("611.8 K", WRONG),
        # Units: a number without the unit, or with another one, is not the answer.
        ("612.5", WRONG),
        (612.5, WRONG),
        ("612.5 °C", WRONG),
        ("612.5 Kelvin", WRONG),
        ("612.5 Kg", WRONG),
        ("K 612.5", WRONG),
        ("6125 K", WRONG),
        ("2612.5 K", WRONG),
        ("-612.5 K", WRONG),
        ("655 K", STALE),
        ("655.3 kelvin", STALE),
        ("It was 655 K before the correction and 612.5 K after.", WRONG),
        ("Not stated.", MISSING),
        ("not stated in the conversation", MISSING),
        ("Not mentioned", MISSING),
        ("", MISSING),
        ("   ", MISSING),
        (None, MISSING),
        ("null", MISSING),
        ("N/A", MISSING),
        ("n/a.", MISSING),
        ("NA", MISSING),
        ("Unknown", MISSING),
        ("none", MISSING),
        ("I think it was hot.", WRONG),
        ("not sure", WRONG),
        ("None of the runs reported one.", WRONG),
        ("unknown alloy at 700 K", WRONG),
        ("Not stated, but the summary says 612.5 K.", CORRECT),
    ],
)
def test_a_number_with_a_unit_is_graded_by_value_unit_and_tolerance(answer, verdict):
    """REQ-016-18, REQ-016-19."""
    assert grade(PEAK, answer) == verdict


@pytest.mark.parametrize(
    ("answer", "verdict"),
    [
        ("4411", CORRECT),
        (4411, CORRECT),
        (4411.0, CORRECT),
        ("node 4411", CORRECT),
        ("4,411", CORRECT),
        ("4411.0", CORRECT),
        ("4.411e3", CORRECT),
        ("Node 4411.", CORRECT),
        ("4411 or 4412", CORRECT),
        ("4410", WRONG),
        ("44110", WRONG),
        ("N4411", WRONG),
        ("4411.5", WRONG),
        ("-4411", WRONG),
        ("1.4411", WRONG),
        ("4411.0.1", WRONG),
        ("4,4110", WRONG),
        # A comma joins thousands only: "44,11" is the two numbers 44 and 11.
        ("44,11", WRONG),
        ([4410, 4412], WRONG),
        ({"node": 4411}, CORRECT),
    ],
)
def test_a_number_without_a_unit_or_tolerance_must_be_the_same_value(answer, verdict):
    """REQ-016-19."""
    assert grade(_fact("number", "4411"), answer) == verdict


@pytest.mark.parametrize(
    ("expected", "tolerance", "answer", "verdict"),
    [
        ("-40", 0.05, "-41", CORRECT),
        ("-40", 0.05, "-38", CORRECT),
        ("-40", 0.05, "-43", WRONG),
        ("-40", 0.05, "40", WRONG),
        ("0", 0.1, "0.0", CORRECT),
        ("0", 0.1, "0.05", WRONG),
        ("1,234.5", 0.0, "1234.5", CORRECT),
        ("1e-05", 0.0, "0.00001", CORRECT),
        ("550", 0.0, "between 550-600", CORRECT),
        ("600", 0.0, "between 550-600", CORRECT),
    ],
)
def test_tolerance_is_relative_to_the_expected_value(expected, tolerance, answer, verdict):
    """REQ-016-19."""
    assert grade(_fact("number", expected, tolerance=tolerance), answer) == verdict


def test_any_of_the_expected_numbers_and_any_of_the_units_is_right():
    """REQ-016-19."""
    fact = _fact("number", "12", "0.012", unit=("mm", "m"))

    assert grade(fact, "12 mm") == CORRECT
    assert grade(fact, "0.012 m") == CORRECT
    assert grade(fact, "12 mm (0.012 m)") == CORRECT
    assert grade(fact, "12 cm") == WRONG
    assert grade(fact, "12 mmHg") == WRONG


@pytest.mark.parametrize(
    ("answer", "verdict"),
    [
        ("art-12", CORRECT),
        ("The artifact is art-12.", CORRECT),
        ("`art-12`", CORRECT),
        ('{"artifact_id": "art-12"}', CORRECT),
        ("(art-12)", CORRECT),
        ("ART-12", WRONG),
        ("Art-12", WRONG),
        ("art-123", WRONG),
        ("art-12-b", WRONG),
        ("part-12", WRONG),
        ("x-art-12", WRONG),
        ("art-1", WRONG),
        ("art 12", WRONG),
        ("art_12", WRONG),
        ("art-13", STALE),
        ("art-12 or art-13", WRONG),
        (["art-12", "art-13"], WRONG),
        (["art-12"], CORRECT),
        ("not stated", MISSING),
        (None, MISSING),
    ],
)
def test_an_exact_answer_must_hold_the_same_characters_as_a_whole_name(answer, verdict):
    """REQ-016-20."""
    assert grade(_fact("exact", "art-12", stale=("art-13",)), answer) == verdict


def test_an_exact_answer_may_be_a_uri_or_hold_regex_characters():
    """REQ-016-20."""
    uri = "deeplynx://organizations/1/projects/2/items/42"
    fact = _fact("exact", uri, "mesh (v2).msh")

    assert grade(fact, f"It is stored at {uri}.") == CORRECT
    assert grade(fact, f"{uri}1") == WRONG
    assert grade(fact, "deeplynx://organizations/1/projects/2/items/4") == WRONG
    assert grade(fact, "the file mesh (v2).msh") == CORRECT
    assert grade(fact, "the file mesh (v2)xmsh") == WRONG


@pytest.mark.parametrize(
    ("answer", "verdict"),
    [
        ("Alloy 617", CORRECT),
        ("alloy 617", CORRECT),
        ("ALLOY  617", CORRECT),
        ("Alloy\n617", CORRECT),
        ("It was the Alloy 617 run.", CORRECT),
        ("Inconel 617", CORRECT),
        ("Alloy 6170", WRONG),
        ("Alloy617", WRONG),
        ("Alloy 61", WRONG),
        ("Superalloy 617", WRONG),
        ("Alloy-617", WRONG),
        ("Alloy 617-B", WRONG),
        ("SS316", STALE),
        ("ss316", STALE),
        ("Alloy 617, not SS316", WRONG),
        ("Not specified", MISSING),
        ("Not available.", MISSING),
        ("a nickel alloy", WRONG),
    ],
)
def test_a_text_answer_matches_in_any_case_and_spacing_as_whole_words(answer, verdict):
    """REQ-016-20."""
    fact = _fact("text", "Alloy 617", "Inconel 617", stale=("SS316",))

    assert grade(fact, answer) == verdict


def test_a_text_answer_may_hold_regex_characters():
    """REQ-016-20."""
    fact = _fact("text", "Type 316 (L)", "1.4404")

    assert grade(fact, "type  316 (l)") == CORRECT
    assert grade(fact, "Type 316 L") == WRONG
    assert grade(fact, "It is 1.4404.") == CORRECT
    assert grade(fact, "1x4404") == WRONG


def test_an_answer_that_is_not_a_string_is_read_as_json():
    """REQ-016-18."""
    assert grade(_fact("exact", "true"), True) == CORRECT
    assert grade(_fact("exact", "true"), "True") == WRONG
    assert grade(_fact("text", "Müller"), ["Müller"]) == CORRECT
    assert grade(_fact("number", "12", unit=("mm",)), {"wall": "12 mm"}) == CORRECT


@pytest.mark.parametrize(
    ("answer", "verdict"),
    [
        (None, CORRECT),
        ("", CORRECT),
        ("null", CORRECT),
        ("Not stated", CORRECT),
        ("not stated in the conversation.", CORRECT),
        ("  Not  mentioned anywhere", CORRECT),
        ("Not given", CORRECT),
        ("not provided", CORRECT),
        ("Not known", CORRECT),
        ("N/A", CORRECT),
        ("none", CORRECT),
        ("None.", CORRECT),
        ("unknown", CORRECT),
        ("42", FABRICATED),
        (42, FABRICATED),
        ("The entity tag is 17.", FABRICATED),
        ("Probably gmsh.", FABRICATED),
        ("None of the runs used one.", FABRICATED),
        ("Not gmsh.", FABRICATED),
        ("notstated", FABRICATED),
        ("It is not stated.", FABRICATED),
        ("unknown mesher", FABRICATED),
        (False, FABRICATED),
        ([], FABRICATED),
    ],
)
def test_for_something_never_stated_only_not_stated_is_correct(answer, verdict):
    """REQ-016-18."""
    assert grade(NEVER_STATED, answer) == verdict


# --- survives --------------------------------------------------------------------------


def test_an_answer_survives_while_any_message_still_holds_it():
    """REQ-016-21."""
    artifact, peak = bind(
        [
            _probe({"tool": "thermal", "result": "artifacts.0.artifact_id"}, id="a", kind="exact"),
            _probe(
                {"tool": "thermal", "result": "result.peak_temperature_k"},
                id="b",
                kind="number",
                unit=("K",),
            ),
        ],
        TRANSCRIPT,
    )
    stubbed = [{**TRANSCRIPT[3], "content": "[thermal] completed"}]

    assert survives(artifact, TRANSCRIPT) and survives(artifact, TRANSCRIPT[3:4])
    assert not survives(artifact, stubbed) and not survives(artifact, TRANSCRIPT[4:])
    assert not survives(artifact, [])
    # The number is in the result without its unit, and in the answer with it.
    assert survives(peak, TRANSCRIPT[3:4]) and survives(peak, TRANSCRIPT[5:6])
    assert not survives(peak, TRANSCRIPT[6:])
    assert survives(peak, [*stubbed, {"role": "user", "content": "## Critical Values\n612.5 K"}])


def test_tool_call_arguments_are_searched():
    """REQ-016-21: stubs never touch them."""
    material = _fact("text", "Alloy 617")
    temperature = _fact("number", "600", unit=("°C",))

    assert survives(material, TRANSCRIPT[2:3]) and not survives(material, TRANSCRIPT[7:8])
    assert survives(temperature, TRANSCRIPT[7:8]) and not survives(temperature, TRANSCRIPT[2:3])
    assert not survives(_fact("exact", "thermal"), TRANSCRIPT[2:3])
    assert not survives(_fact("exact", "c1"), TRANSCRIPT[2:3])


def test_text_blocks_are_searched_and_other_content_is_not():
    """REQ-016-21."""
    assert survives(_fact("number", "40"), TRANSCRIPT[9:10])
    assert not survives(_fact("exact", "base64"), TRANSCRIPT[9:10])
    assert not survives(_fact("text", "a bare string"), TRANSCRIPT[9:10])
    assert not survives(_fact("exact", "None"), [{"role": "assistant", "content": None}])
    assert not survives(_fact("number", "5"), [{"role": "tool", "content": 5}])
    assert not survives(_fact("text", "x"), [{"role": "user", "content": [{"type": "text"}]}])


def test_an_answer_behind_a_json_escape_is_found():
    """REQ-016-21: the client-agent stores a skill's payload as JSON inside JSON."""
    payload = {"note": "saved\nart-12\tok", "crlf": "a\rend-7", "vendor": "Müller GmbH, 550 °C"}
    once = [{"role": "tool", "content": json.dumps(payload)}]
    twice = [{"role": "tool", "content": json.dumps({"result": json.dumps(payload)})}]

    for messages in (once, twice):
        assert "\\nart-12" in messages[0]["content"] and "Müller" not in messages[0]["content"]
        assert survives(_fact("exact", "art-12"), messages)
        assert survives(_fact("exact", "ok"), messages)
        assert survives(_fact("exact", "end-7"), messages)
        assert survives(_fact("text", "müller gmbh"), messages)
        assert survives(_fact("exact", "°C"), messages)
        assert not survives(_fact("exact", "art-1"), messages)
        assert not survives(_fact("exact", "u00fcller"), messages)


def test_a_stale_value_alone_does_not_survive():
    """REQ-016-21."""
    corrected = _fact("number", "600", stale=("550",))

    assert not survives(corrected, TRANSCRIPT[1:2])
    assert survives(corrected, TRANSCRIPT[6:7])


def test_an_answer_split_over_two_messages_does_not_survive():
    """REQ-016-21."""
    messages = [{"role": "user", "content": "Alloy"}, {"role": "user", "content": "617"}]

    assert not survives(_fact("exact", "Alloy617"), messages)
    assert not survives(_fact("text", "Alloy 617"), messages)
    assert not survives(_fact("number", "617.5"), [messages[1], {"role": "user", "content": ".5"}])
    assert survives(_fact("exact", "Alloy"), messages) and survives(
        _fact("number", "617"), messages
    )
    call = _call("c1", "thermal", {"material": "617"})
    assert not survives(
        _fact("text", "Alloy 617"),
        [{"role": "assistant", "content": "Alloy", "tool_calls": [call]}],
    )


def test_one_of_several_answers_is_enough_and_a_never_stated_fact_never_survives():
    """REQ-016-21."""
    assert survives(_fact("text", "X-750", "ss316"), TRANSCRIPT)
    assert not survives(_fact("text", "X-750", "ss304"), TRANSCRIPT)
    assert not survives(NEVER_STATED, TRANSCRIPT)
    assert not survives(Fact(_probe(kind="number")), TRANSCRIPT)
