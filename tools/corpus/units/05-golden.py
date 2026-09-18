#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""`05/golden` — the corpus unit module for `Golden Salry_5_2026.xlsx` (spec §6.2/§6.3).

**شركة المثلث الذهبي، أيار 2026.** 14 عاملاً: 9 «شهري» على نمط `M`، 2 «شفتات» على
`S1` (256 ساعة) و`S2` (240 ساعة)، و3 «يوميات» بأجر `salary_div_days 27 / 12` وإضافي
على أساس 290. لا يوجد `PH` في الملف إطلاقاً — أيام 25–30 راحة عادية، وبدل العيد
يُدفع من `Friday!AV` بضربة 48 ساعة يدوية (8 من 14)، وفيها **الجمعة 29 داخل العيد
مدفوعة مرتين** عبر خانة `F5` (`Friday!AR = 8`). The audit is
`verification-scripts/05/golden/Golden Salry_5_2026.py`; this module reuses its
addressing (SALARY rows 4–25 patterns, 27–40 employees, grid F..AJ; `Annual`/`SICK`
rows 4–17) and strips the bug-compatibility layer.

The exception ledger is the report's §[9] table: 22 deleted formula cells, 2 manual
values over a column formula, and 4 person-scope SS thresholds ("خاصة").
"""

from __future__ import annotations

import hashlib
import re
from datetime import date
from pathlib import Path
from decimal import Decimal
from typing import Any

import openpyxl
from openpyxl.utils import column_index_from_string, get_column_letter

import fixture_contract
from fixture_contract import UnitExtract

SCRIPT_VERSION = "P5-T24:05/golden:full"

UNIT = "05/golden"
PERIOD = "2026-05"
SHEET = "SALARY"
DAYS = 31
DAY0 = 6  # column F = day 1

PAT_FIRST, PAT_LAST = 4, 25
EMP_FIRST, EMP_LAST = 27, 40

C_NUM, C_NAME, C_RATE, C_ALLOW, C_TYPE, C_ATTEND = 1, 2, 3, 4, 5, 47
C_REF = 1  # A = الرقم; the `سلف` sheet is empty so no VLOOKUP key is needed

PH_DAYS: tuple[int, ...] = ()  # golden has no PH markers at all

COLUMN_MAP: dict[str, Any] = {
    "C": {"line_type": None, "reason": "raw contract pay rate (inputs.employees.pay_rate)"},
    "D": {"line_type": None, "reason": "raw allowance input (inputs.employees.pay_allowance)"},
    "E": {"line_type": None, "reason": "pattern code (inputs.employees.pattern_code)"},
    "AK": {"line_type": None, "reason": "total hours = SUM(F:AJ), a raw quantity"},
    "AL": {"line_type": None, "reason": "required pattern hours (VLOOKUP on the pattern block)"},
    "AM": "basic",
    "AN": "overtime",
    "AO": "holiday_work",
    "AP": "holiday_allowance",
    "AQ": "rest_day_work",
    "AR": {"line_type": None, "reason": "continuity check, never a line"},
    "AV": "basic",
    "AW": "overtime",
    "AX": "holiday_work",
    "AY": "rest_day_work",
    "AZ": {"line_type": None, "reason": "sum of premiums AW+AY+AX"},
    "BA": "allowance_general",
    "BB": "allowance_personal",
    "BC": {"line_type": None, "reason": "sum of allowances BA+BB"},
    "BD": {"line_type": None, "reason": "raw فروقات رواتب region, sign varies per row"},
    "BE": "leave_pay",
    "BF": "leave_pay",
    "BG": "leave_pay",
    "BH": "leave_pay",
    "BI": "gross",
    "BJ": "ss_employee",
    "BK": "advance_repayment",
    "BL": "advance_repayment",
    "BM": "penalty",
    "BN": {"line_type": None, "reason": "sum of deductions BL+BK+BJ+BM"},
    "BO": "net_payable",
    "BP": {"line_type": None, "reason": "advance remainder, empty in this workbook"},
    "BQ": {"line_type": None, "reason": "راتب الدوام, a copy of AV"},
    "BU": {"line_type": None, "reason": "raw bank channel"},
    "BV": {"line_type": None, "reason": "name mirror =B"},
    "BY": {"line_type": None, "reason": "attendance-type mirror =AU"},
    "BZ": {"line_type": None, "reason": "COUNT of attendance days"},
    "CA": {"line_type": None, "reason": "undocumented cash split, raw"},
    "CB": {"line_type": None, "reason": "undocumented cash split, BI−CA"},
}

EXPECTED_COLUMNS = (
    "AM", "AN", "AO", "AP", "AQ",
    "AV", "AW", "AX", "AY", "AZ", "BA", "BC",
    "BE", "BF", "BG", "BH", "BI", "BJ", "BM", "BN", "BO",
)

# `… — تقرير التحقق.txt` §[9]: 22 deleted formula cells (file reads 0).
DELETED_CELLS: tuple[tuple[str, int, str, str | None], ...] = (
    # (column, row, rule_value, delta)
    ("AN", 28, "65.5", None),
    ("AN", 29, "77.5", None),
    ("AN", 30, "0.00", None),
    ("AN", 31, "0.00", None),
    ("AO", 28, "0.00", None),
    ("AO", 29, "0.00", None),
    ("AO", 30, "0.00", None),
    ("AO", 31, "0.00", None),
    ("AR", 28, "True", None),
    ("AR", 29, "True", None),
    ("AR", 30, "True", None),
    ("AR", 31, "True", None),
    ("AW", 28, "277.32", "277.32"),
    ("AW", 29, "375.00", "375.00"),
    ("AX", 28, "0.00", None),
    ("AX", 29, "0.00", None),
    ("AY", 28, "134.64", "134.64"),
    ("AY", 29, "0.00", None),
    ("BJ", 37, "0.00", "0.00"),
    ("BJ", 38, "0.00", "0.00"),
    ("BJ", 39, "0.00", "0.00"),
    ("BJ", 40, "0.00", "0.00"),
)
MANUAL_CELLS: tuple[tuple[str, int, str, str], ...] = (
    ("BI", 40, "274.78", "274.78"),
    ("BM", 30, "96.98", "96.98"),
)
SPECIAL_THRESHOLD_CELLS: tuple[tuple[str, int], ...] = (
    ("BJ", 29),
    ("BJ", 30),
    ("BJ", 31),
    ("BJ", 36),
)


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(65536), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _is_formula(value: Any) -> bool:
    return isinstance(value, str) and value.startswith("=")


def _input_cell(sheet: Any, row: int, column: int) -> Any:
    value = sheet.cell(row=row, column=column).value
    if _is_formula(value):
        raise AssertionError(
            f"input cell {sheet.title}!{get_column_letter(column)}{row} is a formula in the "
            "data_only=False load — inputs must be formula-less (spec §6.3 rule 1)"
        )
    return value


def _norm_name(raw: str) -> str:
    return "_".join(raw.replace("\xa0", " ").split())


def _person_key(row: int, name: str) -> str:
    return f"{UNIT}:{row}:{_norm_name(name)}"


def _grid(
    formula_sheet: Any, row: int, dropped: list[dict[str, Any]], where: str
) -> dict[str, int]:
    grid: dict[str, int] = {}
    for day in range(1, DAYS + 1):
        cell = formula_sheet.cell(row=row, column=DAY0 + day - 1)
        raw = cell.value
        if raw is None:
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


def _typical_hours(hours_by_day: dict[str, int]) -> int:
    """The pattern's per-work-day hours (the modal positive seconds cell), in hours."""
    values = [seconds for seconds in hours_by_day.values() if seconds > 0]
    if not values:
        return 8
    return int(round(max(set(values), key=values.count) / 3600))


def _rest_days(formula_sheet: Any, row: int) -> list[int]:
    return [
        day
        for day in range(1, DAYS + 1)
        if formula_sheet.cell(row=row, column=DAY0 + day - 1).value is None
    ]


def _roster_patterns(
    formula_sheet: Any, dropped: list[dict[str, Any]]
) -> list[dict[str, Any]]:
    patterns: list[dict[str, Any]] = []
    for row in range(PAT_FIRST, PAT_LAST + 1):
        label = _input_cell(formula_sheet, row, C_TYPE)
        if label is None or label == 0:
            dropped.append({"row": row, "reason": "empty_pattern_row", "file_value": None})
            continue
        patterns.append(
            {
                "pattern_code": str(label),
                "source_row": row,
                "hours_by_day": _grid(formula_sheet, row, dropped, f"pattern:{row}"),
                "rest_days": _rest_days(formula_sheet, row),
                "public_holiday_days": [],
            }
        )
    return patterns


def _employees(
    formula_sheet: Any, dropped: list[dict[str, Any]], patterns: list[dict[str, Any]]
) -> list[dict[str, Any]]:
    pattern_hours = {
        pattern["pattern_code"]: _typical_hours(pattern["hours_by_day"])
        for pattern in patterns
    }
    employees: list[dict[str, Any]] = []
    for row in range(EMP_FIRST, EMP_LAST + 1):
        name = _input_cell(formula_sheet, row, C_NAME)
        if not isinstance(name, str) or not name.strip():
            dropped.append({"row": row, "reason": "empty_employee_row", "file_value": None})
            continue
        name = name.strip()
        rate = _input_cell(formula_sheet, row, C_RATE)
        allowance = _input_cell(formula_sheet, row, C_ALLOW)
        attendance = _input_cell(formula_sheet, row, C_ATTEND)
        pattern_cell = formula_sheet.cell(row=row, column=C_TYPE)
        pattern = pattern_cell.value
        if _is_formula(pattern):
            dropped.append(
                {
                    "cell": pattern_cell.coordinate,
                    "reason": "formula_in_input_region",
                    "file_value": fixture_contract.as_text(pattern),
                }
            )
            pattern = None
        grid = _grid(formula_sheet, row, dropped, f"employee:{row}")
        worked = sorted(int(day) for day, seconds in grid.items() if seconds > 0)
        rest_days = _rest_days(formula_sheet, row)
        rest_weekdays = sorted({date(2026, 5, day).isoweekday() for day in rest_days})
        attendance_type = attendance.strip() if isinstance(attendance, str) else "شهري"
        employees.append(
            {
                "person_key": name,
                "source_row": row,
                "person_ref": _input_cell(formula_sheet, row, C_REF),
                "attendance_type": attendance_type,
                "pay_rate_kind": "daily" if attendance_type == "يوميات" else "monthly",
                "pay_rate": fixture_contract.as_text(rate) or "0",
                "pay_allowance": fixture_contract.as_text(allowance) or "0",
                "pattern_code": str(pattern) if pattern is not None else None,
                "hours_per_day": pattern_hours.get(str(pattern), 8) if pattern is not None else 8,
                "rest_weekdays": rest_weekdays,
                "worked_days": worked,
                "hours_by_day": grid,
                "public_holidays": [],
            }
        )
    return employees


def _expected(
    formula_sheet: Any, value_sheet: Any, employees: list[dict[str, Any]]
) -> dict[str, str]:
    cells: dict[str, str] = {}
    for employee in employees:
        row = employee["source_row"]
        name = employee["person_key"]
        for column in EXPECTED_COLUMNS:
            index = column_index_from_string(column)
            raw = formula_sheet.cell(row=row, column=index).value
            if not _is_formula(raw):
                continue
            cached = value_sheet.cell(row=row, column=index).value
            if cached is None:
                continue
            text = fixture_contract.as_text(cached)
            if text is not None:
                cells[f"{name}:{column}"] = text
        # Ruling 2 (T27-C4): a DELETED formula cell (report §[9]) is the file paying 0.
        # Emit the file's 0 so the component is collected and the net attributes (PD-408).
        for column, deleted_row, _rule, _delta in DELETED_CELLS:
            if deleted_row != row or column not in {"AN", "AO", "AW", "AX", "AY"}:
                continue
            index = column_index_from_string(column)
            if formula_sheet.cell(row=row, column=index).value is not None:
                continue
            if value_sheet.cell(row=row, column=index).value is not None:
                continue
            cells[f"{name}:{column}"] = "0"
    return cells


def _accepted_differences(
    employees: list[dict[str, Any]], expected_cells: dict[str, str]
) -> list[dict[str, Any]]:
    """Ruling 1 (T27-C4): the Friday-in-Eid rows beyond expected-delta row 2.

    `SALARY!AP = Friday!AU = Σ six weekly Friday slots + the 48 h Eid lump`. Delta row 2
    covers the rest/holiday LINES of the eight persons paid Friday 29 twice; this AP cell
    is the SAME rule read on the basic channel for ابو بكر (his `Friday!AP` weekly slot is
    empty, so no declared-region exception exists), whose `AP = 16 + 48 = 64`. The
    workbook carries no PH marker, so the engine's `holiday_allowance` is 0 — accepted
    with the file's formula stated (report §[9]; expected-delta row 2).
    """
    out: list[dict[str, Any]] = []
    for employee in employees:
        name = employee["person_key"]
        # PD-427 surfaced (18 Sep 2026): the يوميات rows' rest-day work `AY = AQ` — one
        # dinar per hour, whatever the person's rate (تحقق برمجي §7-ب: «عمل يوم الراحة
        # يُدفع ديناراً للساعة … أهذا عقد أم إسقاط عمود»). requirements.md:180 prices a
        # daily-wage rest hour at the PLAIN rate (no multiplier) and no template carries a
        # flat rest variant, so the engine posts hours × the personal hourly. A file rule
        # the analysis names, not an engine defect — accepted (PD-417 mechanism).
        if employee.get("attendance_type") == "يوميات":
            ay = expected_cells.get(f"{name}:AY")
            if ay is not None and Decimal(ay) != 0:
                out.append(
                    {
                        "person_key": name,
                        "column": "AY",
                        "reason": (
                            "SALARY!AY = AQ for a يوميات row: rest-day work paid ONE dinar per "
                            "hour regardless of the rate (تحقق برمجي §7-ب asks whether this "
                            "is a contract or a dropped column). requirements.md:180 prices "
                            "a daily-wage rest hour at the plain personal rate and no "
                            "template has a flat rest variant; the engine posts "
                            "rest hours × (salary ÷ 27 ÷ 12). File rule, not an engine defect."
                        ),
                        "file_value": ay,
                        "rule": "rest_day_multiplier daily-wage = plain rate (requirements §4.4)",
                    }
                )
            continue
        if employee.get("attendance_type") != "شهري":
            continue
        ap = expected_cells.get(f"{name}:AP")
        if ap is None:
            continue
        out.append(
            {
                "person_key": name,
                "column": "AP",
                "reason": (
                    "SALARY!AP = Friday!AU = the six weekly Friday slots plus the manual "
                    "48 h Eid lump (ابو بكر: 16 + 48 = 64). The workbook marks no public "
                    "holiday, so the engine's holiday_allowance is 0. This is the "
                    "Friday-in-Eid rule of expected-delta row 2 read on the basic channel, "
                    "not an engine defect (report §[9])."
                ),
                "file_value": ap,
                "rule": "holiday_allowance = 0 (the workbook carries no PH marker; delta row 2)",
            }
        )
    return out


def _leave_ledgers(
    formula_wb: Any, value_wb: Any, employees: list[dict[str, Any]]
) -> list[dict[str, Any]]:
    """`Annual` and `SICK` ledgers rows 4..17 (↔ SALARY rows 27..40).

    These sheets carry no day grid, so `hours_by_day` is `{}`. PD-413: `hours` is the
    CACHED value of the hours-used cell (AH) read from the VALUE load — the number the
    ledger actually pays on — beside the formula strings (`hours_used`/`paid_hours`)
    kept for provenance.
    """
    by_row = {employee["source_row"] - 23: employee for employee in employees}
    ledgers: list[dict[str, Any]] = []
    for sheet_name, leave_type in (("Annual", "annual"), ("SICK", "sick")):
        sheet = formula_wb[sheet_name]
        value_sheet = value_wb[sheet_name]
        for row in range(4, 18):
            employee = by_row.get(row)
            if employee is None:
                continue
            name = employee["person_key"]
            ledgers.append(
                {
                    "person_key": name,
                    "leave_type": leave_type,
                    "source_sheet": sheet_name,
                    "source_row": row,
                    "hours": fixture_contract.as_text(
                        value_sheet.cell(row=row, column=34).value  # AH cached
                    )
                    or "0",
                    "hours_by_day": {},
                    "hours_used": fixture_contract.as_text(
                        sheet.cell(row=row, column=34).value  # AH
                    )
                    or "0",
                    "opening_balance": fixture_contract.as_text(
                        sheet.cell(row=row, column=35).value  # AI
                    ),
                    "paid_hours": fixture_contract.as_text(
                        sheet.cell(row=row, column=37).value  # AK
                    )
                    or "0",
                }
            )
    return ledgers


def _ss_pots(formula_sheet: Any, employees: list[dict[str, Any]]) -> list[dict[str, Any]]:
    pots: list[dict[str, Any]] = []
    for employee in employees:
        row = employee["source_row"]
        formula = formula_sheet.cell(row=row, column=column_index_from_string("BJ")).value
        threshold = None
        if _is_formula(formula):
            match = re.search(r">=\s*(\d+)", str(formula))
            if match:
                threshold = int(match.group(1))
        pots.append(
            {
                "person_key": employee["person_key"],
                "pot": employee["pay_rate"],
                "pot_source": "full_salary",
                "threshold_operator": "gte",
                "day_threshold": threshold,
                "enrolled": formula is not None,
            }
        )
    return pots


def _channels(formula_sheet: Any, employees: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return [
        {
            "person_key": employee["person_key"],
            "channel": formula_sheet.cell(
                row=employee["source_row"], column=column_index_from_string("BU")
            ).value,
            "column": "BU",
        }
        for employee in employees
    ]


def _report_exceptions(employees: list[dict[str, Any]]) -> list[dict[str, Any]]:
    by_row = {employee["source_row"]: employee for employee in employees}
    out: list[dict[str, Any]] = []
    for column, row, rule, delta in DELETED_CELLS:
        out.append(
            {
                "cell": f"{column}{row}",
                "person_key": by_row[row]["person_key"],
                "column": column,
                "kind": "محذوفة",
                "file_value": "0.00",
                "rule_value": rule,
                "delta": delta,
                "source": "report",
            }
        )
    for column, row, file_value, delta in MANUAL_CELLS:
        entry: dict[str, Any] = {
            "cell": f"{column}{row}",
            "person_key": by_row[row]["person_key"],
            "column": column,
            "kind": "يدوية",
            "file_value": file_value,
            "rule_value": "0.00",
            "delta": delta,
            "source": "report",
        }
        if column == "BI" and row == 40:
            # PD-430 (3): a hand-typed GROSS on a slip the run gave no lines (حسن غريب
            # المطري, zero attendance) is a `difference_positive` carrying its catalogue id.
            entry["line_type"] = "difference_positive"
            entry["note"] = "requirements.md:614 §L6 fully manual payment row"
        out.append(entry)
    for column, row in SPECIAL_THRESHOLD_CELLS:
        out.append(
            {
                "cell": f"{column}{row}",
                "person_key": by_row[row]["person_key"],
                "column": column,
                "kind": "خاصة",
                "file_value": None,
                "rule_value": None,
                "delta": None,
                "source": "report",
            }
        )
    return out


def _declared_regions(
    friday: Any, formula_sheet: Any, employees: list[dict[str, Any]]
) -> list[dict[str, Any]]:
    """`Friday` employee row r ↔ SALARY row r+1; F1..F6 = AN..AS; the Eid lump = AV.

    Plus the raw فروقات (BD) and the undocumented cash split (CA) on SALARY.
    """
    by_row = {employee["source_row"]: employee for employee in employees}
    out: list[dict[str, Any]] = []
    for row in range(26, 40):
        employee = by_row.get(row + 1)
        if employee is None:
            continue
        name = employee["person_key"]
        for column in ("AN", "AO", "AP", "AQ", "AR", "AS"):
            value = friday.cell(row=row, column=column_index_from_string(column)).value
            if value is None:
                continue
            out.append(
                {
                    "cell": f"Friday!{column}{row}",
                    "person_key": name,
                    "column": column,
                    "kind": "manual_region",
                    "file_value": fixture_contract.as_text(value),
                    "rule_value": None,
                    "delta": None,
                    "source": "declared_region",
                }
            )
        lump = friday.cell(row=row, column=column_index_from_string("AV")).value
        if lump is not None:
            out.append(
                {
                    "cell": f"Friday!AV{row}",
                    "person_key": name,
                    "column": "AV",
                    "kind": "manual_region",
                    "file_value": fixture_contract.as_text(lump),
                    "rule_value": None,
                    "delta": None,
                    "source": "declared_region",
                }
            )
    for column in ("BD", "CA"):
        index = column_index_from_string(column)
        for row in range(EMP_FIRST, EMP_LAST + 1):
            value = formula_sheet.cell(row=row, column=index).value
            if value is None:
                continue
            entry: dict[str, Any] = {
                "cell": f"{column}{row}",
                "person_key": by_row[row]["person_key"],
                "column": column,
                "kind": "manual_region",
                "file_value": fixture_contract.as_text(value),
                "rule_value": None,
                "delta": None,
                "source": "declared_region",
            }
            if column == "BD":
                # PD-430 (3): the raw فروقات region is typed by the file value's sign;
                # a zero cell is not emitted. `file_value` stays SIGNED as the file shows.
                line_type = fixture_contract.difference_line_type(value)
                if line_type is None:
                    continue
                entry["line_type"] = line_type
            out.append(entry)
    return out


def _dropped_blocks(formula_sheet: Any) -> list[dict[str, Any]]:
    dropped: list[dict[str, Any]] = []
    for row in range(41, 87):
        dropped.append(
            {
                "row": row,
                "reason": "template_row_excluded_from_employee_scan",
                "file_value": fixture_contract.as_text(
                    formula_sheet.cell(row=row, column=C_NAME).value
                ),
            }
        )
    for row in range(91, 108):  # the stale previous-month block B91:F107
        dropped.append(
            {
                "row": row,
                "reason": "stale_block_excluded",
                "file_value": fixture_contract.as_text(
                    formula_sheet.cell(row=row, column=C_NAME).value
                ),
            }
        )
    for cell in ("BP151", "BI88", "BR91", "Q940"):
        column = "".join(ch for ch in cell if ch.isalpha())
        row = int("".join(ch for ch in cell if ch.isdigit()))
        dropped.append(
            {
                "cell": cell,
                "reason": "dead_or_scratch_cell",
                "file_value": fixture_contract.as_text(
                    formula_sheet.cell(row=row, column=column_index_from_string(column)).value
                ),
            }
        )
    return dropped


def _templates() -> dict[str, Any]:
    return {
        "pay_model": {"code": "monthly", "parameters": {}},
        "shifts": {
            "code": "pattern_denominator",
            "parameters": {"S1": "256", "S2": "240"},
        },
        "daily_wage": {
            "code": "salary_div_days",
            "parameters": {"divisor_days": "27", "daily_denominator": "12"},
        },
        "ot_rule": {
            "code": "base_override",
            "parameters": {"base": "290"},
        },
        "rest_holiday": {
            "code": "weekly",
            "parameters": {"allowance": "48h_via_roster_hours_of_day"},
        },
        "holiday_allowance": {
            "code": "roster_hours_of_day",
            "parameters": {"allowance_hours": "48"},
        },
        "leave_policy": {
            "code": "full_rate",
            "parameters": {"unit_hours": "8", "cap": "at_balance"},
        },
        "ss_policy": {
            "code": "attendance_days_threshold",
            "parameters": {
                "threshold_operator": "gte",
                "day_thresholds": "16/12/8",
                "scope": "person",
                "pot_source": "full_salary",
            },
        },
    }


def extract(workbook_path: Path) -> UnitExtract:
    value_wb = openpyxl.load_workbook(workbook_path, data_only=True)
    formula_wb = openpyxl.load_workbook(workbook_path, data_only=False)
    try:
        formula_sheet = formula_wb[SHEET]
        value_sheet = value_wb[SHEET]

        dropped: list[dict[str, Any]] = []
        patterns = _roster_patterns(formula_sheet, dropped)
        employees = _employees(formula_sheet, dropped, patterns)
        expected = _expected(formula_sheet, value_sheet, employees)
        dropped.extend(_dropped_blocks(formula_sheet))

        person_map: dict[str, Any] = {
            employee["person_key"]: _person_key(
                employee["source_row"], employee["person_key"]
            )
            for employee in employees
        }

        exceptions = _report_exceptions(employees) + _declared_regions(
            formula_wb["Friday"], formula_sheet, employees
        )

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
                    "column": "AO",
                    "reason": (
                        "no PH markers exist in this workbook; the Eid block is plain rest and the "
                        "48 h Friday!AV lump is the observed holiday allowance (expected delta row 2)."
                    ),
                },
                *_accepted_differences(employees, expected),
            ],
            "input_truth_label": "internal secondary sources",
        }

        return UnitExtract(
            unit=UNIT,
            inputs={
                "roster_patterns": patterns,
                "employees": employees,
                "leave_ledgers": _leave_ledgers(formula_wb, value_wb, employees),
                "advances": [],
                "ss_pots": _ss_pots(formula_sheet, employees),
                "channels": _channels(formula_sheet, employees),
                "cycle": None,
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


NOT_IMPLEMENTED_SLICES: tuple[str, ...] = ()
