#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""`07/phosphate` — Phosphate_Salary_7_2026 (P5-T25).

Workbook: `Phosphate_Salary_7_2026.xlsx` — 40 employee rows (SALARY 27–66; 32
شفتات + 7 يوميات + 1 شهري), 13 patterns (A1–A4, B1–B4, M, T, MM, KK, F), the
`الدوام` classification sheet, the dead `البدلات` allowance sheet, the live
`Friday` ratio (monthly only), `Annual`/`Sick` ledgers and the `السلف` yearly
advance ledger. Spec §6.5 (`07/phosphate`):

  * pay_model shifts (168–204); daily ≡ shifts; 1 monthly;
  * rest/holiday: monthly only; leave full rate ÷240 in the file ⇒ row 6;
  * SS `≥8` on full salary; zero-vs-blank G4;
  * A/B patterns, T 324, KK 264.

The audit (`verification-scripts/07/phosphate/`) is the source of truth: this
module reuses its cell addressing (SALARY rows 4..25 patterns, 27..66
employees, grid F..AJ, `الدوام` row = SALARY − 25, `Friday`/`البدلات` row =
SALARY − 1, `Sick`/`Annual` row = SALARY − 25, `السلف` row = SALARY − 24) and
strips its bug-compatibility layer. `inputs` come from the FORMULA load,
`expected` from the cached FORMULA cells in the VALUE load.
"""

from __future__ import annotations

import hashlib
import re
from datetime import date
from pathlib import Path
from decimal import Decimal
from typing import Any

import openpyxl

from fixture_contract import UnitExtract, as_text, hours_to_seconds

SCRIPT_VERSION = "P5-T25:07/phosphate:full"
UNIT = "07/phosphate"
PERIOD = "2026-07"
SHEET = "SALARY"
FRIDAY = "Friday"
ALLOWANCES = "البدلات"
SICK = "Sick"
ANNUAL = "Annual"
ADVANCES = "السلف"
DAWAM = "الدوام"
ROSTER = "Roster"
STALE_COPIES = ("نقدي", "بنك")
INPUT_TRUTH_LABEL = "machine-backed 99.6 %"

DAYS = 31
DAY0 = 6
PAT_FIRST, PAT_LAST = 4, 25
EMP_FIRST, EMP_LAST = 27, 66
TOTALS_ROW = 86
TEMPLATE_LAST = 85
OFF_FRIDAY = -1
OFF_ALLOW = -1
OFF_SICK = -25
OFF_ANN = -25
OFF_ADV = -24
FR_W0, FR_W5, FR_EID = 40, 45, 48

C_NUM, C_NAME, C_SALARY, C_JOB, C_TYPE = 1, 2, 3, 4, 5
C_TOTAL, C_REQ, C_BASIC, C_OT, C_EID, C_FRI, C_REST, C_CONT = 37, 38, 39, 40, 41, 42, 43, 44
C_DEPT, C_WORK, C_DTYPE = 45, 46, 47
C_BASEPAY, C_OTPAY, C_PHPAY, C_RESTPAY, C_OTSUM = 48, 49, 50, 51, 52
C_ALLOWP, C_ALLOWPERS, C_ALLOWSUM, C_DIFF = 53, 54, 55, 56
C_SICKH, C_SICKPAY, C_ANNH, C_ANNPAY = 57, 58, 59, 60
C_GROSS, C_SSC, C_ADV, C_ADVOLD, C_DED, C_DEDSUM, C_NET, C_ADVREM, C_NETBANK = 61, 62, 63, 64, 65, 66, 67, 68, 69
C_BANK, C_NAME2, C_COMPANY, C_REFNO, C_SYS, C_ATTDAYS = 73, 74, 75, 76, 77, 78
LV_SUM, LV_BAL, LV_TAKEN = 35, 37, 38  # AI, AK, AL
AD_JULY, AD_REMAIN = 26, 33            # Z, AG

MANUAL_REGION_COLUMNS = ("BB", "BM")

# PD-431: مجدي صبح's file defect — `COUNT()` counts his 31 typed zeros as attendance
# days and deducts SS from a person with 0 hours. The spec (G4 / INV-7) says the system
# must NOT reproduce the number, so the cells it produces are accepted differences —
# never a (d) that would demand the defect be re-implemented.
MAGDY_DEFECT_NAME = "مجدي محمد محمد السيد صبح"
MAGDY_DEFECT_COLUMNS = ("BJ", "BN", "BO", "BQ")
MAGDY_DEFECT_REASON = (
    "SALARY!BJ = IF(COUNT(F:AI) ≥ 8, C × 7.5 %, 0): COUNT() counts the 31 typed zeros as "
    "attendance days and deducts SS from a person with 0 hours; the engine's INV-7 counts "
    "a typed zero-hour day only when classification says work (spec §2 G4, spec.md:539; "
    "تحقق برمجي §1) — file defect, never reproduced"
)

EXPECTED_COLUMNS = (
    "AM", "AN", "AO", "AP", "AQ",
    "AV", "AW", "AX", "AY", "AZ", "BA", "BC",
    "BE", "BF", "BG", "BH", "BI", "BJ", "BK", "BM", "BN", "BO", "BQ",
)

COLUMN_MAP: dict[str, Any] = {
    "C": {"line_type": None, "reason": "raw contract pay rate (inputs.employees.pay_rate)"},
    "D": {"line_type": None, "reason": "pattern description, not money"},
    "E": {"line_type": None, "reason": "pattern code (inputs.employees.pattern_code)"},
    "AK": {"line_type": None, "reason": "total hours = SUM(F:AJ), a raw quantity not a line"},
    "AL": {"line_type": None, "reason": "required pattern hours (VLOOKUP on the pattern block)"},
    "AM": "basic",
    "AN": "overtime",
    "AO": "holiday_work",
    "AP": {"line_type": None, "reason": "Friday ratio hours, folded into the monthly basic AV"},
    "AQ": "rest_day_work",
    "AR": {"line_type": None, "reason": "continuity check AM+AN+AQ+AO=AK, never a line"},
    "AV": "basic",
    "AW": "overtime",
    "AX": "holiday_work",
    "AY": "rest_day_work",
    "AZ": {"line_type": None, "reason": "sum of premiums AW+AY+AX"},
    "BA": "allowance_general",
    "BB": "allowance_personal",
    "BC": {"line_type": None, "reason": "sum of allowances BA+BB"},
    "BD": {"line_type": None, "reason": "signed فروقات region, sign varies per row"},
    "BE": "leave_pay",
    "BF": "leave_pay",
    "BG": "leave_pay",
    "BH": "leave_pay",
    "BI": "gross",
    "BJ": "ss_employee",
    "BK": "advance_repayment",
    "BL": {"line_type": None, "reason": "old advances (manual)"},
    "BM": "penalty",
    "BN": {"line_type": None, "reason": "sum of deductions BM+BK+BJ+BL"},
    "BO": {"line_type": None, "reason": "pre-truncation net; the bank-net column BQ is net_payable"},
    "BP": {"line_type": None, "reason": "remaining advances, not a line"},
    "BQ": "net_payable",
    "BR": {"line_type": None, "reason": "english name"},
    "BS": {"line_type": None, "reason": "iban"},
    "BT": {"line_type": None, "reason": "swift"},
    "BU": {"line_type": None, "reason": "disbursement channel (classification)"},
    "BV": {"line_type": None, "reason": "name mirror =B"},
    "BW": {"line_type": None, "reason": "company"},
    "BX": {"line_type": None, "reason": "reference number (empty in all 40 rows)"},
    "BY": {"line_type": None, "reason": "attendance-type mirror =AU"},
    "BZ": {"line_type": None, "reason": "COUNT of attendance days"},
}

# `… — تقرير التحقق.txt` §[3]: (row, column, kind, file, rule, delta), 43 rows.
# Structural rows (shifted rows/references) carry null file/rule/delta.
REPORT_EXCEPTIONS: tuple[tuple[int, str, str, str | None, str | None, str | None], ...] = (
    (31, "الدوام.IB", "محذوفة", None, "0", None),
    (31, "الدوام.IC", "محذوفة", None, "0", None),
    (34, "BV", "يدوية", "دويرج محمد عبدالرحمن دوير ج", "=B34", None),
    (34, "الدوام.IB", "محذوفة", None, "111.998", None),
    (34, "الدوام.IC", "محذوفة", None, "65.3259", None),
    (38, "AW", "خاصة", "0", "0", "0"),
    (38, "AY", "خاصة", "72.00", "48.00", "24.00"),
    (39, "BV", "يدوية", "عاكف محمد عبدالرحمن دويرج", "=B39", None),
    (39, "الدوام.IB", "محذوفة", None, "111.998", None),
    (39, "الدوام.IC", "محذوفة", None, "65.3259", None),
    (42, "AW", "خاصة", "0", "0", "0"),
    (42, "AY", "خاصة", "0", "0", "0"),
    (45, "BB", "خاصة", "140", "140", "0"),
    (48, "الدوام.IB", "محذوفة", None, "0", None),
    (48, "الدوام.IC", "محذوفة", None, "0", None),
    (57, "البدلات.row", "خاصة", None, None, None),
    (57, "Sick.AK", "خاصة", None, None, None),
    (58, "BB", "خاصة", "140", "140", "0"),
    (58, "البدلات.row", "خاصة", None, None, None),
    (58, "Sick.AK", "خاصة", None, None, None),
    (59, "البدلات.row", "خاصة", None, None, None),
    (59, "Sick.AK", "خاصة", None, None, None),
    (60, "البدلات.row", "خاصة", None, None, None),
    (60, "Sick.AK", "خاصة", None, None, None),
    (61, "البدلات.row", "خاصة", None, None, None),
    (61, "Sick.AK", "خاصة", None, None, None),
    (62, "البدلات.row", "خاصة", None, None, None),
    (62, "Sick.AK", "خاصة", None, None, None),
    (62, "Sick.AL", "خاصة", None, None, None),
    (63, "البدلات.row", "خاصة", None, None, None),
    (63, "Sick.AK", "خاصة", None, None, None),
    (63, "Sick.AL", "خاصة", None, None, None),
    (64, "البدلات.row", "خاصة", None, None, None),
    (64, "Sick.AK", "خاصة", None, None, None),
    (64, "Sick.AL", "خاصة", None, None, None),
    (65, "البدلات.row", "خاصة", None, None, None),
    (65, "Sick.AK", "خاصة", None, None, None),
    (65, "Sick.AL", "خاصة", None, None, None),
    (66, "الدوام.IB", "محذوفة", None, "0", None),
    (66, "الدوام.IC", "محذوفة", None, "0", None),
    (66, "البدلات.row", "خاصة", None, None, None),
    (66, "Sick.AK", "خاصة", None, None, None),
    (66, "Sick.AL", "خاصة", None, None, None),
)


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
        attendance_raw = _input_cell(formula_ws, row, C_DTYPE, dropped)
        attendance_type = as_text(attendance_raw) or "شهري"
        if attendance_type not in {"شهري", "شفتات", "يوميات", "مقطوع"}:
            attendance_type = "شهري"
        grid = _grid(formula_ws, row, dropped, f"employee:{row}")
        pattern_code = (as_text(pattern) or "").strip() or None
        pat = next((p for p in patterns if p["pattern_code"] == pattern_code), None)
        employees.append(
            {
                "person_key": name,
                "source_row": row,
                "attendance_type": attendance_type,
                "pay_rate_kind": "monthly" if attendance_type == "شهري" else "hourly",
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


def _accepted_differences(
    patterns: list[dict[str, Any]],
    employees: list[dict[str, Any]],
    expected_cells: dict[str, str],
    leave_ledgers: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    """PD-431's accepted cells, and the Annual sheet's two file rules (تحقق برمجي §4).

    Until 18 Sep 2026 this also emitted AM/AN/AV entries for the transition-day patterns
    («the engine's phase-4 classified basic uses the uniform declared shift cover (12 h)»,
    T27-C4 / PD-417). That was the HARNESS's ordering — it classified before aligning the
    seeded pattern to the fixture's 6 h Sunday days — not a file rule: spec §2.2
    `basic := MIN(actual, roster)` is exactly the file's `Σ MIN(actual, pattern_day)`, and
    once the harness classifies after the alignment the cells match. The entries are gone
    so the (c) bucket carries no reason a reviewer would now refuse.
    """
    out: list[dict[str, Any]] = []
    # تحقق برمجي §4 («المصدر غير متناظر»): `SALARY!BG = Annual!AL = IF(AJ − AI ≥ 0, AI, AJ)` —
    # the paid ANNUAL hours are the typed hours CAPPED at the sheet's balance, and the typed
    # cells are hours, not roster days (12 h typed on a 6 h transition Sunday; a 2 h partial
    # day). Spec §2.7 grants leave in whole roster days priced at the day's roster hours
    # (`leave-day-value-is-roster-hours`), and the fixture carries no opening balance (the
    # balance is a migrated opening figure, left-questions §الأرصدة الافتتاحية), so the engine
    # prices the ledger's contiguous days at their roster hours and grants them in full.
    # Both are FILE RULES the analysis names — accepted with the formula (PD-417); the
    # opening-balance subject is carried forward as a fixture task, not absorbed.
    pattern_hours = {p["pattern_code"]: p["hours_by_day"] for p in patterns}
    for ledger in leave_ledgers:
        if ledger.get("leave_type") != "annual":
            continue
        name = ledger["person_key"]
        employee = next((e for e in employees if e["person_key"] == name), None)
        grid = ledger.get("hours_by_day") or {}
        if employee is None or not grid:
            continue
        typed = sum(grid.values()) / 3600
        days = sorted(int(d) for d in grid)
        # The contiguous run the placement uses, priced at the pattern's roster hours.
        run: list[int] = []
        for day in days:
            if run and day != run[-1] + 1:
                break
            run.append(day)
        pattern = pattern_hours.get(employee.get("pattern_code") or "", {})
        roster = sum((pattern.get(str(d), 0) or 0) for d in run) / 3600
        bg = expected_cells.get(f"{name}:BG")
        if bg is None:
            continue
        file_hours = Decimal(bg)
        capped = file_hours != Decimal(str(typed))
        partial = len(run) != len(days) or roster != typed
        if not capped and not partial:
            continue
        cause = []
        if capped:
            cause.append(
                f"Annual!AL caps the paid hours at the sheet's balance (typed {typed:g} h, paid {bg})"
            )
        if partial:
            cause.append(
                f"the typed cells are hours, not roster days (ledger days {days}: {typed:g} h typed, "
                f"{roster:g} h of roster on the contiguous run {run})"
            )
        for column in ("BG", "BH"):
            value = expected_cells.get(f"{name}:{column}")
            if value is None:
                continue
            out.append(
                {
                    "person_key": name,
                    "column": column,
                    "reason": (
                        f"SALARY!{column}: annual leave — " + "; ".join(cause) + ". Spec §2.7 grants "
                        "leave in whole roster days priced at the day's roster hours and the fixture "
                        "carries no opening balance (a migrated figure); the engine grants the "
                        "ledger's contiguous days in full. File rule (تحقق برمجي §4), not an engine "
                        "defect; the opening-balance subject is a carried-forward fixture task."
                    ),
                    "file_value": value,
                    "rule": "leave_policy: whole roster days; balance = migrated opening figure (spec §2.7)",
                }
            )
    # PD-431: the file DEFECT's cells for مجدي صبح — whichever of them the file states.
    for column in MAGDY_DEFECT_COLUMNS:
        value = expected_cells.get(f"{MAGDY_DEFECT_NAME}:{column}")
        if value is None:
            continue
        out.append(
            {
                "person_key": MAGDY_DEFECT_NAME,
                "column": column,
                "reason": MAGDY_DEFECT_REASON,
                "file_value": value,
                "rule": "G4 / INV-7",
            }
        )
    return out


def _leave_ledgers(
    formula_wb: Any, employees: list[dict[str, Any]], dropped: list[dict[str, Any]]
) -> list[dict[str, Any]]:
    """Raw daily leave grids (rule 1) — the sheet's SUM/AL summaries are formulae."""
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
                        {
                            "cell": cell.coordinate,
                            "reason": "formula_in_input_region",
                            "file_value": as_text(value),
                        }
                    )
                    continue
                seconds, reason = hours_to_seconds(value)
                if reason is None:
                    grid[str(day)] = seconds  # type: ignore[assignment]
                else:
                    dropped.append(
                        {"cell": cell.coordinate, "reason": reason, "file_value": as_text(value)}
                    )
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
    """Raw advance cells only (rule 1): a formula amount is dropped, never read."""
    if ADVANCES not in formula_wb.sheetnames:
        return []
    by_row = {employee["source_row"] - 24: employee for employee in employees}
    sheet = formula_wb[ADVANCES]
    rows: list[dict[str, Any]] = []
    for row in range(3, sheet.max_row + 1):
        employee = by_row.get(row)
        raw_name = sheet.cell(row=row, column=2).value
        if employee is None:
            continue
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
            # Ruling 2 (T27-C4): only a FORMULA amount is dropped (spec §6.3 rule 1); a
            # blank cell is not a formula. The flag lets the harness bucket exactly the
            # formula-amount advance's cell as expected-delta row 11 (a blank one is not).
            "amount_formula": _is_formula(amount_cell.value),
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


def _ss_pots(employees: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return [
        {
            "person_key": employee["person_key"],
            "pot": employee["pay_rate"],
            "pot_source": "full_salary",
            "threshold_operator": "gte",
            "day_threshold": 8,
            "enrolled": True,
        }
        for employee in employees
    ]


def _channels(value_ws: Any, employees: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return [
        {
            "person_key": employee["person_key"],
            "channel": as_text(value_ws.cell(row=employee["source_row"], column=C_BANK).value),
            "column": "BU",
        }
        for employee in employees
    ]


def _report_exceptions(employees: list[dict[str, Any]]) -> list[dict[str, Any]]:
    by_row = {employee["source_row"]: employee for employee in employees}
    out: list[dict[str, Any]] = []
    for row, column, kind, file_value, rule_value, delta in REPORT_EXCEPTIONS:
        employee = by_row.get(row)
        if employee is None:
            continue
        out.append(
            {
                "cell": f"{column}{row}" if "." not in column else f"{column}{row}",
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
        fr_row = row + OFF_FRIDAY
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
                "reason": "empty_employee_template_row_outside_totals_27_85",
                "file_value": as_text(formula_ws.cell(row=row, column=C_NAME).value),
            }
        )
    dropped.append(
        {
            "row": TOTALS_ROW,
            "reason": "totals_row_not_a_person_cell",
            "file_value": as_text(value_ws.cell(row=TOTALS_ROW, column=C_NET).value),
        }
    )
    for cell in ("BO95", "BI97"):
        column = openpyxl.utils.column_index_from_string("".join(ch for ch in cell if ch.isalpha()))
        row = int("".join(ch for ch in cell if ch.isdigit()))
        dropped.append(
            {
                "cell": cell,
                "reason": "scratch_cell_below_the_sheet",
                "file_value": as_text(formula_ws.cell(row=row, column=column).value),
            }
        )
    for row in range(91, 101):
        value = formula_ws.cell(row=row, column=2).value
        if value is None:
            continue
        dropped.append(
            {"row": row, "reason": "stray_duplicate_identity_block_below_the_sheet", "file_value": as_text(value)}
        )
    dropped.append(
        {
            "cell": f"{ALLOWANCES}!AL",
            "reason": "dead_allowance_result_column_empty_in_all_41_rows",
            "file_value": None,
        }
    )
    for sheet_name in STALE_COPIES:
        if sheet_name not in formula_wb.sheetnames:
            continue
        stale = value_ws.parent[sheet_name]
        dropped.append(
            {
                "cell": sheet_name,
                "reason": "stale_parallel_copy_of_the_sheet_pasted_values_not_read_by_any_formula",
                "file_value": as_text(stale.cell(row=27, column=C_NAME).value),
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
                "reason": "clientshift_calendar_reference_sheet_not_a_payroll_input",
                "file_value": None,
            }
        )
    return dropped


def _templates() -> dict[str, Any]:
    return {
        "pay_model": {
            "code": "shifts;daily_wage",
            "parameters": {
                "shifts": {"premium_denominator": "basic", "patterns": "A1-A4 168, B1-B4 204, T 324, KK 264"},
                "daily_wage": {
                    "rate_source": "shifts_equivalent",
                    "note": "the file's يوميات branch is textually identical to shifts (dead branch)",
                },
            },
        },
        "rest_proration": {
            "code": "monthly_only",
            "parameters": {"note": "no rest entitlement in the file except the monthly row's Friday ratio"},
        },
        "holiday_allowance": {"code": "none", "parameters": {"note": "July carries no PH"}},
        "allowance_proration": {
            "code": "none_observed",
            "parameters": {"note": "البدلات!AL is empty in all rows ⇒ Σ البدلات = 0.00"},
        },
        "ss_policy": {
            "code": "attendance_days_threshold",
            "parameters": {
                "threshold_operator": "gte",
                "day_threshold": "8",
                "pot_source": "full_salary",
                "employee_rate": "0.075",
                "count_range": "F:AI excludes day 31 (G4 zero-vs-blank)",
            },
        },
        "leave_policy": {
            "code": "full_rate_240",
            "parameters": {
                "denominator": "240",
                "note": "sick reads Sick!AI (raw), annual reads Annual!AL (capped); no ÷3",
            },
        },
        "advance_recovery": {
            "code": "yearly_ledger",
            "parameters": {"note": "BL = السلف!Z (July), BP = السلف!AG (remaining)"},
        },
        "attendance_type_mapping": {
            "code": "from_au_column",
            "parameters": {"source": "SALARY!AU آلياً (شفتات/يوميات/شهري)"},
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
        exceptions = _report_exceptions(employees)
        exceptions += _declared_regions(
            formula_ws, value_ws, formula_wb[FRIDAY], value_wb[FRIDAY], employees
        )
        exceptions.sort(key=lambda entry: (entry["source"], entry["cell"]))
        leave_ledgers = _leave_ledgers(formula_wb, employees, dropped)
        accepted = _accepted_differences(patterns, employees, expected, leave_ledgers)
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
                "leave_ledgers": leave_ledgers,
                "advances": _advances(formula_wb, employees, dropped),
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
