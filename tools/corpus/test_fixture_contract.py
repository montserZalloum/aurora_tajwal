# -*- coding: utf-8 -*-
"""The fixture contract's own test — the Python half's proof.

    tools/corpus/.venv/bin/python -m pytest tools/corpus -q

It drives `fixture_contract` with literals, not workbooks: a money value as a JSON
number is refused, a 3-dp hours cell is a load error, an unmapped name is refused.
"""

from __future__ import annotations

import json
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))

import fixture_contract  # noqa: E402
from fixture_contract import UnitExtract, hours_to_seconds, validate  # noqa: E402


def valid_extract() -> UnitExtract:
    return UnitExtract(
        unit="05/maint",
        inputs={
            "roster_patterns": [
                {"pattern_code": "M", "hours_by_day": {"1": 28800, "5": 0}, "rest_days": [5]}
            ],
            "employees": [
                {
                    "person_key": "احمد القوابعه",
                    "attendance_type": "شهري",
                    "pay_rate": "600.0000",
                    "hours_by_day": {"1": 28800, "5": 0},
                    "worked_days": [1],
                }
            ],
            "leave_ledgers": [],
            "advances": [],
            "ss_pots": [],
            "channels": [],
            "cycle": None,
        },
        expected={"cells": {"احمد القوابعه:AM": "576.9230"}},
        exceptions={"exceptions": []},
        profile={
            "unit": "05/maint",
            "period": "2026-05",
            "legal_entity_code": "CORPUS-05/maint",
            "ot_authorization_gate_from": "2026-08-01",
            "templates": {"pay_model": {"code": "monthly", "parameters": {}}},
            "column_map": {"AM": "basic", "BQ": "net_payable"},
            "person_map": {"احمد القوابعه": "maint:28"},
            "accepted_differences": [],
            "input_truth_label": "internal secondary sources",
        },
        dropped=[],
        sha256_of_workbook="deadbeef",
        script_version="test",
    )


def test_a_valid_fixture_passes() -> None:
    assert validate(valid_extract()) == []


def test_numeric_money_is_refused_and_names_the_path() -> None:
    extract = valid_extract()
    extract.inputs["employees"][0]["pay_rate"] = 600.0  # a float, not "600.0000"
    errors = validate(extract)
    assert any("inputs.employees[0].pay_rate" in error for error in errors)
    assert any("money must be a decimal STRING" in error for error in errors)


def test_three_decimal_hours_cell_is_a_load_error() -> None:
    seconds, reason = hours_to_seconds(7.755)
    assert seconds is None
    assert reason == "hours_precision"
    # Two dp is exact and never rounded.
    assert hours_to_seconds(7.75) == (27900, None)


def test_non_integer_grid_seconds_are_refused() -> None:
    extract = valid_extract()
    extract.inputs["employees"][0]["hours_by_day"]["1"] = 28800.0
    errors = validate(extract)
    assert any("integer seconds" in error for error in errors)


def test_unmapped_person_key_is_refused() -> None:
    extract = valid_extract()
    extract.inputs["employees"][0]["person_key"] = "اسم غير معروف"
    errors = validate(extract)
    assert any("not in profile.person_map" in error for error in errors)


def test_exception_kind_and_source_are_closed_sets() -> None:
    extract = valid_extract()
    extract.exceptions["exceptions"] = [
        {
            "cell": "BK39",
            "person_key": "احمد القوابعه",
            "column": "BK",
            "kind": "غير معروف",
            "file_value": "45.00",
            "rule_value": "75.00",
            "delta": "-30.00",
            "source": "report",
        }
    ]
    errors = validate(extract)
    assert any("exceptions.exceptions[0].kind" in error for error in errors)


def test_dropped_entry_without_a_reason_is_refused() -> None:
    extract = valid_extract()
    extract.dropped = [{"cell": "Q940", "file_value": "40/12"}]
    errors = validate(extract)
    assert any("manifest.dropped[0].reason" in error for error in errors)


def test_hours_per_day_is_a_per_work_day_cover_for_every_employee() -> None:
    """PD-413: `hours_per_day` is the pattern's per-WORK-DAY hours, not its monthly total.

    The seeded legal cover set is 8/12/16. A 10 h pattern day (Tadamon's shift) is
    snapped UP to a 12 h cover by the TypeScript side (`cover-hours.ts`), so 10 is a
    legal fixture value too. The punch-only `07/transaction-fingerprint` rows carry no
    grid and no `hours_per_day`; they are skipped, not defaulted.
    """
    units_dir = pathlib.Path(__file__).resolve().parents[2] / "api" / "test" / "corpus" / "units"
    legal = {8, 10, 12, 16}
    checked = 0
    for inputs_path in sorted(units_dir.glob("*/inputs.json")):
        inputs = json.loads(inputs_path.read_text(encoding="utf-8"))
        for employee in inputs.get("employees", []):
            if "hours_per_day" not in employee:
                continue
            checked += 1
            assert employee["hours_per_day"] in legal, (
                f"{inputs_path.parent.name} {employee.get('person_key')!r}: hours_per_day "
                f"{employee['hours_per_day']!r} is not in {sorted(legal)}"
            )
    assert checked > 0, "no employees carry hours_per_day — the unit fixtures are missing"
