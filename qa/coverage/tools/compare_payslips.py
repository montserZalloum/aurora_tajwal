#!/usr/bin/env python3
"""Compare salary-family workbook amounts with a system payslip readback.

The standard salary-family oracle has ``employees[].payslip_lines`` entries
with ``workbook.amount`` and ``system_by_written_rule.amount`` values. System
readbacks may be normalized as ``people[].lines[].line_type`` or as the older
``employees[].lines`` / root ``lines[].line_kind`` shape. No client-specific
values or classifications are built into this tool.

Example:
  python3 qa/coverage/tools/compare_payslips.py \
    --expected qa/coverage/2026-07/tadamon/runs/2026-10-12-run-01/calc/expected.json \
    --payslips qa/coverage/2026-07/tadamon/runs/2026-10-12-run-01/system/payslips.json \
    --out-dir qa/coverage/2026-07/tadamon/runs/2026-10-12-run-01/compare/payslips

Use ``--line-map`` to provide a JSON object of expected category to system
line-type lists when a client's payslip taxonomy differs from the defaults.
"""

from __future__ import annotations

import argparse
import json
from collections import Counter, defaultdict
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import Any


DEFAULT_LINE_MAP: dict[str, list[str]] = {
    "basic": ["basic"],
    "basic_pay": ["basic"],
    "overtime": ["overtime"],
    "overtime_pay": ["overtime"],
    "rest_day_friday": ["rest_day_work", "rest_day_entitlement", "rest_day"],
    "rest_day_work": ["rest_day_work", "rest_day_entitlement", "rest_day"],
    "rest_day_work_pay": ["rest_day_work", "rest_day_entitlement", "rest_day"],
    "holiday": ["holiday_work", "public_holiday", "holiday"],
    "public_holiday_work_pay": ["holiday_work", "public_holiday", "holiday"],
    "allowances": ["allowance", "general_allowance", "personal_allowance"],
    "site_allowance": ["allowance", "general_allowance", "site_allowance"],
    "personal_allowance": ["personal_allowance"],
    "allowance_total": ["allowance", "general_allowance", "site_allowance", "personal_allowance"],
    "salary_difference": ["salary_difference", "other_adjustment"],
    "advance_recovery": ["advance_repayment", "advance_recovery", "old_advance"],
    "advance_repayment_current": ["advance_repayment", "advance_recovery"],
    "advance_repayment_old": ["advance_repayment", "advance_recovery", "old_advance"],
    "advance_repayment_total": ["advance_repayment", "advance_recovery", "old_advance"],
    "social_security": ["ss_employee", "social_security", "ss"],
    "ss_employee": ["ss_employee", "social_security", "ss"],
    "ss_employer_display": ["ss_employer"],
    "tax_treatment": ["income_tax", "tax", "tax_deduction"],
    "income_tax": ["income_tax", "tax", "tax_deduction"],
    "leave_pay": ["leave_pay", "sick_leave", "annual_leave"],
    "sick_leave_pay": ["sick_leave_pay", "sick_leave"],
    "annual_leave_pay": ["annual_leave_pay", "annual_leave"],
    "other_adjustments": ["other_adjustment"],
    "old_advance_and_other_deductions": ["other_deduction", "old_advance"],
}
NON_LINE_CATEGORIES = {"gross", "net", "remaining_advance_balance", "advance_balance", "advance_balance_remaining", "unworked_public_holiday_billing"}


def read_object(path: Path) -> dict[str, Any]:
    with path.open(encoding="utf-8") as handle:
        value = json.load(handle)
    if not isinstance(value, dict):
        raise ValueError(f"Expected a JSON object in {path}")
    return value


def amount(value: Any, label: str) -> Decimal | None:
    if value is None or value == "":
        return None
    try:
        return Decimal(str(value))
    except (InvalidOperation, ValueError) as error:
        raise ValueError(f"Invalid money value for {label}: {value!r}") from error


def money(value: Decimal | None) -> str | None:
    return None if value is None else format(value, "f")


def expected_employees(document: dict[str, Any]) -> list[dict[str, Any]]:
    rows = document.get("employees")
    if not isinstance(rows, list):
        raise ValueError("Expected JSON must contain an 'employees' array")
    return [row for row in rows if isinstance(row, dict) and row.get("alias")]


def normalized_oracle(employee: dict[str, Any]) -> dict[str, dict[str, Any]]:
    """Read the normalized salary-family payslip_lines schema."""
    categories = employee.get("payslip_lines")
    if not isinstance(categories, dict):
        return {}
    result: dict[str, dict[str, Any]] = {}
    for category, sides in categories.items():
        if not isinstance(sides, dict):
            continue
        row: dict[str, Any] = {}
        for source in ("workbook", "system_by_written_rule"):
            detail = sides.get(source)
            if not isinstance(detail, dict):
                continue
            row[source] = {
                "amount": detail.get("amount", detail.get("value")),
                "status": detail.get("status"),
                "sources": detail.get("sources", []),
                "basis": detail.get("basis"),
            }
            if detail.get("decided_difference"):
                row[source]["decided_difference"] = detail.get("decided_difference")
                if detail.get("also_decided_by"):
                    row[source]["also_decided_by"] = detail.get("also_decided_by")
            if "quantity_hours" in detail:
                row[source]["quantity_hours"] = detail.get("quantity_hours")
        if row:
            result[str(category)] = row
    return result


def legacy_oracle(employee: dict[str, Any]) -> dict[str, dict[str, Any]]:
    """Read the earlier Phosphate expected-lines schema."""
    lines = employee.get("lines")
    if not isinstance(lines, list):
        return {}
    result: dict[str, dict[str, Any]] = {}
    for line in lines:
        if not isinstance(line, dict) or not line.get("line_id"):
            continue
        sides: dict[str, Any] = {}
        for source in ("workbook", "system_by_written_rule"):
            detail = line.get(source)
            if isinstance(detail, dict):
                sides[source] = {
                    "amount": detail.get("value", detail.get("amount")),
                    "status": detail.get("status"),
                    "sources": detail.get("sources", []),
                    "basis": None,
                }
        result[str(line["line_id"])] = sides
    return result


def parse_expected(employee: dict[str, Any]) -> dict[str, dict[str, Any]]:
    rows = normalized_oracle(employee)
    return rows if rows else legacy_oracle(employee)


def system_people(document: dict[str, Any]) -> dict[str, dict[str, Any]]:
    rows = document.get("people")
    if not isinstance(rows, list):
        rows = document.get("employees")
    if not isinstance(rows, list):
        raise ValueError("Payslip JSON must contain a 'people' or 'employees' array")
    result: dict[str, dict[str, Any]] = {}
    for row in rows:
        if not isinstance(row, dict) or not row.get("alias"):
            continue
        alias = str(row["alias"])
        if alias in result:
            existing = result[alias]
            slips = existing.setdefault("_contract_slips", [existing.copy()])
            slips.append(row)
        else:
            result[alias] = row
    return result


def person_rows(person: dict[str, Any]) -> list[dict[str, Any]]:
    slips = person.get("_contract_slips")
    return slips if isinstance(slips, list) else [person]


def row_contract_code(row: dict[str, Any]) -> str | None:
    for key in ("contract_code", "contract", "contract_key", "contract_id"):
        value = row.get(key)
        if isinstance(value, dict):
            value = value.get("code", value.get("key", value.get("id")))
        if value not in (None, ""):
            text = str(value)
            return text.rsplit(":", 1)[-1]
    return None


def row_salary_number(row: dict[str, Any]) -> str | None:
    value = row.get("salary_row", row.get("source_salary_row"))
    return None if value in (None, "") else str(value)


def system_lines(document: dict[str, Any], people: dict[str, dict[str, Any]]) -> dict[str, list[dict[str, Any]]]:
    """Prefer one flat source; do not double count root and nested line arrays."""
    flat = document.get("lines")
    rows: list[dict[str, Any]] = []
    alias_by_payslip = {
        str(person_row["payslip_id"]): alias
        for alias, person in people.items()
        for person_row in person_rows(person)
        if person_row.get("payslip_id") is not None
    }
    if isinstance(flat, list) and flat:
        rows = [
            {**row, "alias": row.get("alias") or alias_by_payslip.get(str(row.get("payslip_id")), "")}
            for row in flat
            if isinstance(row, dict)
        ]
    else:
        for alias, person in people.items():
            for person_row in person_rows(person):
                nested = person_row.get("lines")
                if isinstance(nested, list):
                    rows.extend({**row, "alias": row.get("alias") or alias,
                                 **({"contract_code": row.get("contract_code") or row_contract_code(person_row)}
                                    if row.get("contract_code") or row_contract_code(person_row) else {})}
                                for row in nested if isinstance(row, dict))
    by_alias: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for row in rows:
        alias = str(row.get("alias", ""))
        if alias:
            by_alias[alias].append(row)
    return by_alias


def system_contract_data(document: dict[str, Any], people: dict[str, dict[str, Any]],
                         lines_by_alias: dict[str, list[dict[str, Any]]]) -> tuple[dict[tuple[str, str], dict[str, Any]], dict[tuple[str, str], list[dict[str, Any]]]]:
    """Read contract slips or contract-tagged lines while preserving person-only slips."""
    records: dict[tuple[str, str], dict[str, Any]] = {}
    contract_lines: dict[tuple[str, str], list[dict[str, Any]]] = defaultdict(list)
    raw_rows = document.get("people")
    if not isinstance(raw_rows, list):
        raw_rows = document.get("employees")
    if not isinstance(raw_rows, list):
        raw_rows = []
    alias_by_payslip: dict[str, str] = {}
    row_by_payslip: dict[str, dict[str, Any]] = {}

    def add_record(alias: str, record: dict[str, Any]) -> None:
        code = row_contract_code(record)
        salary_row = row_salary_number(record)
        if not code and not salary_row:
            return
        key_part = code or f"row:{salary_row}"
        records[(alias, key_part)] = record
        nested = record.get("lines")
        if isinstance(nested, list):
            for line in nested:
                if isinstance(line, dict):
                    contract_lines[(alias, key_part)].append({**line, "alias": alias})

    for row in raw_rows:
        if not isinstance(row, dict) or not row.get("alias"):
            continue
        alias = str(row["alias"])
        if row.get("payslip_id") is not None:
            alias_by_payslip[str(row["payslip_id"])] = alias
            row_by_payslip[str(row["payslip_id"])] = row
        add_record(alias, row)
        nested_contracts = row.get("contracts")
        if isinstance(nested_contracts, list):
            for contract in nested_contracts:
                if isinstance(contract, dict):
                    add_record(alias, contract)

    flat = document.get("lines")
    if isinstance(flat, list) and flat:
        for line in flat:
            if not isinstance(line, dict):
                continue
            alias = str(line.get("alias") or alias_by_payslip.get(str(line.get("payslip_id")), ""))
            if not alias:
                continue
            code = row_contract_code(line)
            salary_row = row_salary_number(line)
            if not code and not salary_row and line.get("payslip_id") is not None:
                slip = row_by_payslip.get(str(line["payslip_id"]))
                if slip:
                    code = row_contract_code(slip)
                    salary_row = row_salary_number(slip)
            if code or salary_row:
                key_part = code or f"row:{salary_row}"
                contract_lines[(alias, key_part)].append({**line, "alias": alias})
    else:
        for alias, alias_lines in lines_by_alias.items():
            for line in alias_lines:
                code = row_contract_code(line)
                salary_row = row_salary_number(line)
                if code or salary_row:
                    key_part = code or f"row:{salary_row}"
                    contract_lines[(alias, key_part)].append(line)
    return records, contract_lines


def matching_system_contract(alias: str, expected_contract: dict[str, Any],
                             records: dict[tuple[str, str], dict[str, Any]],
                             lines: dict[tuple[str, str], list[dict[str, Any]]]) -> tuple[dict[str, Any] | None, list[dict[str, Any]]]:
    code = str(expected_contract.get("contract", ""))
    salary_row = str(expected_contract.get("salary_row", ""))
    candidates = [code, f"{alias}:{code}", f"row:{salary_row}"]
    for key_part in candidates:
        if (alias, key_part) in records:
            record = records[(alias, key_part)]
            return record, record.get("lines", []) if isinstance(record.get("lines"), list) else lines.get((alias, key_part), [])
        if (alias, key_part) in lines:
            return {"alias": alias}, lines[(alias, key_part)]
    # Some readbacks put an arbitrary contract ID in the identity but retain SALARY row attribution.
    for (candidate_alias, key_part), record in records.items():
        if candidate_alias == alias and row_salary_number(record) == salary_row:
            return record, record.get("lines", []) if isinstance(record.get("lines"), list) else lines.get((alias, key_part), [])
    return None, []


def line_code(line: dict[str, Any]) -> str:
    return str(line.get("line_type", line.get("line_kind", line.get("line_code", ""))))


def line_amount(line: dict[str, Any]) -> Decimal:
    value = line.get("amount", line.get("exact_amount", "0"))
    parsed = amount(value, "system line")
    return parsed if parsed is not None else Decimal(0)


def line_quantity_hours(line: dict[str, Any]) -> Decimal | None:
    """Normalize an optional system-line quantity to decimal hours."""
    value = line.get("quantity_hours")
    if value is not None:
        return amount(value, "system line quantity_hours")
    value = line.get("quantity_seconds")
    if value is not None:
        return Decimal(str(value or 0)) / Decimal(3600)
    quantity = line.get("quantity")
    if isinstance(quantity, dict):
        if quantity.get("hours") is not None:
            return amount(quantity["hours"], "system line quantity.hours")
        if quantity.get("seconds") is not None:
            return Decimal(str(quantity["seconds"] or 0)) / Decimal(3600)
    return None


def actual_quantity_hours(lines: list[dict[str, Any]]) -> Decimal | None:
    if not lines:
        return Decimal(0)
    quantities = [line_quantity_hours(line) for line in lines]
    if any(value is None for value in quantities):
        return None
    return sum((value for value in quantities if value is not None), Decimal(0))


def actual_for(
    category: str,
    person: dict[str, Any] | None,
    lines: list[dict[str, Any]],
    line_map: dict[str, list[str]],
) -> tuple[Decimal | None, list[dict[str, Any]], str | None]:
    if person is None:
        return None, [], "system person is missing"
    if category in {"gross", "net", "total_deductions", "bank_net"}:
        person_field = {"total_deductions": "deductions", "bank_net": "net"}.get(category, category)
        slips = person_rows(person)
        if len(slips) > 1:
            values = [amount(row.get(person_field), f"{category} for {person.get('alias')}") for row in slips]
            parsed = sum((value for value in values if value is not None), Decimal(0)) if any(value is not None for value in values) else None
        else:
            parsed = amount(person.get(person_field), f"{category} for {person.get('alias')}")
        return parsed, [], None if parsed is not None else f"system person has no {category} total"
    if category == "social_security" and any("ss_employee_amount" in row for row in person_rows(person)) and not any(line_code(line) in line_map.get(category, []) for line in lines):
        ss_values = [amount(row.get("ss_employee_amount"), f"SS for {person.get('alias')}") for row in person_rows(person)]
        parsed = sum((value for value in ss_values if value is not None), Decimal(0)) if any(value is not None for value in ss_values) else None
        return parsed if parsed is not None else Decimal(0), [], None
    codes = line_map.get(category)
    if codes is None and category in NON_LINE_CATEGORIES:
        return None, [], "balance-only category is not represented by payslip lines"
    if codes is None:
        return None, [], "no line-type mapping is defined for this expected category"
    selected = [line for line in lines if line_code(line) in codes]
    total = sum((line_amount(line) for line in selected), Decimal(0))
    return total, selected, None


def dec_delta(actual: Decimal | None, expected: Decimal | None) -> Decimal | None:
    return None if actual is None or expected is None else actual - expected


def period_month(record: dict[str, Any]) -> str | None:
    """Return YYYY-MM from a slip period field used by free-date cycle readbacks."""
    for key in ("period_ref", "period", "month", "accounting_period", "period_start", "start_date"):
        value = record.get(key)
        if isinstance(value, dict):
            value = (value.get("period_ref") or value.get("start_date") or value.get("start")
                     or value.get("period_start"))
        if value in (None, ""):
            continue
        text = str(value)
        if len(text) >= 7 and text[:4].isdigit() and text[4] == "-" and text[5:7].isdigit():
            return text[:7]
    return None


def cycle_slip_lines(alias: str, record: dict[str, Any], person: dict[str, Any] | None,
                     month: str, document: dict[str, Any],
                     lines_by_alias: dict[str, list[dict[str, Any]]]) -> list[dict[str, Any]]:
    nested = record.get("lines")
    if isinstance(nested, list):
        return [line for line in nested if isinstance(line, dict)]
    alias_lines = lines_by_alias.get(alias, [])
    payslip_id = record.get("payslip_id")
    if payslip_id is not None:
        matched = [line for line in alias_lines if str(line.get("payslip_id")) == str(payslip_id)]
        if matched or any(line.get("payslip_id") is not None for line in alias_lines):
            return matched
    month_lines = [line for line in alias_lines if period_month(line) == month]
    if month_lines:
        return month_lines
    if person is not None and len(person_rows(person)) == 1:
        return alias_lines
    return []


def system_settlements(document: dict[str, Any], people: dict[str, dict[str, Any]]) -> dict[str, dict[str, Any]]:
    """Read optional P-12 rows by alias (or correlate person_id from the slip readback)."""
    alias_by_person_id: dict[str, str] = {}
    for alias, person in people.items():
        for row in person_rows(person):
            if row.get("person_id") is not None:
                alias_by_person_id[str(row["person_id"])] = alias

    result: dict[str, dict[str, Any]] = {}
    candidates: list[Any] = []
    for key in ("settlements", "p12_settlements", "settlement_rows"):
        value = document.get(key)
        if isinstance(value, dict):
            value = value.get("rows") or value.get("settlements") or [value]
        if isinstance(value, list):
            candidates.extend(value)
    single = document.get("settlement")
    if isinstance(single, dict):
        candidates.append(single)

    for alias, person in people.items():
        for row in person_rows(person):
            nested = row.get("settlement")
            if isinstance(nested, dict):
                candidates.append({**nested, "alias": nested.get("alias") or alias})

    for item in candidates:
        if not isinstance(item, dict):
            continue
        record = item.get("settlement") if isinstance(item.get("settlement"), dict) else item
        alias = record.get("alias") or item.get("alias")
        if not alias and record.get("person_id") is not None:
            alias = alias_by_person_id.get(str(record["person_id"]))
        if alias:
            result[str(alias)] = record
    return result


def settlement_actual(category: str, record: dict[str, Any] | None,
                      line_map: dict[str, list[str]]) -> tuple[Decimal | None, list[dict[str, Any]], str | None]:
    if record is None:
        return None, [], "system P-12 settlement is missing"
    fields = {
        "gross": ("gross", "gross_total", "total_gross"),
        "advance_recovery": ("advance_recovery", "advance_repayment", "advances_recovered"),
        "other_deductions": ("other_deductions", "manual_deductions"),
        "social_security": ("social_security", "ss_employee_amount", "ss_employee"),
        "income_tax": ("income_tax", "tax"),
        "net": ("net_payable", "net", "settled_net"),
    }
    for field in fields.get(category, ()):
        if record.get(field) not in (None, ""):
            return amount(record[field], f"P-12 {category} for {record.get('alias', 'person')}"), [], None
    nested = record.get("lines") or record.get("settlement_lines") or record.get("components")
    if isinstance(nested, list):
        codes = line_map.get(category, [])
        if category == "other_deductions" and not codes:
            codes = ["manual_deduction", "other_deduction", "settlement_component"]
        selected = [line for line in nested if isinstance(line, dict) and line_code(line) in codes]
        if selected:
            return sum((line_amount(line) for line in selected), Decimal(0)), selected, None
    return None, [], f"P-12 settlement has no {category} amount or mapped line"


def compare_cycle_halves(expected: dict[str, Any], payslips: dict[str, Any],
                         people: dict[str, dict[str, Any]],
                         lines_by_alias: dict[str, list[dict[str, Any]]],
                         line_map: dict[str, list[str]]) -> dict[str, Any]:
    rows: list[dict[str, Any]] = []
    cycle_line_map = dict(line_map)
    cycle_line_map.setdefault("public_holiday_work", cycle_line_map.get("holiday", ["holiday_work", "public_holiday", "holiday"]))
    cycle_line_map.setdefault("other_deductions", ["manual_deduction", "other_deduction", "settlement_component"])
    for employee in expected_employees(expected):
        alias = str(employee["alias"])
        person = people.get(alias)
        monthly = employee.get("monthly_payslip_lines")
        if not isinstance(monthly, dict):
            continue
        records = [] if person is None else person_rows(person)
        for month, categories in monthly.items():
            month_records = [row for row in records if period_month(row) == month]
            if len(monthly) == 1 and not month_records and len(records) == 1:
                month_records = records
            for category, sides in categories.items():
                workbook_detail = sides.get("workbook", {})
                rule_detail = sides.get("system_by_written_rule", {})
                workbook = amount(workbook_detail.get("amount"), f"{alias}/{month}/{category}/workbook")
                rule = amount(rule_detail.get("amount"), f"{alias}/{month}/{category}/system_by_written_rule")
                actual_parts: list[Decimal | None] = []
                selected: list[dict[str, Any]] = []
                for record in month_records:
                    slip_lines = cycle_slip_lines(alias, record, person, month, payslips, lines_by_alias)
                    actual, used, _ = actual_for(category, record, slip_lines, cycle_line_map)
                    actual_parts.append(actual)
                    selected.extend(used)
                actual = (sum((part for part in actual_parts if part is not None), Decimal(0))
                          if actual_parts and all(part is not None for part in actual_parts) else None)
                wb_delta, rule_delta = dec_delta(actual, workbook), dec_delta(actual, rule)
                rows.append({
                    "alias": alias, "month": month, "category": category,
                    "workbook_expected": money(workbook), "written_rule_expected": money(rule),
                    "system_actual": money(actual), "delta_vs_workbook": money(wb_delta),
                    "delta_vs_written_rule": money(rule_delta),
                    "status_vs_workbook": ("missing_system_half" if not month_records else
                        "not_comparable" if actual is None else "match" if wb_delta == 0 else "differs"),
                    "status_vs_written_rule": ("missing_system_half" if not month_records else
                        "not_comparable" if actual is None else "match" if rule_delta == 0 else "differs"),
                    "not_comparable_reason": "system person is missing" if person is None else
                        "no payslip row matched this calendar-month half" if not month_records else None,
                    "system_line_types": sorted({line_code(line) for line in selected}),
                    **({"workbook_quantity_hours": workbook_detail.get("quantity_hours"),
                       "written_rule_quantity_hours": rule_detail.get("quantity_hours"),
                       "system_quantity_hours": money(actual_quantity_hours(selected))}
                       if "quantity_hours" in workbook_detail or "quantity_hours" in rule_detail else {}),
                })
    return {"rows": len(rows),
            "status_vs_workbook": dict(sorted(Counter(row["status_vs_workbook"] for row in rows).items())),
            "status_vs_written_rule": dict(sorted(Counter(row["status_vs_written_rule"] for row in rows).items())),
            "half_rows": rows}


def compare_cycle_settlements(expected: dict[str, Any], settlements: dict[str, dict[str, Any]],
                              line_map: dict[str, list[str]]) -> dict[str, Any]:
    rows: list[dict[str, Any]] = []
    for employee in expected_employees(expected):
        alias = str(employee["alias"])
        settlement = employee.get("settlement")
        if not isinstance(settlement, dict):
            continue
        record = settlements.get(alias)
        for category, sides in settlement.get("lines", {}).items():
            workbook_detail = sides.get("workbook", {})
            rule_detail = sides.get("system_by_written_rule", {})
            workbook = amount(workbook_detail.get("amount"), f"{alias}/P12/{category}/workbook")
            rule = amount(rule_detail.get("amount"), f"{alias}/P12/{category}/system_by_written_rule")
            actual, selected, not_comparable = settlement_actual(category, record, line_map)
            wb_delta, rule_delta = dec_delta(actual, workbook), dec_delta(actual, rule)
            rows.append({
                "alias": alias, "category": category,
                "workbook_expected": money(workbook), "written_rule_expected": money(rule),
                "system_actual": money(actual), "delta_vs_workbook": money(wb_delta),
                "delta_vs_written_rule": money(rule_delta),
                "status_vs_workbook": ("missing_system_settlement" if record is None else
                    "not_comparable" if actual is None else "match" if wb_delta == 0 else "differs"),
                "status_vs_written_rule": ("missing_system_settlement" if record is None else
                    "not_comparable" if actual is None else "match" if rule_delta == 0 else "differs"),
                "not_comparable_reason": not_comparable,
                "system_line_types": sorted({line_code(line) for line in selected}),
            })
    return {"rows": len(rows),
            "status_vs_workbook": dict(sorted(Counter(row["status_vs_workbook"] for row in rows).items())),
            "status_vs_written_rule": dict(sorted(Counter(row["status_vs_written_rule"] for row in rows).items())),
            "settlement_rows": rows}


def compare(expected: dict[str, Any], payslips: dict[str, Any], line_map: dict[str, list[str]]) -> dict[str, Any]:
    employees = expected_employees(expected)
    people = system_people(payslips)
    lines_by_alias = system_lines(payslips, people)
    is_free_date_cycle = expected.get("monthly_close", {}).get("cycle_mode") == "free_date"
    settlements = system_settlements(payslips, people) if is_free_date_cycle else {}
    cycle_line_map = dict(line_map)
    if is_free_date_cycle:
        cycle_line_map.setdefault("public_holiday_work", cycle_line_map.get("holiday", ["holiday_work", "public_holiday", "holiday"]))
        cycle_line_map.setdefault("other_deductions", ["manual_deduction", "other_deduction", "settlement_component"])
    rows: list[dict[str, Any]] = []
    category_counts: Counter[str] = Counter()
    for employee in employees:
        alias = str(employee["alias"])
        person = people.get(alias)
        oracle = parse_expected(employee)
        for category, sources in oracle.items():
            workbook_row = sources.get("workbook", {})
            rule_row = sources.get("system_by_written_rule", {})
            workbook = amount(workbook_row.get("amount"), f"{alias}/{category}/workbook")
            written_rule = amount(rule_row.get("amount"), f"{alias}/{category}/system_by_written_rule")
            actual, selected, not_comparable = actual_for(category, person, lines_by_alias.get(alias, []), cycle_line_map)
            if is_free_date_cycle and category in {"net", "advance_recovery", "other_deductions"}:
                actual, selected, not_comparable = settlement_actual(category, settlements.get(alias), cycle_line_map)
            workbook_delta = dec_delta(actual, workbook)
            rule_delta = dec_delta(actual, written_rule)
            quantity_fields: dict[str, Any] = {}
            if "quantity_hours" in workbook_row or "quantity_hours" in rule_row:
                workbook_quantity = amount(workbook_row.get("quantity_hours"), f"{alias}/{category}/workbook quantity")
                written_rule_quantity = amount(rule_row.get("quantity_hours"), f"{alias}/{category}/written-rule quantity")
                actual_quantity = actual_quantity_hours(selected)
                quantity_status = ("missing_system_person" if person is None else
                                   "not_comparable" if actual_quantity is None else
                                   "match" if actual_quantity == workbook_quantity else "differs")
                quantity_fields = {
                    "workbook_expected_quantity_hours": money(workbook_quantity),
                    "written_rule_expected_quantity_hours": money(written_rule_quantity),
                    "system_actual_quantity_hours": money(actual_quantity),
                    "delta_vs_workbook_quantity_hours": money(dec_delta(actual_quantity, workbook_quantity)),
                    "delta_vs_written_rule_quantity_hours": money(dec_delta(actual_quantity, written_rule_quantity)),
                    "quantity_status": quantity_status,
                }
            if person is None:
                status = "missing_system_person"
            elif workbook is None:
                status = "no_workbook_amount"
            elif actual is None:
                status = "not_comparable"
            elif workbook_delta == 0:
                status = "match"
            else:
                status = "differs"
            category_counts[f"{category}:{status}"] += 1
            comparison_row = {
                "alias": alias,
                "category": category,
                "workbook_expected": money(workbook),
                "written_rule_expected": money(written_rule),
                "system_actual": money(actual),
                "delta_vs_workbook": money(workbook_delta),
                "delta_vs_written_rule": money(rule_delta),
                "status": status,
                "not_comparable_reason": not_comparable,
                "workbook_sources": workbook_row.get("sources", []),
                "written_rule_sources": rule_row.get("sources", []),
                "system_line_ids": [str(line.get("id")) for line in selected if line.get("id") is not None],
                "system_line_types": sorted({line_code(line) for line in selected}),
                "system_lines": [{
                    "line_type": line_code(line),
                    "quantity": line.get("quantity"),
                    "quantity_seconds": line.get("quantity_seconds"),
                    "quantity_hours": line.get("quantity_hours"),
                    "unit_rate": line.get("unit_rate"),
                    "multiplier": line.get("multiplier", line.get("observed_multiplier_from_amount_vs_base_unit_rate")),
                    "amount": money(line_amount(line)),
                    "line_id": line.get("id"),
                    "trace_id": line.get("trace_id"),
                } for line in selected],
                **quantity_fields,
                "payslip": None if person is None else {
                    "id": person.get("payslip_id", person.get("payslip_id")),
                    "status": person.get("status"),
                    "gross": person.get("gross"),
                    "deductions": person.get("deductions"),
                    "ss_employee_amount": person.get("ss_employee_amount"),
                    "net": person.get("net"),
                },
            }
            decision = workbook_row.get("decided_difference")
            if decision and workbook is not None and written_rule is not None and workbook != written_rule:
                comparison_row["oracle_difference_classification"] = f"source_inconsistency (decided, {decision})"
                comparison_row["oracle_difference_decision"] = decision
                comparison_row["delta_workbook_vs_written_rule"] = money(workbook - written_rule)
            rows.append(comparison_row)

    system_only_aliases = sorted(set(people) - {str(employee["alias"]) for employee in employees})
    workbook_diff_rows = [row for row in rows if row["status"] == "differs" and row["delta_vs_workbook"] is not None]
    workbook_diff_rows.sort(key=lambda row: (abs(Decimal(row["delta_vs_workbook"])), row["alias"], row["category"]), reverse=True)
    report = {
        "schema_version": 1,
        "client": expected.get("client"),
        "period": expected.get("period", payslips.get("period")),
        "database": payslips.get("database"),
        "payroll_run_id": payslips.get("payroll_run_id", payslips.get("run_id")),
        "run_status": payslips.get("run_status"),
        "expected_employee_count": len(employees),
        "system_employee_count": len(people),
        "missing_system_aliases": sorted({str(employee["alias"]) for employee in employees} - set(people)),
        "system_only_aliases": system_only_aliases,
        "counts": {
            "rows": len(rows),
            "status": dict(sorted(Counter(row["status"] for row in rows).items())),
            "by_category": {category: dict(sorted((status.split(":", 1)[1], count) for status, count in category_counts.items() if status.startswith(f"{category}:"))) for category in sorted({row["category"] for row in rows})},
        },
        "top_differences": workbook_diff_rows[:25],
        "rows": rows,
    }
    decided_rows = [row for row in rows if row.get("oracle_difference_classification")]
    if decided_rows:
        report["decided_source_inconsistencies"] = {
            "count": len(decided_rows),
            "classification": "source_inconsistency (decided, PD-383)",
            "rows": [{"alias": row["alias"], "category": row["category"], "decision": row["oracle_difference_decision"],
                      "workbook_expected": row["workbook_expected"], "written_rule_expected": row["written_rule_expected"],
                      "delta_workbook_vs_written_rule": row["delta_workbook_vs_written_rule"]} for row in decided_rows],
        }
    if is_free_date_cycle:
        report["monthly_half_comparisons"] = compare_cycle_halves(expected, payslips, people, lines_by_alias, line_map)
        report["settlement_comparisons"] = compare_cycle_settlements(expected, settlements, cycle_line_map)
    if any(isinstance(employee.get("contracts"), list) for employee in employees):
        contract_records, contract_lines_by_key = system_contract_data(payslips, people, lines_by_alias)
        contract_rows: list[dict[str, Any]] = []
        contract_counts: Counter[str] = Counter()
        for employee in employees:
            alias = str(employee["alias"])
            for expected_contract in employee.get("contracts", []):
                contract_code = str(expected_contract.get("contract", ""))
                salary_row = expected_contract.get("salary_row")
                system_contract, contract_lines = matching_system_contract(
                    alias, expected_contract, contract_records, contract_lines_by_key)
                oracle = parse_expected(expected_contract)
                for category, sides in oracle.items():
                    workbook_row = sides.get("workbook", {})
                    rule_row = sides.get("system_by_written_rule", {})
                    workbook = amount(workbook_row.get("amount"), f"{alias}:{contract_code}/{category}/workbook")
                    written_rule = amount(rule_row.get("amount"), f"{alias}:{contract_code}/{category}/system_by_written_rule")
                    if system_contract is None:
                        actual, selected = None, []
                        status = "aggregate_only"
                        not_comparable = "system readback has a person aggregate but no identifiable per-contract slip or contract-tagged lines"
                    else:
                        actual, selected, not_comparable = actual_for(category, system_contract, contract_lines, line_map)
                        if actual is None:
                            status = "not_comparable"
                        elif workbook is not None and actual == workbook:
                            status = "match"
                        else:
                            status = "differs"
                    workbook_delta = dec_delta(actual, workbook)
                    rule_delta = dec_delta(actual, written_rule)
                    contract_counts[status] += 1
                    contract_rows.append({
                        "alias": alias,
                        "contract": contract_code,
                        "salary_row": salary_row,
                        "category": category,
                        "workbook_expected": money(workbook),
                        "written_rule_expected": money(written_rule),
                        "system_actual": money(actual),
                        "delta_vs_workbook": money(workbook_delta),
                        "delta_vs_written_rule": money(rule_delta),
                        "status": status,
                        "not_comparable_reason": not_comparable,
                        "workbook_sources": workbook_row.get("sources", []),
                        "written_rule_sources": rule_row.get("sources", []),
                        "system_line_ids": [str(line.get("id")) for line in selected if line.get("id") is not None],
                        "system_line_types": sorted({line_code(line) for line in selected}),
                    })
        report["contract_comparisons"] = {
            "mode": "per_contract_when_identified; person aggregate still compared in rows",
            "rows": len(contract_rows),
            "status": dict(sorted(contract_counts.items())),
            "contract_rows": contract_rows,
        }
    return report


def markdown(report: dict[str, Any], expected_path: Path, payslip_path: Path) -> str:
    lines = [
        "# Payslip comparison",
        "",
        f"Client: `{report.get('client') or 'unspecified'}` · period: `{report.get('period') or 'unspecified'}` · database: `{report.get('database') or 'unspecified'}` · payroll run: `{report.get('payroll_run_id') or 'unspecified'}` · status: `{report.get('run_status') or 'unspecified'}`.",
        "",
        f"Expected source: `{expected_path}`. System readback: `{payslip_path}`.",
        "",
        f"Compared {report['counts']['rows']} alias/category rows for {report['expected_employee_count']} expected employees and {report['system_employee_count']} system employees.",
        "",
        "## Counts by status",
        "",
        "| Status | Rows |",
        "|---|---:|",
    ]
    for status, count in report["counts"]["status"].items():
        lines.append(f"| `{status}` | {count} |")
    lines += ["", "## Counts by category", "", "| Category | Compared rows | Match | Differs | Other |", "|---|---:|---:|---:|---:|"]
    for category, counts in report["counts"]["by_category"].items():
        compared = sum(counts.values())
        other = compared - counts.get("match", 0) - counts.get("differs", 0)
        lines.append(f"| `{category}` | {compared} | {counts.get('match', 0)} | {counts.get('differs', 0)} | {other} |")
    quantity_rows = [row for row in report["rows"] if "quantity_status" in row]
    if quantity_rows:
        quantity_counts = Counter(row["quantity_status"] for row in quantity_rows)
        lines += ["", "## Component quantity comparisons", "",
                  "Expected component hours are compared with the mapped payslip lines; money remains compared independently above.", "",
                  "| Status | Rows |", "|---|---:|"]
        for status, count in sorted(quantity_counts.items()):
            lines.append(f"| `{status}` | {count} |")
        lines += ["", "| Alias | Component | Workbook h | Written-rule h | System h | Δ workbook | Δ written rule | Status |",
                  "|---|---|---:|---:|---:|---:|---:|---|"]
        for row in quantity_rows:
            lines.append(f"| {row['alias']} | `{row['category']}` | {row['workbook_expected_quantity_hours'] or '—'} | "
                         f"{row['written_rule_expected_quantity_hours'] or '—'} | {row['system_actual_quantity_hours'] or '—'} | "
                         f"{row['delta_vs_workbook_quantity_hours'] or '—'} | {row['delta_vs_written_rule_quantity_hours'] or '—'} | `{row['quantity_status']}` |")
    decided = report.get("decided_source_inconsistencies")
    if isinstance(decided, dict):
        lines += ["", "## Decided workbook/source differences", "",
                  f"{decided['count']} expected line differences are classified `{decided['classification']}`; these rows compare workbook formula values with the separately computed written-rule oracle.", "",
                  "| Alias | Category | Decision | Workbook JOD | Written-rule JOD | Workbook − written rule JOD |",
                  "|---|---|---|---:|---:|---:|"]
        for row in decided["rows"]:
            lines.append(f"| {row['alias']} | `{row['category']}` | {row['decision']} | {row['workbook_expected']} | {row['written_rule_expected']} | {row['delta_workbook_vs_written_rule']} |")
    lines += ["", "## Top differences against workbook amount", "", "| Alias | Category | Workbook JOD | Written-rule JOD | System JOD | System − workbook JOD | Status |", "|---|---|---:|---:|---:|---:|---|"]
    differences = report["top_differences"]
    if differences:
        for row in differences:
            lines.append(f"| {row['alias']} | `{row['category']}` | {row['workbook_expected']} | {row['written_rule_expected']} | {row['system_actual']} | {row['delta_vs_workbook']} | `{row['status']}` |")
    else:
        lines.append("| — | — | — | — | — | — | No workbook amount differences. |")
    lines += ["", "## All rows", "", "| Alias | Category | Workbook JOD | Written-rule JOD | System JOD | Δ workbook | Δ written rule | Status | System lines |", "|---|---|---:|---:|---:|---:|---:|---|---|"]
    for row in report["rows"]:
        actual_lines = ", ".join(f"{line['line_type']}={line['amount']}" for line in row["system_lines"]) or row["not_comparable_reason"] or "—"
        lines.append(f"| {row['alias']} | `{row['category']}` | {row['workbook_expected'] or '—'} | {row['written_rule_expected'] or '—'} | {row['system_actual'] or '—'} | {row['delta_vs_workbook'] or '—'} | {row['delta_vs_written_rule'] or '—'} | `{row['status']}` | {actual_lines} |")
    if report["missing_system_aliases"]:
        lines += ["", "Missing system aliases: " + ", ".join(report["missing_system_aliases"]) + "."]
    if report["system_only_aliases"]:
        lines += ["", "System-only aliases: " + ", ".join(report["system_only_aliases"]) + "."]
    contract_report = report.get("contract_comparisons")
    if isinstance(contract_report, dict):
        lines += ["", "## Per-contract comparisons", "",
                  f"Mode: `{contract_report['mode']}`; rows: {contract_report['rows']}; statuses: " +
                  ", ".join(f"{status}={count}" for status, count in contract_report["status"].items()) + "."]
        lines += ["", "| Alias | Contract | SALARY row | Category | Workbook JOD | Written-rule JOD | System JOD | Status |",
                  "|---|---|---:|---|---:|---:|---:|---|"]
        for row in contract_report["contract_rows"]:
            lines.append(f"| {row['alias']} | {row['contract']} | {row['salary_row']} | `{row['category']}` | "
                         f"{row['workbook_expected'] or '—'} | {row['written_rule_expected'] or '—'} | "
                         f"{row['system_actual'] or '—'} | `{row['status']}` |")
    lines.append("")
    return "\n".join(lines)


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--expected", required=True, type=Path)
    parser.add_argument("--payslips", required=True, type=Path)
    parser.add_argument("--out-dir", type=Path)
    parser.add_argument("--json-out", type=Path)
    parser.add_argument("--markdown-out", type=Path)
    parser.add_argument("--line-map", type=Path, help="Optional JSON object of category to system line-type list.")
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    expected = read_object(args.expected)
    payslips = read_object(args.payslips)
    line_map = dict(DEFAULT_LINE_MAP)
    if args.line_map:
        overrides = read_object(args.line_map)
        for category, values in overrides.items():
            if not isinstance(category, str) or not isinstance(values, list) or any(not isinstance(value, str) for value in values):
                raise ValueError("line-map entries must be category keys with arrays of line-type strings")
            line_map[category] = values
    report = compare(expected, payslips, line_map)
    text = markdown(report, args.expected, args.payslips)
    json_path = args.json_out or (args.out_dir / "comparison.json" if args.out_dir else None)
    markdown_path = args.markdown_out or (args.out_dir / "comparison.md" if args.out_dir else None)
    if not json_path or not markdown_path:
        raise ValueError("Provide --out-dir or both --json-out and --markdown-out")
    json_path.parent.mkdir(parents=True, exist_ok=True)
    markdown_path.parent.mkdir(parents=True, exist_ok=True)
    json_path.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    markdown_path.write_text(text, encoding="utf-8")
    print(json.dumps({"json": str(json_path), "markdown": str(markdown_path), "counts": report["counts"]}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
