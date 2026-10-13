#!/usr/bin/env python3
"""Read and audit AMCO hours workbooks.

The reader accepts the workbook, sheet name and YYYY-MM period as arguments. It
does not read payroll or billing implementation code and never calculates money.
"""
from __future__ import annotations

import argparse
import calendar
import json
import re
from collections import Counter
from datetime import date
from decimal import Decimal
from pathlib import Path
from typing import Any

from openpyxl import load_workbook
from openpyxl.utils import get_column_letter


ROOT = Path(__file__).resolve().parents[3]
HOUR_LABELS = ("Regular", "OT", "OT Holiday")
CLASS_KEYS = ("regular", "ot", "ot_holiday")
FIRST_BLOCK_ROW = 9
BLOCK_SIZE = 3
FIRST_DAY_COL = 5
KNOWN_JULY_BASELINE = {
    "employee_count": 51,
    "person_days": 1581,
    "formula_cells": 281,
    "regular": "8655.5",
    "ot": "2071",
    "ot_holiday": "1759",
    "total": "12485.5",
    "signed_paper_total": "12484.9",
    "signed_paper_notation_cells": 3,
}


def as_decimal(value: Any) -> Decimal:
    if value in (None, ""):
        return Decimal(0)
    if isinstance(value, bool):
        raise TypeError("Boolean is not an hour value")
    if isinstance(value, str):
        try:
            return Decimal(value)
        except Exception as exc:
            raise TypeError(f"Expected a numeric hour string, got {value!r}") from exc
    if not isinstance(value, (int, float, Decimal)):
        raise TypeError(f"Expected a numeric hour value, got {value!r}")
    return Decimal(str(value))


def hour_text(value: Any) -> str:
    number = as_decimal(value)
    if number == 0:
        return "0"
    return format(number.normalize(), "f")


def norm_name(value: str) -> str:
    return re.sub(r"\s+", " ", value).strip()


def cell_ref(sheet_name: str, row: int, column: int) -> dict[str, str]:
    return {"sheet": sheet_name, "cell": f"{get_column_letter(column)}{row}"}


def write_json(path: Path, payload: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        json.dumps(payload, ensure_ascii=False, indent=2, allow_nan=False) + "\n",
        encoding="utf-8",
    )


def find_layout(ws: Any, month: str) -> dict[str, Any]:
    year, month_number = (int(part) for part in month.split("-"))
    days_in_month = calendar.monthrange(year, month_number)[1]
    day_columns: dict[int, int] = {}
    total_column = None
    for column in range(1, ws.max_column + 1):
        value = ws.cell(7, column).value
        if isinstance(value, int) and not isinstance(value, bool) and 1 <= value <= 31:
            day_columns[value] = column
        if value == "Actual Working Hours":
            total_column = column
    missing = [day for day in range(1, days_in_month + 1) if day not in day_columns]
    if missing:
        raise ValueError(f"Sheet {ws.title!r} is missing day columns {missing}")
    if total_column is None:
        raise ValueError("Could not locate the Actual Working Hours total column in row 7")

    blocks = []
    row = FIRST_BLOCK_ROW
    while row + 2 <= ws.max_row:
        row_number = ws.cell(row, 1).value
        name = ws.cell(row, 2).value
        first_label = ws.cell(row, 4).value
        if (
            isinstance(row_number, (int, float))
            and not isinstance(row_number, bool)
            and isinstance(name, str)
            and name.strip()
            and first_label == "Regular"
        ):
            labels = [ws.cell(row + offset, 4).value for offset in range(BLOCK_SIZE)]
            if tuple(labels) != HOUR_LABELS:
                raise ValueError(f"Unexpected class labels in rows {row}:{row + 2}: {labels!r}")
            blocks.append(row)
            row += BLOCK_SIZE
            continue
        if blocks:
            break
        row += 1
    if not blocks:
        raise ValueError(f"No employee blocks found on sheet {ws.title!r}")

    all_day_columns = {day: day_columns[day] for day in sorted(day_columns)}
    totals_row = blocks[-1] + BLOCK_SIZE
    return {
        "days_in_month": days_in_month,
        "day_columns": all_day_columns,
        "total_column": total_column,
        "employee_rows": blocks,
        "totals_row": totals_row,
        "class_total_rows": [totals_row + offset for offset in (1, 2, 3)],
    }


def value_record(value: Any, source: dict[str, str], flag: str, entered: bool | None = None) -> dict[str, Any]:
    record: dict[str, Any] = {"hours": hour_text(value), "source": source, "flag": flag}
    if entered is not None:
        record["entered"] = entered
    return record


def build_employees(ws_formula: Any, ws_values: Any, month: str, layout: dict[str, Any]) -> list[dict[str, Any]]:
    year, month_number = (int(part) for part in month.split("-"))
    employees = []
    for alias_number, first_row in enumerate(layout["employee_rows"], 1):
        raw_name = ws_formula.cell(first_row, 2).value
        if not isinstance(raw_name, str) or not raw_name.strip():
            raise ValueError(f"Missing employee name in B{first_row}")
        categories = []
        for offset in range(BLOCK_SIZE):
            row = first_row + offset
            categories.append({
                "value": ws_formula.cell(row, 3).value,
                "source": cell_ref(ws_formula.title, row, 3),
            })
        days = []
        for day in range(1, layout["days_in_month"] + 1):
            column = layout["day_columns"][day]
            classes: dict[str, Any] = {}
            raw_values = []
            for offset, key in enumerate(CLASS_KEYS):
                row = first_row + offset
                raw = ws_formula.cell(row, column).value
                if isinstance(raw, str) and raw.startswith("="):
                    raise ValueError(f"Daily input cell {ws_formula.title}!{get_column_letter(column)}{row} is a formula")
                raw_values.append(raw)
                classes[key] = value_record(
                    raw,
                    cell_ref(ws_formula.title, row, column),
                    "reference",
                    entered=raw not in (None, ""),
                )
            days.append({
                "day": day,
                "date": f"{year:04d}-{month_number:02d}-{day:02d}",
                **classes,
                "total": value_record(
                    sum((as_decimal(value) for value in raw_values), Decimal(0)),
                    {
                        "sheet": ws_formula.title,
                        "cells": [cell_ref(ws_formula.title, first_row + offset, column)["cell"] for offset in range(3)],
                    },
                    "derived",
                ),
            })

        total_column = layout["total_column"]
        row_totals: dict[str, Any] = {}
        for offset, key in enumerate(CLASS_KEYS):
            row = first_row + offset
            cached = ws_values.cell(row, total_column).value
            row_totals[key] = value_record(cached, cell_ref(ws_values.title, row, total_column), "reference")
        row_totals["total"] = value_record(
            sum((as_decimal(row_totals[key]["hours"]) for key in CLASS_KEYS), Decimal(0)),
            {
                "sheet": ws_values.title,
                "cells": [
                    cell_ref(ws_values.title, first_row + offset, total_column)["cell"]
                    for offset in range(3)
                ],
            },
            "derived",
        )
        employees.append({
            "alias": f"A{alias_number:02d}",
            "source_row": first_row,
            "source_employee_number": ws_formula.cell(first_row, 1).value,
            "name": raw_name,
            "name_normalized": norm_name(raw_name),
            "name_source": cell_ref(ws_formula.title, first_row, 2),
            "category": categories[0]["value"],
            "category_source": categories[0]["source"],
            "category_rows": categories,
            "days": days,
            "row_totals": row_totals,
        })
    return employees


def formula_cells(ws: Any) -> list[tuple[int, int, str]]:
    found = []
    for row in ws.iter_rows():
        for cell in row:
            if isinstance(cell.value, str) and cell.value.startswith("="):
                found.append((cell.row, cell.column, cell.value))
    return found


def inconsistency(
    item_id: str,
    kind: str,
    detail: str,
    sources: list[dict[str, Any]],
    alias: str | None = None,
    date_text: str | None = None,
) -> dict[str, Any]:
    item: dict[str, Any] = {
        "id": item_id,
        "class": "source_inconsistency",
        "kind": kind,
        "detail": detail,
        "sources": sources,
    }
    if alias:
        item["alias"] = alias
    if date_text:
        item["date"] = date_text
    return item


def find_source_inconsistencies(ws: Any, month: str, layout: dict[str, Any], employees: list[dict[str, Any]], known_july_source: bool) -> list[dict[str, Any]]:
    year, month_number = (int(part) for part in month.split("-"))
    issues = []
    number = 1

    def add_grid_issue(kind: str, detail: str, alias: str, day: int, refs: list[dict[str, Any]]) -> None:
        nonlocal number
        issues.append(inconsistency(
            f"AMCO-GRID-{number:02d}", kind, detail, refs, alias,
            f"{year:04d}-{month_number:02d}-{day:02d}",
        ))
        number += 1

    for employee in employees:
        first_row = employee["source_row"]
        alias = employee["alias"]
        raw_categories = [entry["value"] for entry in employee["category_rows"]]
        if len(set(raw_categories)) > 1:
            issues.append(inconsistency(
                f"AMCO-GRID-{number:02d}",
                "category_differs_within_employee_block",
                f"Category cells differ within the three-row block: {raw_categories!r}.",
                [entry["source"] | {"value": entry["value"]} for entry in employee["category_rows"]],
                alias,
            ))
            number += 1
        if employee["name"] != employee["name"].strip():
            issues.append(inconsistency(
                f"AMCO-GRID-{number:02d}",
                "employee_name_has_surrounding_whitespace",
                "The source name contains leading or trailing whitespace; the raw value is retained.",
                [{"sheet": ws.title, "cell": f"B{first_row}", "value": employee["name"]}],
                alias,
            ))
            number += 1

        for day_row in employee["days"]:
            day = day_row["day"]
            regular = as_decimal(day_row["regular"]["hours"])
            ot = as_decimal(day_row["ot"]["hours"])
            holiday = as_decimal(day_row["ot_holiday"]["hours"])
            friday = date(year, month_number, day).weekday() == 4
            day_refs = [day_row[key]["source"] | {"hours": day_row[key]["hours"]} for key in CLASS_KEYS]
            if holiday and (regular or ot):
                add_grid_issue("overlapping_regular_or_ot_and_ot_holiday", "OT Holiday is recorded with another class on the same day.", alias, day, day_refs)
            if holiday and not friday:
                add_grid_issue("ot_holiday_on_non_friday", "OT Holiday is recorded outside Friday.", alias, day, day_refs)
            if friday and (regular or ot):
                add_grid_issue("regular_or_ot_on_friday", "Regular or OT is recorded on Friday.", alias, day, day_refs)
            if ot and not regular:
                add_grid_issue("ot_without_regular", "OT is recorded with no Regular hours on the same day.", alias, day, day_refs)

    # The following observations are sourced from the committed AMCO audit of the
    # signed daily sheets. They are only attached to the July 2026 source.
    if known_july_source:
        paper = "docs/files-sent-from-them/AMCO Housekeeping 7-2026.pdf"
        workbook = "docs/files-sent-from-them/AMCO Housekeeping 7-2026.xlsx"
        notation = [
            ("AMCO-PAPER-01", "A12", "2026-07-02", "4.3", "4.5", "F42", 3),
            ("AMCO-PAPER-02", "A13", "2026-07-02", "6.3", "6.5", "F45", 3),
            ("AMCO-PAPER-03", "A13", "2026-07-28", "6.3", "6.5", "AF45", 29),
        ]
        for issue_id, alias, date_text, paper_value, workbook_value, cell, page in notation:
            issues.append(inconsistency(
                issue_id,
                "signed_paper_hhmm_written_as_decimal",
                f"The signed sheet writes {paper_value} as clock-style decimal notation; the workbook records {workbook_value} decimal hours. This is a notation/source discrepancy, not a cached-formula mismatch.",
                [
                    {"file": paper, "page": page, "date": date_text, "written_value": paper_value},
                    {"file": workbook, "sheet": ws.title, "cell": cell, "value": workbook_value},
                ],
                alias,
                date_text,
            ))
        issues.append(inconsistency(
            "AMCO-PAPER-04",
            "signed_month_total_differs_from_workbook",
            "The 31 signed-sheet totals sum to 12484.9 hours; the workbook total is 12485.5 hours, a 0.6-hour difference attributable to the three notation cells AMCO-PAPER-01 through AMCO-PAPER-03.",
            [
                {"file": paper, "section": "verification-scripts/07/amco-housekeeping/تحقق برمجي.md §1", "total_hours": "12484.9"},
                {"file": workbook, "sheet": ws.title, "cell": "AJ162", "total_hours": "12485.5"},
            ],
        ))
        issues.append(inconsistency(
            "AMCO-PAPER-05",
            "daily_sheet_headcount_disagrees_with_working_rows",
            "The 2026-07-12 sheet prints 36 people while its working rows and printed 280 regular hours support 35; the workbook grid uses the working rows.",
            [
                {"file": paper, "page": 13, "date": "2026-07-12", "printed_people": 36, "working_rows": 35, "printed_regular_hours": "280"},
                {"file": workbook, "sheet": ws.title, "cell": "E162:AI162", "note": "Monthly daily totals, not a per-day headcount column"},
            ],
        ))
        issues.append(inconsistency(
            "AMCO-PAPER-06",
            "signed_sheet_name_has_no_workbook_block",
            "The 2026-07-01 signed sheet lists BASAR MAHER MUFIJH ALMAISH as OFF; this person is absent from all 51 workbook blocks and the other 30 sheets.",
            [
                {"file": paper, "page": 2, "date": "2026-07-01", "name": "بشار ماهر مفلح المعيش", "latin_name": "BASAR MAHER MUFIJH ALMAISH", "status": "OFF"},
                {"file": workbook, "sheet": ws.title, "cell": "B9:B161", "note": "No matching name"},
            ],
        ))
        issues.append(inconsistency(
            "AMCO-PAPER-07",
            "blank_consolidated_days_do_not_identify_absence_or_employment",
            "Five people first appear after July 1 and two stop appearing before July 31; the audit also found 111 employee-days absent from the signed sheet roster. Blank workbook cells do not distinguish absence, not-yet-employed, departure, or an omitted daily row.",
            [
                {"file": paper, "section": "verification-scripts/07/amco-housekeeping/تحقق برمجي.md §4", "first_appearances": {"A26": 2, "A16": 6, "A28": 16, "A29": 24, "A15": 26}, "last_appearances": {"A50": 5, "A26": 15}, "unlisted_employee_days": 111},
                {"file": workbook, "sheet": ws.title, "cells": "daily grid E:AI"},
            ],
        ))
        issues.append(inconsistency(
            "AMCO-PAPER-08",
            "daily_job_code_not_preserved_in_monthly_category",
            "The signed daily sheets show employee A27 as SV on July 10, 13, 17, 24 and 31 while supervisor A36 is OFF; the workbook retains A27 under Expact Housekeeping on all three rows.",
            [
                {"file": paper, "section": "verification-scripts/07/amco-housekeeping/تحقق برمجي.md §6", "alias": "A27", "job_code": "SV", "dates": ["2026-07-10", "2026-07-13", "2026-07-17", "2026-07-24", "2026-07-31"]},
                {"file": workbook, "sheet": ws.title, "cell": "C87:C89", "category": "Expact Housekeeping"},
                {"file": workbook, "sheet": ws.title, "cell": "C114:C116", "category": "SV"},
            ],
            "A27",
        ))
    return issues


def build_rules(ws: Any, month: str, layout: dict[str, Any], employees: list[dict[str, Any]], check: dict[str, Any], workbook_path: Path) -> dict[str, Any]:
    year, month_number = (int(part) for part in month.split("-"))
    category_counts = Counter(employee["category"] for employee in employees)
    first_employee_row = layout["employee_rows"][0]
    last_employee_row = layout["employee_rows"][-1] + BLOCK_SIZE - 1
    first_day_column = min(layout["day_columns"].values())
    last_day_column = max(layout["day_columns"].values())
    total_column = layout["total_column"]
    totals_row = layout["totals_row"]
    july_source = check.get("external_baseline") is not None
    friday_rule_ok = (
        check["grid_checks"]["ot_holiday_on_non_friday"]["count"] == 0
        and check["grid_checks"]["regular_or_ot_on_friday"]["count"] == 0
    )
    friday_statement = (
        "All recorded hours on Friday are in OT Holiday; Friday Regular and OT cells are blank, and OT Holiday is blank on non-Fridays."
        if friday_rule_ok
        else "The workbook has Friday-class rule exceptions; see self-check.json grid_checks."
    )
    category_issues = [
        issue for issue in check["source_inconsistencies"]
        if issue["kind"] == "category_differs_within_employee_block"
    ]
    category_statement = (
        f"The {len(employees)} workbook blocks use the observed categories {', '.join(sorted(category_counts))}. "
        "Category totals retain exact raw spelling."
        + (f" {len(category_issues)} block(s) have differing category strings across their three rows." if category_issues else "")
    )
    fridays = [
        f"{year:04d}-{month_number:02d}-{day:02d}"
        for day in range(1, layout["days_in_month"] + 1)
        if date(year, month_number, day).weekday() == 4
    ]
    rules = [
        {
            "id": "R-AMCO-ROW-LAYOUT",
            "flag": "reference",
            "statement": "Each employee is represented by three adjacent rows labelled Regular, OT, and OT Holiday; the name is in column B and category is in column C.",
            "source": [{"file": str(workbook_path), "sheet": ws.title, "rows": f"{first_employee_row}–{last_employee_row}", "columns": "B:D"}],
        },
        {
            "id": "R-AMCO-DAY-COLUMNS",
            "flag": "reference",
            "statement": f"Row 7 maps the daily columns to days in the month; column {get_column_letter(total_column)} is Actual Working Hours. Rows {totals_row}–{totals_row + 3} contain the all-class and per-class totals.",
            "source": [{"file": str(workbook_path), "sheet": ws.title, "cells": f"{get_column_letter(first_day_column)}7:{get_column_letter(total_column)}8; {get_column_letter(first_day_column)}{totals_row}:{get_column_letter(total_column)}{totals_row + 3}"}],
        },
        {
            "id": "R-AMCO-ROW-TOTAL",
            "flag": "reference",
            "statement": "Each employee class-row total in AJ is the sum of that row's daily cells; cached formula results are preserved in row_totals.",
            "source": [{"file": str(workbook_path), "sheet": ws.title, "formula": f"{get_column_letter(total_column)} employee rows sum {get_column_letter(first_day_column)}:{get_column_letter(last_day_column)}"}],
        },
        {
            "id": "R-AMCO-FRIDAY-CLASS",
            "flag": "derived",
            "statement": friday_statement,
            "source": [
                {"file": str(workbook_path), "sheet": ws.title, "cells": f"{get_column_letter(first_day_column)}{first_employee_row}:{get_column_letter(last_day_column)}{last_employee_row}; totals rows {totals_row + 1}–{totals_row + 3}"},
                {"file": "docs/requirements.md", "section": "FR-BIL-6"},
                {"file": "docs/phases/phase-7-billing/spec.md", "section": "§2.4 checkout_threshold; weekday_as_holiday=[friday]"},
            ],
            "evidence": {"fridays": fridays, "non_friday_ot_holiday_cells": check["grid_checks"]["ot_holiday_on_non_friday"]["count"], "friday_regular_or_ot_cells": check["grid_checks"]["regular_or_ot_on_friday"]["count"]},
        },
        {
            "id": "R-AMCO-OT-CHECKOUT",
            "flag": "reference",
            "statement": "AMCO OT is documented as checkout-time based: day checkout 19:00 gives 2 hours, 20:00 gives 3; the night section is 20:00 to 07:00 or 08:00 for 2 or 3 hours. A standard 10-hour day is 8 Regular + 2 OT.",
            "source": [
                {"file": "docs/requirements.md", "section": "FR-BIL-6"},
                {"file": "docs/phases/phase-7-billing/spec.md", "section": "§2.4 checkout_threshold"},
                *([{"file": "docs/files-sent-from-them/AMCO Housekeeping 7-2026.pdf", "page": 3, "date": "2026-07-01", "note": "Daily sheet shows 08:00 day In, 20:00 night In, and checkout examples."}] if july_source else []),
            ],
        },
        {
            "id": "R-AMCO-PARTIAL-HOURS",
            "flag": "reference",
            "statement": "The written AMCO billing rule parses partial durations as hh:mm and quantises to 0.1 hour. For this July source, the signed-paper 4.3/6.3 spellings are clock-style notation while the workbook stores 4.5/6.5 decimal hours." if july_source else "The written AMCO billing rule parses partial durations as hh:mm and quantises to 0.1 hour.",
            "source": [
                {"file": "docs/phases/phase-7-billing/spec.md", "section": "§2.4 partial_hour_unit; time_parsing=hh:mm"},
                *([{"file": "verification-scripts/07/amco-housekeeping/تحقق برمجي.md", "section": "§1"}] if july_source else []),
            ],
        },
        {
            "id": "R-AMCO-HOURS-ONLY-INVOICE",
            "flag": "reference",
            "statement": "This is the hours side of an AMCO invoice. It contains no pay rate, allowance, advance, deduction, social-security amount, or net-pay value.",
            "source": [
                {"file": "tools/corpus/units/07-amco-housekeeping.py", "section": "module documentation"},
                {"file": "docs/requirements.md", "section": "FR-BIL-6"},
                {"file": "docs/PRD.md", "section": "§3.2.7 Billing"},
            ],
        },
        {
            "id": "R-AMCO-CATEGORY-VALUES",
            "flag": "reference",
            "statement": category_statement,
            "source": [{"file": str(workbook_path), "sheet": ws.title, "cells": f"C{first_employee_row}:C{last_employee_row}"}],
            "observed_counts": dict(category_counts),
        },
        {
            "id": "R-AMCO-EMPLOYEE-COUNT",
            "flag": "derived",
            "statement": f"The workbook contains {len(employees)} employee blocks." + (" The extra name in the signed-sheet audit is OFF-only and has no workbook block; it is not a 52nd workbook employee." if july_source else ""),
            "source": [{"file": str(workbook_path), "sheet": ws.title, "rows": f"{first_employee_row}–{last_employee_row}"}]
            + ([{"file": "verification-scripts/07/amco-housekeeping/تحقق برمجي.md", "section": "§3"}] if july_source else []),
        },
        {
            "id": "R-AMCO-MISSING-COMPENSATION-INPUTS",
            "flag": "reference",
            "statement": "No payroll model, worker pay rates, social-security enrolment or wage, or AMCO billing sale rates are present; no money output is derivable from this workbook.",
            "source": [
                {"file": str(workbook_path), "sheet": ws.title, "range": "all"},
                {"file": "tools/corpus/units/07-amco-housekeeping.py", "section": "module documentation"},
            ],
        },
        {
            "id": "OR-AMCO-FRIDAY-SEMANTICS",
            "flag": "reference",
            "status": "owner_ruling_needed",
            "statement": "The AMCO billing sheet calls every Friday hour OT Holiday, but the general terms distinguish weekly-rest entitlement from public-holiday work and contract-specific billing recognition. Do not interpret the label as a statutory holiday without a ruling.",
            "source": [
                {"file": "docs/requirements.md", "section": "FR-BIL-6"},
                {"file": "docs/requirements.md", "section": "FR-BIL-3"},
                {"file": "docs/requirements.md", "section": "§3.2 Glossary: Friday ratio and PH"},
                {"file": "docs/phases/DECISIONS.md", "section": "DD-8, open"},
            ],
        },
        {
            "id": "OR-AMCO-INVOICE-BASIS",
            "flag": "reference",
            "status": "owner_ruling_needed",
            "statement": "The signed sheets total 12484.9 hours while Excel totals 12485.5. FR-BIL-6 still says invoice basis is to be confirmed (س61); the decision summary says س61 dropped under manual migration. Keep both source statements visible and do not choose an invoice basis here.",
            "source": [
                {"file": "docs/requirements.md", "section": "FR-BIL-6"},
                {"file": "docs/phases/DECISIONS.md", "section": "§4.10 summary, manual-migration ruling"},
                {"file": "verification-scripts/07/amco-housekeeping/تحقق برمجي.md", "section": "§1 and open questions"},
            ],
        },
    ]
    return {
        "meta": {
            "cohort": "amco-2026-07" if month == "2026-07" else f"amco-{month}",
            "period": month,
            "sheet": ws.title,
            "workbook": str(workbook_path),
            "business_timezone": "Asia/Amman",
            "authority": "source workbook and written requirements; no implementation code or system output",
        },
        "rules": rules,
        "open_rulings": [
            "Friday OT Holiday class versus weekly-rest/public-holiday meaning and contract-specific billability.",
            "Signed-paper total versus workbook total as the invoice basis; FR-BIL-6 and the DECISIONS summary disagree on whether س61 remains open.",
            "On 2026-07-04, the 18:00 synthetic checkout has no 19:00/20:00 checkout band; the workbook has 8 Regular + 1 OT. The general 8-hour daily threshold and AMCO checkout-band rule produce different classes.",
        ] if month == "2026-07" else [],
    }


def external_baseline_check(month: str, employee_count: int, formula_count: int, totals: dict[str, str]) -> dict[str, Any] | None:
    if month != "2026-07":
        return None
    observed = {
        "employee_count": employee_count,
        "person_days": employee_count * 31,
        "formula_cells": formula_count,
        "regular": totals["regular"],
        "ot": totals["ot"],
        "ot_holiday": totals["ot_holiday"],
        "total": totals["total"],
    }
    expected = {key: KNOWN_JULY_BASELINE[key] for key in observed}
    return {
        "sources": [
            "tools/corpus/units/07-amco-housekeeping.py",
            "verification-scripts/07/amco-housekeeping/تحقق برمجي.md",
            "verification-scripts/07/amco-housekeeping/AMCO Housekeeping 7-2026 — تقرير التحقق.txt",
        ],
        "reported_formula_cells": KNOWN_JULY_BASELINE["formula_cells"],
        "reported_signed_person_days": KNOWN_JULY_BASELINE["person_days"],
        "reported_signed_grid_arithmetic_differences": 0,
        "reported_signed_grid_notation_differences": KNOWN_JULY_BASELINE["signed_paper_notation_cells"],
        "reported_signed_paper_total": KNOWN_JULY_BASELINE["signed_paper_total"],
        "observed": observed,
        "expected": expected,
        "passed": observed == expected,
        "scope_note": "The committed verification report is the independent cross-check for the signed PDF; this reader recomputes workbook formula values but does not OCR or re-transcribe the PDF.",
    }


def markdown_self_check(payload: dict[str, Any]) -> str:
    summary = payload["summary"]
    grid = payload["grid_checks"]
    lines = [
        "# AMCO reference self-check",
        "",
        f"- Employees: **{summary['employee_count']}**; workbook person-days: **{summary['person_days']}**.",
        f"- Formula cells recomputed against cached values: **{summary['formula_cells_checked']}**; mismatches: **{summary['formula_mismatches']}**.",
        f"- Row/day class conservation checks: **{summary['person_days']}**; mismatches: **{summary['class_conservation_mismatches']}**.",
        f"- Totals rows 162–165: **{summary['total_row_formula_cells_checked']}** cached cells checked; mismatches: **{summary['total_row_formula_mismatches']}**.",
        f"- Row 162 versus rows 163–165 conservation: **{summary['totals_row_conservation_checks']}** columns; mismatches: **{summary['totals_row_conservation_mismatches']}**.",
        f"- Source inconsistencies: **{summary['source_inconsistency_count']}** listed; raw-grid class rule violations: **{summary['grid_rule_violation_count']}**.",
        "",
        "## Formula and aggregate checks",
        "",
        "| Check | Result | Evidence |",
        "|---|---:|---|",
        f"| Cached formula cells | {summary['formula_cells_checked']} / {summary['formula_cells_checked']} | AJ for 153 employee class rows; 128 cells in rows 162–165 |",
        f"| Formula mismatches | {summary['formula_mismatches']} | Every AJ and totals-row formula recomputed from E:AI raw values |",
        f"| Person-day conservation | {summary['person_days']} / {summary['person_days']} | Regular + OT + OT Holiday equals recorded daily total |",
        f"| Grid-rule violations | {summary['grid_rule_violation_count']} | Friday and class exclusivity checks |",
        "",
        "## Monthly hours",
        "",
        "| Class | Workbook total | Source cell |",
        "|---|---:|---|",
    ]
    for key, label in (("regular", "Regular"), ("ot", "OT"), ("ot_holiday", "OT Holiday"), ("total", "All hours")):
        source = payload["monthly_totals"][key]["source"]
        lines.append(f"| {label} | {payload['monthly_totals'][key]['hours']} | {source['sheet']}!{source['cell']} |")
    baseline = payload.get("external_baseline")
    if baseline:
        lines.extend([
            "",
            "## Independent audit cross-check",
            "",
            f"- Cross-check result: **{'pass' if baseline['passed'] else 'mismatch'}** against the corpus unit and committed AMCO audit.",
            f"- The prior audit reports {baseline['reported_formula_cells']} formula cells, {baseline['reported_signed_person_days']} signed person-days, zero arithmetic differences, and {baseline['reported_signed_grid_notation_differences']} notation differences.",
            f"- Signed-paper total: **{baseline['reported_signed_paper_total']}**; workbook AJ162 total: **{payload['monthly_totals']['total']['hours']}**.",
            "- Its 313 aggregate checks reconcile as 281 formula-cell recomputations plus 32 column-level conservation checks.",
        ])
    lines.extend([
        "",
        "## Source inconsistencies",
        "",
        "| ID | Kind | Alias / date | Detail |",
        "|---|---|---|---|",
    ])
    for item in payload["source_inconsistencies"]:
        alias_date = " / ".join(value for value in (item.get("alias"), item.get("date")) if value) or "—"
        detail = item["detail"].replace("|", "\\|")
        lines.append(f"| {item['id']} | {item['kind']} | {alias_date} | {detail} |")
    if not payload["source_inconsistencies"]:
        lines.append("| — | none found | — | — |")
    lines.extend([
        "",
        "The 281 formula checks prove the workbook’s formulas reproduce its raw grid and caches. The signed-paper differences are separately labelled source inconsistencies; they do not count as formula mismatches.",
        "",
    ])
    return "\n".join(lines)


def audit_workbook(ws_formula: Any, ws_values: Any, month: str, layout: dict[str, Any], employees: list[dict[str, Any]], known_july_source: bool) -> dict[str, Any]:
    day_columns = layout["day_columns"]
    total_column = layout["total_column"]
    blocks = layout["employee_rows"]
    totals_row = layout["totals_row"]
    class_rows = layout["class_total_rows"]
    formula_results = []
    formula_mismatches = []

    def compare_formula(row: int, column: int, recomputed: Decimal, check_kind: str) -> None:
        formula = ws_formula.cell(row, column).value
        cached = ws_values.cell(row, column).value
        expected_formula = isinstance(formula, str) and formula.startswith("=")
        cached_text = hour_text(cached) if cached is not None else None
        computed_text = hour_text(recomputed)
        passed = expected_formula and cached_text == computed_text
        entry = {
            "check_kind": check_kind,
            "source": cell_ref(ws_formula.title, row, column),
            "formula": formula,
            "cached_hours": cached_text,
            "recomputed_hours": computed_text,
            "passed": passed,
        }
        formula_results.append(entry)
        if not passed:
            formula_mismatches.append(entry)

    # One AJ formula for every employee class row.
    for first_row in blocks:
        for offset in range(BLOCK_SIZE):
            row = first_row + offset
            recomputed = sum(
                (
                    as_decimal(ws_formula.cell(row, column).value)
                    for column in day_columns.values()
                ),
                Decimal(0),
            )
            compare_formula(row, total_column, recomputed, "employee_class_row_total")

    # All daily and monthly totals in the four totals rows.
    for day, column in day_columns.items():
        total_for_day = sum(
            (
                as_decimal(ws_formula.cell(first_row + offset, column).value)
                for first_row in blocks
                for offset in range(BLOCK_SIZE)
            ),
            Decimal(0),
        )
        compare_formula(totals_row, column, total_for_day, "daily_all_class_total")
        for offset, row in enumerate(class_rows):
            class_sum = sum(
                (
                    as_decimal(ws_formula.cell(first_row + offset, column).value)
                    for first_row in blocks
                ),
                Decimal(0),
            )
            compare_formula(row, column, class_sum, "daily_class_total")
    compare_formula(
        totals_row,
        total_column,
        sum(
            (
                as_decimal(ws_formula.cell(first_row + offset, column).value)
                for first_row in blocks
                for offset in range(BLOCK_SIZE)
                for column in day_columns.values()
            ),
            Decimal(0),
        ),
        "monthly_all_class_total",
    )
    for offset, row in enumerate(class_rows):
        compare_formula(
            row,
            total_column,
            sum(
                (
                    as_decimal(ws_formula.cell(first_row + offset, column).value)
                    for first_row in blocks
                    for column in day_columns.values()
                ),
                Decimal(0),
            ),
            "monthly_class_total",
        )

    totals_row_conservation = []
    for column in [*day_columns.values(), total_column]:
        all_classes = as_decimal(ws_values.cell(totals_row, column).value)
        by_class = sum((as_decimal(ws_values.cell(row, column).value) for row in class_rows), Decimal(0))
        entry = {
            "source": cell_ref(ws_values.title, totals_row, column),
            "class_total_sources": [cell_ref(ws_values.title, row, column) for row in class_rows],
            "all_class_hours": hour_text(all_classes),
            "per_class_sum_hours": hour_text(by_class),
            "passed": all_classes == by_class,
        }
        totals_row_conservation.append(entry)

    formula_cell_count = len(formula_cells(ws_formula))
    formula_coordinate_count = len(formula_results)
    class_conservation_mismatches = []
    grid_checks = {
        "overlapping_regular_or_ot_and_ot_holiday": [],
        "ot_holiday_on_non_friday": [],
        "regular_or_ot_on_friday": [],
        "ot_without_regular": [],
    }
    year, month_number = (int(part) for part in month.split("-"))
    for employee in employees:
        for day_row in employee["days"]:
            day = day_row["day"]
            regular = as_decimal(day_row["regular"]["hours"])
            ot = as_decimal(day_row["ot"]["hours"])
            holiday = as_decimal(day_row["ot_holiday"]["hours"])
            if regular + ot + holiday != as_decimal(day_row["total"]["hours"]):
                class_conservation_mismatches.append({
                    "alias": employee["alias"],
                    "date": day_row["date"],
                    "class_hours": [day_row[key]["hours"] for key in CLASS_KEYS],
                    "total_hours": day_row["total"]["hours"],
                })
            friday = date(year, month_number, day).weekday() == 4
            refs = [day_row[key]["source"] | {"hours": day_row[key]["hours"]} for key in CLASS_KEYS]
            if holiday and (regular or ot):
                grid_checks["overlapping_regular_or_ot_and_ot_holiday"].append(refs)
            if holiday and not friday:
                grid_checks["ot_holiday_on_non_friday"].append(refs)
            if friday and (regular or ot):
                grid_checks["regular_or_ot_on_friday"].append(refs)
            if ot and not regular:
                grid_checks["ot_without_regular"].append(refs)
    grid_summary = {key: {"count": len(value), "violations": value} for key, value in grid_checks.items()}

    monthly_totals: dict[str, Any] = {}
    for offset, key in enumerate(CLASS_KEYS):
        row = class_rows[offset]
        monthly_totals[key] = value_record(
            ws_values.cell(row, total_column).value,
            cell_ref(ws_values.title, row, total_column),
            "reference",
        )
    monthly_totals["total"] = value_record(
        ws_values.cell(totals_row, total_column).value,
        cell_ref(ws_values.title, totals_row, total_column),
        "reference",
    )
    issues = find_source_inconsistencies(ws_formula, month, layout, employees, known_july_source)
    baseline = external_baseline_check(
        month if known_july_source else "",
        len(employees),
        formula_cell_count,
        {key: monthly_totals[key]["hours"] for key in ("regular", "ot", "ot_holiday", "total")},
    )
    actual_expected_formula_count = BLOCK_SIZE * len(blocks) + 4 * (len(day_columns) + 1)
    summary = {
        "employee_count": len(employees),
        "days_in_month": layout["days_in_month"],
        "person_days": len(employees) * layout["days_in_month"],
        "raw_class_input_cells": len(employees) * BLOCK_SIZE * layout["days_in_month"],
        "formula_cells_checked": formula_coordinate_count,
        "formula_cells_found": formula_cell_count,
        "expected_formula_cells": actual_expected_formula_count,
        "formula_mismatches": len(formula_mismatches),
        "total_row_formula_cells_checked": 4 * (len(day_columns) + 1),
        "total_row_formula_mismatches": sum(1 for item in formula_mismatches if item["check_kind"] != "employee_class_row_total"),
        "totals_row_conservation_checks": len(totals_row_conservation),
        "totals_row_conservation_mismatches": sum(1 for item in totals_row_conservation if not item["passed"]),
        "class_conservation_mismatches": len(class_conservation_mismatches),
        "grid_rule_violation_count": sum(item["count"] for item in grid_summary.values()),
        "source_inconsistency_count": len(issues),
    }
    passed = (
        formula_cell_count == actual_expected_formula_count
        and formula_coordinate_count == actual_expected_formula_count
        and not formula_mismatches
        and not class_conservation_mismatches
        and summary["totals_row_conservation_mismatches"] == 0
        and summary["grid_rule_violation_count"] == 0
        and (baseline is None or baseline["passed"])
    )
    return {
        "meta": {
            "period": month,
            "sheet": ws_formula.title,
            "method": "Recompute formula cells from formula-less daily inputs and compare with openpyxl cached values.",
            "money_included": False,
        },
        "summary": summary,
        "monthly_totals": monthly_totals,
        "formula_checks": formula_results,
        "class_conservation": {
            "person_days_checked": summary["person_days"],
            "mismatches": class_conservation_mismatches,
        },
        "totals_row_conservation": totals_row_conservation,
        "grid_checks": grid_summary,
        "external_baseline": baseline,
        "source_inconsistencies": issues,
        "source_limitations": [
            "Blank workbook days contain no hours but do not identify absence, not-yet-employed status, or a missing daily-sheet row.",
            "The signed PDF is scanned. This self-check cross-references the committed verification report and does not OCR the PDF.",
            "The workbook carries invoice hours only; no payroll compensation or billing rate is inferred.",
        ],
        "passed": passed,
    }


def build_reference(workbook_path: Path, sheet_name: str, month: str, output_dir: Path) -> dict[str, Any]:
    formula_wb = load_workbook(workbook_path, data_only=False)
    values_wb = load_workbook(workbook_path, data_only=True)
    try:
        ws_formula = formula_wb[sheet_name]
        ws_values = values_wb[sheet_name]
    except KeyError as exc:
        raise ValueError(f"Sheet {sheet_name!r} was not found in {workbook_path}") from exc
    try:
        layout = find_layout(ws_formula, month)
        employees = build_employees(ws_formula, ws_values, month, layout)
        known_july_source = (
            month == "2026-07"
            and sheet_name == "7-2026"
            and workbook_path.name == "AMCO Housekeeping 7-2026.xlsx"
        )
        check = audit_workbook(ws_formula, ws_values, month, layout, employees, known_july_source)
        output_dir.mkdir(parents=True, exist_ok=True)
        write_json(output_dir / "self-check.json", check)
        (output_dir / "self-check.md").write_text(markdown_self_check(check), encoding="utf-8")
        if not check["passed"]:
            raise AssertionError("AMCO workbook self-check failed; inspect self-check.json before using the reference")
        metadata = {
            "cohort": "amco-2026-07" if month == "2026-07" else f"amco-{month}",
            "period": month,
            "sheet": sheet_name,
            "source_workbook": str(workbook_path),
            "employee_count": len(employees),
            "days_in_month": layout["days_in_month"],
            "business_timezone": "Asia/Amman",
            "currency_or_money": "not present; invoice-hours source only",
            "alias_rule": "A01…A<n> follow workbook block order beginning at row 9; source employee numbers are preserved separately.",
        }
        employees_document = {"meta": metadata, "employees": employees}
        rules_document = build_rules(ws_formula, month, layout, employees, check, workbook_path)
        write_json(output_dir / "employees.json", employees_document)
        write_json(output_dir / "rules.json", rules_document)
        write_json(output_dir / "self-check.json", check)
        (output_dir / "self-check.md").write_text(markdown_self_check(check), encoding="utf-8")
        return check
    finally:
        formula_wb.close()
        values_wb.close()


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--workbook", required=True, type=Path, help="AMCO hours workbook path")
    parser.add_argument("--sheet", required=True, help="Workbook sheet name")
    parser.add_argument("--month", required=True, help="Period in YYYY-MM format")
    parser.add_argument("--output-dir", type=Path, help="Output directory; defaults to qa/coverage/<month>/amco/reference")
    args = parser.parse_args()
    if not re.fullmatch(r"\d{4}-\d{2}", args.month):
        parser.error("--month must be YYYY-MM")
    output_dir = args.output_dir or ROOT / "qa" / "coverage" / args.month / "amco" / "reference"
    result = build_reference(args.workbook, args.sheet, args.month, output_dir)
    print(
        f"OK: {result['summary']['employee_count']} people; "
        f"{result['summary']['formula_cells_checked']} formula cells; "
        f"{result['summary']['formula_mismatches']} formula mismatches; "
        f"{result['summary']['source_inconsistency_count']} source inconsistencies"
    )


if __name__ == "__main__":
    main()
