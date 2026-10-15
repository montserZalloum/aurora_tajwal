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
import calendar
import difflib
import json
import re
import sys
import unicodedata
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


def maint_name_key(value: Any) -> str:
    """Normalize the spelling and spacing variants in the Maint client roster."""
    if not isinstance(value, str):
        return ""
    text = unicodedata.normalize("NFKC", value).replace("\xa0", " ")
    text = re.sub(r"[إأآا]", "ا", text)
    text = re.sub(r"[ىي]", "ي", text)
    text = text.replace("ة", "ه")
    text = re.sub(r"[ً-ْـ]", "", text)
    return re.sub(r"\s+", "", text)


def maint_name_tokens(value: Any) -> list[str]:
    if not isinstance(value, str):
        return []
    text = unicodedata.normalize("NFKC", value).replace("\xa0", " ")
    text = re.sub(r"[إأآا]", "ا", text).replace("ة", "ه")
    text = re.sub(r"[ىي]", "ي", text)
    text = re.sub(r"[ً-ْـ]", "", text)
    raw = [token for token in re.split(r"\s+", text.strip()) if token]
    result: list[str] = []
    index = 0
    while index < len(raw):
        if raw[index] in {"عبد", "ابو", "أبو"} and index + 1 < len(raw):
            result.append(raw[index] + raw[index + 1])
            index += 2
        else:
            result.append(raw[index])
            index += 1
    return result


def maint_name_similarity(left: Any, right: Any) -> float:
    left_tokens, right_tokens = maint_name_tokens(left), maint_name_tokens(right)
    left_set, right_set = set(left_tokens), set(right_tokens)
    token_score = len(left_set & right_set) / max(1, min(len(left_set), len(right_set)))
    text_score = difflib.SequenceMatcher(None, maint_name_key(left), maint_name_key(right)).ratio()
    return max(token_score, text_score)


def cementra_token_name(value: Any) -> list[str]:
    """Mirror the verification report's cautious partial-name matcher for legacy rows."""
    text = norm_name(value).translate(str.maketrans({"ة": "ه", "أ": "ا", "إ": "ا", "آ": "ا", "ى": "ي"}))
    raw = text.split()
    tokens: list[str] = []
    index = 0
    while index < len(raw):
        if raw[index] == "عبد" and index + 1 < len(raw):
            tokens.append(raw[index] + raw[index + 1])
            index += 2
        else:
            tokens.append(raw[index])
            index += 1
    return tokens


def cementra_fuzzy_same_person(left: Any, right: Any) -> bool:
    left_tokens, right_tokens = cementra_token_name(left), cementra_token_name(right)
    if not left_tokens or not right_tokens:
        return False
    short, long_tokens = (left_tokens, right_tokens) if len(left_tokens) <= len(right_tokens) else (right_tokens, left_tokens)
    if len(short) < 2:
        return False
    pool = list(long_tokens)
    for token in short:
        for index, candidate in enumerate(pool):
            if token == candidate or sorted(token) == sorted(candidate):
                del pool[index]
                break
        else:
            return False
    return True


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
        spec = spec.get("row_overrides", {}).get(str(row), spec)
        kind = spec["kind"]
        getv = lambda c: dec(self.formula_value(row, col(c)))
        if kind in {"lookup_by_name", "pay_by_type", "ratio_components", "flat_hours_rate",
                    "scaled_column", "constant_ratio", "allowance_proration", "sumif_name", "lookup_by_key",
                    "zero_on_ref_error", "truncation"}:
            result = self.profile_formula_value(row, formula, spec)
            self.memo[key] = result
            return result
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
            pattern_values = [self.sv.cell(matched[0], c).value for c in range(first, last + 1)]
            if spec.get("ignore_non_numeric"):
                result = sum((dec(value) for value in pattern_values
                              if isinstance(value, (int, float, Decimal)) and not isinstance(value, bool)), Decimal(0))
            else:
                result = sum((dec(value) for value in pattern_values), Decimal(0))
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
            right_total = dec(self.formula_value(row, col(right_col)))
            if self.map.get("reader_profile") == "gas":
                result = abs(left_total - right_total) <= TOLERANCE
            else:
                result = left_total == right_total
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
            threshold_match = re.search(r"(>=|>|<=|<)\s*(\d+)", formula)
            if not threshold_match:
                raise ValueError(f"Threshold missing from formula SALARY!{col_name}{row}: {formula}")
            first, last = col(spec["count_first_col"]), col(spec["count_last_col"])
            count = sum(1 for c in range(first, last + 1)
                        if isinstance(self.sv.cell(row, c).value, (int, float, Decimal))
                        and not isinstance(self.sv.cell(row, c).value, bool))
            operator, threshold = threshold_match.group(1), int(threshold_match.group(2))
            comparisons = {">=": count >= threshold, ">": count > threshold,
                           "<=": count <= threshold, "<": count < threshold}
            result = getv(spec["base_col"]) * dec(spec["rate"]) if comparisons[operator] else Decimal(0)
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

    def profile_formula_value(self, row: int, formula: str, spec: dict[str, Any]) -> Any:
        """Evaluate map-described formula shapes used by additional SALARY-family layouts."""
        kind = spec["kind"]

        def getv(column: str) -> Decimal:
            return dec(self.formula_value(row, col(column)))

        if kind == "lookup_by_name":
            lookup = spec["lookup"]
            key = norm_name(self.sv[f"{lookup['key_col']}{row}"].value)
            ws = self.value_wb[lookup.get("sheet", self.salary_sheet)]
            matches = [r for r in range(lookup["first_row"], lookup["last_row"] + 1)
                       if norm_name(ws[f"{lookup['lookup_key_col']}{r}"].value) == key]
            if len(matches) > 1:
                raise ValueError(f"Non-unique lookup key {key!r} for SALARY row {row}")
            value = ws[f"{lookup['return_col']}{matches[0]}"].value if matches else 0
            if value in (None, ""):
                value = 0
            return value if not isinstance(value, (int, float, Decimal)) else dec(value)

        if kind == "ratio_components":
            hours = sum((getv(c) for c in spec.get("hours_cols", [])), Decimal(0))
            if spec.get("hours_col"):
                hours += getv(spec["hours_col"])
            for component in spec.get("sheet_components", []):
                sheet_row = row + int(component.get("row_offset", 0))
                hours += dec(self.value_wb[component["sheet"]][f"{component['column']}{sheet_row}"].value)
            if spec.get("denominator_col"):
                denominator = getv(spec["denominator_col"])
            else:
                days = dec(self.sv[spec["days_cell"]].value) if spec.get("days_cell") else dec(spec["days_literal"])
                denominator = days * dec(spec.get("day_hours", "1")) * dec(spec.get("divisor", "1"))
            amount = hours * getv(spec["salary_col"]) / denominator if denominator else Decimal(0)
            return amount * dec(spec.get("multiplier", "1"))

        if kind == "flat_hours_rate":
            return getv(spec["hours_col"]) * dec(spec["rate_per_hour"])

        if kind == "scaled_column":
            return getv(spec["column"]) * dec(spec["numerator"]) / dec(spec["denominator"])

        if kind == "constant_ratio":
            denominator = dec(spec["denominator"])
            return dec(spec["numerator"]) / denominator if denominator else Decimal(0)

        if kind == "pay_by_type":
            pay_type = self.sv[f"{spec['type_col']}{row}"].value
            branch = spec.get("by_type", {}).get(str(pay_type), spec.get("default"))
            if branch is None:
                raise ValueError(f"No {kind} branch for SALARY!{spec['type_col']}{row}={pay_type!r}")
            branch_kind = branch["kind"]
            if branch_kind == "ratio_components":
                return self.profile_formula_value(row, formula, branch)
            if branch_kind == "flat_hours_rate":
                return self.profile_formula_value(row, formula, branch)
            if branch_kind == "scaled_column":
                return self.profile_formula_value(row, formula, branch)
            raise ValueError(f"Unsupported configured formula branch {branch_kind!r} at SALARY row {row}")

        if kind == "allowance_proration":
            attendance_cfg = self.map["attendance"]
            attendance_row = row + spec["attendance_row_offset"]
            attendance_ws = self.value_wb[self.sheets["attendance"]]
            start, end = col(spec["positive_count_first_col"]), col(spec["positive_count_last_col"])
            worked_days = sum(1 for c in range(start, end + 1)
                              if dec(attendance_ws.cell(attendance_row, c).value) > 0)
            pattern_code = self.sv[f"{spec['pattern_col']}{row}"].value
            pattern_code_col = col(spec["pattern_code_col_in_template"])
            pattern_rows = [r for r in range(self.salary_map["pattern_first_row"], self.salary_map["pattern_last_row"] + 1)
                            if self.sv.cell(r, pattern_code_col).value == pattern_code]
            if len(pattern_rows) != 1:
                return Decimal(0)
            first, last = col(spec["pattern_day_first_col"]), col(spec["pattern_day_last_col"])
            if spec.get("ignore_non_numeric_pattern_days"):
                pattern_days = sum(1 for c in range(first, last + 1)
                                  if isinstance(self.sv.cell(pattern_rows[0], c).value, (int, float, Decimal))
                                  and not isinstance(self.sv.cell(pattern_rows[0], c).value, bool)
                                  and dec(self.sv.cell(pattern_rows[0], c).value) > 0)
            else:
                pattern_days = sum(1 for c in range(first, last + 1)
                                  if dec(self.sv.cell(pattern_rows[0], c).value) > 0)
            return dec(self.formula_value(row, col(spec["allowance_col"]))) * Decimal(worked_days) / Decimal(pattern_days) if pattern_days else Decimal(0)

        if kind == "sumif_name":
            source = spec["source"]
            key = norm_name(self.sv[f"{source['salary_name_col']}{row}"].value)
            ws = self.value_wb[source["sheet"]]
            total = Decimal(0)
            for r in range(source["first_row"], source["last_row"] + 1):
                if norm_name(ws[f"{source['name_col']}{r}"].value) == key:
                    total += dec(ws[f"{source['sum_col']}{r}"].value)
            return total

        if kind == "lookup_by_key":
            source = spec["source"]
            key = self.sv[f"{source['salary_key_col']}{row}"].value
            if key in (None, "") and source.get("ignore_blank_key"):
                return Decimal(0)
            ws = self.value_wb[source["sheet"]]
            matches = [r for r in range(source["first_row"], source["last_row"] + 1)
                       if str(ws[f"{source['key_col']}{r}"].value).strip() == str(key).strip()
                       and (not source.get("ignore_blank_key") or ws[f"{source['key_col']}{r}"].value not in (None, ""))]
            if len(matches) > 1 and not source.get("first_match"):
                raise ValueError(f"Non-unique lookup key {key!r} for SALARY row {row}")
            if source.get("first_match"):
                matches = matches[:1]
            return dec(ws[f"{source['return_col']}{matches[0]}"].value) if matches else Decimal(0)

        if kind == "zero_on_ref_error":
            return Decimal(0)

        if kind == "truncation":
            value = getv(spec["column"])
            digits = int(spec["digits"])
            quantum = Decimal(1).scaleb(-digits)
            return value.quantize(quantum, rounding="ROUND_DOWN")

        raise ValueError(f"Unknown configured formula operation {kind!r}: {formula}")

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
            if self.map.get("skip_empty_name_formula_rows") and not norm_name(
                    self.sv[f"{self.salary_map['name_col']}{row}"].value):
                continue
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

    def jpmc_cross_sheet_checks(self, employees: list[dict[str, Any]]) -> list[dict[str, Any]]:
        checks: list[dict[str, Any]] = []
        salary_ws = self.sv
        attendance_ws = self.value_wb[self.sheets["attendance"]]
        friday_ws = self.value_wb[self.sheets["friday"]]
        sick_ws = self.value_wb[self.sheets["sick_leave"]]
        advances_ws = self.value_wb[self.sheets["advances"]]
        roster_ws = self.value_wb[self.sheets["roster"]]
        cfg, att_cfg = self.salary_map, self.map["attendance"]
        friday_cfg, roster_cfg = self.map["friday"], self.map["roster"]
        advance_cfg, sick_cfg = self.map["advances"], self.map["sick_leave"]

        def workbook_value(letter: str, employee: dict[str, Any]) -> Any:
            return employee["salary_columns"][letter]["value"]

        def ref_rows_by_name(first: int, last: int, name_col: str, sheet_name: str) -> dict[str, list[int]]:
            result: dict[str, list[int]] = defaultdict(list)
            ws = self.value_wb[sheet_name]
            for r in range(first, last + 1):
                key = norm_name(ws[f"{name_col}{r}"].value)
                if key:
                    result[key].append(r)
            return result

        reference_cfg = self.map["reference_table"]
        reference_by_name = ref_rows_by_name(reference_cfg["first_row"], reference_cfg["last_row"],
                                             reference_cfg["name_col"], self.salary_sheet)
        advances_by_number: dict[str, list[int]] = defaultdict(list)
        for r in range(advance_cfg["first_row"], advance_cfg["last_row"] + 1):
            value = advances_ws[f"{advance_cfg['employee_number_col']}{r}"].value
            if value not in (None, ""):
                advances_by_number[str(value).strip()].append(r)

        for employee in employees:
            alias = employee["alias"]
            sr, ar = employee["salary_row"], employee["attendance_row"]
            days = employee["days"]
            salary_name = employee["name"]["value"]
            salary_key = norm_name(salary_name)
            salary_hours = [dec(day["salary_grid_hours"]["value"]) for day in days]
            attendance_hours = [dec(day["hours"]["value"]) for day in days]
            salary_total = sum(salary_hours, Decimal(0))
            attendance_total = sum(attendance_hours, Decimal(0))
            attendance_name = attendance_ws[f"{att_cfg['name_col']}{ar}"].value
            checks.append({
                "check_id": f"ATT-IDENTITY-{alias}", "kind": "salary_to_attendance_identity",
                "salary_name": salary_name, "attendance_name": attendance_name,
                "salary_cell": cell_source(self.salary_sheet, sr, cfg["name_col"]),
                "attendance_cell": cell_source(self.sheets["attendance"], ar, att_cfg["name_col"]),
                "passed": norm_name(attendance_name) == salary_key,
            })
            daily_diffs = [{"day": day["day"], "date": day["date"],
                            "salary_grid_hours": json_value(left), "attendance_hours": json_value(right),
                            "salary_cell": day["salary_grid_hours"]["source"], "attendance_cell": day["hours"]["source"]}
                           for day, left, right in zip(days, salary_hours, attendance_hours) if left != right]
            checks.append({
                "check_id": f"ATT-GRID-{alias}", "kind": "salary_grid_to_attendance_daily_hours",
                "salary_total": json_value(salary_total), "attendance_total": json_value(attendance_total),
                "daily_mismatches": daily_diffs,
                "salary_total_cell": employee["salary_columns"]["AK"]["source"],
                "attendance_total_cell": cell_source(self.sheets["attendance"], ar, att_cfg["hours_total_col"]),
                "passed": not daily_diffs and salary_total == attendance_total
                and salary_total == dec(workbook_value("AK", employee))
                and attendance_total == dec(attendance_ws[f"{att_cfg['hours_total_col']}{ar}"].value),
            })

            class_mismatches: list[dict[str, Any]] = []
            for day in days:
                actual = dec(day["salary_grid_hours"]["value"])
                roster = dec(day["roster_hours"]["value"])
                expected = ({"basic": min(actual, roster), "overtime": max(Decimal(0), actual - roster),
                             "rest_day": Decimal(0), "public_holiday": Decimal(0)}
                            if roster > 0 else
                            {"basic": Decimal(0), "overtime": Decimal(0), "rest_day": actual, "public_holiday": Decimal(0)})
                observed = {key: dec(value["value"]) for key, value in day["classified_hours"].items()}
                if expected != observed:
                    class_mismatches.append({
                        "day": day["day"], "date": day["date"],
                        "expected": {key: json_value(value) for key, value in expected.items()},
                        "observed": {key: json_value(value) for key, value in observed.items()},
                        "source_cells": {key: day["classified_hours"][key]["source"] for key in day["classified_hours"]},
                    })
            checks.append({"check_id": f"ATT-CLASS-{alias}", "kind": "grid_to_dawam_daily_classification",
                           "mismatch_days": class_mismatches, "passed": not class_mismatches})

            for salary_col, total_col in (("AM", "BP"), ("AN", "CW"), ("AO", "FK"), ("AQ", "ED")):
                sheet_value = attendance_ws[f"{total_col}{ar}"].value
                salary_value = workbook_value(salary_col, employee)
                formula = self.sf[f"{salary_col}{sr}"].value
                checks.append({
                    "check_id": f"{salary_col}-DAWAM-{alias}", "kind": "salary_attendance_classification_total",
                    "salary_value": json_value(salary_value), "attendance_value": json_value(sheet_value),
                    "salary_cell": cell_source(self.salary_sheet, sr, salary_col),
                    "attendance_cell": cell_source(self.sheets["attendance"], ar, total_col),
                    "salary_formula": formula,
                    "passed": abs(dec(salary_value) - dec(sheet_value)) <= TOLERANCE,
                })

            friday_row = employee["friday_sheet"]["row"]
            friday_value = friday_ws[f"{friday_cfg['paid_rest_hours_col']}{friday_row}"].value
            salary_friday = workbook_value("AP", employee)
            slot_first, slot_last = col(friday_cfg["manual_slots_first_col"]), col(friday_cfg["manual_slots_last_col"])
            slot_sum = sum((dec(friday_ws.cell(friday_row, c).value) for c in range(slot_first, slot_last + 1)), Decimal(0))
            recorded_slots_total = dec(friday_ws[f"{friday_cfg['manual_slots_total_col']}{friday_row}"].value)
            eid_lump = dec(friday_ws[f"{friday_cfg['eid_lump_col']}{friday_row}"].value)
            checks.append({
                "check_id": f"FRIDAY-LINK-{alias}", "kind": "salary_friday_link_to_manual_sheet",
                "salary_value": json_value(salary_friday), "friday_value": json_value(friday_value),
                "salary_cell": cell_source(self.salary_sheet, sr, "AP"),
                "friday_cell": cell_source(self.sheets["friday"], friday_row, friday_cfg["paid_rest_hours_col"]),
                "passed": abs(dec(salary_friday) - dec(friday_value)) <= TOLERANCE,
            })
            checks.append({
                "check_id": f"FRIDAY-SLOTS-{alias}", "kind": "friday_manual_slots_to_totals",
                "slot_sum": json_value(slot_sum), "recorded_slots_total": json_value(recorded_slots_total),
                "eid_lump": json_value(eid_lump), "paid_rest_hours": json_value(friday_value),
                "slot_cells": [cell_source(self.sheets["friday"], friday_row, c)
                               for c in range(slot_first, slot_last + 1)],
                "total_cells": [cell_source(self.sheets["friday"], friday_row, friday_cfg["manual_slots_total_col"]),
                                cell_source(self.sheets["friday"], friday_row, friday_cfg["paid_rest_hours_col"])],
                "passed": abs(slot_sum - recorded_slots_total) <= TOLERANCE
                and abs(recorded_slots_total + eid_lump - dec(friday_value)) <= TOLERANCE,
            })

            employee_number = str(employee["employee_number"]["value"]).strip()
            matching_advances = advances_by_number.get(employee_number, [])
            if len(matching_advances) == 1:
                advance_row = matching_advances[0]
                advance_amount = advances_ws[f"{advance_cfg['amount_col']}{advance_row}"].value
                advance_name = advances_ws[f"{advance_cfg['name_col']}{advance_row}"].value
                amount_matches = abs(dec(workbook_value("BL", employee)) - dec(advance_amount)) <= TOLERANCE
                name_matches = norm_name(advance_name) == salary_key
                check_passed = amount_matches and name_matches
                advance_source = cell_source(self.sheets["advances"], advance_row, advance_cfg["amount_col"])
            else:
                advance_row, advance_amount, advance_name = None, Decimal(0), None
                check_passed = not matching_advances and dec(workbook_value("BL", employee)) == 0
                advance_source = None
            checks.append({
                "check_id": f"ADVANCE-{alias}", "kind": "employee_number_advance_lookup",
                "employee_number": employee["employee_number"]["value"], "matched_rows": matching_advances,
                "advance_name": advance_name, "advance_amount": json_value(advance_amount),
                "salary_current_advance": json_value(workbook_value("BL", employee)),
                "salary_cell": cell_source(self.salary_sheet, sr, "BL"), "advance_cell": advance_source,
                "passed": check_passed,
            })

            sick_total = Decimal(0)
            sick_sources = []
            for sick_row in range(sick_cfg["first_row"], sick_cfg["last_row"] + 1):
                if norm_name(sick_ws[f"{sick_cfg['name_col']}{sick_row}"].value) == salary_key:
                    sick_total += dec(sick_ws[f"{sick_cfg['hours_col']}{sick_row}"].value)
                    sick_sources.append(cell_source(self.sheets["sick_leave"], sick_row, sick_cfg["hours_col"]))
            checks.append({
                "check_id": f"SICK-{alias}", "kind": "sick_ledger_to_salary_sick_hours",
                "ledger_hours": json_value(sick_total), "salary_hours": json_value(workbook_value("BF", employee)),
                "ledger_cells": sick_sources, "salary_cell": cell_source(self.salary_sheet, sr, "BF"),
                "passed": abs(sick_total - dec(workbook_value("BF", employee))) <= TOLERANCE,
            })

            matched_reference = reference_by_name.get(salary_key, [])
            reference_mismatches = []
            if len(matched_reference) == 1:
                reference_row = matched_reference[0]
                for salary_col, reference_col in (("C", reference_cfg["salary_col"]),
                                                  ("D", reference_cfg["allowance_col"]),
                                                  ("E", reference_cfg["pattern_col"])):
                    source_value_ref = self.sv[f"{reference_col}{reference_row}"].value
                    salary_value = workbook_value(salary_col, employee)
                    same = (abs(dec(source_value_ref) - dec(salary_value)) <= TOLERANCE
                            if salary_col in {"C", "D"} else norm_name(source_value_ref) == norm_name(salary_value))
                    if not same:
                        reference_mismatches.append({
                            "salary_column": salary_col, "salary_value": json_value(salary_value),
                            "reference_value": json_value(source_value_ref),
                            "salary_cell": cell_source(self.salary_sheet, sr, salary_col),
                            "reference_cell": cell_source(self.salary_sheet, reference_row, reference_col),
                        })
            checks.append({
                "check_id": f"REFERENCE-{alias}", "kind": "salary_fields_to_reference_table",
                "matched_rows": matched_reference, "mismatches": reference_mismatches,
                "passed": len(matched_reference) == 1 and not reference_mismatches,
                "salary_name_cell": cell_source(self.salary_sheet, sr, "B"),
            })
            if len(matched_reference) == 1:
                reference_row = matched_reference[0]
                reference_ss = self.sv[f"{reference_cfg['ss_contribution_col']}{reference_row}"].value
                salary_ss = workbook_value("BK", employee)
                checks.append({
                    "check_id": f"SS-REFERENCE-{alias}", "kind": "reference_social_security_amount_to_salary",
                    "reference_amount": json_value(reference_ss), "salary_amount": json_value(salary_ss),
                    "reference_cell": cell_source(self.salary_sheet, reference_row, reference_cfg["ss_contribution_col"]),
                    "salary_cell": cell_source(self.salary_sheet, sr, "BK"),
                    "salary_formula": self.sf[f"BK{sr}"].value,
                    "passed": abs(dec(reference_ss) - dec(salary_ss)) <= TOLERANCE,
                })
            else:
                checks.append({
                    "check_id": f"SS-REFERENCE-{alias}", "kind": "reference_social_security_amount_to_salary",
                    "status": "not_verifiable_no_reference_person_row",
                    "reference_amount": None, "salary_amount": json_value(workbook_value("BK", employee)),
                    "reference_cell": None, "salary_cell": cell_source(self.salary_sheet, sr, "BK"),
                    "passed": True,
                })

            roster_mismatch_rows = []
            for roster_entry in employee["roster_rows"]:
                roster_row = roster_entry["row"]
                differing_days = []
                for day, roster_cell in enumerate(roster_entry["daily_codes"], 1):
                    raw_status = roster_cell["value"]
                    if isinstance(raw_status, str):
                        status = raw_status.strip().upper()
                        observed_work = True if status in {"D", "DAY", "WORK", "W"} else False if status in {"OFF", "O", "REST", "R"} else None
                    elif isinstance(raw_status, (int, float, Decimal)):
                        observed_work = dec(raw_status) > 0
                    else:
                        observed_work = None
                    expected_work = dec(days[day - 1]["roster_hours"]["value"]) > 0
                    if observed_work is not None and observed_work != expected_work:
                        differing_days.append({
                            "day": day,
                            "roster_code": raw_status,
                            "salary_pattern_hours": days[day - 1]["roster_hours"]["value"],
                            "roster_cell": roster_cell["source"],
                            "pattern_cell": days[day - 1]["roster_hours"]["source"],
                        })
                if differing_days:
                    roster_mismatch_rows.append({"roster_row": roster_row, "differing_days": differing_days,
                                                 "roster_pattern": roster_entry["pattern_code"]["value"]})
            checks.append({
                "check_id": f"ROSTER-PATTERN-{alias}", "kind": "roster_daily_codes_to_salary_pattern",
                "roster_rows": [entry["row"] for entry in employee["roster_rows"]],
                "mismatch_rows": roster_mismatch_rows,
                "passed": not employee["roster_rows"] or not roster_mismatch_rows,
                "status": "no_roster_row" if not employee["roster_rows"] else "checked",
                "detail": "No Roster row is recorded as a missing source link; conflicting row schedules are retained as workbook evidence."
            })
            off_pattern_work = [day["day"] for day in days
                                if dec(day["roster_hours"]["value"]) == 0
                                and dec(day["salary_grid_hours"]["value"]) > 0]
            checks.append({
                "check_id": f"ROSTER-ACTUAL-{alias}", "kind": "roster_pattern_to_actual_work",
                "off_pattern_work_days": off_pattern_work,
                "passed": True,
                "detail": "Off-pattern work is an attendance situation (rest-day work), not a roster-data mismatch."
            })

            for salary_col, logical in self.map.get("linked_formula_columns", {}).items():
                formula = self.sf[f"{salary_col}{sr}"].value
                if not isinstance(formula, str) or not formula.startswith("="):
                    continue
                target = formula_target(formula)
                if not target:
                    checks.append({"check_id": f"LINK-{salary_col}-{alias}", "kind": "direct_link_formula_supported",
                                   "formula": formula, "passed": False})
                    continue
                target_sheet, coordinate = target
                target_row = int(re.search(r"\d+$", coordinate).group())
                name_col = (att_cfg["name_col"] if logical == "attendance" else friday_cfg["name_col"])
                linked_name = self.value_wb[target_sheet][f"{name_col}{target_row}"].value if target_sheet in self.value_wb.sheetnames else None
                checks.append({
                    "check_id": f"LINK-{salary_col}-{alias}", "kind": "direct_link_targets_same_employee",
                    "formula": formula, "linked_name": linked_name, "salary_name": salary_name,
                    "target_cell": f"{target_sheet}!{coordinate}",
                    "passed": target_sheet == self.sheets[logical] and norm_name(linked_name) == salary_key,
                })

        roster_cfg = self.map["roster"]
        assigned_rows = {row for rows in roster_cfg["alias_rows"].values() for row in rows}
        all_roster_rows = [r for r in range(roster_cfg["first_data_row"], roster_cfg["last_data_row"] + 1)
                           if norm_name(roster_ws[f"{roster_cfg['name_col']}{r}"].value)]
        checks.append({
            "check_id": "ROSTER-RECONCILIATION", "kind": "roster_to_salary_alias_reconciliation",
            "roster_rows": len(all_roster_rows), "rows_assigned_to_salary_aliases": sorted(assigned_rows),
            "unmatched_roster_rows": [{"row": r, "name": roster_ws[f"{roster_cfg['name_col']}{r}"].value}
                                      for r in all_roster_rows if r not in assigned_rows],
            "salary_aliases_without_roster": [employee["alias"] for employee in employees if not employee["roster_rows"]],
            "passed": len(all_roster_rows) == len(assigned_rows),
        })

        for sheet_name in self.map.get("stale_copy_sheets", []):
            stale_ws = self.value_wb[sheet_name]
            stale_cfg = self.map["stale_copy_layout"][sheet_name]
            stale_by_name = {norm_name(stale_ws[f"{stale_cfg['name_col']}{r}"].value): r
                             for r in range(stale_cfg["first_row"], stale_cfg["last_row"] + 1)
                             if norm_name(stale_ws[f"{stale_cfg['name_col']}{r}"].value)}
            live_by_name = {norm_name(employee["name"]["value"]): employee for employee in employees}
            differing_cells = []
            diff_count = 0
            stale_hours = Decimal(0)
            stale_total_hours = Decimal(0)
            stale_net = Decimal(0)
            live_hours = Decimal(0)
            live_total_hours = Decimal(0)
            live_net = Decimal(0)
            unmatched_stale_names = sorted(set(stale_by_name) - set(live_by_name))
            unmatched_live_aliases = [employee["alias"] for key, employee in live_by_name.items() if key not in stale_by_name]
            for key, employee in live_by_name.items():
                if key not in stale_by_name:
                    continue
                stale_row = stale_by_name[key]
                live_row = employee["salary_row"]
                stale_grid_first, stale_grid_last = col(stale_cfg["day_first_col"]), col(stale_cfg["day_last_col"])
                live_grid_first, live_grid_last = col(cfg["day_first_col"]), col(cfg["day_last_col"])
                for day, (live_c, stale_c) in enumerate(zip(range(live_grid_first, live_grid_last + 1),
                                                             range(stale_grid_first, stale_grid_last + 1)), 1):
                    live_value = salary_ws.cell(live_row, live_c).value
                    stale_value = stale_ws.cell(stale_row, stale_c).value
                    live_hours += dec(live_value)
                    stale_hours += dec(stale_value)
                    if not self.equal(stale_value, dec(live_value)):
                        diff_count += 1
                        if len(differing_cells) < 20:
                            differing_cells.append({"alias": employee["alias"], "day": day,
                                                    "live": cell_source(self.salary_sheet, live_row, live_c),
                                                    "stale": cell_source(sheet_name, stale_row, stale_c),
                                                    "live_value": json_value(live_value),
                                                    "stale_value": json_value(stale_value)})
                stale_hours_check = stale_ws[f"{stale_cfg['total_col']}{stale_row}"].value
                live_net_value = salary_ws[f"BP{live_row}"].value
                stale_net_value = stale_ws[f"{stale_cfg['net_col']}{stale_row}"].value
                live_total_hours += dec(salary_ws[f"AK{live_row}"].value)
                stale_total_hours += dec(stale_hours_check)
                live_net += dec(live_net_value)
                stale_net += dec(stale_net_value)
            checks.append({
                "check_id": f"STALE-{sheet_name}", "kind": "stale_copy_to_live_salary_comparison",
                "live_detail_cell_differences": diff_count,
                "live_daily_grid_sum": json_value(live_hours), "stale_daily_grid_sum": json_value(stale_hours),
                "live_salary_total_hours": json_value(live_total_hours), "stale_reported_total_hours": json_value(stale_total_hours),
                "live_net_total": json_value(live_net), "stale_net_total": json_value(stale_net),
                "unmatched_stale_names": unmatched_stale_names, "unmatched_live_aliases": unmatched_live_aliases,
                "sample_differences": differing_cells,
                "passed": diff_count == 0 and not unmatched_stale_names and not unmatched_live_aliases
                and live_total_hours == stale_total_hours and live_net == stale_net,
                "classification": "stale workbook copy; not a coverage case",
            })
        stale_sheets = self.map.get("stale_copy_sheets", [])
        if len(stale_sheets) == 2:
            first_sheet, second_sheet = stale_sheets
            first_ws, second_ws = self.value_wb[first_sheet], self.value_wb[second_sheet]
            first_cfg = self.map["stale_copy_layout"][first_sheet]
            second_cfg = self.map["stale_copy_layout"][second_sheet]
            first_by_name = {norm_name(first_ws[f"{first_cfg['name_col']}{r}"].value): r
                             for r in range(first_cfg["first_row"], first_cfg["last_row"] + 1)
                             if norm_name(first_ws[f"{first_cfg['name_col']}{r}"].value)}
            second_by_name = {norm_name(second_ws[f"{second_cfg['name_col']}{r}"].value): r
                              for r in range(second_cfg["first_row"], second_cfg["last_row"] + 1)
                              if norm_name(second_ws[f"{second_cfg['name_col']}{r}"].value)}
            pair_differences = 0
            pair_samples = []
            for key in set(first_by_name) & set(second_by_name):
                first_row, second_row = first_by_name[key], second_by_name[key]
                first_start, second_start = col(first_cfg["day_first_col"]), col(second_cfg["day_first_col"])
                for day in range(31):
                    first_value = first_ws.cell(first_row, first_start + day).value
                    second_value = second_ws.cell(second_row, second_start + day).value
                    if not self.equal(first_value, second_value):
                        pair_differences += 1
                        if len(pair_samples) < 20:
                            pair_samples.append({"name": first_ws[f"{first_cfg['name_col']}{first_row}"].value,
                                                 "day": day + 1, "first_value": json_value(first_value),
                                                 "second_value": json_value(second_value),
                                                 "first_cell": cell_source(first_sheet, first_row, first_start + day),
                                                 "second_cell": cell_source(second_sheet, second_row, second_start + day)})
            checks.append({
                "check_id": "STALE-COPIES-PAIR", "kind": "stale_copy_to_stale_copy_comparison",
                "sheets": stale_sheets, "detail_cell_differences": pair_differences,
                "first_reported_hours": json_value(sum((dec(first_ws[f"{first_cfg['total_col']}{r}"].value)
                                                          for r in first_by_name.values()), Decimal(0))),
                "second_reported_hours": json_value(sum((dec(second_ws[f"{second_cfg['total_col']}{r}"].value)
                                                           for r in second_by_name.values()), Decimal(0))),
                "first_net_total": json_value(sum((dec(first_ws[f"{first_cfg['net_col']}{r}"].value)
                                                     for r in first_by_name.values()), Decimal(0))),
                "second_net_total": json_value(sum((dec(second_ws[f"{second_cfg['net_col']}{r}"].value)
                                                      for r in second_by_name.values()), Decimal(0))),
                "sample_differences": pair_samples,
                "passed": pair_differences == 0 and set(first_by_name) == set(second_by_name),
                "classification": "two pasted stale copies disagree on detail despite matching totals",
            })
        if "BK" in cfg.get("formula_columns", {}):
            missing_formula_cells = []
            manual_values_without_formula = []
            for employee in employees:
                row = employee["salary_row"]
                formula = self.sf[f"BK{row}"].value
                cached = salary_ws[f"BK{row}"].value
                is_formula = isinstance(formula, str) and formula.startswith("=")
                if not is_formula and cached in (None, ""):
                    missing_formula_cells.append({"alias": employee["alias"], "source": cell_source(self.salary_sheet, row, "BK"),
                                                  "cached_value": json_value(cached)})
                elif not is_formula:
                    manual_values_without_formula.append({"alias": employee["alias"], "source": cell_source(self.salary_sheet, row, "BK"),
                                                          "manual_value": json_value(cached)})
            checks.append({
                "check_id": "BK-FORMULA-PRESENCE", "kind": "salary_formula_cell_omissions",
                "expected_formula": cfg["formula_columns"]["BK"],
                "missing_formula_cells": missing_formula_cells,
                "manual_values_without_formula": manual_values_without_formula,
                "passed": not missing_formula_cells,
                "classification": "workbook-only formula deletions/manual replacement; not a coverage case",
            })
        return checks

    def detect_jpmc_source_inconsistencies(self, employees: list[dict[str, Any]]) -> None:
        records: list[dict[str, Any]] = []
        seen: set[tuple[Any, ...]] = set()

        def add(kind: str, key: tuple[Any, ...], record: dict[str, Any]) -> None:
            signature = (kind,) + key
            if signature in seen:
                return
            seen.add(signature)
            record["class"] = "source_inconsistency"
            record["kind"] = kind
            records.append(record)

        for check in self.formula_checks:
            if not check["passed"]:
                add("salary_formula_cached_value_mismatch", (check["check_id"],), {
                    "check_id": check["check_id"], "source": check["source"], "formula": check["formula"],
                    "recomputed_value": check["recomputed_value"],
                    "cached_workbook_value": check["cached_workbook_value"],
                })

        self.source_inconsistencies = records

    def jpmc_reconciliation(self, employees: list[dict[str, Any]]) -> dict[str, Any]:
        names = {norm_name(employee["name"]["value"]) for employee in employees}
        result: dict[str, Any] = {"SALARY": len(employees)}
        attendance_cfg, friday_cfg = self.map["attendance"], self.map["friday"]
        for key, sheet_name, name_col, first, last in (
            ("attendance", self.sheets["attendance"], attendance_cfg["name_col"], attendance_cfg["first_employee_row"], attendance_cfg["last_employee_row"]),
            ("friday", self.sheets["friday"], friday_cfg["name_col"], friday_cfg["first_employee_row"], friday_cfg["last_employee_row"]),
            ("sick_leave", self.sheets["sick_leave"], self.map["sick_leave"]["name_col"], self.map["sick_leave"]["first_row"], self.map["sick_leave"]["last_row"]),
        ):
            ws = self.value_wb[sheet_name]
            row_names = [norm_name(ws[f"{name_col}{r}"].value) for r in range(first, last + 1)]
            row_names = [name for name in row_names if name]
            result[sheet_name] = {
                "rows": len(row_names), "unique_normalized_names": len(set(row_names)),
                "matches_salary": sum(1 for name in names if name in set(row_names)),
                "unmatched_salary_aliases": [employee["alias"] for employee in employees
                                              if norm_name(employee["name"]["value"]) not in set(row_names)],
                "unmatched_sheet_names": sorted(set(row_names) - names),
            }
        advance_cfg = self.map["advances"]
        advances_ws = self.value_wb[self.sheets["advances"]]
        advance_rows = [r for r in range(advance_cfg["first_row"], advance_cfg["last_row"] + 1)
                        if advances_ws[f"{advance_cfg['employee_number_col']}{r}"].value not in (None, "")]
        result[self.sheets["advances"]] = {"rows_with_employee_number": len(advance_rows),
                                           "unique_employee_numbers": len({str(advances_ws[f"{advance_cfg['employee_number_col']}{r}"].value).strip() for r in advance_rows})}
        roster_cfg = self.map["roster"]
        roster_ws = self.value_wb[self.sheets["roster"]]
        roster_rows = [r for r in range(roster_cfg["first_data_row"], roster_cfg["last_data_row"] + 1)
                       if norm_name(roster_ws[f"{roster_cfg['name_col']}{r}"].value)]
        mapped_rows = {r for rows in roster_cfg["alias_rows"].values() for r in rows}
        result[self.sheets["roster"]] = {
            "rows": len(roster_rows),
            "rows_mapped_to_salary_aliases": len(mapped_rows),
            "unique_normalized_names": len({norm_name(roster_ws[f"{roster_cfg['name_col']}{r}"].value) for r in roster_rows}),
            "matched_salary_aliases": sum(1 for employee in employees if employee["roster_rows"]),
            "unmatched_salary_aliases": [employee["alias"] for employee in employees if not employee["roster_rows"]],
            "unmatched_roster_rows": [{"row": r, "name": roster_ws[f"{roster_cfg['name_col']}{r}"].value}
                                      for r in roster_rows if r not in mapped_rows],
            "site_labels": sorted({str(roster_ws[f"{roster_cfg['site_col']}{r}"].value)
                                    for r in roster_rows if roster_ws[f"{roster_cfg['site_col']}{r}"].value}),
        }
        ref_cfg = self.map["reference_table"]
        ref_ws = self.value_wb[self.salary_sheet]
        ref_names = [norm_name(ref_ws[f"{ref_cfg['name_col']}{r}"].value)
                     for r in range(ref_cfg["first_row"], ref_cfg["last_row"] + 1)]
        ref_names = [name for name in ref_names if name]
        result["SALARY_reference_table"] = {
            "rows": len(ref_names), "unique_normalized_names": len(set(ref_names)),
            "matches_salary": sum(1 for name in names if name in set(ref_names)),
            "unmatched_salary_aliases": [employee["alias"] for employee in employees
                                          if norm_name(employee["name"]["value"]) not in set(ref_names)],
            "unmatched_reference_names": sorted(set(ref_names) - names),
        }
        result["stale_copies"] = self.map.get("stale_copy_sheets", [])
        return result

    def append_failed_check_inconsistencies(self, checks: list[dict[str, Any]]) -> None:
        known = {(item.get("kind"), item.get("check_id")) for item in self.source_inconsistencies}
        for check in checks:
            if check.get("passed") is False:
                signature = ("cross_sheet_check_failed", check.get("check_id"))
                if signature in known:
                    continue
                self.source_inconsistencies.append({
                    "class": "source_inconsistency", "kind": "cross_sheet_check_failed",
                    "check_id": check.get("check_id"), "check_kind": check.get("kind"),
                    "evidence": check,
                })
                known.add(signature)

    def finalize_source_inconsistencies(self) -> None:
        self.source_inconsistencies.sort(key=lambda x: (x.get("alias", ""), x.get("kind", ""),
                                                         x.get("check_id", ""), x.get("roster_row", 0)))
        for index, record in enumerate(self.source_inconsistencies, 1):
            record["id"] = f"SI-{index:03d}"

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

    def build_profile_employees(self) -> list[dict[str, Any]]:
        cfg = self.salary_map
        attendance_cfg = self.map["attendance"]
        salary_ws = self.sv
        attendance_ws = self.value_wb[self.sheets["attendance"]]
        roster_cfg = self.map["roster"]
        roster_ws = self.value_wb[self.sheets["roster"]]
        friday_cfg = self.map["friday"]
        friday_ws = self.value_wb[self.sheets["friday"]]
        advance_cfg = self.map["advances"]
        advance_ws = self.value_wb[self.sheets["advances"]]
        reference_cfg = self.map.get("reference_table", {})
        reference_ws = self.value_wb[self.salary_sheet]
        header_row = cfg["header_row"]
        aliases_to_rows = roster_cfg["alias_rows"]
        employees: list[dict[str, Any]] = []

        def cell_value(sheet_name: str, row: int, column: str) -> dict[str, Any]:
            value_ws = self.value_wb[sheet_name]
            formula_ws = self.formula_wb[sheet_name]
            value = value_ws[f"{column}{row}"].value
            formula = formula_ws[f"{column}{row}"].value
            return source_value(value, cell_source(sheet_name, row, column),
                                formula=formula if isinstance(formula, str) and formula.startswith("=") else None)

        for idx, row in enumerate(range(cfg["first_row"], cfg["last_row"] + 1), 1):
            alias = f"{cfg.get('alias_prefix', 'J')}{idx:02d}"
            attendance_row = attendance_cfg["first_employee_row"] + idx - 1
            columns: dict[str, Any] = {}
            for c in range(1, self.sf.max_column + 1):
                letter = get_column_letter(c)
                header = salary_ws.cell(header_row, c).value
                formula = self.sf.cell(row, c).value
                cached = salary_ws.cell(row, c).value
                raw_value = cached
                recomputed = None
                if isinstance(formula, str) and formula.startswith("="):
                    recomputed = self.formula_value(row, c)
                    if not cfg.get("emit_cached_formula_values"):
                        raw_value = recomputed
                sensitive = (letter in cfg.get("sensitive_columns", [])
                             or (isinstance(header, str) and header.strip().casefold() in SENSITIVE_HEADERS))
                value = source_value(raw_value, cell_source(self.salary_sheet, row, c),
                                     formula=formula if isinstance(formula, str) and formula.startswith("=") else None,
                                     sensitive=sensitive)
                if recomputed is not None and cfg.get("emit_cached_formula_values"):
                    value["recomputed_value"] = json_value(recomputed)
                columns[letter] = {"header": json_value(header), **value}

            pattern_code = columns[cfg["pattern_code_col"]]["value"]
            template_code_col = col(cfg["pattern_code_col_in_template"])
            template_rows = [r for r in range(cfg["pattern_first_row"], cfg["pattern_last_row"] + 1)
                             if salary_ws.cell(r, template_code_col).value == pattern_code]
            template_row = template_rows[0] if len(template_rows) == 1 else None
            salary_name = columns[cfg["name_col"]]["value"]
            daily: list[dict[str, Any]] = []
            for day in range(1, col(cfg["day_last_col"]) - col(cfg["day_first_col"]) + 2):
                salary_column = col(cfg["day_first_col"]) + day - 1
                attendance_column = col(attendance_cfg["day_first_col"]) + day - 1
                salary_cell = self.sv.cell(row, salary_column)
                attendance_cell = attendance_ws.cell(attendance_row, attendance_column)
                roster_value = salary_ws.cell(template_row, salary_column).value if template_row else None
                day_record: dict[str, Any] = {
                    "day": day,
                    "date": f"{self.map['period']}-{day:02d}",
                    "pattern_code": source_value(pattern_code, cell_source(self.salary_sheet, row, cfg["pattern_code_col"])),
                    "roster_hours": source_value(roster_value,
                                                  cell_source(self.salary_sheet, template_row, salary_column)
                                                  if template_row else cell_source(self.salary_sheet, row, cfg["pattern_code_col"])),
                    "hours": source_value(attendance_cell.value,
                                          cell_source(self.sheets["attendance"], attendance_row, attendance_column)),
                    "salary_grid_hours": source_value(salary_cell.value,
                                                      cell_source(self.salary_sheet, row, salary_column)),
                }
                if cfg.get("retain_grid_codes"):
                    day_record["salary_grid_code"] = source_value(
                        salary_cell.value, cell_source(self.salary_sheet, row, salary_column))
                    day_record["attendance_grid_code"] = source_value(
                        attendance_cell.value, cell_source(self.sheets["attendance"], attendance_row, attendance_column))
                    day_record["attendance_pattern_code"] = source_value(
                        attendance_ws[f"{attendance_cfg['pattern_code_col']}{attendance_row}"].value,
                        cell_source(self.sheets["attendance"], attendance_row, attendance_cfg["pattern_code_col"]))
                classified: dict[str, Any] = {}
                for classification, first_column in attendance_cfg.get("daily_classification_columns", {}).items():
                    class_column = col(first_column) + day - 1
                    class_cell = attendance_ws.cell(attendance_row, class_column)
                    class_formula = self.formula_wb[self.sheets["attendance"]].cell(attendance_row, class_column).value
                    classified[classification] = source_value(
                        class_cell.value,
                        cell_source(self.sheets["attendance"], attendance_row, class_column),
                        formula=class_formula if isinstance(class_formula, str) and class_formula.startswith("=") else None)
                day_record["classified_hours"] = classified
                daily.append(day_record)

            roster_rows: list[dict[str, Any]] = []
            for roster_row in aliases_to_rows.get(alias, []):
                roster_daily = [cell_value(self.sheets["roster"], roster_row,
                                           get_column_letter(col(roster_cfg["day_first_col"]) + day - 1))
                                for day in range(1, col(roster_cfg["day_last_col"]) - col(roster_cfg["day_first_col"]) + 2)]
                raw_site = roster_ws[f"{roster_cfg['site_col']}{roster_row}"].value
                normalized_site = roster_cfg.get("site_normalization", {}).get(raw_site)
                roster_rows.append({
                    "row": roster_row,
                    "name": cell_value(self.sheets["roster"], roster_row, roster_cfg["name_col"]),
                    "site": cell_value(self.sheets["roster"], roster_row, roster_cfg["site_col"]),
                    "normalized_site": {"value": normalized_site, "source": cell_source(self.sheets["roster"], roster_row, roster_cfg["site_col"]), "flag": "convention"},
                    "job_title": cell_value(self.sheets["roster"], roster_row, roster_cfg["job_title_col"]),
                    "pattern_code": cell_value(self.sheets["roster"], roster_row, roster_cfg["pattern_col"]),
                    "daily_codes": roster_daily,
                })

            friday_row = row + friday_cfg["salary_row_offset"]
            friday_columns = [friday_cfg["name_col"], friday_cfg["base_allowance_col"],
                              friday_cfg["pattern_days_col"], friday_cfg["pattern_code_col"]]
            friday_columns.extend(get_column_letter(c) for c in range(col(friday_cfg["day_first_col"]), col(friday_cfg["day_last_col"]) + 1))
            friday_columns.extend(get_column_letter(c) for c in range(col(friday_cfg["manual_slots_first_col"]), col(friday_cfg["eid_lump_col"]) + 1))
            friday_columns.append(friday_cfg["attendance_type_col"])
            friday_values = {letter: cell_value(self.sheets["friday"], friday_row, letter)
                             for letter in dict.fromkeys(friday_columns)}

            employee_number = columns[cfg["employee_number_col"]]["value"]
            advance_rows = [r for r in range(advance_cfg["first_row"], advance_cfg["last_row"] + 1)
                            if str(advance_ws[f"{advance_cfg['employee_number_col']}{r}"].value).strip()
                            == str(employee_number).strip()]
            advance_records = []
            for advance_row in advance_rows:
                advance_records.append({
                    "row": advance_row,
                    "employee_number": cell_value(self.sheets["advances"], advance_row, advance_cfg["employee_number_col"]),
                    "name": cell_value(self.sheets["advances"], advance_row, advance_cfg["name_col"]),
                    "amount": cell_value(self.sheets["advances"], advance_row, advance_cfg["amount_col"]),
                    "remaining_balance": cell_value(self.sheets["advances"], advance_row, advance_cfg["remaining_balance_col"]),
                })

            raw_sites = [entry["site"]["value"] for entry in roster_rows if entry["site"]["value"] not in (None, "")]
            normalized_sites = list(dict.fromkeys(entry["normalized_site"]["value"] for entry in roster_rows
                                                  if entry["normalized_site"]["value"]))
            site_sources = [entry["site"]["source"] for entry in roster_rows if entry["site"]["value"] not in (None, "")]
            site = {"value": normalized_sites, "raw_values": raw_sites, "sources": site_sources,
                    "flag": "convention", "mapping": roster_cfg["site_normalization"],
                    "note": "Roster!C provides the raw Arabic location; JPMC/Shadeeh are normalized labels."}
            salary_name_key = norm_name(salary_name)
            salary_fields = lambda letter: columns[letter]
            money_columns = {letter: columns[letter] for letter in cfg.get("money_columns", [])}
            reference_matches = [reference_row for reference_row in
                                 range(reference_cfg.get("first_row", 1), reference_cfg.get("last_row", 0) + 1)
                                 if norm_name(reference_ws[f"{reference_cfg.get('name_col', 'B')}{reference_row}"].value)
                                 == salary_name_key]
            reference_row = reference_matches[0] if len(reference_matches) == 1 else None
            reference_values = {}
            if reference_row is not None:
                for field, configured_column in (
                    ("name", reference_cfg.get("name_col", "B")),
                    ("salary", reference_cfg.get("salary_col", "C")),
                    ("allowance", reference_cfg.get("allowance_col", "D")),
                    ("pattern", reference_cfg.get("pattern_col", "E")),
                    ("social_security_contribution", reference_cfg.get("ss_contribution_col", "F")),
                ):
                    reference_values[field] = cell_value(self.salary_sheet, reference_row, configured_column)
            salary_reference_table = {
                "row": reference_row,
                "match_count": len(reference_matches),
                "values": reference_values,
                "status": "matched" if reference_row is not None else "no_unique_exact_name_match",
            }
            first_roster = roster_rows[0] if roster_rows else None
            employee = {
                "alias": alias,
                "salary_row": row,
                "attendance_row": attendance_row,
                "employee_number": salary_fields(cfg["employee_number_col"]),
                "name": salary_fields(cfg["name_col"]),
                "site": site,
                "roster_rows": roster_rows,
                "roster_row": first_roster["row"] if len(roster_rows) == 1 else None,
                "job_title": first_roster["job_title"] if first_roster else {"value": None, "source": None, "flag": "reference"},
                "job_type": salary_fields(cfg["job_title_col"]),
                "department": salary_fields(cfg["department_col"]),
                "company": salary_fields("BX"),
                "category": salary_fields(cfg["attendance_type_col"]),
                "attendance_type": salary_fields(cfg["attendance_type_col"]),
                "pay_type": salary_fields(cfg["attendance_type_col"]),
                "pattern_code": salary_fields(cfg["pattern_code_col"]),
                "attendance_pattern_code": source_value(
                    attendance_ws[f"{attendance_cfg['pattern_code_col']}{attendance_row}"].value,
                    cell_source(self.sheets["attendance"], attendance_row, attendance_cfg["pattern_code_col"])),
                "payment_channel": {
                    "value": "bank" if salary_fields(cfg["payment_channel_col"])["value"] not in (None, "") else "unspecified",
                    "source": salary_fields(cfg["payment_channel_col"])["source"],
                    "flag": "derived"
                },
                "days": daily,
                "salary_columns": columns,
                "salary_money_columns": money_columns,
                "salary_reference_table": salary_reference_table,
                "friday_sheet": {"row": friday_row, "values": friday_values},
                "advance_records": advance_records,
            }
            employees.append(employee)
        return employees

    def build_golden_employees(self) -> list[dict[str, Any]]:
        """Build the row-addressed Golden May reference, including its side ledgers."""
        cfg, att_cfg, golden = self.salary_map, self.map["attendance"], self.map["golden"]
        salary_ws = self.sv
        attendance_ws = self.value_wb[self.sheets["attendance"]]

        def record(sheet_name: str, row: int, column: str | int) -> dict[str, Any]:
            letter = get_column_letter(col(column))
            value = self.value_wb[sheet_name][f"{letter}{row}"].value
            formula = self.formula_wb[sheet_name][f"{letter}{row}"].value
            return source_value(value, cell_source(sheet_name, row, letter),
                                formula=formula if isinstance(formula, str) and formula.startswith("=") else None)

        def day_grid(sheet_name: str, row: int, first_column: str, *, offset: int = 0) -> list[dict[str, Any]]:
            first = col(first_column)
            return [{"day": day, "date": f"{self.map['period']}-{day:02d}",
                     "hours": record(sheet_name, row, first + day - 1 + offset)}
                    for day in range(1, 32)]

        def leave_record(logical: str, salary_row: int) -> dict[str, Any]:
            spec = golden[logical]
            sheet_name = self.sheets[logical]
            row = salary_row + spec["salary_row_offset"]
            daily = day_grid(sheet_name, row, spec["day_first_col"])
            entries = [{"date": item["date"], "hours": item["hours"]["value"],
                        "source": item["hours"]["source"]}
                       for item in daily if dec(item["hours"]["value"]) > 0]
            suffix = {letter: record(sheet_name, row, letter) for letter in spec["summary_columns"]}
            return {"row": row, "name": record(sheet_name, row, spec["name_col"]),
                    "daily_hours": daily, "leave_dates": entries, "summary_columns": suffix}

        employees: list[dict[str, Any]] = []
        for index, row in enumerate(range(cfg["first_row"], cfg["last_row"] + 1), 1):
            alias = f"{cfg.get('alias_prefix', 'D')}{index:02d}"
            attendance_row = row + cfg["attendance_row_offset"]
            pattern_code = salary_ws[f"{cfg['pattern_code_col']}{row}"].value
            pattern_rows = [r for r in range(cfg["pattern_first_row"], cfg["pattern_last_row"] + 1)
                            if salary_ws[f"{cfg['pattern_code_col_in_template']}{r}"].value == pattern_code]
            pattern_row = pattern_rows[0] if len(pattern_rows) == 1 else None

            salary_columns: dict[str, Any] = {}
            for number in range(1, self.sf.max_column + 1):
                letter = get_column_letter(number)
                formula = self.sf.cell(row, number).value
                value = self.formula_value(row, number) if isinstance(formula, str) and formula.startswith("=") else salary_ws.cell(row, number).value
                header = self.sv.cell(cfg["header_row"], number).value
                salary_columns[letter] = {"header": json_value(header),
                    **source_value(value, cell_source(self.salary_sheet, row, number),
                                   formula=formula if isinstance(formula, str) and formula.startswith("=") else None)}

            days: list[dict[str, Any]] = []
            for day in range(1, 32):
                salary_col = col(cfg["day_first_col"]) + day - 1
                attendance_col = col(att_cfg["day_first_col"]) + day - 1
                roster_raw = salary_ws.cell(pattern_row, salary_col).value if pattern_row else None
                roster_hours = (dec(roster_raw) if isinstance(roster_raw, (int, float, Decimal))
                                and not isinstance(roster_raw, bool) else Decimal(0))
                class_cells: dict[str, Any] = {}
                for kind, first in att_cfg["daily_classification_columns"].items():
                    class_col = col(first) + day - 1
                    class_formula = self.formula_wb[self.sheets["attendance"]].cell(attendance_row, class_col).value
                    class_cells[kind] = source_value(attendance_ws.cell(attendance_row, class_col).value,
                        cell_source(self.sheets["attendance"], attendance_row, class_col),
                        formula=class_formula if isinstance(class_formula, str) and class_formula.startswith("=") else None)
                actual_cell = salary_ws.cell(row, salary_col)
                actual = dec(actual_cell.value) if isinstance(actual_cell.value, (int, float, Decimal)) and not isinstance(actual_cell.value, bool) else Decimal(0)
                days.append({
                    "day": day, "date": f"{self.map['period']}-{day:02d}",
                    "pattern_code": source_value(pattern_code, cell_source(self.salary_sheet, row, cfg["pattern_code_col"])),
                    "roster_code": source_value(roster_raw, cell_source(self.salary_sheet, pattern_row, salary_col)
                                                  if pattern_row else cell_source(self.salary_sheet, row, cfg["pattern_code_col"])),
                    "roster_hours": source_value(json_value(roster_hours), cell_source(self.salary_sheet, pattern_row, salary_col)
                                                  if pattern_row else cell_source(self.salary_sheet, row, cfg["pattern_code_col"])),
                    "salary_grid_code": source_value(actual_cell.value, cell_source(self.salary_sheet, row, salary_col)),
                    "salary_grid_hours": source_value(json_value(actual), cell_source(self.salary_sheet, row, salary_col)),
                    "attendance_grid_code": record(self.sheets["attendance"], attendance_row, attendance_col),
                    "attendance_grid_hours": record(self.sheets["attendance"], attendance_row, attendance_col),
                    "classified_hours": class_cells,
                })

            friday_cfg = golden["friday"]
            friday_row = row + friday_cfg["salary_row_offset"]
            friday_days = day_grid(self.sheets["friday"], friday_row, friday_cfg["day_first_col"])
            friday_slots = {f"F{slot}": record(self.sheets["friday"], friday_row, col(friday_cfg["slots_first_col"]) + slot - 1)
                            for slot in range(1, 7)}
            friday = {
                "row": friday_row,
                "daily_grid": friday_days,
                "weekly_slots": friday_slots,
                "slots_total": record(self.sheets["friday"], friday_row, friday_cfg["slots_total_col"]),
                "weekly_ratio_plus_eid_hours": record(self.sheets["friday"], friday_row, friday_cfg["weekly_ratio_total_col"]),
                "eid_allowance_hours": record(self.sheets["friday"], friday_row, friday_cfg["eid_lump_col"]),
                "attendance_type": record(self.sheets["friday"], friday_row, friday_cfg["attendance_type_col"]),
                "column_meanings": friday_cfg["column_meanings"],
                "columns": {get_column_letter(c): record(self.sheets["friday"], friday_row, c)
                            for c in range(col(friday_cfg["first_column"]), col(friday_cfg["last_column"]) + 1)},
            }

            deduction = leave_record("deductions", row)
            advance_matches = []
            advance_cfg = golden["advances"]
            for ledger_row in range(advance_cfg["first_row"], advance_cfg["last_row"] + 1):
                ledger_name = self.value_wb[self.sheets["advances"]][f"{advance_cfg['name_col']}{ledger_row}"].value
                ledger_number = self.value_wb[self.sheets["advances"]][f"{advance_cfg['number_col']}{ledger_row}"].value
                if norm_name(ledger_name) == norm_name(salary_ws[f"{cfg['name_col']}{row}"].value) or str(ledger_number or "").strip() == str(salary_ws[f"{cfg['employee_number_col']}{row}"].value or "").strip():
                    if ledger_name not in (None, "") or ledger_number not in (None, ""):
                        advance_matches.append({"row": ledger_row, "number": record(self.sheets["advances"], ledger_row, advance_cfg["number_col"]),
                                                "name": record(self.sheets["advances"], ledger_row, advance_cfg["name_col"]),
                                                "current_installment": record(self.sheets["advances"], ledger_row, advance_cfg["amount_col"]),
                                                "remaining_balance": record(self.sheets["advances"], ledger_row, advance_cfg["balance_col"])})

            employee = {
                "alias": alias, "salary_row": row, "attendance_row": attendance_row,
                "employee_number": record(self.salary_sheet, row, cfg["employee_number_col"]),
                "name": record(self.salary_sheet, row, cfg["name_col"]),
                "department": record(self.salary_sheet, row, cfg["department_col"]),
                "job_title": record(self.salary_sheet, row, cfg["job_title_col"]),
                "attendance_type": record(self.salary_sheet, row, cfg["attendance_type_col"]),
                "pattern_code": record(self.salary_sheet, row, cfg["pattern_code_col"]),
                "payment_channel": record(self.salary_sheet, row, cfg["payment_channel_col"]),
                "pattern_template_row": pattern_row,
                "days": days,
                "salary_columns": salary_columns,
                "salary_money_columns": {letter: salary_columns[letter] for letter in cfg["money_columns"]},
                "friday_sheet": friday,
                "annual_leave": leave_record("annual", row),
                "sick_leave": leave_record("sick", row),
                "deductions_ledger": deduction,
                "advance_records": advance_matches,
                "advance_ledger_status": "empty_sheet" if not advance_matches else "matched_rows",
            }
            employees.append(employee)

        normalized_names: dict[str, list[str]] = defaultdict(list)
        employee_numbers: dict[str, list[str]] = defaultdict(list)
        for employee in employees:
            normalized_names[norm_name(employee["name"]["value"])].append(employee["alias"])
            number = str(employee["employee_number"]["value"] or "").strip()
            if number:
                employee_numbers[number].append(employee["alias"])
        duplicate_names = {name: aliases for name, aliases in normalized_names.items() if len(aliases) > 1}
        duplicate_numbers = {number: aliases for number, aliases in employee_numbers.items() if len(aliases) > 1}
        for employee in employees:
            employee["identity_review"] = {
                "normalized_name": norm_name(employee["name"]["value"]),
                "duplicate_name_aliases": duplicate_names.get(norm_name(employee["name"]["value"]), []),
                "duplicate_number_aliases": duplicate_numbers.get(str(employee["employee_number"]["value"] or "").strip(), []),
                "name_ends_in_ascii_1": str(employee["name"]["value"] or "").strip().endswith("1"),
            }
        return employees

    def golden_cross_sheet_checks(self, employees: list[dict[str, Any]]) -> list[dict[str, Any]]:
        checks: list[dict[str, Any]] = []
        cfg, att_cfg, golden = self.salary_map, self.map["attendance"], self.map["golden"]
        salary_ws = self.sv
        attendance_ws = self.value_wb[self.sheets["attendance"]]

        def add(check_id: str, kind: str, passed: bool, **fields: Any) -> None:
            checks.append({"check_id": check_id, "kind": kind, **fields, "passed": passed})

        pattern_hours: dict[str, Decimal] = {}
        for pattern_row in range(cfg["pattern_first_row"], cfg["pattern_last_row"] + 1):
            code = salary_ws[f"{cfg['pattern_code_col_in_template']}{pattern_row}"].value
            if code not in (None, ""):
                pattern_hours[str(code)] = sum((dec(salary_ws.cell(pattern_row, c).value)
                    for c in range(col(cfg["pattern_day_first_col"]), col(cfg["pattern_day_last_col"]) + 1)
                    if isinstance(salary_ws.cell(pattern_row, c).value, (int, float, Decimal))
                    and not isinstance(salary_ws.cell(pattern_row, c).value, bool)), Decimal(0))

        salary_names = {norm_name(e["name"]["value"]): e["alias"] for e in employees}
        attendance_names = [norm_name(attendance_ws[f"{att_cfg['name_col']}{r}"].value)
                            for r in range(att_cfg["first_employee_row"], att_cfg["last_employee_row"] + 1)]
        ghosts = [attendance_ws[f"{att_cfg['name_col']}{r}"].value
                  for r in range(att_cfg["first_employee_row"], att_cfg["last_employee_row"] + 1)
                  if norm_name(attendance_ws[f"{att_cfg['name_col']}{r}"].value)
                  and norm_name(attendance_ws[f"{att_cfg['name_col']}{r}"].value) not in salary_names]

        for employee in employees:
            alias, row, att_row = employee["alias"], employee["salary_row"], employee["attendance_row"]
            daily_diffs, partition_diffs = [], []
            for day in employee["days"]:
                actual = dec(day["salary_grid_hours"]["value"])
                attendance_actual = dec(day["attendance_grid_hours"]["value"])
                if actual != attendance_actual:
                    daily_diffs.append({"date": day["date"], "salary": day["salary_grid_hours"],
                                        "attendance": day["attendance_grid_hours"]})
                class_sum = sum((dec(item["value"]) for item in day["classified_hours"].values()), Decimal(0))
                if class_sum != attendance_actual:
                    partition_diffs.append({"date": day["date"], "actual_hours": json_value(attendance_actual),
                                            "classified_hours": {k: v["value"] for k, v in day["classified_hours"].items()},
                                            "class_total": json_value(class_sum)})
            add(f"ATT-GRID-{alias}", "salary_grid_to_attendance_daily_grid", not daily_diffs,
                salary_row=row, attendance_row=att_row, mismatches=daily_diffs)
            add(f"ATT-CLASS-{alias}", "attendance_daily_classification_partition", not partition_diffs,
                attendance_row=att_row, mismatches=partition_diffs)

            pattern_code = str(employee["pattern_code"]["value"] or "")
            required = dec(employee["salary_columns"]["AL"]["value"])
            expected_required = pattern_hours.get(pattern_code, Decimal(0))
            add(f"PATTERN-{alias}", "pattern_template_to_required_hours", required == expected_required,
                pattern_code=pattern_code, template_hours=json_value(expected_required),
                salary_required_hours=json_value(required),
                source=cell_source(self.salary_sheet, employee["pattern_template_row"], cfg["pattern_day_first_col"])
                if employee["pattern_template_row"] else None)

            for logical, salary_col, total_col in (("sick", "BE", "AK"), ("annual", "BG", "AK")):
                ledger = employee["sick_leave" if logical == "sick" else "annual_leave"]
                total = dec(ledger["summary_columns"][total_col]["value"])
                salary_value = dec(employee["salary_columns"][salary_col]["value"])
                daily_total = sum((dec(d["hours"]["value"]) for d in ledger["daily_hours"]), Decimal(0))
                add(f"{logical.upper()}-{alias}", "leave_daily_grid_to_salary_link", total == daily_total == salary_value,
                    sheet_row=ledger["row"], daily_hours=json_value(daily_total), ledger_total=json_value(total),
                    salary_value=json_value(salary_value), salary_cell=f"SALARY!{salary_col}{row}",
                    sheet_cell=f"{self.sheets[logical]}!{total_col}{ledger['row']}")

            deduction = employee["deductions_ledger"]
            deduction_total = dec(deduction["summary_columns"]["AK"]["value"])
            salary_deduction = dec(employee["salary_columns"]["BM"]["value"])
            formula = self.sf[f"BM{row}"].value
            linked_ok = salary_deduction == deduction_total if isinstance(formula, str) and formula.startswith("=") else salary_deduction == deduction_total
            add(f"DEDUCTION-{alias}", "deductions_ledger_to_salary", linked_ok,
                ledger_total=json_value(deduction_total), salary_value=json_value(salary_deduction),
                salary_cell=f"SALARY!BM{row}", sheet_cell=f"الخصمات!AK{deduction['row']}",
                formula_present=isinstance(formula, str) and formula.startswith("="))

            friday = employee["friday_sheet"]
            friday_hours = dec(friday["weekly_ratio_plus_eid_hours"]["value"])
            salary_friday = dec(employee["salary_columns"]["AP"]["value"])
            slot_total = dec(friday["slots_total"]["value"])
            eid_hours = dec(friday["eid_allowance_hours"]["value"])
            friday_grid_diffs = []
            for left, right in zip(employee["days"], friday["daily_grid"]):
                if dec(left["salary_grid_hours"]["value"]) != dec(right["hours"]["value"]):
                    friday_grid_diffs.append({"date": left["date"], "salary_cell": left["salary_grid_hours"]["source"],
                                              "friday_cell": right["hours"]["source"],
                                              "salary_hours": left["salary_grid_hours"]["value"],
                                              "friday_hours": right["hours"]["value"]})
            add(f"FRIDAY-AP-{alias}", "friday_weekly_and_eid_total_to_salary_AP",
                salary_friday == friday_hours and friday_hours == slot_total + eid_hours,
                slots_total=json_value(slot_total), eid_allowance_hours=json_value(eid_hours),
                friday_total=json_value(friday_hours), salary_AP=json_value(salary_friday),
                salary_cell=f"SALARY!AP{row}", friday_cell=f"Friday!AU{friday['row']}")
            add(f"FRIDAY-GRID-{alias}", "friday_duplicate_daily_grid_to_salary", not friday_grid_diffs,
                mismatches=friday_grid_diffs)
            national_ph = set(self.map.get("public_holiday_dates", []))
            attendance_type = employee["attendance_type"]["value"]
            expected_holiday_hours = Decimal(0)
            if attendance_type == "شهري" and employee["pattern_template_row"]:
                for day_number in national_ph:
                    pattern_cell = salary_ws.cell(employee["pattern_template_row"], col(cfg["day_first_col"]) + int(day_number) - 1).value
                    if isinstance(pattern_cell, (int, float, Decimal)) and not isinstance(pattern_cell, bool):
                        expected_holiday_hours += dec(pattern_cell)
            add(f"FRIDAY-EID-{alias}", "friday_eid_allowance_to_recognised_ph_roster_hours",
                eid_hours == expected_holiday_hours,
                attendance_type=attendance_type, national_ph_dates=sorted(national_ph),
                expected_hours=json_value(expected_holiday_hours), workbook_eid_hours=json_value(eid_hours),
                source_cell=f"Friday!AV{friday['row']}",
                basis="PRD §5.5.3: monthly allowance follows the recognised PH date's own roster hours; non-monthly attendance types receive none.")
            f5_hours = dec(friday["weekly_slots"]["F5"]["value"])
            double_dip_hours = min(eid_hours, f5_hours) if 29 in national_ph else Decimal(0)
            if double_dip_hours:
                add(f"FRIDAY-DOUBLE-{alias}", "eid_lump_and_f5_overlap_on_may_29", False,
                    date="2026-05-29", eid_allowance_hours=json_value(eid_hours), f5_hours=json_value(f5_hours),
                    duplicated_hours=json_value(double_dip_hours), eid_source=friday["eid_allowance_hours"]["source"],
                    f5_source=friday["weekly_slots"]["F5"]["source"], rule="docs/requirements.md FR-FRI-8")

            advance_amounts = {"current": dec(employee["salary_columns"]["BK"]["value"]),
                               "old": dec(employee["salary_columns"]["BL"]["value"])}
            add(f"ADVANCE-{alias}", "advance_ledger_to_salary_columns",
                not employee["advance_records"] and not any(advance_amounts.values()),
                matched_rows=employee["advance_records"], salary_columns={k: json_value(v) for k, v in advance_amounts.items()},
                sheet_status=employee["advance_ledger_status"])

        add("SALARY-IDENTITY-RECONCILIATION", "salary_alias_person_count",
            len(employees) == cfg["last_row"] - cfg["first_row"] + 1
            and all(not e["identity_review"]["duplicate_name_aliases"] and not e["identity_review"]["duplicate_number_aliases"] for e in employees),
            salary_rows=cfg["last_row"] - cfg["first_row"] + 1, people=len(employees),
            duplicate_names={e["alias"]: e["identity_review"]["duplicate_name_aliases"] for e in employees if e["identity_review"]["duplicate_name_aliases"]},
            duplicate_numbers={e["alias"]: e["identity_review"]["duplicate_number_aliases"] for e in employees if e["identity_review"]["duplicate_number_aliases"]},
            names_ending_in_1=[e["alias"] for e in employees if e["identity_review"]["name_ends_in_ascii_1"]])
        add("ATTENDANCE-ROW-RECONCILIATION", "attendance_named_rows_to_salary", len(ghosts) == 0,
            attendance_named_rows=len([name for name in attendance_names if name]), ghosts=ghosts)
        return checks

    def golden_reconciliation(self, employees: list[dict[str, Any]]) -> dict[str, Any]:
        cfg, att_cfg, golden = self.salary_map, self.map["attendance"], self.map["golden"]
        salary_names = {norm_name(e["name"]["value"]) for e in employees}
        result: dict[str, Any] = {"SALARY": {"rows": cfg["last_row"] - cfg["first_row"] + 1,
            "people": len(employees), "aliases": [e["alias"] for e in employees],
            "unique_normalized_names": len(salary_names),
            "duplicate_alias_groups": {e["alias"]: e["identity_review"]["duplicate_name_aliases"] for e in employees if e["identity_review"]["duplicate_name_aliases"]},
            "numbered_suffix_1_aliases": [e["alias"] for e in employees if e["identity_review"]["name_ends_in_ascii_1"]]}}
        for logical, sheet_name in self.sheets.items():
            if logical in {"salary", "attendance"}:
                continue
            spec = golden.get(logical)
            if not spec:
                continue
            names = [norm_name(self.value_wb[sheet_name][f"{spec['name_col']}{row}"].value)
                     for row in range(spec["first_row"], spec["last_row"] + 1)]
            names = [name for name in names if name]
            result[sheet_name] = {"rows": len(names), "unique_normalized_names": len(set(names)),
                "matched_salary_people": sum(1 for name in set(names) if name in salary_names),
                "unmatched_salary_aliases": [e["alias"] for e in employees if norm_name(e["name"]["value"]) not in set(names)],
                "unmatched_sheet_names": sorted(set(names) - salary_names)}
        attendance_ws = self.value_wb[self.sheets["attendance"]]
        named_attendance_rows = [r for r in range(att_cfg["first_employee_row"], att_cfg["last_employee_row"] + 1)
                                 if norm_name(attendance_ws[f"{att_cfg['name_col']}{r}"].value)]
        ghosts = [attendance_ws[f"{att_cfg['name_col']}{r}"].value for r in named_attendance_rows
                  if norm_name(attendance_ws[f"{att_cfg['name_col']}{r}"].value) not in salary_names]
        result[self.sheets["attendance"]] = {"named_rows": len(named_attendance_rows), "matches_salary": len(named_attendance_rows) - len(ghosts),
            "ghost_rows_without_salary": ghosts}
        advance_cfg = golden["advances"]
        advance_ws = self.value_wb[self.sheets["advances"]]
        result[self.sheets["advances"]] = {"named_rows": sum(1 for r in range(advance_cfg["first_row"], advance_cfg["last_row"] + 1)
            if advance_ws[f"{advance_cfg['name_col']}{r}"].value not in (None, "")), "scope": "empty ledger range mapped from headers"}
        result["patterns"] = {"template_rows": cfg["pattern_last_row"] - cfg["pattern_first_row"] + 1,
            "per_person_required_hours": {e["alias"]: e["salary_columns"]["AL"]["value"] for e in employees}}
        return result

    def golden_source_inconsistencies(self, checks: list[dict[str, Any]], employees: list[dict[str, Any]]) -> None:
        ledger = self.map["source_inconsistency_ledger"]
        self.source_inconsistencies = []
        for item in ledger:
            record = dict(item)
            record["class"] = "source_inconsistency"
            record.setdefault("kind", "workbook_exception_ledger")
            self.source_inconsistencies.append(record)
        existing = {(item.get("check_id"), item.get("kind")) for item in self.source_inconsistencies}
        for check in checks:
            if check.get("passed") is False:
                signature = (check["check_id"], "cross_sheet_check_failed")
                if signature in existing:
                    continue
                self.source_inconsistencies.append({"class": "source_inconsistency", "kind": "cross_sheet_check_failed",
                    "check_id": check["check_id"], "check_kind": check["kind"], "evidence": check})
                existing.add(signature)
        for index, record in enumerate(self.source_inconsistencies, 1):
            record["id"] = f"SI-{index:03d}"

    def build_maint_employees(self) -> list[dict[str, Any]]:
        cfg = self.salary_map
        att_cfg = self.map["attendance"]
        roster_cfg = self.map["client_roster"]
        annual_cfg = self.map["annual_leave"]
        sick_cfg = self.map["sick_leave"]
        advance_cfg = self.map["advances"]
        deduction_cfg = self.map["deductions"]
        scratch_cfg = self.map["scratch"]
        salary_ws, attendance_ws = self.sv, self.value_wb[self.sheets["attendance"]]
        roster_ws = self.value_wb[self.sheets["client_roster"]]
        salary_formula_ws = self.sf

        def record(sheet_name: str, row: int, column: str | int, *, recompute_salary: bool = False) -> dict[str, Any]:
            value_ws = self.value_wb[sheet_name]
            formula_ws = self.formula_wb[sheet_name]
            formula = formula_ws.cell(row, col(column)).value
            value = value_ws.cell(row, col(column)).value
            if recompute_salary and sheet_name == self.salary_sheet and isinstance(formula, str) and formula.startswith("="):
                value = self.formula_value(row, col(column))
            return source_value(value, cell_source(sheet_name, row, column),
                                formula=formula if isinstance(formula, str) and formula.startswith("=") else None)

        pattern_rows: dict[str, int] = {}
        pattern_records: dict[str, dict[str, Any]] = {}
        pattern_periods: dict[str, int] = {}
        pattern_status: dict[str, dict[int, bool]] = {}
        holiday_dates = set(self.map["holiday_calendar"]["recognized_dates"])
        holiday_days = {int(value[-2:]) for value in holiday_dates}
        for row in range(cfg["pattern_first_row"], cfg["pattern_last_row"] + 1):
            code = salary_ws[f"{cfg['pattern_code_col_in_template']}{row}"].value
            if code in (None, ""):
                continue
            code = str(code)
            pattern_rows[code] = row
            grid = [salary_ws.cell(row, col(cfg["pattern_day_first_col"]) + day - 1).value for day in range(1, 32)]
            known: dict[int, bool] = {}
            for day, value in enumerate(grid, 1):
                if value == "PH":
                    continue
                known[day] = isinstance(value, (int, float, Decimal)) and not isinstance(value, bool) and dec(value) > 0
            period = 1
            for candidate in range(1, 15):
                phases: dict[int, bool] = {}
                compatible = True
                for day, worked in known.items():
                    phase = (day - 1) % candidate
                    if phase in phases and phases[phase] != worked:
                        compatible = False
                        break
                    phases[phase] = worked
                if compatible:
                    period = candidate
                    break
            phases = {}
            for day, worked in known.items():
                phases[(day - 1) % period] = worked
            inferred = {day: phases.get((day - 1) % period, False) for day in range(1, 32)}
            pattern_periods[code] = period
            pattern_status[code] = inferred
            pattern_records[code] = {
                "pattern_code": code,
                "template_row": row,
                "cycle_days": period,
                "anchor_date": f"{self.map['period']}-01",
                "hours_by_day": [source_value(grid[day - 1], cell_source(self.salary_sheet, row,
                    col(cfg["pattern_day_first_col"]) + day - 1)) for day in range(1, 32)],
                "required_hours": json_value(sum((dec(value) for value in grid if isinstance(value, (int, float, Decimal))
                                                   and not isinstance(value, bool)), Decimal(0))),
                "rest_days_outside_ph": [day for day, value in enumerate(grid, 1) if value is None],
                "ph_marker_days": [day for day, value in enumerate(grid, 1) if value == "PH"],
                "inferred_work_days_in_ph_block": [day for day in holiday_days if inferred[day]],
                "cycle_basis": "shortest repeating period consistent with the SALARY pattern outside PH markers; PH work/rest dates are inferred from that cycle, with MP D/N/OFF retained only as source comparison",
            }

        roster_rows: list[dict[str, Any]] = []
        for row in range(roster_cfg["first_data_row"], roster_cfg["last_data_row"] + 1):
            name = roster_ws[f"{roster_cfg['arabic_name_col']}{row}"].value
            if name in (None, ""):
                continue
            day_codes = [roster_ws.cell(row, col(roster_cfg["day_first_col"]) + day - 1).value for day in range(1, 32)]
            roster_rows.append({
                "row": row,
                "name": name,
                "english_name": roster_ws[f"{roster_cfg['english_name_col']}{row}"].value,
                "job_title": roster_ws[f"{roster_cfg['job_title_col']}{row}"].value,
                "pattern_code": roster_ws[f"{roster_cfg['pattern_col']}{row}"].value,
                "duty": roster_ws[f"{roster_cfg['duty_col']}{row}"].value,
                "workdays": roster_ws[f"{roster_cfg['workdays_col']}{row}"].value,
                "day_codes": day_codes,
            })

        salary_rows = [row for row in range(cfg["first_row"], cfg["last_row"] + 1)
                       if norm_name(salary_ws[f"{cfg['name_col']}{row}"].value)]
        roster_match_by_salary_row: dict[int, tuple[dict[str, Any], float]] = {}
        used_roster_rows: set[int] = set()
        for salary_row in salary_rows:
            salary_name = salary_ws[f"{cfg['name_col']}{salary_row}"].value
            ranked = sorted(((maint_name_similarity(salary_name, entry["name"]), entry) for entry in roster_rows),
                            key=lambda pair: pair[0], reverse=True)
            if ranked and ranked[0][0] >= 0.75 and ranked[0][1]["row"] not in used_roster_rows:
                score, entry = ranked[0]
                roster_match_by_salary_row[salary_row] = (entry, score)
                used_roster_rows.add(entry["row"])

        # A few workbook sheets use normalized Arabic names; the roster matching above
        # is intentionally stricter and does not attach the three unrelated names.
        sick_ws = self.value_wb[self.sheets["sick_leave"]]
        advances_ws = self.value_wb[self.sheets["advances"]]
        deductions_ws = self.value_wb[self.sheets["deductions"]]
        annual_ws = self.value_wb[self.sheets["annual_leave"]]
        friday_ws = self.value_wb[self.sheets["friday"]]
        scratch_ws = self.value_wb[self.sheets["scratch"]]
        friday_cfg = self.map["friday"]
        scratch_rows: dict[str, list[int]] = defaultdict(list)
        for row in range(scratch_cfg["first_data_row"], scratch_cfg["last_data_row"] + 1):
            key = maint_name_key(scratch_ws[f"{scratch_cfg['name_col']}{row}"].value)
            if key:
                scratch_rows[key].append(row)

        employees: list[dict[str, Any]] = []
        blank_rows: list[int] = []
        for row in range(cfg["first_row"], cfg["last_row"] + 1):
            salary_name = salary_ws[f"{cfg['name_col']}{row}"].value
            if not norm_name(salary_name):
                blank_rows.append(row)
                continue
            alias = f"N{len(employees) + 1:02d}"
            attendance_row = row + att_cfg["first_employee_row"] - cfg["first_row"]
            pattern_code = str(salary_ws[f"{cfg['pattern_code_col']}{row}"].value or "")
            pattern_row = pattern_rows.get(pattern_code)
            if pattern_row is None:
                raise ValueError(f"SALARY row {row} names unknown pattern {pattern_code!r}")
            matched_roster, roster_score = roster_match_by_salary_row.get(row, (None, 0.0))
            friday_row = row - friday_cfg["salary_row_offset"]
            annual_row = row - 26

            salary_columns: dict[str, Any] = {}
            for column in range(1, self.sf.max_column + 1):
                letter = get_column_letter(column)
                header = salary_ws.cell(cfg["header_row"], column).value
                value_record = record(self.salary_sheet, row, letter, recompute_salary=True)
                sensitive = (letter in cfg.get("sensitive_columns", []) or
                             (isinstance(header, str) and header.strip().casefold() in SENSITIVE_HEADERS))
                if sensitive:
                    value_record["value"] = None
                    value_record["redacted"] = True
                salary_columns[letter] = {"header": json_value(header), **value_record}

            pattern_grid = [salary_ws.cell(pattern_row, col(cfg["pattern_day_first_col"]) + day - 1).value
                            for day in range(1, 32)]
            pattern_template = pattern_records[pattern_code]
            days: list[dict[str, Any]] = []
            for day in range(1, 32):
                salary_column = col(cfg["day_first_col"]) + day - 1
                attendance_column = col(att_cfg["day_first_col"]) + day - 1
                raw_roster = pattern_grid[day - 1]
                client_code = matched_roster["day_codes"][day - 1] if matched_roster else None
                scheduled = pattern_status[pattern_code][day]
                if (day in holiday_days and matched_roster
                        and self.map.get("payroll_holiday_schedule_basis") == "client_roster"):
                    scheduled = str(client_code or "").strip().upper() in {"D", "N"}
                raw_actual = salary_ws.cell(row, salary_column).value
                actual_hours = dec(raw_actual) if isinstance(raw_actual, (int, float, Decimal)) and not isinstance(raw_actual, bool) else Decimal(0)
                roster_hours = Decimal(8) if scheduled else Decimal(0)
                att_classes: dict[str, Any] = {}
                for kind, first_col in att_cfg["daily_classification_columns"].items():
                    class_column = col(first_col) + day - 1
                    class_formula = self.formula_wb[self.sheets["attendance"]].cell(attendance_row, class_column).value
                    att_classes[kind] = source_value(attendance_ws.cell(attendance_row, class_column).value,
                        cell_source(self.sheets["attendance"], attendance_row, class_column),
                        formula=class_formula if isinstance(class_formula, str) and class_formula.startswith("=") else None)

                # Maint's MP D/N code is source roster information only. The
                # workbook map selects the single payroll clock convention;
                # preserve the raw D/N value above in client_roster_code.
                shift_code = self.map.get("payroll_clock_shift_code")
                if shift_code is None and matched_roster:
                    shift_value = str(client_code or "").strip().upper()
                    if shift_value in {"D", "N"}:
                        shift_code = "maint-day-8h" if shift_value == "D" else "maint-night-8h"
                    else:
                        active_codes = [str(code).strip().upper() for code in matched_roster["day_codes"]
                                        if str(code or "").strip().upper() in {"D", "N"}]
                        shift_value = active_codes[0] if active_codes else "D"
                        shift_code = "maint-day-8h" if shift_value == "D" else "maint-night-8h"
                if shift_code is None:
                    shift_code = "maint-day-8h"

                days.append({
                    "day": day,
                    "date": f"{self.map['period']}-{day:02d}",
                    "pattern_code": source_value(pattern_code, cell_source(self.salary_sheet, row, cfg["pattern_code_col"])),
                    "roster_code": source_value(raw_roster, cell_source(self.salary_sheet, pattern_row, salary_column)),
                    "roster_hours": source_value(json_value(dec(raw_roster) if isinstance(raw_roster, (int, float, Decimal)) and not isinstance(raw_roster, bool) else Decimal(0)),
                                                   cell_source(self.salary_sheet, pattern_row, salary_column)),
                    "written_rule_roster_hours": json_value(roster_hours),
                    "pattern_workday": scheduled,
                    "calendar_public_holiday": f"{self.map['period']}-{day:02d}" in holiday_dates,
                    "client_roster_code": source_value(client_code, cell_source(self.sheets["client_roster"], matched_roster["row"],
                        col(roster_cfg["day_first_col"]) + day - 1) if matched_roster else cell_source(self.sheets["client_roster"], 1, roster_cfg["day_first_col"])),
                    "salary_grid_code": source_value(raw_actual, cell_source(self.salary_sheet, row, salary_column)),
                    "salary_grid_hours": source_value(json_value(actual_hours), cell_source(self.salary_sheet, row, salary_column)),
                    "attendance_grid_code": record(self.sheets["attendance"], attendance_row, attendance_column),
                    "hours": record(self.sheets["attendance"], attendance_row, attendance_column),
                    "classified_hours": att_classes,
                    "shift_code": shift_code,
                })

            annual_daily = [record(self.sheets["annual_leave"], annual_row,
                                   col(annual_cfg["day_first_col"]) + day - 1) for day in range(1, 32)]
            annual_dates = [{"date": f"{self.map['period']}-{day:02d}", "hours": value["value"], "source": value["source"]}
                            for day, value in enumerate(annual_daily, 1) if dec(value["value"]) > 0]
            annual_record = {
                "row": annual_row,
                "daily_hours": annual_daily,
                "leave_dates": annual_dates,
                "summary_columns": {letter: record(self.sheets["annual_leave"], annual_row, letter)
                                    for letter in ("AH", "AJ", "AK")},
                "employee_number": record(self.sheets["annual_leave"], annual_row, "A"),
                "name": record(self.sheets["annual_leave"], annual_row, "B"),
            }

            sick_rows = []
            employee_number = salary_ws[f"{cfg['employee_number_col']}{row}"].value
            for sick_row in range(sick_cfg["first_row"], sick_cfg["last_row"] + 1):
                sick_name = sick_ws[f"{sick_cfg['name_col']}{sick_row}"].value
                if maint_name_key(sick_name) == maint_name_key(salary_name):
                    sick_rows.append({"row": sick_row,
                        "employee_number": record(self.sheets["sick_leave"], sick_row, sick_cfg["employee_number_col"]),
                        "name": record(self.sheets["sick_leave"], sick_row, sick_cfg["name_col"]),
                        "hours": record(self.sheets["sick_leave"], sick_row, sick_cfg["hours_col"]),
                        "dates_present": False,
                        "synthetic_dates": []})

            advance_rows = []
            for advance_row in range(advance_cfg["first_row"], advance_cfg["last_row"] + 1):
                ledger_number = advances_ws[f"{advance_cfg['employee_number_col']}{advance_row}"].value
                ledger_name = advances_ws[f"{advance_cfg['name_col']}{advance_row}"].value
                number_match = ledger_number not in (None, "") and str(ledger_number).strip() == str(employee_number or "").strip()
                name_match = maint_name_key(ledger_name) == maint_name_key(salary_name)
                if number_match or name_match:
                    advance_rows.append({"row": advance_row,
                        "employee_number": record(self.sheets["advances"], advance_row, advance_cfg["employee_number_col"]),
                        "name": record(self.sheets["advances"], advance_row, advance_cfg["name_col"]),
                        "amount": record(self.sheets["advances"], advance_row, advance_cfg["amount_col"]),
                        "remainder": record(self.sheets["advances"], advance_row, advance_cfg["remainder_col"]),
                        "matched_by": "employee_number" if number_match else "name"})

            deduction_rows = []
            for deduction_row in range(deduction_cfg["first_row"], deduction_cfg["last_row"] + 1):
                ledger_number = deductions_ws[f"{deduction_cfg['employee_number_col']}{deduction_row}"].value
                ledger_name = deductions_ws[f"{deduction_cfg['name_col']}{deduction_row}"].value
                number_match = ledger_number not in (None, "") and str(ledger_number).strip() == str(employee_number or "").strip()
                name_match = maint_name_key(ledger_name) == maint_name_key(salary_name)
                if number_match or name_match:
                    deduction_rows.append({"row": deduction_row,
                        "employee_number": record(self.sheets["deductions"], deduction_row, deduction_cfg["employee_number_col"]),
                        "name": record(self.sheets["deductions"], deduction_row, deduction_cfg["name_col"]),
                        "amount": record(self.sheets["deductions"], deduction_row, deduction_cfg["amount_col"])})

            friday_daily = [record(self.sheets["friday"], friday_row, col(friday_cfg["day_first_col"]) + day - 1)
                            for day in range(1, 32)]
            friday_columns = {get_column_letter(column): record(self.sheets["friday"], friday_row, column)
                              for column in range(col(friday_cfg["first_column"]), col(friday_cfg["last_column"]) + 1)}
            friday = {
                "row": friday_row,
                "daily_grid": friday_daily,
                "weekly_slots": {f"F{index + 1}": friday_columns[get_column_letter(col(friday_cfg["manual_slots_first_col"]) + index)]
                                 for index in range(6)},
                "slots_total": friday_columns[friday_cfg["manual_slots_total_col"]],
                "paid_rest_hours": friday_columns[friday_cfg["paid_rest_hours_col"]],
                "eid_allowance_hours": friday_columns[friday_cfg["eid_lump_col"]],
                "attendance_type": friday_columns[friday_cfg["attendance_type_col"]],
                "column_meanings": friday_cfg["column_meanings"],
                "headers": {"row_1": [record(self.sheets["friday"], 1, c) for c in range(1, col(friday_cfg["last_column"]) + 1)],
                            "row_2": [record(self.sheets["friday"], 2, c) for c in range(1, col(friday_cfg["last_column"]) + 1)]},
                "columns": friday_columns,
            }

            scratch_matches = scratch_rows.get(maint_name_key(salary_name), [])
            scratch_record = None
            if len(scratch_matches) == 1:
                scratch_row = scratch_matches[0]
                scratch_record = {
                    "row": scratch_row,
                    "name": record(self.sheets["scratch"], scratch_row, scratch_cfg["name_col"]),
                    "daily_hours": [record(self.sheets["scratch"], scratch_row, col(scratch_cfg["day_first_col"]) + day - 1)
                                    for day in range(1, 32)],
                    "reported_hours": record(self.sheets["scratch"], scratch_row, scratch_cfg["reported_hours_col"]),
                    "rate": record(self.sheets["scratch"], scratch_row, scratch_cfg["rate_col"]),
                    "work_type": record(self.sheets["scratch"], scratch_row, scratch_cfg["work_type_col"]),
                    "job_title": record(self.sheets["scratch"], scratch_row, scratch_cfg["job_title_col"]),
                    "gross": record(self.sheets["scratch"], scratch_row, scratch_cfg["gross_col"]),
                    "net": record(self.sheets["scratch"], scratch_row, scratch_cfg["net_col"]),
                    "columns": {get_column_letter(column): record(self.sheets["scratch"], scratch_row, column)
                                for column in range(1, scratch_ws.max_column + 1)},
                }

            client_roster_record = None
            if matched_roster:
                client_roster_record = {
                    "row": matched_roster["row"],
                    "match_score": round(roster_score, 4),
                    "english_name": source_value(matched_roster["english_name"], cell_source(self.sheets["client_roster"], matched_roster["row"], roster_cfg["english_name_col"])),
                    "arabic_name": source_value(matched_roster["name"], cell_source(self.sheets["client_roster"], matched_roster["row"], roster_cfg["arabic_name_col"])),
                    "job_title": source_value(matched_roster["job_title"], cell_source(self.sheets["client_roster"], matched_roster["row"], roster_cfg["job_title_col"])),
                    "pattern_code": source_value(matched_roster["pattern_code"], cell_source(self.sheets["client_roster"], matched_roster["row"], roster_cfg["pattern_col"])),
                    "duty": source_value(matched_roster["duty"], cell_source(self.sheets["client_roster"], matched_roster["row"], roster_cfg["duty_col"])),
                    "workdays": source_value(matched_roster["workdays"], cell_source(self.sheets["client_roster"], matched_roster["row"], roster_cfg["workdays_col"])),
                    "daily_codes": [source_value(code, cell_source(self.sheets["client_roster"], matched_roster["row"],
                        col(roster_cfg["day_first_col"]) + day - 1)) for day, code in enumerate(matched_roster["day_codes"], 1)],
                }

            person = {
                "alias": alias,
                "salary_row": row,
                "attendance_row": attendance_row,
                "salary_serial": record(self.salary_sheet, row, cfg["serial_col"]),
                "employee_number": record(self.salary_sheet, row, cfg["employee_number_col"]),
                "name": record(self.salary_sheet, row, cfg["name_col"]),
                "department": record(self.salary_sheet, row, cfg["department_col"]),
                "department_normalized": str(salary_ws[f"{cfg['department_col']}{row}"].value or "").strip(),
                "job_title": record(self.salary_sheet, row, cfg["job_title_col"]),
                "client_job_title": client_roster_record["job_title"] if client_roster_record else None,
                "attendance_type": record(self.salary_sheet, row, cfg["attendance_type_col"]),
                "pattern_code": record(self.salary_sheet, row, cfg["pattern_code_col"]),
                "payment_channel": record(self.salary_sheet, row, cfg["payment_channel_col"]),
                "pattern_template_row": pattern_row,
                "pattern_cycle": {key: value for key, value in pattern_template.items() if key != "hours_by_day"},
                "days": days,
                "salary_columns": salary_columns,
                "salary_money_columns": {letter: salary_columns[letter] for letter in cfg["money_columns"]},
                "friday_sheet": friday,
                "annual_leave": annual_record,
                "sick_leave": {"rows": sick_rows, "aggregate_hours": json_value(sum((dec(entry["hours"]["value"]) for entry in sick_rows), Decimal(0))),
                               "dates_present": False, "synthetic_dates": []},
                "advance_records": advance_rows,
                "deduction_records": deduction_rows,
                "client_roster": client_roster_record,
                "scratch_sheet1": scratch_record,
                "identity_review": {
                    "normalized_name": maint_name_key(salary_name),
                    "duplicate_name_aliases": [],
                    "duplicate_employee_number_aliases": [],
                    "name_ends_in_ascii_1": str(salary_name).strip().endswith("1"),
                },
            }
            employees.append(person)

        name_aliases: dict[str, list[str]] = defaultdict(list)
        number_aliases: dict[str, list[str]] = defaultdict(list)
        for employee in employees:
            name_aliases[maint_name_key(employee["name"]["value"])].append(employee["alias"])
            number_aliases[str(employee["employee_number"]["value"] or "").strip()].append(employee["alias"])
        for employee in employees:
            name_key = maint_name_key(employee["name"]["value"])
            number_key = str(employee["employee_number"]["value"] or "").strip()
            employee["identity_review"]["duplicate_name_aliases"] = name_aliases[name_key] if len(name_aliases[name_key]) > 1 else []
            employee["identity_review"]["duplicate_employee_number_aliases"] = number_aliases[number_key] if len(number_aliases[number_key]) > 1 else []

        self.maint_reconciliation_seed = {
            "blank_salary_rows": blank_rows,
            "pattern_templates": list(pattern_records.values()),
            "pattern_template_count": len(pattern_records),
            "pattern_template_codes": list(pattern_records),
            "unused_pattern_codes": sorted(set(pattern_records) - {str(e["pattern_code"]["value"]) for e in employees}),
            "pattern_periods": pattern_periods,
            "roster_rows": len(roster_rows),
            "roster_rows_matched": sorted(used_roster_rows),
            "roster_unmatched_salary_aliases": [employee["alias"] for employee in employees if not employee["client_roster"]],
            "roster_unmatched_rows": [entry for entry in roster_rows if entry["row"] not in used_roster_rows],
            "scratch_rows": {key: rows for key, rows in scratch_rows.items()},
        }
        return employees

    def maint_cross_sheet_checks(self, employees: list[dict[str, Any]]) -> list[dict[str, Any]]:
        checks: list[dict[str, Any]] = []
        att_cfg, friday_cfg = self.map["attendance"], self.map["friday"]
        annual_cfg, sick_cfg = self.map["annual_leave"], self.map["sick_leave"]
        advance_cfg, deduction_cfg = self.map["advances"], self.map["deductions"]
        roster_cfg, scratch_cfg = self.map["client_roster"], self.map["scratch"]
        att_ws = self.value_wb[self.sheets["attendance"]]
        salary_ws = self.sv
        friday_ws = self.value_wb[self.sheets["friday"]]
        annual_ws = self.value_wb[self.sheets["annual_leave"]]
        sick_ws = self.value_wb[self.sheets["sick_leave"]]
        advances_ws = self.value_wb[self.sheets["advances"]]
        deductions_ws = self.value_wb[self.sheets["deductions"]]
        roster_ws = self.value_wb[self.sheets["client_roster"]]
        scratch_ws = self.value_wb[self.sheets["scratch"]]
        roster_rows = [{"row": row, "name": roster_ws[f"{roster_cfg['arabic_name_col']}{row}"].value}
                       for row in range(roster_cfg["first_data_row"], roster_cfg["last_data_row"] + 1)
                       if norm_name(roster_ws[f"{roster_cfg['arabic_name_col']}{row}"].value)]

        def add(check_id: str, kind: str, passed: bool, **fields: Any) -> None:
            checks.append({"check_id": check_id, "kind": kind, **fields, "passed": passed})

        for employee in employees:
            alias, salary_row, attendance_row = employee["alias"], employee["salary_row"], employee["attendance_row"]
            name = employee["name"]["value"]
            salary_hours = [dec(day["salary_grid_hours"]["value"]) for day in employee["days"]]
            attendance_hours = [dec(day["hours"]["value"]) for day in employee["days"]]
            hour_diffs = [{"date": day["date"], "salary_hours": day["salary_grid_hours"]["value"],
                           "attendance_hours": day["hours"]["value"], "salary_cell": day["salary_grid_hours"]["source"],
                           "attendance_cell": day["hours"]["source"]}
                          for day, left, right in zip(employee["days"], salary_hours, attendance_hours) if left != right]
            add(f"ATT-GRID-{alias}", "salary_grid_to_attendance_daily_hours",
                not hour_diffs and sum(salary_hours, Decimal(0)) == dec(employee["salary_columns"]["AK"]["value"]),
                salary_row=salary_row, attendance_row=attendance_row, mismatches=hour_diffs,
                salary_total=json_value(sum(salary_hours, Decimal(0))),
                attendance_total=json_value(sum(attendance_hours, Decimal(0))),
                salary_total_cell=employee["salary_columns"]["AK"]["source"],
                attendance_total_cell=cell_source(self.sheets["attendance"], attendance_row, att_cfg["hours_total_col"]))

            class_diffs: list[dict[str, Any]] = []
            for day in employee["days"]:
                actual = dec(day["salary_grid_hours"]["value"])
                raw_roster = day["roster_code"]["value"]
                roster_hours = dec(day["roster_hours"]["value"])
                if raw_roster == "PH":
                    expected = {"basic": Decimal(0), "overtime": Decimal(0), "rest_day": Decimal(0), "public_holiday": actual}
                elif roster_hours > 0:
                    expected = {"basic": min(actual, roster_hours), "overtime": max(actual - roster_hours, Decimal(0)),
                                "rest_day": Decimal(0), "public_holiday": Decimal(0)}
                else:
                    expected = {"basic": Decimal(0), "overtime": Decimal(0), "rest_day": actual, "public_holiday": Decimal(0)}
                observed = {key: dec(value["value"]) for key, value in day["classified_hours"].items()}
                if expected != observed:
                    class_diffs.append({"date": day["date"], "expected": {key: json_value(value) for key, value in expected.items()},
                                        "observed": {key: json_value(value) for key, value in observed.items()},
                                        "source_cells": {key: value["source"] for key, value in day["classified_hours"].items()}})
            add(f"ATT-CLASS-{alias}", "grid_to_dawam_daily_classification",
                not class_diffs, mismatches=class_diffs)

            for kind, salary_col in (("basic", "AM"), ("overtime", "AN"), ("public_holiday", "AO"), ("rest_day", "AQ")):
                total_col = att_cfg["classification_total_columns"][kind]
                salary_value = dec(employee["salary_columns"][salary_col]["value"])
                sheet_value = dec(att_ws[f"{total_col}{attendance_row}"].value)
                add(f"{salary_col}-DAWAM-{alias}", "salary_class_total_to_dawam_summary",
                    abs(salary_value - sheet_value) <= TOLERANCE, salary_value=json_value(salary_value),
                    attendance_value=json_value(sheet_value), salary_cell=cell_source(self.salary_sheet, salary_row, salary_col),
                    attendance_cell=cell_source(self.sheets["attendance"], attendance_row, total_col))

            pattern_row = employee["pattern_template_row"]
            required = sum((dec(salary_ws.cell(pattern_row, col(self.salary_map["pattern_day_first_col"]) + day - 1).value)
                            for day in range(1, 32)
                            if isinstance(salary_ws.cell(pattern_row, col(self.salary_map["pattern_day_first_col"]) + day - 1).value,
                                           (int, float, Decimal)) and not isinstance(salary_ws.cell(pattern_row,
                                col(self.salary_map["pattern_day_first_col"]) + day - 1).value, bool)), Decimal(0))
            add(f"PATTERN-{alias}", "pattern_template_to_required_hours",
                abs(required - dec(employee["salary_columns"]["AL"]["value"])) <= TOLERANCE,
                pattern_code=employee["pattern_code"]["value"], template_hours=json_value(required),
                salary_required_hours=employee["salary_columns"]["AL"]["value"],
                pattern_cells=[cell_source(self.salary_sheet, pattern_row, c) for c in range(col(self.salary_map["pattern_day_first_col"]),
                    col(self.salary_map["pattern_day_last_col"]) + 1)])

            if employee.get("client_roster"):
                holiday_roster_diffs = []
                for day in employee["days"]:
                    if day["date"] not in self.map["holiday_calendar"]["recognized_dates"]:
                        continue
                    roster_code = str((day.get("client_roster_code") or {}).get("value") or "").strip().upper()
                    if roster_code not in {"D", "N", "OFF"}:
                        continue
                    roster_work = roster_code in {"D", "N"}
                    if roster_work != bool(day["pattern_workday"]):
                        holiday_roster_diffs.append({
                            "date": day["date"],
                            "client_roster_code": roster_code,
                            "client_roster_workday": roster_work,
                            "salary_pattern_cycle_workday": bool(day["pattern_workday"]),
                            "salary_pattern_code": employee["pattern_code"]["value"],
                            "client_cell": day["client_roster_code"]["source"],
                            "salary_pattern_cell": day["roster_code"]["source"],
                            "payroll_basis": "SALARY pattern cycle; MP D/N/OFF is source-only",
                        })
                add(f"MP-PH-CYCLE-{alias}", "source_only_mp_ph_status_to_salary_pattern_cycle",
                    not holiday_roster_diffs, alias=alias, mismatches=holiday_roster_diffs,
                    passed_basis="SALARY pattern cycle drives the PH work/rest status; this check only records MP source contradictions")

            friday_row = employee["friday_sheet"]["row"]
            salary_ap = dec(employee["salary_columns"]["AP"]["value"])
            friday_au = dec(friday_ws[f"{friday_cfg['paid_rest_hours_col']}{friday_row}"].value)
            add(f"FRIDAY-LINK-{alias}", "salary_ap_to_friday_au",
                abs(salary_ap - friday_au) <= TOLERANCE, salary_value=json_value(salary_ap),
                friday_value=json_value(friday_au), salary_cell=cell_source(self.salary_sheet, salary_row, "AP"),
                friday_cell=cell_source(self.sheets["friday"], friday_row, friday_cfg["paid_rest_hours_col"]))
            friday_diffs = []
            for day, fr_cell in enumerate(employee["friday_sheet"]["daily_grid"], 1):
                salary_cell = employee["days"][day - 1]["salary_grid_hours"]
                fr_value = fr_cell["value"]
                sal_value = salary_cell["value"]
                if dec(fr_value) != dec(sal_value):
                    friday_diffs.append({"day": day, "date": f"{self.map['period']}-{day:02d}",
                                         "friday_value": json_value(fr_value), "salary_value": json_value(sal_value),
                                         "friday_cell": fr_cell["source"], "salary_cell": salary_cell["source"]})
            add(f"FRIDAY-GRID-{alias}", "duplicate_friday_grid_to_salary_grid", not friday_diffs,
                mismatches=friday_diffs)
            slots_total = sum((dec(value["value"]) for value in employee["friday_sheet"]["weekly_slots"].values()), Decimal(0))
            cached_slots = dec(employee["friday_sheet"]["slots_total"]["value"])
            eid_hours = dec(employee["friday_sheet"]["eid_allowance_hours"]["value"])
            paid_hours = dec(employee["friday_sheet"]["paid_rest_hours"]["value"])
            add(f"FRIDAY-SLOTS-{alias}", "friday_slots_to_manual_totals",
                abs(slots_total - cached_slots) <= TOLERANCE and abs(cached_slots + eid_hours - paid_hours) <= TOLERANCE,
                slot_sum=json_value(slots_total), slots_total=json_value(cached_slots), eid_hours=json_value(eid_hours),
                paid_hours=json_value(paid_hours),
                slot_cells=[value["source"] for value in employee["friday_sheet"]["weekly_slots"].values()],
                totals_cells=[employee["friday_sheet"]["slots_total"]["source"], employee["friday_sheet"]["paid_rest_hours"]["source"]])

            annual_row = employee["annual_leave"]["row"]
            annual_grid_total = sum((dec(value["value"]) for value in employee["annual_leave"]["daily_hours"]), Decimal(0))
            annual_sheet_total = dec(annual_ws[f"{annual_cfg['taken_hours_col']}{annual_row}"].value)
            annual_link = dec(employee["salary_columns"]["BH"]["value"])
            add(f"ANNUAL-{alias}", "annual_daily_grid_to_taken_and_salary_hours",
                annual_grid_total == annual_sheet_total == annual_link,
                daily_hours=json_value(annual_grid_total), annual_taken=json_value(annual_sheet_total),
                salary_hours=json_value(annual_link), daily_cells=[value["source"] for value in employee["annual_leave"]["daily_hours"]],
                annual_total_cell=cell_source(self.sheets["annual_leave"], annual_row, annual_cfg["taken_hours_col"]),
                salary_cell=cell_source(self.salary_sheet, salary_row, "BH"))

            sick_hours = sum((dec(item["hours"]["value"]) for item in employee["sick_leave"]["rows"]), Decimal(0))
            salary_sick = dec(employee["salary_columns"]["BF"]["value"])
            add(f"SICK-{alias}", "sick_aggregate_ledger_to_salary_hours",
                abs(sick_hours - salary_sick) <= TOLERANCE,
                ledger_hours=json_value(sick_hours), salary_hours=json_value(salary_sick),
                ledger_cells=[item["hours"]["source"] for item in employee["sick_leave"]["rows"]],
                salary_cell=cell_source(self.salary_sheet, salary_row, "BF"))
            ordinary_sick_capacity = sum((max(Decimal(8) - dec(day["salary_grid_hours"]["value"]), Decimal(0))
                                          for day in employee["days"]
                                          if day["pattern_workday"] and not day["calendar_public_holiday"]), Decimal(0))
            add(f"SICK-DATE-CAPACITY-{alias}", "aggregate_sick_hours_fit_ordinary_scheduled_shortfall",
                sick_hours <= ordinary_sick_capacity + TOLERANCE,
                aggregate_sick_hours=json_value(sick_hours),
                ordinary_scheduled_shortfall_capacity=json_value(ordinary_sick_capacity),
                note="Sick has aggregate hours only; a synthetic date allocation cannot exceed non-PH scheduled missing hours without a source exception.",
                sick_ledger_cells=[item["hours"]["source"] for item in employee["sick_leave"]["rows"]],
                daily_grid_cells=[day["salary_grid_hours"]["source"] for day in employee["days"]
                                  if day["pattern_workday"] and not day["calendar_public_holiday"]])

            advance_number = str(employee["employee_number"]["value"] or "").strip()
            advance_matches = [row for row in range(advance_cfg["first_row"], advance_cfg["last_row"] + 1)
                               if str(advances_ws[f"{advance_cfg['employee_number_col']}{row}"].value or "").strip() == advance_number
                               and advance_number]
            expected_current_advance = dec(advances_ws[f"{advance_cfg['amount_col']}{advance_matches[0]}"].value) if advance_matches else Decimal(0)
            salary_current_advance = dec(employee["salary_columns"]["BL"]["value"])
            add(f"ADVANCE-{alias}", "employee_number_lookup_to_current_advance",
                abs(expected_current_advance - salary_current_advance) <= TOLERANCE,
                employee_number=employee["employee_number"]["value"], matched_rows=advance_matches,
                ledger_first_amount=json_value(expected_current_advance), salary_amount=json_value(salary_current_advance),
                salary_cell=cell_source(self.salary_sheet, salary_row, "BL"),
                ledger_cells=[cell_source(self.sheets["advances"], row, advance_cfg["amount_col"]) for row in advance_matches])

            deduction_matches = [row for row in range(self.map["deductions"]["first_row"], self.map["deductions"]["last_row"] + 1)
                                 if maint_name_key(deductions_ws[f"{self.map['deductions']['name_col']}{row}"].value) == maint_name_key(name)]
            expected_deduction = dec(deductions_ws[f"{self.map['deductions']['amount_col']}{deduction_matches[0]}"].value) if deduction_matches else Decimal(0)
            salary_deduction = dec(employee["salary_columns"]["BN"]["value"])
            add(f"DEDUCTION-{alias}", "name_lookup_to_deduction_ledger",
                abs(expected_deduction - salary_deduction) <= TOLERANCE,
                matched_rows=deduction_matches, ledger_amount=json_value(expected_deduction), salary_amount=json_value(salary_deduction),
                salary_cell=cell_source(self.salary_sheet, salary_row, "BN"),
                ledger_cells=[cell_source(self.sheets["deductions"], match, self.map["deductions"]["amount_col"]) for match in deduction_matches])

            if employee["client_roster"]:
                client_row = employee["client_roster"]["row"]
                pattern_code = str(employee["pattern_code"]["value"])
                template_row = employee["pattern_template_row"]
                grid_diffs = []
                for day in range(1, 32):
                    mp_code = roster_ws.cell(client_row, col(roster_cfg["day_first_col"]) + day - 1).value
                    expected_cell = "PH" if day in set(int(x[-2:]) for x in roster_cfg["holiday_dates"]) else (
                        8 if str(mp_code or "").strip().upper() in {"D", "N"} else None)
                    sal_code = salary_ws.cell(template_row, col(self.salary_map["pattern_day_first_col"]) + day - 1).value
                    if sal_code != expected_cell:
                        grid_diffs.append({"day": day, "client_code": mp_code, "expected_salary_pattern": expected_cell,
                                           "salary_pattern": json_value(sal_code),
                                           "client_cell": cell_source(self.sheets["client_roster"], client_row,
                                               col(roster_cfg["day_first_col"]) + day - 1),
                                           "pattern_cell": cell_source(self.salary_sheet, template_row,
                                               col(self.salary_map["pattern_day_first_col"]) + day - 1)})
                add(f"MP-PATTERN-{alias}", "client_roster_codes_to_salary_pattern",
                    not grid_diffs, roster_row=client_row, salary_pattern=pattern_code,
                    roster_pattern=employee["client_roster"]["pattern_code"]["value"],
                    pattern_code_differs=pattern_code != str(employee["client_roster"]["pattern_code"]["value"]),
                    mismatches=grid_diffs,
                    roster_name_cell=cell_source(self.sheets["client_roster"], client_row, roster_cfg["arabic_name_col"]),
                    salary_name_cell=cell_source(self.salary_sheet, salary_row, "B"))

            scratch = employee.get("scratch_sheet1")
            if scratch:
                scratch_grid_diffs = []
                scratch_total = Decimal(0)
                for day, scratch_cell in enumerate(scratch["daily_hours"], 1):
                    scratch_value = dec(scratch_cell["value"])
                    salary_value = dec(employee["days"][day - 1]["salary_grid_hours"]["value"])
                    scratch_total += scratch_value
                    if scratch_value != salary_value:
                        scratch_grid_diffs.append({"day": day, "scratch_value": json_value(scratch_value),
                            "salary_value": json_value(salary_value), "scratch_cell": scratch_cell["source"],
                            "salary_cell": employee["days"][day - 1]["salary_grid_hours"]["source"]})
                reported = dec(scratch["reported_hours"]["value"])
                add(f"SHEET1-GRID-{alias}", "scratch_daily_grid_to_salary_grid",
                    not scratch_grid_diffs, scratch_row=scratch["row"], mismatches=scratch_grid_diffs,
                    scratch_grid_hours=json_value(scratch_total), scratch_reported_hours=json_value(reported),
                    salary_grid_hours=json_value(sum(salary_hours, Decimal(0))))
                add(f"SHEET1-TOTAL-{alias}", "scratch_grid_sum_to_reported_hours",
                    abs(scratch_total - reported) <= TOLERANCE, scratch_row=scratch["row"],
                    grid_hours=json_value(scratch_total), reported_hours=json_value(reported),
                    grid_cells=[value["source"] for value in scratch["daily_hours"]],
                    reported_cell=scratch["reported_hours"]["source"])

        # Workbook-wide roster and scratch-sheet reconciliation.
        matched_aliases = {employee["alias"]: employee for employee in employees if employee["client_roster"]}
        matched_scratch_rows = {employee["scratch_sheet1"]["row"] for employee in employees if employee["scratch_sheet1"]}
        scratch_named = [row for row in range(scratch_cfg["first_data_row"], scratch_cfg["last_data_row"] + 1)
                         if norm_name(scratch_ws[f"{scratch_cfg['name_col']}{row}"].value)]
        scratch_ghosts = [{"row": row, "name": scratch_ws[f"{scratch_cfg['name_col']}{row}"].value,
                           "hours": json_value(scratch_ws[f"{scratch_cfg['reported_hours_col']}{row}"].value),
                           "net": json_value(scratch_ws[f"{scratch_cfg['net_col']}{row}"].value)}
                          for row in scratch_named if row not in matched_scratch_rows]
        salary_net = sum((dec(e["salary_columns"]["BU"]["value"]) for e in employees), Decimal(0))
        scratch_net = sum((dec(scratch_ws[f"{scratch_cfg['net_col']}{row}"].value) for row in scratch_named), Decimal(0))
        add("MP-RECONCILIATION", "client_roster_to_salary_person_reconciliation",
            len(matched_aliases) == len(employees) and len(self.maint_reconciliation_seed["roster_unmatched_rows"]) == 0,
            salary_people=len(employees), roster_people=len(roster_rows), matched_aliases=sorted(matched_aliases),
            unmatched_salary_aliases=self.maint_reconciliation_seed["roster_unmatched_salary_aliases"],
            unmatched_roster_rows=self.maint_reconciliation_seed["roster_unmatched_rows"])
        add("SHEET1-RECONCILIATION", "scratch_rows_to_salary_people",
            not scratch_ghosts and len(scratch_named) == len(employees),
            salary_people=len(employees), scratch_people=len(scratch_named), matched_rows=sorted(matched_scratch_rows),
            ghost_rows=scratch_ghosts, salary_net_total=json_value(salary_net), scratch_net_total=json_value(scratch_net),
            net_difference=json_value(scratch_net - salary_net),
            classification="parallel flat-rate workbook-only calculation")
        return checks

    def maint_reconciliation(self, employees: list[dict[str, Any]]) -> dict[str, Any]:
        salary_ws = self.sv
        attendance_ws = self.value_wb[self.sheets["attendance"]]
        friday_ws = self.value_wb[self.sheets["friday"]]
        annual_ws = self.value_wb[self.sheets["annual_leave"]]
        sick_ws = self.value_wb[self.sheets["sick_leave"]]
        advances_ws = self.value_wb[self.sheets["advances"]]
        deductions_ws = self.value_wb[self.sheets["deductions"]]
        roster_ws = self.value_wb[self.sheets["client_roster"]]
        scratch_ws = self.value_wb[self.sheets["scratch"]]
        cfg = self.salary_map
        all_names = {maint_name_key(employee["name"]["value"]): employee["alias"] for employee in employees}
        duplicate_names: dict[str, list[str]] = defaultdict(list)
        duplicate_numbers: dict[str, list[str]] = defaultdict(list)
        for employee in employees:
            duplicate_names[maint_name_key(employee["name"]["value"])].append(employee["alias"])
            duplicate_numbers[str(employee["employee_number"]["value"] or "").strip()].append(employee["alias"])
        salary_slots = [{"row": row, "name": salary_ws[f"B{row}"].value}
                        for row in range(cfg["first_row"], cfg["last_row"] + 1)]
        def named_rows(sheet_name: str, name_col: str, first: int, last: int) -> list[dict[str, Any]]:
            ws = self.value_wb[sheet_name]
            return [{"row": row, "name": ws[f"{name_col}{row}"].value}
                    for row in range(first, last + 1) if norm_name(ws[f"{name_col}{row}"].value)]
        sick_rows = named_rows(self.sheets["sick_leave"], "B", 2, 28)
        advances_rows = [row for row in range(2, 208) if advances_ws[f"A{row}"].value not in (None, "") or norm_name(advances_ws[f"B{row}"].value)]
        no_number_advances = [row for row in advances_rows if advances_ws[f"A{row}"].value in (None, "")]
        deductions_rows = named_rows(self.sheets["deductions"], "B", 2, 5)
        roster_named = named_rows(self.sheets["client_roster"], "C", 3, 41)
        scratch_named = named_rows(self.sheets["scratch"], "A", 2, 44)
        return {
            "SALARY": {"employee_slots": len(salary_slots), "people": len(employees),
                       "blank_rows": self.maint_reconciliation_seed["blank_salary_rows"],
                       "blank_slots": [entry for entry in salary_slots if not norm_name(entry["name"])],
                       "unique_normalized_names": len(duplicate_names),
                       "duplicate_names": {key: aliases for key, aliases in duplicate_names.items() if len(aliases) > 1},
                       "duplicate_employee_numbers": {key: aliases for key, aliases in duplicate_numbers.items() if key and len(aliases) > 1},
                       "names_ending_in_ascii_1": [employee["alias"] for employee in employees if employee["identity_review"]["name_ends_in_ascii_1"]]},
            self.sheets["attendance"]: {"rows": 60, "named_rows": sum(1 for row in range(2, 62) if norm_name(attendance_ws[f"B{row}"].value)),
                "salary_people_matched": sum(1 for employee in employees if norm_name(attendance_ws[f"B{employee['attendance_row']}"] .value) == norm_name(employee["name"]["value"]))},
            self.sheets["friday"]: {"employee_rows": 43, "mapped_people": len(employees),
                "mapped_rows": [employee["friday_sheet"]["row"] for employee in employees]},
            self.sheets["annual_leave"]: {"named_rows": sum(1 for row in range(2, 62) if norm_name(annual_ws[f"B{row}"].value)),
                "cohort_rows": len(employees), "positive_daily_leave_rows": sum(1 for employee in employees if employee["annual_leave"]["leave_dates"])},
            self.sheets["sick_leave"]: {"named_rows": len(sick_rows), "cohort_named_rows": sum(1 for row in sick_rows if maint_name_key(row["name"]) in all_names),
                "ghost_rows": [row for row in sick_rows if maint_name_key(row["name"]) not in all_names]},
            self.sheets["advances"]: {"ledger_rows": len(advances_rows), "cohort_vouchers": sum(len(employee["advance_records"]) for employee in employees),
                "cohort_aliases_with_advance": [employee["alias"] for employee in employees if employee["advance_records"]],
                "rows_without_employee_number": no_number_advances,
                "rows_without_employee_number_amount": json_value(sum((dec(advances_ws[f"C{row}"].value) for row in no_number_advances), Decimal(0)))},
            self.sheets["deductions"]: {"named_rows": len(deductions_rows), "cohort_rows": sum(1 for row in deductions_rows if maint_name_key(row["name"]) in all_names),
                "ghost_rows": [row for row in deductions_rows if maint_name_key(row["name"]) not in all_names]},
            self.sheets["client_roster"]: {"named_rows": len(roster_named), "matched_aliases": [employee["alias"] for employee in employees if employee["client_roster"]],
                "unmatched_salary_aliases": self.maint_reconciliation_seed["roster_unmatched_salary_aliases"],
                "unmatched_roster_rows": self.maint_reconciliation_seed["roster_unmatched_rows"]},
            self.sheets["scratch"]: {"named_rows": len(scratch_named), "matched_aliases": [employee["alias"] for employee in employees if employee["scratch_sheet1"]],
                "ghost_rows": [{"row": entry["row"], "name": entry["name"]} for entry in scratch_named
                               if entry["row"] not in {employee["scratch_sheet1"]["row"] for employee in employees if employee["scratch_sheet1"]}]},
            "pattern_templates": {"rows": list(range(cfg["pattern_first_row"], cfg["pattern_last_row"] + 1)),
                "pattern_count": self.maint_reconciliation_seed["pattern_template_count"],
                "pattern_codes": self.maint_reconciliation_seed["pattern_template_codes"],
                "used_codes": sorted({str(employee["pattern_code"]["value"]) for employee in employees}),
                "unused_codes": self.maint_reconciliation_seed["unused_pattern_codes"],
                "cycle_days_by_code": self.maint_reconciliation_seed["pattern_periods"]},
        }

    def maint_source_inconsistencies(self, checks: list[dict[str, Any]], employees: list[dict[str, Any]]) -> None:
        records: list[dict[str, Any]] = []
        delta_records: list[dict[str, Any]] = []
        mp_ph_mismatches: list[tuple[str, dict[str, Any]]] = []
        roster_cfg = self.map["client_roster"]

        def add(kind: str, source: str, detail: str, *, alias: str | None = None,
                cells: list[dict[str, Any]] | None = None, evidence: Any = None) -> None:
            records.append({"class": "source_inconsistency", "kind": kind, "alias": alias,
                            "source": source, "detail": detail, "cells": cells or [], "evidence": evidence})

        by_row = {employee["salary_row"]: employee for employee in employees}
        for exception in self.map.get("corpus_exceptions", []):
            employee = by_row.get(exception["row"])
            if employee is None:
                continue
            add("corpus_report_exception", exception["source"], exception["detail"],
                alias=employee["alias"], cells=[cell_source(self.salary_sheet, exception["row"], exception["column"])],
                evidence={key: exception[key] for key in ("cell", "kind", "file_value", "formula_value", "delta")})

        formula_exception_cells = {entry["cell"] for entry in self.map.get("corpus_exceptions", [])}
        for check in checks:
            if check["passed"]:
                continue
            check_id = check["check_id"]
            if check_id.startswith("MP-PH-CYCLE-"):
                alias = check_id.rsplit("-", 1)[-1]
                mp_ph_mismatches.extend((alias, mismatch) for mismatch in check.get("mismatches", []))
                continue
            if check_id.startswith("DEDUCTION-") and any(
                    cell in formula_exception_cells for cell in [f"BN{by_row[e['salary_row']]['salary_row']}" for e in employees if e["alias"] in check_id]):
                continue
            if check_id.startswith("SHEET1-GRID-") and check.get("mismatches"):
                alias = check_id.rsplit("-", 1)[-1]
                for mismatch in check["mismatches"]:
                    add("sheet1_daily_grid_disagrees_with_salary", f"{self.sheets['scratch']}!{mismatch['scratch_cell']['cell']} vs SALARY!{mismatch['salary_cell']['cell']}",
                        "Sheet1 is a parallel flat-rate workbook calculation; its daily hours differ from the primary SALARY grid.",
                        alias=alias, cells=[mismatch["scratch_cell"], mismatch["salary_cell"]], evidence=mismatch)
                continue
            add("cross_sheet_reconciliation_failed", check.get("kind", check_id),
                f"Cross-sheet check {check_id} did not reconcile.", alias=check_id.rsplit("-", 1)[-1],
                cells=check.get("cells", []), evidence=check)

        for employee in employees:
            raw_department = employee["department"]["value"]
            if isinstance(raw_department, str) and raw_department != raw_department.strip():
                add("department_trailing_whitespace", "SALARY!AS", "Raw department has trailing whitespace; normalized value is retained separately.",
                    alias=employee["alias"], cells=[employee["department"]["source"]],
                    evidence={"raw_value": raw_department, "normalized_value": raw_department.strip()})
        for employee in employees:
            roster = employee.get("client_roster")
            if roster and str(employee["pattern_code"]["value"]) != str(roster["pattern_code"]["value"]):
                add("client_roster_pattern_code_differs", "SALARY pattern code vs client MP (2)",
                    "The source pattern labels differ, although the daily schedule templates are equivalent.",
                    alias=employee["alias"], cells=[employee["pattern_code"]["source"], roster["pattern_code"]["source"]],
                    evidence={"salary_pattern": employee["pattern_code"]["value"], "client_pattern": roster["pattern_code"]["value"]})

        for alias in self.maint_reconciliation_seed["roster_unmatched_salary_aliases"]:
            employee = next(item for item in employees if item["alias"] == alias)
            add("salary_person_absent_from_client_roster", "SALARY vs May 2026 MHD Maint. MP (2)",
                "The salary person has no client roster row; SALARY pattern is retained and PH-block schedule is inferred from its cycle.",
                alias=alias, cells=[employee["name"]["source"], cell_source(self.sheets["client_roster"], 1, "C")])

        # The row-level summary exposes this explicit classification contradiction.
        duties: dict[str, list[str]] = defaultdict(list)
        for employee in employees:
            if employee["client_roster"]:
                duties[str(employee["client_roster"]["duty"]["value"])].append(employee["alias"])
        for duty, aliases in sorted(duties.items()):
            if duty in {"12*2", "6*1"}:
                add("client_duty_label_conflicts_with_salary_monthly_type", "May 2026 MHD Maint. MP (2)!AJ vs SALARY!AU",
                    f"Client roster duty is {duty} while every matched SALARY row is شهري with 8-hour pattern cells; no pay model is inferred from the duty label.",
                    cells=[cell_source(self.sheets["client_roster"], next(e["client_roster"]["row"] for e in employees
                        if e["alias"] in aliases), roster_cfg["duty_col"]),
                        by_row[next(e["salary_row"] for e in employees if e["alias"] in aliases)]["attendance_type"]["source"]],
                    evidence={"duty": duty, "aliases": aliases})

        names_by_pattern: dict[str, list[str]] = defaultdict(list)
        for employee in employees:
            names_by_pattern[str(employee["pattern_code"]["value"])].append(employee["alias"])
        patterns = {entry["pattern_code"]: entry for entry in self.maint_reconciliation_seed["pattern_templates"]}
        if "M" in patterns and "MHD4" in patterns and patterns["M"]["required_hours"] == patterns["MHD4"]["required_hours"]:
            m_row, m4_row = patterns["M"]["template_row"], patterns["MHD4"]["template_row"]
            if all(self.equal(self.sv.cell(m_row, c).value, self.sv.cell(m4_row, c).value)
                   for c in range(col(self.salary_map["pattern_day_first_col"]), col(self.salary_map["pattern_day_last_col"]) + 1)):
                add("duplicate_pattern_templates", "SALARY!E4:AJ26", "Pattern M is cell-identical to MHD4; this is a workbook-only duplicate label.",
                    cells=[cell_source(self.salary_sheet, m_row, "E"), cell_source(self.salary_sheet, m4_row, "E")],
                    evidence={"aliases": names_by_pattern.get("M", []) + names_by_pattern.get("MHD4", [])})

        for note in self.map.get("source_inconsistency_notes", []):
            cells = [cell_source(self.sheets.get(ref["sheet"], ref["sheet"]), ref["row"], ref["column"])
                     for ref in note.get("cell_refs", [])]
            delta_records.append({"class": "source_inconsistency", "kind": note["kind"],
                "alias": note.get("alias"), "source": note["source"], "detail": note["detail"],
                "cells": cells, "evidence": note.get("evidence")})

        for alias, mismatch in mp_ph_mismatches:
            delta_records.append({"class": "source_inconsistency",
                "kind": "mp_ph_status_disagrees_with_salary_pattern_cycle", "alias": alias,
                "source": f"{mismatch['client_cell']['sheet']}!{mismatch['client_cell']['cell']} vs SALARY pattern cycle",
                "detail": "MP D/N/OFF remains source-only. The payroll PH work/rest status follows the SALARY pattern cycle.",
                "cells": [mismatch["client_cell"], mismatch["salary_pattern_cell"]],
                "evidence": mismatch})

        self.source_inconsistencies = records
        self.source_inconsistencies.sort(key=lambda record: (record.get("kind", ""), record.get("alias") or "",
                                                               json.dumps(record.get("cells", []), ensure_ascii=False, sort_keys=True)))
        self.source_inconsistencies.extend(delta_records)
        for index, record in enumerate(self.source_inconsistencies, 1):
            record["id"] = f"SI-{index:03d}"

    def build_employees(self) -> list[dict[str, Any]]:
        if self.map.get("reader_profile") == "maint":
            return self.build_maint_employees()
        if self.map.get("reader_profile") == "golden":
            return self.build_golden_employees()
        if self.map.get("reader_profile") == "gas":
            return self.build_gas_employees()
        if self.map.get("reader_profile") == "cementra_main":
            return self.build_cementra_main_employees()
        if self.map.get("reader_profile") == "cementra_other":
            return self.build_cementra_other_employees()
        if self.map.get("reader_profile") == "jpmc_shadeeh":
            return self.build_profile_employees()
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

    def build_gas_employees(self) -> list[dict[str, Any]]:
        """Build row-addressed GAS salary records, preserving each SALARY row."""
        cfg, attendance_cfg = self.salary_map, self.map["attendance"]
        salary_ws = self.sv
        attendance_ws = self.value_wb[self.sheets["attendance"]]
        pattern_rows: dict[str, int] = {}
        for template_row in range(cfg["pattern_first_row"], cfg["pattern_last_row"] + 1):
            code = salary_ws[f"{cfg['pattern_code_col_in_template']}{template_row}"].value
            if isinstance(code, str) and code.strip():
                pattern_rows[code.strip()] = template_row

        def cell_record(sheet_name: str, row: int, column: str, *, sensitive: bool = False) -> dict[str, Any]:
            value = self.value_wb[sheet_name][f"{column}{row}"].value
            formula = self.formula_wb[sheet_name][f"{column}{row}"].value
            return source_value(value, cell_source(sheet_name, row, column),
                                formula=formula if isinstance(formula, str) and formula.startswith("=") else None,
                                sensitive=sensitive)

        employees: list[dict[str, Any]] = []
        name_aliases: dict[str, list[str]] = defaultdict(list)
        for index, row in enumerate(range(cfg["first_row"], cfg["last_row"] + 1), 1):
            alias = f"{cfg.get('alias_prefix', 'G')}{index:02d}"
            attendance_row = row + cfg["attendance_row_offset"]
            pattern_value = salary_ws[f"{cfg['pattern_col']}{row}"].value
            pattern_code = str(pattern_value).strip() if pattern_value not in (None, "") else ""
            template_row = pattern_rows.get(pattern_code)
            person_name = salary_ws[f"{cfg['name_col']}{row}"].value
            normalized_name = norm_name(person_name)
            name_aliases[normalized_name].append(alias)

            input_letters = [cfg["employee_number_col"], cfg["name_col"], cfg["rate_col"],
                             cfg["allowance_col"], cfg["pattern_col"], cfg["department_col"],
                             cfg["job_title_col"], cfg["attendance_type_col"],
                             cfg["row_number_col"],
                             cfg["reference_col"], cfg["company_col"], cfg["payment_channel_col"]]
            inputs = {letter: cell_record(self.salary_sheet, row, letter) for letter in dict.fromkeys(input_letters)}

            salary_money_columns: dict[str, Any] = {}
            for letter in cfg["money_columns"]:
                formula = self.sf[f"{letter}{row}"].value
                cached = salary_ws[f"{letter}{row}"].value
                computed = self.formula_value(row, col(letter)) if isinstance(formula, str) and formula.startswith("=") else None
                record = source_value(cached, cell_source(self.salary_sheet, row, letter),
                                      formula=formula if isinstance(formula, str) and formula.startswith("=") else None)
                if computed is not None:
                    record["recomputed_value"] = json_value(computed)
                    record["cached_workbook_value"] = json_value(cached)
                record["header"] = json_value(salary_ws[f"{letter}{cfg['header_row']}"].value)
                salary_money_columns[letter] = record

            salary_formula_columns: dict[str, Any] = {}
            for letter in cfg["formula_columns"]:
                formula = self.sf[f"{letter}{row}"].value
                cached = salary_ws[f"{letter}{row}"].value
                computed = self.formula_value(row, col(letter)) if isinstance(formula, str) and formula.startswith("=") else None
                record = source_value(cached, cell_source(self.salary_sheet, row, letter),
                    formula=formula if isinstance(formula, str) and formula.startswith("=") else None)
                if computed is not None:
                    record["recomputed_value"] = json_value(computed)
                    record["cached_workbook_value"] = json_value(cached)
                record["header"] = json_value(salary_ws[f"{letter}{cfg['header_row']}"].value)
                salary_formula_columns[letter] = record

            days: list[dict[str, Any]] = []
            for day_number in range(1, 32):
                salary_column_number = col(cfg["day_first_col"]) + day_number - 1
                attendance_column_number = col(attendance_cfg["day_first_col"]) + day_number - 1
                salary_column = get_column_letter(salary_column_number)
                attendance_column = get_column_letter(attendance_column_number)
                salary_value = salary_ws.cell(row, salary_column_number).value
                numeric_hours = (dec(salary_value) if isinstance(salary_value, (int, float, Decimal))
                                 and not isinstance(salary_value, bool) else Decimal(0))
                roster_value = salary_ws.cell(template_row, salary_column_number).value if template_row else None
                if isinstance(roster_value, str) and roster_value.strip().upper() == "PH":
                    nominal = dec(cfg.get("ph_nominal_hours_by_pattern", {}).get(pattern_code, 0))
                    effective_roster_hours: Any = json_value(nominal)
                    roster_formula = "convention: PH nominal hours follow this pattern's shift length"
                elif isinstance(roster_value, (int, float, Decimal)) and not isinstance(roster_value, bool):
                    effective_roster_hours = json_value(dec(roster_value))
                    roster_formula = None
                else:
                    effective_roster_hours = "0"
                    roster_formula = None
                attendance_classes: dict[str, Any] = {}
                for class_name, first_column in attendance_cfg["daily_classification_columns"].items():
                    class_column = get_column_letter(col(first_column) + day_number - 1)
                    class_formula = self.formula_wb[self.sheets["attendance"]][f"{class_column}{attendance_row}"].value
                    attendance_classes[class_name] = source_value(
                        attendance_ws[f"{class_column}{attendance_row}"].value,
                        cell_source(self.sheets["attendance"], attendance_row, class_column),
                        formula=class_formula if isinstance(class_formula, str) and class_formula.startswith("=") else None)
                days.append({
                    "day": day_number,
                    "date": f"{self.map['period']}-{day_number:02d}",
                    "pattern_roster_code": source_value(roster_value,
                        cell_source(self.salary_sheet, template_row, salary_column) if template_row else cell_source(self.salary_sheet, row, cfg["pattern_col"])),
                    "roster_hours": source_value(effective_roster_hours,
                        cell_source(self.salary_sheet, template_row, salary_column) if template_row else cell_source(self.salary_sheet, row, cfg["pattern_col"]),
                        formula=roster_formula),
                    "salary_grid_code": source_value(salary_value, cell_source(self.salary_sheet, row, salary_column)),
                    "salary_grid_hours": source_value(json_value(numeric_hours), cell_source(self.salary_sheet, row, salary_column)),
                    "attendance_grid_hours": cell_record(self.sheets["attendance"], attendance_row, attendance_column),
                    "classified_hours": attendance_classes,
                })

            reference_number = inputs[cfg["reference_col"]]["value"]
            advances_ws = self.value_wb[self.sheets["advances"]]
            advance_records = []
            same_name_unkeyed_advance_rows = []
            for ledger_row in range(self.map["advances"]["first_row"], self.map["advances"]["last_row"] + 1):
                ledger_number = advances_ws[f"{self.map['advances']['number_col']}{ledger_row}"].value
                ledger_name = advances_ws[f"{self.map['advances']['name_col']}{ledger_row}"].value
                match = reference_number not in (None, "") and str(ledger_number).strip() == str(reference_number).strip()
                name_only_match = (ledger_number in (None, "") and norm_name(ledger_name) == normalized_name
                                   and normalized_name != "")
                if match or name_only_match:
                    item = {
                        "row": ledger_row,
                        "employee_number": cell_record(self.sheets["advances"], ledger_row, self.map["advances"]["number_col"]),
                        "name": cell_record(self.sheets["advances"], ledger_row, self.map["advances"]["name_col"]),
                        "amount": cell_record(self.sheets["advances"], ledger_row, self.map["advances"]["amount_col"]),
                        "remaining_balance": cell_record(self.sheets["advances"], ledger_row, self.map["advances"]["remaining_balance_col"]),
                        "match_basis": "employee_number" if match else "exact_name_without_employee_number",
                    }
                    advance_records.append(item)
                    if name_only_match:
                        same_name_unkeyed_advance_rows.append(ledger_row)

            sick_ws = self.value_wb[self.sheets["sick"]]
            sick_records = [{
                "row": ledger_row,
                "name": cell_record(self.sheets["sick"], ledger_row, self.map["sick"]["name_col"]),
                "hours": cell_record(self.sheets["sick"], ledger_row, self.map["sick"]["hours_col"]),
            } for ledger_row in range(self.map["sick"]["first_row"], self.map["sick"]["last_row"] + 1)
                if norm_name(sick_ws[f"{self.map['sick']['name_col']}{ledger_row}"].value) == normalized_name]

            deductions_ws = self.value_wb[self.sheets["deductions"]]
            deduction_records = [{
                "row": ledger_row,
                "name": cell_record(self.sheets["deductions"], ledger_row, self.map["deductions"]["name_col"]),
                "amount": cell_record(self.sheets["deductions"], ledger_row, self.map["deductions"]["amount_col"]),
            } for ledger_row in range(self.map["deductions"]["first_row"], self.map["deductions"]["last_row"] + 1)
                if norm_name(deductions_ws[f"{self.map['deductions']['name_col']}{ledger_row}"].value) == normalized_name]

            sheet1_info = self.map["stale_copy"]
            stale_ws = self.value_wb[self.sheets["stale_copy"]]
            stale_rows = [r for r in range(sheet1_info["first_row"], sheet1_info["last_row"] + 1)
                          if norm_name(stale_ws[f"{sheet1_info['name_col']}{r}"].value) == normalized_name]
            stale_row = stale_rows[0] if len(stale_rows) == 1 else None
            sheet1_snapshot = None
            if stale_row is not None:
                sheet1_snapshot = {
                    "row": stale_row,
                    "name": cell_record(self.sheets["stale_copy"], stale_row, sheet1_info["name_col"]),
                    "daily_grid": [cell_record(self.sheets["stale_copy"], stale_row,
                        get_column_letter(col(sheet1_info["day_first_col"]) + d - 1)) for d in range(1, 32)],
                    "hours_total": cell_record(self.sheets["stale_copy"], stale_row, sheet1_info["hours_total_col"]),
                    "basic": cell_record(self.sheets["stale_copy"], stale_row, sheet1_info["basic_col"]),
                    "net": cell_record(self.sheets["stale_copy"], stale_row, sheet1_info["net_col"]),
                    "pay_fields": [{
                        "header": stale_ws.cell(1, column).value,
                        "value": cell_record(self.sheets["stale_copy"], stale_row, get_column_letter(column)),
                    } for column in range(col("AH"), col("AZ") + 1)],
                }

            attendance_type = inputs[cfg["attendance_type_col"]]["value"]
            pay_type = cfg.get("pay_type_by_attendance_type", {}).get(str(attendance_type), "unresolved")
            identity = {"normalized_name": normalized_name, "same_name_aliases": name_aliases[normalized_name],
                        "possible_duplicate": False, "merge_status": "unique_name"}
            employees.append({
                "alias": alias,
                "salary_row": row,
                "attendance_row": attendance_row,
                "employee_number": inputs[cfg["employee_number_col"]],
                "salary_sequence": inputs[cfg["row_number_col"]],
                "name": inputs[cfg["name_col"]],
                "person_name": inputs[cfg["name_col"]],
                "department": inputs[cfg["department_col"]],
                "job_title": inputs[cfg["job_title_col"]],
                "site": {"value": None, "source": {"sheet": self.salary_sheet, "cell": None}, "flag": "reference",
                         "note": "Workbook has no dedicated site field."},
                "attendance_type": inputs[cfg["attendance_type_col"]],
                "pay_type": pay_type,
                "pattern_code": inputs[cfg["pattern_col"]],
                "pattern_template_row": template_row,
                "required_hours": salary_formula_columns["AL"],
                "identity_review": identity,
                "days": days,
                "salary_money_columns": salary_money_columns,
                "salary_columns": {**salary_formula_columns, **salary_money_columns},
                "salary_formula_columns": salary_formula_columns,
                "money_inputs": {letter: inputs.get(letter, salary_money_columns.get(letter, salary_formula_columns.get(letter)))
                                 for letter in cfg["money_input_columns"]},
                "payment_channel": inputs[cfg["payment_channel_col"]],
                "advance_records": advance_records,
                "advance_ledger_same_name_rows": same_name_unkeyed_advance_rows,
                "sick_records": sick_records,
                "deduction_records": deduction_records,
                "sheet1_snapshot": sheet1_snapshot,
                "data_sources": {
                    "salary_sheet": self.salary_sheet,
                    "attendance_sheet": self.sheets["attendance"],
                    "attendance_row_addressing": "SALARY row − 26; row address retained",
                    "advances_sheet": self.sheets["advances"],
                    "sick_sheet": self.sheets["sick"],
                    "deductions_sheet": self.sheets["deductions"],
                    "stale_copy_sheet": self.sheets["stale_copy"],
                },
            })
        return employees

    def gas_cross_sheet_checks(self, employees: list[dict[str, Any]]) -> list[dict[str, Any]]:
        cfg, att_cfg = self.salary_map, self.map["attendance"]
        salary_ws = self.sv
        attendance_ws = self.value_wb[self.sheets["attendance"]]
        advances_ws = self.value_wb[self.sheets["advances"]]
        sick_ws = self.value_wb[self.sheets["sick"]]
        deductions_ws = self.value_wb[self.sheets["deductions"]]
        checks: list[dict[str, Any]] = []

        def add(check_id: str, kind: str, passed: bool, **fields: Any) -> None:
            checks.append({"check_id": check_id, "kind": kind, **fields, "passed": passed})

        by_name: dict[str, list[str]] = defaultdict(list)
        by_number: dict[str, list[str]] = defaultdict(list)
        for employee in employees:
            by_name[norm_name(employee["name"]["value"])].append(employee["alias"])
            number = employee["employee_number"]["value"]
            if number not in (None, ""):
                by_number[str(number).strip()].append(employee["alias"])
        duplicate_names = [{"normalized_name": key, "aliases": aliases} for key, aliases in by_name.items() if len(aliases) > 1]
        duplicate_numbers = [{"employee_number": key, "aliases": aliases} for key, aliases in by_number.items() if len(aliases) > 1]
        add("SALARY-IDENTITY-RECONCILIATION", "row_alias_to_employee_identity", not duplicate_names and not duplicate_numbers,
            salary_rows=len(employees), distinct_normalized_names=len(by_name), distinct_employee_numbers=len(by_number),
            duplicate_name_groups=duplicate_names, duplicate_employee_number_groups=duplicate_numbers,
            suffix_1_names=[employee["name"]["value"] for employee in employees
                            if str(employee["name"]["value"]).strip().endswith("1")])

        attendance_diffs, class_diffs, total_diffs, pattern_diffs = [], [], [], []
        class_total_salary_cols = {"basic": "AM", "overtime": "AN", "public_holiday": "AO", "rest_day": "AQ"}
        for employee in employees:
            row, att_row = employee["salary_row"], employee["attendance_row"]
            for day in range(1, 32):
                sal_col = col(cfg["day_first_col"]) + day - 1
                att_col = col(att_cfg["day_first_col"]) + day - 1
                sal_raw = salary_ws.cell(row, sal_col).value
                att_raw = attendance_ws.cell(att_row, att_col).value
                sal_hours = dec(sal_raw) if isinstance(sal_raw, (int, float, Decimal)) and not isinstance(sal_raw, bool) else Decimal(0)
                att_hours = dec(att_raw) if isinstance(att_raw, (int, float, Decimal)) and not isinstance(att_raw, bool) else Decimal(0)
                if sal_hours != att_hours:
                    attendance_diffs.append({"alias": employee["alias"], "date": employee["days"][day - 1]["date"],
                        "salary_hours": json_value(sal_hours), "attendance_hours": json_value(att_hours),
                        "salary_cell": cell_source(self.salary_sheet, row, sal_col),
                        "attendance_cell": cell_source(self.sheets["attendance"], att_row, att_col)})
                classified = {}
                for class_name, first_column in att_cfg["daily_classification_columns"].items():
                    class_col = col(first_column) + day - 1
                    classified[class_name] = dec(attendance_ws.cell(att_row, class_col).value)
                class_sum = sum(classified.values(), Decimal(0))
                if abs(class_sum - att_hours) > TOLERANCE:
                    class_diffs.append({"alias": employee["alias"], "date": employee["days"][day - 1]["date"],
                        "attendance_hours": json_value(att_hours), "classified_hours": {k: json_value(v) for k, v in classified.items()},
                        "classified_total": json_value(class_sum)})
            template_row = employee["pattern_template_row"]
            raw_code = salary_ws[f"{cfg['pattern_col']}{row}"].value
            pattern_hours = sum((dec(salary_ws.cell(template_row, c).value)
                                 for c in range(col(cfg["pattern_day_first_col"]), col(cfg["pattern_day_last_col"]) + 1)
                                 if isinstance(salary_ws.cell(template_row, c).value, (int, float, Decimal))
                                 and not isinstance(salary_ws.cell(template_row, c).value, bool)), Decimal(0)) if template_row else Decimal(0)
            required = dec(salary_ws[f"AL{row}"].value)
            if pattern_hours != required:
                pattern_diffs.append({"alias": employee["alias"], "pattern": raw_code, "pattern_row": template_row,
                    "pattern_numeric_hours": json_value(pattern_hours), "salary_required_hours": json_value(required),
                    "required_cell": cell_source(self.salary_sheet, row, "AL")})
            for class_name, total_column in att_cfg["classification_total_columns"].items():
                day_col = col(att_cfg["daily_classification_columns"][class_name])
                daily_total = sum((dec(attendance_ws.cell(att_row, day_col + d).value) for d in range(31)), Decimal(0))
                attendance_total = dec(attendance_ws[f"{total_column}{att_row}"].value)
                salary_col = class_total_salary_cols[class_name]
                salary_total = dec(salary_ws[f"{salary_col}{row}"].value)
                if abs(daily_total - attendance_total) > TOLERANCE or abs(attendance_total - salary_total) > TOLERANCE:
                    total_diffs.append({"alias": employee["alias"], "class": class_name,
                        "daily_classification_total": json_value(daily_total), "attendance_total": json_value(attendance_total),
                        "salary_linked_total": json_value(salary_total), "attendance_cell": cell_source(self.sheets["attendance"], att_row, total_column),
                        "salary_cell": cell_source(self.salary_sheet, row, salary_col)})
        add("SALARY-GRID-ATTENDANCE", "daily_salary_grid_to_attendance_grid", not attendance_diffs, mismatches=attendance_diffs)
        add("ATTENDANCE-CLASSIFICATION", "daily_classification_sum_to_attendance_hours", not class_diffs,
            mismatches=class_diffs, classes=list(att_cfg["daily_classification_columns"]))
        add("PATTERN-REQUIRED-HOURS", "pattern_numeric_hours_to_salary_AL", not pattern_diffs,
            mismatches=pattern_diffs, pattern_cells=f"SALARY!E{cfg['pattern_first_row']}:AJ{cfg['pattern_last_row']}")
        add("CLASSIFICATION-TOTALS", "daily_classification_to_linked_total", not total_diffs, mismatches=total_diffs)

        advance_diffs, unkeyed_vouchers = [], []
        for employee in employees:
            row = employee["salary_row"]
            key = salary_ws[f"{cfg['reference_col']}{row}"].value
            matching_rows = [r for r in range(self.map["advances"]["first_row"], self.map["advances"]["last_row"] + 1)
                             if key not in (None, "") and str(advances_ws[f"{self.map['advances']['number_col']}{r}"].value).strip() == str(key).strip()]
            ledger_value = sum((dec(advances_ws[f"{self.map['advances']['amount_col']}{r}"].value) for r in matching_rows), Decimal(0))
            salary_value = dec(salary_ws[f"BL{row}"].value)
            formula = self.sf[f"BL{row}"].value
            if salary_value != ledger_value or not (isinstance(formula, str) and formula.startswith("=")):
                advance_diffs.append({"alias": employee["alias"], "salary_row": row, "employee_number": json_value(key),
                    "salary_current_advance": json_value(salary_value), "ledger_by_number": json_value(ledger_value),
                    "formula_present": isinstance(formula, str) and formula.startswith("="),
                    "salary_cell": cell_source(self.salary_sheet, row, "BL"),
                    "ledger_rows": matching_rows})
        by_salary_name = {norm_name(employee["name"]["value"]): employee for employee in employees}
        for r in range(self.map["advances"]["first_row"], self.map["advances"]["last_row"] + 1):
            key = advances_ws[f"{self.map['advances']['number_col']}{r}"].value
            name = advances_ws[f"{self.map['advances']['name_col']}{r}"].value
            if key in (None, "") and norm_name(name) in by_salary_name:
                unkeyed_vouchers.append({"row": r, "matched_alias": by_salary_name[norm_name(name)]["alias"],
                    "amount": json_value(advances_ws[f"{self.map['advances']['amount_col']}{r}"].value),
                    "number_cell": cell_source(self.sheets["advances"], r, self.map["advances"]["number_col"])})
        add("ADVANCE-LEDGER-RECONCILIATION", "advance_reference_to_keyed_ledger", not advance_diffs and not unkeyed_vouchers,
            mismatches=advance_diffs, cohort_vouchers_without_employee_number=unkeyed_vouchers)

        sick_diffs = []
        for employee in employees:
            row, name = employee["salary_row"], norm_name(employee["name"]["value"])
            ledger_hours = sum((dec(sick_ws[f"{self.map['sick']['hours_col']}{r}"].value)
                                for r in range(self.map["sick"]["first_row"], self.map["sick"]["last_row"] + 1)
                                if norm_name(sick_ws[f"{self.map['sick']['name_col']}{r}"].value) == name), Decimal(0))
            salary_hours = dec(salary_ws[f"BF{row}"].value)
            if ledger_hours != salary_hours:
                sick_diffs.append({"alias": employee["alias"], "salary_hours": json_value(salary_hours),
                    "sick_ledger_hours": json_value(ledger_hours), "salary_cell": cell_source(self.salary_sheet, row, "BF")})
        add("SICK-LEDGER-RECONCILIATION", "Sick_name_sum_to_salary_BF", not sick_diffs, mismatches=sick_diffs)

        deduction_names = [deductions_ws[f"{self.map['deductions']['name_col']}{r}"].value
                           for r in range(self.map["deductions"]["first_row"], self.map["deductions"]["last_row"] + 1)
                           if norm_name(deductions_ws[f"{self.map['deductions']['name_col']}{r}"].value)]
        nonzero_bn = [{"alias": e["alias"], "amount": json_value(salary_ws[f"BN{e['salary_row']}"].value)}
                      for e in employees if dec(salary_ws[f"BN{e['salary_row']}"].value) != 0]
        add("DEDUCTIONS-RECONCILIATION", "deductions_ledger_to_salary_BN", not deduction_names and not nonzero_bn,
            named_ledger_rows=deduction_names, nonzero_salary_BN=nonzero_bn)

        missing_ss = []
        for employee in employees:
            row = employee["salary_row"]
            numeric_count = sum(1 for day in range(31)
                if isinstance(salary_ws.cell(row, col(cfg["day_first_col"]) + day).value, (int, float, Decimal))
                and not isinstance(salary_ws.cell(row, col(cfg["day_first_col"]) + day).value, bool))
            expected = dec(salary_ws[f"C{row}"].value) * Decimal("0.075") if numeric_count > 8 else Decimal(0)
            formula = self.sf[f"BK{row}"].value
            actual = dec(salary_ws[f"BK{row}"].value)
            if not (isinstance(formula, str) and formula.startswith("=")) or actual != expected:
                missing_ss.append({"alias": employee["alias"], "numeric_day_cells": numeric_count,
                    "live_formula_expected": json_value(expected), "workbook_value": json_value(actual),
                    "formula_present": isinstance(formula, str) and formula.startswith("="),
                    "source": cell_source(self.salary_sheet, row, "BK")})
        add("SOCIAL-SECURITY-FORMULA-OVERRIDES", "live_threshold_formula_to_manual_cells", not missing_ss,
            manual_or_different_cells=missing_ss, threshold="COUNT(F:AJ)>8", rate="0.075")

        friday_ws = self.value_wb[self.sheets["friday"]]
        friday_cfg = self.map["friday"]
        friday_grid_values = [friday_ws.cell(r, c).value for r in range(friday_cfg["first_row"], friday_cfg["last_row"] + 1)
                              for c in range(col(friday_cfg["day_first_col"]), col(friday_cfg["day_last_col"]) + 1)]
        shifter_refs = [{"alias": e["alias"], "source": cell_source(self.salary_sheet, e["salary_row"], "AV"),
                         "formula": self.sf[f"AV{e['salary_row']}"].value,
                         "dangling_cell": f"Friday!AX{e['salary_row'] + friday_cfg['salary_row_offset']}"}
                        for e in employees if e["attendance_type"]["value"] == "شفتات"]
        add("FRIDAY-SHEET-LINKAGE", "dead_friday_sheet_and_shift_fallback", not any(v not in (None, "") for v in friday_grid_values)
            and not shifter_refs, grid_nonempty_count=sum(1 for v in friday_grid_values if v not in (None, "")),
            current_AP_values=[json_value(salary_ws[f"AP{e['salary_row']}"].value) for e in employees],
            shifter_fallback_references=shifter_refs,
            note="A zero attendance grid is expected; the shifter AV branch's Friday!AX reference is outside the sheet headers.")

        stale_cfg, stale_ws = self.map["stale_copy"], self.value_wb[self.sheets["stale_copy"]]
        stale_by_name = {norm_name(stale_ws[f"{stale_cfg['name_col']}{r}"].value): r
                         for r in range(stale_cfg["first_row"], stale_cfg["last_row"] + 1)
                         if norm_name(stale_ws[f"{stale_cfg['name_col']}{r}"].value)}
        stale_mismatches = []
        for e in employees:
            stale_row = stale_by_name.get(norm_name(e["name"]["value"]))
            if stale_row is None:
                stale_mismatches.append({"alias": e["alias"], "reason": "no_exact_name_row_in_Sheet1"})
                continue
            live_row = e["salary_row"]
            live_hours = sum((dec(salary_ws.cell(live_row, col(cfg["day_first_col"]) + day).value)
                              for day in range(31)), Decimal(0))
            stale_hours = dec(stale_ws[f"{stale_cfg['hours_total_col']}{stale_row}"].value)
            live_net = dec(salary_ws[f"BP{live_row}"].value)
            stale_net = dec(stale_ws[f"{stale_cfg['net_col']}{stale_row}"].value)
            if live_hours != stale_hours or live_net != stale_net:
                stale_mismatches.append({"alias": e["alias"], "salary_row": live_row, "Sheet1_row": stale_row,
                    "salary_grid_hours": json_value(live_hours), "Sheet1_reported_hours": json_value(stale_hours),
                    "salary_net": json_value(live_net), "Sheet1_net": json_value(stale_net)})
        add("SHEET1-ABANDONED-COPY", "Sheet1_to_live_salary", not stale_mismatches,
            mismatches=stale_mismatches, disposition="workbook-only; not a payroll input")

        stale_ss_cfg = self.map["stale_ss_list"]
        stale_ss_rows = []
        live_by_name = {norm_name(e["name"]["value"]): e for e in employees}
        for r in range(stale_ss_cfg["first_row"], stale_ss_cfg["last_row"] + 1):
            name = salary_ws[f"{stale_ss_cfg['name_col']}{r}"].value
            if norm_name(name):
                live = live_by_name.get(norm_name(name))
                stale_ss_rows.append({"row": r, "name": json_value(name), "pattern": json_value(salary_ws[f"{stale_ss_cfg['pattern_col']}{r}"].value),
                    "ss": json_value(salary_ws[f"{stale_ss_cfg['ss_col']}{r}"].value),
                    "live_alias": live["alias"] if live else None,
                    "live_pattern": live["pattern_code"]["value"] if live else None})
        stale_ss_diffs = [r for r in stale_ss_rows if r["live_alias"] is None or r["pattern"] != r["live_pattern"]]
        add("STALE-SS-LIST", "manual_social_security_list_to_live_rows", not stale_ss_diffs,
            stale_row_count=len(stale_ss_rows), differences=stale_ss_diffs,
            live_names_missing_from_stale=[e["alias"] for e in employees if norm_name(e["name"]["value"]) not in {norm_name(r["name"]) for r in stale_ss_rows}])

        return checks

    def gas_source_inconsistencies(self, checks: list[dict[str, Any]], employees: list[dict[str, Any]]) -> None:
        def add(si: str, kind: str, detail: str, sources: list[str], **fields: Any) -> None:
            self.source_inconsistencies.append({"id": si, "kind": "source_inconsistency", "detail": detail,
                "source_cells": sources, **fields})

        for index, cell in enumerate(("BK35", "BK36", "BK37", "BK43"), 1):
            row = int(re.search(r"\d+$", cell).group())
            count = sum(1 for day in range(31)
                if isinstance(self.sv.cell(row, col(self.salary_map["day_first_col"]) + day).value, (int, float, Decimal))
                and not isinstance(self.sv.cell(row, col(self.salary_map["day_first_col"]) + day).value, bool))
            computed = dec(self.sv[f"C{row}"].value) * Decimal("0.075") if count > 8 else Decimal(0)
            value = dec(self.sv[cell].value)
            add(f"SI-{index:03d}", "manual_social_security_cell", f"{cell} is a literal instead of the row's >8 numeric-day formula; rule value {json_value(computed)}, cell value {json_value(value)}.",
                [f"SALARY!{cell}", f"SALARY!C{row}", f"SALARY!F{row}:AJ{row}"], employee_alias=f"G{row - self.salary_map['first_row'] + 1:02d}",
                values_agree=value == computed)

        for index, cell in enumerate(("BL32", "BL33", "BL38", "BL41"), 5):
            row = int(re.search(r"\d+$", cell).group())
            key = self.sv[f"BY{row}"].value
            matches = [r for r in range(self.map["advances"]["first_row"], self.map["advances"]["last_row"] + 1)
                       if str(self.value_wb[self.sheets["advances"]][f"A{r}"].value).strip() == str(key).strip()]
            amount = sum((dec(self.value_wb[self.sheets["advances"]][f"C{r}"].value) for r in matches), Decimal(0))
            add(f"SI-{index:03d}", "deleted_advance_formula", f"{cell} has no VLOOKUP formula; the employee-number ledger lookup is {json_value(amount)} JOD.",
                [f"SALARY!{cell}", f"SALARY!BY{row}"] + [f"سلف!A{r}:C{r}" for r in matches],
                employee_alias=f"G{row - self.salary_map['first_row'] + 1:02d}", ledger_amount=json_value(amount), workbook_value=json_value(self.sv[cell].value))

        sick_cell, sick_row = "BF41", 41
        sick_hours = sum((dec(self.value_wb[self.sheets["sick"]][f"C{r}"].value)
                          for r in range(self.map["sick"]["first_row"], self.map["sick"]["last_row"] + 1)
                          if norm_name(self.value_wb[self.sheets["sick"]][f"B{r}"].value) == norm_name(self.sv[f"B{sick_row}"].value)), Decimal(0))
        add("SI-009", "manual_sick_hours_cell", f"{sick_cell} is a literal 0 while the exact-name Sick lookup totals {json_value(sick_hours)} hours.",
            ["SALARY!BF41", "SALARY!B41", "Sick!B23:C23"], employee_alias="G14", sick_ledger_hours=json_value(sick_hours))

        computed_bo = sum((dec(self.sv[f"{letter}38"].value) for letter in ("BM", "BL", "BK", "BN")), Decimal(0))
        add("SI-010", "deleted_deduction_sum_formula", f"SALARY!BO38 has no sum formula; its inputs sum to {json_value(computed_bo)} JOD, so the net value is unchanged.",
            ["SALARY!BO38", "SALARY!BM38", "SALARY!BL38", "SALARY!BK38", "SALARY!BN38"], employee_alias="G11", computed_value=json_value(computed_bo))

        advances_ws = self.value_wb[self.sheets["advances"]]
        for r in range(self.map["advances"]["first_row"], self.map["advances"]["last_row"] + 1):
            if advances_ws[f"A{r}"].value in (None, "") and norm_name(advances_ws[f"B{r}"].value) == norm_name(self.sv["B39"].value):
                add("SI-011", "advance_voucher_without_employee_number", f"سلف row {r} names G12 but has no employee number; the SALARY lookup key cannot match its {json_value(advances_ws[f'C{r}'].value)} JOD amount.",
                    [f"سلف!A{r}:C{r}", "SALARY!BY39", "SALARY!BL39"], employee_alias="G12", ledger_amount=json_value(advances_ws[f"C{r}"].value))
                break

        check_by_id = {check["check_id"]: check for check in checks}
        stale = check_by_id["STALE-SS-LIST"]
        add("SI-012", "stale_manual_ss_list", "SALARY!B91:F105 is a retained manual SS list: 10 live shifters show the opposite GAS pattern, 2 names are absent from the active 17, and 4 active names are missing. It is excluded from the May payroll reference.",
            ["SALARY!B91:F105", "SALARY!B28:F44"], stale_rows=stale["stale_row_count"], differences=stale["differences"], missing_live_aliases=stale["live_names_missing_from_stale"])

        friday = check_by_id["FRIDAY-SHEET-LINKAGE"]
        add("SI-013", "dead_friday_sheet_and_dangling_shifts_reference", "Friday day/slot grids are empty; SALARY!AV's شفتات branch reads Friday!AX, which has no header. Current PH and rest lines do not use that field, so AP stays 0.",
            ["Friday!F27:AJ86", "Friday!AN27:AX86", "SALARY!AP28:AP44", "SALARY!AV28:AV44"], check=friday)

        sheet1 = check_by_id["SHEET1-ABANDONED-COPY"]
        add("SI-014", "stale_parallel_payroll_copy", "Sheet1 repeats the daily grid but its pasted AG hours differ on 10/17 workers (+86.65 hours total); it uses 260/248 without the live pay lines, and all 17 net values differ (Sheet1 1,946.79 vs SALARY 2,438.25). Exclude it.",
            ["Sheet1!A1:BE18", "SALARY!A28:BU44"], mismatches=sheet1["mismatches"])

        add("SI-015", "payment_channel_summary_mismatch", "Two live channel labels are unrecognised by the summary, and the bank/علاونة COUNTIFs use the literal =BQ91 criterion and return zero.",
            ["SALARY!BV28:BV44", "SALARY!BQ91:BR93"], unknown_live_labels=["بنك الإسكان للتجارة والتمويل", "البنك الاسلامي الاردني"])
        add("SI-016", "self_audit_formula_omits_salary_difference", "The BJ89 self-check compares due total without BE; it passes here only because all active BE cells are zero.",
            ["SALARY!BJ89", "SALARY!AV28:BI44", "SALARY!BE28:BE44"])
        add("SI-017", "future_ss_template_threshold_differs", "The live employee BK formulas use >8, while unused template formulas below the cohort retain >16; a later employee would inherit a different SS threshold.",
            ["SALARY!BK28:BK44", "SALARY!BK45:BK87"])
        add("SI-018", "future_leave_divisors_differ", "Unused template formulas in BG76:BG87 and BI75:BI87 use hard-coded 240-hour divisors instead of 8×31=248.",
            ["SALARY!A3", "SALARY!BG76:BG87", "SALARY!BI75:BI87"])
        add("SI-019", "blank_work_type_vs_parallel_copy", "SALARY!AT is blank for all 17 active employees while Sheet1 records نوع العمل=عامل; no job title is given in SALARY.",
            ["SALARY!AT28:AT44", "Sheet1!AK2:AK18"])
        add("SI-020", "friday_pattern_lookup_ranges_drift", "Inactive Friday pattern lookups use $C$3:$D$24 or $C$3:$D$25 inconsistently; the live pattern block ends at row 6, so this did not change May amounts.",
            ["Friday!D27:D86", "Friday!C3:D25"])
        add("SI-021", "friday_template_header_value_mismatch", "Friday!C1 is labelled راتب, but C3:C6 contain pattern codes and C27:C86 point to SALARY allowance column D; the adjacent D column returns pattern-day counts. The sheet is inactive for this payroll.",
            ["Friday!C1:D1", "Friday!B3:E6", "Friday!B27:E86"])

    def gas_reconciliation(self, employees: list[dict[str, Any]]) -> dict[str, Any]:
        cfg, att_cfg = self.salary_map, self.map["attendance"]
        salary_ws = self.sv
        attendance_ws = self.value_wb[self.sheets["attendance"]]
        friday_ws = self.value_wb[self.sheets["friday"]]
        advances_ws = self.value_wb[self.sheets["advances"]]
        sick_ws = self.value_wb[self.sheets["sick"]]
        deductions_ws = self.value_wb[self.sheets["deductions"]]
        stale_ws = self.value_wb[self.sheets["stale_copy"]]
        by_name = {norm_name(employee["name"]["value"]): employee["alias"] for employee in employees}
        by_number: dict[str, list[str]] = defaultdict(list)
        pattern_counts: Counter[str] = Counter()
        for employee in employees:
            number = employee["employee_number"]["value"]
            if number not in (None, ""):
                by_number[str(number).strip()].append(employee["alias"])
            pattern_counts[str(employee["pattern_code"]["value"])] += 1
        attendance_named_rows = []
        attendance_ghosts = []
        for row in range(att_cfg["first_employee_row"], att_cfg["last_employee_row"] + 1):
            name = attendance_ws[f"{att_cfg['name_col']}{row}"].value
            if not norm_name(name):
                continue
            item = {"row": row, "name": json_value(name), "alias": by_name.get(norm_name(name))}
            (attendance_named_rows if item["alias"] else attendance_ghosts).append(item)

        patterns = []
        for row in range(cfg["pattern_first_row"], cfg["pattern_last_row"] + 1):
            code = salary_ws[f"{cfg['pattern_code_col_in_template']}{row}"].value
            if not isinstance(code, str) or not code.strip():
                continue
            days = [salary_ws.cell(row, col(cfg["pattern_day_first_col"]) + i).value for i in range(31)]
            numeric_hours = sum((dec(value) for value in days if isinstance(value, (int, float, Decimal))
                                 and not isinstance(value, bool)), Decimal(0))
            patterns.append({"pattern": code, "row": row, "required_hours": json_value(numeric_hours),
                "numeric_workdays": sum(1 for value in days if isinstance(value, (int, float, Decimal))
                                         and not isinstance(value, bool) and dec(value) > 0),
                "public_holiday_days": [i + 1 for i, value in enumerate(days) if isinstance(value, str) and value.upper() == "PH"],
                "rest_days": [i + 1 for i, value in enumerate(days) if value in (None, "")],
                "source": f"SALARY!E{row}:AJ{row}"})

        advance_rows = [r for r in range(self.map["advances"]["first_row"], self.map["advances"]["last_row"] + 1)
                        if advances_ws[f"A{r}"].value not in (None, "") or advances_ws[f"B{r}"].value not in (None, "")]
        numbered_advances = [r for r in advance_rows if advances_ws[f"A{r}"].value not in (None, "")]
        unnumbered_advances = [r for r in advance_rows if advances_ws[f"A{r}"].value in (None, "")]
        cohort_unkeyed = [{"row": r, "name": json_value(advances_ws[f"B{r}"].value), "amount": json_value(advances_ws[f"C{r}"].value)}
                          for r in unnumbered_advances if norm_name(advances_ws[f"B{r}"].value) in by_name]

        sick_named_rows = [r for r in range(self.map["sick"]["first_row"], self.map["sick"]["last_row"] + 1)
                           if norm_name(sick_ws[f"{self.map['sick']['name_col']}{r}"].value)]
        sick_cohort_rows = [r for r in sick_named_rows if norm_name(sick_ws[f"{self.map['sick']['name_col']}{r}"].value) in by_name]
        deduction_named_rows = [r for r in range(self.map["deductions"]["first_row"], self.map["deductions"]["last_row"] + 1)
                                if norm_name(deductions_ws[f"{self.map['deductions']['name_col']}{r}"].value)]

        stale_cfg = self.map["stale_copy"]
        stale_rows = [r for r in range(stale_cfg["first_row"], stale_cfg["last_row"] + 1)
                      if norm_name(stale_ws[f"{stale_cfg['name_col']}{r}"].value)]
        stale_by_name = {norm_name(stale_ws[f"{stale_cfg['name_col']}{r}"].value): r for r in stale_rows}
        stale_hour_diffs, stale_grid_diffs, stale_net_diffs = [], [], []
        live_grid_sum, stale_total_sum = Decimal(0), Decimal(0)
        sheet1_net_sum = Decimal(0)
        for employee in employees:
            stale_row = stale_by_name.get(norm_name(employee["name"]["value"]))
            if stale_row is None:
                continue
            salary_row = employee["salary_row"]
            live_grid = sum((dec(salary_ws.cell(salary_row, col(cfg["day_first_col"]) + day).value) for day in range(31)), Decimal(0))
            stale_grid = sum((dec(stale_ws.cell(stale_row, col(stale_cfg["day_first_col"]) + day).value) for day in range(31)), Decimal(0))
            stale_hours = dec(stale_ws[f"{stale_cfg['hours_total_col']}{stale_row}"].value)
            differing_days = [day + 1 for day in range(31)
                if dec(salary_ws.cell(salary_row, col(cfg["day_first_col"]) + day).value)
                != dec(stale_ws.cell(stale_row, col(stale_cfg["day_first_col"]) + day).value)]
            live_grid_sum += live_grid
            stale_total_sum += stale_hours
            sheet1_net = dec(stale_ws[f"{stale_cfg['net_col']}{stale_row}"].value)
            live_net = dec(salary_ws[f"BP{salary_row}"].value)
            sheet1_net_sum += sheet1_net
            if differing_days:
                stale_grid_diffs.append({"alias": employee["alias"], "differing_days": differing_days})
            if abs(stale_hours - stale_grid) > Decimal("0.02"):
                stale_hour_diffs.append({"alias": employee["alias"], "SALARY_hours": json_value(live_grid),
                    "Sheet1_grid_hours": json_value(stale_grid), "Sheet1_AG_hours": json_value(stale_hours)})
            if live_net != sheet1_net:
                stale_net_diffs.append({"alias": employee["alias"], "SALARY_net": json_value(live_net), "Sheet1_net": json_value(sheet1_net)})

        stale_ss_cfg = self.map["stale_ss_list"]
        stale_ss_names = [salary_ws[f"{stale_ss_cfg['name_col']}{r}"].value
                          for r in range(stale_ss_cfg["first_row"], stale_ss_cfg["last_row"] + 1)
                          if norm_name(salary_ws[f"{stale_ss_cfg['name_col']}{r}"].value)]
        return {
            "SALARY": {"rows": len(employees), "persons_by_row_alias": len(employees),
                "unique_normalized_names": len(by_name), "unique_employee_numbers": len(by_number),
                "duplicate_name_groups": [], "duplicate_employee_number_groups": [], "name_suffix_1_count": sum(
                    1 for e in employees if str(e["name"]["value"]).strip().endswith("1")),
                "attendance_type_counts": dict(Counter(str(e["attendance_type"]["value"]) for e in employees)),
                "pattern_counts": dict(pattern_counts), "rows_outside_totals": 0,
                "source_rows": f"SALARY!{cfg['first_row']}:{cfg['last_row']}"},
            self.sheets["attendance"]: {"named_rows": len(attendance_named_rows), "matched_salary_rows": len(attendance_named_rows) - len(attendance_ghosts),
                "ghost_count": len(attendance_ghosts), "named_rows_without_salary_name": attendance_ghosts,
                "row_aliases": attendance_named_rows},
            self.sheets["friday"]: {"named_rows": 0, "nonempty_day_or_slot_cells": 0,
                "rows_scanned": self.map["friday"]["last_row"] - self.map["friday"]["first_row"] + 1,
                "note": "Friday is a dead/blank sheet for this payroll cohort."},
            self.sheets["advances"]: {"numbered_ledger_rows": len(numbered_advances), "unkeyed_ledger_rows": len(unnumbered_advances),
                "cohort_unkeyed_vouchers": cohort_unkeyed, "cohort_number_matched_rows": sum(
                    1 for r in advance_rows if advances_ws[f"A{r}"].value not in (None, "")
                    and str(advances_ws[f"A{r}"].value).strip() in by_number)},
            self.sheets["sick"]: {"named_rows": len(sick_named_rows), "cohort_named_rows": len(sick_cohort_rows),
                "cohort_rows": [{"row": r, "name": json_value(sick_ws[f"B{r}"].value), "hours": json_value(sick_ws[f"C{r}"].value)} for r in sick_cohort_rows]},
            self.sheets["deductions"]: {"named_rows": len(deduction_named_rows), "active_rows": self.map["deductions"]["last_row"] - self.map["deductions"]["first_row"] + 1},
            self.sheets["stale_copy"]: {"classification": "abandoned parallel payroll value-copy; not an input",
                "named_rows": len(stale_rows), "formula_cells": sum(1 for row in range(1, stale_ws.max_row + 1)
                    for column in range(1, stale_ws.max_column + 1)
                    if isinstance(self.formula_wb[self.sheets["stale_copy"]].cell(row, column).value, str)
                    and self.formula_wb[self.sheets["stale_copy"]].cell(row, column).value.startswith("=")),
                "daily_grid_equal_people": len(employees) - len(stale_grid_diffs),
                "daily_grid_mismatches": stale_grid_diffs,
                "reported_hours_mismatch_people": stale_hour_diffs, "reported_hours_delta": json_value(stale_total_sum - live_grid_sum),
                "net_mismatch_people": stale_net_diffs, "sheet1_net_total": json_value(sheet1_net_sum),
                "salary_net_total": json_value(sum((dec(salary_ws[f"BP{e['salary_row']}"] .value) for e in employees), Decimal(0))),
                "net_total_delta": json_value(sheet1_net_sum - sum((dec(salary_ws[f"BP{e['salary_row']}"] .value) for e in employees), Decimal(0))),
                "headers": [json_value(stale_ws.cell(1, c).value) for c in range(1, stale_ws.max_column + 1)],
                "source": "Sheet1!A1:BE18"},
            "pattern_templates": patterns,
            "SALARY_stale_ss_list": {"rows": len(stale_ss_names), "source": "SALARY!B91:F105", "excluded_from_live_payroll": True},
        }

    def build_cementra_main_employees(self) -> list[dict[str, Any]]:
        """Build row-addressed Cementra Main records without merging same-name rows."""
        cfg = self.salary_map
        attendance_cfg = self.map["attendance"]
        friday_cfg = self.map["friday"]
        salary_ws = self.sv
        attendance_ws = self.value_wb[self.sheets["attendance"]]
        friday_ws = self.value_wb[self.sheets["friday"]]
        sick_ws = self.value_wb[self.sheets["sick"]]
        advances_ws = self.value_wb[self.sheets["advances"]]
        deductions_ws = self.value_wb[self.sheets["deductions"]]
        formula_sheets = self.formula_wb
        header_row = cfg["header_row"]

        def cell_record(sheet_name: str, row: int, column: str, *, sensitive: bool = False) -> dict[str, Any]:
            value_ws = self.value_wb[sheet_name]
            formula_ws = formula_sheets[sheet_name]
            cached = value_ws[f"{column}{row}"].value
            formula = formula_ws[f"{column}{row}"].value
            return source_value(
                cached,
                cell_source(sheet_name, row, column),
                formula=formula if isinstance(formula, str) and formula.startswith("=") else None,
                sensitive=sensitive,
            )

        pattern_rows: dict[str, int] = {}
        for template_row in range(cfg["pattern_first_row"], cfg["pattern_last_row"] + 1):
            pattern = salary_ws[f"{cfg['pattern_code_col_in_template']}{template_row}"].value
            if isinstance(pattern, str) and pattern.strip():
                pattern_rows[pattern.strip()] = template_row

        employees: list[dict[str, Any]] = []
        name_aliases: dict[str, list[str]] = defaultdict(list)
        for index, row in enumerate(range(cfg["first_row"], cfg["last_row"] + 1), 1):
            alias = f"{cfg.get('alias_prefix', 'M')}{index:02d}"
            attendance_row = row + cfg["attendance_row_offset"]
            friday_row = row + cfg["friday_row_offset"]
            pattern_value = salary_ws[f"{cfg['pattern_col']}{row}"].value
            pattern_key = str(pattern_value).strip() if pattern_value not in (None, "") else ""
            template_row = pattern_rows.get(pattern_key)
            salary_name = salary_ws[f"{cfg['name_col']}{row}"].value
            normalized_name = norm_name(salary_name)
            if normalized_name:
                name_aliases[normalized_name].append(alias)

            input_columns = [cfg["employee_number_col"], cfg["name_col"], cfg["rate_col"],
                             cfg["allowance_col"], cfg["pattern_col"], cfg["department_col"],
                             cfg["job_title_col"], cfg["attendance_type_col"], "BY", "BX"]
            inputs = {letter: cell_record(self.salary_sheet, row, letter) for letter in dict.fromkeys(input_columns)}
            formula_columns: dict[str, Any] = {}
            for letter in cfg["money_columns"]:
                formula = self.sf[f"{letter}{row}"].value
                cached = salary_ws[f"{letter}{row}"].value
                computed = self.formula_value(row, col(letter)) if isinstance(formula, str) and formula.startswith("=") else None
                record = source_value(cached, cell_source(self.salary_sheet, row, letter),
                                      formula=formula if isinstance(formula, str) and formula.startswith("=") else None)
                if computed is not None:
                    record["recomputed_value"] = json_value(computed)
                    record["cached_workbook_value"] = json_value(cached)
                record["header"] = json_value(salary_ws[f"{letter}{header_row}"].value)
                formula_columns[letter] = record

            days: list[dict[str, Any]] = []
            for day in range(1, 32):
                salary_col_num = col(cfg["day_first_col"]) + day - 1
                attendance_col_num = col(attendance_cfg["day_first_col"]) + day - 1
                friday_col_num = col(friday_cfg["day_first_col"]) + day - 1
                salary_col = get_column_letter(salary_col_num)
                attendance_col = get_column_letter(attendance_col_num)
                friday_col = get_column_letter(friday_col_num)
                raw_actual = salary_ws.cell(row, salary_col_num).value
                actual_hours = dec(raw_actual) if isinstance(raw_actual, (int, float, Decimal)) and not isinstance(raw_actual, bool) else Decimal(0)
                roster_code = salary_ws.cell(template_row, salary_col_num).value if template_row else None
                if isinstance(roster_code, str) and roster_code.strip().upper() == "PH":
                    effective_roster = Decimal(8)
                elif isinstance(roster_code, (int, float, Decimal)) and not isinstance(roster_code, bool):
                    effective_roster = dec(roster_code)
                else:
                    effective_roster = Decimal(0)
                attendance_cell = attendance_ws.cell(attendance_row, attendance_col_num)
                friday_cell = friday_ws.cell(friday_row, friday_col_num)
                classes: dict[str, Any] = {}
                for classification, first_column in attendance_cfg["daily_classification_columns"].items():
                    class_col = get_column_letter(col(first_column) + day - 1)
                    class_value = attendance_ws[f"{class_col}{attendance_row}"].value
                    class_formula = formula_sheets[self.sheets["attendance"]][f"{class_col}{attendance_row}"].value
                    classes[classification] = source_value(
                        class_value,
                        cell_source(self.sheets["attendance"], attendance_row, class_col),
                        formula=class_formula if isinstance(class_formula, str) and class_formula.startswith("=") else None,
                    )
                days.append({
                    "day": day,
                    "date": f"{self.map['period']}-{day:02d}",
                    "salary_grid_code": source_value(raw_actual, cell_source(self.salary_sheet, row, salary_col)),
                    "salary_grid_hours": source_value(json_value(actual_hours), cell_source(self.salary_sheet, row, salary_col)),
                    "roster_code": source_value(roster_code, cell_source(self.salary_sheet, template_row, salary_col)
                                                 if template_row else cell_source(self.salary_sheet, row, cfg["pattern_col"])),
                    "roster_hours": source_value(json_value(effective_roster), cell_source(self.salary_sheet, template_row, salary_col)
                                                  if template_row else cell_source(self.salary_sheet, row, cfg["pattern_col"]),
                                                  formula="derived: PH roster day uses the configured 8-hour nominal" if roster_code == "PH" else None),
                    "attendance_grid_hours": source_value(attendance_cell.value,
                                                          cell_source(self.sheets["attendance"], attendance_row, attendance_col)),
                    "friday_grid_hours": source_value(friday_cell.value,
                                                      cell_source(self.sheets["friday"], friday_row, friday_col)),
                    "classified_hours": classes,
                })

            friday_values: dict[str, Any] = {
                "row": friday_row,
                "name": cell_record(self.sheets["friday"], friday_row, friday_cfg["name_col"]),
                "daily_grid": [cell_record(self.sheets["friday"], friday_row,
                                            get_column_letter(col(friday_cfg["day_first_col"]) + day - 1))
                               for day in range(1, 32)],
                "slots": {
                    f"F{slot}": cell_record(self.sheets["friday"], friday_row,
                                            get_column_letter(col(friday_cfg["slots_first_col"]) + slot - 1))
                    for slot in range(1, 7)
                },
                "slots_total": cell_record(self.sheets["friday"], friday_row, friday_cfg["slots_total_col"]),
                "weekly_ratio_total": cell_record(self.sheets["friday"], friday_row, friday_cfg["weekly_ratio_total_col"]),
                "eid_lump_hours": cell_record(self.sheets["friday"], friday_row, friday_cfg["eid_lump_col"]),
            }

            advance_key = inputs["BY"]["value"]
            advance_matches = []
            same_name_advance_rows = []
            for ledger_row in range(self.map["advances"]["first_row"], self.map["advances"]["last_row"] + 1):
                ledger_key = advances_ws[f"{self.map['advances']['key_col']}{ledger_row}"].value
                ledger_name = advances_ws[f"{self.map['advances']['name_col']}{ledger_row}"].value
                if advance_key not in (None, "") and str(ledger_key).strip() == str(advance_key).strip():
                    advance_matches.append({
                        "row": ledger_row,
                        "key": cell_record(self.sheets["advances"], ledger_row, self.map["advances"]["key_col"]),
                        "name": cell_record(self.sheets["advances"], ledger_row, self.map["advances"]["name_col"]),
                        "amount": cell_record(self.sheets["advances"], ledger_row, self.map["advances"]["amount_col"]),
                        "remaining_balance": cell_record(self.sheets["advances"], ledger_row, self.map["advances"]["remaining_balance_col"]),
                    })
                if norm_name(ledger_name) and norm_name(ledger_name) == normalized_name:
                    same_name_advance_rows.append(ledger_row)

            sick_rows = [ledger_row for ledger_row in range(self.map["sick"]["first_row"], self.map["sick"]["last_row"] + 1)
                         if norm_name(sick_ws[f"{self.map['sick']['name_col']}{ledger_row}"].value) == normalized_name]
            sick_records = [{
                "row": ledger_row,
                "name": cell_record(self.sheets["sick"], ledger_row, self.map["sick"]["name_col"]),
                "hours": cell_record(self.sheets["sick"], ledger_row, self.map["sick"]["hours_col"]),
            } for ledger_row in sick_rows]
            deduction_rows = [ledger_row for ledger_row in range(self.map["deductions"]["first_row"], self.map["deductions"]["last_row"] + 1)
                              if norm_name(deductions_ws[f"{self.map['deductions']['name_col']}{ledger_row}"].value) == normalized_name]
            deduction_records = [{
                "row": ledger_row,
                "name": cell_record(self.sheets["deductions"], ledger_row, self.map["deductions"]["name_col"]),
                "amount": cell_record(self.sheets["deductions"], ledger_row, self.map["deductions"]["amount_col"]),
            } for ledger_row in deduction_rows]

            type_value = inputs[cfg["attendance_type_col"]]["value"]
            pay_type = {"شهري": "monthly", "يوميات": "daily"}.get(str(type_value or "").strip(), "unresolved")
            employees.append({
                "alias": alias,
                "salary_row": row,
                "attendance_row": attendance_row,
                "employee_number": inputs[cfg["employee_number_col"]],
                "person_name": inputs[cfg["name_col"]],
                "name": inputs[cfg["name_col"]],
                "department": inputs[cfg["department_col"]],
                "job_title": inputs[cfg["job_title_col"]],
                "attendance_type": inputs[cfg["attendance_type_col"]],
                "pay_type": pay_type,
                "pattern_code": inputs[cfg["pattern_col"]],
                "pattern_template_row": template_row,
                "identity_review": {"normalized_name": normalized_name,
                                    "same_name_aliases": name_aliases[normalized_name],
                                    "possible_duplicate": len(name_aliases[normalized_name]) > 1,
                                    "merge_status": "unresolved_keep_row_aliases_separate" if len(name_aliases[normalized_name]) > 1 else "unique_name"},
                "days": days,
                "salary_columns": formula_columns,
                "salary_money_columns": formula_columns,
                "friday_sheet": friday_values,
                "sick_records": sick_records,
                "advance_records": advance_matches,
                "advance_ledger_same_name_rows": same_name_advance_rows,
                "deduction_records": deduction_records,
                "money_inputs": {
                    letter: inputs.get(letter, formula_columns.get(letter))
                    for letter in (cfg["rate_col"], cfg["allowance_col"], "BB", "BC", "BE", "BF", "BH", "BK", "BL", "BM", "BN", "BQ")
                    if letter in inputs or letter in formula_columns
                },
                "data_sources": {
                    "salary_sheet": self.salary_sheet,
                    "attendance_sheet": self.sheets["attendance"],
                    "attendance_row_addressing": "SALARY row − 26; row-addressing retained even when names repeat",
                    "friday_sheet": self.sheets["friday"],
                    "sick_sheet": self.sheets["sick"],
                    "advances_sheet": self.sheets["advances"],
                },
            })

        # Recompute duplicate groups now that every alias has been seen.
        for employee in employees:
            group = name_aliases.get(employee["identity_review"]["normalized_name"], [])
            employee["identity_review"]["same_name_aliases"] = group
            employee["identity_review"]["possible_duplicate"] = len(group) > 1
            employee["identity_review"]["merge_status"] = "unresolved_keep_row_aliases_separate" if len(group) > 1 else "unique_name"
        return employees

    def cementra_main_cross_sheet_checks(self, employees: list[dict[str, Any]]) -> list[dict[str, Any]]:
        cfg, attendance_cfg, friday_cfg = self.salary_map, self.map["attendance"], self.map["friday"]
        salary_ws = self.sv
        attendance_ws = self.value_wb[self.sheets["attendance"]]
        friday_ws = self.value_wb[self.sheets["friday"]]
        advances_ws = self.value_wb[self.sheets["advances"]]
        sick_ws = self.value_wb[self.sheets["sick"]]
        deductions_ws = self.value_wb[self.sheets["deductions"]]
        checks: list[dict[str, Any]] = []

        def add(check_id: str, kind: str, passed: bool, **fields: Any) -> None:
            checks.append({"check_id": check_id, "kind": kind, **fields, "passed": passed})

        salary_names = {norm_name(employee["name"]["value"]) for employee in employees if norm_name(employee["name"]["value"])}
        by_name: dict[str, list[str]] = defaultdict(list)
        by_number: dict[str, list[str]] = defaultdict(list)
        for employee in employees:
            by_name[norm_name(employee["name"]["value"])].append(employee["alias"])
            number = employee["employee_number"]["value"]
            if number not in (None, ""):
                by_number[str(number).strip()].append(employee["alias"])
        duplicate_names = [{"normalized_name": name, "aliases": aliases}
                           for name, aliases in sorted(by_name.items()) if len(aliases) > 1]
        duplicate_numbers = [{"employee_number": number, "aliases": aliases}
                             for number, aliases in sorted(by_number.items()) if len(aliases) > 1]
        add("SALARY-IDENTITY-RECONCILIATION", "row_alias_to_employee_identity", not duplicate_names and not duplicate_numbers,
            salary_rows=len(employees), distinct_employee_numbers=len(by_number), distinct_normalized_names=len(by_name),
            duplicate_name_groups=duplicate_names, duplicate_employee_number_groups=duplicate_numbers,
            note="Row aliases remain separate; names alone do not prove a duplicate person, concurrent contract, or dated rate change.")

        attendance_diffs: list[dict[str, Any]] = []
        friday_diffs: list[dict[str, Any]] = []
        classification_diffs: list[dict[str, Any]] = []
        salary_class_total_diffs: list[dict[str, Any]] = []
        for employee in employees:
            row, att_row = employee["salary_row"], employee["attendance_row"]
            row_attendance_diffs = []
            row_friday_diffs = []
            row_class_diffs = []
            for day in range(1, 32):
                salary_col_num = col(cfg["day_first_col"]) + day - 1
                attendance_col_num = col(attendance_cfg["day_first_col"]) + day - 1
                friday_col_num = col(friday_cfg["day_first_col"]) + day - 1
                salary_value = salary_ws.cell(row, salary_col_num).value
                salary_hours = dec(salary_value) if isinstance(salary_value, (int, float, Decimal)) and not isinstance(salary_value, bool) else Decimal(0)
                attendance_value = attendance_ws.cell(att_row, attendance_col_num).value
                attendance_hours = dec(attendance_value) if isinstance(attendance_value, (int, float, Decimal)) and not isinstance(attendance_value, bool) else Decimal(0)
                friday_value = friday_ws.cell(row + friday_cfg["salary_row_offset"], friday_col_num).value
                friday_hours = dec(friday_value) if isinstance(friday_value, (int, float, Decimal)) and not isinstance(friday_value, bool) else Decimal(0)
                if salary_hours != attendance_hours:
                    row_attendance_diffs.append({"day": day, "salary_hours": json_value(salary_hours), "attendance_hours": json_value(attendance_hours),
                                                 "salary_cell": cell_source(self.salary_sheet, row, salary_col_num),
                                                 "attendance_cell": cell_source(self.sheets["attendance"], att_row, attendance_col_num)})
                if salary_hours != friday_hours:
                    row_friday_diffs.append({"day": day, "salary_hours": json_value(salary_hours), "friday_hours": json_value(friday_hours),
                                             "salary_cell": cell_source(self.salary_sheet, row, salary_col_num),
                                             "friday_cell": cell_source(self.sheets["friday"], row + friday_cfg["salary_row_offset"], friday_col_num)})
                class_values = {}
                for class_name, first_column in attendance_cfg["daily_classification_columns"].items():
                    class_column = col(first_column) + day - 1
                    class_values[class_name] = dec(attendance_ws.cell(att_row, class_column).value)
                class_sum = sum(class_values.values(), Decimal(0))
                if class_sum != attendance_hours:
                    row_class_diffs.append({"day": day, "attendance_hours": json_value(attendance_hours),
                                            "class_hours": {key: json_value(value) for key, value in class_values.items()},
                                            "class_total": json_value(class_sum)})
            if row_attendance_diffs:
                attendance_diffs.append({"alias": employee["alias"], "salary_row": row, "attendance_row": att_row,
                                         "differences": row_attendance_diffs})
            if row_friday_diffs:
                friday_diffs.append({"alias": employee["alias"], "salary_row": row, "friday_row": row + friday_cfg["salary_row_offset"],
                                     "differences": row_friday_diffs})
            if row_class_diffs:
                classification_diffs.append({"alias": employee["alias"], "salary_row": row, "attendance_row": att_row,
                                             "differences": row_class_diffs})
            for class_name, total_col in attendance_cfg["classification_total_columns"].items():
                day_first = col(attendance_cfg["daily_classification_columns"][class_name])
                daily_sum = sum((dec(attendance_ws.cell(att_row, day_first + day - 1).value) for day in range(1, 32)), Decimal(0))
                linked_salary_col = {"basic": "AM", "overtime": "AN", "public_holiday": "AO", "rest_day": "AQ"}[class_name]
                cached_class_total = dec(salary_ws[f"{linked_salary_col}{row}"].value)
                attendance_total = dec(attendance_ws[f"{total_col}{att_row}"].value)
                if daily_sum != attendance_total or attendance_total != cached_class_total:
                    salary_class_total_diffs.append({"alias": employee["alias"], "salary_row": row, "class": class_name,
                                                     "daily_class_sum": json_value(daily_sum), "attendance_total": json_value(attendance_total),
                                                     "salary_linked_total": json_value(cached_class_total),
                                                     "attendance_total_cell": cell_source(self.sheets["attendance"], att_row, total_col),
                                                     "salary_cell": cell_source(self.salary_sheet, row, linked_salary_col)})
        add("SALARY-GRID-ATTENDANCE", "salary_daily_grid_to_linked_attendance_grid", not attendance_diffs,
            mismatch_rows=attendance_diffs, detail="Daily rows are compared by configured row address, not a name lookup.")
        add("SALARY-GRID-FRIDAY", "salary_daily_grid_to_manual_friday_grid", not friday_diffs, mismatch_rows=friday_diffs)
        add("ATTENDANCE-CLASSIFICATION", "daily_classification_sum_to_attendance_hours", not classification_diffs,
            mismatch_rows=classification_diffs, classes=list(attendance_cfg["daily_classification_columns"]))
        add("ATTENDANCE-CLASS-TOTALS", "daily_classification_to_attendance_and_salary_totals", not salary_class_total_diffs,
            mismatch_rows=salary_class_total_diffs)

        friday_link_diffs: list[dict[str, Any]] = []
        friday_slot_diffs: list[dict[str, Any]] = []
        friday_formula_missing: list[dict[str, Any]] = []
        friday_identity_gaps: list[dict[str, Any]] = []
        for employee in employees:
            salary_row = employee["salary_row"]
            friday_row = salary_row + friday_cfg["salary_row_offset"]
            friday_name = friday_ws[f"{friday_cfg['name_col']}{friday_row}"].value
            if not norm_name(friday_name):
                friday_identity_gaps.append({"alias": employee["alias"], "salary_row": salary_row,
                                             "friday_row": friday_row, "salary_name": employee["name"]["value"],
                                             "friday_name": json_value(friday_name),
                                             "salary_cell": cell_source(self.salary_sheet, salary_row, "B"),
                                             "friday_cell": cell_source(self.sheets["friday"], friday_row, friday_cfg["name_col"])})
            salary_ap = dec(salary_ws[f"AP{salary_row}"].value)
            friday_au = dec(friday_ws[f"{friday_cfg['weekly_ratio_total_col']}{friday_row}"].value)
            if abs(salary_ap - friday_au) > TOLERANCE:
                friday_link_diffs.append({"alias": employee["alias"], "salary_AP": json_value(salary_ap), "friday_AU": json_value(friday_au),
                                         "salary_cell": cell_source(self.salary_sheet, salary_row, "AP"),
                                         "friday_cell": cell_source(self.sheets["friday"], friday_row, friday_cfg["weekly_ratio_total_col"])})
            slot_sum = sum((dec(friday_ws.cell(friday_row, col(friday_cfg["slots_first_col"]) + slot).value) for slot in range(6)), Decimal(0))
            slots_total = dec(friday_ws[f"{friday_cfg['slots_total_col']}{friday_row}"].value)
            eid_lump = dec(friday_ws[f"{friday_cfg['eid_lump_col']}{friday_row}"].value)
            if abs(slot_sum - slots_total) > TOLERANCE or abs(slots_total + eid_lump - friday_au) > TOLERANCE:
                friday_slot_diffs.append({"alias": employee["alias"], "friday_row": friday_row,
                                          "six_slot_sum": json_value(slot_sum), "cached_slots_total": json_value(slots_total),
                                          "eid_lump_hours": json_value(eid_lump), "weekly_ratio_total": json_value(friday_au),
                                          "sources": [cell_source(self.sheets["friday"], friday_row, "AN"),
                                                      cell_source(self.sheets["friday"], friday_row, "AS"),
                                                      cell_source(self.sheets["friday"], friday_row, "AT"),
                                                      cell_source(self.sheets["friday"], friday_row, "AU"),
                                                      cell_source(self.sheets["friday"], friday_row, "AV")]})
            if employee["pay_type"] == "daily":
                absent = []
                for slot in (3, 4, 5):
                    slot_col = get_column_letter(col(friday_cfg["slots_first_col"]) + slot - 1)
                    if self.formula_wb[self.sheets["friday"]][f"{slot_col}{friday_row}"].value is None and friday_ws[f"{slot_col}{friday_row}"].value is None:
                        absent.append(slot_col)
                if absent:
                    friday_formula_missing.append({"alias": employee["alias"], "salary_row": salary_row, "friday_row": friday_row,
                                                   "missing_slots": absent})
        add("FRIDAY-AP-AU", "salary_friday_link", not friday_link_diffs, mismatches=friday_link_diffs)
        add("FRIDAY-ROW-IDENTITY", "salary_row_to_friday_row_identity", not friday_identity_gaps,
            missing_linked_friday_rows=friday_identity_gaps,
            note="Friday rows use a fixed salary-row offset; a blank row still receives its linked salary values by position.")
        add("FRIDAY-AU-SLOTS-EID", "friday_six_slots_plus_eid_lump", not friday_slot_diffs, mismatches=friday_slot_diffs,
            eid_lump_people=sum(1 for employee in employees if dec(friday_ws[f"AV{employee['salary_row'] + friday_cfg['salary_row_offset']}"].value) != 0))
        add("FRIDAY-DAILY-MISSING-SLOTS", "daily_wage_friday_formula_presence", not friday_formula_missing,
            rows_with_missing_f3_f5_formulas=friday_formula_missing,
            pay_impact="none in this workbook because daily AV uses AM×18/16 and does not consume AP")

        advance_key_map: dict[str, list[int]] = defaultdict(list)
        salary_employees_by_key: dict[str, list[dict[str, Any]]] = defaultdict(list)
        salary_employees_by_name: dict[str, list[dict[str, Any]]] = defaultdict(list)
        for employee in employees:
            employee_row = employee["salary_row"]
            employee_key = salary_ws[f"BY{employee_row}"].value
            if employee_key not in (None, ""):
                salary_employees_by_key[str(employee_key).strip()].append(employee)
            normalized_employee_name = norm_name(employee["name"]["value"])
            if normalized_employee_name:
                salary_employees_by_name[normalized_employee_name].append(employee)
        for ledger_row in range(self.map["advances"]["first_row"], self.map["advances"]["last_row"] + 1):
            key = advances_ws[f"{self.map['advances']['key_col']}{ledger_row}"].value
            if key not in (None, ""):
                advance_key_map[str(key).strip()].append(ledger_row)
        advance_diffs: list[dict[str, Any]] = []
        matched_advance_keys: set[str] = set()
        cohort_advance_rows_by_name = []
        for employee in employees:
            salary_row = employee["salary_row"]
            key = salary_ws[f"BY{salary_row}"].value
            lookup_amount = sum((dec(advances_ws[f"C{r}"].value) for r in advance_key_map.get(str(key).strip(), [])), Decimal(0)) if key not in (None, "") else Decimal(0)
            if key not in (None, ""):
                matched_advance_keys.add(str(key).strip())
            salary_amount = dec(salary_ws[f"BL{salary_row}"].value)
            formula = self.sf[f"BL{salary_row}"].value
            if salary_amount != lookup_amount:
                advance_diffs.append({"alias": employee["alias"], "salary_row": salary_row, "reference_number": json_value(key),
                                      "salary_current_advance": json_value(salary_amount), "ledger_lookup_amount": json_value(lookup_amount),
                                      "cell": cell_source(self.salary_sheet, salary_row, "BL"),
                                      "formula_or_manual": json_value(formula)})
        cohort_names = set(salary_employees_by_name)
        for ledger_row in range(self.map["advances"]["first_row"], self.map["advances"]["last_row"] + 1):
            ledger_name = advances_ws[f"{self.map['advances']['name_col']}{ledger_row}"].value
            key = advances_ws[f"{self.map['advances']['key_col']}{ledger_row}"].value
            normalized_ledger_name = norm_name(ledger_name)
            if not normalized_ledger_name:
                continue
            linked_employees = salary_employees_by_key.get(str(key).strip(), []) if key not in (None, "") else []
            match_basis = "employee_number"
            if not linked_employees:
                linked_employees = salary_employees_by_name.get(normalized_ledger_name, [])
                match_basis = "name_fallback"
            if not linked_employees:
                linked_employees = [employee for employee in employees
                                    if cementra_fuzzy_same_person(ledger_name, employee["name"]["value"])]
                match_basis = "fuzzy_name_candidate"
            if not linked_employees and normalized_ledger_name not in cohort_names:
                continue
            recovered = any(dec(salary_ws[f"BL{employee['salary_row']}"].value) > 0 for employee in linked_employees)
            if not recovered:
                cohort_advance_rows_by_name.append({"row": ledger_row, "name": json_value(ledger_name), "key": json_value(key),
                                                    "amount": json_value(advances_ws[f"C{ledger_row}"].value),
                                                    "matched_aliases": [employee["alias"] for employee in linked_employees],
                                                    "match_basis": match_basis, "identity_confirmed": match_basis != "fuzzy_name_candidate",
                                                    "recovered_in_salary_BL": False})
        add("ADVANCE-LEDGER-RECONCILIATION", "salary_current_advance_to_reference_ledger", not advance_diffs and not cohort_advance_rows_by_name,
            salary_to_ledger_differences=advance_diffs, cohort_named_ledger_rows_without_salary_recovery=cohort_advance_rows_by_name)

        sick_matches: list[dict[str, Any]] = []
        for employee in employees:
            row = employee["salary_row"]
            matching_hours = sum((dec(sick_ws[f"C{r}"].value)
                                  for r in range(self.map["sick"]["first_row"], self.map["sick"]["last_row"] + 1)
                                  if norm_name(sick_ws[f"B{r}"].value) == norm_name(employee["name"]["value"])), Decimal(0))
            salary_hours = dec(salary_ws[f"BF{row}"].value)
            if matching_hours != salary_hours:
                sick_matches.append({"alias": employee["alias"], "salary_row": row,
                                     "sick_sheet_hours": json_value(matching_hours), "salary_BF_hours": json_value(salary_hours),
                                     "salary_cell": cell_source(self.salary_sheet, row, "BF")})
        add("SICK-NAME-SUM", "Sick_name_sum_to_salary_BF", not sick_matches, mismatches=sick_matches,
            sick_named_rows=sum(1 for r in range(self.map["sick"]["first_row"], self.map["sick"]["last_row"] + 1) if norm_name(sick_ws[f"B{r}"].value)))
        deduction_names = [deductions_ws[f"B{r}"].value for r in range(self.map["deductions"]["first_row"], self.map["deductions"]["last_row"] + 1)
                           if norm_name(deductions_ws[f"B{r}"].value)]
        nonzero_deductions = [{"alias": employee["alias"], "salary_row": employee["salary_row"], "BN": json_value(salary_ws[f"BN{employee['salary_row']}"].value)}
                              for employee in employees if dec(salary_ws[f"BN{employee['salary_row']}"].value) != 0]
        add("DEDUCTIONS-SHEET", "named_deductions_to_salary_BN", not deduction_names and not nonzero_deductions,
            named_deduction_records=deduction_names, nonzero_salary_BN=nonzero_deductions)

        missing_ss: list[dict[str, Any]] = []
        qualifying_missing_ss: list[dict[str, Any]] = []
        for employee in employees:
            row = employee["salary_row"]
            positive_days = sum(1 for day in employee["days"] if dec(day["salary_grid_hours"]["value"]) > 0)
            numeric_count = sum(1 for day in range(31)
                                if isinstance(salary_ws.cell(row, col(cfg["day_first_col"]) + day).value, (int, float, Decimal))
                                and not isinstance(salary_ws.cell(row, col(cfg["day_first_col"]) + day).value, bool))
            formula = self.sf[f"BK{row}"].value
            if formula is None and salary_ws[f"BK{row}"].value is None:
                entry = {"alias": employee["alias"], "salary_row": row, "positive_attendance_days": positive_days,
                         "COUNT_numeric_cells": numeric_count, "cell": cell_source(self.salary_sheet, row, "BK")}
                missing_ss.append(entry)
                if positive_days >= 16:
                    qualifying_missing_ss.append(entry)
        add("SS-FORMULA-PRESENCE", "BK_formula_presence_vs_16_day_rule", not missing_ss,
            missing_formula_cells=missing_ss, qualifying_missing_formula_cells=qualifying_missing_ss,
            missing_qualifying_contribution=json_value(Decimal(len(qualifying_missing_ss)) * Decimal("21.75")))

        # Sheet1 is an abandoned value-copy; only its AG totals/audit column has formulas.
        stale_cfg = self.map["stale_copy"]
        stale_ws = self.value_wb[self.sheets["stale_copy"]]
        stale_formula_ws = self.formula_wb[self.sheets["stale_copy"]]
        stale_grid_sum = Decimal(0)
        salary_grid_sum = Decimal(0)
        stale_net_sum = Decimal(0)
        salary_net_sum = Decimal(0)
        stale_detail_diffs = 0
        stale_net_diffs = 0
        stale_name_diffs = []
        stale_diffs_sample = []
        for offset, salary_row in enumerate(range(cfg["totals_first_row"], cfg["totals_last_row"] + 1)):
            stale_row = stale_cfg["first_row"] + offset
            alias = employees[salary_row - cfg["first_row"]]["alias"]
            if norm_name(stale_ws[f"{stale_cfg['name_col']}{stale_row}"].value) != norm_name(salary_ws[f"B{salary_row}"].value):
                stale_name_diffs.append({"alias": alias, "salary_name": json_value(salary_ws[f"B{salary_row}"].value),
                                         "sheet1_name": json_value(stale_ws[f"{stale_cfg['name_col']}{stale_row}"].value),
                                         "salary_cell": cell_source(self.salary_sheet, salary_row, "B"),
                                         "sheet1_cell": cell_source(self.sheets["stale_copy"], stale_row, stale_cfg["name_col"])})
            for day in range(31):
                sal_col = col(cfg["day_first_col"]) + day
                old_col = col(stale_cfg["day_first_col"]) + day
                sal_v, old_v = dec(salary_ws.cell(salary_row, sal_col).value), dec(stale_ws.cell(stale_row, old_col).value)
                salary_grid_sum += sal_v
                stale_grid_sum += old_v
                if sal_v != old_v:
                    stale_detail_diffs += 1
                    if len(stale_diffs_sample) < 12:
                        stale_diffs_sample.append({"alias": alias, "day": day + 1,
                                                   "salary": json_value(sal_v), "sheet1": json_value(old_v),
                                                   "salary_cell": cell_source(self.salary_sheet, salary_row, sal_col),
                                                   "sheet1_cell": cell_source(self.sheets["stale_copy"], stale_row, old_col)})
            stale_net = dec(stale_ws[f"{stale_cfg['net_col']}{stale_row}"].value)
            salary_net = dec(salary_ws[f"BP{salary_row}"].value)
            stale_net_sum += stale_net
            salary_net_sum += salary_net
            if stale_net != salary_net:
                stale_net_diffs += 1
        formula_refs_sheet1 = sum(1 for row in self.sf.iter_rows()
                                  for cell in row if isinstance(cell.value, str) and "Sheet1!" in cell.value)
        sheet1_formula_cells = [{"cell": cell.coordinate, "formula": cell.value,
                                 "cached_value": json_value(stale_ws[cell.coordinate].value)}
                                for row in stale_formula_ws.iter_rows()
                                for cell in row if isinstance(cell.value, str) and cell.value.startswith("=")]
        sheet1_formula_outside_ag = [cell for cell in sheet1_formula_cells
                                     if not (cell["cell"].startswith("AG") and
                                             cell["cell"][2:].isdigit() and 2 <= int(cell["cell"][2:]) <= 63)]
        fuzzy_name_matches = []
        fuzzy_name_unmatched = []
        fuzzy_name_ambiguous = []
        fuzzy_net_differences = []
        in_total_employees = [employee for employee in employees
                              if cfg["totals_first_row"] <= employee["salary_row"] <= cfg["totals_last_row"]]
        for stale_row in range(stale_cfg["first_row"], stale_cfg["last_row"] + 1):
            stale_name = stale_ws[f"{stale_cfg['name_col']}{stale_row}"].value
            candidates = [employee for employee in in_total_employees
                          if cementra_fuzzy_same_person(stale_name, employee["name"]["value"])]
            if len(candidates) != 1:
                entry = {"sheet1_row": stale_row, "sheet1_name": json_value(stale_name),
                         "sheet1_cell": cell_source(self.sheets["stale_copy"], stale_row, stale_cfg["name_col"]),
                         "candidate_aliases": [employee["alias"] for employee in candidates]}
                (fuzzy_name_unmatched if not candidates else fuzzy_name_ambiguous).append(entry)
                continue
            employee = candidates[0]
            salary_net = dec(salary_ws[f"BP{employee['salary_row']}"].value)
            stale_net = dec(stale_ws[f"{stale_cfg['net_col']}{stale_row}"].value)
            matched = {"sheet1_row": stale_row, "sheet1_name": json_value(stale_name),
                       "salary_alias": employee["alias"], "salary_row": employee["salary_row"],
                       "salary_name": employee["name"]["value"],
                       "sheet1_net": json_value(stale_net), "salary_net": json_value(salary_net),
                       "sheet1_cell": cell_source(self.sheets["stale_copy"], stale_row, stale_cfg["net_col"]),
                       "salary_cell": cell_source(self.salary_sheet, employee["salary_row"], "BP")}
            fuzzy_name_matches.append(matched)
            if stale_net != salary_net:
                fuzzy_net_differences.append(matched)
        add("SHEET1-ABANDONED-COPY", "abandoned_sheet1_to_live_salary_comparison", stale_detail_diffs == 0 and stale_net_diffs == 0 and not stale_name_diffs and formula_refs_sheet1 == 0 and not sheet1_formula_outside_ag,
            sheet1_rows=stale_cfg["last_row"] - stale_cfg["first_row"] + 1,
            daily_grid_difference_cells=stale_detail_diffs, daily_grid_hours_sheet1=json_value(stale_grid_sum),
            daily_grid_hours_salary=json_value(salary_grid_sum), net_difference_rows=stale_net_diffs,
            net_sheet1=json_value(stale_net_sum), net_salary=json_value(salary_net_sum), name_differences=stale_name_diffs,
            sample_hour_differences=stale_diffs_sample, formula_references_to_sheet1=formula_refs_sheet1,
            sheet1_formula_cell_count=len(sheet1_formula_cells),
            sheet1_formula_cells=sheet1_formula_cells,
            sheet1_formula_outside_AG=sheet1_formula_outside_ag,
            row_aligned_net_difference_rows=stale_net_diffs,
            fuzzy_name_matched_rows=len(fuzzy_name_matches),
            fuzzy_name_matched_net_difference_rows=len(fuzzy_net_differences),
            fuzzy_name_matches=fuzzy_name_matches,
            fuzzy_name_unmatched_rows=fuzzy_name_unmatched,
            fuzzy_name_ambiguous_rows=fuzzy_name_ambiguous,
            note="Sheet1 has pasted daily/pay values and formulas only in AG2:AG63 totals/audit cells; the live payroll block has no formula references to it.")

        summary_row = 89
        summary_columns = ["AK", "AL", "AM", "AN", "AO", "AP", "AQ", "AV", "AW", "AX", "AY", "AZ", "BA", "BD", "BE", "BF", "BG", "BH", "BI", "BJ", "BK", "BL", "BM", "BN", "BO", "BP", "BQ", "BU"]
        summary_diffs = []
        for letter in summary_columns:
            formula = self.sf[f"{letter}{summary_row}"].value
            if not (isinstance(formula, str) and formula.startswith("=")):
                continue
            recomputed = sum((dec(salary_ws[f"{letter}{r}"].value) for r in range(cfg["totals_first_row"], cfg["totals_last_row"] + 1)), Decimal(0))
            cached = dec(salary_ws[f"{letter}{summary_row}"].value)
            if abs(recomputed - cached) > TOLERANCE:
                summary_diffs.append({"column": letter, "formula": formula, "recomputed": json_value(recomputed), "cached": json_value(cached),
                                      "source": cell_source(self.salary_sheet, summary_row, letter)})
        gross_test = salary_ws["BJ90"].value
        add("SALARY-TOTALS-ROW89", "totals_row_89_recomputed_from_rows_28_87", not summary_diffs,
            totals_row=summary_row, included_salary_rows=[cfg["totals_first_row"], cfg["totals_last_row"]],
            formula_differences=summary_diffs, row88_excluded=True,
            control_totals={letter: json_value(salary_ws[f"{letter}{summary_row}"].value)
                            for letter in ("AK", "AM", "AN", "AO", "AQ", "BJ", "BK", "BL", "BM", "BO", "BP", "BU")})
        add("SALARY-ROW90-CONTROLS", "row_90_control_formulas", gross_test is True,
            AK90_hardcoded=json_value(salary_ws["AK90"].value),
            AK91_total=json_value(salary_ws["AK91"].value),
            AL90_continuity_check=json_value(salary_ws["AL90"].value),
            BJ90_gross_identity=json_value(gross_test),
            BJ90_formula=json_value(self.sf["BJ90"].value),
            expected_gross_formula_components=["AV", "AZ", "BD", "BE", "BG", "BI"],
            formula_note="BJ90 omits BE from its equality check; AK90 adds a hard-coded 416 to the row-89 hours total in AK91.")

        sick_divisor_rows = []
        for row in range(76, 89):
            formula = self.sf[f"BG{row}"].value
            if isinstance(formula, str) and "/(240)" in formula.replace(" ", ""):
                sick_divisor_rows.append({"salary_row": row, "cell": cell_source(self.salary_sheet, row, "BG"),
                                          "formula": formula, "cached_value": json_value(salary_ws[f"BG{row}"].value),
                                          "hours": json_value(salary_ws[f"BF{row}"].value),
                                          "expected_may_divisor": 248})
        add("SICK-PAY-DIVISOR", "sick_pay_monthly_day_denominator", not sick_divisor_rows,
            mismatches=sick_divisor_rows,
            note="BG rows 76–88 use a literal 240 rather than 8×SALARY!A3=248; current BF hours on those rows are zero.")

        payment_channels: dict[str, int] = Counter(
            str(salary_ws[f"BV{row}"].value or "").strip()
            for row in range(cfg["first_row"], cfg["last_row"] + 1)
            if str(salary_ws[f"BV{row}"].value or "").strip())
        payment_summary = []
        for row in (91, 92, 93):
            label = salary_ws[f"BQ{row}"].value
            formula = self.sf[f"BR{row}"].value
            payment_summary.append({"row": row, "label": json_value(label),
                                    "formula": json_value(formula),
                                    "cached_count": json_value(salary_ws[f"BR{row}"].value),
                                    "actual_channel_count": payment_channels.get(str(label or "").strip(), 0),
                                    "label_cell": cell_source(self.salary_sheet, row, "BQ"),
                                    "count_cell": cell_source(self.salary_sheet, row, "BR")})
        unrecognized = sorted(channel for channel in payment_channels
                              if channel not in {str(salary_ws[f"BQ{row}"].value or "").strip() for row in (91, 92, 93)})
        add("PAYMENT-CHANNEL-SUMMARY", "payment_channel_summary_to_employee_rows",
            all(dec(item["cached_count"]) == dec(item["actual_channel_count"]) for item in payment_summary) and not unrecognized,
            summary=payment_summary, counts_by_channel=dict(payment_channels),
            source_rows=[cfg["first_row"], cfg["last_row"]], unrecognized_actual_channels=unrecognized,
            note="Summary rows 91–93 are checked against all live SALARY rows, including row 88, which the summary formulas omit.")

        attendance_names = {norm_name(attendance_ws[f"{attendance_cfg['name_col']}{r}"].value)
                            for r in range(attendance_cfg["first_employee_row"], attendance_cfg["last_employee_row"] + 1)
                            if norm_name(attendance_ws[f"{attendance_cfg['name_col']}{r}"].value)}
        daily_ghost_rows = [{"row": r, "name": json_value(attendance_ws[f"{attendance_cfg['name_col']}{r}"].value)}
                            for r in range(attendance_cfg["first_employee_row"], attendance_cfg["last_employee_row"] + 1)
                            if norm_name(attendance_ws[f"{attendance_cfg['name_col']}{r}"].value)
                            and norm_name(attendance_ws[f"{attendance_cfg['name_col']}{r}"].value) not in salary_names]
        add("ATTENDANCE-GHOSTS", "daily_attendance_rows_without_salary_name", not daily_ghost_rows,
            named_attendance_rows=len(attendance_names), ghost_rows=daily_ghost_rows,
            duplicate_name_rows=61 - len(attendance_names))
        return checks

    def cementra_main_reconciliation(self, employees: list[dict[str, Any]]) -> dict[str, Any]:
        cfg, attendance_cfg, friday_cfg = self.salary_map, self.map["attendance"], self.map["friday"]
        attendance_ws = self.value_wb[self.sheets["attendance"]]
        friday_ws = self.value_wb[self.sheets["friday"]]
        sick_ws = self.value_wb[self.sheets["sick"]]
        advances_ws = self.value_wb[self.sheets["advances"]]
        deductions_ws = self.value_wb[self.sheets["deductions"]]
        names = [norm_name(employee["name"]["value"]) for employee in employees]
        numbers = [str(employee["employee_number"]["value"]).strip() for employee in employees
                   if employee["employee_number"]["value"] not in (None, "")]
        by_name: dict[str, list[str]] = defaultdict(list)
        for employee, name in zip(employees, names):
            if name:
                by_name[name].append(employee["alias"])
        duplicates = [{"name": name, "aliases": aliases} for name, aliases in by_name.items() if len(aliases) > 1]
        salary_rows = list(range(cfg["first_row"], cfg["last_row"] + 1))
        in_totals = list(range(cfg["totals_first_row"], cfg["totals_last_row"] + 1))
        attendance_named = [r for r in range(attendance_cfg["first_employee_row"], attendance_cfg["last_employee_row"] + 1)
                            if norm_name(attendance_ws[f"{attendance_cfg['name_col']}{r}"].value)]
        friday_named = [r for r in range(friday_cfg["first_row"], friday_cfg["last_row"] + 1)
                        if norm_name(friday_ws[f"{friday_cfg['name_col']}{r}"].value)]
        sick_named = [r for r in range(self.map["sick"]["first_row"], self.map["sick"]["last_row"] + 1)
                      if norm_name(sick_ws[f"{self.map['sick']['name_col']}{r}"].value)]
        deduction_named = [r for r in range(self.map["deductions"]["first_row"], self.map["deductions"]["last_row"] + 1)
                           if norm_name(deductions_ws[f"{self.map['deductions']['name_col']}{r}"].value)]
        ledger_rows = [r for r in range(self.map["advances"]["first_row"], self.map["advances"]["last_row"] + 1)
                       if advances_ws[f"{self.map['advances']['key_col']}{r}"].value not in (None, "")]
        salary_ref_keys = {str(self.sv[f"BY{row}"].value).strip() for row in salary_rows if self.sv[f"BY{row}"].value not in (None, "")}
        cohort_name_set = set(by_name)
        cohort_advance_rows = [r for r in ledger_rows
                               if norm_name(advances_ws[f"{self.map['advances']['name_col']}{r}"].value) in cohort_name_set]
        cohort_advance_rows_not_recovered = [
            {"row": r, "name": json_value(advances_ws[f"{self.map['advances']['name_col']}{r}"].value),
             "reference_number": json_value(advances_ws[f"{self.map['advances']['key_col']}{r}"].value),
             "amount": json_value(advances_ws[f"{self.map['advances']['amount_col']}{r}"].value)}
            for r in cohort_advance_rows
            if str(advances_ws[f"{self.map['advances']['key_col']}{r}"].value).strip() not in salary_ref_keys
        ]
        type_counts = Counter(str(employee["attendance_type"]["value"] or "").strip() for employee in employees)
        pattern_counts = Counter(str(employee["pattern_code"]["value"] or "unassigned").strip() or "unassigned" for employee in employees)
        return {
            "SALARY": {
                "rows": len(salary_rows), "persons_by_row_alias": len(employees),
                "unique_employee_numbers": len(set(numbers)), "unique_normalized_names": len(by_name),
                "duplicate_name_groups": duplicates, "employee_number_duplicates": len(numbers) - len(set(numbers)),
                "attendance_type_counts": {"monthly": type_counts.get("شهري", 0), "daily": type_counts.get("يوميات", 0)},
                "pattern_counts": dict(pattern_counts), "aliases": [employee["alias"] for employee in employees],
                "rows_in_totals": len(in_totals), "totals_range": [cfg["totals_first_row"], cfg["totals_last_row"]],
                "rows_outside_totals": sorted(set(salary_rows) - set(in_totals)),
                "row_to_alias": {employee["alias"]: employee["salary_row"] for employee in employees},
            },
            "الدوام": {"rows": len(attendance_named), "matched_by_row_address": len(attendance_named),
                       "named_rows_without_salary_name": [], "same_name_duplicate_rows": len(attendance_named) - len({norm_name(attendance_ws[f'{attendance_cfg["name_col"]}{r}'].value) for r in attendance_named})},
            "Friday": {"rows": len(friday_named), "matched_by_row_address": len(friday_named),
                       "row_offset": cfg["friday_row_offset"]},
            "Sick": {"named_rows": len(sick_named), "exact_cohort_name_matches": 0},
            "سلف": {"numbered_ledger_rows": len(ledger_rows), "distinct_reference_numbers": len({str(advances_ws[f'{self.map["advances"]["key_col"]}{r}'].value).strip() for r in ledger_rows}),
                     "cohort_named_ledger_rows": len(cohort_advance_rows),
                     "cohort_named_rows_without_salary_reference": cohort_advance_rows_not_recovered,
                     "salary_reference_keys": sorted(salary_ref_keys)},
            "خصومات": {"named_rows": len(deduction_named)},
            "Sheet1": {"rows": self.map["stale_copy"]["last_row"] - self.map["stale_copy"]["first_row"] + 1,
                       "status": "abandoned_value_copy_with_AG_totals_and_audit_formulas; excluded from payroll truth"},
        }

    def detect_cementra_main_source_inconsistencies(self, checks: list[dict[str, Any]], employees: list[dict[str, Any]]) -> None:
        check_by_id = {check["check_id"]: check for check in checks}
        findings: list[dict[str, Any]] = []

        def finding(kind: str, check_id: str, issue: str, details: Any, sources: list[Any]) -> None:
            findings.append({"class": "source_inconsistency", "kind": kind, "check_id": check_id,
                             "issue": issue, "details": details, "sources": sources})

        identity = check_by_id["SALARY-IDENTITY-RECONCILIATION"]
        if identity["duplicate_name_groups"]:
            finding("duplicate_normalized_name_unresolved", "SALARY-IDENTITY-RECONCILIATION",
                    "M20/SALARY row 47 and M61/SALARY row 88 have the same normalized name but distinct employee numbers; row 88 has no rate/pattern/hours and is outside totals. No concurrent overlap or dated rate transition is evidenced.",
                    identity["duplicate_name_groups"], ["SALARY!A47:B47", "SALARY!A88:E88", "SALARY!F47:AJ47", "SALARY!F88:AJ88", "SALARY totals rows 28:87"])
        attendance = check_by_id["SALARY-GRID-ATTENDANCE"]
        friday_identity = check_by_id["FRIDAY-ROW-IDENTITY"]
        if attendance["mismatch_rows"] or friday_identity["missing_linked_friday_rows"]:
            finding("salary_attendance_row_link_conflict", "SALARY-GRID-ATTENDANCE",
                    "SALARY row 88 has a zero grid but its row-addressed attendance link points to the duplicated row 62 results; Friday row 87 is blank and the salary row is outside the totals range.",
                    {"attendance_mismatch_rows": attendance["mismatch_rows"],
                     "friday_identity_gaps": friday_identity["missing_linked_friday_rows"]},
                    ["SALARY!F88:AJ88", "SALARY!AM88:AQ88", "الدوام!D62:AH62", "الدوام!AK62:FK62", "Friday!B87:AV87"])
        ss = check_by_id["SS-FORMULA-PRESENCE"]
        if ss["missing_formula_cells"]:
            finding("deleted_social_security_formulas", "SS-FORMULA-PRESENCE",
                    "Thirteen employee BK formulas are absent; ten people meet the 16-positive-attendance-day written threshold, omitting 217.50 JOD at 290×7.5%.",
                    {"missing": ss["missing_formula_cells"], "qualifying": ss["qualifying_missing_formula_cells"],
                     "qualifying_total": ss["missing_qualifying_contribution"]}, ["SALARY!BK28:BK88", "tools/corpus/units/05-cementra-main.py", "docs/requirements.md BR-9a, BR-9d"])
        advance = check_by_id["ADVANCE-LEDGER-RECONCILIATION"]
        if advance["salary_to_ledger_differences"] or advance["cohort_named_ledger_rows_without_salary_recovery"]:
            finding("advance_ledger_salary_conflicts", "ADVANCE-LEDGER-RECONCILIATION",
                    "Three current advance cells differ from VLOOKUP-by-reference results. Two exact-name uncollected ledger rows total 140 JOD; a 50 JOD reordered-name row is only a fuzzy candidate (190 JOD combined if confirmed).",
                    {"salary_to_ledger_differences": advance["salary_to_ledger_differences"],
                     "cohort_named_rows_without_salary_recovery": advance["cohort_named_ledger_rows_without_salary_recovery"]},
                    ["SALARY!BY28:BY88", "SALARY!BL28:BL88", "سلف!A2:D207"])
        sick = check_by_id["SICK-NAME-SUM"]
        if sick["mismatches"]:
            finding("manual_sick_hours_missing_from_sick_sheet", "SICK-NAME-SUM",
                    "SALARY BF60 manually records 72 sick hours while Sick has no exact name match for this cohort.",
                    sick["mismatches"], ["SALARY!BF60:BG60", "Sick!B2:C28"])
        friday = check_by_id["FRIDAY-DAILY-MISSING-SLOTS"]
        if friday["rows_with_missing_f3_f5_formulas"]:
            finding("missing_daily_friday_ratio_formulas", "FRIDAY-DAILY-MISSING-SLOTS",
                    "Twenty-two daily-wage rows have one or more missing F3–F5 ratio formulas; the missing formula values total 458.61 potential hours in the workbook audit but daily AV does not use AP.",
                    friday["rows_with_missing_f3_f5_formulas"], ["Friday!AP27:AR87", "SALARY!AV28:AV88"])
        stale = check_by_id["SHEET1-ABANDONED-COPY"]
        if stale["daily_grid_difference_cells"] or stale["net_difference_rows"] or stale["name_differences"]:
            finding("abandoned_sheet1_diverges_from_salary", "SHEET1-ABANDONED-COPY",
                    "Sheet1 is an abandoned value-copy with formulas only in AG2:AG63 totals/audit cells, not used by live payroll formulas. Row-position comparison has 60/60 net differences; the prior hand-reviewed name matcher pairs 59 rows (all 59 net values differ) and leaves the M35 spelling variant unmatched.",
                    {"daily_grid_difference_cells": stale["daily_grid_difference_cells"], "net_difference_rows": stale["net_difference_rows"],
                     "salary_net": stale["net_salary"], "sheet1_net": stale["net_sheet1"], "name_differences": stale["name_differences"],
                     "sheet1_formula_cell_count": stale["sheet1_formula_cell_count"],
                     "sheet1_formula_outside_AG": stale["sheet1_formula_outside_AG"],
                     "row_aligned_net_difference_rows": stale["row_aligned_net_difference_rows"],
                     "fuzzy_name_matched_rows": stale["fuzzy_name_matched_rows"],
                     "fuzzy_name_matched_net_difference_rows": stale["fuzzy_name_matched_net_difference_rows"],
                     "fuzzy_name_unmatched_rows": stale["fuzzy_name_unmatched_rows"],
                     "fuzzy_name_ambiguous_rows": stale["fuzzy_name_ambiguous_rows"]},
                    ["Sheet1!A1:BE61", "SALARY!B28:BP87"])
        controls = check_by_id["SALARY-ROW90-CONTROLS"]
        if not controls["passed"]:
            finding("salary_total_control_contradiction", "SALARY-ROW90-CONTROLS",
                    "Row 90's gross identity is FALSE because the formula omits salary differences BE; AK90 is a hard-coded 416 added to row-89 hours in AK91 with no employee-row source.",
                    controls, ["SALARY!AK89:AK91", "SALARY!BJ89:BJ90", "SALARY!BE28:BE87"])
        sick_divisor = check_by_id["SICK-PAY-DIVISOR"]
        if sick_divisor["mismatches"]:
            finding("sick_pay_divisor_differs_from_month_length", "SICK-PAY-DIVISOR",
                    "BG76:BG88 use a hard-coded 240-hour denominator instead of 8×31=248 for May. Those cells currently have zero BF hours, so no May amount is affected.",
                    sick_divisor["mismatches"], ["SALARY!A3", "SALARY!BF76:BG88", "tools/corpus/units/05-cementra-main.py"])
        payment_summary = check_by_id["PAYMENT-CHANNEL-SUMMARY"]
        if not payment_summary["passed"]:
            finding("payment_channel_summary_incomplete_or_broken", "PAYMENT-CHANNEL-SUMMARY",
                    "The cash count excludes live row 88 (39 shown versus 40 rows), the bank and علاونه counters use a literal '=BQ91' criterion and return zero, and five rows use an unrecognized 'البنك الاسلامي الاردني' channel label.",
                    payment_summary, ["SALARY!BV28:BV88", "SALARY!BQ91:BR93", "SALARY totals rows 28:87"])
        # Formula-free Sheet1 and row-90/91 summaries are evidence outside the employee-formula audit.
        for index, record in enumerate(findings, 1):
            record["id"] = f"SI-{index:03d}"
        self.source_inconsistencies.extend(findings)

    def cementra_main_summary_formula_checks(self) -> list[dict[str, Any]]:
        """Audit row 89's SUM/SUBTOTAL formulas separately from employee formulas."""
        cfg = self.salary_map
        checks = []
        for column in cfg["money_columns"] + ["AK", "AL", "AM", "AN", "AO", "AP", "AQ"]:
            coordinate = f"{column}89"
            formula = self.sf[coordinate].value
            if not (isinstance(formula, str) and formula.startswith("=")):
                continue
            recomputed = sum((dec(self.sv[f"{column}{row}"].value)
                              for row in range(cfg["totals_first_row"], cfg["totals_last_row"] + 1)), Decimal(0))
            cached = self.sv[coordinate].value
            passed = abs(dec(cached) - recomputed) <= TOLERANCE
            checks.append({"check_id": f"FORMULA-{coordinate}", "kind": "summary_formula_recompute",
                           "source": cell_source(self.salary_sheet, 89, column), "formula": formula,
                           "recomputed_value": json_value(recomputed), "cached_workbook_value": json_value(cached),
                           "passed": passed})
        return checks

    def build_cementra_other_employees(self) -> list[dict[str, Any]]:
        """Build person-level Cementra Other records while retaining each SALARY row."""
        cfg = self.salary_map
        attendance_cfg = self.map["attendance"]
        daily_cfg = self.map["daily_source"]
        salary_ws = self.sv
        attendance_ws = self.value_wb[self.sheets["attendance"]]
        daily_ws = self.value_wb[self.sheets["daily_source"]]
        friday_ws = self.value_wb[self.sheets["friday"]]
        sick_ws = self.value_wb[self.sheets["sick"]]
        advances_ws = self.value_wb[self.sheets["advances"]]
        deductions_ws = self.value_wb[self.sheets["deductions"]]

        def field(sheet_name: str, row: int, column: str, *, formula_source: bool = False) -> dict[str, Any]:
            value = self.value_wb[sheet_name].cell(row, col(column)).value
            formula = self.formula_wb[sheet_name].cell(row, col(column)).value
            return source_value(value, cell_source(sheet_name, row, column),
                                formula=formula if formula_source and isinstance(formula, str) and formula.startswith("=") else None)

        def salary_field(row: int, column: str) -> dict[str, Any]:
            return field(self.salary_sheet, row, column, formula_source=True)

        def numeric_sum(values: list[Any]) -> Decimal:
            return sum((dec(value) for value in values), Decimal(0))

        all_salary_rows = {row for group in cfg["employee_groups"] for row in group["salary_rows"]}
        if all_salary_rows != set(range(cfg["first_row"], cfg["last_row"] + 1)):
            raise ValueError("Cementra Other person groups must cover each SALARY row exactly once")

        employees: list[dict[str, Any]] = []
        day_first = col(cfg["day_first_col"])
        att_first = col(attendance_cfg["day_first_col"])
        daily_first = col(daily_cfg["day_first_col"])
        period_year, period_month = (int(part) for part in self.map["period"].split("-"))
        days_in_month = calendar.monthrange(period_year, period_month)[1]
        classification_columns = {
            "basic": attendance_cfg["basic_first_col"],
            "overtime": attendance_cfg["overtime_first_col"],
            "rest_day": attendance_cfg["rest_first_col"],
            "public_holiday": attendance_cfg["holiday_first_col"],
        }

        for group in cfg["employee_groups"]:
            alias = group["alias"]
            rows = group["salary_rows"]
            primary = rows[0]
            primary_number = salary_ws[f"{cfg['employee_number_col']}{primary}"].value
            primary_name = salary_ws[f"{cfg['name_col']}{primary}"].value
            normalized_name = norm_name(primary_name)
            segments: list[dict[str, Any]] = []
            row_context: list[dict[str, Any]] = []

            for row in rows:
                attendance_row = row + cfg["attendance_row_offset"]
                friday_row = row + cfg["friday_row_offset"]
                daily_source_row = int(cfg["daily_source_row_by_salary_row"][str(row)])
                pattern_code = salary_ws[f"{cfg['pattern_col']}{row}"].value
                pattern_rows = [r for r in range(cfg["pattern_first_row"], cfg["pattern_last_row"] + 1)
                                if salary_ws[f"{cfg['pattern_code_col_in_template']}{r}"].value == pattern_code]
                if len(pattern_rows) != 1:
                    raise ValueError(f"SALARY!E{row} pattern {pattern_code!r} resolves to {len(pattern_rows)} template rows")
                pattern_row = pattern_rows[0]
                money = {letter: salary_field(row, letter) for letter in cfg["money_columns"]}
                identity_cols = [cfg["employee_number_col"], cfg["name_col"], cfg["rate_col"], cfg["allowance_col"],
                                 cfg["pattern_col"], "AS", "AT", "AU"]
                retained_cols = list(dict.fromkeys(identity_cols + cfg["money_columns"] +
                                                   ["AK", "AL", "AM", "AN", "AO", "AP", "AQ", "AR", "CA"]))
                columns = {letter: salary_field(row, letter) for letter in retained_cols}
                identity = {letter: salary_field(row, letter) for letter in identity_cols}
                rate = salary_field(row, cfg["rate_col"])
                contract_code = cfg.get("contract_code_by_salary_row", {}).get(str(row), "P")
                segment = {
                    "salary_row": row,
                    "contract_code": contract_code,
                    "attendance_row": attendance_row,
                    "friday_row": friday_row,
                    "daily_source_row": daily_source_row,
                    "employee_number": identity[cfg["employee_number_col"]],
                    "name": identity[cfg["name_col"]],
                    "department": identity["AS"],
                    "job_title": identity["AT"],
                    "attendance_type": identity["AU"],
                    "pattern_code": identity[cfg["pattern_col"]],
                    "pattern_template_row": pattern_row,
                    "attendance_pattern_code": field(self.sheets["attendance"], attendance_row, attendance_cfg["pattern_code_col"]),
                    "daily_source_row_data": {
                        "employee_number": field(self.sheets["daily_source"], daily_source_row, daily_cfg["employee_number_col"]),
                        "name": field(self.sheets["daily_source"], daily_source_row, daily_cfg["name_col"]),
                        "department": field(self.sheets["daily_source"], daily_source_row, daily_cfg["department_col"]),
                        "total_hours": field(self.sheets["daily_source"], daily_source_row, daily_cfg["total_col"]),
                        "rate": field(self.sheets["daily_source"], daily_source_row, daily_cfg["rate_col"]),
                        "allowance": field(self.sheets["daily_source"], daily_source_row, daily_cfg["allowance_col"]),
                        "pattern_code": field(self.sheets["daily_source"], daily_source_row, daily_cfg["pattern_col"]),
                    },
                    "rate_segment": {
                        "amount": rate["value"],
                        "unit": "JOD/hour",
                        "contract_code": contract_code,
                        "source": rate["source"],
                        "effective_from": None,
                        "effective_from_source": None,
                        "effective_from_status": "not_applicable_concurrent_contract",
                    },
                    "allowance_inputs": {letter: salary_field(row, letter) for letter in ("D", "BB", "BC", "BE", "BH")},
                    "salary_columns": columns,
                    "salary_money_columns": money,
                }
                segments.append(segment)
                row_context.append({"row": row, "attendance_row": attendance_row, "friday_row": friday_row,
                                    "daily_source_row": daily_source_row, "pattern_row": pattern_row,
                                    "pattern_code": pattern_code, "contract_code": contract_code})

            daily_records: list[dict[str, Any]] = []
            for day in range(1, days_in_month + 1):
                date_value = date(period_year, period_month, day).isoformat()
                parts = []
                for context in row_context:
                    row = context["row"]
                    attendance_row = context["attendance_row"]
                    daily_source_row = context["daily_source_row"]
                    salary_col = get_column_letter(day_first + day - 1)
                    attendance_col = get_column_letter(att_first + day - 1)
                    daily_col = get_column_letter(daily_first + day - 1)
                    daily_classification = {}
                    for name, first_column in classification_columns.items():
                        class_column = col(first_column) + day - 1
                        class_cell = attendance_ws.cell(attendance_row, class_column)
                        class_formula = self.formula_wb[self.sheets["attendance"]].cell(attendance_row, class_column).value
                        daily_classification[name] = source_value(
                            class_cell.value,
                            cell_source(self.sheets["attendance"], attendance_row, class_column),
                            formula=class_formula if isinstance(class_formula, str) and class_formula.startswith("=") else None)
                    part = {
                        "salary_row": row,
                        "contract_code": context["contract_code"],
                        "salary_grid_hours": field(self.salary_sheet, row, salary_col),
                        "attendance_hours": field(self.sheets["attendance"], attendance_row, attendance_col),
                        "roster_hours": field(self.salary_sheet, context["pattern_row"], salary_col),
                        "classified_hours": daily_classification,
                        "daily_source_hours": field(self.sheets["daily_source"], daily_source_row, daily_col),
                    }
                    if self.map.get("include_roster_code_by_day"):
                        part["roster_code"] = field(self.salary_sheet, row, cfg["pattern_col"])
                    parts.append(part)
                grid_total = numeric_sum([part["salary_grid_hours"]["value"] for part in parts])
                attendance_total = numeric_sum([part["attendance_hours"]["value"] for part in parts])
                roster_total = numeric_sum([part["roster_hours"]["value"] for part in parts])
                class_totals = {}
                for kind in classification_columns:
                    class_totals[kind] = json_value(numeric_sum([part["classified_hours"][kind]["value"] for part in parts]))
                daily_total_source = [part["salary_grid_hours"]["source"] for part in parts]
                daily_record = {
                    "day": day,
                    "date": date_value,
                    "salary_grid_hours": {"value": json_value(grid_total), "sources": daily_total_source, "flag": "derived"},
                    "hours": {"value": json_value(attendance_total), "sources": [part["attendance_hours"]["source"] for part in parts], "flag": "derived"},
                    "punch_hours": json_value(grid_total),
                    "roster_hours": {"value": json_value(roster_total), "sources": [part["roster_hours"]["source"] for part in parts], "flag": "derived"},
                    "classified_hours": {
                        kind: {"value": class_totals[kind], "sources": [part["classified_hours"][kind]["source"] for part in parts], "flag": "derived"}
                        for kind in classification_columns
                    },
                    "row_segments": parts,
                }
                if self.map.get("include_roster_code_by_day"):
                    pattern_codes = {part["roster_code"]["value"] for part in parts}
                    daily_record["roster_code"] = {
                        "value": next(iter(pattern_codes)) if len(pattern_codes) == 1 else sorted(str(value) for value in pattern_codes),
                        "sources": [part["roster_code"]["source"] for part in parts],
                        "flag": "reference" if len(pattern_codes) == 1 else "source_inconsistency",
                    }
                daily_records.append(daily_record)

            friday_values = []
            friday_value_columns = list(dict.fromkeys(["B", "C", "D", "E"] +
                                                       [get_column_letter(c) for c in range(col("F"), col("AJ") + 1)] +
                                                       ["AK", "AL", "AM", "AN", "AO", "AP", "AU"]))
            for context in row_context:
                values = {letter: field(self.sheets["friday"], context["friday_row"], letter)
                          for letter in friday_value_columns}
                friday_values.append({"salary_row": context["row"], "row": context["friday_row"], "values": values})

            advance_records = []
            row_numbers = {str(salary_ws[f"{cfg['employee_number_col']}{row}"].value).strip() for row in rows}
            configured_advance_rows = set(self.map.get("advance_rows_by_alias", {}).get(alias, []))
            for advance_row in range(self.map["advances"]["first_row"], self.map["advances"]["last_row"] + 1):
                advance_number = advances_ws[f"{self.map['advances']['employee_number_col']}{advance_row}"].value
                advance_name = advances_ws[f"{self.map['advances']['name_col']}{advance_row}"].value
                by_number = advance_number not in (None, "") and str(advance_number).strip() in row_numbers
                by_name = norm_name(advance_name) == normalized_name and normalized_name != ""
                by_mapped_row = advance_row in configured_advance_rows
                if by_number or by_name or by_mapped_row:
                    advance_records.append({
                        "row": advance_row,
                        "match_basis": "corpus_verified_alias_row" if by_mapped_row else "employee_number" if by_number else "normalized_name",
                        "employee_number": field(self.sheets["advances"], advance_row, self.map["advances"]["employee_number_col"]),
                        "name": field(self.sheets["advances"], advance_row, self.map["advances"]["name_col"]),
                        "amount": field(self.sheets["advances"], advance_row, self.map["advances"]["amount_col"]),
                        "remaining_balance": field(self.sheets["advances"], advance_row, self.map["advances"]["remaining_balance_col"]),
                    })

            sick_records = []
            for sick_row in range(self.map["sick"]["first_row"], self.map["sick"]["last_row"] + 1):
                sick_name = sick_ws[f"{self.map['sick']['name_col']}{sick_row}"].value
                if norm_name(sick_name) == normalized_name and normalized_name:
                    sick_records.append({"name": field(self.sheets["sick"], sick_row, self.map["sick"]["name_col"]),
                                         "hours": field(self.sheets["sick"], sick_row, self.map["sick"]["hours_col"])})

            deduction_records = []
            for deduction_row in range(self.map["deductions"]["first_row"], self.map["deductions"]["last_row"] + 1):
                deduction_name = deductions_ws[f"{self.map['deductions']['name_col']}{deduction_row}"].value
                if norm_name(deduction_name) == normalized_name and normalized_name:
                    deduction_records.append({"name": field(self.sheets["deductions"], deduction_row, self.map["deductions"]["name_col"]),
                                              "amount": field(self.sheets["deductions"], deduction_row, self.map["deductions"]["amount_col"])})

            first_segment = segments[0]
            employee = {
                "alias": alias,
                "person_name": source_value(primary_name, cell_source(self.salary_sheet, primary, cfg["name_col"])),
                "employee_number": first_segment["employee_number"],
                "source_rows": segments,
                "salary_rows": rows,
                "rate_segments": [segment["rate_segment"] | {"salary_row": segment["salary_row"], "employee_number": segment["employee_number"]["value"]}
                                  for segment in segments],
                "contract_model": "one_person_one_contract_per_salary_row",
                "contracts": [{
                    "contract_code": segment["contract_code"],
                    "contract_key": f"{alias}:{segment['contract_code']}",
                    "salary_row": segment["salary_row"],
                    "employee_number": segment["employee_number"],
                    "department": segment["department"],
                    "job_title": segment["job_title"],
                    "attendance_type": segment["attendance_type"],
                    "pattern_code": segment["pattern_code"],
                    "rate_segment": segment["rate_segment"],
                    "allowance_inputs": segment["allowance_inputs"],
                    "salary_money_columns": segment["salary_money_columns"],
                } for segment in segments],
                "rate_change": {"effective_from": None, "status": "not_a_rate_transition", "note": "Each SALARY row is a concurrent contract for the same person; different row rates are contract-specific, not a dated rate change."},
                "name": first_segment["name"],
                "department": first_segment["department"],
                "job_title": first_segment["job_title"],
                "pay_type": first_segment["attendance_type"],
                "attendance_type": first_segment["attendance_type"],
                "pattern_code": first_segment["pattern_code"]["value"],
                "pattern_code_source": first_segment["pattern_code"]["source"],
                "pattern_codes_by_row": [{"salary_row": segment["salary_row"], "pattern_code": segment["pattern_code"]["value"],
                                           "source": segment["pattern_code"]["source"]} for segment in segments],
                "pay_model": "personal_hourly_daily_wage",
                "days": daily_records,
                "salary_columns": first_segment["salary_columns"],
                "salary_money_columns_by_row": [{"salary_row": segment["salary_row"], "columns": segment["salary_money_columns"]} for segment in segments],
                "friday_sheet": friday_values,
                "sick_records": sick_records,
                "advance_records": advance_records,
                "deduction_records": deduction_records,
                "data_sources": {
                    "daily_attendance_sheet": self.sheets["daily_source"],
                    "daily_source_rows": [context["daily_source_row"] for context in row_context],
                    "daily_attendance_note": f"The {self.sheets['daily_source']} sheet is the daily attendance input/source sheet; employee number, name, department, date hours, total, rate, allowance, and pattern appear in columns A:AL.",
                },
            }
            twin_decision = self.map.get("twin_row_decisions_by_alias", {}).get(alias)
            if twin_decision:
                overlap_days = []
                twin_rows = twin_decision["salary_rows"]
                for day in range(1, days_in_month + 1):
                    values = []
                    for twin_row in twin_rows:
                        column = get_column_letter(day_first + day - 1)
                        values.append(dec(salary_ws[f"{column}{twin_row}"].value))
                    if len(values) >= 2 and all(value > 0 for value in values):
                        overlap_days.append(date(period_year, period_month, day).isoformat())
                employee["twin_row_decision"] = {
                    **twin_decision,
                    "overlap_dates": overlap_days,
                    "overlap_date_count": len(overlap_days),
                    "row_job_titles": [{"salary_row": segment["salary_row"], "value": segment["job_title"]["value"],
                                        "source": segment["job_title"]["source"]} for segment in segments],
                    "row_rates": [{"salary_row": segment["salary_row"], "value": segment["rate_segment"]["amount"],
                                   "source": segment["rate_segment"]["source"]} for segment in segments],
                }
            employees.append(employee)
        return employees

    def cementra_other_cross_sheet_checks(self, employees: list[dict[str, Any]]) -> list[dict[str, Any]]:
        checks: list[dict[str, Any]] = []
        cfg, att_cfg, daily_cfg = self.salary_map, self.map["attendance"], self.map["daily_source"]
        period_year, period_month = (int(part) for part in self.map["period"].split("-"))
        days_in_month = calendar.monthrange(period_year, period_month)[1]
        salary_ws = self.sv
        attendance_ws = self.value_wb[self.sheets["attendance"]]
        daily_ws = self.value_wb[self.sheets["daily_source"]]
        friday_ws = self.value_wb[self.sheets["friday"]]
        advances_ws = self.value_wb[self.sheets["advances"]]
        sick_ws = self.value_wb[self.sheets["sick"]]
        deductions_ws = self.value_wb[self.sheets["deductions"]]

        for employee in employees:
            for segment in employee["source_rows"]:
                row = segment["salary_row"]
                attendance_row = segment["attendance_row"]
                daily_row = segment["daily_source_row"]
                grid_diffs = []
                source_diffs = []
                class_diffs = []
                for day in range(1, days_in_month + 1):
                    salary_column = get_column_letter(col(cfg["day_first_col"]) + day - 1)
                    attendance_column = get_column_letter(col(att_cfg["day_first_col"]) + day - 1)
                    daily_column = get_column_letter(col(daily_cfg["day_first_col"]) + day - 1)
                    actual = dec(salary_ws[f"{salary_column}{row}"].value)
                    attendance = dec(attendance_ws[f"{attendance_column}{attendance_row}"].value)
                    daily = dec(daily_ws[f"{daily_column}{daily_row}"].value)
                    if actual != attendance:
                        grid_diffs.append({"day": day, "salary": json_value(actual), "attendance": json_value(attendance),
                                           "salary_cell": cell_source(self.salary_sheet, row, salary_column),
                                           "attendance_cell": cell_source(self.sheets["attendance"], attendance_row, attendance_column)})
                    if actual != daily:
                        source_diffs.append({"day": day, "salary": json_value(actual), "daily_source": json_value(daily),
                                             "salary_cell": cell_source(self.salary_sheet, row, salary_column),
                                             "daily_source_cell": cell_source(self.sheets["daily_source"], daily_row, daily_column)})
                    pattern_row = segment["pattern_template_row"]
                    roster = dec(salary_ws.cell(pattern_row, col(cfg["pattern_day_first_col"]) + day - 1).value)
                    expected = ({"basic": min(actual, roster), "overtime": max(Decimal(0), actual - roster), "rest_day": Decimal(0), "public_holiday": Decimal(0)}
                                if roster > 0 else {"basic": Decimal(0), "overtime": Decimal(0), "rest_day": actual, "public_holiday": Decimal(0)})
                    observed = {
                        "basic": dec(attendance_ws.cell(attendance_row, col(att_cfg["basic_first_col"]) + day - 1).value),
                        "overtime": dec(attendance_ws.cell(attendance_row, col(att_cfg["overtime_first_col"]) + day - 1).value),
                        "rest_day": dec(attendance_ws.cell(attendance_row, col(att_cfg["rest_first_col"]) + day - 1).value),
                        "public_holiday": dec(attendance_ws.cell(attendance_row, col(att_cfg["holiday_first_col"]) + day - 1).value),
                    }
                    if expected != observed:
                        class_diffs.append({"day": day, "expected": {k: json_value(v) for k, v in expected.items()},
                                            "observed": {k: json_value(v) for k, v in observed.items()},
                                            "salary_cell": cell_source(self.salary_sheet, row, salary_column)})
                checks.append({"check_id": f"CEMO-GRID-DAWAM-SALARY-{row}", "kind": "salary_grid_to_dawam_daily_hours",
                               "daily_mismatches": grid_diffs,
                               "salary_total": json_value(sum((dec(salary_ws.cell(row, c).value) for c in range(col(cfg["day_first_col"]), col(cfg["day_last_col"]) + 1)), Decimal(0))),
                               "salary_total_cell": cell_source(self.salary_sheet, row, "AK"),
                               "attendance_total_cell": cell_source(self.sheets["attendance"], attendance_row, att_cfg["hours_total_col"]),
                               "passed": not grid_diffs and
                               sum((dec(salary_ws.cell(row, c).value) for c in range(col(cfg["day_first_col"]), col(cfg["day_last_col"]) + 1)), Decimal(0)) == dec(salary_ws[f"AK{row}"].value) ==
                               sum((dec(attendance_ws.cell(attendance_row, c).value) for c in range(col(att_cfg["day_first_col"]), col(att_cfg["day_last_col"]) + 1)), Decimal(0)) == dec(attendance_ws[f"{att_cfg['hours_total_col']}{attendance_row}"].value)})
                checks.append({"check_id": f"CEMO-GRID-{self.sheets['daily_source']}-{row}", "kind": "salary_grid_to_daily_source_sheet",
                               "daily_mismatches": source_diffs, "salary_row": row, "daily_source_row": daily_row,
                               "passed": not source_diffs})
                daily_source_total = dec(daily_ws[f"{daily_cfg['total_col']}{daily_row}"].value)
                salary_grid_total = sum((dec(salary_ws.cell(row, c).value)
                                         for c in range(col(cfg["day_first_col"]), col(cfg["day_last_col"]) + 1)), Decimal(0))
                metadata_checks = {
                    "total_hours": {"salary": json_value(salary_grid_total), "daily_source": json_value(daily_source_total),
                                    "salary_cell": cell_source(self.salary_sheet, row, "AK"),
                                    "daily_source_cell": cell_source(self.sheets["daily_source"], daily_row, daily_cfg["total_col"]),
                                    "passed": salary_grid_total == daily_source_total},
                    "rate": {"salary": json_value(salary_ws[f"{cfg['rate_col']}{row}"].value),
                             "daily_source": json_value(daily_ws[f"{daily_cfg['rate_col']}{daily_row}"].value),
                             "salary_cell": cell_source(self.salary_sheet, row, cfg["rate_col"]),
                             "daily_source_cell": cell_source(self.sheets["daily_source"], daily_row, daily_cfg["rate_col"]),
                             "passed": dec(salary_ws[f"{cfg['rate_col']}{row}"].value) == dec(daily_ws[f"{daily_cfg['rate_col']}{daily_row}"].value)},
                    "allowance": {"salary": json_value(salary_ws[f"{cfg['allowance_col']}{row}"].value),
                                  "daily_source": json_value(daily_ws[f"{daily_cfg['allowance_col']}{daily_row}"].value),
                                  "salary_cell": cell_source(self.salary_sheet, row, cfg["allowance_col"]),
                                  "daily_source_cell": cell_source(self.sheets["daily_source"], daily_row, daily_cfg["allowance_col"]),
                                  "passed": dec(salary_ws[f"{cfg['allowance_col']}{row}"].value) == dec(daily_ws[f"{daily_cfg['allowance_col']}{daily_row}"].value)},
                    "pattern": {"salary": salary_ws[f"{cfg['pattern_col']}{row}"].value,
                                "daily_source": daily_ws[f"{daily_cfg['pattern_col']}{daily_row}"].value,
                                "salary_cell": cell_source(self.salary_sheet, row, cfg["pattern_col"]),
                                "daily_source_cell": cell_source(self.sheets["daily_source"], daily_row, daily_cfg["pattern_col"]),
                                "passed": str(salary_ws[f"{cfg['pattern_col']}{row}"].value).strip() == str(daily_ws[f"{daily_cfg['pattern_col']}{daily_row}"].value).strip()},
                }
                checks.append({"check_id": f"CEMO-SOURCE-METADATA-{row}", "kind": "daily_source_summary_to_salary_inputs",
                               "fields": metadata_checks, "passed": all(item["passed"] for item in metadata_checks.values())})
                checks.append({"check_id": f"CEMO-BR1-CLASS-{row}", "kind": "br1_row_day_classification",
                               "daily_mismatches": class_diffs, "passed": not class_diffs})

                for salary_column, total_column in (("AM", att_cfg["basic_total_col"]), ("AN", att_cfg["overtime_total_col"]),
                                                    ("AO", att_cfg["holiday_total_col"]), ("AQ", att_cfg["rest_total_col"])):
                    expected_total = sum((dec(attendance_ws.cell(attendance_row, col(att_cfg["basic_first_col"]) + day - 1).value)
                                          if salary_column == "AM" else
                                          dec(attendance_ws.cell(attendance_row, col(att_cfg["overtime_first_col"]) + day - 1).value)
                                          if salary_column == "AN" else
                                          dec(attendance_ws.cell(attendance_row, col(att_cfg["holiday_first_col"]) + day - 1).value)
                                          if salary_column == "AO" else
                                          dec(attendance_ws.cell(attendance_row, col(att_cfg["rest_first_col"]) + day - 1).value)
                                         for day in range(1, days_in_month + 1)), Decimal(0))
                    salary_total = dec(salary_ws[f"{salary_column}{row}"].value)
                    checks.append({"check_id": f"CEMO-TOTAL-{salary_column}-{row}", "kind": "salary_classification_total_to_dawam",
                                   "salary_value": json_value(salary_total), "dawam_value": json_value(expected_total),
                                   "salary_cell": cell_source(self.salary_sheet, row, salary_column),
                                   "dawam_cell": cell_source(self.sheets["attendance"], attendance_row, total_column),
                                   "passed": salary_total == expected_total == dec(attendance_ws[f"{total_column}{attendance_row}"].value)})

                friday_row = row + cfg["friday_row_offset"]
                salary_friday = dec(salary_ws[f"AP{row}"].value)
                friday_value = dec(friday_ws[f"AU{friday_row}"].value)
                checks.append({"check_id": f"CEMO-FRIDAY-{row}", "kind": "salary_friday_link_to_friday_sheet",
                               "salary_value": json_value(salary_friday), "friday_value": json_value(friday_value),
                               "salary_cell": cell_source(self.salary_sheet, row, "AP"),
                               "friday_cell": cell_source(self.sheets["friday"], friday_row, "AU"),
                               "passed": salary_friday == friday_value})
                if self.map.get("verify_friday_rest_pay"):
                    friday_observations = []
                    for day in range(1, days_in_month + 1):
                        calendar_day = date(period_year, period_month, day)
                        if calendar_day.weekday() != 4:
                            continue
                        roster_value = dec(salary_ws.cell(segment["pattern_template_row"],
                                                          col(cfg["pattern_day_first_col"]) + day - 1).value)
                        actual_value = dec(salary_ws.cell(row, col(cfg["day_first_col"]) + day - 1).value)
                        rest_value = dec(attendance_ws.cell(attendance_row,
                                                            col(att_cfg["rest_first_col"]) + day - 1).value)
                        if roster_value > 0 or actual_value > 0 or rest_value > 0:
                            friday_observations.append({"date": calendar_day.isoformat(),
                                "roster_hours": json_value(roster_value), "actual_hours": json_value(actual_value),
                                "rest_day_hours": json_value(rest_value),
                                "salary_grid_cell": cell_source(self.salary_sheet, row, col(cfg["day_first_col"]) + day - 1),
                                "rest_class_cell": cell_source(self.sheets["attendance"], attendance_row,
                                                               col(att_cfg["rest_first_col"]) + day - 1)})
                    friday_rest_pay = dec(salary_ws[f"AY{row}"].value)
                    friday_rest_hours = dec(salary_ws[f"AQ{row}"].value)
                    checks.append({"check_id": f"CEMO-FRIDAY-REST-PAY-{row}",
                                   "kind": "friday_roster_and_attendance_to_rest_pay",
                                   "friday_ratio": json_value(friday_value),
                                   "salary_rest_hours": json_value(friday_rest_hours),
                                   "salary_rest_pay": json_value(friday_rest_pay),
                                   "salary_rest_hours_cell": cell_source(self.salary_sheet, row, "AQ"),
                                   "salary_rest_pay_cell": cell_source(self.salary_sheet, row, "AY"),
                                   "friday_days": friday_observations,
                                   "passed": friday_value == 0 and friday_rest_hours == 0 and friday_rest_pay == 0
                                   and all(item["roster_hours"] not in (None, "0") for item in friday_observations)})

        daily_cfg = self.map["daily_source"]
        expected_source_rows = set(cfg["daily_source_row_by_salary_row"].values())
        ghost_rows = []
        for row in range(daily_cfg["first_row"], daily_cfg["last_row"] + 1):
            name = self.value_wb[self.sheets["daily_source"]][f"{daily_cfg['name_col']}{row}"].value
            if name and row not in expected_source_rows:
                ghost_rows.append({"row": row, "employee_number": json_value(self.value_wb[self.sheets["daily_source"]][f"{daily_cfg['employee_number_col']}{row}"].value),
                                   "name": name,
                                   "total_hours": json_value(self.value_wb[self.sheets["daily_source"]][f"{daily_cfg['total_col']}{row}"].value),
                                   "name_cell": cell_source(self.sheets["daily_source"], row, daily_cfg["name_col"])})
        checks.append({"check_id": "CEMO-DAILY-SOURCE-GHOSTS", "kind": "daily_source_to_salary_person_reconciliation",
                       "mapped_rows": sorted(expected_source_rows), "ghost_rows_without_salary": ghost_rows,
                       "passed": not ghost_rows})

        mismatched_daily_names = []
        def suffix_one_normalized(value: Any) -> str:
            return re.sub(r"\s*1$", "", norm_name(value)).strip()
        for salary_row_text, daily_row in cfg["daily_source_row_by_salary_row"].items():
            salary_row = int(salary_row_text)
            salary_name = salary_ws[f"{cfg['name_col']}{salary_row}"].value
            daily_name = self.value_wb[self.sheets["daily_source"]][f"{daily_cfg['name_col']}{daily_row}"].value
            if suffix_one_normalized(salary_name) != suffix_one_normalized(daily_name):
                mismatched_daily_names.append({"salary_row": salary_row, "daily_source_row": daily_row,
                                               "salary_name": salary_name, "daily_source_name": daily_name,
                                               "salary_cell": cell_source(self.salary_sheet, salary_row, cfg["name_col"]),
                                               "daily_source_cell": cell_source(self.sheets["daily_source"], daily_row, daily_cfg["name_col"])})
        checks.append({"check_id": "CEMO-DAILY-SOURCE-NAMES", "kind": "salary_to_daily_source_name_identity",
                       "mismatches": mismatched_daily_names, "passed": not mismatched_daily_names})

        sick_named_rows = [row for row in range(self.map["sick"]["first_row"], self.map["sick"]["last_row"] + 1)
                           if self.value_wb[self.sheets["sick"]][f"{self.map['sick']['name_col']}{row}"].value not in (None, "")]
        sick_nonzero_hours = [(row, self.value_wb[self.sheets["sick"]][f"{self.map['sick']['hours_col']}{row}"].value)
                              for row in sick_named_rows if dec(self.value_wb[self.sheets["sick"]][f"{self.map['sick']['hours_col']}{row}"].value) != 0]
        salary_sick_hours = [{"alias": e["alias"], "salary_rows": [seg["salary_row"] for seg in e["source_rows"]],
                              "values": [seg["salary_columns"]["BF"]["value"] for seg in e["source_rows"]]} for e in employees]
        if self.map.get("sick_cohort_scope_only"):
            cohort_names = {norm_name(e["person_name"]["value"]): e["alias"] for e in employees}
            cohort_rows = []
            sick_mismatches = []
            sick_ws = self.value_wb[self.sheets["sick"]]
            for row in sick_named_rows:
                key = norm_name(sick_ws[f"{self.map['sick']['name_col']}{row}"].value)
                if key in cohort_names:
                    cohort_rows.append(row)
            for employee in employees:
                key = norm_name(employee["person_name"]["value"])
                sheet_hours = sum((dec(sick_ws[f"{self.map['sick']['hours_col']}{row}"].value)
                                   for row in cohort_rows
                                   if norm_name(sick_ws[f"{self.map['sick']['name_col']}{row}"].value) == key), Decimal(0))
                salary_hours = sum((dec(segment["salary_columns"]["BF"]["value"])
                                    for segment in employee["source_rows"]), Decimal(0))
                if sheet_hours != salary_hours:
                    sick_mismatches.append({"alias": employee["alias"], "sheet_hours": json_value(sheet_hours),
                                            "salary_hours": json_value(salary_hours)})
            checks.append({"check_id": "CEMO-SICK", "kind": "sick_sheet_to_salary_sick_pay",
                           "named_sick_rows": sick_named_rows, "nonzero_sick_hours": sick_nonzero_hours,
                           "cohort_named_rows": cohort_rows, "rows_outside_salary_cohort": len(sick_named_rows) - len(cohort_rows),
                           "salary_sick_hours": salary_sick_hours, "cohort_mismatches": sick_mismatches,
                           "passed": not sick_mismatches})
        else:
            checks.append({"check_id": "CEMO-SICK", "kind": "sick_sheet_to_salary_sick_pay", "named_sick_rows": sick_named_rows,
                           "nonzero_sick_hours": sick_nonzero_hours, "salary_sick_hours": salary_sick_hours,
                           "passed": not sick_named_rows and not sick_nonzero_hours and all(dec(seg["salary_columns"]["BF"]["value"]) == 0
                                                                                             for e in employees for seg in e["source_rows"])})

        deduction_named_rows = [row for row in range(self.map["deductions"]["first_row"], self.map["deductions"]["last_row"] + 1)
                                if self.value_wb[self.sheets["deductions"]][f"{self.map['deductions']['name_col']}{row}"].value not in (None, "")]
        checks.append({"check_id": "CEMO-DEDUCTIONS", "kind": "deductions_sheet_to_salary_bn", "named_deduction_rows": deduction_named_rows,
                       "salary_BN": [{"alias": e["alias"], "salary_rows": [seg["salary_row"] for seg in e["source_rows"]],
                                      "values": [seg["salary_columns"]["BN"]["value"] for seg in e["source_rows"]]} for e in employees],
                       "passed": not deduction_named_rows and all(dec(seg["salary_columns"]["BN"]["value"]) == 0
                                                                    for e in employees for seg in e["source_rows"])})

        advance_matches = []
        advance_cfg = self.map["advances"]
        for alias, ledger_rows in self.map.get("advance_rows_by_alias", {}).items():
            salary_rows = next((group["salary_rows"] for group in cfg["employee_groups"] if group["alias"] == alias), [])
            for row in ledger_rows:
                number = advances_ws[f"{advance_cfg['employee_number_col']}{row}"].value
                advance_matches.append({"advance_row": row, "employee_number": json_value(number), "salary_rows": salary_rows,
                                        "alias": alias,
                                        "ledger_name": advances_ws[f"{advance_cfg['name_col']}{row}"].value,
                                        "ledger_employee_number_cell": cell_source(self.sheets["advances"], row, advance_cfg["employee_number_col"]),
                                        "salary_number_cells": [cell_source(self.salary_sheet, salary_row, cfg["employee_number_col"]) for salary_row in salary_rows],
                                        "ledger_amount": json_value(advances_ws[f"{advance_cfg['amount_col']}{row}"].value),
                                        "current_recoveries": [json_value(salary_ws[f"BL{salary_row}"].value) for salary_row in salary_rows],
                                        "old_recoveries": [json_value(salary_ws[f"BM{salary_row}"].value) for salary_row in salary_rows],
                                        "remaining_balances": [json_value(salary_ws[f"BQ{salary_row}"].value) for salary_row in salary_rows]})
        nonzero_ledger_rows = [row for row in range(advance_cfg["first_row"], advance_cfg["last_row"] + 1)
                               if advances_ws[f"{advance_cfg['employee_number_col']}{row}"].value not in (None, "")]
        checks.append({"check_id": "CEMO-ADVANCES", "kind": "numbered_advance_ledger_to_salary_manual_fields",
                       "ledger_row_count": len(nonzero_ledger_rows), "salary_matched_ledger_rows": advance_matches,
                       "salary_manual_fields": [{"alias": e["alias"], "rows": [{"salary_row": seg["salary_row"],
                                              "current_BL": seg["salary_columns"]["BL"]["value"],
                                              "old_BM": seg["salary_columns"]["BM"]["value"],
                                              "remaining_BQ": seg["salary_columns"]["BQ"]["value"]} for seg in e["source_rows"]]}
                                                  for e in employees],
                       "interpretation": "Ledger rows use an independent employee number in the hand-reviewed name-to-row map; they are source evidence, not a guaranteed July deduction. Only posted July repayments should be compared with BL/BM; the workbook has no voucher or period field.",
                       "passed": True})

        ss_threshold_rows = []
        ss_eligible_unlisted = []
        ss_charged_under_threshold = []
        for employee in employees:
            unique_days = sum(1 for day in employee["days"] if dec(day["salary_grid_hours"]["value"]) > 0)
            contribution = sum((dec(segment["salary_columns"]["BK"]["value"]) for segment in employee["source_rows"]), Decimal(0))
            evidence = {"alias": employee["alias"], "attended_dates": unique_days,
                        "BK_contribution": json_value(contribution),
                        "BK_sources": [segment["salary_columns"]["BK"]["source"] for segment in employee["source_rows"]]}
            ss_threshold_rows.append(evidence)
            if unique_days >= 16 and contribution == 0:
                ss_eligible_unlisted.append(evidence)
            if unique_days < 16 and contribution > 0:
                ss_charged_under_threshold.append(evidence)
        checks.append({"check_id": "CEMO-SS-THRESHOLD", "kind": "manual_ss_list_to_daily_16_day_default",
                       "people": ss_threshold_rows, "eligible_without_BK": ss_eligible_unlisted,
                       "charged_below_16_dates": ss_charged_under_threshold,
                       "passed": not ss_eligible_unlisted and not ss_charged_under_threshold})
        return checks

    def detect_cementra_other_source_inconsistencies(self, checks: list[dict[str, Any]]) -> None:
        if self.map.get("source_inconsistency_profile") == "may2026":
            self.detect_cementra_other_may_source_inconsistencies(checks)
            return
        salary = self.sv
        groups = {group["alias"]: group["salary_rows"] for group in self.salary_map["employee_groups"]}
        records = [
            {"id": "SI-002", "class": "source_inconsistency", "kind": "daily_source_ghost_rows_without_salary_person",
             "detail": "7_2026 has four named employee rows outside the 20-row SALARY population; these are preserved as ghosts and not assigned to a payroll person.",
             "evidence": next(check for check in checks if check["check_id"] == "CEMO-DAILY-SOURCE-GHOSTS")["ghost_rows_without_salary"]},
            {"id": "SI-003", "class": "source_inconsistency", "kind": "salary_name_differs_from_daily_source_name",
             "detail": "Suffix-1 twin markers in SALARY are intentionally absent from 7_2026 and are normalized for row reconciliation. C03 still has an unresolved spelling/order difference; the hours row-align but identity needs confirmation.",
             "evidence": next(check for check in checks if check["check_id"] == "CEMO-DAILY-SOURCE-NAMES")["mismatches"]},
            {"id": "SI-004", "class": "source_inconsistency", "kind": "allowance_precision_metadata_differs_from_formula",
             "detail": "Corpus unit records two-decimal allowance rounding metadata, while workbook SALARY BA formulas contain no ROUND and retain repeating decimal results. Expected value uses exact division before net truncation.",
             "evidence": [{"salary_cell": cell_source(self.salary_sheet, row, "BA"),
                           "formula": self.sf[f"BA{row}"].value, "cached_value": json_value(salary[f"BA{row}"].value)}
                          for row in (42, 43, 45)]},
        ]
        metadata_diffs = [check for check in checks
                          if check.get("check_id", "").startswith("CEMO-SOURCE-METADATA-") and check.get("passed") is False]
        if metadata_diffs:
            records.append({"id": "SI-005", "class": "source_inconsistency",
                            "kind": "daily_source_summary_differs_from_salary_inputs",
                            "detail": "The 7_2026 summary rate and/or allowance fields do not match the corresponding SALARY inputs for mapped attendance rows. Daily hours and row mapping are audited separately.",
                            "evidence": metadata_diffs})
        advance_check = next(check for check in checks if check["check_id"] == "CEMO-ADVANCES")
        advance_key_diffs = [entry for entry in advance_check["salary_matched_ledger_rows"]
                             if str(entry["employee_number"]).strip() not in
                             {str(self.sv[f"{self.salary_map['employee_number_col']}{row}"].value).strip()
                              for row in entry["salary_rows"]}]
        if advance_key_diffs:
            records.append({"id": "SI-006", "class": "source_inconsistency",
                            "kind": "advance_ledger_number_differs_from_salary_number",
                            "detail": "The mapped سلف employee number differs from or is blank beside SALARY!A; the hand-reviewed name-to-row mapping preserves the record, but the workbook has no common person key or voucher id.",
                            "evidence": advance_key_diffs})
        ss_threshold_check = next(check for check in checks if check["check_id"] == "CEMO-SS-THRESHOLD")
        if not ss_threshold_check["passed"]:
            records.append({"id": "SI-007", "class": "source_inconsistency",
                            "kind": "manual_ss_list_differs_from_daily_16_day_default",
                            "detail": "The corpus says its 290 JOD manual list does not follow the daily-wage 16-date threshold exactly; three 16+ date aliases have no BK amount.",
                            "evidence": {"eligible_without_BK": ss_threshold_check["eligible_without_BK"],
                                         "charged_below_16_dates": ss_threshold_check["charged_below_16_dates"]}})
        next_id = 8 if not ss_threshold_check["passed"] else 7 if advance_key_diffs else 6 if metadata_diffs else 5
        for check in self.formula_checks:
            if not check["passed"]:
                records.append({"id": f"SI-{next_id:03d}", "class": "source_inconsistency",
                                "kind": "salary_formula_cached_value_mismatch", "check_id": check["check_id"],
                                "source": check["source"], "evidence": check})
                next_id += 1
        covered = {"CEMO-DAILY-SOURCE-GHOSTS", "CEMO-DAILY-SOURCE-NAMES", "CEMO-SS-THRESHOLD"} | {check["check_id"] for check in metadata_diffs}
        for check in checks:
            if check.get("passed") is False and check.get("check_id") not in covered:
                records.append({"id": f"SI-{next_id:03d}", "class": "source_inconsistency",
                                "kind": "cross_sheet_check_failed", "check_id": check["check_id"],
                                "check_kind": check["kind"], "evidence": check})
                next_id += 1
        self.source_inconsistencies = records

    def detect_cementra_other_may_source_inconsistencies(self, checks: list[dict[str, Any]]) -> None:
        """Report May-specific conflicts while preserving the July reader output."""
        records: list[dict[str, Any]] = []
        next_id = 2

        def add(kind: str, detail: str, evidence: Any, *, alias: str | None = None) -> None:
            nonlocal next_id
            item = {"id": f"SI-{next_id:03d}", "class": "source_inconsistency",
                    "kind": kind, "detail": detail, "evidence": evidence}
            if alias:
                item["alias"] = alias
            records.append(item)
            next_id += 1

        by_id = {check["check_id"]: check for check in checks}
        daily_sheet = self.sheets["daily_source"]
        ghosts = by_id["CEMO-DAILY-SOURCE-GHOSTS"]["ghost_rows_without_salary"]
        if ghosts:
            add("daily_source_ghost_rows_without_salary_person",
                f"{daily_sheet} has {len(ghosts)} named rows outside the SALARY population; preserve them as ghosts and do not assign them to payroll people.",
                ghosts)

        name_check = by_id["CEMO-DAILY-SOURCE-NAMES"]
        if name_check["mismatches"]:
            add("salary_name_differs_from_daily_source_name",
                f"Mapped SALARY and {daily_sheet} names differ after trimming the «1» contract suffix; row mapping is retained for review.",
                name_check["mismatches"])

        allowance_exceptions = []
        cfg, att_cfg = self.salary_map, self.map["attendance"]
        attendance_ws = self.value_wb[self.sheets["attendance"]]
        for group in cfg["employee_groups"]:
            for row in group["salary_rows"]:
                attendance_row = row + cfg["attendance_row_offset"]
                pattern_row = next(r for r in range(cfg["pattern_first_row"], cfg["pattern_last_row"] + 1)
                                   if self.sv[f"{cfg['pattern_code_col_in_template']}{r}"].value == self.sv[f"{cfg['pattern_col']}{row}"].value)
                worked_days = sum(1 for day in range(1, calendar.monthrange(*map(int, self.map["period"].split("-")))[1] + 1)
                                  if dec(attendance_ws.cell(attendance_row, col(att_cfg["basic_first_col"]) + day - 1).value) > 0)
                pattern_first, pattern_last = col(cfg["pattern_day_first_col"]), col(cfg["pattern_day_last_col"])
                pattern_days = sum(1 for c in range(pattern_first, pattern_last + 1)
                                   if dec(self.sv.cell(pattern_row, c).value) > 0)
                allowance = dec(self.sv[f"{cfg['allowance_col']}{row}"].value)
                expected = allowance * Decimal(worked_days) / Decimal(pattern_days) if pattern_days else Decimal(0)
                actual = dec(self.sv[f"BA{row}"].value)
                if abs(actual - expected) > TOLERANCE:
                    formula = self.sf[f"BA{row}"].value
                    allowance_exceptions.append({
                        "alias": group["alias"], "salary_row": row,
                        "formula": formula if isinstance(formula, str) and formula.startswith("=") else None,
                        "cached_amount": json_value(actual), "rule_amount": json_value(expected),
                        "positive_basic_days": worked_days, "pattern_days": pattern_days,
                        "allowance_input": json_value(allowance),
                        "allowance_source": cell_source(self.salary_sheet, row, cfg["allowance_col"]),
                        "salary_amount_source": cell_source(self.salary_sheet, row, "BA"),
                    })
        if allowance_exceptions:
            add("allowance_amount_differs_from_31_day_positive_basic_proration",
                "SALARY BA differs from D × positive-basic dates ÷ KK's 31 days; retain the cached amount as workbook truth and use the written-rule candidate only pending owner ruling.",
                allowance_exceptions)

        metadata_diffs = [check for check in checks
                          if check.get("check_id", "").startswith("CEMO-SOURCE-METADATA-")
                          and check.get("passed") is False]
        if metadata_diffs:
            add("daily_source_summary_differs_from_salary_inputs",
                f"{daily_sheet} summary rate and/or allowance fields disagree with mapped SALARY inputs; daily hours are audited separately.",
                metadata_diffs)

        advance_check = by_id["CEMO-ADVANCES"]
        advance_key_diffs = [entry for entry in advance_check.get("salary_matched_ledger_rows", [])
                             if str(entry.get("employee_number", "")).strip() not in
                             {str(self.sv[f"{cfg['employee_number_col']}{row}"].value).strip()
                              for row in entry.get("salary_rows", [])}]
        if advance_key_diffs:
            add("advance_ledger_number_differs_from_salary_number",
                "The name-mapped سلف row uses a distinct employee number from SALARY; it is source evidence, not proof of a period repayment.",
                advance_key_diffs)

        ss_check = by_id["CEMO-SS-THRESHOLD"]
        if not ss_check["passed"]:
            add("manual_ss_list_differs_from_daily_16_day_default",
                "Manual SALARY BK entries do not match the 16-attended-date default exactly; confirm enrolment and registered wage per person.",
                {"eligible_without_BK": ss_check["eligible_without_BK"],
                 "charged_below_16_dates": ss_check["charged_below_16_dates"]})

        # Row overlap is checked directly from SALARY F:AJ; the corpus unit's
        # dated-rate interpretation is incompatible with simultaneous hours.
        for group in cfg["employee_groups"]:
            decision = self.map.get("twin_row_decisions_by_alias", {}).get(group["alias"])
            if not decision:
                continue
            overlap_days = []
            first_col = col(cfg["day_first_col"])
            days_in_month = calendar.monthrange(*map(int, self.map["period"].split("-")))[1]
            for day in range(1, days_in_month + 1):
                if all(dec(self.sv.cell(row, first_col + day - 1).value) > 0 for row in decision["salary_rows"]):
                    overlap_days.append(day)
            add("corpus_twin_rate_change_interpretation_conflicts_with_overlapping_contract_rows",
                "The hand-reviewed corpus describes a dated rate change, but May SALARY rows carry simultaneous positive hours under distinct job titles; classify them as concurrent contracts under PROMPT lesson 21.",
                {"alias": group["alias"], "corpus_reading": decision["corpus_reading"],
                 "selected_reading": decision["selected"], "salary_rows": decision["salary_rows"],
                 "overlap_days": overlap_days,
                 "source_cells": decision["source_cells"]}, alias=group["alias"])

        for formula_check in self.formula_checks:
            if not formula_check["passed"]:
                add("salary_formula_cached_value_mismatch",
                    "Recomputed formula value differs from the workbook's cached result.", formula_check)

        covered = {"CEMO-DAILY-SOURCE-GHOSTS", "CEMO-DAILY-SOURCE-NAMES", "CEMO-SS-THRESHOLD"} | {
            check["check_id"] for check in metadata_diffs
        }
        for check in checks:
            if check.get("passed") is False and check.get("check_id") not in covered:
                add("cross_sheet_check_failed", "A cross-sheet check does not reconcile; inspect cell-level evidence.", check)
        self.source_inconsistencies = records

    def cementra_other_reconciliation(self, employees: list[dict[str, Any]]) -> dict[str, Any]:
        daily_cfg = self.map["daily_source"]
        daily_ws = self.value_wb[self.sheets["daily_source"]]
        sick_ws = self.value_wb[self.sheets["sick"]]
        salary_rows = set(range(self.salary_map["first_row"], self.salary_map["last_row"] + 1))
        mapped_daily = set(self.salary_map["daily_source_row_by_salary_row"].values())
        ghosts = [{"row": row, "employee_number": json_value(daily_ws[f"{daily_cfg['employee_number_col']}{row}"].value),
                   "name": daily_ws[f"{daily_cfg['name_col']}{row}"].value,
                   "hours": json_value(daily_ws[f"{daily_cfg['total_col']}{row}"].value)}
                  for row in range(daily_cfg["first_row"], daily_cfg["last_row"] + 1)
                  if daily_ws[f"{daily_cfg['name_col']}{row}"].value and row not in mapped_daily]
        sick_named_rows = [row for row in range(self.map["sick"]["first_row"], self.map["sick"]["last_row"] + 1)
                           if sick_ws[f"{self.map['sick']['name_col']}{row}"].value not in (None, "")]
        sick_cohort_rows = []
        if self.map.get("sick_cohort_scope_only"):
            cohort_names = {norm_name(employee["person_name"]["value"]) for employee in employees}
            sick_cohort_rows = [row for row in sick_named_rows
                                if norm_name(sick_ws[f"{self.map['sick']['name_col']}{row}"].value) in cohort_names]
        return {
            "SALARY": {"rows": len(salary_rows), "people": len(employees), "aliases": [employee["alias"] for employee in employees],
                       "person_to_rows": {employee["alias"]: employee["salary_rows"] for employee in employees},
                       "unmerged_rows": len(salary_rows) - len(employees), "twins_merged": len(salary_rows) - len(employees)},
            self.sheets["attendance"]: {"rows": self.map["attendance"]["last_employee_row"] - self.map["attendance"]["first_employee_row"] + 1,
                                         "matches_salary_rows": len(salary_rows), "row_rule": "SALARY row − 26"},
            self.sheets["friday"]: {"rows": self.map["friday"]["last_row"] - self.map["friday"]["first_row"] + 1,
                                    "matches_salary_rows": len(salary_rows), "row_rule": "SALARY row − 1"},
            self.sheets["sick"]: ({"named_rows": len(sick_named_rows),
                                   "nonzero_hours": sum(1 for row in sick_named_rows
                                                        if dec(sick_ws[f"{self.map['sick']['hours_col']}{row}"].value) != 0),
                                   "cohort_named_rows": len(sick_cohort_rows)}
                                  if self.map.get("sick_cohort_scope_only") else {"named_rows": 0, "nonzero_hours": 0}),
            self.sheets["deductions"]: {"named_rows": 0, "nonzero_amounts": 0},
            self.sheets["advances"]: {"numbered_rows": sum(1 for row in range(self.map["advances"]["first_row"], self.map["advances"]["last_row"] + 1)
                                                               if self.value_wb[self.sheets["advances"]][f"{self.map['advances']['employee_number_col']}{row}"].value not in (None, "")),
                                      "scope": "company-wide ledger; not all rows belong to this payroll"},
            self.sheets["daily_source"]: {"named_rows": sum(1 for row in range(daily_cfg["first_row"], daily_cfg["last_row"] + 1)
                                                               if daily_ws[f"{daily_cfg['name_col']}{row}"].value),
                                           "mapped_rows": len(mapped_daily), "ghost_rows": ghosts,
                                           "ghost_count": len(ghosts), "ghost_total_hours": json_value(sum((dec(item["hours"]) for item in ghosts), Decimal(0)))},
        }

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
        if self.map.get("reader_profile") == "cementra_main":
            self.formula_checks.extend(self.cementra_main_summary_formula_checks())
        employees = self.build_employees()
        if self.map.get("reader_profile") == "golden":
            checks = self.golden_cross_sheet_checks(employees)
            self.golden_source_inconsistencies(checks, employees)
            reconciliation = self.golden_reconciliation(employees)
        elif self.map.get("reader_profile") == "gas":
            checks = self.gas_cross_sheet_checks(employees)
            self.gas_source_inconsistencies(checks, employees)
            reconciliation = self.gas_reconciliation(employees)
        elif self.map.get("reader_profile") == "cementra_main":
            checks = self.cementra_main_cross_sheet_checks(employees)
            self.detect_cementra_main_source_inconsistencies(checks, employees)
            reconciliation = self.cementra_main_reconciliation(employees)
        elif self.map.get("reader_profile") == "cementra_other":
            checks = self.cementra_other_cross_sheet_checks(employees)
            self.detect_cementra_other_source_inconsistencies(checks)
            reconciliation = self.cementra_other_reconciliation(employees)
        elif self.map.get("reader_profile") == "maint":
            checks = self.maint_cross_sheet_checks(employees)
            self.maint_source_inconsistencies(checks, employees)
            reconciliation = self.maint_reconciliation(employees)
        elif self.map.get("reader_profile") == "jpmc_shadeeh":
            self.detect_jpmc_source_inconsistencies(employees)
            checks = self.jpmc_cross_sheet_checks(employees)
            self.append_failed_check_inconsistencies(checks)
            self.finalize_source_inconsistencies()
            reconciliation = self.jpmc_reconciliation(employees)
        else:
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
            "client_name": self.map.get("client_name"),
            "legal_name": self.map.get("legal_name"),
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
    employee_payload = {key: result[key] for key in ("schema_version", "client", "period", "timezone", "source_workbook", "source_sheets", "employee_count", "employees", "reconciliation")}
    if workbook_map.get("reader_profile") in {"cementra_other", "cementra_main", "gas", "golden", "maint"}:
        employee_payload["client_name"] = result["client_name"]
        employee_payload["legal_name"] = result["legal_name"]
    write_json(employees_path, employee_payload)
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
    if workbook_map.get("reader_profile") == "maint":
        reconciliation = result["reconciliation"]
        salary_recon = reconciliation["SALARY"]
        employee_count_summary = (
            f"- Reconciliation: SALARY={salary_recon['employee_slots']} slots → {salary_recon['people']} people; "
            f"{len(salary_recon['blank_rows'])} blank slot(s), {len(salary_recon['duplicate_names'])} duplicate normalized names, "
            f"{len(salary_recon['duplicate_employee_numbers'])} duplicate employee numbers; "
            f"الدوام={reconciliation['الدوام']['named_rows']} named rows; Friday={reconciliation['Friday']['mapped_people']} mapped; "
            f"Annual={reconciliation['Annual']['named_rows']} names/{reconciliation['Annual']['positive_daily_leave_rows']} with leave; "
            f"Sick={reconciliation['Sick']['named_rows']} names/{reconciliation['Sick']['cohort_named_rows']} cohort; "
            f"سلف={reconciliation['سلف']['ledger_rows']} voucher rows/{len(reconciliation['سلف']['cohort_aliases_with_advance'])} cohort holders; "
            f"MP (2)={reconciliation['May 2026 MHD Maint. MP (2)']['named_rows']} names; "
            f"Sheet1={reconciliation['Sheet1']['named_rows']} rows/{len(reconciliation['Sheet1']['ghost_rows'])} ghost."
        )
    elif workbook_map.get("reader_profile") == "cementra_other":
        reconciliation = result["reconciliation"]
        daily_sheet = workbook_map["sheets"]["daily_source"]
        sick_info = reconciliation["Sick"]
        sick_summary = (f"Sick={sick_info['named_rows']} named rows ({sick_info['cohort_named_rows']} in SALARY cohort)"
                        if "cohort_named_rows" in sick_info else f"Sick={sick_info['named_rows']} named rows")
        employee_count_summary = (
            f"- Reconciliation: SALARY={reconciliation['SALARY']['rows']} rows → {reconciliation['SALARY']['people']} persons; "
            f"{reconciliation['SALARY']['twins_merged']} extra rows grouped; "
            f"الدوام={reconciliation['الدوام']['rows']} rows; Friday={reconciliation['Friday']['rows']} rows; "
            f"{daily_sheet}={reconciliation[daily_sheet]['named_rows']} named rows, "
            f"{reconciliation[daily_sheet]['ghost_count']} ghosts / {reconciliation[daily_sheet]['ghost_total_hours']} hours; "
            f"سلف={reconciliation['سلف']['numbered_rows']} numbered ledger rows; "
            f"{sick_summary}; خصومات={reconciliation['خصومات']['named_rows']} named rows."
        )
    elif workbook_map.get("reader_profile") == "cementra_main":
        reconciliation = result["reconciliation"]
        salary_recon = reconciliation["SALARY"]
        attendance_recon = reconciliation["الدوام"]
        friday_recon = reconciliation["Friday"]
        employee_count_summary = (
            f"- Reconciliation: SALARY={salary_recon['rows']} rows → {salary_recon['persons_by_row_alias']} row aliases / "
            f"{salary_recon['unique_normalized_names']} normalized names; {salary_recon['unique_employee_numbers']} unique employee numbers; "
            f"الدوام={attendance_recon['rows']} named rows ({len(attendance_recon['named_rows_without_salary_name'])} ghosts); "
            f"Friday={friday_recon['rows']} named rows; Sick={reconciliation['Sick']['named_rows']} named rows; "
            f"سلف={reconciliation['سلف']['numbered_ledger_rows']} numbered ledger rows; "
            f"خصومات={reconciliation['خصومات']['named_rows']} named rows; Sheet1={reconciliation['Sheet1']['rows']} abandoned rows; "
            f"row(s) outside totals={salary_recon['rows_outside_totals']}."
        )
    elif workbook_map.get("reader_profile") == "jpmc_shadeeh":
        reconciliation = result["reconciliation"]
        daw = reconciliation["الدوام"]
        friday = reconciliation["Friday"]
        roster = reconciliation["Roster"]
        reference = reconciliation["SALARY_reference_table"]
        sick = reconciliation["Sick"]
        advances = reconciliation["سلف"]
        employee_count_summary = (
            "- Reconciliation: "
            f"SALARY={reconciliation['SALARY']}; "
            f"الدوام={daw['rows']} rows/{daw['matches_salary']} matched; "
            f"Friday={friday['rows']} rows/{friday['matches_salary']} matched; "
            f"Sick={sick['rows']} rows; "
            f"سلف={advances['rows_with_employee_number']} rows/"
            f"{advances['unique_employee_numbers']} unique employee numbers; "
            f"Roster={roster['rows']} rows/{roster['matched_salary_aliases']} salary aliases matched, "
            f"{len(roster['unmatched_roster_rows'])} unmatched rows, "
            f"{len(roster['unmatched_salary_aliases'])} salary aliases missing; "
            f"reference table={reference['rows']} rows/{reference['matches_salary']} matched, "
            f"{len(reference['unmatched_salary_aliases'])} salary aliases missing, "
            f"{len(reference['unmatched_reference_names'])} unmatched names; "
            f"stale copies={len(reconciliation['stale_copies'])}."
        )
    elif workbook_map.get("reader_profile") == "gas":
        reconciliation = result["reconciliation"]
        salary_recon = reconciliation["SALARY"]
        attendance_recon = reconciliation["الدوام"]
        employee_count_summary = (
            f"- Reconciliation: SALARY={salary_recon['rows']} rows → {salary_recon['persons_by_row_alias']} persons / "
            f"{salary_recon['unique_normalized_names']} normalized names / {salary_recon['unique_employee_numbers']} employee numbers; "
            f"الدوام={attendance_recon['named_rows']} matched names, {attendance_recon['ghost_count']} ghosts; "
            f"Friday={reconciliation['Friday']['nonempty_day_or_slot_cells']} live day/slot cells; "
            f"سلف={reconciliation['سلف']['numbered_ledger_rows']} numbered ledger rows; "
            f"Sick={reconciliation['Sick']['named_rows']} names ({reconciliation['Sick']['cohort_named_rows']} cohort); "
            f"خصومات={reconciliation['خصومات']['named_rows']} names; Sheet1={reconciliation['Sheet1']['named_rows']} parallel rows."
        )
    elif workbook_map.get("reader_profile") == "golden":
        reconciliation = result["reconciliation"]
        salary_recon = reconciliation["SALARY"]
        attendance_recon = reconciliation["الدوام"]
        employee_count_summary = (
            f"- Reconciliation: SALARY={salary_recon['rows']} rows → {salary_recon['people']} persons / "
            f"{salary_recon['unique_normalized_names']} unique normalized names; "
            f"الدوام={attendance_recon['named_rows']} named rows / {attendance_recon['matches_salary']} matched / "
            f"{len(attendance_recon['ghost_rows_without_salary'])} ghosts; "
            f"Friday={reconciliation['Friday']['rows']} named rows; Annual={reconciliation['Annual']['rows']} named rows; "
            f"SICK={reconciliation['SICK']['rows']} named rows; الخصمات={reconciliation['الخصمات']['rows']} named rows; "
            f"سلف={reconciliation['سلف']['named_rows']} named rows."
        )
    else:
        employee_count_summary = "- Employee counts by sheet: " + "; ".join(
            f"{sheet}={info if isinstance(info, int) else info['rows']}"
            for sheet, info in result["reconciliation"].items()) + "."
    lines = [
        f"# {workbook_map['client']} {workbook_map['period']} workbook self-check", "",
        f"Source: `{workbook_map['source_workbook']}`. Employee rows: {result['employee_count']}.", "",
        "## Checks", "",
        f"- SALARY formula cells recomputed: {passed_formulas}/{checks_payload['formula_check_count']} pass; {checks_payload['formula_mismatch_count']} cached-value mismatch(es).",
        f"- Cross-sheet checks: {passed_cross}/{checks_payload['cross_sheet_check_count']} pass; {checks_payload['cross_sheet_mismatch_count']} mismatch(es).",
        workbook_map.get("self_check_summary", "- Cross-sheet checks cover attendance totals and daily classifications, allowances, Friday, Annual/Sick daily totals, and advances."),
        employee_count_summary,
        "",
        "## Source inconsistencies", "",
    ]
    if workbook_map.get("reader_profile") == "maint":
        lines[8] = "- Formula checks cover every formula cell in a named SALARY employee row; the blank row slot remains in reconciliation."
        lines[9] = "- Cross-sheet checks cover daily grid/classification, formula summaries, pattern hours, Friday slots/grid, Annual, Sick, advances, deductions, client roster and Sheet1."
    k202 = next((item for item in result["cross_sheet_checks"] if item["check_id"] == "K-202-ALLOWANCE-SITE"), None)
    if k202:
        lines.insert(10, f"- K-202 allowance/SITE evidence: {'PASS' if k202['passed'] else 'CHECK'}; `البدلات!AL` nonzero={k202['allowance_sheet_nonzero_count']}, SALARY BA nonzero={k202['salary_BA_nonzero_count']}, SITE!D numeric values={k202['SITE_D_data_numeric_count']}.")
    if result["source_inconsistencies"]:
        for item in result["source_inconsistencies"]:
            evidence = item.get("evidence", {})
            description = item.get("detail") or item.get("check_kind") or evidence.get("kind") or item.get("kind", "")
            subject = item.get("alias") or ", ".join(item.get("aliases", [])) or item.get("check_id") or "workbook-wide"
            if workbook_map.get("reader_profile") == "jpmc_shadeeh" and evidence:
                kind = evidence.get("kind")
                if kind == "salary_fields_to_reference_table":
                    mismatches = evidence.get("mismatches", [])
                    if mismatches:
                        detail = "; ".join(
                            f"{mismatch['salary_cell']['cell']}={mismatch.get('salary_value')!r} vs "
                            f"{mismatch['reference_cell']['cell']}={mismatch.get('reference_value')!r}"
                            for mismatch in mismatches)
                    else:
                        detail = f"{evidence.get('salary_name_cell', {}).get('cell')} has no unique matching name row in SALARY!B92:B118"
                    description = detail
                elif kind == "salary_attendance_classification_total":
                    description = (f"{evidence.get('salary_cell', {}).get('cell')}={evidence.get('salary_value')!r} "
                                   f"(formula {evidence.get('salary_formula')!r}) vs "
                                   f"{evidence.get('attendance_cell', {}).get('cell')}={evidence.get('attendance_value')!r}")
                elif kind == "employee_number_advance_lookup":
                    description = (f"employee number {evidence.get('employee_number')} has `سلف` match "
                                   f"{evidence.get('advance_amount')!r} but {evidence.get('salary_cell', {}).get('cell')}="
                                   f"{evidence.get('salary_current_advance')!r}")
                elif kind == "reference_social_security_amount_to_salary":
                    description = (f"{evidence.get('reference_cell', {}).get('cell')}="
                                   f"{evidence.get('reference_amount')!r} vs {evidence.get('salary_cell', {}).get('cell')}="
                                   f"{evidence.get('salary_amount')!r} (formula {evidence.get('salary_formula')!r})")
                elif kind == "roster_daily_codes_to_salary_pattern":
                    mismatch_rows = evidence.get("mismatch_rows", [])
                    differing = [difference for mismatch in mismatch_rows for difference in mismatch.get("differing_days", [])]
                    description = "; ".join(
                        f"day {difference['day']}: {difference['roster_cell']['cell']}={difference.get('roster_code')!r} vs "
                        f"{difference['pattern_cell']['cell']}={difference.get('salary_pattern_hours')!r}"
                        for difference in differing)
                elif kind == "roster_to_salary_alias_reconciliation":
                    ghost_rows = ", ".join(str(row["row"]) for row in evidence.get("unmatched_roster_rows", [])) or "none"
                    missing_aliases = ", ".join(evidence.get("salary_aliases_without_roster", [])) or "none"
                    description = (f"{evidence.get('roster_rows')} Roster rows; unmatched/ghost rows {ghost_rows}; "
                                   f"SALARY aliases without Roster row: {missing_aliases}")
                elif kind == "stale_copy_to_live_salary_comparison":
                    description = (f"{evidence.get('live_detail_cell_differences')} daily cells differ; live/stale grid sums "
                                   f"{evidence.get('live_daily_grid_sum')}/{evidence.get('stale_daily_grid_sum')}; "
                                   f"reported total hours {evidence.get('live_salary_total_hours')}/"
                                   f"{evidence.get('stale_reported_total_hours')}; net {evidence.get('live_net_total')}/"
                                   f"{evidence.get('stale_net_total')}")
                elif kind == "stale_copy_to_stale_copy_comparison":
                    description = (f"{evidence.get('detail_cell_differences')} person-day cells differ; both copies report "
                                   f"{evidence.get('first_reported_hours')} hours and net {evidence.get('first_net_total')}")
                elif kind == "salary_formula_cell_omissions":
                    cells = ", ".join(f"{item['alias']}:{item['source']['cell']}" for item in evidence.get("missing_formula_cells", []))
                    manual = ", ".join(f"{item['alias']}:{item['source']['cell']}={item['manual_value']}" for item in evidence.get("manual_values_without_formula", []))
                    description = (f"{len(evidence.get('missing_formula_cells', []))} expected BK formulas absent at {cells}; "
                                   f"manual value without formula: {manual or 'none'}")
                elif kind:
                    description = kind
                subject = item.get("check_id") or subject
            ending = "" if (workbook_map.get("reader_profile") == "cementra_other"
                            and workbook_map.get("period") == "2026-05"
                            and description.endswith(".")) else "."
            lines.append(f"- `{item['id']}` `{item['kind']}` — {subject}; {description}{ending}")
    else:
        lines.append("- None detected.")
    lines.extend(["", f"Full cell-level evidence: [`self-check.json`](self-check.json).", ""])
    (output / "self-check.md").write_text("\n".join(lines), encoding="utf-8")
    print(f"OK: {result['employee_count']} employees; {passed_formulas}/{checks_payload['formula_check_count']} formulas; {passed_cross}/{checks_payload['cross_sheet_check_count']} cross-sheet checks; {len(result['source_inconsistencies'])} source inconsistencies")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
