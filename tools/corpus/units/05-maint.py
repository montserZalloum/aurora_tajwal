#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""`05/maint` — the worked example unit module, completed (spec §6.2, §6.3).

The unit is `Maint_Salary_5_2026.xlsx` — «صيانة MHD لدى OMCO»، أيار 2026: 42 عاملاً
كلهم «شهري»، 21 نمطاً (منها نمط «K» غير مستعمل)، أيام 25–30 مقيَّدة `PH` في كل
الأنماط عدا `K`. The audit (`verification-scripts/05/maint/`) is the source of truth:
this module reuses the phase-0 loader's cell addressing (SALARY rows 4–26 patterns,
28–70 employees, grid F..AJ = days 1..31) and strips its bug-compatibility layer.

RULES OBEYED (spec §6.3):
  · rule 1 — `inputs` come from the FORMULA load (`data_only=False`) and only from
    cells that are not formulas there; `_input_cell` is the assertion.
  · rule 2 — `expected` come from the cached values of FORMULA cells in the VALUE
    load (`data_only=True`); a raw cell in a money column is never expected.
  · rule 3 — names are mapped once by hand (`person_map`); no run-time name joins.
  · rule 4 — money is text (never a JSON number).
  · grids are hours ≤ 2 dp → integer seconds via `hours_to_seconds`.
  · dead blocks, template rows and scratch cells are EXCLUDED into `dropped`.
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

SCRIPT_VERSION = "P5-T24:05/maint:full"

UNIT = "05/maint"
PERIOD = "2026-05"
SHEET = "SALARY"
DAYS = 31
DAY0 = 6  # column F = day 1

PAT_FIRST, PAT_LAST = 4, 26
EMP_FIRST, EMP_LAST = 28, 70

C_NUM, C_NAME, C_RATE, C_ALLOW, C_TYPE, C_ATTEND = 1, 2, 3, 4, 5, 47
C_REF = 77  # BY = الرقم الوظيفي, the key the `سلف` VLOOKUP reads

# The report pins 25–30 May as PH in all patterns but `K` (the unused one).
PH_DAYS = (25, 26, 27, 28, 29, 30)
PH_MARKER = "PH"

# ---------------------------------------------------------------------------- maps
# Every money/classification column, mapped to a 0504 line_type or a null with a
# reason (spec §6.5: "column → line_type map"). The columns in ALLOWED_EXPECTED are
# the ones a formula cell may land in `expected`; a reason-object column never does.
COLUMN_MAP: dict[str, Any] = {
    "C": {"line_type": None, "reason": "raw contract pay rate (inputs.employees.pay_rate)"},
    "D": {"line_type": None, "reason": "raw allowance input (inputs.employees.pay_allowance)"},
    "E": {"line_type": None, "reason": "pattern code (inputs.employees.pattern_code)"},
    "AK": {"line_type": None, "reason": "total hours = SUM(F:AJ), a raw quantity not a line"},
    "AL": {"line_type": None, "reason": "required pattern hours (VLOOKUP on the pattern block)"},
    "AM": "basic",
    "AN": "overtime",
    "AO": "holiday_work",
    "AP": "holiday_allowance",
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
    "BD": {"line_type": None, "reason": "sum of allowances BA+BC"},
    "BE": {"line_type": None, "reason": "raw فروقات رواتب region, sign varies per row"},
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

# Columns whose FORMULA cached value is a line/classification cell (rule 2).
EXPECTED_COLUMNS = (
    "AM", "AN", "AO", "AP", "AQ",
    "AV", "AW", "AX", "AY", "AZ", "BA", "BD",
    "BF", "BG", "BH", "BI", "BJ", "BK", "BL", "BN", "BO", "BP", "BU",
)

# The exception table of `… — تقرير التحقق.txt` §[9]: cell, row, column, kind,
# file value, rule value, delta (money is text; a null is a documented empty).
REPORT_EXCEPTIONS: tuple[dict[str, Any], ...] = (
    {"row": 29, "cell": "BH29", "column": "BH", "kind": "يدوية", "file_value": "0.00", "rule_value": "0.00", "delta": "0.00"},
    {"row": 39, "cell": "BK39", "column": "BK", "kind": "يدوية", "file_value": "45.00", "rule_value": "75.00", "delta": "-30.00"},
    {"row": 40, "cell": "BK40", "column": "BK", "kind": "محذوفة", "file_value": "0.00", "rule_value": "0.00", "delta": "0.00"},
    {"row": 57, "cell": "BK57", "column": "BK", "kind": "يدوية", "file_value": "22.50", "rule_value": "96.00", "delta": "-73.50"},
    {"row": 59, "cell": "BK59", "column": "BK", "kind": "يدوية", "file_value": "300.00", "rule_value": "0.00", "delta": "300.00"},
    {"row": 67, "cell": "BK67", "column": "BK", "kind": "محذوفة", "file_value": "0.00", "rule_value": "30.00", "delta": "-30.00"},
    {"row": 69, "cell": "BK69", "column": "BK", "kind": "محذوفة", "file_value": "0.00", "rule_value": "0.00", "delta": "0.00"},
    {"row": 63, "cell": "BN63", "column": "BN", "kind": "يدوية", "file_value": "200.00", "rule_value": "0.00", "delta": "200.00"},
    {"row": 66, "cell": "BN66", "column": "BN", "kind": "يدوية", "file_value": "12.90", "rule_value": "24.00", "delta": "-11.10"},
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
    """A raw-input cell: assert it is NOT a formula in the formula load (rule 1)."""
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
    formula_sheet: Any,
    row: int,
    dropped: list[dict[str, Any]],
    where: str,
) -> dict[str, int]:
    """One row's day grid from the FORMULA load, hours → integer seconds.

    Skipped (not dropped): empty cells and the literal `PH` marker. A >2 dp hours
    cell is a LOAD ERROR recorded under `dropped: hours_precision`; a formula in an
    input region is excluded with `formula_in_input_region` (rule 1).
    """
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
    rest: list[int] = []
    for day in range(1, DAYS + 1):
        raw = formula_sheet.cell(row=row, column=DAY0 + day - 1).value
        if raw is None:
            rest.append(day)
    return rest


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
            dropped.append(
                {"row": row, "reason": "empty_pattern_row", "file_value": None}
            )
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
            dropped.append(
                {"row": row, "reason": "empty_employee_row", "file_value": None}
            )
            continue
        name = name.strip()
        # `_input_cell` asserts the raw input columns are formula-less (rule 1).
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
        rest_weekdays = sorted(
            {date(2026, 5, day).isoweekday() for day in rest_days}
        )
        attendance_type = attendance.strip() if isinstance(attendance, str) else "شهري"
        employees.append(
            {
                "person_key": name,
                "source_row": row,
                "person_ref": _input_cell(formula_sheet, row, C_REF),
                "attendance_type": attendance_type,
                "pay_rate_kind": "monthly",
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
    """Rule 2: cached values of FORMULA cells in the money/classification columns."""
    cells: dict[str, str] = {}
    for employee in employees:
        row = employee["source_row"]
        name = employee["person_key"]
        for column in EXPECTED_COLUMNS:
            index = column_index_from_string(column)
            raw = formula_sheet.cell(row=row, column=index).value
            if not _is_formula(raw):
                continue  # a raw cell in a money column is an input/override, not expected
            cached = value_sheet.cell(row=row, column=index).value
            if cached is None:
                continue
            text = fixture_contract.as_text(cached)
            if text is not None:
                cells[f"{name}:{column}"] = text
        # Ruling 3 (T27-C4): a HAND-entered money cell in a deduction/allowance column
        # (BB personal allowance, BC bonus, BE فروقات رواتب, BM old advances) is a corpus
        # subject the file states a value for. Emitting it collects the component so the
        # file's net attributes to the column that carries it (PD-408) — never a silent 0.
        for column in ("BB", "BC", "BM"):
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


def _accepted_differences(employees: list[dict[str, Any]], expected: dict[str, str]) -> list[dict[str, Any]]:
    """Ruling 1/3 (T27-C4): the file's Friday/rest channel is a per-week ratio.

    `SALARY!AP = Friday!AU` (the six weekly Friday slots plus any Eid lump) and
    `AV = (C ÷ (8×31)) × (AM + AP)` folds it into the basic; spec §2.5 prices the rest
    entitlement with the weighted gap model. Every employee here is شهري, so accepted
    with the file's formula stated (the `AV` cell also shares its `basic` line with `AM`,
    which is why it is accepted rather than applied as a line override).
    """
    out: list[dict[str, Any]] = []
    for employee in employees:
        name = employee["person_key"]
        ap = expected.get(f"{name}:AP")
        av = expected.get(f"{name}:AV")
        if ap is not None:
            out.append(
                {
                    "person_key": name,
                    "column": "AP",
                    "reason": (
                        "SALARY!AP = Friday!AU = the six weekly Friday slots + the manual Eid "
                        "lump (the file's per-week 8/6.66/5.33/4 ratio); spec §2.5 prices the "
                        "rest entitlement with the weighted gap model Σworked ÷ Σavailable, so "
                        "the engine's holiday_allowance differs on monthly rows. File rule, not "
                        "an engine defect (report §[7])."
                    ),
                    "file_value": ap,
                    "rule": "spec §2.5 weighted gap model, not the file's per-week Friday ladder",
                }
            )
        if av is not None:
            out.append(
                {
                    "person_key": name,
                    "column": "AV",
                    "reason": (
                        "SALARY!AV = (C ÷ (8×31)) × (AM + AP): the file folds the weekly Friday "
                        "ratio AP into the basic. The engine's basic is (classified hours ÷ 248) "
                        "× salary with the rest priced separately by §2.5's weighted gap model. "
                        "File rule, not an engine defect (report §[7])."
                    ),
                    "file_value": av,
                    "rule": "engine basic = classified hours ÷ 248 × salary, rest priced separately (§2.5)",
                }
            )
    return out


def _leave_ledgers(formula_wb: Any, employees: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Annual (rows 2..61) and Sick (rows 2..28) ledgers, matched by name."""
    by_name = {employee["person_key"]: employee for employee in employees}
    ledgers: list[dict[str, Any]] = []
    for sheet_name, leave_type in (("Annual", "annual"), ("Sick", "sick")):
        sheet = formula_wb[sheet_name]
        for row in range(2, sheet.max_row + 1):
            name = sheet.cell(row=row, column=2).value
            hours = sheet.cell(row=row, column=3).value
            if not isinstance(name, str) or not name.strip():
                continue
            name = name.strip()
            if name not in by_name:
                continue
            ledgers.append(
                {
                    "person_key": name,
                    "leave_type": leave_type,
                    "source_sheet": sheet_name,
                    "source_row": row,
                    "hours": fixture_contract.as_text(hours) or "0",
                    "annual_used": fixture_contract.as_text(
                        sheet.cell(row=row, column=34).value
                    ),
                }
            )
    return ledgers


def _advances(formula_wb: Any, employees: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """`سلف` vouchers (rows 2..207) matched to an employee by name or reference no."""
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
                "remainder": fixture_contract.as_text(
                    sheet.cell(row=row, column=4).value
                ),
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
            "day_threshold": 15,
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


def _declared_regions(
    friday: Any, formula_sheet: Any, employees: list[dict[str, Any]]
) -> list[dict[str, Any]]:
    """The `تحقق برمجي.md` manual-input regions (bucket (a), source declared_region).

    `Friday` employee row r holds SALARY row r+1's person. F1..F6 = AN..AS; the Eid
    lump = AV. The manual money columns BB/BC/BE/BM live on SALARY itself.
    """
    by_row = {employee["source_row"]: employee for employee in employees}
    out: list[dict[str, Any]] = []
    slot_columns = ["AN", "AO", "AP", "AQ", "AR", "AS"]
    for row in range(27, 70):  # Friday rows 27..69 ↔ SALARY 28..70
        employee = by_row.get(row + 1)
        if employee is None:
            continue
        name = employee["person_key"]
        for column in slot_columns:
            index = column_index_from_string(column)
            value = friday.cell(row=row, column=index).value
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
    for column in ("BB", "BC", "BE", "BM"):
        index = column_index_from_string(column)
        for row in range(EMP_FIRST, EMP_LAST + 1):
            employee = by_row.get(row)
            if employee is None:
                continue
            value = formula_sheet.cell(row=row, column=index).value
            if value is None:
                continue
            entry: dict[str, Any] = {
                "cell": f"{column}{row}",
                "person_key": employee["person_key"],
                "column": column,
                "kind": "manual_region",
                "file_value": fixture_contract.as_text(value),
                "rule_value": None,
                "delta": None,
                "source": "declared_region",
            }
            if column == "BE":
                # PD-430 (3): the raw فروقات region is typed by the file value's sign;
                # a zero cell is not emitted. `file_value` stays SIGNED as the file shows.
                line_type = fixture_contract.difference_line_type(value)
                if line_type is None:
                    continue
                entry["line_type"] = line_type
            out.append(entry)
    return out


def _dropped_blocks(formula_sheet: Any) -> list[dict[str, Any]]:
    """Template rows, the stale block, and the scratch cells the audit names."""
    dropped: list[dict[str, Any]] = []
    for row in range(71, 88):
        dropped.append(
            {
                "row": row,
                "reason": "template_row_excluded_from_employee_scan",
                "file_value": fixture_contract.as_text(
                    formula_sheet.cell(row=row, column=C_NAME).value
                ),
            }
        )
    for row in range(92, 138):
        dropped.append(
            {
                "row": row,
                "reason": "stale_block_excluded",
                "file_value": fixture_contract.as_text(
                    formula_sheet.cell(row=row, column=C_NAME).value
                ),
            }
        )
    for cell in ("AM136", "AO136", "AO137", "BO89", "BQ94", "BR92", "BP93", "AZ88", "BA88", "Q940"):
        coordinate = cell
        column = "".join(ch for ch in coordinate if ch.isalpha())
        row = int("".join(ch for ch in coordinate if ch.isdigit()))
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
            "code": "monthly",
            "parameters": {"denominator_hours_per_day": "8"},
        },
        "rest_proration": {
            "code": "monthly",
            "parameters": {"slots": "rest_days", "manual_slot_values": "overrides"},
        },
        "holiday_allowance": {
            "code": "roster_hours_of_day",
            "parameters": {"ph_days": "25-30"},
        },
        "allowance_proration": {
            "code": "prorate_by_worked_days",
            "parameters": {},
        },
        "ss_policy": {
            "code": "attendance_days_threshold",
            "parameters": {
                "threshold_operator": "gt",
                "day_threshold": "15",
                "pot_source": "full_salary",
                "stale_overrides": "4",
            },
        },
        "leave_policy": {"code": "divide_three", "parameters": {"note": "÷3 identity"}},
        "rest_cap": {"code": "cap_248", "parameters": {"cap_hours": "248"}},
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
            "accepted_differences": _accepted_differences(employees, expected),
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
