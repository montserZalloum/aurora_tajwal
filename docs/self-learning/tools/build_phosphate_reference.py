#!/usr/bin/env python3
"""Build a provenance-rich July 2026 Phosphate reference and formula audit.

This reads the client salary workbook and its July punch export. It never reads
application implementation code and never exports IBAN, SWIFT, national IDs,
phone numbers, or badge numbers.

Run with the QA venv:
  /Users/montaser/projects/corex-customers/tajwal-qa-work/venv-phos/bin/python \
    docs/self-learning/tools/build_phosphate_reference.py
"""
from __future__ import annotations

import collections
import datetime as dt
import importlib.util
import json
import math
import re
import sys
from decimal import Decimal, ROUND_DOWN, ROUND_HALF_UP
from pathlib import Path
from typing import Any

import openpyxl
from openpyxl.utils import get_column_letter


ROOT = Path(__file__).resolve().parents[3]
SOURCE_DIR = ROOT / "docs/files-sent-from-them"
SALARY_PATH = SOURCE_DIR / "Phosphate_Salary_7_2026.xlsx"
TRANSACTION_PATH = SOURCE_DIR / "Transaction_July_2026.xlsx"
PH_VERIFIER = ROOT / "verification-scripts/07/phosphate/Phosphate_Salary_7_2026.py"
TX_VERIFIER = ROOT / "verification-scripts/07/transaction-fingerprint/Transaction_July_2026.py"
PH_REPORT = ROOT / "verification-scripts/07/phosphate/Phosphate_Salary_7_2026 — تقرير التحقق.txt"
REF_DIR = ROOT / "docs/self-learning/cohorts/phosphate-2026-07/reference"
RUN_CALC_DIR = ROOT / "qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01/calc"
EMPLOYEES_OUT = REF_DIR / "employees.json"
RULES_OUT = REF_DIR / "rules.json"
REPORT_OUT = REF_DIR / "verification-report.md"
CHECKS_OUT = REF_DIR / "verification-checks.json"
ALIAS_OUT = RUN_CALC_DIR / "alias-map.json"
COHORT_OUT = RUN_CALC_DIR / "ui-cohort.json"

SALARY_FIRST = 27
SALARY_LAST = 66
PATTERN_FIRST = 4
PATTERN_LAST = 25
TOLERANCE = Decimal("0.000000001")
FOUR_DP = Decimal("0.0001")


def load_module(name: str, path: Path):
    spec = importlib.util.spec_from_file_location(name, path)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"Cannot load verified parser: {path}")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


PH = load_module("phosphate_verified_workbook_rules", PH_VERIFIER)
TX = load_module("phosphate_verified_transaction_rules", TX_VERIFIER)


def dec(value: Any) -> Decimal:
    if value is None or value == "":
        return Decimal(0)
    if isinstance(value, bool):
        return Decimal(1 if value else 0)
    if isinstance(value, Decimal):
        return value
    if isinstance(value, (int, float)):
        return Decimal(str(value))
    try:
        return Decimal(str(value).strip())
    except Exception as exc:
        raise ValueError(f"Expected a number, got {value!r}") from exc


def d4(value: Decimal | int | float | None) -> str | None:
    if value is None:
        return None
    return format(dec(value).quantize(FOUR_DP, rounding=ROUND_HALF_UP), ".4f")


def json_value(value: Any) -> Any:
    if isinstance(value, Decimal):
        return d4(value)
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return d4(dec(value))
    if isinstance(value, (dt.date, dt.datetime)):
        return value.isoformat()
    return value


def source(sheet: str, column: str | int, row: int) -> dict[str, Any]:
    return {"sheet": sheet, "column": get_column_letter(column) if isinstance(column, int) else column, "row": row}


def cell_value(ws, row: int, col: int, *, cached=False):
    return ws.cell(row, col).value


def cell_record(value: Any, where: dict[str, Any], flag: str = "reference", formula: str | None = None,
                source_cells: list[dict[str, Any]] | None = None) -> dict[str, Any]:
    rec = {"value": json_value(value), "source": where, "flag": flag}
    if formula:
        rec["formula"] = formula
    if source_cells:
        rec["source_cells"] = source_cells
    return rec


def normalize_formula_ref(formula: str, row: int, col: int) -> bool:
    """Check common formula shapes without replacing or trusting cached results."""
    r = str(row)
    patterns: dict[int, set[str]] = {
        PH.C_TOTAL: {f"=SUM(F{r}:AJ{r})"},
        PH.C_REQ: {f'=IF(NOT(ISBLANK(E{r})),VLOOKUP(E{r},E$4:AK$25,33,0),"0")'},
        PH.C_BASIC: {f"=الدوام!BP{row-25}"},
        PH.C_OT: {f"=الدوام!CW{row-25}"},
        PH.C_EID: {f"=الدوام!FK{row-25}"},
        PH.C_FRI: {f"=Friday!AU{row-1}"},
        PH.C_REST: {f"=الدوام!ED{row-25}"},
        PH.C_CONT: {f"=AM{r}+AN{r}+AQ{r}+AO{r}=AK{r}"},
        PH.C_BASEPAY: {
            f'=IF(AU{r}="شهري",(((C{r})/(8*$A$3))*(AM{r}+AP{r})),IF(AU{r}="يوميات",((C{r}/AL{r})*AM{r}),AM{r}*(C{r}/AL{r})))'
        },
        PH.C_OTPAY: {
            f'=IF(AU{r}="شهري",(AN{r})*(C{r}/(8*$A$3))*1.25,IF(AU{r}="شفتات",(AN{r})*(C{r}/(8*$A$3))*1.25,AN{r}))',
            f'=IF(AU{r}="شهري",(AN{r})*(C{r}/(8*$A$3))*1.25,IF(AU{r}="شفتات",(AN{r})*(C{r}/(8*$A$3))*1.25,AN{r}*1.5))',
        },
        PH.C_PHPAY: {f"=(AO{r})*(C{r}/(8*$A$3)*1.5)"},
        PH.C_RESTPAY: {
            f'=IF(AU{r}="شهري",(AQ{r})*(C{r}/(8*$A$3)*1.5),IF(AU{r}="شفتات",(AQ{r})*(C{r}/(8*$A$3)*1.25),AQ{r}))',
            f'=IF(AU{r}="شهري",(AQ{r})*(C{r}/(8*$A$3)*1.5),IF(AU{r}="شفتات",(AQ{r})*(C{r}/(8*$A$3)*1.25),AQ{r}*1.5))',
        },
        PH.C_OTSUM: {f"=AW{r}+AY{r}+AX{r}"},
        PH.C_ALLOWP: {f"=البدلات!AL{row-1}"},
        PH.C_ALLOWSUM: {f"=SUM(BA{r}:BB{r})"},
        PH.C_SICKH: {f"=Sick!AI{row-25}"},
        PH.C_SICKPAY: {f"=BE{r}/(240)*C{r}"},
        PH.C_ANNH: {f"=Annual!AL{row-25}"},
        PH.C_ANNPAY: {f"=BG{r}/(240)*C{r}"},
        PH.C_GROSS: {f"=IFERROR(AV{r}+AZ{r}+BC{r}+BD{r}+BF{r}+BH{r},0)"},
        PH.C_SSC: {f"=IF(COUNT(F{r}:AI{r})>=8,(C{r}*7.5%),0)"},
        PH.C_ADV: {f"=السلف!Z{row-24}"},
        PH.C_DEDSUM: {f"=BL{r}+BK{r}+BJ{r}+BM{r}"},
        PH.C_NET: {f"=BI{r}-BN{r}"},
        PH.C_ADVREM: {f"=السلف!AG{row-24}"},
        PH.C_NETBANK: {f"=TRUNC(BO{r},2)"},
        PH.C_NAME2: {f"=B{r}"},
        PH.C_SYS: {f"=AU{r}"},
        PH.C_ATTDAYS: {f"=COUNT(F{r}:AJ{r})"},
    }
    if col == PH.C_ALLOWPERS:
        return formula in {"=50+90"} if row in (45, 58) else False
    return formula in patterns.get(col, set())


class FormulaAudit:
    def __init__(self, formula_wb, value_wb):
        self.formula_wb = formula_wb
        self.value_wb = value_wb
        self.sal_f = formula_wb["SALARY"]
        self.sal_v = value_wb["SALARY"]
        self.memo: dict[tuple[int, int], Any] = {}
        self.checks: list[dict[str, Any]] = []

    def raw_salary(self, row: int, col: int) -> Any:
        v = self.sal_v.cell(row, col).value
        if isinstance(v, str) and v.startswith("#"):
            return v
        return v

    def external_cached(self, formula: str) -> Any:
        m = re.fullmatch(r"=([^!]+)!\$?([A-Z]{1,3})\$?(\d+)", formula)
        if m:
            sheet, col, row = m.group(1), m.group(2), int(m.group(3))
            value = self.value_wb[sheet][f"{col}{row}"].value
            # Excel direct reference to a blank cell evaluates to numeric zero.
            return Decimal(0) if value is None else value
        m = re.fullmatch(r"=\$?([A-Z]{1,3})\$?(\d+)", formula)
        if m:
            col, row = m.group(1), int(m.group(2))
            return self.value_wb["SALARY"][f"{col}{row}"].value
        raise ValueError(f"Unsupported direct reference formula: {formula}")

    def pattern_required(self, code: Any) -> Decimal:
        ws = self.formula_wb["SALARY"]
        matches = [r for r in range(PATTERN_FIRST, PATTERN_LAST + 1) if ws.cell(r, PH.C_TYPE).value == code]
        if not matches:
            return Decimal(0)
        row = matches[0]
        f = ws.cell(row, PH.C_TOTAL).value
        if not isinstance(f, str) or f != f"=SUM(F{row}:AJ{row})":
            raise ValueError(f"Unexpected pattern-required formula SALARY!AK{row}: {f!r}")
        return sum((dec(self.value_wb["SALARY"].cell(row, c).value) for c in range(6, 37)), Decimal(0))

    def eval_salary(self, row: int, col: int) -> Any:
        key = (row, col)
        if key in self.memo:
            return self.memo[key]
        f = self.sal_f.cell(row, col).value
        if not (isinstance(f, str) and f.startswith("=")):
            result = self.raw_salary(row, col)
            self.memo[key] = result
            return result
        if not normalize_formula_ref(f, row, col):
            raise ValueError(f"Unrecognized formula shape SALARY!{get_column_letter(col)}{row}: {f}")

        n = lambda c: dec(self.eval_salary(row, c))
        sys_type = str(self.eval_salary(row, PH.C_DTYPE) or "")
        salary = n(PH.C_SALARY)
        days = dec(self.value_wb["SALARY"].cell(3, 1).value)
        if col == PH.C_TOTAL:
            result = sum((dec(self.raw_salary(row, c)) for c in range(6, 37)), Decimal(0))
        elif col == PH.C_REQ:
            result = self.pattern_required(self.eval_salary(row, PH.C_TYPE))
        elif col in (PH.C_BASIC, PH.C_OT, PH.C_EID, PH.C_FRI, PH.C_REST, PH.C_SICKH, PH.C_ANNH,
                     PH.C_ALLOWP, PH.C_ADV, PH.C_ADVREM):
            result = self.external_cached(f)
        elif col == PH.C_CONT:
            result = n(PH.C_BASIC) + n(PH.C_OT) + n(PH.C_REST) + n(PH.C_EID) == n(PH.C_TOTAL)
        elif col == PH.C_BASEPAY:
            basic, friday = n(PH.C_BASIC), n(PH.C_FRI)
            required = n(PH.C_REQ)
            if sys_type == "شهري":
                result = salary / (Decimal(8) * days) * (basic + friday)
            else:
                result = (salary / required * basic) if required else Decimal(0)
        elif col == PH.C_OTPAY:
            overtime = n(PH.C_OT)
            if sys_type in ("شهري", "شفتات"):
                result = overtime * (salary / (Decimal(8) * days)) * Decimal("1.25")
            else:
                result = overtime * (Decimal("1.5") if "AN" in f and f.endswith("*1.5))") else Decimal(1))
        elif col == PH.C_PHPAY:
            result = n(PH.C_EID) * (salary / (Decimal(8) * days) * Decimal("1.5"))
        elif col == PH.C_RESTPAY:
            rest = n(PH.C_REST)
            if sys_type == "شهري":
                result = rest * (salary / (Decimal(8) * days) * Decimal("1.5"))
            elif sys_type == "شفتات":
                result = rest * (salary / (Decimal(8) * days) * Decimal("1.25"))
            else:
                multiplier = Decimal("1.5") if f.endswith("AQ" + str(row) + "*1.5))") else Decimal(1)
                result = rest * multiplier
        elif col == PH.C_OTSUM:
            result = n(PH.C_OTPAY) + n(PH.C_RESTPAY) + n(PH.C_PHPAY)
        elif col == PH.C_ALLOWPERS:
            result = Decimal(140)
        elif col == PH.C_ALLOWSUM:
            result = dec(n(PH.C_ALLOWP)) + n(PH.C_ALLOWPERS)
        elif col == PH.C_SICKPAY:
            result = n(PH.C_SICKH) / Decimal(240) * salary
        elif col == PH.C_ANNPAY:
            result = n(PH.C_ANNH) / Decimal(240) * salary
        elif col == PH.C_GROSS:
            result = (n(PH.C_BASEPAY) + n(PH.C_OTSUM) + n(PH.C_ALLOWSUM) + n(PH.C_DIFF)
                      + n(PH.C_SICKPAY) + n(PH.C_ANNPAY))
        elif col == PH.C_SSC:
            count = sum(1 for c in range(6, 36) if isinstance(self.raw_salary(row, c), (int, float))
                        and not isinstance(self.raw_salary(row, c), bool))
            result = salary * Decimal("0.075") if count >= 8 else Decimal(0)
        elif col == PH.C_DEDSUM:
            result = n(PH.C_ADVOLD) + n(PH.C_ADV) + n(PH.C_SSC) + n(PH.C_DED)
        elif col == PH.C_NET:
            result = n(PH.C_GROSS) - n(PH.C_DEDSUM)
        elif col == PH.C_NETBANK:
            # Match the verified client's TRUNC implementation: protect an exact
            # cent boundary from binary residue before truncating toward zero.
            cents = (n(PH.C_NET) * 100).quantize(Decimal("0.000001"), rounding=ROUND_HALF_UP)
            result = cents.to_integral_value(rounding=ROUND_DOWN) / Decimal(100)
        elif col == PH.C_NAME2:
            result = self.eval_salary(row, PH.C_NAME)
        elif col == PH.C_SYS:
            result = self.eval_salary(row, PH.C_DTYPE)
        elif col == PH.C_ATTDAYS:
            count = sum(1 for c in range(6, 37) if isinstance(self.raw_salary(row, c), (int, float))
                        and not isinstance(self.raw_salary(row, c), bool))
            result = Decimal(count)
        else:
            raise ValueError(f"No evaluator for SALARY!{get_column_letter(col)}{row}: {f}")
        self.memo[key] = result
        return result

    def audit_employee_formulas(self) -> None:
        for row in range(SALARY_FIRST, SALARY_LAST + 1):
            for col in range(1, PH.SAL_LAST_COL + 1):
                f = self.sal_f.cell(row, col).value
                if not (isinstance(f, str) and f.startswith("=")):
                    continue
                if col in (PH.C_IBAN, PH.C_SWIFT):
                    raise ValueError(f"Unexpected formula in excluded sensitive column at SALARY!{get_column_letter(col)}{row}")
                expected = self.eval_salary(row, col)
                actual = self.sal_v.cell(row, col).value
                passed = self.equal(actual, expected)
                self.checks.append({
                    "check_id": f"SALARY-{get_column_letter(col)}{row}",
                    "kind": "formula_recompute",
                    "source": source("SALARY", col, row),
                    "formula": f,
                    "recomputed_value": json_value(expected),
                    "cached_workbook_value": json_value(actual),
                    "passed": passed,
                })

    @staticmethod
    def equal(actual: Any, expected: Any) -> bool:
        if isinstance(expected, bool):
            return isinstance(actual, bool) and actual is expected
        if isinstance(expected, Decimal):
            if actual is None or isinstance(actual, bool):
                return False
            try:
                return abs(dec(actual) - expected) <= TOLERANCE
            except ValueError:
                return False
        if expected is None:
            return actual is None
        return str(actual).strip() == str(expected).strip()


def xl_row_for_day(day: int) -> int:
    return day


def day_column(day: int) -> int:
    return 5 + day


def find_name_rows(wb, sheet_name: str) -> dict[str, int]:
    ws = wb[sheet_name]
    result: dict[str, int] = {}
    for row in range(2, ws.max_row + 1):
        name = ws.cell(row, 2).value
        if isinstance(name, str) and name.strip() and not name.strip().startswith("#") and TX.norm_ar(name) != TX.norm_ar("الاسم"):
            key = TX.norm_ar(name)
            if key in result:
                raise ValueError(f"Duplicate normalized name on {sheet_name}: rows {result[key]} and {row}")
            result[key] = row
    return result


def source_inconsistencies(formula_wb, value_wb, salary_rows_by_name, tx_by_salary_row, tx_ws) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []

    # Annual and sick leave overlap: retain both source cells; do not adjudicate.
    annual, sick = value_wb["Annual"], value_wb["Sick"]
    a_names, s_names = find_name_rows(value_wb, "Annual"), find_name_rows(value_wb, "Sick")
    sal_names = {TX.norm_ar(formula_wb["SALARY"].cell(r, PH.C_NAME).value): r
                 for r in range(SALARY_FIRST, SALARY_LAST + 1)}
    for name_key in sorted(set(a_names) & set(s_names) & set(sal_names)):
        sr, ar, sr2 = sal_names[name_key], a_names[name_key], s_names[name_key]
        for day in range(1, 32):
            ac, sc = 3 + day, 3 + day
            av, sv = dec(annual.cell(ar, ac).value), dec(sick.cell(sr2, sc).value)
            if av > 0 and sv > 0:
                items.append({
                    "class": "source_inconsistency",
                    "kind": "annual_and_sick_leave_overlap",
                    "alias": f"E{sr-26:02d}",
                    "salary_row": sr,
                    "date": f"2026-07-{day:02d}",
                    "values": {"annual_hours": d4(av), "sick_hours": d4(sv)},
                    "cells": [source("Annual", ac, ar), source("Sick", sc, sr2)],
                    "handling": "keep both rows in the reference; owner/client decides which record governs",
                })

    # Four documented attendance-presence mismatches between the payroll grid and export.
    for emp_id, day, kind in sorted(TX.EXPECTED_PRESENCE):
        mapping = TX.MAPPING.get(emp_id)
        if not mapping or mapping[0] != "phosphate":
            continue
        # Map the verifier's fingerprint person to the matching salary name row.
        target = mapping[1]
        drows = TX.load_dowam(SALARY_PATH)
        person_key = TX.norm_ar(drows[target]["name"])
        sr = salary_rows_by_name.get(person_key)
        if sr is None:
            raise ValueError(f"Verified transaction mapping {emp_id} has no salary row")
        tx_entry = tx_by_salary_row.get(sr)
        tx_rows = []
        if tx_entry:
            tx_rows = [p["row"] for p in tx_entry["punches"] if p["date"].day == day and p["date"].month == 7]
        salary_col = day_column(day)
        salary_raw = value_wb["SALARY"].cell(sr, salary_col).value
        items.append({
            "class": "source_inconsistency",
            "kind": "transaction_presence_disagrees_with_salary_hours",
            "alias": f"E{sr-26:02d}",
            "salary_row": sr,
            "date": f"2026-07-{day:02d}",
            "direction": "salary_hours_no_punch" if kind == "D" else "punch_salary_zero",
            "salary_value": json_value(salary_raw),
            "cells": [source("SALARY", salary_col, sr)] + [source(tx_ws.title, "A:J", rr) for rr in tx_rows],
            "transaction_match": "no transaction row on this date" if not tx_rows else "transaction row(s) present",
        })

    # Broken allowance links after the deleted row in the allowance sheet.
    sal_f, allow_v = formula_wb["SALARY"], value_wb["البدلات"]
    allow_name_rows = find_name_rows(value_wb, "البدلات")
    for sr in range(SALARY_FIRST, SALARY_LAST + 1):
        formula = sal_f.cell(sr, PH.C_ALLOWP).value
        m = re.fullmatch(r"=البدلات!AL(\d+)", str(formula))
        if not m:
            continue
        target_row = int(m.group(1))
        person_name = value_wb["SALARY"].cell(sr, PH.C_NAME).value
        correct_row = allow_name_rows.get(TX.norm_ar(person_name))
        linked_name = allow_v.cell(target_row, 2).value
        if correct_row is not None and correct_row != target_row:
            items.append({
                "class": "source_inconsistency",
                "kind": "allowance_link_points_to_another_row",
                "alias": f"E{sr-26:02d}",
                "salary_row": sr,
                "cells": [source("SALARY", PH.C_ALLOWP, sr), source("البدلات", 38, target_row), source("البدلات", 2, target_row)],
                "formula": formula,
                "linked_row_name": linked_name,
                "employee_row_in_allowance_sheet": correct_row,
                "payroll_amount_effect": "currently zero because allowance result column AL is blank",
            })

    # Sick balance formulas that use another row's hours/balance (outside current payroll pay cells).
    sick_f = formula_wb["Sick"]
    for sr in range(57, 67):
        sick_row = sr - 25
        for col in (37, 38):
            f = sick_f.cell(sick_row, col).value
            if not (isinstance(f, str) and f.startswith("=")):
                continue
            normalized = f.replace("$", "")
            wrong = False
            if col == 37:
                wrong = normalized != f"=AJ{sick_row}-AI{sick_row}"
            else:
                wrong = normalized != f"=IF(AK{sick_row}>=0,AI{sick_row},AJ{sick_row})"
            if wrong:
                items.append({
                    "class": "source_inconsistency",
                    "kind": "sick_balance_formula_references_adjacent_row",
                    "alias": f"E{sr-26:02d}",
                    "salary_row": sr,
                    "cells": [source("Sick", col, sick_row)],
                    "formula": f,
                    "payroll_month_effect": "none on July pay; affects displayed carry-forward balance",
                })

    # Aggregate cells with known broken formulas / absent totals, in the verified source report.
    salary_f = formula_wb["SALARY"]
    for col, kind, detail in (
        (PH.C_ALLOWP, "aggregate_formula_contains_literal_division_error", "BA86 embeds #DIV/0! inside IFERROR; current output is coincidentally correct because allowance lines are zero"),
        (PH.C_SICKPAY, "aggregate_formula_not_a_column_total", "BF86 uses BE86/3/(240)*C86 and omits the row-pay subtotal"),
        (PH.C_PHPAY, "missing_aggregate_formula", "AX86 is blank"),
        (PH.C_SICKH, "missing_aggregate_formula", "BE86 is blank"),
        (PH.C_ANNH, "missing_aggregate_formula", "BG86 is blank"),
    ):
        row, colnum = 86, col
        if kind == "aggregate_formula_contains_literal_division_error":
            items.append({"class": "source_inconsistency", "kind": kind, "cells": [source("SALARY", colnum, row)],
                          "formula": salary_f.cell(row, colnum).value, "detail": detail})
        elif kind == "aggregate_formula_not_a_column_total":
            items.append({"class": "source_inconsistency", "kind": kind, "cells": [source("SALARY", colnum, row)],
                          "formula": salary_f.cell(row, colnum).value, "detail": detail})
        elif salary_f.cell(row, colnum).value is None:
            items.append({"class": "source_inconsistency", "kind": kind, "cells": [source("SALARY", colnum, row)], "detail": detail})

    # Existing channel-count integrity control compares 40 payments with 59 numbered rows.
    if salary_f["BQ90"].value is not None:
        salary_v = value_wb["SALARY"]
        cash_rows = sum(1 for rr in range(SALARY_FIRST, SALARY_LAST + 1) if salary_v.cell(rr, PH.C_BANK).value == "نقدي")
        bank_rows = (SALARY_LAST - SALARY_FIRST + 1) - cash_rows
        numbered_rows = sum(1 for rr in range(27, 86) if isinstance(salary_v.cell(rr, PH.C_NUM).value, (int, float)))
        control_value = salary_v["BQ90"].value
        if control_value is False or cash_rows + bank_rows != numbered_rows:
            items.append({
                "class": "source_inconsistency", "kind": "payment_channel_count_control_is_false",
                "cells": [source("SALARY", "BQ", 90), source("SALARY", "A", 27), source("SALARY", "A", 85)],
                "control_formula": salary_f["BQ90"].value,
                "cash_plus_bank_rows": cash_rows + bank_rows,
                "numbered_template_rows": numbered_rows,
            })

    items.sort(key=lambda x: (x.get("salary_row", 0), x.get("date", ""), x.get("kind", ""),
                              x.get("cells", [{}])[0].get("row", 0)))
    for idx, item in enumerate(items, 1):
        item["id"] = f"SI-{idx:03d}"
    return items


def get_leave_record(value_wb, sheet_name: str, name_key: str) -> dict[str, Any] | None:
    row = find_name_rows(value_wb, sheet_name).get(name_key)
    if row is None:
        return None
    ws = value_wb[sheet_name]
    day_values = []
    for day in range(1, 32):
        col = 3 + day
        val = ws.cell(row, col).value
        day_values.append(cell_record(val, source(sheet_name, col, row), "reference"))
    return {
        "sheet_row": row,
        "daily_hours": day_values,
        "recorded_total_hours": cell_record(ws.cell(row, 35).value, source(sheet_name, 35, row), "reference", ws.cell(row, 35).value if isinstance(ws.cell(row, 35).value, str) and ws.cell(row, 35).value.startswith("=") else None),
        "opening_balance_hours": cell_record(ws.cell(row, 36).value, source(sheet_name, 36, row), "reference"),
        "ending_balance_hours": cell_record(ws.cell(row, 37).value, source(sheet_name, 37, row), "reference", ws.cell(row, 37).value if isinstance(ws.cell(row, 37).value, str) and ws.cell(row, 37).value.startswith("=") else None),
        "paid_or_counted_hours": cell_record(ws.cell(row, 38).value, source(sheet_name, 38, row), "reference", ws.cell(row, 38).value if isinstance(ws.cell(row, 38).value, str) and ws.cell(row, 38).value.startswith("=") else None),
    }


def read_advances(value_wb, name_key: str) -> dict[str, Any] | None:
    ws = value_wb["السلف"]
    matched = [r for r in range(2, ws.max_row + 1) if TX.norm_ar(ws.cell(r, 2).value) == name_key]
    if not matched:
        return None
    if len(matched) > 1:
        raise ValueError(f"Duplicate advance ledger records for normalized name {name_key}: {matched}")
    row = matched[0]
    grants, recoveries = [], []
    for col in range(6, 20):
        val = ws.cell(row, col).value
        if isinstance(val, (int, float)) and val != 0:
            grants.append({"period": cell_record(ws.cell(1, col).value, source("السلف", col, 1)),
                           "amount": cell_record(val, source("السلف", col, row))})
    for col in range(20, 33):
        val = ws.cell(row, col).value
        if isinstance(val, (int, float)) and val != 0:
            recoveries.append({"period": cell_record(ws.cell(1, col).value, source("السلف", col, 1)),
                               "amount": cell_record(val, source("السلف", col, row))})
    return {
        "sheet_row": row,
        "grants": grants,
        "recoveries": recoveries,
        "remaining_balance": cell_record(ws.cell(row, 33).value, source("السلف", 33, row), "reference",
                                          ws.cell(row, 33).value if isinstance(ws.cell(row, 33).value, str) and ws.cell(row, 33).value.startswith("=") else None),
    }


def transaction_rows_by_salary(value_wb) -> tuple[dict[int, dict[str, Any]], Any]:
    tx_ws, grid = TX.load_transaction(str(TRANSACTION_PATH))
    blocks, blanks, headers = TX.classify(tx_ws, grid)
    TX.check_structure(tx_ws, blocks, blanks, headers)
    if getattr(TX, "FAILURES", []):
        raise ValueError("Verified transaction parser structural checks failed: " + " | ".join(TX.FAILURES))
    dowam_rows = TX.load_dowam(str(SALARY_PATH))
    salary_names = {TX.norm_ar(value_wb["SALARY"].cell(r, PH.C_NAME).value): r
                    for r in range(SALARY_FIRST, SALARY_LAST + 1)}
    out: dict[int, dict[str, Any]] = {}
    for block in blocks:
        mapped = TX.MAPPING.get(block["id"])
        if not mapped or mapped[0] != "phosphate":
            continue
        name_key = TX.norm_ar(dowam_rows[mapped[1]]["name"])
        salary_row = salary_names.get(name_key)
        if salary_row is None:
            raise ValueError(f"Verified transaction person mapping has no SALARY employee row: {block['id']}")
        july_punches = [p for p in block["punches"] if p["date"].year == 2026 and p["date"].month == 7]
        if salary_row in out:
            raise ValueError(f"Multiple transaction blocks map to salary row {salary_row}")
        out[salary_row] = {"punches": july_punches, "block_header_row": block["row"], "block_id_internal": block["id"]}
    return out, tx_ws


def build_reference(formula_wb, value_wb, auditor: FormulaAudit, tx_by_row, tx_ws, inconsistencies):
    salary_f, salary_v = formula_wb["SALARY"], value_wb["SALARY"]
    annual_rows, sick_rows = find_name_rows(value_wb, "Annual"), find_name_rows(value_wb, "Sick")
    annual_sheet, sick_sheet = value_wb["Annual"], value_wb["Sick"]
    advance_sheet = value_wb["السلف"]

    pattern_index: dict[str, int] = {}
    patterns: dict[str, Any] = {}
    for r in range(PATTERN_FIRST, PATTERN_LAST + 1):
        code = salary_v.cell(r, PH.C_TYPE).value
        if not code:
            continue
        if str(code) in pattern_index:
            raise ValueError(f"Duplicate pattern code {code}")
        pattern_index[str(code)] = r
        req_formula = salary_f.cell(r, PH.C_TOTAL).value
        required = sum((dec(salary_v.cell(r, c).value) for c in range(6, 37)), Decimal(0))
        pattern_day_values = []
        for day in range(1, 32):
            col = day_column(day)
            pattern_day_values.append(cell_record(salary_v.cell(r, col).value, source("SALARY", col, r), "reference"))
        patterns[str(code)] = {
            "name": cell_record(salary_v.cell(r, PH.C_SHIFT).value, source("SALARY", PH.C_SHIFT, r)),
            "pattern_row": r,
            "daily_required_hours": pattern_day_values,
            "required_hours": cell_record(required, source("SALARY", PH.C_TOTAL, r), "derived", req_formula,
                                           [source("SALARY", c, r) for c in range(6, 37)]),
            "work_days": cell_record(sum(1 for day in range(6, 37) if dec(salary_v.cell(r, day).value) > 0),
                                     source("SALARY", "F:AJ", r), "derived"),
        }

    employees: list[dict[str, Any]] = []
    aliases = []
    for row in range(SALARY_FIRST, SALARY_LAST + 1):
        alias = f"E{row-26:02d}"
        name = salary_v.cell(row, PH.C_NAME).value
        name_key = TX.norm_ar(name)
        pattern_code = str(salary_v.cell(row, PH.C_TYPE).value or "")
        pattern_row = pattern_index.get(pattern_code)
        if pattern_row is None:
            raise ValueError(f"SALARY row {row} has no pattern {pattern_code!r}")
        tx_record = tx_by_row.get(row)
        july_punches = tx_record["punches"] if tx_record else []
        punch_days: dict[int, list[int]] = collections.defaultdict(list)
        for punch in july_punches:
            punch_days[punch["date"].day].append(punch["row"])

        def formula_field(col: int, label: str) -> dict[str, Any]:
            f = salary_f.cell(row, col).value
            val = auditor.eval_salary(row, col)
            refs = []
            for ref in re.findall(r"(?<![A-Z0-9$])([A-Z]{1,3})(\d+)", f or ""):
                refs.append(source("SALARY", ref[0], int(ref[1])))
            return {"value": cell_record(val, source("SALARY", col, row), "derived", f, refs or None), "label": label}

        daily_actual = []
        for day in range(1, 32):
            col = day_column(day)
            daily_actual.append({
                "date": f"2026-07-{day:02d}",
                "hours": cell_record(salary_v.cell(row, col).value, source("SALARY", col, row), "reference"),
                "transaction_punch_rows": [cell_record(rr, source(tx_ws.title, "A:J", rr), "reference")
                                           for rr in punch_days.get(day, [])],
            })

        formulas = {
            "total_hours": PH.C_TOTAL, "required_hours": PH.C_REQ, "basic_hours": PH.C_BASIC,
            "overtime_hours": PH.C_OT, "public_holiday_hours": PH.C_EID, "friday_ratio_hours": PH.C_FRI,
            "rest_day_hours": PH.C_REST, "sick_leave_hours": PH.C_SICKH, "annual_leave_hours_paid": PH.C_ANNH,
        }
        hours = {key: formula_field(col, key)["value"] for key, col in formulas.items()}
        for key, col in formulas.items():
            formula = salary_f.cell(row, col).value
            hours[key]["source"] = source("SALARY", col, row)
            hours[key]["flag"] = "derived"
            hours[key]["formula"] = formula

        pay_columns = {
            "basic_pay": PH.C_BASEPAY, "overtime_pay": PH.C_OTPAY, "public_holiday_pay": PH.C_PHPAY,
            "rest_day_pay": PH.C_RESTPAY, "premium_total": PH.C_OTSUM, "site_allowance": PH.C_ALLOWP,
            "personal_allowance": PH.C_ALLOWPERS, "allowance_total": PH.C_ALLOWSUM,
            "salary_difference": PH.C_DIFF, "sick_leave_pay": PH.C_SICKPAY, "annual_leave_pay": PH.C_ANNPAY,
            "gross": PH.C_GROSS, "social_security": PH.C_SSC, "current_advance_recovery": PH.C_ADV,
            "old_advance_recovery": PH.C_ADVOLD, "other_deduction": PH.C_DED,
            "total_deductions": PH.C_DEDSUM, "net": PH.C_NET, "advance_remaining": PH.C_ADVREM,
            "bank_net": PH.C_NETBANK,
        }
        pay: dict[str, Any] = {}
        for key, col in pay_columns.items():
            val = auditor.eval_salary(row, col)
            f = salary_f.cell(row, col).value
            if f is None:
                pay[key] = cell_record(val, source("SALARY", col, row), "reference")
            else:
                pay[key] = cell_record(val, source("SALARY", col, row), "derived", f)

        # Formula's COUNT(F:AI), used for the exact SS threshold, is retained as an input diagnostic.
        ss_count = sum(1 for col in range(6, 36) if isinstance(salary_v.cell(row, col).value, (int, float))
                       and not isinstance(salary_v.cell(row, col).value, bool))
        ss_count_record = cell_record(ss_count, source("SALARY", "F:AI", row), "derived",
                                      salary_f.cell(row, PH.C_SSC).value)

        bank_value = salary_v.cell(row, PH.C_BANK).value
        payment_channel = "cash" if bank_value == "نقدي" else "bank"
        channel_source = source("SALARY", PH.C_BANK, row)
        # The cash copy sheet is a separate source cross-check; there are no account identifiers exported.
        cash_copy = any(TX.norm_ar(value_wb["نقدي"].cell(r, 2).value) == name_key
                        for r in range(1, value_wb["نقدي"].max_row + 1)
                        if isinstance(value_wb["نقدي"].cell(r, 2).value, str))
        if cash_copy:
            payment_channel = "cash"
            channel_source = source("نقدي", "B", next(r for r in range(1, value_wb["نقدي"].max_row + 1)
                                                     if TX.norm_ar(value_wb["نقدي"].cell(r, 2).value) == name_key))

        employee_tx: dict[str, Any] = {
            "present_in_transaction_export": cell_record(bool(tx_record), source(tx_ws.title, "A:J", tx_record["punches"][0]["row"] if tx_record and tx_record["punches"] else 2), "derived"),
            "july_punch_count": cell_record(len(july_punches), source(tx_ws.title, "A:J", tx_record["punches"][0]["row"] if tx_record and tx_record["punches"] else 2), "derived"),
            "raw_july_punch_rows": [cell_record(p["row"], source(tx_ws.title, "A:J", p["row"])) for p in july_punches],
            "punch_days": [{"date": f"2026-07-{day:02d}", "rows": [cell_record(rr, source(tx_ws.title, "A:J", rr)) for rr in sorted(rows)]}
                           for day, rows in sorted(punch_days.items())],
        }

        emp = {
            "alias": cell_record(alias, source("SALARY", "row index", row), "convention"),
            "salary_row": cell_record(row, source("SALARY", "row index", row), "convention"),
            "name": cell_record(name, source("SALARY", PH.C_NAME, row), "reference"),
            "contract_type": cell_record(salary_v.cell(row, PH.C_DTYPE).value, source("SALARY", PH.C_DTYPE, row)),
            "work_system": cell_record(salary_v.cell(row, PH.C_SYS).value, source("SALARY", PH.C_SYS, row), "derived",
                                        salary_f.cell(row, PH.C_SYS).value),
            "monthly_salary": cell_record(salary_v.cell(row, PH.C_SALARY).value, source("SALARY", PH.C_SALARY, row)),
            "pattern_code": cell_record(pattern_code, source("SALARY", PH.C_TYPE, row)),
            "pattern_name": cell_record(salary_v.cell(row, PH.C_SHIFT).value, source("SALARY", PH.C_SHIFT, row)),
            "pattern_salary_row": cell_record(pattern_row, source("SALARY", PH.C_TYPE, pattern_row), "derived"),
            "required_hours": hours["required_hours"],
            "daily_actual_hours": daily_actual,
            "hours": hours,
            "social_security_counted_cells": ss_count_record,
            "annual_leave": get_leave_record(value_wb, "Annual", name_key),
            "sick_leave": get_leave_record(value_wb, "Sick", name_key),
            "advances": read_advances(value_wb, name_key),
            "pay": pay,
            "payment_channel": cell_record(payment_channel, channel_source, "derived"),
            "transaction_evidence": employee_tx,
        }
        employees.append(emp)
        aliases.append({"alias": alias, "salary_row": row, "sheet": "SALARY"})

    return employees, patterns, aliases


def source_formula_rules(formula_wb, value_wb) -> list[dict[str, Any]]:
    ws = formula_wb["SALARY"]
    rules = []
    for col, label, row in (
        (PH.C_BASEPAY, "basic_pay", 27), (PH.C_OTPAY, "overtime_pay", 27),
        (PH.C_RESTPAY, "rest_day_pay", 27), (PH.C_PHPAY, "public_holiday_pay", 27),
        (PH.C_SICKPAY, "sick_leave_pay", 27), (PH.C_ANNPAY, "annual_leave_pay", 27),
        (PH.C_SSC, "social_security", 27), (PH.C_GROSS, "gross", 27),
        (PH.C_DEDSUM, "total_deductions", 27), (PH.C_NET, "net", 27), (PH.C_NETBANK, "bank_net", 27),
    ):
        rules.append({"line": label, "formula": cell_record(ws.cell(row, col).value, source("SALARY", col, row), "reference")})
    rules.extend([
        {"line": "workbook_days_in_month", "value": cell_record(value_wb["SALARY"].cell(3, 1).value, source("SALARY", 1, 3), "reference")},
        {"line": "workbook_leave_divisor", "value": cell_record("240", source("SALARY", PH.C_SICKPAY, 27), "derived", ws.cell(27, PH.C_SICKPAY).value)},
        {"line": "workbook_premium_denominator", "value": cell_record("8 × SALARY!A3 = 248", source("SALARY", PH.C_OTPAY, 27), "derived", ws.cell(27, PH.C_OTPAY).value)},
        {"line": "workbook_social_security_count_range", "value": cell_record("F:AI; numeric cells including typed zero count", source("SALARY", PH.C_SSC, 27), "derived", ws.cell(27, PH.C_SSC).value)},
        {"line": "workbook_has_income_tax_column", "value": cell_record(False, source("SALARY", "A:BZ", 26), "derived")},
        {"line": "workbook_public_holiday_pay_hours", "value": cell_record("all 40 rows are 0", source("SALARY", PH.C_EID, 27), "derived")},
    ])
    return rules


def build_ui_cohort(employees: list[dict[str, Any]]) -> dict[str, Any]:
    # Exact minimum set-cover under case-matrix obligations: C04 both A/B crews,
    # C21 each T/F/KK variant, C22 one no-fingerprint MM employee, and one C19 mismatch.
    selected = {
        "E04": ["C20"],
        "E05": ["C21"],
        "E12": ["C21", "C25"],
        "E16": ["C23", "C25"],
        "E18": ["C01", "C04-B", "C05", "C06", "C07", "C08", "C17"],
        "E20": ["C01", "C04-A", "C05", "C09", "C10", "C16"],
        "E25": ["C03", "C11", "C13", "C14", "C18", "C19"],
        "E27": ["C24"],
        "E37": ["C21"],
        "E39": ["C02", "C12", "C26"],
        "E40": ["C15", "C22"],
    }
    by_alias = {emp["alias"]["value"]: emp for emp in employees}
    cohort = []
    for alias in sorted(selected, key=lambda a: int(a[1:])):
        emp = by_alias[alias]
        tx_rows = [int(Decimal(entry["value"])) for entry in emp["transaction_evidence"]["raw_july_punch_rows"]]
        cohort.append({
            "alias": alias,
            "salary_row": int(Decimal(emp["salary_row"]["value"])),
            "contract_type": emp["contract_type"]["value"],
            "salary": emp["monthly_salary"]["value"],
            "pattern": emp["pattern_code"]["value"],
            "required_hours": emp["required_hours"]["value"],
            "cases_covered": selected[alias],
            "july_transaction_rows": tx_rows,
        })
    return {
        "cohort_id": "phosphate-2026-07",
        "run_id": "2026-10-04-run-01",
        "selection": {
            "method": "minimum row set under the explicit multi-variant constraints below",
            "employee_count": len(cohort),
            "constraints": [
                "C04 requires both A crew (168 h) and B crew (204 h)",
                "C21 requires T, F, and KK fixed-pattern examples",
                "C22 requires one MM row without a transaction fingerprint",
                "C19 requires one of the four source presence mismatches; E25 shows salary hours without a punch on 2026-07-15",
            ],
            "not_selected_variants": [
                "C19 reverse direction (punch with salary zero): E21 on 2026-07-30 and E04/E38 salary-hours/no-punch variants remain outside the minimal UI set",
                "C22 MM Shifts variant is not selected; the set uses E40 (يوميات) as one no-fingerprint MM example",
            ],
        },
        "employees": cohort,
        "case_coverage": sorted({case for cases in selected.values() for case in cases}),
    }


def write_json(path: Path, payload: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def report_markdown(checks: list[dict[str, Any]], inconsistencies: list[dict[str, Any]], employees: list[dict[str, Any]],
                    verified_report_ok: bool) -> str:
    passed = sum(1 for c in checks if c["passed"])
    failures = [c for c in checks if not c["passed"]]
    out = [
        "# Phosphate July 2026 reference verification",
        "",
        f"- Employees extracted: **{len(employees)}** (SALARY rows 27–66).",
        f"- Formula and reference checks: **{len(checks)}**; passed **{passed}**; unexplained mismatches **{len(failures)}**.",
        f"- Source inconsistencies: **{len(inconsistencies)}** recorded with source cells.",
        f"- Client verifier report cross-check: **{'pass' if verified_report_ok else 'not confirmed'}** (the written report states 15,485 cells matched).",
        "- Sensitive banking and identity fields omitted: IBAN, SWIFT, national ID, phone, and badge number.",
        "",
        "## Recomputed payroll formulas",
        "",
        "For every formula cell in SALARY rows 27–66, the builder reads the current formula text, recomputes the result from source inputs, and compares it with the cached workbook value at a 1e-9 numeric tolerance. The audit includes daily total, required hours, classified hours, premiums, allowances, leave pay, gross, social security, deductions, net, and bank net.",
        "",
        "The workbook formula rules include: Shifts basic uses salary ÷ required hours; overtime and rest premiums use the formula in each row (including the two daily-wage rest overrides); leave uses a fixed ÷240 divisor; social security uses 7.5% when COUNT(F:AI) ≥ 8; bank net is TRUNC(net, 2). These are reference formulas, not system rulings.",
        "",
        "## Source inconsistencies",
        "",
        "| ID | Kind | Alias / date | Cells | Effect or handling |",
        "|---|---|---|---|---|",
    ]
    for item in inconsistencies:
        alias = item.get("alias", "—")
        date = item.get("date", "—")
        cells = ", ".join(f"{c['sheet']}!{c['column']}{c['row']}" for c in item.get("cells", []))
        effect = item.get("handling") or item.get("payroll_month_effect") or item.get("detail") or item.get("transaction_match") or "recorded as a source inconsistency"
        out.append(f"| {item['id']} | {item['kind']} | {alias} / {date} | {cells} | {effect} |")
    if not inconsistencies:
        out.append("| — | none found | — | — | — |")
    out.extend([
        "",
        "## Independent source controls",
        "",
        "- Cross-workbook presence comparison follows the verified transaction mapping and lists the four known Phosphate attendance-presence disagreements as source inconsistencies.",
        "- July has no public-holiday work in the payroll sheet. The linked allowance result column is blank, so the sheet allowance line is zero in all 40 employee rows.",
        "- Annual and sick leave remain separate source records. The 13 July overlap is retained in both records; no choice is made in this reference.",
        "- Row aliases are generated in SALARY row order: E01 = row 27 … E40 = row 66. The QA run folder contains aliases and row numbers only.",
        "",
        "## Formula mismatches",
        "",
    ])
    if failures:
        out.append("| Check | Source | Formula | Cached value | Recomputed |")
        out.append("|---|---|---|---:|---:|")
        for c in failures:
            src = c["source"]
            out.append(f"| {c['check_id']} | {src['sheet']}!{src['column']}{src['row']} | `{c['formula']}` | {c['cached_workbook_value']} | {c['recomputed_value']} |")
    else:
        out.append("No unexplained formula mismatches.")
    return "\n".join(out) + "\n"


def main() -> None:
    formula_wb = openpyxl.load_workbook(SALARY_PATH, data_only=False)
    value_wb = openpyxl.load_workbook(SALARY_PATH, data_only=True)
    auditor = FormulaAudit(formula_wb, value_wb)
    auditor.audit_employee_formulas()

    tx_by_row, tx_ws = transaction_rows_by_salary(value_wb)
    name_rows = {TX.norm_ar(value_wb["SALARY"].cell(r, PH.C_NAME).value): r
                 for r in range(SALARY_FIRST, SALARY_LAST + 1)}
    inconsistencies = source_inconsistencies(formula_wb, value_wb, name_rows, tx_by_row, tx_ws)
    employees, patterns, aliases = build_reference(formula_wb, value_wb, auditor, tx_by_row, tx_ws, inconsistencies)

    verified_report_text = PH_REPORT.read_text(encoding="utf-8")
    verified_report_ok = "كل الخلايا مطابقة (15485 خلية مفحوصة)" in verified_report_text
    checks = auditor.checks + [{
        "check_id": "VERIFIED-CLIENT-REPORT-15485",
        "kind": "written_client_verifier_report",
        "source": {"file": "verification-scripts/07/phosphate/Phosphate_Salary_7_2026 — تقرير التحقق.txt", "section": "[1]"},
        "reported_checked_cells": 15485,
        "reported_result": "all matched" if verified_report_ok else "expected pass statement missing",
        "passed": verified_report_ok,
    }]

    mismatch_count = sum(1 for check in checks if not check["passed"])
    if len(employees) != 40:
        raise ValueError(f"Expected 40 employees, extracted {len(employees)}")
    if mismatch_count:
        write_json(CHECKS_OUT, {"summary": {"employees": len(employees), "checks": len(checks), "mismatches": mismatch_count},
                                "checks": checks, "source_inconsistencies": inconsistencies})
        raise AssertionError(f"Formula verification failed with {mismatch_count} mismatches; see {CHECKS_OUT}")

    # Build the reference only after formula validation passes.
    ref_doc = {
        "meta": {
            "cohort": "phosphate-2026-07",
            "period": "2026-07",
            "employee_count": len(employees),
            "salary_workbook": "docs/files-sent-from-them/Phosphate_Salary_7_2026.xlsx",
            "transaction_workbook": "docs/files-sent-from-them/Transaction_July_2026.xlsx",
            "verified_salary_script": "verification-scripts/07/phosphate/Phosphate_Salary_7_2026.py",
            "verified_transaction_script": "verification-scripts/07/transaction-fingerprint/Transaction_July_2026.py",
            "money_precision": "4 decimal places; calculations use Decimal",
            "privacy_exclusions": ["IBAN", "SWIFT", "national IDs", "phone numbers", "badge numbers"],
            "alias_rule": "E01 = SALARY row 27 through E40 = SALARY row 66 (alias map is in the run folder)",
        },
        "patterns": patterns,
        "employees": employees,
        "source_inconsistencies": inconsistencies,
    }
    rules_doc = {
        "meta": {"cohort": "phosphate-2026-07", "period": "2026-07", "authority": "source workbook formulas and cells"},
        "workbook_rules": source_formula_rules(formula_wb, value_wb),
        "formula_audit": {
            "method": "formula text evaluated independently with Decimal; compared against openpyxl data_only cache",
            "numeric_tolerance": "0.000000001",
            "employee_formula_check_count": len(auditor.checks),
            "unexplained_formula_mismatches": 0,
            "source_inconsistency_count": len(inconsistencies),
        },
    }
    report = report_markdown(checks, inconsistencies, employees, verified_report_ok)
    alias_doc = {
        "cohort_id": "phosphate-2026-07",
        "mapping": aliases,
        "privacy": "Aliases and salary row numbers only; no employee names or direct identifiers.",
    }
    cohort_doc = build_ui_cohort(employees)
    checks_doc = {
        "summary": {
            "employees": len(employees),
            "checks": len(checks),
            "formula_checks": len(auditor.checks),
            "mismatches": mismatch_count,
            "source_inconsistencies": len(inconsistencies),
        },
        "checks": checks,
        "source_inconsistencies": inconsistencies,
    }

    REF_DIR.mkdir(parents=True, exist_ok=True)
    RUN_CALC_DIR.mkdir(parents=True, exist_ok=True)
    write_json(EMPLOYEES_OUT, ref_doc)
    write_json(RULES_OUT, rules_doc)
    REPORT_OUT.write_text(report, encoding="utf-8")
    write_json(CHECKS_OUT, checks_doc)
    write_json(ALIAS_OUT, alias_doc)
    write_json(COHORT_OUT, cohort_doc)
    print(f"OK: {len(employees)} employees; {len(checks)} checks; {mismatch_count} mismatches; {len(inconsistencies)} source inconsistencies")
    print(f"UI cohort written early: {len(cohort_doc['employees'])} aliases → {COHORT_OUT.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
