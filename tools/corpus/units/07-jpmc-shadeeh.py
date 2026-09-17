#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""`07/jpmc-shadeeh` — JPMC & Shadeeh Salary_7_2026 (P5-T25).

Workbook: `JPMC & Shadeeh Salary_7_2026.xlsx` — 27 employee rows (SALARY
28–54; 18 يوميات + 9 شهري), the live pattern block M/K/M1..M5, a `الدوام`
classification sheet, a live `Friday` ratio sheet (monthly only), an empty
`Sick` ledger, the `سلف` voucher sheet, the `Roster` attendance sheet and the
`Sheet1`/`Sheet1 (2)` stale copies. Spec §6.5 (`07/jpmc-shadeeh`):

  * pay_model monthly (OT `multiplier 1.25`) + daily_wage `fixed_site_rate
    14 / 8`, OT `flat_per_hour 1.00`;
  * rest/holiday: manual Friday slots as overrides;
  * leave ÷3 (one row at denominator 240 — row 32);
  * SS `>16`, external table ⇒ person-scope;
  * patterns M 26/208, K 31/248, M1–M5.

The audit (`verification-scripts/07/jpmc-shadeeh/`) is the source of truth: this
module reuses its cell addressing (SALARY rows 4..26 patterns, 28..54 employees,
grid F..AJ = days 1..31, reference table 92..118, `الدوام` row = SALARY − 26,
`Friday` row = SALARY − 1) and strips its bug-compatibility layer.

RULES OBEYED (spec §6.3):
  * rule 1 — `inputs` come from the FORMULA load (`data_only=False`) and only
    from cells that are not formulas there; C/D/E are resolved from the raw
    reference table when they are XLOOKUP formulas.
  * rule 2 — `expected` come from the cached values of FORMULA cells in the VALUE
    load (`data_only=True`).
  * rule 3 — names are mapped once by hand (`person_map`); the reference-table
    ghost and the Roster-only misspellings are `null` with a note.
  * rule 4 — money is text. Grids are hours ≤ 2 dp → integer seconds.
  * dead blocks, template rows, the filtered totals row and scratch cells are
    EXCLUDED into `dropped`.
"""

from __future__ import annotations

import hashlib
import re
from pathlib import Path
from typing import Any

import openpyxl

import fixture_contract
from fixture_contract import UnitExtract, as_text, hours_to_seconds

SCRIPT_VERSION = "P5-T25:07/jpmc-shadeeh:full"
UNIT = "07/jpmc-shadeeh"
PERIOD = "2026-07"
SHEET = "SALARY"
DAWAM = "الدوام"
FRIDAY = "Friday"
SICK = "Sick"
ADVANCES = "سلف"
ROSTER = "Roster"
LEGACY = ("Sheet1", "Sheet1 (2)")
INPUT_TRUTH_LABEL = "no source evidence — computation only"

DAYS = 31
DAY0 = 6  # column F = day 1
PAT_FIRST, PAT_LAST = 4, 26
EMP_FIRST, EMP_LAST = 28, 54
REF_FIRST, REF_LAST = 92, 118
TOTALS_ROW = 88
TEMPLATE_LAST = 87
FRIDAY_ROW_OFF = -1
FR_W0, FR_W5, FR_EID = 40, 45, 48  # AN..AS = F1..F6, AV = Eid lump

C_NUM, C_NAME, C_SALARY, C_ALLOW, C_TYPE = 1, 2, 3, 4, 5
C_TOTAL, C_REQ, C_BASIC, C_OT, C_EID, C_FRI, C_REST, C_CONT = 37, 38, 39, 40, 41, 42, 43, 44
C_DTYPE = 47
C_BASEPAY, C_OTPAY, C_PHPAY, C_RESTPAY, C_OTSUM = 48, 49, 50, 51, 52
C_ALLOWP, C_ALLOWPERS, C_BONUS, C_ALLOWSUM, C_DIFF = 53, 54, 55, 56, 57
C_SICKH, C_SICKPAY, C_ANNH, C_ANNPAY, C_GROSS = 58, 59, 60, 61, 62
C_SSC, C_ADV, C_ADVOLD, C_DED, C_DEDSUM, C_NET, C_ADVREM = 63, 64, 65, 66, 67, 68, 69
C_NETBANK, C_BANK, C_NAME2, C_COMPANY, C_REFNO, C_SYS, C_ATTDAYS = 73, 74, 75, 76, 77, 78, 79

# Manual (formula-less by construction) input columns the report lists.
MANUAL_REGION_COLUMNS = ("BB", "BC", "BE", "BH", "BM", "BQ")

# Computed cells whose cached value may land in `expected` (spec §6.3 rule 2).
EXPECTED_COLUMNS = (
    "AM", "AN", "AO", "AP", "AQ",
    "AV", "AW", "AX", "AY", "AZ", "BA", "BD",
    "BF", "BG", "BI", "BJ", "BK", "BL", "BN", "BO", "BP", "BU",
)

COLUMN_MAP: dict[str, Any] = {
    "C": {"line_type": None, "reason": "raw contract pay rate (reference-table XLOOKUP source)"},
    "D": {"line_type": None, "reason": "raw allowance input (reference-table XLOOKUP source)"},
    "E": {"line_type": None, "reason": "pattern code (reference-table XLOOKUP source)"},
    "AK": {"line_type": None, "reason": "total hours = SUM(F:AJ), a raw quantity not a line"},
    "AL": {"line_type": None, "reason": "required pattern hours (VLOOKUP on the pattern block)"},
    "AM": "basic",
    "AN": "overtime",
    "AO": "holiday_work",
    "AP": {"line_type": None, "reason": "Friday/rest ratio hours, folded into the monthly basic AV"},
    "AQ": "rest_day_work",
    "AR": {"line_type": None, "reason": "continuity check AM+AN+AQ+AO=AK, never a line"},
    "AV": "basic",
    "AW": "overtime",
    "AX": "holiday_work",
    "AY": "rest_day_work",
    "AZ": {"line_type": None, "reason": "sum of premiums AW+AY+AX"},
    "BA": "allowance_general",
    "BB": "allowance_personal",
    "BC": "bonus",
    "BD": {"line_type": None, "reason": "sum of allowances BA+BB+BC"},
    "BE": {"line_type": None, "reason": "signed فروقات region, sign varies per row"},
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
    "BQ": {"line_type": None, "reason": "remaining advances, not a line"},
    "BU": "net_payable",
    "BV": {"line_type": None, "reason": "disbursement channel (classification)"},
    "BW": {"line_type": None, "reason": "name mirror =B"},
    "BZ": {"line_type": None, "reason": "attendance-type mirror =AU"},
    "CA": {"line_type": None, "reason": "COUNT of attendance days"},
}

# The report's §[3] exception table, cell by cell: (row, column, kind,
# file_value, rule_value, delta). Money/rules are text; a null is a documented
# non-money classification override. Transcribed from
# `… — تقرير التحقق.txt` §[3] (37 entries).
REPORT_EXCEPTIONS: tuple[tuple[int, str, str, str | None, str | None, str | None], ...] = (
    (29, "AN", "محذوفة", "0", "78", "-78"),
    (29, "BL", "يدوية", "50", "0", "50"),
    (29, "E", "يدوية", "M", "M5", None),
    (30, "BL", "يدوية", "50", "0", "50"),
    (31, "AV", "خاصة", "627.27", "434.00", "193.27"),
    (31, "AW", "محذوفة", "0", "97.00", "-97.00"),
    (32, "BI", "خاصة", "29.00", "28.06", "0.94"),
    (32, "BL", "يدوية", "175", "0", "175"),
    (33, "BL", "يدوية", "100", "0", "100"),
    (34, "AN", "محذوفة", "0", "60", "-60"),
    (34, "BK", "محذوفة", "0", "45", "-45"),
    (34, "E", "يدوية", "M3", "M2", None),
    (35, "AN", "محذوفة", "0", "81", "-81"),
    (35, "E", "يدوية", "M4", "M3", None),
    (36, "AN", "محذوفة", "0", "81", "-81"),
    (36, "E", "يدوية", "M5", "M4", None),
    (37, "AN", "محذوفة", "0", "40.5", "-40.5"),
    (37, "BK", "محذوفة", "0", "45", "-45"),
    (37, "E", "يدوية", "M2", "M4", None),
    (39, "BK", "محذوفة", "0", "21.75", "-21.75"),
    (40, "BK", "محذوفة", "0", "21.75", "-21.75"),
    (41, "E", "يدوية", "M1", "M", None),
    (42, "BL", "يدوية", "70", "0", "70"),
    (43, "BK", "محذوفة", "0", "21.75", "-21.75"),
    (45, "BK", "محذوفة", "0", "21.75", "-21.75"),
    (46, "BK", "محذوفة", "0", "21.75", "-21.75"),
    (47, "AN", "محذوفة", "0", "3", "-3"),
    (48, "AN", "يدوية", "27", "6", "21"),
    (48, "AQ", "يدوية", "0", "27", "-27"),
    (49, "BK", "محذوفة", "0", "21.75", "-21.75"),
    (50, "BK", "محذوفة", "0", "21.75", "-21.75"),
    (51, "BK", "محذوفة", "0", "21.75", "-21.75"),
    (52, "BK", "محذوفة", "0", "21.75", "-21.75"),
    (53, "BL", "يدوية", "50", "0", "50"),
    (54, "AN", "محذوفة", "0", "42", "-42"),
    (54, "BK", "يدوية", "45", "0", "45"),
    (54, "E", "يدوية", "M3", "M7", None),
)

# Ghosts the report names: the reference-table-only name and the Roster-only
# misspellings. Hand-reviewed (spec §6.3 rule 3): null with a note.
GHOST_NAMES = {
    "عمر عبدالله مرضي الرواد": "reference table 92–118 only; no SALARY employee row (report §[5])",
    "بشار ساسر الجيزاوي": "Roster-only misspelling; no SALARY row (report §[6])",
    "صالح لملو صالح": "Roster-only misspelling of SALARY صالح لملوم صالح (report §[6])",
    "عطيه جمعه عبد الواجد": "Roster-only misspelling; no SALARY row (report §[6])",
    "عماد محمد جمعه محمد": "Roster-only misspelling; no SALARY row (report §[6])",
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
    """A raw-input cell: assert it is NOT a formula in the formula load (rule 1)."""
    cell = sheet.cell(row=row, column=column)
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


def _grid(sheet: Any, row: int, dropped: list[dict[str, Any]], where: str) -> dict[str, int]:
    grid: dict[str, int] = {}
    for day in range(1, DAYS + 1):
        cell = sheet.cell(row=row, column=DAY0 + day - 1)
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


def _rest_days(sheet: Any, row: int) -> list[int]:
    return [day for day in range(1, DAYS + 1) if sheet.cell(row=row, column=DAY0 + day - 1).value is None]


def _ph_days(sheet: Any, row: int) -> list[int]:
    return [day for day in range(1, DAYS + 1) if sheet.cell(row=row, column=DAY0 + day - 1).value == "PH"]


def _weekdays(days: list[int]) -> list[int]:
    from datetime import date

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
            dropped.append(
                {"row": row, "reason": "empty_pattern_template_row", "file_value": as_text(label)}
            )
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


def _reference_table(value_ws: Any) -> dict[str, dict[str, Any]]:
    table: dict[str, dict[str, Any]] = {}
    for row in range(REF_FIRST, REF_LAST + 1):
        raw = value_ws.cell(row=row, column=C_NAME).value
        if not isinstance(raw, str) or not raw.strip():
            continue
        table.setdefault(
            _normalise(raw),
            {
                "row": row,
                "salary": value_ws.cell(row=row, column=C_SALARY).value,
                "allow": value_ws.cell(row=row, column=C_ALLOW).value,
                "pattern": value_ws.cell(row=row, column=C_TYPE).value,
                "ssc": value_ws.cell(row=row, column=6).value,
                "channel": value_ws.cell(row=row, column=10).value,
            },
        )
    return table


def _resolve(
    formula_ws: Any,
    value_ws: Any,
    row: int,
    column: int,
    ref: dict[str, Any] | None,
    key: str,
    default: Any,
    dropped: list[dict[str, Any]],
) -> Any:
    """Rule 1: a raw cell when formula-less, else the raw reference-table cell."""
    cell = formula_ws.cell(row=row, column=column)
    if not _is_formula(cell.value):
        return _input_cell(formula_ws, row, column, dropped)
    if ref is None:
        return default
    resolved = ref.get(key)
    return default if resolved is None else resolved


def _employees(
    formula_ws: Any,
    value_ws: Any,
    refmap: dict[str, dict[str, Any]],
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
        ref = refmap.get(name)
        person_map[name] = _person_key(row, name)

        salary = _resolve(formula_ws, value_ws, row, C_SALARY, ref, "salary", 0, dropped)
        allow = _resolve(formula_ws, value_ws, row, C_ALLOW, ref, "allow", 0, dropped)
        pattern = _resolve(formula_ws, value_ws, row, C_TYPE, ref, "pattern", None, dropped)
        attendance_raw = _input_cell(formula_ws, row, C_DTYPE, dropped)
        attendance_type = as_text(attendance_raw) or "شهري"
        if attendance_type not in {"شهري", "شفتات", "يوميات", "مقطوع"}:
            dropped.append(
                {
                    "cell": f"AU{row}",
                    "reason": "unknown_attendance_type",
                    "file_value": as_text(attendance_raw),
                }
            )
            attendance_type = "شهري"
        grid = _grid(formula_ws, row, dropped, f"employee:{row}")
        pattern_code = (as_text(pattern) or "").strip() or None
        pat = next((p for p in patterns if p["pattern_code"] == pattern_code), None)
        pat_off = pat["rest_days"] if pat else []
        employees.append(
            {
                "person_key": name,
                "source_row": row,
                "attendance_type": attendance_type,
                "pay_rate_kind": "monthly" if attendance_type == "شهري" else "daily",
                "pay_rate": as_text(salary) or "0",
                "pay_allowance": as_text(allow) or "0",
                "pattern_code": pattern_code,
                "hours_per_day": pattern_hours.get(pattern_code or "", 8),
                "rest_weekdays": _weekdays(pat_off),
                "worked_days": sorted(int(day) for day, seconds in grid.items() if seconds > 0),
                "hours_by_day": grid,
                "public_holidays": [],
                "reference_no": as_text(formula_ws.cell(row=row, column=C_REFNO).value),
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
        # Ruling 2 (T27-C4): a DELETED formula in a computed money/hour column is the
        # file paying 0 (report §[3]'s «محذوفة» rows: the OT link and the SS formula).
        # Emit the file's 0 so the component is collected and the net attributes (PD-408).
        for code in ("AN", "AW", "BK", "AO", "AQ", "AX", "AY"):
            column = openpyxl.utils.column_index_from_string(code)
            if formula_ws.cell(row=row, column=column).value is not None:
                continue
            if value_ws.cell(row=row, column=column).value is not None:
                continue
            cells[f"{employee['person_key']}:{code}"] = "0"
        # A HAND-entered advance cell (the report §[3] BL entries) is a corpus subject the
        # file states a value for — collect the component so the net attributes (PD-408).
        for code in ("BL", "BM", "BB", "BC", "BE", "BQ"):
            column = openpyxl.utils.column_index_from_string(code)
            if _is_formula(formula_ws.cell(row=row, column=column).value):
                continue
            value = value_ws.cell(row=row, column=column).value
            if value is None or value == 0:
                continue
            cells[f"{employee['person_key']}:{code}"] = as_text(value)  # type: ignore[assignment]
    return cells


def _accepted_differences(
    formula_ws: Any, employees: list[dict[str, Any]], expected_cells: dict[str, str]
) -> list[dict[str, Any]]:
    """Ruling 1 (T27-C4): the file rules the analysis names, stated for a reviewer.

    · row 31 (احمد غنيمه) `AV31 = (20/11) × AK31` — a hand-written personal agreement of
      20 JOD per 11-hour day (AK31 = 345 h) against the daily rule `(AM/8) × 14`.
    · a monthly row's `AV = (C/248) × (AM + AP)`, where `AP` is the hand Friday ratio
      (`Friday!AU`); spec §2.5 prices the rest entitlement with the weighted gap model.
    """
    out: list[dict[str, Any]] = []
    bk_column = openpyxl.utils.column_index_from_string("BK")
    for employee in employees:
        name = employee["person_key"]
        row = employee["source_row"]
        # The site's SS formula `BK = IF(COUNT(F:AJ)>16, C×7.5%, 0)` was DELETED on nine
        # rows (report §[3] «محذوفة»): the file pays no SS there. The engine prices the
        # full salary × 7.5 % (jpmc has no row-3 expected delta), so the cell is accepted
        # with the file's own formula stated. The net attributes through BK.
        if formula_ws.cell(row=row, column=bk_column).value is None:
            out.append(
                {
                    "person_key": name,
                    "column": "BK",
                    "reason": (
                        "SALARY!BK's SS formula =(IF(COUNT(F:AJ)>16, C×7.5%, 0)) was deleted "
                        "by hand on this row (report §[3] «محذوفة»): the file deducts no SS. "
                        "The engine prices full salary × 7.5 %; the difference is the "
                        "deleted-row rule, not an engine defect."
                    ),
                    "file_value": "0",
                    "rule": "file deleted the SS formula on the row (pays no SS)",
                }
            )
        if row == 31:
            out.append(
                {
                    "person_key": name,
                    "column": "AM",
                    "reason": (
                        "SALARY!AV31 = =(20/11)*AK31 with AK31 = SUM(F31:AJ31) = 345, a "
                        "hand-written personal agreement of 20 JOD per 11-hour day "
                        "(627.2727 JOD); the spec daily rule is (AM/8) × 14 = 248/8 × 14 = "
                        "434.00, so the applied override converts money→hours at 14/8 and "
                        "the basic line reads 358.44 h against the file's 248. File rule, "
                        "not an engine defect (report §[5])."
                    ),
                    "file_value": expected_cells.get(f"{name}:AM"),
                    "rule": "(AM ÷ 8) × 14 (the site's daily rate) — the file's hand 20/11 per hour",
                }
            )
            out.append(
                {
                    "person_key": name,
                    "column": "BU",
                    "reason": (
                        "net of the same hand formula: the file's SALARY!BU31 = "
                        "TRUNC(BJ31 − BO31, 2) = 605.52 (AV31 627.2727 + AW31 97.00 − SS "
                        "21.75); the engine's settlement reads the un-overridden daily rule. "
                        "File rule, not an engine defect (report §[5])."
                    ),
                    "file_value": expected_cells.get(f"{name}:BU"),
                    "rule": "TRUNC(BJ − BO, 2) over the hand AV31",
                }
            )
            continue
        if employee["attendance_type"] != "شهري":
            continue
        ap = expected_cells.get(f"{name}:AP")
        av = expected_cells.get(f"{name}:AV")
        if ap is None or av is None:
            continue
        out.append(
            {
                "person_key": name,
                "column": "AV",
                "reason": (
                    "SALARY!AV = (C ÷ 248) × (AM + AP), where AP = Friday!AU is the hand "
                    "weekly Friday ratio; spec §2.5 prices the rest entitlement with the "
                    "weighted gap model Σworked ÷ Σavailable, so the monthly basic differs "
                    "on the rows whose hand Friday sheet departs from the pattern. File "
                    "rule, not an engine defect (report §[5])."
                ),
                "file_value": av,
                "rule": "spec §2.5 weighted gap model (Σworked ÷ Σavailable), not the hand Friday!AU ratio",
            }
        )
    return out


def _leave_ledgers(formula_ws: Any, employees: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Sick ledger (empty in July) plus the manual annual-hours column BH."""
    ledgers: list[dict[str, Any]] = []
    for employee in employees:
        row = employee["source_row"]
        if _is_formula(formula_ws.cell(row=row, column=C_ANNH).value):
            continue
        hours = formula_ws.cell(row=row, column=C_ANNH).value
        if hours is None or hours == 0:
            continue
        ledgers.append(
            {
                "person_key": employee["person_key"],
                "leave_type": "annual",
                "source_sheet": SHEET,
                "source_row": row,
                "hours": as_text(hours),
            }
        )
    return ledgers


def _sick_ledgers(formula_wb: Any, employees: list[dict[str, Any]]) -> list[dict[str, Any]]:
    if SICK not in formula_wb.sheetnames:
        return []
    by_name = {employee["person_key"]: employee for employee in employees}
    sheet = formula_wb[SICK]
    ledgers: list[dict[str, Any]] = []
    for row in range(2, sheet.max_row + 1):
        raw = sheet.cell(row=row, column=2).value
        hours = sheet.cell(row=row, column=3).value
        if not isinstance(raw, str) or not raw.strip():
            continue
        name = _normalise(raw)
        if name not in by_name:
            continue
        ledgers.append(
            {
                "person_key": name,
                "leave_type": "sick",
                "source_sheet": SICK,
                "source_row": row,
                "hours": as_text(hours) or "0",
            }
        )
    return ledgers


def _advances(formula_wb: Any, employees: list[dict[str, Any]]) -> list[dict[str, Any]]:
    by_name = {employee["person_key"]: employee for employee in employees}
    by_ref: dict[str, str] = {}
    for employee in employees:
        ref = employee.get("reference_no")
        if ref:
            try:
                by_ref[str(int(float(ref)))] = employee["person_key"]
            except (TypeError, ValueError):
                continue
    if ADVANCES not in formula_wb.sheetnames:
        return []
    sheet = formula_wb[ADVANCES]
    vouchers: list[dict[str, Any]] = []
    for row in range(2, sheet.max_row + 1):
        ref = sheet.cell(row=row, column=1).value
        raw_name = sheet.cell(row=row, column=2).value
        amount = sheet.cell(row=row, column=3).value
        if ref is None and (not isinstance(raw_name, str) or not raw_name.strip()):
            continue
        person_key: str | None = None
        if isinstance(raw_name, str) and _normalise(raw_name) in by_name:
            person_key = by_name[_normalise(raw_name)]
        elif ref is not None and str(ref) in by_ref:
            person_key = by_ref[str(ref)]
        if person_key is None:
            continue
        vouchers.append(
            {
                "person_key": person_key,
                "reference_no": as_text(ref),
                "voucher_name": as_text(raw_name) if isinstance(raw_name, str) else None,
                "amount": as_text(amount) or "0",
                "remainder": as_text(sheet.cell(row=row, column=4).value),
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
            "day_threshold": 16,
            "enrolled": True,
        }
        for employee in employees
    ]


def _channels(value_ws: Any, employees: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return [
        {
            "person_key": employee["person_key"],
            "channel": as_text(value_ws.cell(row=employee["source_row"], column=C_BANK).value),
            "column": "BV",
        }
        for employee in employees
    ]


def _report_exceptions(employees: list[dict[str, Any]]) -> list[dict[str, Any]]:
    by_row = {employee["source_row"]: employee for employee in employees}
    out: list[dict[str, Any]] = []
    for row, column, kind, file_value, rule_value, delta in REPORT_EXCEPTIONS:
        employee = by_row[row]
        out.append(
            {
                "cell": f"{column}{row}",
                "person_key": employee["person_key"],
                "column": column,
                "kind": kind,
                "file_value": file_value,
                "rule_value": rule_value,
                "delta": delta,
                "source": "report",
            }
        )
    return out


def _declared_regions(
    formula_ws: Any,
    value_ws: Any,
    friday_formula_ws: Any,
    friday_value_ws: Any,
    employees: list[dict[str, Any]],
) -> list[dict[str, Any]]:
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
        fr_row = row + FRIDAY_ROW_OFF
        for slot in list(range(FR_W0, FR_W5 + 1)) + [FR_EID]:
            if _is_formula(friday_formula_ws.cell(row=fr_row, column=slot).value):
                continue
            value = friday_value_ws.cell(row=fr_row, column=slot).value
            if value is None or value == 0:
                continue
            code = openpyxl.utils.get_column_letter(slot)
            out.append(
                {
                    "cell": f"Friday!{code}{fr_row}",
                    "person_key": employee["person_key"],
                    "column": f"Friday.{code}",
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
                "reason": "empty_employee_template_row_outside_totals_28_87",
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
    for row in (89, 90, 91):
        dropped.append(
            {
                "row": row,
                "reason": "channel_summary_SUMIF_not_payroll",
                "file_value": as_text(value_ws.cell(row=row, column=C_NET).value),
            }
        )
    for sheet_name in LEGACY:
        if sheet_name not in formula_wb.sheetnames:
            continue
        legacy = value_ws.parent[sheet_name]
        dropped.append(
            {
                "cell": sheet_name,
                "reason": "stale_parallel_copy_same_month_pasted_values_not_read_by_any_formula",
                "file_value": as_text(legacy.cell(row=55, column=2).value),
            }
        )
    dropped.append(
        {
            "cell": DAWAM,
            "reason": "classification_sheet_recomputed_by_phase_4_not_an_input",
            "file_value": None,
        }
    )
    if ROSTER in formula_wb.sheetnames:
        dropped.append(
            {
                "cell": ROSTER,
                "reason": "attendance-mismatch_reference_sheet_not_a_payroll_input",
                "file_value": None,
            }
        )
    return dropped


def _templates() -> dict[str, Any]:
    return {
        "pay_model": {
            "code": "monthly;daily_wage",
            "parameters": {
                "monthly": {"nominal_day_hours": "8", "denominator": "248", "ot_rule": "multiplier 1.25"},
                "daily_wage": {
                    "rate_source": "fixed_site_rate",
                    "site_rate": "14",
                    "day_divisor": "8",
                    "ot_rule": "flat_per_hour 1.00",
                },
            },
        },
        "rest_proration": {
            "code": "weekly",
            "parameters": {
                "slots": "F1..F6 manual overrides",
                "note": "Friday ratio is active for monthly rows only (اليومي ما إله جمعة)",
            },
        },
        "holiday_allowance": {"code": "none", "parameters": {"note": "July carries no PH"}},
        "allowance_proration": {
            "code": "pattern_days_denominator",
            "parameters": {"denominator": "pattern required days", "rounding_dp": "2"},
        },
        "ss_policy": {
            "code": "attendance_days_threshold",
            "parameters": {
                "threshold_operator": "gt",
                "day_threshold": "16",
                "pot_source": "full_salary",
                "employee_rate": "0.075",
                "external_table": "reference table F92:F118 is the governing list (report §[4])",
            },
        },
        "leave_policy": {
            "code": "divide_three",
            "parameters": {"note": "÷3 identity; row 32 BI divides by 240 (override)"},
        },
        "advance_recovery": {
            "code": "same_month",
            "parameters": {"note": "BL VLOOKUP by الرقم الوظيفي; six cells hand-written (report §[3])"},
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
        refmap = _reference_table(value_ws)
        employees = _employees(formula_ws, value_ws, refmap, patterns, dropped, person_map)

        # Hand-reviewed ghost rows (spec §6.3 rule 3): null with a note.
        for name, note in GHOST_NAMES.items():
            person_map.setdefault(_normalise(name), {"person_key": None, "note": note})

        expected = _expected_cells(formula_ws, value_ws, employees)
        exceptions = _report_exceptions(employees)
        exceptions += _declared_regions(
            formula_ws, value_ws, formula_wb[FRIDAY], value_wb[FRIDAY], employees
        )
        exceptions.sort(key=lambda entry: (entry["source"], entry["cell"]))
        accepted = _accepted_differences(formula_ws, employees, expected)
        dropped.extend(_dropped_blocks(formula_wb, formula_ws, value_ws))

        profile: dict[str, Any] = {
            "unit": UNIT,
            "period": PERIOD,
            "legal_entity_code": f"CORPUS-{UNIT}",
            "ot_authorization_gate_from": "2026-08-01",
            "templates": _templates(),
            "column_map": COLUMN_MAP,
            "person_map": person_map,
            "accepted_differences": accepted,
            "input_truth_label": INPUT_TRUTH_LABEL,
        }

        return UnitExtract(
            unit=UNIT,
            inputs={
                "roster_patterns": patterns,
                "employees": employees,
                "leave_ledgers": _leave_ledgers(formula_ws, employees)
                + _sick_ledgers(formula_wb, employees),
                "advances": _advances(formula_wb, employees),
                "ss_pots": _ss_pots(employees),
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
