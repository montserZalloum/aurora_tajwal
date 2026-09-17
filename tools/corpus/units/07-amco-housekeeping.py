#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""`07/amco-housekeeping` — the AMCO hours-only July-2026 sheet (P5-T25).

Workbook: `AMCO Housekeeping 7-2026.xlsx`, one sheet `7-2026`: 51 employees × 31
days in 3-row blocks (`Regular` / `OT` / `OT Holiday`, rows 9–161), every daily
cell a raw manual value; only `AJ` (`=SUM(E:AI)`) and the cross-person totals
rows 162–165 are formulas. This is the HOURS side of an invoice presented to
AMCO, not a payroll sheet: no rate, no allowance, no deduction (spec §6.5 —
"hours only; payroll lines empty; phase 7 witness").

The audit is `verification-scripts/07/amco-housekeeping/` (281 computed cells
rebuilt from the raw grid; the raw grid matched the 31 signed daily sheets in
1,581 cells; 3 cells are a paper writing-style difference, not an arithmetic
one). This module reuses the loader's addressing: blocks 9..161 step 3, grid
E..AI = days 1..31, AJ = the row's computed hours.

Extraction rules obeyed (spec §6.3):
  * RULE 1 — inputs are the raw grid cells (`data_only=False`, all formula-less);
    `_input_cell` asserts the named ones.
  * RULE 2 — `expected` are the cached values of the `AJ` FORMULA cells (and the
    cross-person totals rows, kept under `expected.totals`).
  * RULE 3 — names are mapped once by hand; the signed-paper name with no Excel
    block is a ghost (`null` + `note`).
  * RULE 4 — no money columns at all; hours become integer SECONDS.
  * A cell beyond 2 dp of hours is `dropped: hours_precision` (never rounded).
"""

from __future__ import annotations

import hashlib
import re
from datetime import date
from pathlib import Path
from typing import Any

import openpyxl

from fixture_contract import UnitExtract, as_text, hours_to_seconds

SCRIPT_VERSION = "P5-T25:07/amco-housekeeping:full"

UNIT = "07/amco-housekeeping"
UNIT_SLUG = "amco-housekeeping"
PERIOD = "2026-07"
INPUT_TRUTH_LABEL = "signed paper"

SHEET = "7-2026"
DAYS = 31
DAY0 = 5  # column E = day 1
TOTAL_COL = 36  # AJ = the row's computed hours

BLOCK_FIRST, BLOCK_LAST = 9, 161  # 51 blocks × 3 rows
BLOCK_SIZE = 3
TOTALS_ROW = 162
CLASS_ROWS = (163, 164, 165)  # Regular / OT / OT Holiday explicit-plus totals
LAST_TEMPLATE_ROW = 502

NAME_COL, CATEGORY_COL, HOURS_TYPE_COL = 2, 3, 4
HOURS_TYPES = ("Regular", "OT", "OT Holiday")
FRIDAYS = (3, 10, 17, 24, 31)

COLUMN_MAP: dict[str, Any] = {
    "REG": {"line_type": None, "reason": "hours-only classification: Regular hours (phase 7 billing witness)"},
    "OT": {"line_type": None, "reason": "hours-only classification: overtime hours"},
    "OTH": {"line_type": None, "reason": "hours-only classification: Friday «OT Holiday» hours"},
}

# The audit's [3] classification rule: every Friday hour is OT Holiday, every other
# day's hours split Regular + OT. Recorded as accepted parameters, not asserted here.
ACCEPTED_DIFFERENCES: list[dict[str, Any]] = [
    {
        "reason": "the sheet is hours-only (spec §6.5): payroll lines are empty by construction; its money witness belongs to phase 7's billing_ot",
    },
    {
        "reason": "audit §[7]: 3 half-hour cells are written on the signed paper with clock notation (4.3/6.3) while Excel carries 4.5/6.5; Excel is arithmetically correct, the paper is not",
    },
    {
        "reason": "audit §[9.3]: employee #41's category differs only in letter case across its 3 rows; no cell value is changed here",
    },
]


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(65536), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _is_formula(value: Any) -> bool:
    return isinstance(value, str) and value.startswith("=")


def _normalise(name: str) -> str:
    return re.sub(r"\s+", " ", name).strip()


def _person_key(row: int, name: str) -> str:
    return f"{UNIT_SLUG}:{row}:{_normalise(name)}"


def _input_cell(formula_ws: Any, row: int, col: int) -> Any:
    cell = formula_ws.cell(row=row, column=col)
    if _is_formula(cell.value):
        raise AssertionError(
            f"input cell {formula_ws.title}!{cell.coordinate} is a formula in the "
            "data_only=False load — inputs must be formula-less (spec §6.3 rule 1)"
        )
    return cell.value


def _grid(
    formula_ws: Any, row: int, dropped: list[dict[str, Any]]
) -> dict[str, int]:
    """One row's day grid from the FORMULA load, hours → integer seconds."""
    grid: dict[str, int] = {}
    for day in range(1, DAYS + 1):
        cell = formula_ws.cell(row=row, column=DAY0 + day - 1)
        raw = cell.value
        if raw is None:
            continue
        if _is_formula(raw):
            dropped.append(
                {
                    "cell": cell.coordinate,
                    "reason": "formula_in_input_region",
                    "file_value": as_text(raw),
                }
            )
            continue
        seconds, reason = hours_to_seconds(raw)
        if reason is None:
            grid[str(day)] = seconds  # type: ignore[assignment]
        else:
            dropped.append(
                {
                    "cell": cell.coordinate,
                    "reason": reason,
                    "file_value": as_text(raw),
                }
            )
    return grid


def _employees(
    formula_ws: Any, dropped: list[dict[str, Any]]
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    employees: list[dict[str, Any]] = []
    person_map: dict[str, Any] = {}
    for row in range(BLOCK_FIRST, BLOCK_LAST + 1, BLOCK_SIZE):
        raw_name = _input_cell(formula_ws, row, NAME_COL)
        if not isinstance(raw_name, str) or not raw_name.strip():
            dropped.append({"row": row, "reason": "empty_block_name", "file_value": as_text(raw_name)})
            continue
        name = _normalise(raw_name)
        if name not in person_map:
            person_map[name] = _person_key(row, name)
        category = as_text(_input_cell(formula_ws, row, CATEGORY_COL))
        grids: dict[str, dict[str, int]] = {}
        for offset, hours_type in enumerate(HOURS_TYPES):
            label = _input_cell(formula_ws, row + offset, HOURS_TYPE_COL)
            if (as_text(label) or "").strip() != hours_type:
                dropped.append(
                    {
                        "cell": f"D{row + offset}",
                        "reason": f"unexpected_hours_type:{as_text(label)}",
                        "file_value": as_text(label),
                    }
                )
                continue
            grids[hours_type] = _grid(formula_ws, row + offset, dropped)
        regular = grids.get("Regular", {})
        overtime = grids.get("OT", {})
        holiday = grids.get("OT Holiday", {})
        worked = sorted(
            {
                int(day)
                for grid in (regular, overtime, holiday)
                for day, seconds in grid.items()
                if seconds > 0
            }
        )
        employees.append(
            {
                "person_key": name,
                "source_row": row,
                "block_no": (row - BLOCK_FIRST) // BLOCK_SIZE + 1,
                "category": category,
                "attendance_type": "يوميات",
                "pay_rate_kind": "hourly",
                "hours_per_day": 10,
                "rest_weekdays": sorted({date(2026, 7, day).isoweekday() for day in FRIDAYS}),
                "worked_days": worked,
                "hours_by_day": regular,
                "overtime_by_day": overtime,
                "holiday_by_day": holiday,
                "public_holidays": [],
            }
        )
    return employees, person_map


def _expected(
    value_ws: Any, employees: list[dict[str, Any]]
) -> dict[str, str]:
    """Rule 2: cached AJ values of the three FORMULA cells per block."""
    cells: dict[str, str] = {}
    for employee in employees:
        row = employee["source_row"]
        name = employee["person_key"]
        for suffix, key in (("REG", "Regular"), ("OT", "OT"), ("OTH", "OT Holiday")):
            cached = value_ws.cell(row=row + HOURS_TYPES.index(key), column=TOTAL_COL).value
            if cached is None:
                continue
            cells[f"{name}:{suffix}"] = as_text(cached)  # type: ignore[assignment]
    return cells


def _expected_totals(value_ws: Any) -> dict[str, str]:
    """The cross-person formula rows 162–165, every day column E..AJ (cached). They
    cannot key to a person, so they live beside `expected.cells`; together with the
    153 per-row AJ cells they are the audit's 281 computed cells."""
    out: dict[str, str] = {}
    for row in (TOTALS_ROW, *CLASS_ROWS):
        label = as_text(value_ws.cell(row=row, column=HOURS_TYPE_COL).value) or f"row{row}"
        for col in range(DAY0, TOTAL_COL + 1):
            cached = value_ws.cell(row=row, column=col).value
            if cached is None:
                continue
            out[f"row{row}:{label}:{col}"] = as_text(cached)  # type: ignore[assignment]
    return out


def _dropped_rows(value_ws: Any, dropped: list[dict[str, Any]]) -> None:
    """Rows 1–8 are the sheet header; 162–165 are the cross-person formula totals;
    166..502 are the empty template rows the filter B1:B502 covers."""
    for row in range(1, BLOCK_FIRST):
        dropped.append(
            {
                "row": row,
                "reason": "sheet_header_not_input",
                "file_value": as_text(value_ws.cell(row=row, column=DAY0).value),
            }
        )
    for row in (TOTALS_ROW, *CLASS_ROWS):
        dropped.append(
            {
                "row": row,
                "reason": "cross_person_total_cell_not_per_person_input",
                "file_value": as_text(value_ws.cell(row=row, column=TOTAL_COL).value),
            }
        )
    for row in range(CLASS_ROWS[-1] + 1, LAST_TEMPLATE_ROW + 1):
        first = None
        for col in range(1, TOTAL_COL + 1):
            if value_ws.cell(row=row, column=col).value is not None:
                first = value_ws.cell(row=row, column=col).value
                break
        if first is None:
            continue
        dropped.append(
            {"row": row, "reason": "empty_template_row", "file_value": as_text(first)}
        )


def _ghosts(person_map: dict[str, Any]) -> None:
    """The signed paper lists «بشار ماير مفلح المعيش» OFF on day 1; he is in no Excel
    block and on no other sheet (audit §[9.5]) — a ghost with a note, mapped null."""
    ghost = "بشار ماهر مفلح المعيش"
    if ghost not in person_map:
        person_map[ghost] = {
            "person_key": None,
            "note": "signed-paper name (day 1, OFF) with no Excel block anywhere (audit §[9.5]); ghost",
        }


def _templates() -> dict[str, Any]:
    return {
        "hours_classification": {
            "code": "friday_to_holiday",
            "parameters": {
                "fridays": "3,10,17,24,31",
                "modal_regular": "8",
                "modal_ot": "2",
                "modal_holiday": "10",
            },
        },
        "input_truth": {
            "code": "signed_paper",
            "parameters": {"label": INPUT_TRUTH_LABEL, "pdf": "AMCO Housekeeping 7-2026.pdf"},
        },
    }


def extract(workbook_path: Path) -> UnitExtract:
    value_wb = openpyxl.load_workbook(workbook_path, data_only=True)
    formula_wb = openpyxl.load_workbook(workbook_path, data_only=False)
    try:
        formula_ws = formula_wb[SHEET]
        value_ws = value_wb[SHEET]

        dropped: list[dict[str, Any]] = []
        employees, person_map = _employees(formula_ws, dropped)
        _ghosts(person_map)
        expected_cells = _expected(value_ws, employees)
        _dropped_rows(value_ws, dropped)

        profile: dict[str, Any] = {
            "unit": UNIT,
            "period": PERIOD,
            "legal_entity_code": f"CORPUS-{UNIT}",
            "ot_authorization_gate_from": "2026-08-01",
            "templates": _templates(),
            "column_map": COLUMN_MAP,
            "person_map": person_map,
            "accepted_differences": ACCEPTED_DIFFERENCES,
            "input_truth_label": INPUT_TRUTH_LABEL,
        }

        return UnitExtract(
            unit=UNIT,
            inputs={
                "roster_patterns": [],
                "employees": employees,
                "leave_ledgers": [],
                "advances": [],
                "ss_pots": [],
                "channels": [],
                "cycle": None,
                "holidays": [],
            },
            expected={"cells": expected_cells, "totals": _expected_totals(value_ws)},
            exceptions={"exceptions": []},
            profile=profile,
            dropped=dropped,
            sha256_of_workbook=_sha256(workbook_path),
            script_version=SCRIPT_VERSION,
            not_implemented=[],
        )
    finally:
        value_wb.close()
        formula_wb.close()
