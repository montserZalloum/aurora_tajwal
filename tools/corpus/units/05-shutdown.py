#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""`05/shutdown` — the OMCO shutdown free-date cycle, 13 Apr → 17 May 2026 (P5-T24).

Workbook: `Shutdown Salray 4_5 2026.xlsx` — 456 All-(Salary) rows (452 real
workers + 4 spelling ghosts), a 35-day cycle grid (E..AM, 13/4..17/5), the raw
`DATA` punch layer (909 priced lines), the `المباشرات` source memo, and the two
advance sheets. Pay = `(day_rate ÷ 12) × hours` (flat_cycle, no premiums), with
the day rate looked up by literal name (17 cells hand-written over the formula).

Layout differences kept (spec §6.5 row `05/shutdown`):
  * two month-halves (April 13–30, May 1–17) in one cycle — `inputs.cycle`;
  * `الدوام` is a dead mirror (its grids are empty) — no roster patterns;
  * `DATA!AO` (live formula) and `DATA!AZ` (pasted layer) price the same hours
    differently — an accepted difference, not a payroll input;
  * 4 ghosts (rows 235/242/244/306) map to `null` with a note; 6 twin pairs map
    to one person with a `rate_change_effective_from` from `المباشرات`.
"""

from __future__ import annotations

import hashlib
import re
from pathlib import Path
from typing import Any

import openpyxl

import fixture_contract
from fixture_contract import UnitExtract, as_text, hours_to_seconds

SCRIPT_VERSION = "P5-T24:shutdown"
UNIT = "05/shutdown"
UNIT_SLUG = "shutdown"
PERIOD = "2026-04-13..2026-05-17"
INPUT_TRUTH_LABEL = "internal secondary sources"

SHEET = "All (Salary)"
DATA = "DATA"
MEMO = "المباشرات"
VOUCHERS = "السلف المصدر"
AGGREGATE = "السلف تجميع"
MIRROR = "الدوام"

DAYS = 35
DAY0 = 5  # column E = day 1
S_FIRST, S_LAST = 2, 457
TOTALS_ROW, RECON_ROW = 458, 460
D_FIRST, D_LAST = 2, 940
MB_FIRST, MB_LAST = 3, 366
ADV_FIRST, ADV_LAST = 2, 518
AGG_FIRST, AGG_LAST = 2, 333

# All (Salary) columns
S_NAME, S_PROF, S_RATE = 2, 3, 4
S_AN, S_AO, S_AP, S_AQ, S_AR, S_AS, S_AT, S_AU = 40, 41, 42, 43, 44, 45, 46, 47
S_BA = 53  # نوع التحويل (channel)
# DATA columns
D_NAME, D_PROF, D_RATE = 2, 3, 4
D_BM, D_BN, D_BP = 65, 66, 68

DAY_LABELS = [f"{13 + i}/4" for i in range(18)] + [f"{i + 1}/5" for i in range(17)]
DAY_COLUMNS = [openpyxl.utils.get_column_letter(DAY0 + i) for i in range(DAYS)]

# Computed columns read into `expected` (money + classification + the cycle grid).
EXPECTED_COLUMNS = ["D"] + DAY_COLUMNS + ["AN", "AP", "AT", "AU"]

COLUMNS: dict[str, tuple[str | None, str]] = {
    "D": (None, "money:daily_rate_lookup"),
    "AN": (None, "classification:total_hours"),
    "AO": ("bonus", "money:bonus_empty"),
    "AP": ("basic", "money:gross_owed_flat_cycle"),
    "AQ": ("ss_employee", "money:ss_empty_in_cycle"),
    "AR": ("advance_repayment", "money:advances_manual"),
    "AS": ("penalty", "money:deductions_manual"),
    "AT": (None, "money:deduction_total"),
    # PD-441 (18 Sep 2026): the row's net IS the bank-net column the gate compares on
    # every unit (`settlement.net_payable`, one settlement per cycle person); it had been
    # left a non-line and 456 cycle nets were never diffed.
    "AU": ("net_payable", "money:net_payslip_total"),
}
for _code in DAY_COLUMNS:
    COLUMNS[_code] = (None, "classification:cycle_day_hours")

# The four spelling ghosts the report names (rows with zero hours that duplicate
# a paid colleague's name). Hand-reviewed (spec §6.3 RULE 3).
GHOST_ROWS = {
    235: "علاءالدين فؤاد محمود حسين",
    242: "عماد خالد مصطفى الضمور",
    244: "عمار خالد مصطفى الصقور",
    306: "محمد بلال ابراهيم الاشقر",
}
GHOST_NOTES = {
    235: "misspelling of DATA علاء الدين فؤاد محمود حسين (paid on row 227)",
    242: "misspelling of DATA عمار خالد مصطفى الضمور (paid on row 245)",
    244: "لقب مختلف لنفس شخص DATA عمار خالد مصطفى الضمور (paid on row 245)",
    306: "misspelling of DATA محمد بلال ابراهيم الشقيرات (paid on row 307)",
}

# Twin base → memo date (`المباشرات` ملاحظات), sourced from the memo cell text.
TWIN_EFFECTIVE_FROM = {
    "احمد حسن احمد ابو عمره": "2026-04-29",
    "احمد محمد سلامه الزغايبه": "2026-04-28",
    "حازم صلاح الدين حميدان عيد": "2026-04-24",
    "شريف مصطفى عتيق السعدي": None,
    "فادي احمد نواش هنداوي": "2026-04-30",
    "فايز عبدالرحيم علي المرايات": None,
}

# PD-430 (4): the two hand-written rows with no DATA match. r14's name's tokens are
# REORDERED in DATA (`analysis/verification-analysis.md:325`), so a token-set match
# recovers its DATA grid; r457 is absent from DATA entirely and its SALARY day cells
# are read directly as the attendance input (`grid_source: hand_cells`). No other row
# is touched: a row whose day cells are formulas stays as today.
TOKEN_MATCH_ROWS = {14}
HAND_GRID_ROWS = {14, 457}

CHANNEL_CODES = {
    "علاونة": "exchange_house",
    "نقدي": "cash",
    "بنك": "bank",
    "على راتبه": "transferred_على_راتبه",
    "موقف": "موقف",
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
    return re.sub(r"\s+", " ", name).strip()


def _person_key(row: int, name: str) -> str:
    return f"{UNIT_SLUG}:{row}:{_normalise(name)}"


def _num(value: Any) -> float:
    if isinstance(value, bool):
        return 1.0 if value else 0.0
    if isinstance(value, (int, float)):
        return float(value)
    return 0.0


def _data_layer(formula_ws: Any, dropped: list[dict[str, Any]]) -> dict[str, dict[str, Any]]:
    """Reproduce SUMIF/ XLOOKUP over the RAW `DATA` cells, keyed by exact name."""
    table: dict[str, dict[str, Any]] = {}
    for row in range(D_FIRST, D_LAST + 1):
        raw_name = formula_ws.cell(row=row, column=D_NAME).value
        if not isinstance(raw_name, str) or not raw_name.strip():
            continue
        name = _normalise(raw_name)
        entry = table.setdefault(name, {"hours_by_day": {}, "profession": None, "rate": None})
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
            if reason is not None:
                dropped.append(
                    {
                        "cell": cell.coordinate,
                        "reason": reason,
                        "file_value": as_text(raw),
                    }
                )
                continue
            key = str(day)
            entry["hours_by_day"][key] = entry["hours_by_day"].get(key, 0) + seconds
        if entry["profession"] is None:
            entry["profession"] = as_text(formula_ws.cell(row=row, column=D_PROF).value)
        if entry["rate"] is None:
            entry["rate"] = formula_ws.cell(row=row, column=D_RATE).value
    return table


def _salary_hand_grid(
    formula_ws: Any, row: int, dropped: list[dict[str, Any]]
) -> dict[str, int]:
    """A hand-written SALARY row's own day cells as the attendance input (PD-430 (4)).

    The SAME rule as `_data_layer`: a formula cell is dropped with
    `formula_in_input_region`; an empty/`PH` cell is skipped; a non-exact hours cell
    is dropped with its reason. The hand-typed cells ARE the subject, never the outcome.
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
        if reason is not None:
            dropped.append(
                {"cell": cell.coordinate, "reason": reason, "file_value": as_text(raw)}
            )
            continue
        grid[str(day)] = grid.get(str(day), 0) + seconds
    return grid


def _employees(
    formula_ws: Any,
    value_ws: Any,
    data_layer: dict[str, dict[str, Any]],
    dropped: list[dict[str, Any]],
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    employees: list[dict[str, Any]] = []
    person_map: dict[str, Any] = {}
    for row in range(S_FIRST, S_LAST + 1):
        raw_name = formula_ws.cell(row=row, column=S_NAME).value
        if not isinstance(raw_name, str) or not raw_name.strip():
            continue
        name = _normalise(raw_name)
        source = data_layer.get(name)
        matched_data_name: str | None = None
        if source is None and row in TOKEN_MATCH_ROWS:
            # PD-430 (4): r14's name's tokens are reordered in DATA — a unique
            # same-token-set DATA row is the same person; DATA is the input.
            tokens = set(name.split())
            candidates = [
                data_name for data_name in data_layer if set(data_name.split()) == tokens
            ]
            if len(candidates) == 1:
                matched_data_name = candidates[0]
                source = data_layer[matched_data_name]
                person_map[matched_data_name] = {
                    "person_key": _person_key(row, name),
                    "note": (
                        f"r{row}: the DATA spelling of this person's name (tokens reordered) — "
                        "the grid is read from DATA (analysis/verification-analysis.md:325)"
                    ),
                }
        if source is None:
            source = {"hours_by_day": {}, "profession": None, "rate": None}
        hours_by_day = dict(source["hours_by_day"])
        grid_source: str | None = None
        if row in HAND_GRID_ROWS and matched_data_name is None:
            # PD-430 (4): no DATA row — the SALARY row's own hand-typed day cells ARE
            # the attendance input (the ledger keeps them as the يدوية (a) evidence).
            hours_by_day = _salary_hand_grid(formula_ws, row, dropped)
            grid_source = "hand_cells"
        if row in HAND_GRID_ROWS:
            read_seconds = sum(hours_by_day.values())
            an_seconds, _an_reason = hours_to_seconds(
                value_ws.cell(row=row, column=S_AN).value
            )
            print(
                f"  shutdown r{row} ({name}): hours_by_day = {read_seconds} s "
                f"({read_seconds / 3600:g} h) vs file AN = "
                f"{as_text(value_ws.cell(row=row, column=S_AN).value)} h "
                f"({'MATCH' if an_seconds == read_seconds else 'MISMATCH'})"
            )

        # RULE 1: the daily rate is a RAW cell when hand-written, else the RAW
        # `DATA` rate the XLOOKUP would have read — never the formula's cached value.
        rate_formula = formula_ws.cell(row=row, column=S_RATE)
        if _is_formula(rate_formula.value):
            rate_value = source["rate"]
        else:
            rate_value = rate_formula.value
            if _is_formula(rate_value):
                rate_value = None

        prof_formula = formula_ws.cell(row=row, column=S_PROF)
        profession = (
            source["profession"] if _is_formula(prof_formula.value) else as_text(prof_formula.value)
        )
        channel = formula_ws.cell(row=row, column=S_BA).value

        worked = sorted(int(day) for day, seconds in hours_by_day.items() if seconds > 0)
        if row in GHOST_ROWS:
            person_map.setdefault(name, {"person_key": None, "note": GHOST_NOTES[row]})
        else:
            person_map.setdefault(name, _person_key(row, name))

        employee: dict[str, Any] = {
            "person_key": name,
            "source_row": row,
            "attendance_type": "يوميات",
            "pay_rate_kind": "daily",
            "pay_rate": as_text(rate_value),
            "pattern_code": None,
            "hours_per_day": 12,
            "rest_weekdays": [],
            "worked_days": worked,
            "hours_by_day": hours_by_day,
            "public_holidays": [],
            "profession": profession,
            "channel": as_text(channel),
        }
        if grid_source is not None:
            # PD-430 (4): the hand-typed DAY cells ARE the attendance input.
            employee["grid_source"] = grid_source
        employees.append(employee)

    _resolve_twins(person_map)
    return employees, person_map


def _resolve_twins(person_map: dict[str, Any]) -> None:
    for name in list(person_map):
        if not re.search(r"1$", name):
            continue
        base = name[:-1].strip()
        if base in person_map and isinstance(person_map[base], str):
            person_map[name] = {
                "person_key": person_map[base],
                "rate_change_effective_from": TWIN_EFFECTIVE_FROM.get(base),
                "note": "twins row — split by a «1» suffix in the sheet; the memo date is carried here",
            }


def _expected_cells(
    formula_ws: Any, value_ws: Any, employees: list[dict[str, Any]]
) -> dict[str, str]:
    cells: dict[str, str] = {}
    for employee in employees:
        row = employee["source_row"]
        name = employee["person_key"]
        for code in EXPECTED_COLUMNS:
            col = openpyxl.utils.column_index_from_string(code)
            if not _is_formula(formula_ws.cell(row=row, column=col).value):
                continue
            value = value_ws.cell(row=row, column=col).value
            if value is None:
                continue
            cells[f"{name}:{code}"] = as_text(value)  # type: ignore[assignment]
    return cells


def _manual_rate_exceptions(
    formula_ws: Any,
    value_ws: Any,
    employees: list[dict[str, Any]],
    data_layer: dict[str, dict[str, Any]],
) -> list[dict[str, Any]]:
    exceptions: list[dict[str, Any]] = []
    for employee in employees:
        row = employee["source_row"]
        cell = formula_ws.cell(row=row, column=S_RATE)
        if _is_formula(cell.value):
            continue
        file_value = _num(value_ws.cell(row=row, column=S_RATE).value)
        source = data_layer.get(employee["person_key"], {}).get("rate")
        rule = _num(source)
        if file_value == rule:
            continue
        hours = _num(value_ws.cell(row=row, column=S_AN).value)
        delta = (file_value - rule) / 12.0 * hours
        exceptions.append(
            {
                "cell": f"D{row}",
                "person_key": employee["person_key"],
                "column": "D",
                "kind": "يدوية",
                "file_value": as_text(value_ws.cell(row=row, column=S_RATE).value),
                "rule_value": as_text(rule),
                "delta": as_text(delta),
                "source": "report",
            }
        )
    return exceptions


def _manual_grid_exceptions(
    formula_ws: Any,
    value_ws: Any,
    employees: list[dict[str, Any]],
    data_layer: dict[str, dict[str, Any]],
) -> list[dict[str, Any]]:
    exceptions: list[dict[str, Any]] = []
    for employee in employees:
        row = employee["source_row"]
        derived = data_layer.get(employee["person_key"], {}).get("hours_by_day", {})
        for day, code in enumerate(DAY_COLUMNS, start=1):
            cell = formula_ws.cell(row=row, column=DAY0 + day - 1)
            if _is_formula(cell.value):
                continue
            raw = value_ws.cell(row=row, column=DAY0 + day - 1).value
            if raw is None:
                continue
            file_value = _num(raw)
            rule = _num(derived.get(str(day), 0)) / 3600.0
            if file_value == rule:
                continue
            exceptions.append(
                {
                    "cell": f"{code}{row}",
                    "person_key": employee["person_key"],
                    "column": code,
                    "kind": "يدوية",
                    "file_value": as_text(raw),
                    "rule_value": as_text(rule),
                    "delta": as_text(file_value - rule),
                    "source": "report",
                }
            )
    return exceptions


def _manual_ledger_exceptions(
    formula_ws: Any,
    value_ws: Any,
    employees: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    exceptions: list[dict[str, Any]] = []
    for employee in employees:
        row = employee["source_row"]
        name = employee["person_key"]
        for code, col in (("AR", S_AR), ("AS", S_AS)):
            if _is_formula(formula_ws.cell(row=row, column=col).value):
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


def _advances(
    formula_wb: Any, employee_names: set[str], dropped: list[dict[str, Any]]
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    matched: list[dict[str, Any]] = []
    unmatched_count = 0
    unmatched_total = 0.0
    if VOUCHERS in formula_wb.sheetnames:
        ws = formula_wb[VOUCHERS]
        for row in range(ADV_FIRST, ADV_LAST + 1):
            raw_name = ws.cell(row=row, column=2).value
            amount = ws.cell(row=row, column=3).value
            if not isinstance(raw_name, str) or not raw_name.strip():
                continue
            name = _normalise(raw_name)
            if name in employee_names:
                matched.append({"person_key": name, "amount": as_text(amount)})
            else:
                unmatched_count += 1
                unmatched_total += _num(amount)
    return matched, {"unmatched_count": unmatched_count, "unmatched_total": unmatched_total}


def _undeducted_voucher_cells(
    employees: list[dict[str, Any]], advances: list[dict[str, Any]], expected_cells: dict[str, str]
) -> list[dict[str, Any]]:
    """PD-443: AU/AR accepted entries for a worker with vouchers and a BLANK manual AR."""
    from collections import defaultdict
    from decimal import Decimal

    vouchers: dict[str, Decimal] = defaultdict(Decimal)
    for advance in advances:
        vouchers[advance["person_key"]] += Decimal(advance["amount"])
    out: list[dict[str, Any]] = []
    for employee in employees:
        name = employee["person_key"]
        total = vouchers.get(name)
        if not total:
            continue
        # `AR` is not an expected column here; `AT` (the row's deductions total) is. The
        # file deducted LESS than the ledger's vouchers ⇒ at least one voucher went undeducted.
        at = expected_cells.get(f"{name}:AT")
        withheld = Decimal(at) if at not in (None, "") else Decimal(0)
        if withheld >= total:
            continue
        reason = (
            f"SALARY!AT withholds {withheld} for a worker whose voucher ledger (السلف المصدر) holds "
            f"{total} JOD: the manual advance column left vouchers undeducted (تحقق برمجي «دورة "
            "السلف» — AR carries no VLOOKUP/SUMIF, the file's Σ withheld 25,750 ≠ 19,280 "
            "vouchered); the engine deducts the seeded vouchers (spec §2.9), so AU differs by "
            "exactly the vouchers. File rule, not an engine defect."
        )
        value = expected_cells.get(f"{name}:AU")
        if value is None:
            continue
        out.append(
            {
                "person_key": name,
                "column": "AU",
                "reason": reason,
                "file_value": value,
                "rule": "advance_repayment from the voucher ledger (spec §2.9)",
            }
        )
    return out


def _aggregate_manual_exceptions(formula_wb: Any) -> list[dict[str, Any]]:
    exceptions: list[dict[str, Any]] = []
    if AGGREGATE not in formula_wb.sheetnames:
        return exceptions
    ws = formula_wb[AGGREGATE]
    for row in range(AGG_FIRST, AGG_LAST + 1):
        raw_name = ws.cell(row=row, column=2).value
        if not isinstance(raw_name, str) or not raw_name.strip():
            continue
        name = _normalise(raw_name)
        cell = ws.cell(row=row, column=3)
        if _is_formula(cell.value):
            continue
        value = cell.value
        kind = "محذوفة" if value is None else "يدوية"
        exceptions.append(
            {
                "cell": f"السلف تجميع!C{row}",
                "person_key": name,
                "column": "C",
                "kind": kind,
                "file_value": as_text(value),
                "rule_value": None,
                "delta": None,
                "source": "report",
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

        data_layer = _data_layer(formula_wb[DATA], dropped)
        employees, person_map = _employees(formula_ws, value_ws, data_layer, dropped)

        expected_cells = _expected_cells(formula_ws, value_ws, employees)
        exceptions = _manual_rate_exceptions(formula_ws, value_ws, employees, data_layer)
        exceptions += _manual_grid_exceptions(formula_ws, value_ws, employees, data_layer)
        exceptions += _manual_ledger_exceptions(formula_ws, value_ws, employees)

        # `DATA` rows hidden by the forgotten active filter (SUBTOTAL drops them)
        # and the 23 tail rows outside the AN/AO formula range.
        data_ws = formula_wb[DATA]
        for row in range(D_FIRST, 934):
            if getattr(data_ws.row_dimensions[row], "hidden", False):
                dropped.append(
                    {
                        "row": row,
                        "reason": "hidden_by_active_filter_subtotal_excludes_row",
                        "file_value": as_text(data_ws.cell(row=row, column=D_NAME).value),
                    }
                )
        for row in range(911, 934):
            if data_ws.cell(row=row, column=D_NAME).value is not None:
                dropped.append(
                    {
                        "row": row,
                        "reason": "data_tail_outside_AN_AO_formula_range_but_read_by_SUMIF",
                        "file_value": as_text(data_ws.cell(row=row, column=D_NAME).value),
                    }
                )
        for cell in ("Q940", "S940"):
            dropped.append(
                {
                    "cell": cell,
                    "reason": "scratch_cell_in_unnamed_row_inside_a_day_column",
                    "file_value": as_text(formula_wb[DATA][cell].value),
                }
            )
        dropped.append(
            {
                "row": 458,
                "reason": "totals_row_AP_SUBTOTAL_range_stops_at_453",
                "file_value": "191859.21",
            }
        )
        dropped.append(
            {
                "cell": "الدوام",
                "reason": "dead_mirror_sheet_grids_empty_except_D2",
                "file_value": as_text(formula_wb[MIRROR]["D2"].value),
            }
        )

        adv_matched, adv_stats = _advances(
            formula_wb, {employee["person_key"] for employee in employees}, dropped
        )
        agg_exceptions = _aggregate_manual_exceptions(formula_wb)
        exceptions += agg_exceptions

        # person_map must cover the aggregate-sheet names referenced by exceptions.
        for entry in agg_exceptions:
            if entry["person_key"] not in person_map:
                person_map[entry["person_key"]] = {
                    "person_key": None,
                    "note": "advance-aggregation row with no All-(Salary) employee row",
                }

        exceptions.sort(key=lambda entry: (entry["source"], entry["cell"]))
        column_map: dict[str, Any] = {
            code: (line_type if line_type else None) for code, (line_type, _) in COLUMNS.items()
        }

        participants = [
            {
                "person_key": employee["person_key"],
                "personal_daily_rate": employee["pay_rate"],
                "routing": (
                    "على_راتبه"
                    if employee["channel"] == "على راتبه"
                    else "direct"
                ),
                "source_row": employee["source_row"],
            }
            for employee in employees
        ]

        cycle = {
            "kind": "free_date",
            "period_start": "2026-04-13",
            "period_end": "2026-05-17",
            "standard_day_hours": "12",
            "day_labels": DAY_LABELS,
            "halves": [
                {"year_month": "2026-04", "from": "2026-04-13", "to": "2026-04-30", "days": "18"},
                {"year_month": "2026-05", "from": "2026-05-01", "to": "2026-05-17", "days": "17"},
            ],
            "participants": participants,
            "work_package_ids": [],
        }

        profile: dict[str, Any] = {
            "unit": UNIT,
            "period": PERIOD,
            "legal_entity_code": f"CORPUS-{UNIT}",
            "ot_authorization_gate_from": "2026-08-01",
            "templates": {
                "pay_model": {
                    "code": "flat_cycle",
                    "parameters": {
                        "daily_rate": "pay_cycle_participation.personal_daily_rate",
                        "standard_day_hours": "12",
                        "note": "hours × rate ÷ 12; no premiums, BR-20 classification still ran",
                    },
                },
                "rest_proration": {"code": "none", "parameters": {"note": "no roster in the cycle"}},
                "holiday_allowance": {"code": "none", "parameters": {}},
                "allowance_proration": {"code": "none", "parameters": {}},
                "ss_policy": {
                    "code": "none_observed",
                    "parameters": {
                        "note": "AQ الضمان is empty in all 456 rows; coverage computed by the harness (row 7)",
                    },
                },
                "leave_policy": {"code": "none", "parameters": {}},
            },
            "column_map": column_map,
            "column_map_notes": {code: reason for code, (_, reason) in COLUMNS.items()},
            "person_map": person_map,
            "accepted_differences": [
                {
                    "reason": "advance column AR is manual (no formula); Σ withheld 25,750 vs 19,280 vouchered — the file's own «سلم لم توزع» 6,470 has no person rows (report §)",
                    "amount": "6470.00",
                },
                # PD-443 (18 Sep 2026): the per-person face of the same finding — a worker
                # whose vouchers the ledger holds while the manual AR cell is BLANK: the file
                # deducted nothing, the engine deducts the seeded vouchers (spec §2.9), and
                # the row's net differs by exactly the vouchers. File rule (تحقق برمجي
                # «دورة السلف»: «عمود السلف AR قيم يدوية بحتة»), not an engine defect.
                *_undeducted_voucher_cells(employees, adv_matched, expected_cells),
                {
                    "reason": "DATA!AZ (pasted price layer, 102,626.87) prices the same hours differently from the payroll formula AO (187,127.00); the payroll layer is authoritative for this fixture",
                    "amount": "84500.13",
                },
                {
                    "reason": "totals row AP SUBTOTAL range stops at 453, so rows 454–457 (581.08) are outside the gross total while inside the net total",
                    "amount": "581.08",
                },
                {
                    "reason": "the memo date for a rate change is paid at the OLD rate on the effective day itself (report: −20.00 twice)",
                    "amount": "40.00",
                },
                {
                    "reason": "118 of 456 workers have no April memo (May المباشرات missing) so their daily rate has no source document in the pack",
                    "amount": None,
                },
                {
                    "reason": "26 person-day cells are filled from two DATA source lines (SUMIF adds them): 275.5 h above the highest single record; the system's over_16h_person_day queue items are the expected outcome (spec §6.3 RULE 3)",
                    "amount": "275.5",
                },
            ],
            "input_truth_label": INPUT_TRUTH_LABEL,
        }

        return UnitExtract(
            unit=UNIT,
            inputs={
                "roster_patterns": [],
                "employees": employees,
                "leave_ledgers": [],
                "advances": adv_matched,
                "advance_reconciliation": {
                    "vouchers_total": "19280.00",
                    "withheld_total": "25750.00",
                    "gap": "6470.00",
                },
                "ss_pots": [],
                "channels": [
                    {
                        "person_key": employee["person_key"],
                        "channel": employee["channel"],
                        "channel_code": CHANNEL_CODES.get(employee["channel"] or "", None),
                    }
                    for employee in employees
                ],
                "cycle": cycle,
                "holidays": [],
                "day_labels": DAY_LABELS,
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
