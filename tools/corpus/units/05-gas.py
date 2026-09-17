#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""`05/gas` — the corpus unit module for `GAS_Salary_5_2026.xlsx` (spec §6.2/§6.3).

**شركة العطارات — الغاز، أيار 2026.** 17 عاملاً: 12 «شفتات» على نمطي `GAS1`
(156 ساعة) و`GAS2` (144 ساعة) بنظام «الراتب ÷ المطلوب»، و5 «يوميات» بأجر موقع ثابت
14 ديناراً ÷ 8 ساعات وإضافي مسطّح 1.00. أيام 25–30 `PH` في `M` و`GAS1` و`GAS2`
(لا في `K` غير المستعمل). The audit is
`verification-scripts/05/gas/GAS_Salary_5_2026.py`; this module reuses its addressing
(SALARY rows 4–26 patterns, 28–44 employees, grid F..AJ) and strips the
bug-compatibility layer.

Notable layout facts the audit establishes, honoured here:
  · `Friday` is DEAD — grid `F27:AW86` has no employee value; the shifts branch
    reads `Friday!AX` which has no title and no value. No declared Friday region.
  · the stale manual SS list is `SALARY!B91:F105` — EXCLUDED into `dropped`.
  · the exception ledger is the report's §[4]/§[6] table: 4 manual SS cells, 4
    deleted advance formulas, one deleted sick-hours cell, one deleted deduction-sum
    cell, and one advance voucher with no reference number.
"""

from __future__ import annotations

import hashlib
from datetime import date
from pathlib import Path
from typing import Any

import openpyxl
from openpyxl.utils import column_index_from_string, get_column_letter

import fixture_contract
from fixture_contract import UnitExtract

SCRIPT_VERSION = "P5-T24:05/gas:full"

UNIT = "05/gas"
PERIOD = "2026-05"
SHEET = "SALARY"
DAYS = 31
DAY0 = 6  # column F = day 1

PAT_FIRST, PAT_LAST = 4, 26
EMP_FIRST, EMP_LAST = 28, 44

C_NUM, C_NAME, C_RATE, C_ALLOW, C_TYPE, C_ATTEND = 1, 2, 3, 4, 5, 47
C_REF = 77  # BY = الرقم الوظيفي

PH_DAYS = (25, 26, 27, 28, 29, 30)
PH_MARKER = "PH"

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
    "BC": "bonus",
    "BD": {"line_type": None, "reason": "sum of allowances BA+BC"},
    "BE": {"line_type": None, "reason": "raw فروقات رواتب region, empty in this workbook"},
    "BF": "leave_pay",
    "BG": "leave_pay",
    "BH": "leave_pay",
    "BI": "leave_pay",
    "BJ": "gross",
    "BK": "ss_employee",
    "BL": "advance_repayment",
    "BM": "advance_repayment",
    "BN": "penalty",
    "BO": {"line_type": None, "reason": "sum of deductions BM+BL+BK+BN"},
    "BP": {"line_type": None, "reason": "pre-truncation net; the bank-net column BU is net_payable"},
    "BQ": {"line_type": None, "reason": "dead VLOOKUP(...,4,...) on a 3-column range, always 0"},
    "BU": "net_payable",
    "BW": {"line_type": None, "reason": "name mirror =B"},
    "BZ": {"line_type": None, "reason": "attendance-type mirror =AU"},
    "CA": {"line_type": None, "reason": "COUNT of attendance days"},
}

EXPECTED_COLUMNS = (
    "AM", "AN", "AO", "AP", "AQ",
    "AV", "AW", "AX", "AY", "AZ", "BA", "BD",
    "BF", "BG", "BH", "BI", "BJ", "BK", "BL", "BN", "BO", "BP", "BU",
)

# `… — تقرير التحقق.txt` §[4]/§[6]: cell, row, column, kind, file value, rule value, delta.
REPORT_EXCEPTIONS: tuple[dict[str, Any], ...] = (
    {"row": 35, "cell": "BK35", "column": "BK", "kind": "يدوية", "file_value": "21.75", "rule_value": "21.75", "delta": "0.00"},
    {"row": 36, "cell": "BK36", "column": "BK", "kind": "يدوية", "file_value": "21.75", "rule_value": "0.00", "delta": "21.75"},
    {"row": 37, "cell": "BK37", "column": "BK", "kind": "يدوية", "file_value": "21.75", "rule_value": "21.75", "delta": "0.00"},
    {"row": 43, "cell": "BK43", "column": "BK", "kind": "يدوية", "file_value": "21.75", "rule_value": "0.00", "delta": "21.75"},
    {"row": 32, "cell": "BL32", "column": "BL", "kind": "محذوفة", "file_value": "0.00", "rule_value": "50.00", "delta": "-50.00"},
    {"row": 33, "cell": "BL33", "column": "BL", "kind": "محذوفة", "file_value": "0.00", "rule_value": "50.00", "delta": "-50.00"},
    {"row": 38, "cell": "BL38", "column": "BL", "kind": "محذوفة", "file_value": "0.00", "rule_value": "50.00", "delta": "-50.00"},
    {"row": 41, "cell": "BL41", "column": "BL", "kind": "محذوفة", "file_value": "0.00", "rule_value": "50.00", "delta": "-50.00"},
    {"row": 41, "cell": "BF41", "column": "BF", "kind": "يدوية", "file_value": "0.00", "rule_value": "48.00", "delta": "-48.00"},
    {"row": 38, "cell": "BO38", "column": "BO", "kind": "محذوفة", "file_value": "0.00", "rule_value": "0.00", "delta": "0.00"},
    {"row": 39, "cell": "BL39", "column": "BL", "kind": "خاصة", "file_value": "0.00", "rule_value": "60.00", "delta": "60.00"},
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


def _iso_days(days: list[int]) -> list[str]:
    return [f"{PERIOD}-{day:02d}" for day in days]


def _grid(
    formula_sheet: Any, row: int, dropped: list[dict[str, Any]], where: str
) -> dict[str, int]:
    grid: dict[str, int] = {}
    for day in range(1, DAYS + 1):
        cell = formula_sheet.cell(row=row, column=DAY0 + day - 1)
        raw = cell.value
        if raw is None or raw == PH_MARKER:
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


def _ph_days(formula_sheet: Any, row: int) -> list[int]:
    return [
        day
        for day in range(1, DAYS + 1)
        if formula_sheet.cell(row=row, column=DAY0 + day - 1).value == PH_MARKER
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
                "public_holiday_days": _ph_days(formula_sheet, row),
            }
        )
    return patterns


def _pay_rate_kind(attendance_type: str) -> str:
    return "daily" if attendance_type == "يوميات" else "monthly"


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
                "pay_rate_kind": _pay_rate_kind(attendance_type),
                "pay_rate": fixture_contract.as_text(rate) or "0",
                "pay_allowance": fixture_contract.as_text(allowance) or "0",
                "pattern_code": str(pattern) if pattern is not None else None,
                "hours_per_day": pattern_hours.get(str(pattern), 8) if pattern is not None else 8,
                "rest_weekdays": rest_weekdays,
                "worked_days": worked,
                "hours_by_day": grid,
                "public_holidays": _iso_days(list(PH_DAYS)),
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
        # Ruling 2 (T27-C4): a DELETED advance/SS/leave formula is the file paying 0
        # (report §[2]); emit the 0 so the component is collected and the net attributes.
        for column in ("BL", "BK", "BF"):
            index = column_index_from_string(column)
            if formula_sheet.cell(row=row, column=index).value is not None:
                continue
            if value_sheet.cell(row=row, column=index).value is not None:
                continue
            cells[f"{name}:{column}"] = "0"
        # A HAND-entered money cell is a subject the file states a value for.
        for column in ("BB", "BC", "BE", "BM"):
            index = column_index_from_string(column)
            if _is_formula(formula_sheet.cell(row=row, column=index).value):
                continue
            raw_value = value_sheet.cell(row=row, column=index).value
            if raw_value is None or raw_value == 0:
                continue
            text = fixture_contract.as_text(raw_value)
            if text is not None:
                cells[f"{name}:{column}"] = text
    return cells


def _leave_ledgers(formula_wb: Any, employees: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """The `Sick` central ledger (rows 2..28), matched to an employee by name."""
    by_name = {employee["person_key"]: employee for employee in employees}
    ledgers: list[dict[str, Any]] = []
    sheet = formula_wb["Sick"]
    for row in range(2, sheet.max_row + 1):
        name = sheet.cell(row=row, column=2).value
        if not isinstance(name, str) or not name.strip():
            continue
        name = name.strip()
        if name not in by_name:
            continue
        ledgers.append(
            {
                "person_key": name,
                "leave_type": "sick",
                "source_sheet": "Sick",
                "source_row": row,
                "hours": fixture_contract.as_text(sheet.cell(row=row, column=3).value) or "0",
            }
        )
    return ledgers


def _advances(formula_wb: Any, employees: list[dict[str, Any]]) -> list[dict[str, Any]]:
    by_name = {employee["person_key"]: employee for employee in employees}
    by_ref: dict[Any, str] = {}
    for employee in employees:
        ref = employee.get("person_ref")
        if ref is not None:
            by_ref[ref] = employee["person_key"]
    sheet = formula_wb["سلف"]
    vouchers: list[dict[str, Any]] = []
    for row in range(2, sheet.max_row + 1):
        ref = sheet.cell(row=row, column=1).value
        name = sheet.cell(row=row, column=2).value
        amount = sheet.cell(row=row, column=3).value
        if ref is None and (not isinstance(name, str) or not name.strip()):
            continue
        person_key = None
        if isinstance(name, str) and name.strip() in by_name:
            person_key = name.strip()
        elif ref in by_ref:
            person_key = by_ref[ref]
        vouchers.append(
            {
                "person_key": person_key,
                "source_row": row,
                "person_ref": ref,
                "voucher_name": name if isinstance(name, str) else None,
                "amount": fixture_contract.as_text(amount) or "0",
                "remainder": fixture_contract.as_text(sheet.cell(row=row, column=4).value),
            }
        )
    return vouchers


def _ss_pots(employees: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return [
        {
            "person_key": employee["person_key"],
            "pot": employee["pay_rate"],
            "pot_source": "full_salary",
            "threshold_operator": "gt",
            "day_threshold": 8,
            "enrolled": True,
        }
        for employee in employees
    ]


def _channels(formula_sheet: Any, employees: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return [
        {
            "person_key": employee["person_key"],
            "channel": formula_sheet.cell(
                row=employee["source_row"], column=column_index_from_string("BV")
            ).value,
            "column": "BV",
        }
        for employee in employees
    ]


def _report_exceptions(employees: list[dict[str, Any]]) -> list[dict[str, Any]]:
    by_row = {employee["source_row"]: employee for employee in employees}
    out: list[dict[str, Any]] = []
    for entry in REPORT_EXCEPTIONS:
        employee = by_row[entry["row"]]
        out.append(
            {
                "cell": entry["cell"],
                "person_key": employee["person_key"],
                "column": entry["column"],
                "kind": entry["kind"],
                "file_value": entry["file_value"],
                "rule_value": entry["rule_value"],
                "delta": entry["delta"],
                "source": "report",
            }
        )
    return out


def _dropped_blocks(formula_sheet: Any) -> list[dict[str, Any]]:
    dropped: list[dict[str, Any]] = []
    for row in range(45, 88):
        dropped.append(
            {
                "row": row,
                "reason": "template_row_excluded_from_employee_scan",
                "file_value": fixture_contract.as_text(
                    formula_sheet.cell(row=row, column=C_NAME).value
                ),
            }
        )
    for row in range(91, 106):  # the stale manual SS list B91:F105
        dropped.append(
            {
                "row": row,
                "reason": "stale_ss_block_excluded",
                "file_value": fixture_contract.as_text(
                    formula_sheet.cell(row=row, column=C_NAME).value
                ),
            }
        )
    for cell in ("AZ88", "BA88", "BR92", "BP93", "Q940"):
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
        "pay_model": {
            "code": "shifts",
            "parameters": {"premium_denominator": "basic"},
        },
        "daily_wage": {
            "code": "fixed_site_rate",
            "parameters": {"rate": "14", "divisor_hours": "8"},
        },
        "overtime": {
            "code": "flat_per_hour",
            "parameters": {"rate": "1.00", "warning": "acknowledged"},
        },
        "ot_rule": {
            "code": "flat_per_hour",
            "parameters": {"rate": "1.00", "warning": "acknowledged"},
        },
        "rest_holiday": {"code": "none", "parameters": {}},
        "leave_policy": {"code": "full_day", "parameters": {"note": "full day"}},
        "ss_policy": {
            "code": "attendance_days_threshold",
            "parameters": {
                "threshold_operator": "gt",
                "day_threshold": "8",
                "pot_source": "full_salary",
                "gate": "site_config_logged",
            },
        },
        "shift_hours": {
            "code": "required_pattern_hours",
            "parameters": {"GAS1": "156", "GAS2": "144"},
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
                    "column": "AW",
                    "reason": (
                        "the shifts branch's premium denominator is the pattern's required hours "
                        "(GAS1 156 / GAS2 144), not 248; INV-16 forbids the observed inversion, so "
                        "the differential is the expected delta (row 10), computed from this fixture."
                    ),
                },
                {
                    "column": "AW",
                    "reason": "daily-wage OT is flat_per_hour 1.00 as observed (warning acknowledged)",
                },
            ],
            "input_truth_label": "internal secondary sources",
        }

        return UnitExtract(
            unit=UNIT,
            inputs={
                "roster_patterns": patterns,
                "employees": employees,
                "leave_ledgers": _leave_ledgers(formula_wb, employees),
                "advances": _advances(formula_wb, employees),
                "ss_pots": _ss_pots(employees),
                "channels": _channels(formula_sheet, employees),
                "cycle": None,
            },
            expected={"cells": expected},
            exceptions={"exceptions": _report_exceptions(employees)},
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
