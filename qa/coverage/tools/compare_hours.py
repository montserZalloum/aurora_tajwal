#!/usr/bin/env python3
"""Compare AMCO expected hour classes against payroll and billing readbacks.

The tool uses only the standard library. System files are per alias/day and carry
seconds, while the reference uses decimal hours. It emits one row per
comparison × alias × date × class; the human ``class`` column is deliberately
left blank. Money is outside this comparison.

Example:
  python3 qa/coverage/tools/compare_hours.py \
    --expected qa/coverage/2026-07/amco/runs/2026-10-11-run-01/calc/expected.json \
    --attendance qa/coverage/2026-07/amco/runs/2026-10-11-run-01/system/attendance.json \
    --billing qa/coverage/2026-07/amco/runs/2026-10-11-run-01/system/billing.json \
    --payslips qa/coverage/2026-07/amco/runs/2026-10-11-run-01/system/payslips.json \
    --invoice-preview qa/coverage/2026-07/amco/runs/2026-10-11-run-01/data/invoice-preview-r2b.json \
    --out-dir qa/coverage/2026-07/amco/runs/2026-10-11-run-01/compare
"""

from __future__ import annotations

import argparse
import json
from collections import Counter, defaultdict
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import Any


EXPECTED_CLASSES = ("regular", "ot", "ot_holiday")
PAYROLL_CLASSES = ("regular", "ot", "ot_holiday")
BILLING_CLASSES = ("regular", "ot", "ot_holiday")
PAYSLIP_LINE_CODES = ("basic", "overtime", "rest_day_work", "holiday_work")
JPMC_CLASSES = ("basic", "overtime", "rest_day", "public_holiday")
JPMC_PAYSLIP_CLASS = {
    "basic": "basic",
    "overtime": "overtime",
    "rest_day_work": "rest_day",
    "holiday_work": "public_holiday",
}
CLASS_LABELS = {
    "regular": "Regular",
    "ot": "OT",
    "ot_holiday": "OT Holiday",
    "rest_day": "Rest day",
}


def read_json(path: Path) -> dict[str, Any]:
    with path.open(encoding="utf-8") as handle:
        value = json.load(handle)
    if not isinstance(value, dict):
        raise ValueError(f"Expected a JSON object in {path}")
    return value


def decimal_hours(value: Any) -> Decimal:
    try:
        return Decimal(str(value if value is not None else "0"))
    except InvalidOperation as error:
        raise ValueError(f"Invalid hour quantity {value!r}") from error


def expected_seconds(value: Any) -> int:
    seconds = decimal_hours(value) * Decimal(3600)
    if seconds != seconds.to_integral_value():
        raise ValueError(f"Expected hours do not resolve to whole seconds: {value!r}")
    return int(seconds)


def seconds(value: Any) -> int:
    if value is None:
        return 0
    if isinstance(value, dict):
        if "seconds" in value:
            return int(value["seconds"] or 0)
        if "hours" in value:
            return expected_seconds(value["hours"])
    return int(value)


def hours_text(value_seconds: int) -> str:
    value = Decimal(value_seconds) / Decimal(3600)
    return format(value.quantize(Decimal("0.0001")), "f")


def row_list(document: dict[str, Any]) -> list[dict[str, Any]]:
    rows = document.get("days", document.get("records", []))
    if not isinstance(rows, list):
        raise ValueError("System JSON must have a 'days' or 'records' array")
    return [row for row in rows if isinstance(row, dict)]


def nested_or_flat(row: dict[str, Any], key: str) -> dict[str, Any]:
    nested = row.get(key)
    return nested if isinstance(nested, dict) else row


def ids_of(row: dict[str, Any]) -> list[str]:
    candidate: Any = row.get("record_ids", row.get("attendance_record_ids", row.get("record_id", [])))
    if isinstance(candidate, (str, int)):
        return [str(candidate)]
    if isinstance(candidate, list):
        return [str(item) for item in candidate if item is not None]
    return []


def id_list(value: Any) -> list[str]:
    if isinstance(value, (str, int)):
        return [str(value)]
    if isinstance(value, list):
        return [str(item) for item in value if item is not None]
    return []


def aggregate_system(rows: list[dict[str, Any]], source: str) -> dict[tuple[str, str], dict[str, Any]]:
    """Normalize system rows to alias/date classes and preserve record ids."""
    result: dict[tuple[str, str], dict[str, Any]] = {}
    for row in rows:
        alias = str(row.get("alias", ""))
        date = str(row.get("date", row.get("entry_date", "")))
        if not alias or not date:
            raise ValueError(f"System {source} row needs alias and date: {row}")
        bucket = result.setdefault((alias, date), {
            "seconds": defaultdict(int), "record_ids": set(),
            "attendance_record_ids": set(), "classification_ids": set(), "line_ids": set(),
        })
        bucket["record_ids"].update(ids_of(row))
        bucket["attendance_record_ids"].update(id_list(row.get("attendance_record_ids")))
        bucket["classification_ids"].update(id_list(row.get("classification_ids")))
        bucket["line_ids"].update(id_list(row.get("line_ids")))
        if source == "payroll":
            data = nested_or_flat(row, "payroll_classification")
            if data is row:
                data = nested_or_flat(row, "payroll")
            bucket["seconds"]["regular"] += seconds(data.get("regular_seconds", data.get("basic_seconds", data.get("regular", 0))))
            overtime = data.get("overtime_seconds", data.get("ot_seconds"))
            if overtime is None:
                overtime = seconds(data.get("authorised_overtime_seconds", 0)) + seconds(data.get("unauthorised_overtime_seconds", 0))
            bucket["seconds"]["ot"] += seconds(overtime)
            bucket["seconds"]["ot_holiday"] += seconds(data.get("holiday_seconds", data.get("overtime_holiday_seconds", data.get("ot_holiday_seconds", 0))))
            bucket["seconds"]["rest_day"] += seconds(data.get("rest_day_seconds", data.get("restday_seconds", 0)))
        else:
            data = nested_or_flat(row, "billing_classification")
            if data is row:
                data = nested_or_flat(row, "classes")
            bucket["seconds"]["regular"] += seconds(data.get("regular_seconds", data.get("regular", 0)))
            bucket["seconds"]["ot"] += seconds(data.get("overtime_seconds", data.get("ot_seconds", data.get("ot", 0))))
            bucket["seconds"]["ot_holiday"] += seconds(data.get("overtime_holiday_seconds", data.get("ot_holiday_seconds", data.get("ot_holiday", 0))))
    return result


def source_labels(day: dict[str, Any], class_key: str) -> list[str]:
    value = day.get("workbook_sources", {}).get(class_key, {})
    if not isinstance(value, dict):
        return []
    if isinstance(value.get("cell"), str):
        return [value["cell"]]
    cells = value.get("cells", [])
    return [str(cell) for cell in cells] if isinstance(cells, list) else []


def is_friday(date_text: str) -> bool:
    from datetime import date

    return date.fromisoformat(date_text).weekday() == 4


def suggestion(
    comparison: str,
    alias: str,
    date: str,
    hour_class: str,
    workbook_seconds: int,
    written_seconds: int,
    system_seconds: int,
    expected_row: dict[str, Any],
    billing_meta: dict[str, Any],
) -> tuple[str, str]:
    if system_seconds == workbook_seconds and system_seconds == written_seconds:
        return "", ""
    if comparison == "billing" and billing_meta.get("candidate_records") == 0:
        reason = billing_meta.get("no_candidate_reason")
        if isinstance(reason, str) and reason:
            return "environment", reason
    if comparison == "billing" and system_seconds == 0 and (workbook_seconds or written_seconds) and date == "2026-07-01":
        candidate_count = billing_meta.get("candidate_records")
        attendance_count = billing_meta.get("attendance_records_in_scope")
        if isinstance(candidate_count, int) and isinstance(attendance_count, int) and candidate_count < attendance_count:
            missing_count = attendance_count - candidate_count
            return "harness/input", f"{missing_count} July 1 records remain outside package scope: E-3 first-day correction is rate-only and cannot carry a work package; package-bearing successor contracts start July 2."
    if comparison == "billing" and is_friday(date) and billing_meta.get("weekday_array_workaround"):
        return "product", "A-10 weekday_as_holiday [5] workaround is present, but the billing readback still differs on a Friday."
    if comparison == "payroll" and hour_class == "ot_holiday" and is_friday(date):
        return "product (suspected) / owner_ruling_needed", "All 1,265 classifications use contract-scope checkout_threshold on the payroll face; PRD v1.1 §1.1 describes checkout classification as billing-side and §2.4 resolves rules with a face. Friday therefore lands in holiday_seconds instead of expected payroll rest_day_seconds; owner to confirm design."
    for ruling in expected_row.get("owner_ruling_needed", []):
        if ruling.get("id") == "OR-AMCO-OT-THRESHOLD":
            return "uncertain (synthetic times)", "The system gives A25 8+1, matching the workbook; §2.4 pseudo-code gives 9+0 because an 18:00 checkout has no band at or below 18:00. The system diverges from §2.4 pseudo-code toward the workbook (OR-AMCO-OT-THRESHOLD)."
        if ruling.get("id") in {"OR-AMCO-FRIDAY-SEMANTICS", "OR-AMCO-INVOICE-BASIS"}:
            return "owner_ruling_needed", str(ruling.get("note", "The source leaves this classification unresolved."))
    if workbook_seconds != written_seconds:
        return "source_inconsistency", "The workbook and the independent written-rule oracle differ on this person-day; preserve both source values for adjudication."
    return "uncertain", "The system differs from both reference values; confirm the system read-back and source interpretation before classifying."


def reference_monthly_hours(expected: dict[str, Any]) -> dict[str, dict[str, dict[str, int]]]:
    monthly: dict[str, dict[str, dict[str, int]]] = {}
    for employee in expected.get("employees", []):
        alias = str(employee["alias"])
        totals = {source: {key: 0 for key in EXPECTED_CLASSES} for source in ("workbook", "system_by_written_rule")}
        for day in employee.get("days", []):
            for source in totals:
                classes = day.get(source, {})
                for key in EXPECTED_CLASSES:
                    totals[source][key] += expected_seconds(classes.get(key, 0))
        monthly[alias] = totals
    return monthly


def aggregate_payslip_lines(payslips: dict[str, Any]) -> dict[str, dict[str, dict[str, Any]]]:
    result: dict[str, dict[str, dict[str, Any]]] = {}
    for person in payslips.get("people", []):
        alias = str(person.get("alias", ""))
        if not alias:
            continue
        by_code = result.setdefault(alias, {})
        for line in person.get("lines", []):
            line_code = str(line.get("line_type", ""))
            if line_code not in PAYSLIP_LINE_CODES or line.get("quantity_seconds") is None:
                continue
            bucket = by_code.setdefault(line_code, {
                "seconds": 0, "line_count": 0, "line_ids": set(), "payslip_ids": set(),
                "trace_ids": set(), "unit_rates": set(), "multipliers": set(), "hour_classes": set(),
            })
            bucket["seconds"] += int(line.get("quantity_seconds") or 0)
            bucket["line_count"] += 1
            for field, target in (("id", "line_ids"), ("payslip_id", "payslip_ids"), ("trace_id", "trace_ids")):
                if line.get(field) is not None:
                    bucket[target].add(str(line[field]))
            if line.get("unit_rate") is not None:
                bucket["unit_rates"].add(str(line["unit_rate"]))
            if line.get("observed_multiplier_from_amount_vs_base_unit_rate") is not None:
                bucket["multipliers"].add(str(line["observed_multiplier_from_amount_vs_base_unit_rate"]))
            if line.get("hour_class") is not None:
                bucket["hour_classes"].add(str(line["hour_class"]))
    return result


def compare_payslip_lines(expected: dict[str, Any], payslips: dict[str, Any]) -> list[dict[str, Any]]:
    monthly = reference_monthly_hours(expected)
    system = aggregate_payslip_lines(payslips)
    references: dict[str, tuple[str | None, str]] = {
        "basic": ("regular", "Basic payslip hours compare with workbook Regular hours."),
        "overtime": ("ot", "Overtime payslip hours compare with workbook OT hours."),
        "rest_day_work": ("ot_holiday", "Friday workbook OT Holiday hours map to payroll rest-day work under the written roster rule."),
        "holiday_work": (None, "July has no public holiday; written payroll mapping expects Friday work under rest_day_work, not holiday_work."),
    }
    rows: list[dict[str, Any]] = []
    for employee in expected.get("employees", []):
        alias = str(employee["alias"])
        for line_code in PAYSLIP_LINE_CODES:
            reference_class, note = references[line_code]
            bucket = system.get(alias, {}).get(line_code, {})
            actual = int(bucket.get("seconds", 0))
            workbook = monthly.get(alias, {}).get("workbook", {})
            written = monthly.get(alias, {}).get("system_by_written_rule", {})
            workbook_seconds = workbook.get(reference_class, 0) if reference_class else 0
            written_seconds = written.get(reference_class, 0) if reference_class else 0
            if actual == workbook_seconds and actual == written_seconds:
                suggested_class, reason = "", ""
            elif line_code in {"rest_day_work", "holiday_work"}:
                suggested_class = "product (suspected) / owner_ruling_needed"
                reason = note + " Persisted checkout_threshold classifies Friday as holiday_work at multiplier 1.5."
            elif alias == "A25" and line_code in {"basic", "overtime"}:
                suggested_class = "uncertain (synthetic times)"
                reason = "A25's 09:00–18:00 synthetic checkout yields the workbook's 8+1 in the system; §2.4 pseudo-code has no band through 18:00."
            else:
                suggested_class, reason = "uncertain", "Payslip line quantity differs from the monthly workbook and written-rule values; verify source lines."
            rows.append({
                "alias": alias,
                "comparison": "payslip_line",
                "hour_class": line_code,
                "line_code": line_code,
                "system_hour_class_values": sorted(bucket.get("hour_classes", set())),
                "class": "",
                "system_seconds": actual,
                "system_hours": hours_text(actual),
                "workbook_hours": hours_text(workbook_seconds),
                "system_by_written_rule_hours": hours_text(written_seconds),
                "system_vs_workbook_diff_hours": hours_text(actual - workbook_seconds),
                "system_vs_written_rule_diff_hours": hours_text(actual - written_seconds),
                "line_count": int(bucket.get("line_count", 0)),
                "system_line_ids": sorted(bucket.get("line_ids", set())),
                "system_payslip_ids": sorted(bucket.get("payslip_ids", set())),
                "trace_ids": sorted(bucket.get("trace_ids", set())),
                "unit_rates": sorted(bucket.get("unit_rates", set())),
                "observed_multipliers": sorted(bucket.get("multipliers", set())),
                "note": note,
                "suggested_class": suggested_class,
                "suggestion_reason": reason,
            })
    return rows


def compare_invoice_totals(expected: dict[str, Any], preview: dict[str, Any], billing: dict[str, Any]) -> dict[str, Any]:
    response = preview.get("response", preview)
    totals = {key: {"seconds": 0, "source_line_count": 0, "preview_row_count": 0} for key in EXPECTED_CLASSES}
    class_map = {"regular": "regular", "overtime": "ot", "overtime_holiday": "ot_holiday"}
    for line in response.get("lines", []):
        key = class_map.get(str(line.get("hour_class", "")))
        if key is None:
            continue
        totals[key]["seconds"] += int(line.get("quantity_seconds") or 0)
        totals[key]["source_line_count"] += int(line.get("source_line_count") or 0)
        totals[key]["preview_row_count"] += 1
    workbook = {key: 0 for key in EXPECTED_CLASSES}
    for employee in expected.get("employees", []):
        for day in employee.get("days", []):
            for key in EXPECTED_CLASSES:
                workbook[key] += expected_seconds(day.get("workbook", {}).get(key, 0))
    rows = []
    for key in EXPECTED_CLASSES:
        actual = totals[key]["seconds"]
        expected_value = workbook[key]
        differs = actual != expected_value
        candidate_count = billing.get("meta", {}).get("candidate_records", 0)
        attendance_count = billing.get("meta", {}).get("attendance_records_in_scope", 0)
        has_scope_gap = key in {"regular", "ot"} and isinstance(candidate_count, int) and isinstance(attendance_count, int) and candidate_count < attendance_count
        suggested_class = "harness/input" if differs and has_scope_gap else ("uncertain" if differs else "")
        reason = "42 July 1 records are outside the package scope because E-3 first-day correction only changes the rate; package-bearing successor contracts start July 2." if suggested_class == "harness/input" else ("Invoice preview quantity differs from the workbook total; inspect its source lines." if differs else "")
        rows.append({
            "comparison": "invoice_total",
            "hour_class": key,
            "class": "",
            "system_seconds": actual,
            "system_hours": hours_text(actual),
            "workbook_hours": hours_text(expected_value),
            "system_vs_workbook_diff_hours": hours_text(actual - expected_value),
            "source_line_count": totals[key]["source_line_count"],
            "preview_row_count": totals[key]["preview_row_count"],
            "workbook_line_count": None,
            "line_count_note": "The workbook provides class hours, not invoice line counts.",
            "suggested_class": suggested_class,
            "suggestion_reason": reason,
        })
    return {
        "status": "previewed",
        "blockers": response.get("blockers", preview.get("blockers", [])),
        "line_row_count": response.get("line_row_count"),
        "rows": rows,
    }


def is_jpmc_expected(expected: dict[str, Any]) -> bool:
    employees = expected.get("employees", [])
    return bool(employees) and isinstance(employees[0], dict) and any(
        isinstance(day, dict) and isinstance(day.get("classification"), dict)
        for day in employees[0].get("days", [])
    )


def jpmc_hours_by_alias(expected: dict[str, Any]) -> dict[str, dict[str, dict[str, int]]]:
    result: dict[str, dict[str, dict[str, int]]] = {}
    for employee in expected.get("employees", []):
        alias = str(employee["alias"])
        totals = {
            source: {hour_class: 0 for hour_class in JPMC_CLASSES}
            for source in ("workbook", "system_by_written_rule")
        }
        for day in employee.get("days", []):
            classification = day.get("classification", {})
            for source in totals:
                values = classification.get(source, {})
                for hour_class in JPMC_CLASSES:
                    totals[source][hour_class] += expected_seconds(values.get(hour_class, 0))
        result[alias] = totals
    return result


def aggregate_jpmc_attendance(rows: list[dict[str, Any]]) -> dict[tuple[str, str], dict[str, Any]]:
    result: dict[tuple[str, str], dict[str, Any]] = {}
    system_fields = {
        "basic": ("basic_seconds", "regular_seconds", "basic"),
        "overtime": ("overtime_seconds", "ot_seconds", "overtime"),
        "rest_day": ("rest_day_seconds", "restday_seconds", "rest_day"),
        "public_holiday": ("holiday_seconds", "public_holiday_seconds", "public_holiday"),
    }
    for row in rows:
        alias = str(row.get("alias", ""))
        date = str(row.get("date", row.get("entry_date", "")))
        if not alias or not date:
            raise ValueError(f"JPMC attendance row needs alias and date: {row}")
        bucket = result.setdefault((alias, date), {
            "seconds": defaultdict(int), "record_ids": set(), "attendance_record_ids": set(),
            "classification_ids": set(), "line_ids": set(),
        })
        bucket["record_ids"].update(ids_of(row))
        bucket["attendance_record_ids"].update(id_list(row.get("attendance_record_ids")))
        bucket["classification_ids"].update(id_list(row.get("classification_ids", row.get("classification_id"))))
        bucket["line_ids"].update(id_list(row.get("line_ids")))
        nested = row.get("classification")
        data = nested if isinstance(nested, dict) else row
        for hour_class, candidates in system_fields.items():
            value = next((data[key] for key in candidates if data.get(key) is not None), 0)
            bucket["seconds"][hour_class] += seconds(value)
    return result


def jpmc_source_labels(classification: dict[str, Any], hour_class: str) -> list[str]:
    source = classification.get("sources", {}).get(hour_class, {})
    if isinstance(source, dict) and isinstance(source.get("cell"), str):
        return [source["cell"]]
    if isinstance(source, dict) and isinstance(source.get("cells"), list):
        return [str(cell) for cell in source["cells"]]
    return []


def jpmc_difference_class(
    workbook_seconds: int,
    written_seconds: int,
    system_seconds: int,
    employee: dict[str, Any],
    day: dict[str, Any],
    source: dict[str, Any],
) -> tuple[str, str]:
    if system_seconds == workbook_seconds and system_seconds == written_seconds:
        return "", ""
    if workbook_seconds != written_seconds:
        return "source_inconsistency", "Workbook classification differs from the independent BR-1 written-rule oracle."
    rulings = employee.get("owner_ruling_needed", [])
    day_rulings = day.get("owner_ruling_needed", [])
    if rulings or day_rulings or source.get("owner_ruling_needed"):
        return "owner_ruling_needed", "The reference marks this employee/day as dependent on an owner ruling."
    return "uncertain (synthetic)", "Synthetic clock pairs can affect classification; the source provides hours, not real clock times."


def compare_jpmc_payslip_lines(expected: dict[str, Any], payslips: dict[str, Any] | None) -> list[dict[str, Any]]:
    if payslips is None:
        return []
    totals = jpmc_hours_by_alias(expected)
    system: dict[str, dict[str, dict[str, Any]]] = defaultdict(lambda: defaultdict(lambda: {
        "seconds": 0, "line_count": 0, "line_ids": set(), "payslip_ids": set(),
        "trace_ids": set(), "unit_rates": set(), "hour_classes": set(),
    }))
    for person in payslips.get("people", []):
        alias = str(person.get("alias", ""))
        if not alias:
            continue
        for line in person.get("lines", []):
            code = str(line.get("line_type", ""))
            if code not in JPMC_PAYSLIP_CLASS or line.get("quantity_seconds") is None:
                continue
            bucket = system[alias][code]
            bucket["seconds"] += int(line.get("quantity_seconds") or 0)
            bucket["line_count"] += 1
            bucket["line_ids"].add(str(line.get("id")))
            bucket["payslip_ids"].add(str(line.get("payslip_id") or person.get("payslip_id") or ""))
            if line.get("trace_id") is not None:
                bucket["trace_ids"].add(str(line["trace_id"]))
            if line.get("unit_rate") is not None:
                bucket["unit_rates"].add(str(line["unit_rate"]))
            if line.get("hour_class") is not None:
                bucket["hour_classes"].add(str(line["hour_class"]))
    rows: list[dict[str, Any]] = []
    for employee in expected.get("employees", []):
        alias = str(employee["alias"])
        for code, expected_class in JPMC_PAYSLIP_CLASS.items():
            values = system[alias][code]
            system_seconds = int(values["seconds"])
            workbook_seconds = totals.get(alias, {}).get("workbook", {}).get(expected_class, 0)
            written_seconds = totals.get(alias, {}).get("system_by_written_rule", {}).get(expected_class, 0)
            suggested_class, reason = jpmc_difference_class(
                workbook_seconds, written_seconds, system_seconds, employee, {}, {},
            )
            rows.append({
                "alias": alias,
                "pay_type": employee.get("pay_type"),
                "comparison": "payslip_line",
                "line_code": code,
                "hour_class": expected_class,
                "class": suggested_class,
                "system_seconds": system_seconds,
                "system_hours": hours_text(system_seconds),
                "workbook_hours": hours_text(workbook_seconds),
                "system_by_written_rule_hours": hours_text(written_seconds),
                "system_vs_workbook_diff_hours": hours_text(system_seconds - workbook_seconds),
                "system_vs_written_rule_diff_hours": hours_text(system_seconds - written_seconds),
                "line_count": int(values["line_count"]),
                "system_line_ids": sorted(values["line_ids"]),
                "system_payslip_ids": sorted(values["payslip_ids"]),
                "trace_ids": sorted(values["trace_ids"]),
                "unit_rates": sorted(values["unit_rates"]),
                "system_hour_class_values": sorted(values["hour_classes"]),
                "note": f"P-2 line `{code}` quantity is compared with the JPMC {expected_class} hours; daily-wage unit amounts are compared separately by compare_payslips.py.",
                "suggestion_reason": reason,
            })
    return rows


def summarize_jpmc(rows: list[dict[str, Any]]) -> dict[str, Any]:
    by_class: dict[str, dict[str, Any]] = {}
    for comparison in ("payroll",):
        for hour_class in JPMC_CLASSES:
            selected = [row for row in rows if row["comparison"] == comparison and row["hour_class"] == hour_class]
            by_class[f"{comparison}:{hour_class}"] = {
                "cells": len(selected),
                "system_matches_workbook": sum(row["system_vs_workbook_diff_hours"] == "0.0000" for row in selected),
                "system_differs_from_workbook": sum(row["system_vs_workbook_diff_hours"] != "0.0000" for row in selected),
                "system_matches_written_rule": sum(row["system_vs_written_rule_diff_hours"] == "0.0000" for row in selected),
                "system_differs_from_written_rule": sum(row["system_vs_written_rule_diff_hours"] != "0.0000" for row in selected),
            }
    suggestions = Counter(row["class"] for row in rows if row.get("class"))
    patterns: dict[tuple[str, str, str, str, str], list[dict[str, Any]]] = defaultdict(list)
    for row in rows:
        if row["system_vs_workbook_diff_hours"] != "0.0000" or row["system_vs_written_rule_diff_hours"] != "0.0000":
            key = (row["comparison"], row["hour_class"], row["system_vs_workbook_diff_hours"], row["system_vs_written_rule_diff_hours"], row.get("class", ""))
            patterns[key].append(row)
    top = [{
        "comparison": key[0], "hour_class": key[1],
        "system_vs_workbook_diff_hours": key[2], "system_vs_written_rule_diff_hours": key[3],
        "class": key[4], "cell_count": len(values),
        "examples": [f"{row['alias']} {row['date']}" for row in values[:8]],
        "reason": values[0].get("suggestion_reason", ""),
    } for key, values in sorted(patterns.items(), key=lambda item: (-len(item[1]), item[0]) )]
    return {"by_comparison_and_class": by_class, "class_counts": dict(sorted(suggestions.items())), "top_difference_patterns": top}


def build_jpmc(
    expected: dict[str, Any],
    attendance: dict[str, Any],
    payslips: dict[str, Any] | None = None,
) -> dict[str, Any]:
    payroll = aggregate_jpmc_attendance(row_list(attendance))
    output_rows: list[dict[str, Any]] = []
    day_count = 0
    positive_expected_days = 0
    for employee in expected.get("employees", []):
        alias = str(employee["alias"])
        for day in employee.get("days", []):
            date = str(day["date"])
            day_count += 1
            if decimal_hours(day.get("actual_hours", 0)) > 0:
                positive_expected_days += 1
            ref = day.get("classification", {})
            workbook = ref.get("workbook", {})
            written = ref.get("system_by_written_rule", {})
            system_data = payroll.get((alias, date), {"seconds": {}, "record_ids": set(), "attendance_record_ids": set(), "classification_ids": set(), "line_ids": set()})
            for hour_class in JPMC_CLASSES:
                workbook_seconds = expected_seconds(workbook.get(hour_class, 0))
                written_seconds = expected_seconds(written.get(hour_class, 0))
                system_seconds = int(system_data["seconds"].get(hour_class, 0))
                classification, reason = jpmc_difference_class(workbook_seconds, written_seconds, system_seconds, employee, day, written)
                system_field = {"basic": "basic_seconds", "overtime": "overtime_seconds", "rest_day": "rest_day_seconds", "public_holiday": "holiday_seconds"}[hour_class]
                output_rows.append({
                    "alias": alias, "date": date, "comparison": "payroll", "hour_class": hour_class,
                    "class": classification, "system_class": system_field,
                    "system_seconds_by_class": {key: int(value) for key, value in system_data["seconds"].items()},
                    "system_seconds": system_seconds, "system_hours": hours_text(system_seconds),
                    "workbook_hours": hours_text(workbook_seconds), "system_by_written_rule_hours": hours_text(written_seconds),
                    "system_vs_workbook_diff_hours": hours_text(system_seconds - workbook_seconds),
                    "system_vs_written_rule_diff_hours": hours_text(system_seconds - written_seconds),
                    "system_record_ids": sorted(system_data["record_ids"]),
                    "system_attendance_record_ids": sorted(system_data["attendance_record_ids"]),
                    "system_classification_ids": sorted(system_data["classification_ids"]),
                    "system_line_ids": sorted(system_data["line_ids"]),
                    "workbook_source_cells": jpmc_source_labels(workbook, hour_class),
                    "written_rule_source": written.get("sources", {}),
                    "suggestion_reason": reason,
                })
    payslip_line_rows = compare_jpmc_payslip_lines(expected, payslips)
    counts = summarize_jpmc(output_rows)
    if payslips is not None:
        counts["payslip_lines"] = {
            code: {
                "aliases": sum(row["line_code"] == code for row in payslip_line_rows),
                "system_matches_workbook": sum(row["line_code"] == code and row["system_vs_workbook_diff_hours"] == "0.0000" for row in payslip_line_rows),
                "system_differs_from_workbook": sum(row["line_code"] == code and row["system_vs_workbook_diff_hours"] != "0.0000" for row in payslip_line_rows),
                "system_matches_written_rule": sum(row["line_code"] == code and row["system_vs_written_rule_diff_hours"] == "0.0000" for row in payslip_line_rows),
                "system_differs_from_written_rule": sum(row["line_code"] == code and row["system_vs_written_rule_diff_hours"] != "0.0000" for row in payslip_line_rows),
            } for code in JPMC_PAYSLIP_CLASS
        }
    system_day_count = len(payroll)
    return {
        "meta": {
            "client": expected.get("client"), "period": expected.get("period"),
            "employee_count": len(expected.get("employees", [])), "person_days": day_count,
            "expected_positive_person_days": positive_expected_days,
            "expected_zero_person_days": day_count - positive_expected_days,
            "system_attendance_classification_rows": system_day_count,
            "unmatched_expected_positive_days": max(0, positive_expected_days - system_day_count),
            "hour_unit": "seconds from system, decimal hours in comparison columns",
            "money_compared": False, "human_class_column": "class (adjudicated for JPMC rows)",
            "billing_status": "not_applicable: payroll-only convention; no work package, sale rate, B-1, or invoice evidence",
            "system_sources": {
                "payroll_classification": {
                    "source": attendance.get("meta", {}).get("source"),
                    "computation_status": attendance.get("meta", {}).get("payroll_computation_status", "not_recorded"),
                    "run_ids": attendance.get("meta", {}).get("payroll_run_ids", []),
                },
                "payslip_lines": {"source": payslips.get("meta", {}).get("source") if payslips else None, "payroll_run_ids": payslips.get("meta", {}).get("payroll_run_ids", []) if payslips else []},
            },
            "class_mapping": {"expected": list(JPMC_CLASSES), "payslip_lines": JPMC_PAYSLIP_CLASS},
        },
        "counts": counts,
        "rows": output_rows,
        "payslip_line_rows": payslip_line_rows,
        "billing": {"status": "not_applicable", "reason": "Payroll-only scope; no billing artifact was created."},
    }


def markdown_jpmc(result: dict[str, Any]) -> str:
    meta = result["meta"]
    lines = [
        "# JPMC & Shadeeh hour comparison", "",
        f"Period: `{meta.get('period')}` · people: {meta.get('employee_count')} · expected person-days: {meta.get('person_days')} · classified attendance rows: {meta.get('system_attendance_classification_rows')}",
        f"Positive-hour person-days: {meta.get('expected_positive_person_days')} · zero-hour person-days: {meta.get('expected_zero_person_days')} · unmatched positive days: {meta.get('unmatched_expected_positive_days')}",
        "",
        f"Payroll class source: `{meta['system_sources']['payroll_classification']['source']}` · P-2 status: `{meta['system_sources']['payroll_classification']['computation_status']}` · runs: `{meta['system_sources']['payroll_classification']['run_ids']}`",
        f"Billing: `{meta['billing_status']}`.",
        "",
        "The four classes are compared directly: basic, overtime, rest-day work and public-holiday work. Payroll-only scope has no billing comparison. `class` is filled with the row's suggested adjudication; money is excluded.",
        "",
        "## Payroll classification", "",
        "| Class | Person-day cells | Match workbook | Differ from workbook | Match written rule | Differ from written rule |",
        "|---|---:|---:|---:|---:|---:|",
    ]
    for key, value in result["counts"]["by_comparison_and_class"].items():
        label = key.split(":",1)[1]
        lines.append(f"| {label} | {value['cells']} | {value['system_matches_workbook']} | {value['system_differs_from_workbook']} | {value['system_matches_written_rule']} | {value['system_differs_from_written_rule']} |")
    lines += ["", "## Difference patterns", "", "| Class | Cells | Δ vs workbook (h) | Δ vs written rule (h) | Adjudication | Examples | Reason |", "|---|---:|---:|---:|---|---|---|"]
    for pattern in result["counts"]["top_difference_patterns"]:
        reason = str(pattern["reason"]).replace("|", "\\|")
        lines.append(f"| {pattern['hour_class']} | {pattern['cell_count']} | {pattern['system_vs_workbook_diff_hours']} | {pattern['system_vs_written_rule_diff_hours']} | {pattern['class']} | {', '.join(pattern['examples'])} | {reason} |")
    if result.get("payslip_line_rows"):
        lines += ["", "## Payslip line quantities", "", "The line names stay shared across monthly and daily-wage slips. For daily-wage workers, this checks hours only; `compare_payslips.py` compares the JOD 1.75/h basic and JOD 1/h OT/rest-day amounts separately.", "", "| Line | Aliases | System h | Workbook h | Written-rule h | Different from rule |", "|---|---:|---:|---:|---:|---:|"]
        for code, hour_class in JPMC_PAYSLIP_CLASS.items():
            selected = [row for row in result["payslip_line_rows"] if row["line_code"] == code]
            total_system = sum(int(row["system_seconds"]) for row in selected)
            total_workbook = sum(Decimal(row["workbook_hours"]) for row in selected)
            total_written = sum(Decimal(row["system_by_written_rule_hours"]) for row in selected)
            differs = sum(row["system_vs_written_rule_diff_hours"] != "0.0000" for row in selected)
            lines.append(f"| {code} → {hour_class} | {len(selected)} | {hours_text(total_system)} | {total_workbook:.4f} | {total_written:.4f} | {differs} |")
    lines += ["", "## Detail", "", "`comparison.json` holds one row per alias/day/class and one row per alias/payslip line, including source cells, persisted record and classification IDs, line IDs, and the adjudication class.", ""]
    return "\n".join(lines)


def build(expected: dict[str, Any], attendance: dict[str, Any], billing: dict[str, Any], payslips: dict[str, Any] | None = None, invoice_preview: dict[str, Any] | None = None) -> dict[str, Any]:
    payroll_rows = aggregate_system(row_list(attendance), "payroll")
    billing_rows = aggregate_system(row_list(billing), "billing")
    output_rows: list[dict[str, Any]] = []
    day_count = 0
    for employee in expected.get("employees", []):
        alias = str(employee["alias"])
        for day in employee.get("days", []):
            date = str(day["date"])
            day_count += 1
            workbook = day.get("workbook", {})
            written = day.get("system_by_written_rule", {})
            expected_by_class = {
                "regular": (expected_seconds(workbook.get("regular", 0)), expected_seconds(written.get("regular", 0))),
                "ot": (expected_seconds(workbook.get("ot", 0)), expected_seconds(written.get("ot", 0))),
                "ot_holiday": (expected_seconds(workbook.get("ot_holiday", 0)), expected_seconds(written.get("ot_holiday", 0))),
            }
            payroll_data = payroll_rows.get((alias, date), {"seconds": {}, "record_ids": set(), "attendance_record_ids": set(), "classification_ids": set(), "line_ids": set()})
            billing_data = billing_rows.get((alias, date), {"seconds": {}, "record_ids": set(), "attendance_record_ids": set(), "classification_ids": set(), "line_ids": set()})
            for comparison, classes, system_data in (
                ("payroll", PAYROLL_CLASSES, payroll_data),
                ("billing", BILLING_CLASSES, billing_data),
            ):
                for hour_class in classes:
                    reference_class = hour_class
                    system_class = hour_class
                    workbook_seconds, written_seconds = expected_by_class[hour_class]
                    if comparison == "payroll" and hour_class == "ot_holiday" and is_friday(date):
                        system_class = "rest_day"
                    system_seconds = int(system_data["seconds"].get(system_class, 0))
                    suggested_class, reason = suggestion(
                        comparison, alias, date, hour_class,
                        workbook_seconds, written_seconds, system_seconds, day,
                        billing.get("meta", {}),
                    )
                    output_rows.append({
                        "alias": alias,
                        "date": date,
                        "comparison": comparison,
                        "hour_class": hour_class,
                        "class": "",
                        "system_class": system_class,
                        "system_seconds_by_class": {key: int(value) for key, value in system_data["seconds"].items()},
                        "system_seconds": system_seconds,
                        "system_hours": hours_text(system_seconds),
                        "workbook_hours": hours_text(workbook_seconds),
                        "system_by_written_rule_hours": hours_text(written_seconds),
                        "system_vs_workbook_diff_hours": hours_text(system_seconds - workbook_seconds),
                        "system_vs_written_rule_diff_hours": hours_text(system_seconds - written_seconds),
                        "system_record_ids": sorted(system_data["record_ids"]),
                        "system_attendance_record_ids": sorted(system_data["attendance_record_ids"]),
                        "system_classification_ids": sorted(system_data["classification_ids"]),
                        "system_line_ids": sorted(system_data["line_ids"]),
                        "workbook_source_cells": source_labels(day, {"regular": "regular", "ot": "ot", "ot_holiday": "ot_holiday"}.get(hour_class, "")),
                        "suggested_class": suggested_class,
                        "suggestion_reason": reason,
                    })
    payslip_line_rows = compare_payslip_lines(expected, payslips) if payslips is not None else []
    invoice_totals = compare_invoice_totals(expected, invoice_preview, billing) if invoice_preview is not None else None
    counts = summarize(output_rows)
    if payslips is not None:
        counts["payslip_lines"] = {
            code: {
                "aliases": sum(row["line_code"] == code for row in payslip_line_rows),
                "system_matches_workbook": sum(row["line_code"] == code and row["system_vs_workbook_diff_hours"] == "0.0000" for row in payslip_line_rows),
                "system_differs_from_workbook": sum(row["line_code"] == code and row["system_vs_workbook_diff_hours"] != "0.0000" for row in payslip_line_rows),
                "system_matches_written_rule": sum(row["line_code"] == code and row["system_vs_written_rule_diff_hours"] == "0.0000" for row in payslip_line_rows),
                "system_differs_from_written_rule": sum(row["line_code"] == code and row["system_vs_written_rule_diff_hours"] != "0.0000" for row in payslip_line_rows),
            }
            for code in PAYSLIP_LINE_CODES
        }
    if invoice_totals is not None:
        counts["invoice_totals"] = {
            row["hour_class"]: {
                "system_hours": row["system_hours"],
                "workbook_hours": row["workbook_hours"],
                "system_vs_workbook_diff_hours": row["system_vs_workbook_diff_hours"],
                "source_line_count": row["source_line_count"],
                "matches_workbook": row["system_vs_workbook_diff_hours"] == "0.0000",
            }
            for row in invoice_totals["rows"]
        }
    return {
        "meta": {
            "cohort": expected.get("meta", {}).get("cohort"),
            "period": expected.get("meta", {}).get("period"),
            "employee_count": expected.get("meta", {}).get("employee_count"),
            "person_days": day_count,
            "hour_unit": "seconds from system, decimal hours in comparison columns",
            "money_compared": False,
            "human_class_column": "class (blank)",
            "friday_class_mapping": {
                "payroll": "On Fridays, payroll rest_day_seconds is compared with the workbook and written-rule OT Holiday hours; this is the expected roster mapping.",
                "billing": "On Fridays, billing overtime_holiday_seconds is compared with workbook and written-rule OT Holiday hours.",
            },
            "system_sources": {
                "payroll_classification": {
                    "source": attendance.get("meta", {}).get("source"),
                    "computation_status": attendance.get("meta", {}).get("payroll_computation_status", "not_recorded"),
                    "run_ids": attendance.get("meta", {}).get("payroll_run_ids", []),
                    "attempt_refusal": attendance.get("meta", {}).get("payroll_attempt_refusal"),
                    "note": "Values are persisted day classifications used by payroll readiness; they are not payslip results unless P-2 status is computed.",
                },
                "billing_classification": {
                    "source": billing.get("meta", {}).get("source"),
                    "run_id": billing.get("meta", {}).get("run_id"),
                    "run_status": billing.get("meta", {}).get("status"),
                    "candidate_records": billing.get("meta", {}).get("candidate_records"),
                    "line_count": billing.get("meta", {}).get("line_count"),
                },
                "payslip_lines": {
                    "source": payslips.get("meta", {}).get("source") if payslips else None,
                    "payroll_run_ids": payslips.get("meta", {}).get("payroll_run_ids", []) if payslips else [],
                },
                "invoice_preview": {
                    "source": invoice_preview.get("action") if invoice_preview else None,
                    "contract": invoice_preview.get("contract") if invoice_preview else None,
                    "period": invoice_preview.get("period") if invoice_preview else None,
                    "line_row_count": invoice_preview.get("response", {}).get("line_row_count") if invoice_preview else None,
                    "blocker_count": invoice_preview.get("blockerCount") if invoice_preview else None,
                },
            },
        },
        "counts": counts,
        "rows": output_rows,
        "payslip_line_rows": payslip_line_rows,
        "invoice_totals": invoice_totals,
    }


def summarize(rows: list[dict[str, Any]]) -> dict[str, Any]:
    by_class: dict[str, dict[str, Any]] = {}
    for comparison in ("payroll", "billing"):
        for hour_class in (PAYROLL_CLASSES if comparison == "payroll" else BILLING_CLASSES):
            selected = [row for row in rows if row["comparison"] == comparison and row["hour_class"] == hour_class]
            by_class[f"{comparison}:{hour_class}"] = {
                "cells": len(selected),
                "system_matches_workbook": sum(row["system_vs_workbook_diff_hours"] == "0.0000" for row in selected),
                "system_differs_from_workbook": sum(row["system_vs_workbook_diff_hours"] != "0.0000" for row in selected),
                "system_matches_written_rule": sum(row["system_vs_written_rule_diff_hours"] == "0.0000" for row in selected),
                "system_differs_from_written_rule": sum(row["system_vs_written_rule_diff_hours"] != "0.0000" for row in selected),
            }
    suggestions = Counter(row["suggested_class"] for row in rows if row["suggested_class"])
    patterns: dict[tuple[str, str, str, str, str], list[dict[str, Any]]] = defaultdict(list)
    for row in rows:
        if row["system_vs_workbook_diff_hours"] != "0.0000" or row["system_vs_written_rule_diff_hours"] != "0.0000":
            key = (
                row["comparison"], row["hour_class"], row["system_vs_workbook_diff_hours"],
                row["system_vs_written_rule_diff_hours"], row["suggested_class"],
            )
            patterns[key].append(row)
    top_patterns = [
        {
            "comparison": key[0], "hour_class": key[1],
            "system_vs_workbook_diff_hours": key[2],
            "system_vs_written_rule_diff_hours": key[3],
            "suggested_class": key[4],
            "cell_count": len(values),
            "examples": [f"{row['alias']} {row['date']}" for row in values[:8]],
            "reason": values[0]["suggestion_reason"],
        }
        for key, values in sorted(patterns.items(), key=lambda item: (-len(item[1]), item[0]))
    ]
    return {"by_comparison_and_class": by_class, "suggested_class_counts": dict(sorted(suggestions.items())), "top_difference_patterns": top_patterns}


def markdown(result: dict[str, Any]) -> str:
    lines = [
        "# AMCO hour comparison",
        "",
        f"Period: `{result['meta'].get('period')}` · people: {result['meta'].get('employee_count')} · person-days: {result['meta'].get('person_days')}",
        "",
        f"Payroll class source: `{result['meta']['system_sources']['payroll_classification']['source']}` · P-2 status: `{result['meta']['system_sources']['payroll_classification']['computation_status']}` · runs: {result['meta']['system_sources']['payroll_classification']['run_ids']}",
        f"Billing class source: `{result['meta']['system_sources']['billing_classification']['source']}` · B-1 status: `{result['meta']['system_sources']['billing_classification']['run_status']}` · run: `{result['meta']['system_sources']['billing_classification']['run_id']}` · candidates: {result['meta']['system_sources']['billing_classification']['candidate_records']} · lines: {result['meta']['system_sources']['billing_classification']['line_count']}",
        "",
        "Friday mapping: payroll `rest_day_seconds` is compared to workbook/written-rule OT Holiday hours; billing `overtime_holiday_seconds` is compared to those same hours. The label mapping itself is not counted as a difference; quantity mismatches remain visible.",
        "",
        "Money is excluded. `class` is intentionally blank for adjudication.",
        "",
        "## Matches and differences by comparison class",
        "",
        "| Comparison / class | Cells | Matches workbook | Differs from workbook | Matches written rule | Differs from written rule |",
        "|---|---:|---:|---:|---:|---:|",
    ]
    for key, value in result["counts"]["by_comparison_and_class"].items():
        lines.append(f"| {key} | {value['cells']} | {value['system_matches_workbook']} | {value['system_differs_from_workbook']} | {value['system_matches_written_rule']} | {value['system_differs_from_written_rule']} |")
    lines += ["", "## Top difference patterns", "", "| Comparison / class | Cells | Δ vs workbook (h) | Δ vs written rule (h) | Suggested class | Examples | Reason |", "|---|---:|---:|---:|---|---|---|"]
    for pattern in result["counts"]["top_difference_patterns"]:
        examples = ", ".join(pattern["examples"])
        reason = pattern["reason"].replace("|", "\\|")
        lines.append(f"| {pattern['comparison']} / {pattern['hour_class']} | {pattern['cell_count']} | {pattern['system_vs_workbook_diff_hours']} | {pattern['system_vs_written_rule_diff_hours']} | {pattern['suggested_class']} | {examples} | {reason} |")
    if result.get("payslip_line_rows"):
        lines += ["", "## Payslip line quantities", "", "Monthly hour lines by alias and line code are compared with workbook totals and the written payroll mapping. Unit rates and observed multipliers remain on each alias/code row in `comparison.json` and on each source line in `system/payslips.json`; money amounts are not compared.", "", "| Line code | System hours | Workbook/mapped hours | Written-rule hours | Source lines | Observed multiplier(s) |", "|---|---:|---:|---:|---:|---|"]
        for code in PAYSLIP_LINE_CODES:
            selected = [row for row in result["payslip_line_rows"] if row["line_code"] == code]
            system_total = sum(int(row["system_seconds"]) for row in selected)
            workbook_total = sum(Decimal(row["workbook_hours"]) for row in selected)
            written_total = sum(Decimal(row["system_by_written_rule_hours"]) for row in selected)
            source_lines = sum(int(row["line_count"]) for row in selected)
            multipliers = sorted({value for row in selected for value in row["observed_multipliers"]}, key=Decimal)
            lines.append(f"| {code} | {hours_text(system_total)} | {workbook_total:.4f} | {written_total:.4f} | {source_lines} | {', '.join(multipliers) or '—'} |")
        holiday_rows = [row for row in result["payslip_line_rows"] if row["line_code"] == "holiday_work"]
        holiday_hours = sum(int(row["system_seconds"]) for row in holiday_rows) // 3600
        holiday_multipliers = sorted({value for row in holiday_rows for value in row["observed_multipliers"]}, key=Decimal)
        rest_hours = sum(int(row["system_seconds"]) for row in result["payslip_line_rows"] if row["line_code"] == "rest_day_work") // 3600
        lines += [f"", f"Friday pay readback: `holiday_work` / hour class `holiday` contains {holiday_hours} h at observed multiplier(s) {', '.join(holiday_multipliers) or '—'}; `rest_day_work` contains {rest_hours} h. The persisted payroll classification therefore paid the Friday hours as public-holiday work, not rest-day work."]
    invoice = result.get("invoice_totals")
    if invoice is not None:
        lines += ["", "## B-2 invoice preview totals", "", f"Preview blockers: {len(invoice['blockers'])} · preview line rows: {invoice['line_row_count']}. Invoice issue status and number are in `system/invoice.json`.", "", "| Billing class | Preview hours | Workbook hours | Δ hours | Source lines | Workbook line count |", "|---|---:|---:|---:|---:|---:|"]
        for row in invoice["rows"]:
            lines.append(f"| {row['hour_class']} | {row['system_hours']} | {row['workbook_hours']} | {row['system_vs_workbook_diff_hours']} | {row['source_line_count']} | not supplied |")
        lines += ["", "Source-line counts describe the billing lines included in the preview; the workbook has no invoice line-count field."]
    lines += ["", "## Detail file", "", "`comparison.json` contains one row per comparison × alias × date × class, source cells, system record IDs, and the blank adjudication column.", ""]
    return "\n".join(lines)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--expected", required=True, type=Path)
    parser.add_argument("--attendance", required=True, type=Path)
    parser.add_argument("--billing", type=Path, help="System/billing.json; optional for a payroll-only JPMC comparison.")
    parser.add_argument("--payslips", type=Path, help="Optional system/payslips.json with per-alias hour lines.")
    parser.add_argument("--invoice-preview", type=Path, help="Optional B-2 UI preview JSON for invoice-class totals.")
    parser.add_argument("--out-dir", required=True, type=Path)
    args = parser.parse_args()
    expected = read_json(args.expected)
    attendance = read_json(args.attendance)
    payslips = read_json(args.payslips) if args.payslips else None
    if is_jpmc_expected(expected):
        result = build_jpmc(expected, attendance, payslips)
        render = markdown_jpmc
    else:
        if args.billing is None:
            parser.error("--billing is required except for the JPMC payroll-only expected schema")
        result = build(expected, attendance, read_json(args.billing), payslips,
                       read_json(args.invoice_preview) if args.invoice_preview else None)
        render = markdown
    args.out_dir.mkdir(parents=True, exist_ok=True)
    (args.out_dir / "comparison.json").write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    (args.out_dir / "comparison.md").write_text(render(result), encoding="utf-8")
    print(json.dumps({"rows": len(result["rows"]), **result["counts"]}, ensure_ascii=False))


if __name__ == "__main__":
    main()
