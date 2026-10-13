#!/usr/bin/env python3
"""Build AMCO workbook and written-rule hourly expectations without product code."""
from __future__ import annotations

import json
import re
from datetime import date, datetime, time, timedelta
from decimal import Decimal
from pathlib import Path
from typing import Any


ROOT = Path(__file__).resolve().parents[7]
REFERENCE = ROOT / "qa/coverage/2026-07/amco/reference/employees.json"
RULES = ROOT / "qa/coverage/2026-07/amco/reference/rules.json"
PUNCH_CONFIG = ROOT / "qa/coverage/tools/punch-configs/amco.json"
OUTPUT = Path(__file__).resolve().parent / "expected.json"

CLASS_KEYS = ("regular", "ot", "ot_holiday")
CHECKOUT_BANDS = (("19:00", Decimal("2")), ("20:00", Decimal("3")))
NIGHT_BANDS = {"07:00": Decimal("2"), "08:00": Decimal("3")}
FRIDAY = 4
REGULAR_HOURS = Decimal("8")


def read_json(path: Path) -> Any:
    return json.loads(path.read_text(encoding="utf-8"))


def hours(value: str) -> Decimal:
    return Decimal(value)


def decimal_text(value: Decimal) -> str:
    if value == 0:
        return "0"
    return format(value.normalize(), "f")


def parse_time(value: str) -> time:
    return datetime.strptime(value, "%H:%M").time()


def class_values(regular: Decimal, ot: Decimal, holiday: Decimal) -> dict[str, str]:
    return {
        "regular": decimal_text(regular),
        "ot": decimal_text(ot),
        "ot_holiday": decimal_text(holiday),
        "total": decimal_text(regular + ot + holiday),
    }


def synthetic_span(day: str, shift_code: str, start_text: str, actual_hours: Decimal) -> dict[str, str]:
    start_day = date.fromisoformat(day)
    start = datetime.combine(start_day, parse_time(start_text))
    minutes = actual_hours * Decimal(60)
    if minutes != minutes.to_integral_value():
        raise ValueError(f"{day}: synthetic span is not representable to the minute: {actual_hours}")
    end = start + timedelta(minutes=int(minutes))
    return {
        "shift_code": shift_code,
        "in_date": start.date().isoformat(),
        "in_time": start.strftime("%H:%M"),
        "out_date": end.date().isoformat(),
        "out_time": end.strftime("%H:%M"),
        "span_hours": decimal_text(actual_hours),
        "basis": "Synthetic convention: exact workbook hours, no added break or jitter.",
    }


def checkout_overtime(
    checkout: str,
    shift_code: str,
    shift_start: str,
    actual: Decimal,
) -> Decimal:
    if shift_code == "night":
        # The documented night examples use a 20:00-or-later shift with 07:00/08:00 checkout.
        # Start 21:00 is the synthetic no-break start; the documented band endpoint is retained.
        start_minutes = parse_time(shift_start).hour * 60 + parse_time(shift_start).minute
        if start_minutes >= 20 * 60:
            overtime = NIGHT_BANDS.get(checkout, Decimal(0))
        else:
            overtime = Decimal(0)
    else:
        overtime = Decimal(0)
        for band_time, band_hours in CHECKOUT_BANDS:
            if checkout >= band_time:
                overtime = band_hours
    return min(overtime, actual)


def written_rule_classification(
    day: dict[str, Any],
    shift_code: str,
    shift_start: str,
) -> tuple[dict[str, str], dict[str, str] | None]:
    actual = sum((hours(day[key]["hours"]) for key in CLASS_KEYS), Decimal(0))
    if actual == 0:
        return class_values(Decimal(0), Decimal(0), Decimal(0)), None
    span = synthetic_span(day["date"], shift_code, shift_start, actual)
    if date.fromisoformat(day["date"]).weekday() == FRIDAY:
        return class_values(Decimal(0), Decimal(0), actual), span
    ot = checkout_overtime(span["out_time"], shift_code, shift_start, actual)
    regular = actual - ot
    return class_values(regular, ot, Decimal(0)), span


def difference_keys(workbook_values: dict[str, str], system_values: dict[str, str]) -> list[str]:
    return [key for key in CLASS_KEYS if workbook_values[key] != system_values[key]]


def add_hours(target: dict[str, Decimal], values: dict[str, str]) -> None:
    for key in CLASS_KEYS:
        target[key] += hours(values[key])
    target["total"] += hours(values["total"])


def main() -> None:
    reference = read_json(REFERENCE)
    reference_rules = read_json(RULES)
    config = read_json(PUNCH_CONFIG)
    shift_codes = config.get("employee_shift_codes", {})
    starts = config["synthetic_start_times"]
    employees_out = []
    month_workbook = {key: Decimal(0) for key in (*CLASS_KEYS, "total")}
    month_system = {key: Decimal(0) for key in (*CLASS_KEYS, "total")}
    day_count = 0
    difference_count = 0

    for employee in reference["employees"]:
        alias = employee["alias"]
        shift_code = shift_codes.get(alias, config["default_shift_code"])
        start_time = starts[shift_code]
        employee_days = []
        employee_workbook = {key: Decimal(0) for key in (*CLASS_KEYS, "total")}
        employee_system = {key: Decimal(0) for key in (*CLASS_KEYS, "total")}
        for day in employee["days"]:
            day_count += 1
            workbook_values = {
                key: day[key]["hours"]
                for key in CLASS_KEYS
            }
            workbook_values["total"] = day["total"]["hours"]
            system_values, span = written_rule_classification(day, shift_code, start_time)
            add_hours(employee_workbook, workbook_values)
            add_hours(employee_system, system_values)
            add_hours(month_workbook, workbook_values)
            add_hours(month_system, system_values)
            differences = difference_keys(workbook_values, system_values)
            flags = []
            if date.fromisoformat(day["date"]).weekday() == FRIDAY and hours(day["total"]["hours"]) > 0:
                flags.append({
                    "id": "OR-AMCO-FRIDAY-SEMANTICS",
                    "status": "owner_ruling_needed",
                    "value_difference": False,
                    "note": "The AMCO written billing rule matches the workbook's Friday class; whether it means weekly rest or a public holiday, and whether it is billable under this contract, remains unresolved.",
                })
            if differences:
                difference_count += 1
                flags.append({
                    "id": "OR-AMCO-OT-THRESHOLD",
                    "status": "owner_ruling_needed",
                    "value_difference": True,
                    "note": "AMCO checkout bands give no OT before 19:00; the general 8-hour workday threshold gives 1 OT hour after 8.",
                })
            employee_days.append({
                "date": day["date"],
                "workbook": workbook_values,
                "workbook_sources": {key: day[key]["source"] for key in CLASS_KEYS} | {"total": day["total"]["source"]},
                "system_by_written_rule": system_values,
                "synthetic_punch_span": span,
                "classification_differences": differences,
                "owner_ruling_needed": flags,
                "day_status": "work_recorded" if hours(day["total"]["hours"]) > 0 else "no_recorded_hours_status_unknown",
            })
        employee_row_totals = {
            "workbook": {key: decimal_text(value) for key, value in employee_workbook.items()},
            "system_by_written_rule": {key: decimal_text(value) for key, value in employee_system.items()},
        }
        employees_out.append({
            "alias": alias,
            "source_row": employee["source_row"],
            "category": employee["category"],
            "shift_code": shift_code,
            "synthetic_start_time": start_time,
            "monthly_totals": employee_row_totals,
            "days": employee_days,
        })

    owner_rulings = [
        {
            "id": "OR-AMCO-OT-THRESHOLD",
            "status": "owner_ruling_needed",
            "scope": "A25, 2026-07-04; any AMCO day where a checkout before 19:00 has more than 8 hours.",
            "workbook": "A25 has 8 Regular + 1 OT at H81:H82.",
            "system_by_written_rule": "The AMCO checkout_threshold has bands at 19:00 => 2 OT and 20:00 => 3 OT, with no earlier band; the synthetic 09:00–18:00 pair therefore gives 9 Regular + 0 OT.",
            "competing_sources": [
                {"file": "docs/phases/phase-7-billing/spec.md", "section": "§2.4 checkout_threshold; bands at 19:00 and 20:00"},
                {"file": "docs/requirements.md", "section": "FR-BIL-6; 19:00 => 2 and 20:00 => 3"},
                {"file": "docs/requirements.md", "section": "§4.4; workday basic=min(actual, roster), overtime=max(actual-roster, 0)"},
            ],
            "synthetic_time_caveat": "The 18:00 checkout is generated from workbook hours and the chosen 09:00 start; it is not a client punch. Classify the discrepancy as owner_ruling_needed / uncertain synthetic times, never as a product defect.",
        },
        {
            "id": "OR-AMCO-FRIDAY-SEMANTICS",
            "status": "owner_ruling_needed",
            "scope": "All July Fridays with recorded hours.",
            "workbook": "All Friday hours are placed in OT Holiday.",
            "system_by_written_rule": "FR-BIL-6 and the AMCO checkout_threshold profile place all Friday hours in OT Holiday.",
            "competing_sources": [
                {"file": "docs/requirements.md", "section": "FR-BIL-6; Holiday means Friday on the billing side"},
                {"file": "docs/requirements.md", "section": "FR-BIL-3; Friday ratio and holidays are billable per contract"},
                {"file": "docs/phases/DECISIONS.md", "section": "DD-8, open; default billing recognition when contract is silent"},
                {"file": "docs/requirements.md", "section": "§3.2 Glossary; Friday ratio is weekly rest, PH is a separate public-holiday mark"},
            ],
            "result_note": "Classification values match under the AMCO-specific written rule. The label's meaning and the contract's billing recognition remain unresolved.",
        },
        {
            "id": "OR-AMCO-INVOICE-BASIS",
            "status": "owner_ruling_needed",
            "scope": "Monthly invoiced hours.",
            "competing_values": {"signed_paper_hours": "12484.9", "workbook_hours": "12485.5", "difference_hours": "0.6"},
            "competing_sources": [
                {"file": "docs/requirements.md", "section": "FR-BIL-6; invoice basis to confirm (س61)"},
                {"file": "docs/phases/DECISIONS.md", "section": "§4.10 summary says س61 dropped under manual migration"},
                {"file": "verification-scripts/07/amco-housekeeping/تحقق برمجي.md", "section": "§1; signed paper versus workbook"},
            ],
            "resolution": "No basis selected.",
        },
    ]
    monthly_out = {
        "workbook": {key: decimal_text(value) for key, value in month_workbook.items()},
        "system_by_written_rule": {key: decimal_text(value) for key, value in month_system.items()},
    }
    # Formula totals in the reference must agree with the independently summed daily rows.
    row_total_cross_check = {
        key: sum((hours(employee["row_totals"][key]["hours"]) for employee in reference["employees"]), Decimal(0))
        for key in (*CLASS_KEYS, "total")
    }
    for key in (*CLASS_KEYS, "total"):
        if row_total_cross_check[key] != month_workbook[key]:
            raise AssertionError(
                f"Daily workbook sum and employee AJ row totals differ for {key}: "
                f"{decimal_text(month_workbook[key])} vs {decimal_text(row_total_cross_check[key])}"
            )
    expected = {
        "meta": {
            "cohort": "amco-2026-07",
            "run_id": "2026-10-11-run-01",
            "period": reference["meta"]["period"],
            "business_timezone": "Asia/Amman",
            "employee_count": len(employees_out),
            "person_days": day_count,
            "expected_values_authority": "workbook cells and written rules only",
            "implementation_code_used_for_expected_values": False,
            "money_calculated": False,
            "inputs": [
                "qa/coverage/2026-07/amco/reference/employees.json",
                "qa/coverage/2026-07/amco/reference/rules.json",
                "docs/PRD.md",
                "docs/requirements.md",
                "docs/phases/DECISIONS.md",
                "docs/phases/phase-7-billing/spec.md",
                "qa/coverage/tools/punch-configs/amco.json",
            ],
        },
        "written_rule_model": {
            "amco_source": "checkout_threshold",
            "standard_day_hours": "10",
            "regular_hours": "8",
            "checkout_bands": [{"at": "19:00", "ot_hours": "2"}, {"at": "20:00", "ot_hours": "3"}],
            "night_bands": [{"from": "20:00", "to": "07:00", "ot_hours": "2"}, {"from": "20:00", "to": "08:00", "ot_hours": "3"}],
            "weekday_as_holiday": ["friday"],
            "partial_hour_unit": "0.1",
            "time_parsing": "hh:mm",
            "source": [
                {"file": "docs/phases/phase-7-billing/spec.md", "section": "§2.4"},
                {"file": "docs/PRD.md", "section": "§3.2.7; §4.3; §5.7.3"},
                {"file": "docs/requirements.md", "section": "FR-BIL-6"},
            ],
            "method": "Friday sends all actual hours to OT Holiday. On other days, the last checkout band at or before synthetic checkout sets OT, capped at actual hours; Regular is the residual. If no checkout band matches, OT is zero. No monetary rates are applied.",
        },
        "summary": {
            "difference_person_days": difference_count,
            "person_day_count": day_count,
            "source_inconsistencies_are_not_system_differences": True,
            "workbook_daily_vs_aj_totals": "pass",
        },
        "monthly_totals": monthly_out,
        "owner_rulings": owner_rulings,
        "client_inputs": [
            {
                "id": "CI-AMCO-PAY-MODEL",
                "input": "Housekeeping workers' employment/pay model by person and contract (daily, monthly, shifts, or other).",
                "sources": ["The AMCO workbook is hours-only; no pay model appears in the sheet, PRD AMCO billing model, or verification unit."],
            },
            {
                "id": "CI-AMCO-WORKER-RATES",
                "input": "Worker pay rates and effective dates.",
                "sources": ["FR-EMP-1 and FR-BIL-1 distinguish worker pay rate from client sale rate; neither rate is present in this hours workbook."],
            },
            {
                "id": "CI-AMCO-SS",
                "input": "Social-security enrolment, registered wage, and any effective-date or eligibility records.",
                "sources": ["The workbook has no SS/payroll columns; requirements BR-9 and FR-PAY rules require employment-type and registered-wage inputs."],
            },
            {
                "id": "CI-AMCO-BILLING-RATES",
                "input": "Annual commercial contract sale rates by billing title/class, including HK, Expact Housekeeping, and SV.",
                "sources": ["FR-BIL-1 says invoice prices come from the annual commercial contract; the workbook supplies hours only."],
            },
            {
                "id": "CI-AMCO-SV-MAPPING",
                "input": "Whether A27's five SV days use the SV sale rate and whether the A27/A36 role pattern is current.",
                "sources": ["Signed daily sheets and verification report §6; the consolidated workbook keeps A27 in Expact Housekeeping and has A36 as SV."],
            },
            {
                "id": "CI-AMCO-EMPLOYMENT-DATES",
                "input": "Hire/termination dates and whether late appearances/early disappearance are true employment changes or missing sheet entries.",
                "sources": ["Signed-sheet audit §4 lists the first/last appearances and 111 person-days omitted from a daily roster; workbook blanks have no reason code."],
            },
            {
                "id": "CI-AMCO-OT-SUPPORT",
                "input": "Overtime authorisation/supporting documents and whether the AMCO contract requires them for billing.",
                "sources": ["FR-ATT-6 and phase-7 billing spec §2.4; no authorisation indicator or documents are present in the workbook."],
            },
        ],
        "employees": employees_out,
    }
    expected["summary"]["workbook_vs_written_rule_mismatches"] = difference_count
    OUTPUT.write_text(json.dumps(expected, ensure_ascii=False, indent=2, allow_nan=False) + "\n", encoding="utf-8")
    print(f"OK: {len(employees_out)} people; {day_count} person-days; {difference_count} classification-difference days")


if __name__ == "__main__":
    main()
