#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""`05/cementra-main` — the Cementra main salary sheet, May 2026 (P5-T24).

Workbook: `Cementra Salary_5_2026.xlsx` — 61 employee rows (rows 28–88; the
totals range is 28:87 so row 88 is a live row OUTSIDE every total), patterns
`M` (21 d / 168 h, PH 25–30) and `K` (31 d / 248 h), 39 monthly + 22 daily.
Observed parameters (spec §6.5): monthly; daily_wage `ratio 18/16` with OT
`same_rate`; weekly rest `min_qualifying_days = 3`; allowance
`roster_hours_of_day`, `denial_cutoff = 3`; SS `≥16` on 290; M 21 d / 168 h,
K 31 / 248.

Deviations carried into `exceptions.json` from the report's tables:
  * 2 allowance cells off their column formula (BA44 manual, BA86 `=25/21`);
  * 13 deleted SS formulas (10 of them over threshold);
  * 3 advance cells above the VLOOKUP;
  * فروقات, personal allowances, old advances, remaining advances, the manual
    sick hours, and the Friday Eid lump (`AV`) slots — declared manual regions.
"""

from __future__ import annotations

import hashlib
import re
from pathlib import Path
from typing import Any

import openpyxl

import fixture_contract
from fixture_contract import UnitExtract, as_text, hours_to_seconds

SCRIPT_VERSION = "P5-T24:cementra-main"
UNIT = "05/cementra-main"
UNIT_SLUG = "cementra-main"
PERIOD = "2026-05"
INPUT_TRUTH_LABEL = "no source evidence — computation only"

SHEET = "SALARY"
FRIDAY = "Friday"
ADVANCES = "سلف"
SICK = "Sick"
ABANDONED_SHEET1 = "Sheet1"
DAYS = 31
DAY0 = 6
PAT_FIRST, PAT_LAST = 4, 26
EMP_FIRST, EMP_LAST = 28, 88
NAME_COL, SAL_COL, ALLOW_COL, TYPE_COL = 2, 3, 4, 5
DTYPE_COL, CHAN_COL, REF_COL = 47, 74, 77
BA_COL, BB_COL, BK_COL = 53, 54, 63
FR_DAY0 = 6
FR_W0 = 40  # AN..AS = F1..F6
FR_AV = 48  # Eid lump (manual)

COLUMNS: dict[str, tuple[str | None, str]] = {
    "AK": (None, "classification:total_hours"),
    "AL": (None, "classification:required_hours"),
    "AM": ("basic", "classification:basic_hours"),
    "AN": ("overtime", "classification:overtime_hours"),
    "AO": ("holiday_work", "classification:holiday_hours"),
    "AP": ("holiday_allowance", "classification:friday_ratio"),
    "AQ": ("rest_day_work", "classification:rest_day_hours"),
    "AR": (None, "classification:continuity_flag"),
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

MANUAL_REGION_COLUMNS = {"BB", "BC", "BE", "BH", "BM", "BQ", "BF"}

ALLOWANCE_FORMULA_PREFIX = "=IFERROR(COUNTIF("
SS_FORMULA_PREFIX = "=IF(COUNT("
ADV_FORMULA_PREFIX = "=IFERROR(VLOOKUP("
SICK_FORMULA_PREFIX = "=SUMIF("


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


def _input_cell(formula_ws: Any, row: int, col: int, dropped: list[dict[str, Any]]) -> Any:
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


def _grid(formula_ws: Any, row: int, dropped: list[dict[str, Any]], where: str) -> dict[str, int]:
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
    return [
        day
        for day in range(1, DAYS + 1)
        if formula_ws.cell(row=row, column=DAY0 + day - 1).value == "PH"
    ]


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
                "public_holidays": _ph_days(formula_ws, row),
                "required_hours": None,
            }
        )
    return patterns


def _attendance_type(raw: Any) -> str:
    text = (as_text(raw) or "").strip()
    if text in {"شهري", "شفتات", "يوميات", "مقطوع"}:
        return text
    return "شهري"


def _pay_rate_kind(attendance_type: str) -> str:
    return "monthly" if attendance_type == "شهري" else "hourly"


def _advances_by_ref(formula_wb: Any) -> dict[int, float]:
    if ADVANCES not in formula_wb.sheetnames:
        return {}
    ws = formula_wb[ADVANCES]
    table: dict[int, float] = {}
    for row in range(2, ws.max_row + 1):
        key = ws.cell(row=row, column=1).value
        amount = ws.cell(row=row, column=3).value
        if isinstance(key, (int, float)) and key not in table and isinstance(amount, (int, float)):
            table[int(key)] = float(amount)
    return table


def _sick_by_name(formula_wb: Any) -> dict[str, float]:
    if SICK not in formula_wb.sheetnames:
        return {}
    ws = formula_wb[SICK]
    table: dict[str, float] = {}
    for row in range(2, ws.max_row + 1):
        name = ws.cell(row=row, column=2).value
        hours = ws.cell(row=row, column=3).value
        if isinstance(name, str) and isinstance(hours, (int, float)):
            table[name.strip()] = table.get(name.strip(), 0.0) + float(hours)
    return table


def _employees(
    formula_ws: Any,
    value_ws: Any,
    advances: dict[int, float],
    dropped: list[dict[str, Any]],
    person_map: dict[str, Any],
) -> list[dict[str, Any]]:
    employees: list[dict[str, Any]] = []
    seen: set[str] = set()
    for row in range(EMP_FIRST, EMP_LAST + 1):
        raw_name = formula_ws.cell(row=row, column=NAME_COL).value
        if not isinstance(raw_name, str) or not raw_name.strip():
            continue
        name = _normalise(raw_name)
        if name in seen:
            # Row 88 repeats row 47's name verbatim; MATCH/INDEX return row 47's
            # hours, and a name-keyed fixture cannot hold both. Drop it with the
            # reason and keep the in-totals row 47 (report §[4]).
            dropped.append(
                {
                    "row": row,
                    "reason": "duplicate_name_same_as_row_47_outside_totals_28_87",
                    "file_value": name,
                }
            )
            continue
        seen.add(name)
        person_map[name] = _person_key(row, name)
        attendance_type = _attendance_type(_input_cell(formula_ws, row, DTYPE_COL, dropped))
        grid = _grid(formula_ws, row, dropped, f"employee:{row}")
        pattern = _input_cell(formula_ws, row, TYPE_COL, dropped)
        salary = _input_cell(formula_ws, row, SAL_COL, dropped)
        allow = _input_cell(formula_ws, row, ALLOW_COL, dropped)
        ref = _input_cell(formula_ws, row, REF_COL, dropped)
        # Ruling 2 (T27-C4): the allowance column `D` is empty for the four persons whose
        # `BD` («مجموع البدلات» = BA البدلات + BB البدلات الشخصية) carries a grant. `BA`
        # is the prorated general allowance (its formula reads `D`); `BB` is the flat
        # personal allowance (never prorated, spec §2.8). `D` is the general amount; a
        # HAND-written `BA` (report §[4] BA44 زيد مقبول, 25) is the general amount too.
        ba_cell = formula_ws.cell(row=row, column=BA_COL)
        bb_cell = formula_ws.cell(row=row, column=BB_COL)
        ba_manual = None if _is_formula(ba_cell.value) else ba_cell.value
        bb_value = bb_cell.value
        general_amount = allow if isinstance(allow, (int, float)) else None
        if general_amount is None and isinstance(ba_manual, (int, float)) and ba_manual > 0:
            general_amount = ba_manual
        # The file's SS formula `BK = IF(COUNT(F:AJ)>=16, C×7.5%, 0)` decides who is
        # deducted. A cell whose formula was DELETED is 0 in the file but stays a
        # corpus subject: the engine deducts and the mismatch is row 3 (ruling 2).
        bk_cell = formula_ws.cell(row=row, column=BK_COL)
        bk_deleted = bk_cell.value is None
        employee: dict[str, Any] = {
            "person_key": name,
            "source_row": row,
            "attendance_type": attendance_type,
            "pay_rate_kind": _pay_rate_kind(attendance_type),
            "pay_rate": as_text(salary),
            "pay_allowance": as_text(general_amount),
            "pay_allowance_personal": as_text(bb_value) if isinstance(bb_value, (int, float)) and bb_value > 0 else None,
            "ss_formula_deleted": bk_deleted,
            "pattern_code": (as_text(pattern) or "").strip() or None,
            "hours_per_day": 8,
            "rest_weekdays": [5] if (as_text(pattern) or "").strip() == "M" else [],
            "worked_days": sorted(int(day) for day, seconds in grid.items() if seconds > 0),
            "hours_by_day": grid,
            "public_holidays": [],
            "reference_no": as_text(ref),
            "advance_rule_by_ref": as_text(advances.get(int(ref), 0.0)) if ref is not None else "0",
        }
        employees.append(employee)
    return employees


def _expected_cells(
    formula_ws: Any, value_ws: Any, employees: list[dict[str, Any]]
) -> dict[str, str]:
    cells: dict[str, str] = {}
    for employee in employees:
        row = employee["source_row"]
        name = employee["person_key"]
        for code in COLUMNS:
            col = openpyxl.utils.column_index_from_string(code)
            if not _is_formula(formula_ws.cell(row=row, column=col).value):
                continue
            value = value_ws.cell(row=row, column=col).value
            if value is None:
                continue
            cells[f"{name}:{code}"] = as_text(value)  # type: ignore[assignment]
        # Ruling 2 (T27-C4): a DELETED SS formula (BK empty) is the file paying no SS,
        # but the row stays a corpus subject — the engine deducts and the mismatch is
        # expected-delta row 3 (+7.5 % of the pot on ss_employee). Emit the file's 0 so
        # the component is collected and the net total attributes (PD-408).
        if employee.get("ss_formula_deleted"):
            cells[f"{name}:BK"] = "0"
        # A HAND-entered money cell in a deduction/allowance column (the file's manual
        # regions, report §[4]/§[5]) is a corpus subject the file states a value for.
        # Emitting it collects the component so the file's net attributes to the column
        # that carries it (PD-408) — a manual cell is never a silent zero.
        for code in ("BL", "BM", "BB", "BC", "BE", "BH", "BQ"):
            col = openpyxl.utils.column_index_from_string(code)
            if _is_formula(formula_ws.cell(row=row, column=col).value):
                continue
            value = value_ws.cell(row=row, column=col).value
            if value is None or value == 0:
                continue
            cells[f"{name}:{code}"] = as_text(value)  # type: ignore[assignment]
    return cells


def _accepted_differences(
    formula_ws: Any, employees: list[dict[str, Any]], expected_cells: dict[str, str]
) -> list[dict[str, Any]]:
    """Ruling 1 (T27-C4): the file rule the analysis names, stated so a reviewer can refuse it.

    The monthly `AP` (Friday!AU) is the file's per-week Friday ratio ladder
    (8 / 6.66 / 5.33 / 4 h for 6 / 5 / 4 / 3 worked days, else 0) plus the manual 48 h
    Eid lump; `AV = (C ÷ 248) × (AM + AP)` folds that ratio into the basic. The engine
    prices the rest entitlement with §2.5's WEIGHTED GAP MODEL (Σworked ÷ Σavailable),
    which is a different rule and yields a different number on every monthly row. Both
    cells are accepted with the file's formula stated.
    """
    out: list[dict[str, Any]] = []
    for employee in employees:
        name = employee["person_key"]
        if employee["attendance_type"] != "شهري":
            continue
        ap = expected_cells.get(f"{name}:AP")
        av = expected_cells.get(f"{name}:AV")
        if ap is not None:
            out.append(
                {
                    "person_key": name,
                    "column": "AP",
                    "reason": (
                        "SALARY!AP = Friday!AU = the six weekly Friday slots "
                        "(8 h for 6 worked days/week, 6.66 for 5, 5.33 for 4, 4 for 3, else 0) "
                        "plus the manual 48 h Eid lump. spec §2.5 prices the rest entitlement "
                        "with the weighted gap model Σworked ÷ Σavailable, so the engine's "
                        "rest_entitlement differs on every monthly row. File rule, not an "
                        "engine defect (PD-414; verification-scripts/05/cementra-main §7)."
                    ),
                    "file_value": ap,
                    "rule": (
                        "spec §2.5 weighted gap model (Σworked ÷ Σavailable) — the engine's "
                        "rest_entitlement, not the file's per-week 8/6.66/5.33/4 ladder"
                    ),
                }
            )
        if av is not None:
            out.append(
                {
                    "person_key": name,
                    "column": "AV",
                    "reason": (
                        "SALARY!AV = (C ÷ (8×31)) × (AM + AP): the file folds its weekly Friday "
                        "ratio AP into the basic. The engine's basic is (classified hours ÷ 248) "
                        "× salary and prices the rest separately by §2.5's weighted gap model, so "
                        "the AV money differs by salary ÷ 248 × the AP gap. File rule, not an "
                        "engine defect (PD-414; verification-scripts/05/cementra-main §7)."
                    ),
                    "file_value": av,
                    "rule": (
                        "the engine's basic = classified hours ÷ 248 × salary, rest priced "
                        "separately by §2.5's weighted gap model, not folded into AV"
                    ),
                }
            )
    return out


def _ss_enrolled(formula_ws: Any, value_ws: Any, employee: dict[str, Any]) -> bool:
    """Ruling 2 (T27-C4): the file's SS formula decides enrolment.

    `BK = IF(COUNT(F:AJ)≥16, C×7.5%, 0)`. A deleted formula (None) STAYS enrolled — its
    mismatch is expected-delta row 3. A formula whose cached value is 0 did not deduct:
    the file pays that person no SS, so they are not enrolled (the engine otherwise
    deducts on a monthly contract regardless of days, PD-7).
    """
    row = employee["source_row"]
    if formula_ws.cell(row=row, column=BK_COL).value is None:
        return True
    cached = value_ws.cell(row=row, column=BK_COL).value
    return isinstance(cached, (int, float)) and cached > 0


def _manual_sick_ledgers(
    formula_ws: Any, employees: list[dict[str, Any]]
) -> list[dict[str, Any]]:
    """Ruling 2 (T27-C4): the Sick sheet carries no row for any employee (report §[4]); the
    only sick hours paid are HAND-entered above the `BF = SUMIF(...)` formula. Emit those
    hours as a leave ledger so the engine prices the file's ÷3 identity."""
    ledgers: list[dict[str, Any]] = []
    bf_col = openpyxl.utils.column_index_from_string("BF")
    for employee in employees:
        cell = formula_ws.cell(row=employee["source_row"], column=bf_col)
        if _is_formula(cell.value):
            continue
        raw = cell.value
        if not isinstance(raw, (int, float)) or raw <= 0:
            continue
        ledgers.append(
            {
                "person_key": employee["person_key"],
                "leave_type": "sick",
                "hours": as_text(raw),
                "source_cell": cell.coordinate,
                "note": "hand-entered above the SUMIF over the Sick sheet (the list carries no row for this person)",
            }
        )
    return ledgers


def _manual_exceptions(
    formula_ws: Any,
    value_ws: Any,
    employees: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    exceptions: list[dict[str, Any]] = []
    for employee in employees:
        row = employee["source_row"]
        name = employee["person_key"]
        for code in MANUAL_REGION_COLUMNS:
            col = openpyxl.utils.column_index_from_string(code)
            formula = formula_ws.cell(row=row, column=col).value
            if _is_formula(formula):
                continue
            value = value_ws.cell(row=row, column=col).value
            if value is None or value == 0:
                continue
            entry: dict[str, Any] = {
                "cell": f"{code}{row}",
                "person_key": name,
                "column": code,
                "kind": "يدوية",
                "file_value": as_text(value),
                "rule_value": None,
                "delta": None,
                "source": "declared_region",
            }
            if code == "BE":
                # PD-430 (3): the raw فروقات region is typed by the file value's sign;
                # a zero cell is not emitted (already skipped above). `file_value` stays
                # SIGNED as the file shows it.
                line_type = fixture_contract.difference_line_type(value)
                if line_type is None:
                    continue
                entry["line_type"] = line_type
            exceptions.append(entry)
    return exceptions


def _ss_deleted_exceptions(
    formula_ws: Any, employees: list[dict[str, Any]]
) -> list[dict[str, Any]]:
    """Rows where the SS formula was deleted by hand (report section [5])."""
    exceptions: list[dict[str, Any]] = []
    for employee in employees:
        row = employee["source_row"]
        salary = employee["pay_rate"]
        if not salary:
            continue
        col = openpyxl.utils.column_index_from_string("BK")
        if formula_ws.cell(row=row, column=col).value is not None:
            # a formula is the rule; a raw value is a manual cell (not a deletion)
            continue
        # attendance days are a formula; recompute from the grid instead
        days = len(employee["worked_days"])
        rule = float(salary) * 0.075 if days >= 16 else 0.0
        rule_text = "0" if rule == 0 else as_text(rule)
        delta_text = "0" if rule == 0 else as_text(-rule)
        exceptions.append(
            {
                "cell": f"BK{row}",
                "person_key": employee["person_key"],
                "column": "BK",
                "kind": "محذوفة",
                "file_value": "0",
                "rule_value": rule_text,
                "delta": delta_text,
                "source": "report",
            }
        )
    return exceptions


def _friday_exceptions(
    formula_ws: Any,
    value_ws: Any,
    employees: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    exceptions: list[dict[str, Any]] = []
    for employee in employees:
        fr_row = employee["source_row"] - 1
        for slot in range(FR_W0, FR_W0 + 6):
            formula = formula_ws.cell(row=fr_row, column=slot).value
            if _is_formula(formula):
                continue
            value = value_ws.cell(row=fr_row, column=slot).value
            if value is None or value == 0:
                continue
            exceptions.append(
                {
                    "cell": f"Friday!{openpyxl.utils.get_column_letter(slot)}{fr_row}",
                    "person_key": employee["person_key"],
                    "column": f"Friday.{openpyxl.utils.get_column_letter(slot)}",
                    "kind": "manual_region",
                    "file_value": as_text(value),
                    "rule_value": None,
                    "delta": None,
                    "source": "declared_region",
                }
            )
        eid = value_ws.cell(row=fr_row, column=FR_AV).value
        if eid is None or eid == 0:
            continue
        exceptions.append(
            {
                "cell": f"Friday!AV{fr_row}",
                "person_key": employee["person_key"],
                "column": "Friday.AV",
                "kind": "manual_region",
                "file_value": as_text(eid),
                "rule_value": None,
                "delta": None,
                "source": "declared_region",
            }
        )
    return exceptions


def _report_exceptions(person_map: dict[str, Any]) -> list[dict[str, Any]]:
    """The exact report-table cells whose rule/delta the report prints."""
    rows = [
        ("BA44", "زيد مقبول حمد المشاقبه", "يدوية", "25", "0", "25"),
        ("BA86", "هايل زياد توفيق المشاقبة", "خاصة", "1.1904761904761905", "0", "1.1904761904761905"),
        ("BL36", "بشار زياد خلف المشاقبه", "يدوية", "20", "0", "20"),
        ("BL49", "سليمان خليل ابراهيم المشاقبه", "يدوية", "0", "100", "-100"),
        ("BL59", "عصام محمد صالح الخوالده", "يدوية", "100", "0", "100"),
    ]
    out: list[dict[str, Any]] = []
    for cell, name, kind, file_value, rule_value, delta in rows:
        name = _normalise(name)
        if name not in person_map:
            person_map[name] = {
                "person_key": None,
                "note": "report-named row not found in the live employee block",
            }
        out.append(
            {
                "cell": cell,
                "person_key": name,
                "column": cell[:2],
                "kind": kind,
                "file_value": file_value,
                "rule_value": rule_value,
                "delta": delta,
                "source": "report",
            }
        )
    return out


def extract(workbook_path: Path) -> UnitExtract:
    value_wb = openpyxl.load_workbook(workbook_path, data_only=True)
    formula_wb = openpyxl.load_workbook(workbook_path, data_only=False)
    try:
        formula_ws = formula_wb[SHEET]
        value_ws = value_wb[SHEET]
        dropped: list[dict[str, Any]] = []
        person_map: dict[str, Any] = {}

        patterns = _pattern_rows(formula_ws, dropped)
        advances = _advances_by_ref(formula_wb)
        employees = _employees(formula_ws, value_ws, advances, dropped, person_map)

        expected_cells = _expected_cells(formula_ws, value_ws, employees)
        exceptions = _manual_exceptions(formula_ws, value_ws, employees)
        # Ruling 2 (T27-C4): the deleted SS formulae are NOT overrides — the rows stay a
        # corpus subject and diff as expected-delta row 3 (the previous
        # `_ss_deleted_exceptions` pre-empted row 3 with bucket (a) and, because the
        # settlement is not re-assembled after an override, left the net unattributable).
        exceptions += _friday_exceptions(formula_wb[FRIDAY], value_wb[FRIDAY], employees)
        exceptions += _report_exceptions(person_map)
        exceptions.sort(key=lambda entry: (entry["source"], entry["cell"]))
        accepted = _accepted_differences(formula_ws, employees, expected_cells)
        leave_ledgers = _manual_sick_ledgers(formula_ws, employees)

        # The abandoned block under the sheet (rows 93–150) and the parallel
        # Sheet1 are read by NO formula: exclude and list them.
        for row in range(93, 151):
            value = formula_ws.cell(row=row, column=2).value
            if value is None:
                value = formula_ws.cell(row=row, column=8).value
            if value is None:
                continue
            dropped.append(
                {
                    "row": row,
                    "reason": "abandoned_block_below_sheet_not_read_by_any_formula",
                    "file_value": as_text(value),
                }
            )

        ref_person: dict[str, str] = {}
        for employee in employees:
            reference = employee.get("reference_no")
            if not reference:
                continue
            try:
                ref_person[str(int(float(reference)))] = employee["person_key"]
            except (TypeError, ValueError):
                continue
        advances_input: list[dict[str, Any]] = []
        for key, amount in sorted(advances.items()):
            entry: dict[str, Any] = {"reference_no": str(key), "amount": as_text(amount)}
            person = ref_person.get(str(key))
            if person:
                entry["person_key"] = person
            advances_input.append(entry)

        column_map = {
            code: (line_type if line_type else None) for code, (line_type, _) in COLUMNS.items()
        }

        profile: dict[str, Any] = {
            "unit": UNIT,
            "period": PERIOD,
            "legal_entity_code": f"CORPUS-{UNIT}",
            "ot_authorization_gate_from": "2026-08-01",
            "templates": {
                "pay_model": {
                    "code": "monthly;daily_wage",
                    "parameters": {
                        "monthly": {"nominal_day_hours": "8", "denominator": "248"},
                        "daily_wage": {
                            "rate_source": "ratio",
                            "ratio": "18/16",
                            "ot_rule": "same_rate",
                        },
                    },
                },
                "rest_proration": {
                    "code": "weekly",
                    "parameters": {"min_qualifying_days": "3", "partial_week_handling": "weighted"},
                },
                "holiday_allowance": {
                    "code": "roster_hours_of_day",
                    "parameters": {"denial_cutoff": "3", "requires_continuity": "true", "ph_days": "25-30"},
                },
                "allowance_proration": {
                    "code": "pattern_days_denominator",
                    "parameters": {"denominator": "M=21,K=31", "rounding_dp": "2"},
                },
                "ss_policy": {
                    "code": "attendance_days_threshold",
                    "parameters": {
                        "threshold_operator": "gte",
                        "day_threshold": "16",
                        "registered_wage": "290",
                        "employee_rate": "0.075",
                    },
                },
                "leave_policy": {
                    "code": "divide_three",
                    "parameters": {"note": "÷3 identity; sick hours manual on row 60"},
                },
            },
            "column_map": column_map,
            "column_map_notes": {code: reason for code, (_, reason) in COLUMNS.items()},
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
                "advances": advances_input,
                "ss_pots": [
                    {
                        "person_key": employee["person_key"],
                        "pot": "290",
                        # Ruling 2 (T27-C4): enrolled = the file's SS formula DID deduct
                        # (`BK = IF(COUNT(F:AJ)≥16, C×7.5%, 0)` > 0); a formula that reads 0
                        # (below the file's own threshold but a monthly contract the engine
                        # always SS) is NOT enrolled, with the BK cell cited; a DELETED
                        # formula stays enrolled (`ss_formula_deleted`) and diffs as row 3.
                        "enrolled": _ss_enrolled(formula_ws, value_ws, employee),
                        "source_cell": f"BK{employee['source_row']}",
                    }
                    for employee in employees
                ],
                "channels": [
                    {
                        "person_key": employee["person_key"],
                        "channel": as_text(
                            value_ws.cell(row=employee["source_row"], column=CHAN_COL).value
                        ),
                    }
                    for employee in employees
                ],
                "cycle": None,
                "holidays": [f"2026-05-{day}" for day in range(25, 31)],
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
