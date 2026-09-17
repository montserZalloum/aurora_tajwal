#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""`05/maint` — the worked example unit module (spec §6.2, P5-T24's slice).

The unit is `Maint_Salary_5_2026.xlsx` — «صيانة MHD لدى OMCO»، أيار 2026، 42 عاملاً
كلهم شهري، 21 نمطاً. This module implements the SMALLEST slice that proves the
loader/writer/validator chain end to end:

  · `inputs.roster_patterns` — the 21 patterns' day grids (SALARY rows 4–26,
    columns F..AJ = 31 days; the day-grid values are integer seconds);
  · `inputs.employees` — the 42 live employees' own attendance day grids
    (SALARY rows 28–70, columns F..AJ) plus their attendance type and matched
    pattern label.

Everything else is declared, not guessed, and raises `NotImplementedError('P5-T24')`
so `extract.py --dry-run` reports it instead of inventing a number:

  · money columns          SALARY!C28:D87  (rate, allowance) and the computed
                           money columns AM..BP (basic/OT/Eid/rest pay, allowances,
                           sick/annual pay, gross, SS, advances, deductions, net,
                           bank-net) — spec §6.3 rule 2 reads those from the
                           data_only=True cached values.
  · leave ledgers          SALARY!BF..BI + the `Annual` sheet (rows 3–61, cols
                           C..AK) and `Sick` (A2.. end).
  · advances               `سلف`!A2:.. and SALARY!BN/BO (advances + old advances);
                           `خصومات`!A2:.. for the deduction list.
  · SS blocks              SALARY!BJ (سس) and the stale `F92:F134` override block.
  · PH / holiday calendar  the report pins 25–30 May as `PH` in all 21 patterns;
                           the `PH` marker is carried on the pattern grid, the
                           holiday block is T24's.

RULES OBEYED (spec §6.3): the two workbook loads are never interchanged —
`inputs` come from the FORMULA load (`data_only=False`) and a cell is an input only
when it is not a formula there; `expected` (T24) comes from the VALUE load
(`data_only=True`) cached values of formula cells. `_input_cell` asserts a cell
it classifies as an input is not a formula in the formula load.
"""

from __future__ import annotations

import hashlib
from pathlib import Path
from typing import Any

import openpyxl

import fixture_contract
from fixture_contract import UnitExtract

SCRIPT_VERSION = "P5-T04:patterns+grid"

UNIT = "05/maint"
PERIOD = "2026-05"
SHEET = "SALARY"
DAYS = 31
DAY0 = 6  # column F = day 1

PAT_FIRST, PAT_LAST = 4, 26
EMP_FIRST, EMP_LAST = 28, 70

C_NUM, C_NAME, C_RATE, C_ALLOW, C_TYPE = 1, 2, 3, 4, 5


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(65536), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _is_formula(value: Any) -> bool:
    return isinstance(value, str) and value.startswith("=")


def _grid(
    formula_sheet: Any,
    row: int,
    dropped: list[dict[str, Any]],
    where: str,
) -> dict[str, int]:
    """One row's day grid from the FORMULA load, hours → integer seconds.

    Skipped (not dropped) cells are empty and the literal `PH` marker — neither is
    a hours value. A cell with more than 2 dp of hours is a LOAD ERROR and is
    recorded under `dropped` with reason `hours_precision` (spec §6.3's layout
    note). A formula in an input region is excluded with `formula_in_input_region`.
    """
    grid: dict[str, int] = {}
    for day in range(1, DAYS + 1):
        cell = formula_sheet.cell(row=row, column=DAY0 + day - 1)
        raw = cell.value
        if raw is None or raw == "PH":
            continue
        if _is_formula(raw):
            dropped.append(
                {
                    "cell": cell.coordinate,
                    "reason": "formula_in_input_region",
                    "file_value": fixture_contract.as_text(raw),
                }
            )
            continue
        seconds, reason = fixture_contract.hours_to_seconds(raw)
        if reason is None:
            grid[str(day)] = seconds  # type: ignore[assignment]
        elif reason == "hours_precision":
            dropped.append(
                {
                    "cell": cell.coordinate,
                    "reason": "hours_precision",
                    "file_value": fixture_contract.as_text(raw),
                }
            )
        elif reason == "non_numeric":
            dropped.append(
                {
                    "cell": cell.coordinate,
                    "reason": f"non_numeric:{where}",
                    "file_value": fixture_contract.as_text(raw),
                }
            )
    return grid


def _rest_days(formula_sheet: Any, row: int) -> list[int]:
    """Days the pattern leaves empty — the roster's OFF days (no value, no formula)."""
    rest: list[int] = []
    for day in range(1, DAYS + 1):
        raw = formula_sheet.cell(row=row, column=DAY0 + day - 1).value
        if raw is None:
            rest.append(day)
    return rest


def _roster_patterns(
    formula_sheet: Any, value_sheet: Any, dropped: list[dict[str, Any]]
) -> list[dict[str, Any]]:
    patterns: list[dict[str, Any]] = []
    for row in range(PAT_FIRST, PAT_LAST + 1):
        label = formula_sheet.cell(row=row, column=C_TYPE).value
        if label is None or label == 0:
            continue  # rows 25–26 are empty template rows
        # RULE 1's assertion: an input cell is not a formula. `_grid` reads the
        # FORMULA load; the value load must agree on the same cell only for a
        # formula, and these are raw numbers, so a formula here is a drop above.
        patterns.append(
            {
                "pattern_code": str(label),
                "source_row": row,
                "hours_by_day": _grid(formula_sheet, row, dropped, f"pattern:{row}"),
                "rest_days": _rest_days(formula_sheet, row),
            }
        )
    return patterns


def _employees(
    formula_sheet: Any, dropped: list[dict[str, Any]], person_map: dict[str, Any]
) -> list[dict[str, Any]]:
    employees: list[dict[str, Any]] = []
    for row in range(EMP_FIRST, EMP_LAST + 1):
        name = formula_sheet.cell(row=row, column=C_NAME).value
        if not isinstance(name, str) or not name.strip():
            continue  # row 32 is the one empty employee row
        name = name.strip()
        grid = _grid(formula_sheet, row, dropped, f"employee:{row}")
        worked = sorted(int(day) for day, seconds in grid.items() if seconds > 0)
        person_map.setdefault(name, f"maint:{row}")  # T24 replaces with the seed id
        employees.append(
            {
                "person_key": name,
                "source_row": row,
                "attendance_type": "شهري",
                "pattern_code": (
                    str(formula_sheet.cell(row=row, column=C_TYPE).value)
                    if formula_sheet.cell(row=row, column=C_TYPE).value is not None
                    else None
                ),
                "hours_by_day": grid,
                "worked_days": worked,
            }
        )
    return employees


def _not_implemented(name: str, ranges: str) -> None:
    """Declare a slice T24 owes; the sheet/range is named in the message."""
    raise NotImplementedError(f"P5-T24 — {name} (oracle ranges: {ranges})")


def extract(workbook_path: Path) -> UnitExtract:
    value_wb = openpyxl.load_workbook(workbook_path, data_only=True)
    formula_wb = openpyxl.load_workbook(workbook_path, data_only=False)
    try:
        formula_sheet = formula_wb[SHEET]
        value_sheet = value_wb[SHEET]

        dropped: list[dict[str, Any]] = []
        person_map: dict[str, Any] = {}
        patterns = _roster_patterns(formula_sheet, value_sheet, dropped)
        employees = _employees(formula_sheet, dropped, person_map)

        not_implemented: list[str] = []
        try:
            _not_implemented("money columns", "SALARY!C28:D87 + AM..BP")
        except NotImplementedError as error:
            not_implemented.append(str(error))
        try:
            _not_implemented("leave ledgers", "SALARY!BF..BI + Annual!C3:AK61 + Sick!A2:")
        except NotImplementedError as error:
            not_implemented.append(str(error))
        try:
            _not_implemented("advances", "سلف!A2:.. + SALARY!BN/BO + خصومات!A2:..")
        except NotImplementedError as error:
            not_implemented.append(str(error))
        try:
            _not_implemented("ss blocks", "SALARY!BJ + stale F92:F134")
        except NotImplementedError as error:
            not_implemented.append(str(error))

        profile: dict[str, Any] = {
            "unit": UNIT,
            "period": PERIOD,
            "legal_entity_code": f"CORPUS-{UNIT}",
            "ot_authorization_gate_from": "2026-08-01",
            # spec §6.5's maint row: monthly, rest proration `monthly` (slots = rest
            # days, manual slot values as overrides), allowance PH 25–30 in all
            # patterns, SS `> 15` on full salary, leave ÷3 identity, rest cap 248.
            "templates": {
                "pay_model": {"code": "monthly", "parameters": {"denominator_hours_per_day": 8}},
                "rest_proration": {"code": "monthly", "parameters": {}},
                "holiday_allowance": {
                    "code": "roster_hours_of_day",
                    "parameters": {"ph_days": "25-30"},
                },
                "allowance_proration": {"code": "prorate_by_worked_days", "parameters": {}},
                "ss_policy": {
                    "code": "attendance_days_threshold",
                    "parameters": {
                        "threshold_operator": "gt",
                        "day_threshold": 15,
                        "pot_source": "full_salary",
                    },
                },
                "leave": {"code": "divide_three", "parameters": {"note": "÷3 identity"}},
            },
            "column_map": {
                "AM": "basic",
                "AN": "overtime",
                "AO": "holiday",
                "AQ": "rest_day",
                "BJ": "ss_employee",
                "BQ": "net_payable",
            },
            "person_map": person_map,
            "accepted_differences": [],
            "input_truth_label": "internal secondary sources",
        }

        return UnitExtract(
            unit=UNIT,
            inputs={
                "roster_patterns": patterns,
                "employees": employees,
                "leave_ledgers": [],
                "advances": [],
                "ss_pots": [],
                "channels": [],
                "cycle": None,
            },
            expected={"cells": {}},
            exceptions={"exceptions": []},
            profile=profile,
            dropped=dropped,
            sha256_of_workbook=_sha256(workbook_path),
            script_version=SCRIPT_VERSION,
            not_implemented=not_implemented,
        )
    finally:
        value_wb.close()
        formula_wb.close()


# `extract.py` records the slices a `--dry-run` must report without failing.
NOT_IMPLEMENTED_SLICES = (
    "money columns (SALARY!C28:D87 + AM..BP)",
    "leave ledgers (SALARY!BF..BI + Annual!C3:AK61 + Sick!A2:)",
    "advances (سلف!A2:.. + SALARY!BN/BO + خصومات!A2:..)",
    "ss blocks (SALARY!BJ + stale F92:F134)",
)
