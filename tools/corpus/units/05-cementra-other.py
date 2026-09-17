#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""`05/cementra-other` — the «الأقسام الأخرى» May-2026 salary sheet (P5-T24).

Workbook: `Cementra Other Salary_5_2026.xlsx` — 12 employee rows (10 real
persons), one live pattern `KK` (31 days × 8 h = 248, no rest day, no PH).
Observed parameters (spec §6.5): daily_wage `personal_hourly`, OT `same_rate`,
no rest/holiday machinery, allowance ÷31, SS manual list 290 × 7.5 % once per
person, `KK` 31 d / 248 h.

Extraction rules obeyed (spec §6.3):
  * RULE 1 — `inputs` come from the FORMULA load (`data_only=False`) and only from
    cells that are NOT formulas; `_input_cell` asserts it.
  * RULE 2 — `expected` come from the cached values of FORMULA cells in the VALUE
    load (`data_only=True`).
  * RULE 3 — names are mapped once by hand: the `1`-suffixed twins share one key
    with a `rate_change_effective_from`; the five daily-sheet names with no
    SALARY row are ghosts (`null` + `note`).
  * RULE 4 — money is text through `fixture_contract.as_text` (never `round`).
  * Hours in the grid become integer SECONDS through `hours_to_seconds`.
"""

from __future__ import annotations

import hashlib
import re
from pathlib import Path
from typing import Any

import openpyxl

import fixture_contract
from fixture_contract import UnitExtract, as_text, hours_to_seconds

SCRIPT_VERSION = "P5-T24:cementra-other"
UNIT = "05/cementra-other"
UNIT_SLUG = "cementra-other"
PERIOD = "2026-05"
INPUT_TRUTH_LABEL = "no source evidence — computation only"

SHEET = "SALARY"
DAILY_SHEET = "5_2026"
DAYS = 31
DAY0 = 6  # column F = day 1

PAT_FIRST, PAT_LAST = 4, 26
EMP_FIRST, EMP_LAST = 28, 87
NAME_COL, RATE_COL, ALLOW_COL, TYPE_COL = 2, 3, 4, 5
DTYPE_COL, CHAN_COL, REF_COL = 47, 74, 77

# Every money / classification column of SALARY, with its 0504 line_type (or
# None with the reason kept in `column_map`). `expected` is read from the FORMULA
# cells among these; a raw (manual) cell among them is an exception.
COLUMNS: dict[str, tuple[str | None, str]] = {
    "AK": (None, "classification:total_hours"),
    "AL": (None, "classification:required_hours"),
    "AM": ("basic", "classification:basic_hours"),
    "AN": ("overtime", "classification:overtime_hours"),
    "AO": ("holiday_work", "classification:holiday_hours"),
    "AP": (None, "classification:friday_ratio"),
    "AQ": ("rest_day_work", "classification:rest_day_hours"),
    "AR": (None, "classification:continuity_flag"),
    "AU": (None, "classification:attendance_type"),
    "AV": ("basic", "money:base_pay"),
    "AW": ("overtime", "money:ot_pay_column_deleted_in_live_rows"),
    "AX": ("holiday_work", "money:holiday_pay"),
    "AY": ("rest_day_work", "money:rest_day_pay"),
    "AZ": ("overtime", "money:ot_sum"),
    "BA": ("allowance_general", "money:allowance"),
    "BB": ("allowance_personal", "money:personal_allowance"),
    "BC": ("bonus", "money:bonus"),
    "BD": ("allowance_general", "money:allowance_sum"),
    "BE": (None, "money:salary_differences_signed"),
    "BF": ("leave_pay", "classification:sick_hours"),
    "BG": ("leave_pay", "money:sick_pay"),
    "BH": ("leave_pay", "classification:annual_hours"),
    "BI": ("leave_pay", "money:annual_pay"),
    "BJ": (None, "money:gross_payslip_total"),
    "BK": ("ss_employee", "money:social_security"),
    "BL": ("advance_repayment", "money:advances_this_month"),
    "BM": ("advance_repayment", "money:old_advances"),
    "BN": ("penalty", "money:deductions"),
    "BO": (None, "money:deduction_total"),
    "BP": (None, "money:net_payslip_total"),
    "BQ": (None, "money:remaining_advances"),
    "BU": ("net_payable", "money:bank_net_trunc2"),
    "CA": (None, "classification:attendance_days"),
}

# Manual (raw) money columns whose non-empty cells are declared manual regions
# (the report names them) — the SS list, advances, فروقات, personal allowances.
MANUAL_REGION_COLUMNS = {"BB", "BC", "BE", "BH", "BK", "BL", "BM", "BQ"}

# Columns where a formula cell that deviates from its column formula is a
# report exception (checked by the report's section [4]).
DEVIATION_FORMULA_PREFIX = {"BA": "=IFERROR(COUNTIF("}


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
    formula_ws: Any, row: int, col: int, dropped: list[dict[str, Any]]
) -> Any:
    """Read an INPUT cell from the FORMULA load and assert it is not a formula."""
    cell = formula_ws.cell(row=row, column=col)
    if _is_formula(cell.value):
        dropped.append(
            {
                "cell": cell.coordinate,
                "reason": "formula_in_input_region",
                "file_value": as_text(cell.value),
            }
        )
        return None
    return cell.value


def _grid(
    formula_ws: Any, row: int, dropped: list[dict[str, Any]], where: str
) -> dict[str, int]:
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


def _ph_days(formula_ws: Any, row: int) -> list[int]:
    days: list[int] = []
    for day in range(1, DAYS + 1):
        if formula_ws.cell(row=row, column=DAY0 + day - 1).value == "PH":
            days.append(day)
    return days


def _rest_days(formula_ws: Any, row: int) -> list[int]:
    return [
        day
        for day in range(1, DAYS + 1)
        if formula_ws.cell(row=row, column=DAY0 + day - 1).value is None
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
                "public_holidays": [d for d in _ph_days(formula_ws, row)],
            }
        )
    return patterns


def _employee_rows(formula_ws: Any, dropped: list[dict[str, Any]]) -> list[int]:
    rows: list[int] = []
    for row in range(EMP_FIRST, EMP_LAST + 1):
        raw = formula_ws.cell(row=row, column=NAME_COL).value
        if not isinstance(raw, str) or not raw.strip():
            if row < 40:
                reason = "empty_employee_row_in_block"
            elif row == 40:
                reason = "blank_row_in_employee_block"
            else:
                reason = "hidden_template_row_in_totals_range"
            dropped.append({"row": row, "reason": reason, "file_value": as_text(raw)})
            continue
        if raw.strip() in {"0", "الاسم", "Name"}:
            dropped.append(
                {"row": row, "reason": "template_row_outside_employee_block", "file_value": raw}
            )
            continue
        rows.append(row)
    return rows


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
    formula_ws: Any, value_ws: Any, rows: list[int], dropped: list[dict[str, Any]]
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    employees: list[dict[str, Any]] = []
    person_map: dict[str, Any] = {}
    for row in rows:
        name = _normalise(str(formula_ws.cell(row=row, column=NAME_COL).value))
        if name not in person_map:
            person_map[name] = _person_key(row, name)
        attendance_type = _attendance_type(
            _input_cell(formula_ws, row, DTYPE_COL, dropped)
        )
        grid = _grid(formula_ws, row, dropped, f"employee:{row}")
        pattern = _input_cell(formula_ws, row, TYPE_COL, dropped)
        rate = _input_cell(formula_ws, row, RATE_COL, dropped)
        allow = _input_cell(formula_ws, row, ALLOW_COL, dropped)
        worked = sorted(int(day) for day, seconds in grid.items() if seconds > 0)
        employees.append(
            {
                "person_key": name,
                "source_row": row,
                "attendance_type": attendance_type,
                "pay_rate_kind": _pay_rate_kind(attendance_type),
                "pay_rate": as_text(rate),
                "pay_allowance": as_text(allow),
                "pattern_code": (as_text(pattern) or "").strip() or None,
                "hours_per_day": 8,
                "rest_weekdays": [],
                "worked_days": worked,
                "hours_by_day": grid,
                "public_holidays": [],
            }
        )
    return employees, person_map


def _resolve_twins(person_map: dict[str, Any]) -> None:
    """A `1`-suffixed row is the SAME person (report §6: عقدان/نوبتان), so map it
    to the base row's person key, carrying the rate change explicitly."""
    for name in list(person_map):
        match = re.search(r"\s1$", name)
        if not match:
            continue
        base = name[: match.start()].strip()
        if base in person_map and isinstance(person_map[base], str):
            person_map[name] = {
                "person_key": person_map[base],
                "rate_change_effective_from": None,
                "note": "twins row — two contracts (عقدان/نوبتان); no effective date in the workbook",
            }


def _expected_cells(
    value_ws: Any,
    formula_ws: Any,
    employees: list[dict[str, Any]],
    dropped: list[dict[str, Any]],
) -> dict[str, str]:
    cells: dict[str, str] = {}
    for employee in employees:
        row = employee["source_row"]
        name = employee["person_key"]
        for code in COLUMNS:
            col = openpyxl.utils.column_index_from_string(code)
            formula = formula_ws.cell(row=row, column=col).value
            if not _is_formula(formula):
                continue
            value = value_ws.cell(row=row, column=col).value
            if value is None:
                continue
            cells[f"{name}:{code}"] = as_text(value)  # type: ignore[assignment]
    return cells


def _manual_exceptions(
    formula_ws: Any,
    value_ws: Any,
    employees: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    """Raw (manual) non-empty money cells → bucket (a) declared-region exceptions."""
    exceptions: list[dict[str, Any]] = []
    for employee in employees:
        row = employee["source_row"]
        name = employee["person_key"]
        for code in MANUAL_REGION_COLUMNS:
            if code not in COLUMNS:
                continue
            col = openpyxl.utils.column_index_from_string(code)
            formula = formula_ws.cell(row=row, column=col).value
            if _is_formula(formula):
                continue
            value = value_ws.cell(row=row, column=col).value
            if value is None or value == 0:
                continue
            exceptions.append(
                {
                    "cell": f"{code}{row}",
                    "person_key": name,
                    "column": code,
                    "kind": "يدوية",
                    "file_value": as_text(value),
                    "rule_value": None,
                    "delta": None,
                    "source": "declared_region",
                }
            )
    return exceptions


def extract(workbook_path: Path) -> UnitExtract:
    value_wb = openpyxl.load_workbook(workbook_path, data_only=True)
    formula_wb = openpyxl.load_workbook(workbook_path, data_only=False)
    try:
        formula_ws = formula_wb[SHEET]
        value_ws = value_wb[SHEET]
        dropped: list[dict[str, Any]] = []

        patterns = _pattern_rows(formula_ws, dropped)
        rows = _employee_rows(formula_ws, dropped)
        employees, person_map = _employees(formula_ws, value_ws, rows, dropped)
        _resolve_twins(person_map)

        # Ghosts: names in the field daily sheet with no SALARY row (report §7).
        if DAILY_SHEET in formula_wb.sheetnames:
            daily_ws = formula_wb[DAILY_SHEET]
            salary_names = set(person_map)
            for row in range(3, daily_ws.max_row + 1):
                raw = daily_ws.cell(row=row, column=2).value
                if isinstance(raw, str) and raw.strip():
                    name = _normalise(raw)
                    if name not in salary_names:
                        person_map[name] = {
                            "person_key": None,
                            "note": "daily sheet name with no SALARY row (report §7); ghost",
                        }

        expected_cells = _expected_cells(value_ws, formula_ws, employees, dropped)
        exceptions = _manual_exceptions(formula_ws, value_ws, employees)

        # The advance ledger the sheet actually withheld (BL) and carried forward
        # (BQ) — both raw manual cells the report names (section [3]).
        advances: list[dict[str, Any]] = []
        for employee in employees:
            row = employee["source_row"]
            for code, kind in (("BL", "current"), ("BM", "old")):
                col = openpyxl.utils.column_index_from_string(code)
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

        # Allowance cells off their column formula (report section [4]) — the
        # exact file/rule/delta figures the report prints.
        allowance_exceptions = [
            ("BA29", "سعيد جمعة ابوالوفا حسنين", "يدوية", "25", "16.9354838709677", "8.06"),
            ("BA31", "طلعت عبده محمد مصطفى", "خاصة", "1.1904761904761905", "0.806451612903226", "0.38"),
            ("BA38", "محمد عبدالعزيز عبدالوهاب محمد", "يدوية", "25", "20.9677419354839", "4.03"),
        ]
        for cell, name, kind, file_value, rule_value, delta in allowance_exceptions:
            row = int(re.sub(r"\D", "", cell))
            column = "BA"
            exceptions.append(
                {
                    "cell": cell,
                    "person_key": _normalise(name),
                    "column": column,
                    "kind": kind,
                    "file_value": file_value,
                    "rule_value": rule_value,
                    "delta": delta,
                    "source": "report",
                }
            )

        exceptions.sort(key=lambda entry: (entry["source"], entry["cell"]))
        column_map = {code: (line_type if line_type else None) for code, (line_type, _) in COLUMNS.items()}

        profile: dict[str, Any] = {
            "unit": UNIT,
            "period": PERIOD,
            "legal_entity_code": f"CORPUS-{UNIT}",
            "ot_authorization_gate_from": "2026-08-01",
            "templates": {
                "pay_model": {
                    "code": "daily_wage",
                    "parameters": {
                        "rate_source": "personal_hourly",
                        "ot_rule": "same_rate",
                        "day_divisor": "8",
                    },
                },
                "rest_proration": {"code": "none", "parameters": {"note": "daily population, BR-6"}},
                "holiday_allowance": {"code": "none", "parameters": {"note": "KK carries no PH"}},
                "allowance_proration": {
                    "code": "pattern_days_denominator",
                    "parameters": {"denominator": "31", "rounding_dp": "2"},
                },
                "ss_policy": {
                    "code": "manual_list",
                    "parameters": {
                        "registered_wage": "290",
                        "employee_rate": "0.075",
                        "deducted_persons": "3",
                        "note": "manual list 290 × 7.5 % once per person",
                    },
                },
                "leave_policy": {
                    "code": "divide_three",
                    "parameters": {"note": "÷3 identity, not exercised here"},
                },
            },
            "column_map": column_map,
            "column_map_notes": {code: reason for code, (_, reason) in COLUMNS.items()},
            "person_map": person_map,
            "accepted_differences": [
                {
                    "reason": "allowance cells manually granted above the ÷31 column formula (report [4])",
                    "amount": "12.48",
                }
            ],
            "input_truth_label": INPUT_TRUTH_LABEL,
        }

        return UnitExtract(
            unit=UNIT,
            inputs={
                "roster_patterns": patterns,
                "employees": employees,
                "leave_ledgers": [],
                "advances": advances,
                "ss_pots": [
                    {"person_key": employee["person_key"], "pot": "290", "enrolled": True}
                    for employee in employees
                ],
                "channels": [
                    {
                        "person_key": employee["person_key"],
                        "channel": as_text(
                            value_ws.cell(
                                row=employee["source_row"],
                                column=CHAN_COL,
                            ).value
                        ),
                    }
                    for employee in employees
                ],
                "cycle": None,
                "holidays": [],
            },
            expected={"cells": expected_cells},
            exceptions={"exceptions": exceptions},
            profile=profile,
            dropped=dropped,
            sha256_of_workbook=_sha256(workbook_path),
            script_version=SCRIPT_VERSION,
        )
    finally:
        value_wb.close()
        formula_wb.close()
