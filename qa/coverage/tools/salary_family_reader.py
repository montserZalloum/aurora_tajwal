#!/usr/bin/env python3
"""Read SALARY/الدوام-family workbooks using a per-workbook JSON map.

The reader preserves workbook cell provenance and audits every formula in the
SALARY employee rows. Add another workbook in this family by adding a map; no
client-specific parser code is required.

Run with the QA venv:
  /Users/montaser/projects/corex-customers/tajwal-qa-work/venv-phos/bin/python -I \
    qa/coverage/tools/salary_family_reader.py --map qa/coverage/tools/workbook-maps/tadamon-2026-07.json
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from collections import Counter, defaultdict
from datetime import date, datetime
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path
from typing import Any

import openpyxl
from openpyxl.utils import column_index_from_string, get_column_letter


ROOT = Path(__file__).resolve().parents[3]
TOLERANCE = Decimal("0.000000001")
SENSITIVE_HEADERS = {"iban", "swift code", "bank"}


def dec(value: Any) -> Decimal:
    if value is None or value == "":
        return Decimal(0)
    if isinstance(value, bool):
        return Decimal(int(value))
    if isinstance(value, Decimal):
        return value
    if isinstance(value, (int, float)):
        return Decimal(str(value))
    try:
        return Decimal(str(value).strip())
    except Exception as exc:
        raise ValueError(f"Expected numeric cell value, got {value!r}") from exc


def json_value(value: Any) -> Any:
    if isinstance(value, Decimal):
        return format(value.normalize(), "f")
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return format(dec(value).normalize(), "f")
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    if isinstance(value, bool) or value is None:
        return value
    return value


def norm_name(value: Any) -> str:
    if not isinstance(value, str):
        return ""
    return " ".join(value.strip().casefold().split())


def norm_site_name(value: Any) -> str:
    if not isinstance(value, str):
        return ""
    return norm_name(re.split(r"[\\(]", value, maxsplit=1)[0])


def col(value: str | int) -> int:
    return value if isinstance(value, int) else column_index_from_string(value)


def cell_source(sheet: str, row: int, column: str | int) -> dict[str, Any]:
    col_num = col(column)
    return {"sheet": sheet, "cell": f"{get_column_letter(col_num)}{row}", "row": row,
            "column": get_column_letter(col_num)}


def source_value(value: Any, source: dict[str, Any], *, formula: str | None = None,
                 sensitive: bool = False) -> dict[str, Any]:
    result = {"value": None if sensitive else json_value(value), "source": source, "flag": "reference"}
    if formula:
        result["formula"] = formula
    if sensitive:
        result["redacted"] = True
    return result


def formula_target(formula: str) -> tuple[str, str] | None:
    suffix = r"(?:\s*\*\s*\(-1\))?\s*"
    match = re.fullmatch(r"=\s*'([^']+)'!\$?([A-Z]{1,3})\$?(\d+)" + suffix, formula)
    if not match:
        match = re.fullmatch(r"=\s*([^!]+)!\$?([A-Z]{1,3})\$?(\d+)" + suffix, formula)
    if match:
        return match.group(1), f"{match.group(2)}{match.group(3)}"
    match = re.fullmatch(r"=\s*\$?([A-Z]{1,3})\$?(\d+)\s*", formula)
    if match:
        return "SALARY", f"{match.group(1)}{match.group(2)}"
    return None


class SalaryFamilyReader:
    def __init__(self, workbook_path: Path, workbook_map: dict[str, Any]):
        self.workbook_path = workbook_path
        self.map = workbook_map
        self.formula_wb = openpyxl.load_workbook(workbook_path, data_only=False, read_only=False)
        self.value_wb = openpyxl.load_workbook(workbook_path, data_only=True, read_only=False)
        self.sheets = workbook_map["sheets"]
        self.salary_sheet = self.sheets["salary"]
        self.sf = self.formula_wb[self.salary_sheet]
        self.sv = self.value_wb[self.salary_sheet]
        self.salary_map = workbook_map["salary"]
        self.memo: dict[tuple[int, int], Any] = {}
        self.formula_checks: list[dict[str, Any]] = []
        self.source_inconsistencies: list[dict[str, Any]] = []

    def close(self) -> None:
        self.formula_wb.close()
        self.value_wb.close()

    def formula_value(self, row: int, column: int) -> Any:
        key = (row, column)
        if key in self.memo:
            return self.memo[key]
        formula = self.sf.cell(row, column).value
        if not (isinstance(formula, str) and formula.startswith("=")):
            result = self.sv.cell(row, column).value
            self.memo[key] = result
            return result
        col_name = get_column_letter(column)
        spec = self.salary_map["formula_columns"].get(col_name)
        if spec is None:
            raise ValueError(f"Formula column {col_name} is not described in the workbook map: SALARY!{col_name}{row} {formula}")
        kind = spec["kind"]
        getv = lambda c: dec(self.formula_value(row, col(c)))
        if kind == "sum_range":
            start, end = col(spec["first_col"]), col(spec["last_col"])
            result = sum((dec(self.sv.cell(row, c).value) for c in range(start, end + 1)), Decimal(0))
        elif kind == "pattern_hours":
            code = self.sv.cell(row, col(spec["pattern_col"])).value
            code_col = col(self.salary_map["pattern_code_col_in_template"])
            matched = [r for r in range(self.salary_map["pattern_first_row"], self.salary_map["pattern_last_row"] + 1)
                       if self.sv.cell(r, code_col).value == code]
            if len(matched) != 1:
                raise ValueError(f"Pattern {code!r} has {len(matched)} rows in SALARY template")
            first = col(self.salary_map["pattern_day_first_col"])
            last = col(self.salary_map["pattern_day_last_col"])
            result = sum((dec(self.sv.cell(matched[0], c).value) for c in range(first, last + 1)), Decimal(0))
        elif kind in {"sheet_reference", "negative_sheet_reference"}:
            target = formula_target(formula)
            if not target:
                raise ValueError(f"Unsupported direct reference SALARY!{col_name}{row}: {formula}")
            sheet_name, coordinate = target
            referenced = self.value_wb[sheet_name][coordinate].value
            result = dec(referenced)
            if kind == "negative_sheet_reference":
                result = -result
        elif kind == "equality":
            match = re.fullmatch(r"=([A-Z]{1,3}\d+(?:\+[A-Z]{1,3}\d+)*)=([A-Z]{1,3}\d+)", formula.replace("$", ""))
            if not match:
                raise ValueError(f"Unsupported equality formula SALARY!{col_name}{row}: {formula}")
            left_total = Decimal(0)
            for reference in match.group(1).split("+"):
                ref_col, ref_row = re.fullmatch(r"([A-Z]{1,3})(\d+)", reference).groups()
                if int(ref_row) != row:
                    raise ValueError(f"Unexpected cross-row equality reference SALARY!{col_name}{row}: {formula}")
                left_total += dec(self.formula_value(row, col(ref_col)))
            right_col, right_row = re.fullmatch(r"([A-Z]{1,3})(\d+)", match.group(2)).groups()
            if int(right_row) != row:
                raise ValueError(f"Unexpected cross-row equality target SALARY!{col_name}{row}: {formula}")
            result = left_total == dec(self.formula_value(row, col(right_col)))
        elif kind == "all_or_prorate":
            total, required, salary = getv(spec["total_col"]), getv(spec["required_col"]), getv(spec["salary_col"])
            part = sum((getv(c) for c in spec["part_cols"]), Decimal(0))
            result = salary if total >= required else (part * salary / required if required else Decimal(0))
        elif kind == "column_reference":
            target = re.fullmatch(r"=\s*\$?([A-Z]{1,3})\$?\d+\s*", formula)
            if not target:
                raise ValueError(f"Unsupported same-row formula SALARY!{col_name}{row}: {formula}")
            result = self.formula_value(row, col(target.group(1)))
            if result is None:
                result = Decimal(0)
        elif kind == "multiply":
            result = getv(spec["left_col"]) * dec(spec["factor"])
        elif kind == "sum_columns":
            result = sum((getv(c) for c in spec["columns"]), Decimal(0))
        elif kind == "hourly_ratio":
            days_ref = spec["days_cell"].replace("$", "")
            days = dec(self.sv[days_ref].value)
            denominator = dec(spec["denominator_factor"]) * dec(spec["day_hours"]) * days
            result = getv(spec["hours_col"]) * getv(spec["salary_col"]) / denominator if denominator else Decimal(0)
        elif kind == "threshold_percent":
            threshold_match = re.search(r">=\s*(\d+)", formula)
            if not threshold_match:
                raise ValueError(f"Threshold missing from formula SALARY!{col_name}{row}: {formula}")
            first, last = col(spec["count_first_col"]), col(spec["count_last_col"])
            count = sum(1 for c in range(first, last + 1)
                        if isinstance(self.sv.cell(row, c).value, (int, float, Decimal))
                        and not isinstance(self.sv.cell(row, c).value, bool))
            result = getv(spec["base_col"]) * dec(spec["rate"]) if count >= int(threshold_match.group(1)) else Decimal(0)
        elif kind == "subtract":
            result = getv(spec["left_col"]) - getv(spec["right_col"])
        elif kind == "count_range":
            first, last = col(spec["first_col"]), col(spec["last_col"])
            result = Decimal(sum(1 for c in range(first, last + 1)
                                 if isinstance(self.sv.cell(row, c).value, (int, float, Decimal))
                                 and not isinstance(self.sv.cell(row, c).value, bool)))
        else:
            raise ValueError(f"Unknown formula operation {kind!r} at SALARY!{col_name}{row}")
        self.memo[key] = result
        return result

    @staticmethod
    def equal(actual: Any, expected: Any) -> bool:
        if isinstance(expected, bool):
            return isinstance(actual, bool) and actual is expected
        if isinstance(expected, Decimal):
            try:
                return actual is not None and not isinstance(actual, bool) and abs(dec(actual) - expected) <= TOLERANCE
            except ValueError:
                return False
        if expected is None:
            return actual is None
        return str(actual).strip() == str(expected).strip()

    def audit_formulas(self) -> None:
        first, last = self.salary_map["first_row"], self.salary_map["last_row"]
        for row in range(first, last + 1):
            for c in range(1, self.sf.max_column + 1):
                formula = self.sf.cell(row, c).value
                if not (isinstance(formula, str) and formula.startswith("=")):
                    continue
                expected = self.formula_value(row, c)
                actual = self.sv.cell(row, c).value
                passed = self.equal(actual, expected)
                self.formula_checks.append({
                    "check_id": f"FORMULA-{get_column_letter(c)}{row}",
                    "kind": "formula_recompute",
                    "source": cell_source(self.salary_sheet, row, c),
                    "formula": formula,
                    "recomputed_value": json_value(expected),
                    "cached_workbook_value": json_value(actual),
                    "passed": passed,
                })

    def row_map(self, sheet_name: str, name_col: str, first: int, last: int) -> dict[str, list[int]]:
        ws = self.value_wb[sheet_name]
        result: dict[str, list[int]] = defaultdict(list)
        for r in range(first, last + 1):
            key = norm_name(ws[f"{name_col}{r}"].value)
            if key:
                result[key].append(r)
        return result

    def linked_row(self, logical_sheet: str, normalized_name: str) -> int | None:
        spec = self.map["linked_sheets"][logical_sheet]
        result = self.row_map(self.sheets[logical_sheet], spec["name_col"], spec["first_row"], spec["last_row"])
        matches = result.get(normalized_name, [])
        return matches[0] if len(matches) == 1 else None

    def detect_source_inconsistencies(self, employees: list[dict[str, Any]]) -> None:
        salary = self.sv
        attendance_ws = self.value_wb[self.sheets["attendance"]]
        salary_map = self.salary_map
        seen: set[tuple[Any, ...]] = set()

        def add(kind: str, key: tuple[Any, ...], record: dict[str, Any]) -> None:
            signature = (kind,) + key
            if signature not in seen:
                seen.add(signature)
                record["class"] = "source_inconsistency"
                record["kind"] = kind
                self.source_inconsistencies.append(record)

        employee_numbers: dict[str, list[str]] = defaultdict(list)
        departments: dict[str, list[str]] = defaultdict(list)
        for employee in employees:
            employee_numbers[str(employee["employee_number"]["value"])].append(employee["alias"])
            raw_department = employee["department"]["value"]
            if isinstance(raw_department, str):
                normalized = " ".join(raw_department.strip().casefold().split())
                departments[normalized].append(employee["alias"])
                if raw_department != raw_department.strip():
                    add("department_trailing_whitespace", (raw_department,), {
                        "raw_value": raw_department,
                        "normalized_value": raw_department.strip(),
                        "aliases": [e["alias"] for e in employees if e["department"]["value"] == raw_department],
                        "cells": [e["department"]["source"] for e in employees if e["department"]["value"] == raw_department],
                    })
            if employee["attendance_type"]["value"] in (None, ""):
                add("attendance_type_missing", ("attendance_type",), {
                    "aliases": [e["alias"] for e in employees if e["attendance_type"]["value"] in (None, "")],
                    "cells": [e["attendance_type"]["source"] for e in employees if e["attendance_type"]["value"] in (None, "")],
                    "effect": "employment category cannot be resolved from SALARY column AU",
                })
            raw_title = employee["job_title"]["value"]
            if isinstance(raw_title, str) and raw_title != raw_title.strip():
                add("job_title_trailing_whitespace", (raw_title,), {
                    "raw_value": raw_title,
                    "normalized_value": raw_title.strip(),
                    "aliases": [e["alias"] for e in employees if e["job_title"]["value"] == raw_title],
                    "cells": [e["job_title"]["source"] for e in employees if e["job_title"]["value"] == raw_title],
                })
        for number, aliases in employee_numbers.items():
            if number and len(aliases) > 1:
                rows = [e for e in employees if str(e["employee_number"]["value"]) == number]
                add("duplicate_employee_number", (number,), {
                    "employee_number": number, "aliases": aliases,
                    "cells": [e["employee_number"]["source"] for e in rows],
                })

        # Direct SALARY links are checked against the employee named on each linked sheet.
        checks = {"AM": "attendance", "AP": "friday", "BA": "allowances", "BE": "sick_leave",
                  "BG": "annual_leave", "BL": "advances", "BQ": "advances"}
        for employee in employees:
            sr = employee["salary_row"]
            name_key = norm_name(employee["name"]["value"])
            for salary_col, logical_sheet in checks.items():
                formula = self.sf[f"{salary_col}{sr}"].value
                if not (isinstance(formula, str) and formula.startswith("=")):
                    continue
                target = formula_target(formula)
                if not target:
                    continue
                target_sheet, coordinate = target
                if target_sheet != self.sheets[logical_sheet]:
                    continue
                target_row = int(re.search(r"\d+$", coordinate).group())
                linked_name_col = (self.map["attendance"]["name_col"] if logical_sheet == "attendance"
                                   else self.map["linked_sheets"][logical_sheet]["name_col"])
                linked_name = self.value_wb[target_sheet][f"{linked_name_col}{target_row}"].value
                if norm_name(linked_name) != name_key:
                    correct_row = self.linked_row(logical_sheet, name_key)
                    add("payroll_link_targets_different_person", (logical_sheet, salary_col, sr), {
                        "alias": employee["alias"], "salary_cell": f"{salary_col}{sr}",
                        "target_cell": f"{target_sheet}!{coordinate}", "linked_name": linked_name,
                        "employee_name": employee["name"]["value"],
                        "matched_employee_row": correct_row,
                        "cached_value_effect": "the current linked result is zero/blank" if not self.value_wb[target_sheet][coordinate].value else "linked value is nonzero",
                    })

        # Salary / attendance daily totals and identity alignment.
        attendance_map = self.row_map(self.sheets["attendance"], self.map["attendance"]["name_col"],
                                      self.map["attendance"]["first_employee_row"],
                                      self.map["attendance"]["last_employee_row"])
        for employee in employees:
            ar = employee["attendance_row"]
            salary_hours = sum((dec(salary.cell(employee["salary_row"], c).value)
                                for c in range(col(salary_map["day_first_col"]), col(salary_map["day_last_col"]) + 1)), Decimal(0))
            attendance_hours = sum((dec(attendance_ws.cell(ar, c).value)
                                    for c in range(col(self.map["attendance"]["day_first_col"]),
                                                   col(self.map["attendance"]["day_last_col"]) + 1)), Decimal(0))
            if norm_name(attendance_ws[f"{self.map['attendance']['name_col']}{ar}"].value) != norm_name(employee["name"]["value"]):
                add("attendance_row_identity_mismatch", (ar,), {
                    "alias": employee["alias"], "salary_name": employee["name"]["value"],
                    "attendance_name": attendance_ws[f"{self.map['attendance']['name_col']}{ar}"].value,
                    "cells": [cell_source(self.salary_sheet, employee["salary_row"], "B"),
                              cell_source(self.sheets["attendance"], ar, self.map["attendance"]["name_col"])],
                })
            if salary_hours != attendance_hours:
                add("attendance_daily_hours_disagree", (employee["alias"],), {
                    "alias": employee["alias"], "salary_grid_hours": json_value(salary_hours),
                    "attendance_hours": json_value(attendance_hours),
                    "cells": [cell_source(self.salary_sheet, employee["salary_row"], "AK"),
                              cell_source(self.sheets["attendance"], ar, self.map["attendance"]["hours_total_col"])],
                })

        # Required SS base can be blank even where the row meets its own threshold.
        for employee in employees:
            sr = employee["salary_row"]
            formula = self.sf[f"BK{sr}"].value
            threshold = re.search(r">=\s*(\d+)", str(formula))
            if threshold and dec(employee["salary_columns"]["BJ"]["value"]) == 0:
                count = sum(1 for day in employee["days"] if day["salary_grid_hours"]["value"] not in (None, ""))
                if count >= int(threshold.group(1)):
                    add("social_security_base_missing_for_qualifying_row", (employee["alias"],), {
                        "alias": employee["alias"], "attendance_day_count": count,
                        "formula_threshold": int(threshold.group(1)),
                        "cells": [employee["salary_columns"]["BJ"]["source"], employee["salary_columns"]["BK"]["source"]],
                    })

        site_cfg = self.map.get("site_sheet")
        site_sheet_name = self.sheets.get("site")
        if site_cfg and site_sheet_name:
            site_ws = self.value_wb[site_sheet_name]
            site_rows = [r for r in range(site_cfg["first_data_row"], site_cfg["last_data_row"] + 1)
                         if norm_site_name(site_ws[f"{site_cfg['name_col']}{r}"].value)]
            site_by_name: dict[str, list[int]] = defaultdict(list)
            for site_row in site_rows:
                site_by_name[norm_site_name(site_ws[f"{site_cfg['name_col']}{site_row}"].value)].append(site_row)
            matched_site_rows: set[int] = set()
            missing_site_aliases = []
            for employee in employees:
                key = norm_name(employee["name"]["value"])
                exact = site_by_name.get(key, [])
                if len(exact) == 1:
                    target_row = exact[0]
                elif not exact:
                    partial = [row for site_name, rows in site_by_name.items()
                               if len(site_name) >= 8 and key.startswith(site_name) for row in rows]
                    target_row = partial[0] if len(partial) == 1 else None
                else:
                    target_row = None
                if target_row is None:
                    missing_site_aliases.append(employee["alias"])
                    add("salary_employee_not_found_in_SITE_roster", (employee["alias"],), {
                        "alias": employee["alias"], "salary_name": employee["name"]["value"],
                        "source": employee["name"]["source"],
                    })
                    continue
                matched_site_rows.add(target_row)
                site_raw_name = site_ws[f"{site_cfg['name_col']}{target_row}"].value
                if norm_site_name(site_raw_name) != key:
                    add("SITE_roster_name_truncated_or_annotated", (employee["alias"],), {
                        "alias": employee["alias"], "salary_name": employee["name"]["value"],
                        "site_name": site_raw_name,
                        "cells": [employee["name"]["source"], cell_source(site_sheet_name, target_row, site_cfg["name_col"])],
                    })
                site_hours = [dec(site_ws.cell(target_row, c).value)
                              for c in range(col(site_cfg["day_first_col"]), col(site_cfg["day_last_col"]) + 1)]
                salary_hours = [dec(day["salary_grid_hours"]["value"]) for day in employee["days"]]
                differing_days = [i + 1 for i, (left, right) in enumerate(zip(salary_hours, site_hours)) if left != right]
                site_pattern = site_ws[f"{site_cfg['pattern_col']}{target_row}"].value
                if differing_days or site_pattern != employee["pattern_code"]["value"]:
                    add("SITE_roster_disagrees_with_SALARY", (employee["alias"],), {
                        "alias": employee["alias"], "salary_pattern": employee["pattern_code"]["value"],
                        "site_pattern": site_pattern, "differing_days": differing_days,
                        "salary_hours_total": json_value(sum(salary_hours, Decimal(0))),
                        "site_hours_total": json_value(sum(site_hours, Decimal(0))),
                        "salary_cells": [day["salary_grid_hours"]["source"] for day in employee["days"] if day["day"] in differing_days],
                        "site_cells": [cell_source(site_sheet_name, target_row, col(site_cfg["day_first_col"]) + day - 1) for day in differing_days],
                    })
            if len(site_rows) != len(employees):
                unmatched_site_rows = [row for row in site_rows if row not in matched_site_rows]
                add("SITE_roster_count_differs_from_SALARY", (len(site_rows), len(employees)), {
                    "salary_count": len(employees), "site_count": len(site_rows),
                    "missing_salary_aliases": missing_site_aliases,
                    "unmatched_SITE_rows": [{"row": row, "name": site_ws[f"{site_cfg['name_col']}{row}"].value} for row in unmatched_site_rows],
                    "cells": [cell_source(site_sheet_name, site_rows[0], site_cfg["name_col"]),
                              cell_source(site_sheet_name, site_rows[-1], site_cfg["name_col"])],
                })

        self.source_inconsistencies.sort(key=lambda x: (x.get("alias", ""), x.get("kind", ""),
                                                         x.get("salary_cell", ""), x.get("target_cell", "")))
        for index, record in enumerate(self.source_inconsistencies, 1):
            record["id"] = f"SI-{index:03d}"

    def build_employees(self) -> list[dict[str, Any]]:
        cfg = self.salary_map
        attendance_cfg = self.map["attendance"]
        salary_ws, attendance_ws = self.sv, self.value_wb[self.sheets["attendance"]]
        site_sheet_name = self.sheets.get("site")
        site_cfg = self.map.get("site_sheet")
        site_ws = self.value_wb[site_sheet_name] if site_sheet_name and site_cfg else None
        site_rows_by_name: dict[str, list[int]] = defaultdict(list)
        if site_ws and site_cfg:
            for site_row in range(site_cfg["first_data_row"], site_cfg["last_data_row"] + 1):
                site_name = norm_site_name(site_ws[f"{site_cfg['name_col']}{site_row}"].value)
                if site_name:
                    site_rows_by_name[site_name].append(site_row)
        header_row = cfg["header_row"]
        employees = []
        for idx, row in enumerate(range(cfg["first_row"], cfg["last_row"] + 1), 1):
            pattern_code = salary_ws[f"{cfg['pattern_code_col']}{row}"].value
            att_row = row + attendance_cfg["first_employee_row"] - cfg["first_row"]
            att_code_col = attendance_cfg["pattern_code_col"]
            code = attendance_ws[f"{att_code_col}{att_row}"].value
            daily = []
            for day in range(1, col(cfg["day_last_col"]) - col(cfg["day_first_col"]) + 2):
                salary_col = col(cfg["day_first_col"]) + day - 1
                att_col = col(attendance_cfg["day_first_col"]) + day - 1
                template_rows = [r for r in range(cfg["pattern_first_row"], cfg["pattern_last_row"] + 1)
                                 if salary_ws[f"{cfg['pattern_code_col_in_template']}{r}"].value == pattern_code]
                roster = salary_ws.cell(template_rows[0], col(cfg["pattern_day_first_col"]) + day - 1).value if len(template_rows) == 1 else None
                daily.append({
                    "day": day,
                    "date": f"{self.map['period']}-{day:02d}",
                    "pattern_code": {"value": code, "source": cell_source(self.sheets["attendance"], att_row, att_code_col), "flag": "reference"},
                    "roster_hours": source_value(roster, cell_source(self.salary_sheet, template_rows[0], salary_col) if len(template_rows) == 1 else cell_source(self.salary_sheet, row, cfg["pattern_code_col"])),
                    "hours": source_value(attendance_ws.cell(att_row, att_col).value, cell_source(self.sheets["attendance"], att_row, att_col)),
                    "salary_grid_hours": source_value(salary_ws.cell(row, salary_col).value, cell_source(self.salary_sheet, row, salary_col)),
                })
                classification_columns = attendance_cfg.get("daily_classification_columns", {})
                if classification_columns:
                    classified = {}
                    for kind, first_column in classification_columns.items():
                        class_col = col(first_column) + day - 1
                        class_cell = attendance_ws.cell(att_row, class_col)
                        class_formula = self.formula_wb[self.sheets["attendance"]].cell(att_row, class_col).value
                        classified[kind] = source_value(
                            class_cell.value,
                            cell_source(self.sheets["attendance"], att_row, class_col),
                            formula=class_formula if isinstance(class_formula, str) and class_formula.startswith("=") else None,
                        )
                    daily[-1]["classified_hours"] = classified
            columns = {}
            for c in range(1, self.sf.max_column + 1):
                letter = get_column_letter(c)
                header = self.sv.cell(header_row, c).value
                formula = self.sf.cell(row, c).value
                raw_value = self.sv.cell(row, c).value
                if isinstance(formula, str) and formula.startswith("="):
                    try:
                        raw_value = self.formula_value(row, c)
                    except Exception:
                        raise
                sensitive = letter in cfg.get("sensitive_columns", []) or (isinstance(header, str) and header.strip().casefold() in SENSITIVE_HEADERS)
                columns[letter] = {"header": json_value(header), **source_value(raw_value, cell_source(self.salary_sheet, row, c),
                                                                      formula=formula if isinstance(formula, str) and formula.startswith("=") else None,
                                                                      sensitive=sensitive)}
            def field(letter: str) -> dict[str, Any]:
                return columns[letter]
            salary_name_key = norm_name(columns[cfg["name_col"]]["value"])
            exact_site_rows = site_rows_by_name.get(salary_name_key, [])
            if len(exact_site_rows) == 1:
                site_row = exact_site_rows[0]
            else:
                partial_site_rows = [r for site_name, rows in site_rows_by_name.items()
                                     if len(site_name) >= 8 and salary_name_key.startswith(site_name) for r in rows]
                site_row = partial_site_rows[0] if len(partial_site_rows) == 1 else None
            site_snapshot = None
            if site_row is not None and site_ws and site_cfg and site_sheet_name:
                site_day_count = col(site_cfg["day_last_col"]) - col(site_cfg["day_first_col"]) + 1
                site_snapshot = {
                    "row": site_row,
                    "name": source_value(site_ws[f"{site_cfg['name_col']}{site_row}"].value,
                                          cell_source(site_sheet_name, site_row, site_cfg["name_col"])),
                    "employee_number": source_value(site_ws[f"{site_cfg.get('employee_number_col', 'A')}{site_row}"].value,
                                                     cell_source(site_sheet_name, site_row, site_cfg.get("employee_number_col", "A"))),
                    "salary": source_value(site_ws[f"{site_cfg.get('salary_col', 'C')}{site_row}"].value,
                                           cell_source(site_sheet_name, site_row, site_cfg.get("salary_col", "C"))),
                    "job_title": source_value(site_ws[f"{site_cfg.get('job_title_col', 'D')}{site_row}"].value,
                                              cell_source(site_sheet_name, site_row, site_cfg.get("job_title_col", "D"))),
                    "pattern_code": source_value(site_ws[f"{site_cfg['pattern_col']}{site_row}"].value,
                                                  cell_source(site_sheet_name, site_row, site_cfg["pattern_col"])),
                    "daily_hours": [source_value(site_ws.cell(site_row, col(site_cfg["day_first_col"]) + day - 1).value,
                                                  cell_source(site_sheet_name, site_row, col(site_cfg["day_first_col"]) + day - 1))
                                    for day in range(1, site_day_count + 1)],
                }
            advance_spec = self.map["linked_sheets"]["advances"]
            advance_row = self.linked_row("advances", salary_name_key)
            advance_ledger = None
            if advance_row is not None:
                advance_ws = self.value_wb[self.sheets["advances"]]
                grant_first, grant_last = col(advance_spec["grant_first_col"]), col(advance_spec["grant_last_col"])
                repayment_first, repayment_last = col(advance_spec["repayment_first_col"]), col(advance_spec["repayment_last_col"])
                current_col = col(advance_spec["july_col"])
                month_header_row = advance_spec["month_headers_row"]
                grants = [{"period": json_value(advance_ws.cell(month_header_row, c).value),
                           "amount": json_value(advance_ws.cell(advance_row, c).value),
                           "source": cell_source(self.sheets["advances"], advance_row, c)}
                          for c in range(grant_first, grant_last + 1)
                          if advance_ws.cell(advance_row, c).value not in (None, "", 0)]
                repayments = [{"period": json_value(advance_ws.cell(month_header_row, c).value),
                               "amount": json_value(advance_ws.cell(advance_row, c).value),
                               "source": cell_source(self.sheets["advances"], advance_row, c)}
                              for c in range(repayment_first, repayment_last + 1)
                              if advance_ws.cell(advance_row, c).value not in (None, "", 0)]
                advance_ledger = {
                    "sheet_row": advance_row,
                    "grants": grants,
                    "grant_total": source_value(advance_ws.cell(advance_row, col(advance_spec["grant_total_col"])).value,
                                                 cell_source(self.sheets["advances"], advance_row, advance_spec["grant_total_col"]),
                                                 formula=self.formula_wb[self.sheets["advances"]].cell(advance_row, col(advance_spec["grant_total_col"])).value),
                    "repayments": repayments,
                    "repayment_total": source_value(advance_ws.cell(advance_row, col(advance_spec["repayment_total_col"])).value,
                                                     cell_source(self.sheets["advances"], advance_row, advance_spec["repayment_total_col"]),
                                                     formula=self.formula_wb[self.sheets["advances"]].cell(advance_row, col(advance_spec["repayment_total_col"])).value),
                    "july_repayment": source_value(advance_ws.cell(advance_row, current_col).value,
                                                   cell_source(self.sheets["advances"], advance_row, current_col)),
                    "balance_in_workbook": source_value(advance_ws.cell(advance_row, col(advance_spec["balance_col"])).value,
                                                        cell_source(self.sheets["advances"], advance_row, advance_spec["balance_col"]),
                                                        formula=self.formula_wb[self.sheets["advances"]].cell(advance_row, col(advance_spec["balance_col"])).value),
                    "balance_after_july_if_prior_installments_posted": json_value(
                        dec(advance_ws.cell(advance_row, col(advance_spec["grant_total_col"])).value)
                        - sum((dec(advance_ws.cell(advance_row, c).value)
                               for c in range(repayment_first, current_col + 1)), Decimal(0))),
                    "future_scheduled_repayments": json_value(sum((dec(advance_ws.cell(advance_row, c).value)
                                                                   for c in range(current_col + 1, repayment_last + 1)), Decimal(0))),
                }
            employee = {
                "alias": f"T{idx:02d}",
                "salary_row": row,
                "attendance_row": att_row,
                "employee_number": field(cfg["employee_number_col"]),
                "name": field(cfg["name_col"]),
                "job_title": field(cfg["job_title_col"]),
                "site": {"value": None, "source": {"sheet": site_sheet_name, "cell": None}, "flag": "reference",
                         "note": "No clearly labelled site column in the mapped SITE sheet." if site_sheet_name else "No separate site source is mapped."},
                "site_snapshot": site_snapshot,
                "advance_ledger": advance_ledger,
                "department": field(cfg["department_col"]),
                "category": field(cfg["attendance_type_col"]),
                "pattern_code": field(cfg["pattern_code_col"]),
                "attendance_type": field(cfg["attendance_type_col"]),
                "payment_channel": None,
                "days": daily,
                "salary_columns": columns,
            }
            payment_channel_col = cfg.get("payment_channel_col")
            if payment_channel_col:
                raw_channel = self.sv[f"{payment_channel_col}{row}"].value
                cash_values = {str(value).strip().casefold() for value in cfg.get("cash_payment_values", [])}
                normalized_channel = (
                    "cash" if str(raw_channel).strip().casefold() in cash_values
                    else "bank" if raw_channel not in (None, "")
                    else "unspecified"
                )
                employee["payment_channel"] = {
                    "value": normalized_channel,
                    "source": cell_source(self.salary_sheet, row, payment_channel_col),
                    "flag": "derived",
                }
            employees.append(employee)
        return employees

    def cross_sheet_checks(self, employees: list[dict[str, Any]]) -> list[dict[str, Any]]:
        checks = []
        for employee in employees:
            alias, sr = employee["alias"], employee["salary_row"]
            att = employee["days"]
            salary_total = sum((dec(d["salary_grid_hours"]["value"]) for d in att), Decimal(0))
            attendance_total = sum((dec(d["hours"]["value"]) for d in att), Decimal(0))
            checks.append({"check_id": f"ATT-HOURS-{alias}", "kind": "attendance_daily_hours_to_salary_total",
                           "salary_grid_hours": json_value(salary_total), "attendance_daily_hours": json_value(attendance_total),
                           "salary_total_formula": json_value(employee["salary_columns"]["AK"]["value"]),
                           "attendance_total_formula": json_value(self.value_wb[self.sheets["attendance"]].cell(employee["attendance_row"], col(self.map["attendance"]["hours_total_col"])).value),
                           "passed": salary_total == attendance_total and salary_total == dec(employee["salary_columns"]["AK"]["value"])} )
            if all("classified_hours" in day for day in att):
                daily_classification_mismatches = []
                for day in att:
                    actual, roster = dec(day["hours"]["value"]), dec(day["roster_hours"]["value"])
                    if roster > 0:
                        expected = {"basic": min(actual, roster), "overtime": max(Decimal(0), actual - roster),
                                    "rest_day": Decimal(0), "public_holiday": Decimal(0)}
                    else:
                        expected = {"basic": Decimal(0), "overtime": Decimal(0),
                                    "rest_day": actual, "public_holiday": Decimal(0)}
                    observed = {kind: dec(value["value"]) for kind, value in day["classified_hours"].items()}
                    if expected != observed:
                        daily_classification_mismatches.append({
                            "date": day["date"],
                            "expected": {kind: json_value(value) for kind, value in expected.items()},
                            "observed": {kind: json_value(value) for kind, value in observed.items()},
                        })
                checks.append({"check_id": f"ATT-CLASS-{alias}", "kind": "attendance_daily_classification_to_written_partition",
                               "mismatch_days": daily_classification_mismatches,
                               "passed": not daily_classification_mismatches})
            for logical, salary_col in (("allowances", "BA"), ("friday", "AP"), ("annual_leave", "BG"), ("sick_leave", "BE"), ("advances", "BL")):
                target_row = self.linked_row(logical, norm_name(employee["name"]["value"]))
                if target_row is None:
                    checks.append({"check_id": f"{logical.upper()}-{alias}", "kind": "cross_sheet_name_join", "passed": False,
                                   "detail": "No unique normalized-name row on linked sheet"})
                    continue
                spec = self.map["linked_sheets"][logical]
                target_col = spec.get("value_col") or spec.get("total_col") or spec.get("july_col")
                target_value = self.value_wb[self.sheets[logical]].cell(target_row, col(target_col)).value
                linked_value = employee["salary_columns"][salary_col]["value"]
                checks.append({"check_id": f"{logical.upper()}-{alias}", "kind": "cross_sheet_value_by_name",
                               "salary_value": json_value(linked_value), "sheet_value": json_value(target_value),
                               "sheet_cell": cell_source(self.sheets[logical], target_row, target_col),
                               "passed": abs(dec(linked_value) - dec(target_value)) <= TOLERANCE})
            for logical, salary_col in (("annual_leave", "BG"), ("sick_leave", "BE")):
                target_row = self.linked_row(logical, norm_name(employee["name"]["value"]))
                if target_row is None:
                    continue
                spec = self.map["linked_sheets"][logical]
                start, end = col(spec["day_first_col"]), col(spec["day_last_col"])
                day_total = sum((dec(self.value_wb[self.sheets[logical]].cell(target_row, c).value) for c in range(start, end + 1)), Decimal(0))
                cached_total = dec(self.value_wb[self.sheets[logical]].cell(target_row, col(spec["total_col"])).value)
                checks.append({"check_id": f"{logical.upper()}-DAILY-{alias}", "kind": "leave_daily_hours_to_total",
                               "daily_hours": json_value(day_total), "sheet_total": json_value(cached_total),
                               "salary_link": json_value(employee["salary_columns"][salary_col]["value"]),
                               "passed": day_total == cached_total == dec(employee["salary_columns"][salary_col]["value"])})
            site_snapshot = employee.get("site_snapshot")
            if site_snapshot:
                site_hours = [dec(item["value"]) for item in site_snapshot["daily_hours"]]
                salary_day_hours = [dec(item["salary_grid_hours"]["value"]) for item in employee["days"]]
                checks.append({"check_id": f"SITE-{alias}", "kind": "external_SITE_roster_to_SALARY",
                               "site_row": site_snapshot["row"],
                               "site_pattern": site_snapshot["pattern_code"]["value"],
                               "salary_pattern": employee["pattern_code"]["value"],
                               "site_hours_total": json_value(sum(site_hours, Decimal(0))),
                               "salary_hours_total": json_value(sum(salary_day_hours, Decimal(0))),
                               "different_days": [i + 1 for i, (site_hour, salary_hour) in enumerate(zip(site_hours, salary_day_hours)) if site_hour != salary_hour],
                               "passed": site_hours == salary_day_hours and site_snapshot["pattern_code"]["value"] == employee["pattern_code"]["value"]})
            advance_row = self.linked_row("advances", norm_name(employee["name"]["value"]))
            if advance_row is not None:
                advance_spec = self.map["linked_sheets"]["advances"]
                ledger_balance = self.value_wb[self.sheets["advances"]].cell(advance_row, col(advance_spec["balance_col"])).value
                salary_balance = dec(employee["salary_columns"]["BQ"]["value"])
                checks.append({"check_id": f"ADV-BALANCE-{alias}", "kind": "advance_balance_formula_to_named_ledger",
                               "salary_balance_signed": json_value(salary_balance),
                               "ledger_balance_unsigned": json_value(ledger_balance),
                               "passed": abs(salary_balance + dec(ledger_balance)) <= TOLERANCE})
        if self.map.get("site_allowance_review") and self.sheets.get("site") and self.map.get("site_sheet"):
            allowance_sheet = self.value_wb[self.sheets["allowances"]]
            allowance_spec = self.map["linked_sheets"]["allowances"]
            allowance_values = [allowance_sheet.cell(r, col(allowance_spec["value_col"])).value
                                for r in range(allowance_spec["first_row"], allowance_spec["last_row"] + 1)]
            site_cfg = self.map["site_sheet"]
            site_ws = self.value_wb[self.sheets["site"]]
            site_d_header = site_ws[site_cfg.get("allowance_header_cell", "D2")].value
            site_d_values = [site_ws.cell(r, col(site_cfg.get("allowance_data_col", "D"))).value
                             for r in range(site_cfg["first_data_row"], site_cfg["last_data_row"] + 1)]
            checks.append({"check_id": "K-202-ALLOWANCE-SITE", "kind": "site_allowance_evidence_review",
                           "allowance_sheet_nonzero_count": sum(1 for value in allowance_values if dec(value) != 0),
                           "salary_BA_nonzero_count": sum(1 for employee in employees if dec(employee["salary_columns"]["BA"]["value"]) != 0),
                           "SITE_D_header": site_d_header,
                           "SITE_D_data_numeric_count": sum(1 for value in site_d_values if isinstance(value, (int, float, Decimal)) and not isinstance(value, bool)),
                           "SITE_D_data_text_note": "SITE!D rows contain job-title text despite the header `بدل`; this is not an allowance amount column.",
                           "passed": all(dec(value) == 0 for value in allowance_values)
                           and all(dec(employee["salary_columns"]["BA"]["value"]) == 0 for employee in employees)
                           and not any(isinstance(value, (int, float, Decimal)) and not isinstance(value, bool) and dec(value) != 0 for value in site_d_values)})
        return checks

    def build_rules(self) -> list[dict[str, Any]]:
        if "rules" in self.map:
            return self.map["rules"] + [
                {"rule_id": "READER-01", "rule": "Each formula in the mapped SALARY employee rows is independently recomputed from workbook inputs and compared with its cached value.", "source": ["formula cells in SALARY employee rows"], "flag": "derived"}
            ]
        return [
            {"rule_id": "WB-01", "rule": "Employee alias follows SALARY row order; row 27 is T01.", "source": [cell_source(self.salary_sheet, self.salary_map["first_row"], self.salary_map["name_col"])], "flag": "convention"},
            {"rule_id": "WB-02", "rule": "Pattern code selects a SALARY template row; المطلوب is the sum of that row's July daily hours.", "source": [cell_source(self.salary_sheet, self.salary_map["first_row"], self.salary_map["pattern_code_col"]), cell_source(self.salary_sheet, self.salary_map["pattern_first_row"], "AK")], "flag": "reference"},
            {"rule_id": "WB-03", "rule": "SALARY day cells and الدوام daily cells are retained separately with provenance.", "source": [cell_source(self.salary_sheet, self.salary_map["first_row"], self.salary_map["day_first_col"]), cell_source(self.sheets["attendance"], self.map["attendance"]["first_employee_row"], self.map["attendance"]["day_first_col"])], "flag": "reference"},
            {"rule_id": "WB-04", "rule": "Formula result is recomputed from its workbook inputs; the cached value is compared within 1e-9 for numeric cells.", "source": ["formula cells in SALARY employee rows"], "flag": "derived"},
            {"rule_id": "WB-05", "rule": "All-or-prorate basic pay: full salary when total hours >= required; otherwise (shift hours + holiday hours) × salary / required.", "source": [cell_source(self.salary_sheet, self.salary_map["first_row"], "AV")], "formula": self.sf[f"AV{self.salary_map['first_row']}"].value, "flag": "reference"},
            {"rule_id": "WB-06", "rule": "Friday ratio is linked from Friday!AU; this is a ratio input, not a separately named Friday pay output.", "source": [cell_source(self.salary_sheet, self.salary_map["first_row"], "AP")], "formula": self.sf[f"AP{self.salary_map['first_row']}"].value, "flag": "reference"},
            {"rule_id": "WB-07", "rule": "Holiday pay amount is holiday hours × 10 in AX; holiday-premium amount is included in AZ.", "source": [cell_source(self.salary_sheet, self.salary_map["first_row"], "AX"), cell_source(self.salary_sheet, self.salary_map["first_row"], "AZ")], "flag": "reference"},
            {"rule_id": "WB-08", "rule": "Site/general allowance BA links to البدلات!AL; personal allowance BB is manually entered; BC sums BA:BB.", "source": [cell_source(self.salary_sheet, self.salary_map["first_row"], "BA"), cell_source(self.salary_sheet, self.salary_map["first_row"], "BB"), cell_source(self.salary_sheet, self.salary_map["first_row"], "BC")], "flag": "reference"},
            {"rule_id": "WB-09", "rule": "Sick pay is sick hours / 2 / (8 × SALARY!A3) × salary; annual pay uses annual hours / (8 × SALARY!A3) × salary.", "source": [cell_source(self.salary_sheet, self.salary_map["first_row"], "BF"), cell_source(self.salary_sheet, self.salary_map["first_row"], "BH")], "flag": "reference"},
            {"rule_id": "WB-10", "rule": "Gross BI sums AV + AZ + BC + BD + BF; BH annual leave pay is not included.", "source": [cell_source(self.salary_sheet, self.salary_map["first_row"], "BI"), cell_source(self.salary_sheet, self.salary_map["first_row"], "BH")], "formula": self.sf[f"BI{self.salary_map['first_row']}"].value, "flag": "reference"},
            {"rule_id": "WB-11", "rule": "SS uses manual base BJ × 7.5% if numeric day count over F:AI reaches the row formula's threshold.", "source": [cell_source(self.salary_sheet, self.salary_map["first_row"], "BJ"), cell_source(self.salary_sheet, self.salary_map["first_row"], "BK")], "flag": "reference"},
            {"rule_id": "WB-12", "rule": "Net BP = gross BI − deductions BO; BO sums BK + BL + BM + BN.", "source": [cell_source(self.salary_sheet, self.salary_map["first_row"], "BI"), cell_source(self.salary_sheet, self.salary_map["first_row"], "BO"), cell_source(self.salary_sheet, self.salary_map["first_row"], "BP")], "flag": "reference"},
            {"rule_id": "WB-13", "rule": "Remaining advance BQ links to the advances sheet AG balance and negates it.", "source": [cell_source(self.salary_sheet, self.salary_map["first_row"], "BQ")], "formula": self.sf[f"BQ{self.salary_map['first_row']}"].value, "flag": "reference"},
            {"rule_id": "WB-14", "rule": "Employee numbers, department, job titles and attendance type are recorded exactly as SALARY cells; no job-number field is inferred from title.", "source": [cell_source(self.salary_sheet, self.salary_map["first_row"], c) for c in ("A", "D", "AS", "AU")], "flag": "reference"},
        ]

    def build(self) -> dict[str, Any]:
        self.audit_formulas()
        employees = self.build_employees()
        self.detect_source_inconsistencies(employees)
        checks = self.cross_sheet_checks(employees)
        salary_names = [norm_name(employee["name"]["value"]) for employee in employees]
        reconciliation = {"SALARY": len(employees)}
        for logical in ("attendance", "allowances", "friday", "annual_leave", "sick_leave", "advances"):
            spec = self.map["attendance"] if logical == "attendance" else self.map["linked_sheets"][logical]
            sheet = self.sheets[logical]
            if logical == "attendance":
                name_col, first, last = spec["name_col"], spec["first_employee_row"], spec["last_employee_row"]
            else:
                name_col, first, last = spec["name_col"], spec["first_row"], spec["last_row"]
            names = [norm_name(self.value_wb[sheet].cell(r, col(name_col)).value) for r in range(first, last + 1)]
            names = [name for name in names if name]
            reconciliation[sheet] = {
                "rows": len(names), "unique_normalized_names": len(set(names)),
                "matches_salary": sum(1 for name in set(salary_names) if name in set(names)),
                "unmatched_salary_names": [e["alias"] for e in employees if norm_name(e["name"]["value"]) not in set(names)],
                "unmatched_sheet_names": [name for name in sorted(set(names)) if name not in set(salary_names)],
            }
        site_cfg = self.map.get("site_sheet")
        site_sheet_name = self.sheets.get("site")
        if site_cfg and site_sheet_name:
            site_ws = self.value_wb[site_sheet_name]
            site_rows = [r for r in range(site_cfg["first_data_row"], site_cfg["last_data_row"] + 1)
                         if norm_site_name(site_ws[f"{site_cfg['name_col']}{r}"].value)]
            site_names = {norm_site_name(site_ws[f"{site_cfg['name_col']}{r}"].value) for r in site_rows}
            salary_name_keys = {norm_name(e["name"]["value"]) for e in employees}
            exact_matches = sum(1 for name in salary_name_keys if name in site_names)
            prefix_matches = sum(1 for name in salary_name_keys if name not in site_names and any(len(s) >= 8 and name.startswith(s) for s in site_names))
            reconciliation[site_sheet_name] = {
                "rows": len(site_rows),
                "unique_normalized_names": len(site_names),
                "matches_salary_exact_or_cleaned": exact_matches,
                "potential_truncated_name_matches": prefix_matches,
                "unmatched_salary_aliases": [e["alias"] for e in employees if norm_name(e["name"]["value"]) not in site_names and not any(len(s) >= 8 and norm_name(e["name"]["value"]).startswith(s) for s in site_names)],
                "source_reference": site_cfg.get("source_reference", "Mapped external roster sheet."),
            }
        return {
            "schema_version": 1,
            "client": self.map["client"],
            "period": self.map["period"],
            "timezone": self.map["timezone"],
            "source_workbook": self.map["source_workbook"],
            "source_sheets": self.sheets,
            "employee_count": len(employees),
            "employees": employees,
            "reconciliation": reconciliation,
            "formula_checks": self.formula_checks,
            "cross_sheet_checks": checks,
            "source_inconsistencies": self.source_inconsistencies,
            "rules": self.build_rules(),
        }


def write_json(path: Path, payload: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, ensure_ascii=False, indent=2, allow_nan=False) + "\n", encoding="utf-8")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--map", required=True, type=Path, help="Per-workbook column map JSON")
    parser.add_argument("--workbook", type=Path, help="Source workbook; defaults to map source_workbook")
    parser.add_argument("--output-dir", type=Path, help="Output reference directory")
    args = parser.parse_args()
    workbook_map = json.loads(args.map.read_text(encoding="utf-8"))
    workbook = args.workbook or ROOT / workbook_map["source_workbook"]
    output = args.output_dir or ROOT / "qa" / "coverage" / workbook_map["period"] / workbook_map["client"] / "reference"
    reader = SalaryFamilyReader(workbook, workbook_map)
    try:
        result = reader.build()
    finally:
        reader.close()
    employees_path = output / "employees.json"
    rules_path = output / "rules.json"
    check_json_path = output / "self-check.json"
    write_json(employees_path, {key: result[key] for key in ("schema_version", "client", "period", "timezone", "source_workbook", "source_sheets", "employee_count", "employees", "reconciliation")})
    write_json(rules_path, {"client": workbook_map["client"], "period": workbook_map["period"], "rules": result["rules"]})
    checks_payload = {
        "schema_version": 1,
        "client": workbook_map["client"],
        "period": workbook_map["period"],
        "formula_check_count": len(result["formula_checks"]),
        "formula_mismatch_count": sum(not check["passed"] for check in result["formula_checks"]),
        "formula_checks": result["formula_checks"],
        "cross_sheet_check_count": len(result["cross_sheet_checks"]),
        "cross_sheet_mismatch_count": sum(not check["passed"] for check in result["cross_sheet_checks"]),
        "cross_sheet_checks": result["cross_sheet_checks"],
        "source_inconsistency_count": len(result["source_inconsistencies"]),
        "source_inconsistencies": result["source_inconsistencies"],
        "reconciliation": result["reconciliation"],
    }
    write_json(check_json_path, checks_payload)
    passed_formulas = checks_payload["formula_check_count"] - checks_payload["formula_mismatch_count"]
    passed_cross = checks_payload["cross_sheet_check_count"] - checks_payload["cross_sheet_mismatch_count"]
    lines = [
        f"# {workbook_map['client']} {workbook_map['period']} workbook self-check", "",
        f"Source: `{workbook_map['source_workbook']}`. Employee rows: {result['employee_count']}.", "",
        "## Checks", "",
        f"- SALARY formula cells recomputed: {passed_formulas}/{checks_payload['formula_check_count']} pass; {checks_payload['formula_mismatch_count']} cached-value mismatch(es).",
        f"- Cross-sheet checks: {passed_cross}/{checks_payload['cross_sheet_check_count']} pass; {checks_payload['cross_sheet_mismatch_count']} mismatch(es).",
        "- Cross-sheet checks cover attendance totals and daily classifications, allowances, Friday, Annual/Sick daily totals, and advances.",
        "- Employee counts by sheet: " + "; ".join(f"{sheet}={info if isinstance(info, int) else info['rows']}" for sheet, info in result["reconciliation"].items()) + ".",
        "",
        "## Source inconsistencies", "",
    ]
    k202 = next((item for item in result["cross_sheet_checks"] if item["check_id"] == "K-202-ALLOWANCE-SITE"), None)
    if k202:
        lines.insert(10, f"- K-202 allowance/SITE evidence: {'PASS' if k202['passed'] else 'CHECK'}; `البدلات!AL` nonzero={k202['allowance_sheet_nonzero_count']}, SALARY BA nonzero={k202['salary_BA_nonzero_count']}, SITE!D numeric values={k202['SITE_D_data_numeric_count']}.")
    if result["source_inconsistencies"]:
        for item in result["source_inconsistencies"]:
            description = item.get("detail") or item.get("kind", "")
            subject = item.get("alias") or ", ".join(item.get("aliases", [])) or "workbook-wide"
            lines.append(f"- `{item['id']}` `{item['kind']}` — {subject}; {description}.")
    else:
        lines.append("- None detected.")
    lines.extend(["", f"Full cell-level evidence: [`self-check.json`](self-check.json).", ""])
    (output / "self-check.md").write_text("\n".join(lines), encoding="utf-8")
    print(f"OK: {result['employee_count']} employees; {passed_formulas}/{checks_payload['formula_check_count']} formulas; {passed_cross}/{checks_payload['cross_sheet_check_count']} cross-sheet checks; {len(result['source_inconsistencies'])} source inconsistencies")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
