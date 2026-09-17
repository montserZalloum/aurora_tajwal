#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""`07/tadamon` — Tadamon_Salary 7 2026 (P5-T25).

Workbook: `Tadamon_Salary 7 2026.xlsx` — 36 employee rows (SALARY 27–62), the
patterns T/TT/A/BB, the `الدوام` classification sheet, the dead `البدلات` and
`Friday` sheets, `Sick`/`Annual` ledgers, the `السلف` yearly ledger and the
external-link `SITE` snapshot. Spec §6.5 (`07/tadamon`):

  * pay_model all_or_prorate (T 260 / TT 310);
  * rest/holiday: none;
  * leave: sick 50 % tier 1 (site deviation, logged); annual dropped ⇒ row 5;
  * SS `≥14` / `≥8`, manual pot;
  * typeless column ⇒ contract attendance types set by the mapping table.

The audit (`verification-scripts/07/tadamon/`) is the source of truth: this
module reuses its cell addressing (SALARY rows 4..25 patterns, 27..62
employees, grid F..AJ, `الدوام`/`Sick`/`Annual` row = SALARY − 25, `Friday`/
`البدلات` row = SALARY − 1, `السلف` row = SALARY − 24) and strips its
bug-compatibility layer. The committed `… — تقرير التحقق.txt` is the SABOTAGE
run (its [1] lists 129 deltas); every number here is read from the clean
workbook, never transcribed from that report. `inputs` come from the FORMULA
load, `expected` from the cached FORMULA cells in the VALUE load.
"""

from __future__ import annotations

import hashlib
import re
from datetime import date
from pathlib import Path
from typing import Any

import openpyxl

from fixture_contract import UnitExtract, as_text, hours_to_seconds

SCRIPT_VERSION = "P5-T25:07/tadamon:full"
UNIT = "07/tadamon"
PERIOD = "2026-07"
SHEET = "SALARY"
FRIDAY = "Friday"
ALLOWANCES = "البدلات"
SICK = "Sick"
ANNUAL = "Annual"
ADVANCES = "السلف"
DAWAM = "الدوام"
SITE = "SITE"
INPUT_TRUTH_LABEL = "template-generated grid — computation only"

DAYS = 31
DAY0 = 6
PAT_FIRST, PAT_LAST = 4, 25
EMP_FIRST, EMP_LAST = 27, 62
TOTALS_ROW = 82
TEMPLATE_LAST = 81
OFF_FRIDAY = -1
OFF_SICK = -25
OFF_ANN = -25
OFF_ADV = -24
FR_W0, FR_W5, FR_EID = 40, 45, 48

C_NUM, C_NAME, C_SALARY, C_JOB, C_TYPE = 1, 2, 3, 4, 5
C_TOTAL, C_REQ, C_BASIC, C_OT, C_EID, C_FRI, C_REST, C_CONT = 37, 38, 39, 40, 41, 42, 43, 44
C_DEPT, C_WORK, C_DTYPE = 45, 46, 47
C_BASEPAY, C_OTPAY, C_PHPAY, C_RESTPAY, C_OTSUM = 48, 49, 50, 51, 52
C_ALLOWP, C_ALLOWPERS, C_ALLOWSUM, C_DIFF = 53, 54, 55, 56
C_SICKH, C_SICKPAY, C_ANNH, C_ANNPAY, C_GROSS = 57, 58, 59, 60, 61
C_SSCBASE, C_SSC, C_ADV, C_ADVOLD, C_DED, C_DEDSUM, C_NET, C_ADVREM, C_BASE2 = 62, 63, 64, 65, 66, 67, 68, 69, 70
C_BANK, C_NAME2, C_COMPANY, C_REFNO, C_SYS, C_ATTDAYS = 74, 75, 76, 77, 78, 79
AD_JULY, AD_REMAIN = 26, 33  # Z, AG

# The typeless column AU is empty in all 36 rows; contract attendance types are
# set by this hand-reviewed mapping table (spec §6.5: "typeless column ⇒
# contract attendance types set by the mapping table").
ATTENDANCE_TYPE_MAPPING: dict[str, str] = {}
for _pattern in ("T", "TT", "A", "BB"):
    ATTENDANCE_TYPE_MAPPING[_pattern] = "شهري"

MANUAL_REGION_COLUMNS = ("AN", "BJ", "BM", "BN")

EXPECTED_COLUMNS = (
    "AM", "AN", "AO", "AP", "AQ",
    "AV", "AW", "AX", "AY", "AZ", "BA", "BC",
    "BE", "BF", "BG", "BH", "BI", "BK", "BL", "BN", "BO", "BP", "BQ", "BR",
)

COLUMN_MAP: dict[str, Any] = {
    "C": {"line_type": None, "reason": "raw contract pay rate (inputs.employees.pay_rate)"},
    "D": {"line_type": None, "reason": "job title, not money"},
    "E": {"line_type": None, "reason": "pattern code (inputs.employees.pattern_code)"},
    "AK": {"line_type": None, "reason": "total hours = SUM(F:AJ), a raw quantity not a line"},
    "AL": {"line_type": None, "reason": "required pattern hours (VLOOKUP on the pattern block)"},
    "AM": "basic",
    "AN": "overtime",
    "AO": "holiday_work",
    "AP": {"line_type": None, "reason": "Friday ratio hours (dead sheet: all zero)"},
    "AQ": "rest_day_work",
    "AR": {"line_type": None, "reason": "continuity check AM=AK, never a line"},
    "AV": "basic",
    "AW": "overtime",
    "AX": "holiday_work",
    "AY": "rest_day_work",
    "AZ": {"line_type": None, "reason": "sum of premiums AW+AY+AX"},
    "BA": "allowance_general",
    "BB": "allowance_personal",
    "BC": {"line_type": None, "reason": "sum of allowances BA+BB"},
    "BD": {"line_type": None, "reason": "signed فروقات region"},
    "BE": "leave_pay",
    "BF": "leave_pay",
    "BG": "leave_pay",
    "BH": "leave_pay",
    "BI": "gross",
    "BJ": {"line_type": None, "reason": "manual SS base (راتب الضمان), not a payslip line"},
    "BK": "ss_employee",
    "BL": "advance_repayment",
    "BM": "advance_repayment",
    "BN": "penalty",
    "BO": {"line_type": None, "reason": "sum of deductions BM+BL+BK+BN"},
    "BP": {"line_type": None, "reason": "net payslip total (no bank-net TRUNC column in this sheet)"},
    "BQ": {"line_type": None, "reason": "remaining advances, not a line"},
    "BR": {"line_type": None, "reason": "basic mirror =AV"},
    "BS": {"line_type": None, "reason": "english name"},
    "BT": {"line_type": None, "reason": "iban"},
    "BU": {"line_type": None, "reason": "swift"},
    "BV": {"line_type": None, "reason": "disbursement channel (classification)"},
    "BW": {"line_type": None, "reason": "name mirror =B"},
    "BX": {"line_type": None, "reason": "company"},
    "BY": {"line_type": None, "reason": "reference number (empty in all 36 rows)"},
    "BZ": {"line_type": None, "reason": "attendance-type mirror =AU (0 in all rows)"},
    "CA": {"line_type": None, "reason": "COUNT of attendance days (F:AJ, 31 days)"},
}


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(65536), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _is_formula(value: Any) -> bool:
    return isinstance(value, str) and value.startswith("=")


def _normalise(name: str) -> str:
    return re.sub(r"\s+", " ", name.replace("\xa0", " ")).strip()


def _person_key(row: int, name: str) -> str:
    return f"{UNIT}:{row}:{_normalise(name)}"


def _input_cell(sheet: Any, row: int, column: int, dropped: list[dict[str, Any]]) -> Any:
    cell = sheet.cell(row=row, column=column)
    if _is_formula(cell.value):
        dropped.append(
            {"cell": cell.coordinate, "reason": "formula_in_input_region", "file_value": as_text(cell.value)}
        )
        return None
    return cell.value


def _grid(sheet: Any, row: int, dropped: list[dict[str, Any]], where: str) -> dict[str, int]:
    grid: dict[str, int] = {}
    for day in range(1, DAYS + 1):
        cell = sheet.cell(row=row, column=DAY0 + day - 1)
        raw = cell.value
        if raw is None or raw == "PH":
            continue
        if _is_formula(raw):
            dropped.append(
                {"cell": cell.coordinate, "reason": "formula_in_input_region", "file_value": as_text(raw)}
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


def _rest_days(sheet: Any, row: int) -> list[int]:
    return [day for day in range(1, DAYS + 1) if sheet.cell(row=row, column=DAY0 + day - 1).value is None]


def _ph_days(sheet: Any, row: int) -> list[int]:
    return [day for day in range(1, DAYS + 1) if sheet.cell(row=row, column=DAY0 + day - 1).value == "PH"]


def _weekdays(days: list[int]) -> list[int]:
    return sorted({date(2026, 7, day).isoweekday() for day in days})


def _typical_hours(hours_by_day: dict[str, int]) -> int:
    """The pattern's per-WORK-DAY hours (its modal positive seconds cell), in hours.

    PD-413: `employees[].hours_per_day` is always this, never the pattern's monthly
    `required_hours` (which stays on `roster_patterns[].required_hours`). A pattern
    with no positive cell falls back to 8.
    """
    values = [seconds for seconds in hours_by_day.values() if seconds > 0]
    if not values:
        return 8
    return int(round(max(set(values), key=values.count) / 3600))


def _patterns(formula_ws: Any, dropped: list[dict[str, Any]]) -> list[dict[str, Any]]:
    patterns: list[dict[str, Any]] = []
    for row in range(PAT_FIRST, PAT_LAST + 1):
        label = formula_ws.cell(row=row, column=C_TYPE).value
        if label is None or label == 0 or str(label) == "0":
            dropped.append({"row": row, "reason": "empty_pattern_template_row", "file_value": as_text(label)})
            continue
        grid = _grid(formula_ws, row, dropped, f"pattern:{row}")
        patterns.append(
            {
                "pattern_code": str(label).strip(),
                "source_row": row,
                "hours_by_day": grid,
                "rest_days": _rest_days(formula_ws, row),
                "public_holidays": _ph_days(formula_ws, row),
                "required_hours": sum(grid.values()) // 3600,
            }
        )
    return patterns


def _employees(
    formula_ws: Any,
    value_ws: Any,
    patterns: list[dict[str, Any]],
    dropped: list[dict[str, Any]],
    person_map: dict[str, Any],
) -> list[dict[str, Any]]:
    pattern_hours = {
        pattern["pattern_code"]: _typical_hours(pattern["hours_by_day"])
        for pattern in patterns
    }
    employees: list[dict[str, Any]] = []
    for row in range(EMP_FIRST, EMP_LAST + 1):
        raw_name = formula_ws.cell(row=row, column=C_NAME).value
        if not isinstance(raw_name, str) or not raw_name.strip():
            dropped.append({"row": row, "reason": "empty_employee_row", "file_value": as_text(raw_name)})
            continue
        name = _normalise(raw_name)
        person_map[name] = _person_key(row, name)
        salary = _input_cell(formula_ws, row, C_SALARY, dropped)
        pattern = _input_cell(formula_ws, row, C_TYPE, dropped)
        pattern_code = (as_text(pattern) or "").strip() or None
        attendance_type = ATTENDANCE_TYPE_MAPPING.get(pattern_code or "", "شهري")
        grid = _grid(formula_ws, row, dropped, f"employee:{row}")
        pat = next((p for p in patterns if p["pattern_code"] == pattern_code), None)
        employees.append(
            {
                "person_key": name,
                "source_row": row,
                "attendance_type": attendance_type,
                "pay_rate_kind": "monthly",
                "pay_rate": as_text(salary) or "0",
                "pay_allowance": "0",
                "pattern_code": pattern_code,
                "hours_per_day": pattern_hours.get(pattern_code or "", 8),
                "rest_weekdays": _weekdays(pat["rest_days"] if pat else []),
                "worked_days": sorted(int(day) for day, seconds in grid.items() if seconds > 0),
                "hours_by_day": grid,
                "public_holidays": [],
                "channel": as_text(value_ws.cell(row=row, column=C_BANK).value),
            }
        )
    return employees


def _expected_cells(formula_ws: Any, value_ws: Any, employees: list[dict[str, Any]]) -> dict[str, str]:
    cells: dict[str, str] = {}
    for employee in employees:
        row = employee["source_row"]
        for code in EXPECTED_COLUMNS:
            column = openpyxl.utils.column_index_from_string(code)
            if not _is_formula(formula_ws.cell(row=row, column=column).value):
                continue
            value = value_ws.cell(row=row, column=column).value
            if value is None:
                continue
            cells[f"{employee['person_key']}:{code}"] = as_text(value)  # type: ignore[assignment]
    return cells


def _leave_ledgers(
    formula_wb: Any, employees: list[dict[str, Any]], dropped: list[dict[str, Any]]
) -> list[dict[str, Any]]:
    ledgers: list[dict[str, Any]] = []
    by_row = {employee["source_row"]: employee for employee in employees}
    for sheet_name, leave_type in ((SICK, "sick"), (ANNUAL, "annual")):
        if sheet_name not in formula_wb.sheetnames:
            continue
        sheet = formula_wb[sheet_name]
        for row in range(2, sheet.max_row + 1):
            raw = sheet.cell(row=row, column=2).value
            if not isinstance(raw, str) or not raw.strip():
                continue
            employee = by_row.get(row + 25)
            if employee is None:
                continue
            grid: dict[str, int] = {}
            for day in range(1, DAYS + 1):
                cell = sheet.cell(row=row, column=3 + day)
                value = cell.value
                if value is None or value == "PH":
                    continue
                if _is_formula(value):
                    dropped.append(
                        {"cell": cell.coordinate, "reason": "formula_in_input_region", "file_value": as_text(value)}
                    )
                    continue
                seconds, reason = hours_to_seconds(value)
                if reason is None:
                    grid[str(day)] = seconds  # type: ignore[assignment]
                else:
                    dropped.append({"cell": cell.coordinate, "reason": reason, "file_value": as_text(value)})
            ledgers.append(
                {
                    "person_key": employee["person_key"],
                    "leave_type": leave_type,
                    "source_sheet": sheet_name,
                    "source_row": row,
                    "hours": as_text(sum(grid.values()) / 3600) or "0",
                    "hours_by_day": grid,
                }
            )
    return ledgers


def _advances(
    formula_wb: Any, employees: list[dict[str, Any]], dropped: list[dict[str, Any]]
) -> list[dict[str, Any]]:
    if ADVANCES not in formula_wb.sheetnames:
        return []
    by_row = {employee["source_row"] - 24: employee for employee in employees}
    sheet = formula_wb[ADVANCES]
    rows: list[dict[str, Any]] = []
    for row in range(3, sheet.max_row + 1):
        employee = by_row.get(row)
        if employee is None:
            continue
        raw_name = sheet.cell(row=row, column=2).value
        amount_cell = sheet.cell(row=row, column=AD_JULY)
        if _is_formula(amount_cell.value):
            dropped.append(
                {
                    "cell": amount_cell.coordinate,
                    "reason": "formula_in_advance_amount_not_a_raw_input",
                    "file_value": as_text(amount_cell.value),
                }
            )
            amount: str | None = None
        else:
            amount = as_text(amount_cell.value)
        entry: dict[str, Any] = {
            "person_key": employee["person_key"],
            "source_row": row,
        }
        if isinstance(raw_name, str) and not _is_formula(raw_name):
            entry["voucher_name"] = as_text(raw_name)
        if amount is not None:
            entry["amount"] = amount
        remainder_cell = sheet.cell(row=row, column=AD_REMAIN)
        if not _is_formula(remainder_cell.value):
            entry["remainder"] = as_text(remainder_cell.value)
        rows.append(entry)
    return rows


def _ss_threshold(formula_ws: Any, row: int) -> int:
    formula = formula_ws.cell(row=row, column=C_SSC).value
    if isinstance(formula, str):
        match = re.search(r">=\s*(\d+)", formula)
        if match:
            return int(match.group(1))
    return 14


def _ss_pots(formula_ws: Any, value_ws: Any, employees: list[dict[str, Any]]) -> list[dict[str, Any]]:
    pots: list[dict[str, Any]] = []
    for employee in employees:
        row = employee["source_row"]
        base_cell = formula_ws.cell(row=row, column=C_SSCBASE)
        if _is_formula(base_cell.value):
            pot = None
        else:
            pot = as_text(value_ws.cell(row=row, column=C_SSCBASE).value)
        pots.append(
            {
                "person_key": employee["person_key"],
                "pot": pot or "0",
                "pot_source": "manual_ss_base",
                "threshold_operator": "gte",
                "day_threshold": _ss_threshold(formula_ws, row),
                "enrolled": True,
            }
        )
    return pots


def _channels(value_ws: Any, employees: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return [
        {
            "person_key": employee["person_key"],
            "channel": as_text(value_ws.cell(row=employee["source_row"], column=C_BANK).value),
            "column": "BV",
        }
        for employee in employees
    ]


def _declared_regions(formula_ws: Any, value_ws: Any, employees: list[dict[str, Any]]) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    for employee in employees:
        row = employee["source_row"]
        for code in MANUAL_REGION_COLUMNS:
            column = openpyxl.utils.column_index_from_string(code)
            if _is_formula(formula_ws.cell(row=row, column=column).value):
                continue
            value = value_ws.cell(row=row, column=column).value
            if value is None or value == 0:
                continue
            out.append(
                {
                    "cell": f"{code}{row}",
                    "person_key": employee["person_key"],
                    "column": code,
                    "kind": "manual_region",
                    "file_value": as_text(value),
                    "rule_value": None,
                    "delta": None,
                    "source": "declared_region",
                }
            )
    return out


def _dropped_blocks(formula_wb: Any, formula_ws: Any, value_ws: Any) -> list[dict[str, Any]]:
    dropped: list[dict[str, Any]] = []
    for row in range(EMP_LAST + 1, TEMPLATE_LAST + 1):
        dropped.append(
            {
                "row": row,
                "reason": "empty_employee_template_row_outside_totals_27_81",
                "file_value": as_text(formula_ws.cell(row=row, column=C_NAME).value),
            }
        )
    dropped.append(
        {
            "row": TOTALS_ROW,
            "reason": "totals_row_SUBTOTAL_over_filtered_range_not_a_person_cell",
            "file_value": as_text(value_ws.cell(row=TOTALS_ROW, column=C_NET).value),
        }
    )
    for row in (84, 85, 86):
        dropped.append(
            {
                "row": row,
                "reason": "channel_summary_or_integrity_check_not_payroll",
                "file_value": as_text(value_ws.cell(row=row, column=C_NET).value),
            }
        )
    dropped.append(
        {"cell": f"{ALLOWANCES}!AL", "reason": "dead_allowance_result_column_empty_in_all_rows", "file_value": None}
    )
    dropped.append(
        {"cell": f"{FRIDAY}!AN", "reason": "dead_friday_slots_empty_in_all_36_rows", "file_value": None}
    )
    dropped.append(
        {"cell": DAWAM, "reason": "classification_sheet_recomputed_by_phase_4_not_an_input", "file_value": None}
    )
    if SITE in formula_wb.sheetnames:
        dropped.append(
            {
                "cell": SITE,
                "reason": "parallel_snapshot_bound_to_an_external_whatsapp_file_contradicts_the_sheet",
                "file_value": None,
            }
        )
    return dropped


def _templates() -> dict[str, Any]:
    return {
        "pay_model": {
            "code": "all_or_prorate",
            "parameters": {
                "threshold_hours": "pattern hours (T 260 / TT 310 / A 300 / BB 210)",
                "note": "AV = IF(AK >= AL, salary, (AM + AQ) × salary ÷ AL)",
            },
        },
        "rest_proration": {"code": "none", "parameters": {"note": "Friday slots are empty in all 36 rows"}},
        "holiday_allowance": {"code": "none", "parameters": {"note": "July carries no PH"}},
        "allowance_proration": {
            "code": "none_observed",
            "parameters": {"note": "البدلات!AL is empty in all rows ⇒ Σ البدلات = 0.00"},
        },
        "ss_policy": {
            "code": "attendance_days_threshold",
            "parameters": {
                "threshold_operator": "gte",
                "day_threshold": "14 (32 rows) / 8 (rows 59-62)",
                "pot_source": "manual_ss_base (راتب الضمان)",
                "employee_rate": "0.075",
                "count_range": "F:AI excludes day 31",
            },
        },
        "leave_policy": {
            "code": "sick_half_annual_full",
            "parameters": {
                "sick_divisor": "2",
                "annual_divisor": "1",
                "denominator": "248",
                "note": "annual leave pay is computed but excluded from gross (row 5)",
            },
        },
        "advance_recovery": {
            "code": "yearly_ledger",
            "parameters": {"note": "BL = السلف!Z (July), BQ = −السلف!AG (remaining, future installments pre-scheduled)"},
        },
        "attendance_type_mapping": {
            "code": "by_pattern",
            "parameters": {
                "source": "AU is empty in all 36 rows; T/TT/A/BB mapped to شهري by hand (spec §6.5)",
            },
        },
    }


def extract(workbook_path: Path) -> UnitExtract:
    value_wb = openpyxl.load_workbook(workbook_path, data_only=True)
    formula_wb = openpyxl.load_workbook(workbook_path, data_only=False)
    try:
        formula_ws = formula_wb[SHEET]
        value_ws = value_wb[SHEET]
        dropped: list[dict[str, Any]] = []
        person_map: dict[str, Any] = {}

        patterns = _patterns(formula_ws, dropped)
        employees = _employees(formula_ws, value_ws, patterns, dropped, person_map)
        expected = _expected_cells(formula_ws, value_ws, employees)
        # Ruling 1 (T27-C4): the file's `AW = AN` — a flat, documented manual premium with
        # no rate and no engine counterpart (the engine's overtime reads `الدوام`'s
        # Over_1/Over_2, 0 on these rows). Accepted with the file's own formula (report §2).
        premium_accepted = [
            {
                "person_key": employee["person_key"],
                "column": "AW",
                "reason": (
                    "SALARY!AW = AN (a flat hand-entered premium, `AW28 = =AN28` etc.); the "
                    "engine's overtime comes from `الدوام`'s Over_1/Over_2 columns, which are "
                    "0 on these rows. File rule, not an engine defect (verification-scripts/"
                    "07/tadamon §2: «لا صلة بين الإضافي المحسوب والإضافي المدفوع»)."
                ),
                "file_value": expected[f"{employee['person_key']}:AW"],
                "rule": "AW = AN (the file's flat manual premium; the engine has no such line)",
            }
            for employee in employees
            if f"{employee['person_key']}:AW" in expected
        ]
        exceptions = _declared_regions(formula_ws, value_ws, employees)
        exceptions.sort(key=lambda entry: (entry["source"], entry["cell"]))
        dropped.extend(_dropped_blocks(formula_wb, formula_ws, value_ws))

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
                    "reason": "the SALARY formulas read shifted rows in البدلات/Sick/Annual/Friday for 112 references; the file's cached values are the expected side (report §[4])",
                    "amount": None,
                },
                {
                    "reason": "«باقي السلف» subtracts future installments (2,650 JOD more remains than shown) — the file's value is carried as expected (report §[5])",
                    "amount": "2650.00",
                },
                {
                    "reason": "SITE is an external whatsapp-linked snapshot; three employees with zero SITE hours were paid a full month (1,243.50 net) (report §[6])",
                    "amount": "1243.50",
                },
                {
                    "reason": "the sheet's company name is the client (شركة مناجم الفوسفات الأردنية) while the department says تضامن",
                    "amount": None,
                },
                *premium_accepted,
            ],
            "input_truth_label": INPUT_TRUTH_LABEL,
        }

        return UnitExtract(
            unit=UNIT,
            inputs={
                "roster_patterns": patterns,
                "employees": employees,
                "leave_ledgers": _leave_ledgers(formula_wb, employees, dropped),
                "advances": _advances(formula_wb, employees, dropped),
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


NOT_IMPLEMENTED_SLICES: tuple[str, ...] = ()
