#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""`07/cementra` — the «الأقسام الأخرى» July-2026 salary sheet (P5-T25).

Workbook: `Cementra Other Salary_7_2026.xlsx` — 20 live employee rows (14 real
persons after the «1» twins), one live pattern `KK` (26 days × 8 h = 208, Friday
blank, no PH in July). Observed parameters (spec §6.5): daily_wage
`personal_hourly`, no rest/holiday machinery, allowance × basic_days ÷ 26, SS
manual list 290 × 7.5 % once/person, `KK` 26 d / 208 h.

The audit is `verification-scripts/07/cementra/`: this module reuses the
phase-0 loader's cell addressing (SALARY patterns rows 4–5, employees 28–47,
grid F..AJ = days 1..31, الدوام row = SALARY row − 26, Friday row = SALARY row − 1)
and strips its bug-compatibility layer.

Extraction rules obeyed (spec §6.3):
  * RULE 1 — `inputs` come from the FORMULA load (`data_only=False`) and only from
    cells that are NOT formulas; `_input_cell` asserts the named ones.
  * RULE 2 — `expected` come from the cached values of FORMULA cells in the VALUE
    load (`data_only=True`).
  * RULE 3 — names are mapped once by hand: the «1»-suffixed twins share one key
    with a `rate_change_effective_from`; the daily-sheet names with no SALARY row
    are ghosts (`null` + `note`).
  * RULE 4 — money is text through `fixture_contract.as_text` (never `round`).
  * Hours in the grid become integer SECONDS through `hours_to_seconds`; a cell
    beyond 2 dp is `dropped: hours_precision`.
"""

from __future__ import annotations

import hashlib
import re
from datetime import date
from pathlib import Path
from typing import Any

import openpyxl
from openpyxl.utils import column_index_from_string

from fixture_contract import UnitExtract, as_text, hours_to_seconds

SCRIPT_VERSION = "P5-T25:07/cementra:full"

UNIT = "07/cementra"
UNIT_SLUG = "cementra"
PERIOD = "2026-07"
INPUT_TRUTH_LABEL = "no source evidence — computation only"

SHEET = "SALARY"
DAILY_SHEET = "7_2026"
DAYS = 31
DAY0 = 6  # column F = day 1

PAT_FIRST, PAT_LAST = 4, 26
EMP_FIRST, EMP_LAST = 28, 47
TOTALS_ROW = 88
TEMPLATE_LAST = 87
STALE_LAST = 150

NAME_COL, RATE_COL, ALLOW_COL, TYPE_COL = 2, 3, 4, 5
DTYPE_COL, CHAN_COL, REF_COL = 47, 74, 77

# Every money / classification column of SALARY, mapped to a 0504 line_type or a
# `{line_type: None, reason}` (spec §6.5). `expected` reads the FORMULA cells among
# these; a raw (manual) cell among them is an input/override, never expected.
COLUMN_MAP: dict[str, Any] = {
    "AK": {"line_type": None, "reason": "classification: total hours = SUM(F:AJ), a raw quantity not a line"},
    "AL": {"line_type": None, "reason": "classification: required pattern hours"},
    "AM": "basic",
    "AN": "overtime",
    "AO": "holiday_work",
    "AP": {"line_type": None, "reason": "classification: Friday ratio (always 0 for the daily population)"},
    "AQ": "rest_day_work",
    "AR": {"line_type": None, "reason": "classification: continuity check AM+AN+AQ+AO = AK, never a line"},
    "AS": {"line_type": None, "reason": "department label"},
    "AT": {"line_type": None, "reason": "work-type label"},
    "AU": {"line_type": None, "reason": "attendance type (mirrored in BZ)"},
    "AV": "basic",
    "AW": {"line_type": None, "reason": "template OT pay column deleted in the live rows"},
    "AX": {"line_type": None, "reason": "template rest/leave pay column deleted in the live rows"},
    "AY": {"line_type": None, "reason": "template Eid pay column deleted in the live rows"},
    "AZ": {"line_type": None, "reason": "sum of the deleted premium columns (always 0)"},
    "BA": "allowance_general",
    "BB": "allowance_personal",
    "BC": "bonus",
    "BD": {"line_type": None, "reason": "sum of allowances BA+BB+BC"},
    "BE": {"line_type": None, "reason": "raw فروقات رواتب region, sign varies per row"},
    "BF": "leave_pay",
    "BG": "leave_pay",
    "BH": "leave_pay",
    "BI": "leave_pay",
    "BJ": {"line_type": None, "reason": "gross payslip total"},
    "BK": "ss_employee",
    "BL": "advance_repayment",
    "BM": "advance_repayment",
    "BN": "penalty",
    "BO": {"line_type": None, "reason": "sum of deductions BM+BL+BK+BN"},
    "BP": {"line_type": None, "reason": "pre-truncation net; the bank-net column BU is net_payable"},
    "BQ": {"line_type": None, "reason": "raw remaining-advances manual cell"},
    "BT": {"line_type": None, "reason": "English name mirror"},
    "BU": "net_payable",
    "BW": {"line_type": None, "reason": "name mirror =B"},
    "BX": {"line_type": None, "reason": "company text"},
    "BZ": {"line_type": None, "reason": "attendance-type mirror =AU"},
    "CA": {"line_type": None, "reason": "COUNT of attendance days"},
}

# Manual (raw) money columns whose non-empty cells are the declared manual-input
# regions the audit names — SS constants, advances (this month / old / remaining),
# فروقات, personal allowances, bonus, annual hours. The report's section [3] list
# and تحقق برمجي.md both declare these cells (BK28/BL28, BK32, BK34/BM34/BQ34,
# BK35/BL35/BM35/BQ35, BK40, BL41), so they land as `source: declared_region`.
MANUAL_REGION_COLUMNS = ("BB", "BC", "BE", "BH", "BK", "BL", "BM", "BQ")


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


def _input_cell(
    formula_ws: Any, row: int, col: int
) -> Any:
    """Read an INPUT cell from the FORMULA load and ASSERT it is not a formula.

    Spec §6.3 rule 1: a cell classified as an input must not be a formula; the
    assertion is the guard that the two loads were never interchanged.
    """
    cell = formula_ws.cell(row=row, column=col)
    if _is_formula(cell.value):
        raise AssertionError(
            f"input cell {formula_ws.title}!{cell.coordinate} is a formula in the "
            "data_only=False load — inputs must be formula-less (spec §6.3 rule 1)"
        )
    return cell.value


def _grid(
    formula_ws: Any, row: int, dropped: list[dict[str, Any]], where: str
) -> dict[str, int]:
    """One row's day grid from the FORMULA load, hours → integer seconds.

    Empty cells and the literal `PH` marker are skipped (not dropped). A >2 dp
    hours cell is a LOAD ERROR recorded under `dropped: hours_precision` (never
    rounded); a formula in an input region is excluded.
    """
    grid: dict[str, int] = {}
    for day in range(1, DAYS + 1):
        cell = formula_ws.cell(row=row, column=DAY0 + day - 1)
        raw = cell.value
        if raw is None or raw == "PH":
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
                    "reason": reason if reason != "non_numeric" else f"non_numeric:{where}",
                    "file_value": as_text(raw),
                }
            )
    return grid


def _rest_days(formula_ws: Any, row: int) -> list[int]:
    return [
        day
        for day in range(1, DAYS + 1)
        if formula_ws.cell(row=row, column=DAY0 + day - 1).value is None
    ]


def _ph_days(formula_ws: Any, row: int) -> list[int]:
    return [
        day
        for day in range(1, DAYS + 1)
        if formula_ws.cell(row=row, column=DAY0 + day - 1).value == "PH"
    ]


def _pattern_rows(formula_ws: Any, dropped: list[dict[str, Any]]) -> list[dict[str, Any]]:
    patterns: list[dict[str, Any]] = []
    for row in range(PAT_FIRST, PAT_LAST + 1):
        label = formula_ws.cell(row=row, column=TYPE_COL).value
        if label is None or label == 0 or str(label) == "0":
            dropped.append(
                {"row": row, "reason": "empty_template_pattern_row", "file_value": as_text(label)}
            )
            continue
        patterns.append(
            {
                "pattern_code": str(label).strip(),
                "source_row": row,
                "hours_by_day": _grid(formula_ws, row, dropped, f"pattern:{row}"),
                "rest_days": _rest_days(formula_ws, row),
                "public_holidays": _ph_days(formula_ws, row),
            }
        )
    return patterns


def _attendance_type(raw: Any) -> str:
    text = (as_text(raw) or "").strip()
    if text in {"شهري", "شفتات", "يوميات", "مقطوع"}:
        return text
    return "يوميات"


def _pay_rate_kind(attendance_type: str) -> str:
    if attendance_type == "شهري":
        return "monthly"
    return "hourly"


def _employees(
    formula_ws: Any,
    rows: list[int],
    patterns: list[dict[str, Any]],
    dropped: list[dict[str, Any]],
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    employees: list[dict[str, Any]] = []
    person_map: dict[str, Any] = {}
    pattern_rest = {
        pattern["pattern_code"]: sorted(
            {date(2026, 7, day).isoweekday() for day in pattern["rest_days"]}
        )
        for pattern in patterns
    }
    for row in rows:
        name = _normalise(str(formula_ws.cell(row=row, column=NAME_COL).value))
        if name not in person_map:
            person_map[name] = _person_key(row, name)
        attendance_type = _attendance_type(_input_cell(formula_ws, row, DTYPE_COL))
        grid = _grid(formula_ws, row, dropped, f"employee:{row}")
        pattern = _input_cell(formula_ws, row, TYPE_COL)
        rate = _input_cell(formula_ws, row, RATE_COL)
        allow = _input_cell(formula_ws, row, ALLOW_COL)
        worked = sorted(int(day) for day, seconds in grid.items() if seconds > 0)
        pattern_code = (as_text(pattern) or "").strip() or None
        employees.append(
            {
                "person_key": name,
                "source_row": row,
                "attendance_type": attendance_type,
                "pay_rate_kind": _pay_rate_kind(attendance_type),
                "pay_rate": as_text(rate),
                "pay_allowance": as_text(allow),
                "pattern_code": pattern_code,
                "hours_per_day": 8,
                "rest_weekdays": pattern_rest.get(pattern_code or "", []),
                "worked_days": worked,
                "hours_by_day": grid,
                "public_holidays": [],
            }
        )
    return employees, person_map


def _resolve_twins(person_map: dict[str, Any]) -> None:
    """A «1»-suffixed row is the SAME person (report §5: عقدان/نوبتان), so map it
    to the base row's person key, carrying the rate change explicitly. No effective
    date is stored in the workbook, so it is null with a note."""
    for name in list(person_map):
        match = re.search(r"\s*1$", name)
        if not match or match.start() == 0:
            continue
        base = name[: match.start()].strip()
        if base in person_map and isinstance(person_map[base], str):
            person_map[name] = {
                "person_key": person_map[base],
                "rate_change_effective_from": None,
                "note": "twin row («1» suffix) — two contracts (عقدان/نوبتان); no effective date in the workbook",
            }


def _expected_cells(
    value_ws: Any, formula_ws: Any, employees: list[dict[str, Any]]
) -> dict[str, str]:
    """Rule 2: cached values of FORMULA cells in the money/classification columns."""
    cells: dict[str, str] = {}
    for employee in employees:
        row = employee["source_row"]
        name = employee["person_key"]
        for code in COLUMN_MAP:
            col = column_index_from_string(code)
            if not _is_formula(formula_ws.cell(row=row, column=col).value):
                continue
            value = value_ws.cell(row=row, column=col).value
            if value is None:
                continue
            text = as_text(value)
            if text is not None:
                cells[f"{name}:{code}"] = text
    return cells


def _declared_regions(
    formula_ws: Any, value_ws: Any, employees: list[dict[str, Any]]
) -> list[dict[str, Any]]:
    """Raw (manual) non-empty money cells → bucket (a) declared-region exceptions.

    The report's section [3] list and تحقق برمجي.md both declare these cells as
    manual inputs; every file value comes from the workbook cell.
    """
    exceptions: list[dict[str, Any]] = []
    for employee in employees:
        row = employee["source_row"]
        name = employee["person_key"]
        for code in MANUAL_REGION_COLUMNS:
            col = column_index_from_string(code)
            if _is_formula(formula_ws.cell(row=row, column=col).value):
                continue
            value = value_ws.cell(row=row, column=col).value
            if value is None or value == 0:
                continue
            cell = f"{code}{row}"
            exceptions.append(
                {
                    "cell": cell,
                    "person_key": name,
                    "column": code,
                    "kind": "manual_region",
                    "file_value": as_text(value),
                    "rule_value": None,
                    "delta": None,
                    "source": "declared_region",
                }
            )
    exceptions.sort(key=lambda entry: (entry["source"], entry["cell"]))
    return exceptions


def _leave_ledgers() -> list[dict[str, Any]]:
    """The Sick sheet is empty and the annual-hours column BH is 0 in all live rows
    (report §[4]: the ÷3 rule is not exercised), so the ledger is empty."""
    return []


def _advances(
    formula_ws: Any, value_ws: Any, employees: list[dict[str, Any]]
) -> list[dict[str, Any]]:
    """The advances actually WITHHELD this month: `BL` (current) and `BM` (old). `BQ`
    is «باقي السلف», the remaining balance the file does NOT deduct this month — emitting
    it as an advance over-deducted 125.00 (عتيول علي سالم, T27-C4). A BL formula is the
    dead VLOOKUP on an empty reference column — only a raw non-zero cell is a real voucher."""
    advances: list[dict[str, Any]] = []
    for employee in employees:
        row = employee["source_row"]
        for code, kind in (("BL", "current"), ("BM", "old")):
            col = column_index_from_string(code)
            if _is_formula(formula_ws.cell(row=row, column=col).value):
                continue
            value = value_ws.cell(row=row, column=col).value
            if value is None or value == 0:
                continue
            advances.append(
                {
                    "person_key": employee["person_key"],
                    "amount": as_text(value),
                    "kind": kind,
                    "cell": f"{code}{row}",
                }
            )
    advances.sort(key=lambda entry: (entry["person_key"], entry["cell"]))
    return advances


def _ss_pots(
    formula_ws: Any, value_ws: Any, employees: list[dict[str, Any]]
) -> list[dict[str, Any]]:
    """One SS pot (290) per person; `deducted_this_month` is the raw BK cell."""
    seen: dict[str, bool] = {}
    for employee in employees:
        row = employee["source_row"]
        name = employee["person_key"]
        col = column_index_from_string("BK")
        raw = value_ws.cell(row=row, column=col).value
        deducted = raw is not None and raw != 0
        seen[name] = seen.get(name, False) or deducted
    return [
        {
            "person_key": name,
            "pot": "290",
            "pot_source": "manual_list",
            "employee_rate": "0.075",
            "enrolled": True,
            "deducted_this_month": deducted,
        }
        for name, deducted in seen.items()
    ]


def _channels(value_ws: Any, employees: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return [
        {
            "person_key": employee["person_key"],
            "channel": as_text(value_ws.cell(row=employee["source_row"], column=CHAN_COL).value),
            "column": "BV",
        }
        for employee in employees
    ]


def _ghosts(formula_ws: Any, person_map: dict[str, Any]) -> None:
    """Names in the daily sheet with no SALARY row (report §[6]) → null + note."""
    if DAILY_SHEET not in formula_ws.parent.sheetnames:
        return
    daily_ws = formula_ws.parent[DAILY_SHEET]
    salary_names = set(person_map)
    for row in range(3, daily_ws.max_row + 1):
        raw = daily_ws.cell(row=row, column=2).value
        if not isinstance(raw, str) or not raw.strip():
            continue
        name = _normalise(raw)
        if name in salary_names:
            continue
        if name in person_map:
            continue
        note = "daily sheet name with no SALARY row (report §[6]); ghost — probably paid in the main Cementra payroll"
        if "الشافعي" in name and "الشباروي" in name:
            note = "misspelling variant of احمد الشافعي الشبرواي محمد (report §[6]: الشباروي/الشبرواي); ghost here"
        person_map[name] = {"person_key": None, "note": note}


def _dropped_blocks(formula_ws: Any, value_ws: Any) -> list[dict[str, Any]]:
    """Template rows 48–87 (inside the SUM range, no employee), the totals row 88
    and the summary/scratch block 89–110 the audit names as non-input."""
    dropped: list[dict[str, Any]] = []
    for row in range(EMP_LAST + 1, TEMPLATE_LAST + 1):
        dropped.append(
            {
                "row": row,
                "reason": "template_row_outside_employee_block",
                "file_value": as_text(value_ws.cell(row=row, column=NAME_COL).value),
            }
        )
    dropped.append(
        {
            "row": TOTALS_ROW,
            "reason": "totals_row_subtotal_never_an_input",
            "file_value": as_text(value_ws.cell(row=TOTALS_ROW, column=37).value),
        }
    )
    for row in range(TOTALS_ROW + 1, STALE_LAST + 1):
        first = None
        for col in range(1, 80):
            if value_ws.cell(row=row, column=col).value is not None:
                first = value_ws.cell(row=row, column=col).value
                break
        if first is None:
            continue
        dropped.append(
            {
                "row": row,
                "reason": "dead_or_scratch_block",
                "file_value": as_text(first),
            }
        )
    return dropped


def _templates() -> dict[str, Any]:
    return {
        "pay_model": {
            "code": "daily_wage",
            "parameters": {
                "rate_source": "personal_hourly",
                "ot_rule": "none",
                "note": "flat all-hours rate; the template OT/rest/Eid pay columns are deleted in the live rows",
            },
        },
        "rest_proration": {"code": "none", "parameters": {"note": "daily population, BR-6"}},
        "holiday_allowance": {"code": "none", "parameters": {"note": "no PH in July 2026"}},
        "allowance_proration": {
            "code": "pattern_days_denominator",
            "parameters": {"denominator": "26", "rounding_dp": "2"},
        },
        "leave_policy": {"code": "divide_three", "parameters": {"note": "÷3 identity, not exercised (Sick empty)"}},
        "ss_policy": {
            "code": "manual_list",
            "parameters": {
                "registered_wage": "290",
                "employee_rate": "0.075",
                "once_per_person": "true",
                "note": "manual list 290 × 7.5 % once per person; the template >16-day threshold does not explain the list",
            },
        },
        "other": {"code": "KK", "parameters": {"pattern_days": "26", "pattern_hours": "208"}},
    }


def extract(workbook_path: Path) -> UnitExtract:
    value_wb = openpyxl.load_workbook(workbook_path, data_only=True)
    formula_wb = openpyxl.load_workbook(workbook_path, data_only=False)
    try:
        formula_ws = formula_wb[SHEET]
        value_ws = value_wb[SHEET]

        dropped: list[dict[str, Any]] = []
        patterns = _pattern_rows(formula_ws, dropped)
        rows = [
            row
            for row in range(EMP_FIRST, EMP_LAST + 1)
            if isinstance(formula_ws.cell(row=row, column=NAME_COL).value, str)
            and formula_ws.cell(row=row, column=NAME_COL).value.strip()
        ]
        employees, person_map = _employees(formula_ws, rows, patterns, dropped)
        _resolve_twins(person_map)
        _ghosts(formula_ws, person_map)

        expected = _expected_cells(value_ws, formula_ws, employees)
        exceptions = _declared_regions(formula_ws, value_ws, employees)
        dropped.extend(_dropped_blocks(formula_ws, value_ws))

        profile: dict[str, Any] = {
            "unit": UNIT,
            "period": PERIOD,
            "legal_entity_code": f"CORPUS-{UNIT}",
            "ot_authorization_gate_from": "2026-08-01",
            "templates": _templates(),
            "column_map": COLUMN_MAP,
            "person_map": person_map,
            "accepted_differences": [
                {
                    "reason": "SS deduction is a manual list (report §[4]): the template >16-day threshold does not explain the 5 deducted persons; no rule parameter is asserted",
                },
                {
                    "reason": "template OT/rest/Eid pay columns are deleted from the live rows (report §[4]); all hours are paid at the flat personal rate inside the basic line",
                },
            ],
            "input_truth_label": INPUT_TRUTH_LABEL,
        }

        return UnitExtract(
            unit=UNIT,
            inputs={
                "roster_patterns": patterns,
                "employees": employees,
                "leave_ledgers": _leave_ledgers(),
                "advances": _advances(formula_ws, value_ws, employees),
                "ss_pots": _ss_pots(formula_ws, value_ws, employees),
                "channels": _channels(value_ws, employees),
                "cycle": None,
                "holidays": [],
            },
            expected={"cells": expected},
            exceptions={"exceptions": exceptions},
            profile=profile,
            dropped=dropped,
            sha256_of_workbook=_sha256(workbook_path),
            script_version=SCRIPT_VERSION,
            not_implemented=[],
        )
    finally:
        value_wb.close()
        formula_wb.close()
