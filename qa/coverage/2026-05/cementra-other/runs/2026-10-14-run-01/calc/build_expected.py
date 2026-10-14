#!/usr/bin/env python3
"""Build the Cementra Other May 2026 oracle from workbook and written rules only."""
from __future__ import annotations

import json
from datetime import date
from decimal import Decimal, ROUND_DOWN
from pathlib import Path
from typing import Any


ROOT = Path(__file__).resolve().parents[7]
RUN = Path(__file__).resolve().parent
REFERENCE = ROOT / "qa/coverage/2026-05/cementra-other/reference/employees.json"
CHECKS = ROOT / "qa/coverage/2026-05/cementra-other/reference/self-check.json"
OUTPUT = RUN / "expected.json"
CENT = Decimal("0.01")
TOLERANCE = Decimal("0.000000001")
PERIOD_DAYS = Decimal(31)
NORMAL_HOURS = Decimal(8)
OT_MULTIPLIER = Decimal(1)
ENROLLED = {"O02", "O04", "O06"}
SS_CONFLICT = {"O01", "O05", "O09", "O10"}
ADVANCE_ALIASES = {"O01", "O02", "O03", "O04", "O06", "O07", "O08", "O09"}
PH_DATES = {date(2026, 5, 1), date(2026, 5, 25), *(date(2026, 5, day) for day in range(26, 31))}
POLICY_SOURCES = [
    "docs/requirements.md BR-1, BR-9a, BR-9b, BR-9c, BR-9d, BR-10a, BR-10b, BR-11, BR-12, BR-13, BR-21, FR-EMP-1, FR-EMP-15, FR-EMP-16",
    "tools/corpus/units/05-cementra-other.py",
    "docs/phases/DECISIONS.md PD-673",
]


def dec(value: Any) -> Decimal:
    if value in (None, ""):
        return Decimal(0)
    return Decimal(str(value))


def text(value: Decimal | None) -> str | None:
    if value is None:
        return None
    if value == 0:
        return "0"
    return format(value.normalize(), "f")


def source(segment: dict[str, Any], column: str) -> dict[str, Any] | None:
    cell = segment.get("salary_money_columns", {}).get(column)
    return cell.get("source") if isinstance(cell, dict) else None


def value(segment: dict[str, Any], column: str) -> Decimal:
    cell = segment.get("salary_money_columns", {}).get(column)
    return dec(cell.get("value")) if isinstance(cell, dict) else Decimal(0)


def close(left: Decimal, right: Decimal) -> bool:
    return abs(left - right) <= TOLERANCE


def category_detail(
    amount: Decimal,
    status: str,
    sources: list[Any],
    basis: str,
    candidate: Decimal | None = None,
) -> dict[str, Any]:
    detail: dict[str, Any] = {
        "amount": text(amount),
        "status": status,
        "sources": [item for item in sources if item],
        "basis": basis,
    }
    if candidate is not None:
        detail["candidate_amount"] = text(candidate)
    return detail


def source_list(*values: Any) -> list[Any]:
    result: list[Any] = []
    for item in values:
        if isinstance(item, list):
            result.extend(value for value in item if value)
        elif item:
            result.append(item)
    return result


def contract_day(segment: dict[str, Any], day: dict[str, Any]) -> dict[str, Any]:
    part = next(item for item in day["row_segments"] if item["salary_row"] == segment["salary_row"])
    actual = dec(part["salary_grid_hours"]["value"])
    roster = dec(part["roster_hours"]["value"])
    pattern = segment["pattern_code"]["value"]
    if pattern == "PH":
        written = {"basic": Decimal(0), "overtime": Decimal(0), "rest_day": Decimal(0), "public_holiday": actual}
    elif roster > 0:
        written = {"basic": min(actual, roster), "overtime": max(Decimal(0), actual - roster),
                   "rest_day": Decimal(0), "public_holiday": Decimal(0)}
    else:
        written = {"basic": Decimal(0), "overtime": Decimal(0), "rest_day": actual, "public_holiday": Decimal(0)}
    workbook = {kind: dec(part["classified_hours"][kind]["value"])
                for kind in ("basic", "overtime", "rest_day", "public_holiday")}
    wb_sources = [part["salary_grid_hours"]["source"]]
    wb_sources.extend(part["classified_hours"][kind]["source"] for kind in workbook)
    rule_sources = source_list(part["salary_grid_hours"]["source"], part["roster_hours"]["source"],
                               part.get("roster_code", {}).get("source"))
    return {
        "date": day["date"],
        "actual_hours": text(actual),
        "roster_code": pattern,
        "roster_hours": text(roster),
        "workbook": {**{key: text(amount) for key, amount in workbook.items()},
                     "status": "reference", "sources": wb_sources},
        "system_by_written_rule": {
            **{key: text(amount) for key, amount in written.items()},
            "status": "derived",
            "sources": rule_sources,
            "basis": "BR-1 and the source row's KK pattern: rostered day basic=min(actual,8), excess OT; no weekly rest or PH markers on the daily-wage pattern.",
        },
        "is_friday": date.fromisoformat(day["date"]).weekday() == 4,
        "is_public_holiday_date": date.fromisoformat(day["date"]) in PH_DATES,
        "workbook_sources": wb_sources,
        "written_rule_sources": rule_sources,
    }


def classification_totals(days: list[dict[str, Any]]) -> dict[str, Decimal]:
    return {kind: sum((dec(day[kind + "_hours"]) for day in days), Decimal(0))
            for kind in ("basic", "overtime", "rest_day", "public_holiday")}


def contract_classification(employee: dict[str, Any], segment: dict[str, Any]) -> list[dict[str, Any]]:
    results = []
    for person_day in employee["days"]:
        part = next(item for item in person_day["row_segments"] if item["salary_row"] == segment["salary_row"])
        actual = dec(part["salary_grid_hours"]["value"])
        roster = dec(part["roster_hours"]["value"])
        classification = contract_day(segment, person_day)
        system = classification["system_by_written_rule"]
        results.append({
            "date": person_day["date"],
            "actual_hours": text(actual),
            "roster_hours": text(roster),
            "roster_code": segment["pattern_code"]["value"],
            "workbook": classification["workbook"],
            "system_by_written_rule": system,
        })
    return results


def line_sources(segment: dict[str, Any], category: str) -> list[Any]:
    columns = {
        "basic": ["AV"], "overtime": ["AW"], "rest_day_friday": ["AY", "AP"],
        "holiday": ["AX", "AO"], "allowances": ["BA", "BB", "BC", "BD"],
        "salary_difference": ["BE"], "sick_leave_pay": ["BF", "BG"],
        "annual_leave_pay": ["BH", "BI"], "advance_recovery": ["BL", "BM", "BQ"],
        "other_adjustments": ["BN"], "social_security": ["BK"], "gross": ["BJ"],
        "total_deductions": ["BO"], "net": ["BP"], "bank_net": ["BU"],
    }
    return [source(segment, column) for column in columns.get(category, []) if source(segment, column)]


def contract_pay(employee: dict[str, Any], segment: dict[str, Any]) -> dict[str, Any]:
    alias = employee["alias"]
    contract = segment["contract_code"]
    row = segment["salary_row"]
    rate = dec(segment["rate_segment"]["amount"])
    days = contract_classification(employee, segment)
    classes = {kind: sum((dec(day["system_by_written_rule"][kind]) for day in days), Decimal(0))
               for kind in ("basic", "overtime", "rest_day", "public_holiday")}
    positive_basic_days = sum(1 for day in days if dec(day["system_by_written_rule"]["basic"]) > 0)
    general_allowance = value(segment, "D") * Decimal(positive_basic_days) / PERIOD_DAYS
    personal_allowance = value(segment, "BB") + value(segment, "BC")
    ss_amount = Decimal("21.75") if alias in ENROLLED and contract == "P" else Decimal(0)
    ss_candidate = Decimal("21.75") if alias in SS_CONFLICT and contract == "P" else Decimal(0)
    system = {
        "basic": classes["basic"] * rate,
        "overtime": classes["overtime"] * rate * OT_MULTIPLIER,
        "rest_day_friday": classes["rest_day"] * rate,
        "holiday": classes["public_holiday"] * rate * Decimal("1.5"),
        "allowances": general_allowance + personal_allowance,
        "salary_difference": value(segment, "BE"),
        "sick_leave_pay": Decimal(0),
        "annual_leave_pay": Decimal(0),
        "advance_recovery": value(segment, "BL") + value(segment, "BM"),
        "other_adjustments": value(segment, "BN"),
        "social_security": ss_amount,
        "income_tax": Decimal(0),
    }
    system["gross"] = sum((system[key] for key in (
        "basic", "overtime", "rest_day_friday", "holiday", "allowances", "salary_difference",
        "sick_leave_pay", "annual_leave_pay")), Decimal(0))
    system["total_deductions"] = sum((system[key] for key in (
        "social_security", "advance_recovery", "other_adjustments", "income_tax")), Decimal(0))
    system["net"] = system["gross"] - system["total_deductions"]
    system["bank_net"] = system["net"].quantize(CENT, rounding=ROUND_DOWN)

    workbook = {
        "basic": value(segment, "AV"),
        "overtime": value(segment, "AW"),
        "rest_day_friday": value(segment, "AY"),
        "holiday": value(segment, "AX"),
        "allowances": value(segment, "BD"),
        "salary_difference": value(segment, "BE"),
        "sick_leave_pay": value(segment, "BG"),
        "annual_leave_pay": value(segment, "BI"),
        "advance_recovery": value(segment, "BL") + value(segment, "BM"),
        "other_adjustments": value(segment, "BN"),
        "social_security": value(segment, "BK"),
        "income_tax": Decimal(0),
        "gross": value(segment, "BJ"),
        "total_deductions": value(segment, "BO"),
        "net": value(segment, "BP"),
        "bank_net": value(segment, "BU"),
    }

    lines: dict[str, Any] = {}
    allowance_mismatch = not close(workbook["allowances"], system["allowances"])
    base_split = not close(workbook["basic"], system["basic"])
    ot_split = not close(workbook["overtime"], system["overtime"])
    for category, system_amount in system.items():
        wb_amount = workbook[category]
        sources = line_sources(segment, category)
        if category == "income_tax":
            sources = ["qa/coverage/GAPS.md G-28", "docs/phases/DECISIONS.md DD-5"]
        if category == "basic" or category == "overtime":
            system_sources = POLICY_SOURCES + [source(segment, "C"), source(segment, "AV"), source(segment, "AW")]
            status = "owner_ruling_needed" if base_split or ot_split else "derived"
            basis = ("Workbook SALARY AV puts all actual contract hours × rate on basic and AW is blank/zero. The written rule separates roster basic and OT at the same rate ×1.0; gross is unchanged, but line placement needs confirmation." if base_split or ot_split
                     else "Computed by contract-day classification and the row's personal hourly rate.")
        elif category == "allowances":
            status = "owner_ruling_needed" if allowance_mismatch else "derived"
            basis = f"BR-11: D × {positive_basic_days} positive-basic dates ÷ 31, plus unprorated BB/BC; exact division is kept."
            system_sources = POLICY_SOURCES + [source(segment, "D"), source(segment, "BA"), source(segment, "BB"), source(segment, "BC")]
        elif category == "social_security":
            status = "owner_ruling_needed" if alias in SS_CONFLICT else "convention"
            basis = "Manual coverage convention: the SALARY list's 290 × 7.5% is charged once/person on P; the 16-day default conflicts for this alias." if alias in SS_CONFLICT else "Manual SALARY list / corpus: 290 × 7.5% = 21.75 once per person, assigned to P only."
            system_sources = [source(segment, "BK"), "tools/corpus/units/05-cementra-other.py", "docs/requirements.md BR-9a, BR-9b, BR-9c, BR-9d", "qa/coverage/GAPS.md G-50, G-59"]
        elif category == "advance_recovery":
            status = "owner_ruling_needed" if alias in ADVANCE_ALIASES else "convention"
            basis = "Only SALARY-posted BL/BM is entered as this month's repayment; the linked company ledger has no voucher/period key and does not establish another deduction." 
            system_sources = [source(segment, "BL"), source(segment, "BM"), source(segment, "BQ"), "سلف!A1:C207", "docs/requirements.md BR-12", "qa/coverage/GAPS.md G-49, G-59"]
        elif category == "income_tax":
            status = "owner_ruling_needed"
            basis = "0 under the labelled G-28 workaround; no workbook tax line or confirmed tax bracket seed is present."
            system_sources = ["qa/coverage/GAPS.md G-28", "docs/phases/DECISIONS.md DD-5"]
        elif category in {"sick_leave_pay", "annual_leave_pay"}:
            status = "derived"
            basis = "No matched Sick row, approved leave request, leave dates, balance or tier is present for this person."
            system_sources = ["Sick!B2:C28", source(segment, "BF"), source(segment, "BG"), source(segment, "BH"), source(segment, "BI"), "docs/requirements.md BR-10a, BR-10b"]
        elif category == "holiday":
            status = "derived"
            basis = "0: this daily-wage KK pattern has no PH-marked days. Official May holidays remain ordinary pattern days under requirements §4.4; see G-64 for the calendar-overlay risk."
            system_sources = ["SALARY!E28:E39", "الدوام!EF2:FK13", "docs/requirements.md §4.4, BR-5a", "qa/coverage/GAPS.md G-64"]
        elif category == "rest_day_friday":
            status = "derived"
            basis = "0 as a separate rest premium: KK schedules all 31 dates, so Friday hours remain ordinary roster basic/OT; corpus has no rest-day machinery."
            system_sources = ["SALARY!E28:E39", "Friday!AU27:AU38", "tools/corpus/units/05-cementra-other.py", "docs/requirements.md FR-FRI-1"]
        elif category == "other_adjustments":
            status = "derived"
            basis = "0: خصومات has no named rows and SALARY BN is zero."
            system_sources = ["خصومات!A1:C1", source(segment, "BN")]
        else:
            status = "owner_ruling_needed" if not close(wb_amount, system_amount) else "derived"
            basis = "Arithmetic from source inputs and the written-rule contract lines."
            system_sources = POLICY_SOURCES + sources
        candidate = ss_candidate if category == "social_security" and alias in SS_CONFLICT else None
        lines[category] = {
            "workbook": category_detail(wb_amount, "reference", sources,
                                         f"Cached SALARY amount for contract row {row}; missing numeric cells are treated as 0.",
                                         candidate=None),
            "system_by_written_rule": category_detail(system_amount, status, system_sources, basis, candidate),
        }

    return {
        "contract": contract,
        "contract_key": f"{alias}:{contract}",
        "salary_row": row,
        "employee_number": segment["employee_number"]["value"],
        "job_title": segment["job_title"]["value"],
        "department": segment["department"]["value"],
        "attendance_type": segment["attendance_type"]["value"],
        "pattern_code": segment["pattern_code"]["value"],
        "pay_model": "daily_wage/personal_hourly",
        "rate": {"amount": text(rate), "unit": "JOD/hour", "source": segment["rate_segment"]["source"]},
        "positive_basic_days": positive_basic_days,
        "classification_totals_hours": {kind: text(amount) for kind, amount in classes.items()},
        "days": days,
        "payslip_lines": lines,
        "system_totals": {key: text(amount) for key, amount in system.items()},
        "technical_formula_controls": {
            "AZ_supplementary_pay_total": {"amount": text(value(segment, "AZ")), "source": source(segment, "AZ")},
            "BA_general_allowance_cached": {"amount": text(value(segment, "BA")), "source": source(segment, "BA")},
            "BQ_remaining_advance_balance": {"amount": text(value(segment, "BQ")), "source": source(segment, "BQ")},
        },
        "advance_inputs": {column: {"amount": text(value(segment, column)), "source": source(segment, column)}
                           for column in ("BL", "BM", "BQ")},
    }


def aggregate_lines(contracts: list[dict[str, Any]], alias: str) -> dict[str, Any]:
    categories = list(contracts[0]["payslip_lines"])
    result: dict[str, Any] = {}
    for category in categories:
        sides = {}
        for side in ("workbook", "system_by_written_rule"):
            amount = sum((dec(contract["payslip_lines"][category][side]["amount"]) for contract in contracts), Decimal(0))
            sources = source_list(*(contract["payslip_lines"][category][side]["sources"] for contract in contracts))
            statuses = [contract["payslip_lines"][category][side]["status"] for contract in contracts]
            status = "owner_ruling_needed" if "owner_ruling_needed" in statuses else "reference" if side == "workbook" else "derived"
            if category == "bank_net" and side == "system_by_written_rule":
                net = sum((dec(contract["payslip_lines"]["net"][side]["amount"]) for contract in contracts), Decimal(0))
                amount = net.quantize(CENT, rounding=ROUND_DOWN)
            sides[side] = category_detail(amount, status, sources,
                                           "Person-level aggregate across all concurrent contract slips; SS remains one contribution per person.")
        result[category] = sides
    return result


def person_day_classification(employee: dict[str, Any], contracts: list[dict[str, Any]]) -> list[dict[str, Any]]:
    result = []
    for day_index, day in enumerate(employee["days"]):
        workbook = {kind: dec(day["classified_hours"][kind]["value"])
                    for kind in ("basic", "overtime", "rest_day", "public_holiday")}
        system = {kind: sum((dec(contract["days"][day_index]["system_by_written_rule"][kind])
                             for contract in contracts), Decimal(0))
                  for kind in ("basic", "overtime", "rest_day", "public_holiday")}
        contract_rows = []
        for contract in contracts:
            contract_day_value = contract["days"][day_index]
            contract_rows.append({"contract": contract["contract"], "salary_row": contract["salary_row"],
                                  "actual_hours": contract_day_value["actual_hours"],
                                  "roster_hours": contract_day_value["roster_hours"],
                                  "roster_code": contract_day_value["roster_code"],
                                  "system_by_written_rule": contract_day_value["system_by_written_rule"]})
        sources = [source for kind in day["classified_hours"] for source in day["classified_hours"][kind]["sources"]]
        written_sources = [part["salary_grid_hours"]["source"] for part in day["row_segments"]]
        mismatch = any(workbook[key] != system[key] for key in workbook)
        result.append({
            "date": day["date"],
            "actual_hours": day["salary_grid_hours"]["value"],
            "workbook": {**{key: text(amount) for key, amount in workbook.items()},
                         "status": "source_inconsistency" if mismatch else "reference", "sources": sources},
            "system_by_written_rule": {**{key: text(amount) for key, amount in system.items()},
                                       "status": "derived", "sources": written_sources,
                                       "basis": "Contract-level KK classification aggregated per person/day; INV-12 uses the summed person net."},
            "is_friday": date.fromisoformat(day["date"]).weekday() == 4,
            "is_public_holiday_date": date.fromisoformat(day["date"]) in PH_DATES,
            "roster_excess_hours": text(sum((dec(row["actual_hours"]) - dec(row["roster_hours"])
                                               for row in contract_rows if dec(row["actual_hours"]) > dec(row["roster_hours"])), Decimal(0))),
            "contracts": contract_rows,
        })
    return result


def advance_rulings(employee: dict[str, Any], contract_rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    if employee["alias"] not in ADVANCE_ALIASES:
        return []
    ledger = employee.get("advance_records", [])
    source_rows = employee["source_rows"]
    records = []
    for contract in contract_rows:
        row = contract["salary_row"]
        segment = next(item for item in source_rows if item["salary_row"] == row)
        bl, bm, bq = (value(segment, col) for col in ("BL", "BM", "BQ"))
        if bl or bm or bq or contract["contract"] == "P":
            records.append({
                "alias": employee["alias"], "contract": contract["contract"], "salary_row": row,
                "workbook_amount": text(bl + bm), "system_by_written_rule_amount": text(bl + bm),
                "current_BL": text(bl), "old_BM": text(bm), "remaining_BQ": text(bq),
                "ledger_rows": [{"row": item["row"], "amount": item["amount"]["value"],
                                 "employee_number": item["employee_number"]["value"],
                                 "name": item["name"]["value"]} for item in ledger],
                "basis": "SALARY BL/BM is visible as a posted deduction; the company-wide ledger has no voucher/period key. Do not infer a repayment from a ledger-only amount.",
                "sources": [source(segment, "BL"), source(segment, "BM"), source(segment, "BQ"),
                            *(item["amount"]["source"] for item in ledger), "docs/requirements.md BR-12", "qa/coverage/GAPS.md G-49, G-59"],
                "status": "owner_ruling_needed",
            })
    return records


def owner_rulings(people: list[dict[str, Any]], reference: dict[str, Any]) -> list[dict[str, Any]]:
    rulings: list[dict[str, Any]] = []
    raw_people = {employee["alias"]: employee for employee in reference["employees"]}
    for employee in people:
        alias = employee["alias"]
        source_person = raw_people[alias]
        for contract in employee["contracts"]:
            allowance = contract["payslip_lines"]["allowances"]
            if allowance["system_by_written_rule"]["status"] == "owner_ruling_needed":
                rulings.append({
                    "id": f"ALLOWANCE-{alias}-{contract['contract']}", "alias": alias,
                    "contract": contract["contract"], "category": "allowances",
                    "workbook_amount": allowance["workbook"]["amount"],
                    "system_by_written_rule_amount": allowance["system_by_written_rule"]["amount"],
                    "source_cells": allowance["workbook"]["sources"],
                    "written_rule_sources": allowance["system_by_written_rule"]["sources"],
                    "reason": "Cached BA differs from D × positive-basic days ÷ 31; retain both values pending confirmation.",
                })
        ss = employee["payslip_lines"]["social_security"]
        if alias in SS_CONFLICT:
            rulings.append({
                "id": f"SS-{alias}", "alias": alias, "category": "social_security",
                "workbook_amount": ss["workbook"]["amount"],
                "system_by_written_rule_amount": ss["system_by_written_rule"]["amount"],
                "candidate_amount": "21.75", "registered_wage_candidate": "290", "employee_rate_candidate": "0.075",
                "source_cells": [source(segment, "BK") for segment in source_person["source_rows"]],
                "written_rule_sources": ["docs/requirements.md BR-9a, BR-9b, BR-9c, BR-9d", "qa/coverage/GAPS.md G-50, G-59"],
                "reason": "This person has at least 16 distinct attended dates and no SALARY BK entry; the manual list is treated as a client override only pending confirmation.",
            })
        rulings.extend(advance_rulings(source_person, employee["contracts"]))

    rulings.append({
        "id": "TAX-G28", "category": "income_tax", "workbook_amount": "0",
        "system_by_written_rule_amount": "0", "candidate_amount": None,
        "source_cells": ["qa/coverage/GAPS.md G-28", "docs/phases/DECISIONS.md DD-5"],
        "reason": "Tax is out of scope under the labelled Jordan-2026 workaround; no confirmed tax bracket seed or workbook tax line exists.",
    })
    if any(contract["payslip_lines"]["basic"]["system_by_written_rule"]["status"] == "owner_ruling_needed"
           for person in people for contract in person["contracts"]):
        rulings.append({
            "id": "PAYSLIP-LINE-SPLIT", "category": "basic/overtime",
            "reason": "Workbook AV puts all row hours × rate on basic; system-by-written-rule separates basic and same-rate OT. Contract gross/net are unchanged; confirm display mapping.",
            "source_cells": ["SALARY!AV28:AZ39", "الدوام!AK2:CW13"],
            "written_rule_sources": ["docs/requirements.md BR-1, BR-21, FR-EMP-16", "tools/corpus/units/05-cementra-other.py"],
        })
    return rulings


def build() -> dict[str, Any]:
    reference = json.loads(REFERENCE.read_text(encoding="utf-8"))
    checks = json.loads(CHECKS.read_text(encoding="utf-8"))
    people = []
    for employee in reference["employees"]:
        contracts = [contract_pay(employee, segment) for segment in employee["source_rows"]]
        person_lines = aggregate_lines(contracts, employee["alias"])
        attended = [day["date"] for day in employee["days"] if dec(day["salary_grid_hours"]["value"]) > 0]
        advance_bearer = any(value(segment, column) for segment in employee["source_rows"] for column in ("BL", "BM"))
        people.append({
            "alias": employee["alias"],
            "name": employee["person_name"]["value"],
            "employee_numbers": [segment["employee_number"]["value"] for segment in employee["source_rows"]],
            "salary_rows": employee["salary_rows"],
            "contract_count": len(contracts),
            "attendance_days": len(attended),
            "first_last_attended_date": [min(attended), max(attended)] if attended else None,
            "hire_date_input": {"date": "2026-01-01" if advance_bearer else "2026-05-01",
                                "status": "placeholder_requires_client_confirmation",
                                "source": "docs/requirements.md FR-EMP-13; SALARY!BL28:BM39" if advance_bearer else "docs/requirements.md FR-EMP-13"},
            "twin_row_decision": employee.get("twin_row_decision"),
            "expected_classification_by_day": person_day_classification(employee, contracts),
            "contracts": contracts,
            "payslip_lines": person_lines,
            "system_totals": {category: side["system_by_written_rule"]["amount"] for category, side in person_lines.items()},
            "person_level_social_security_once": person_lines["social_security"]["system_by_written_rule"]["amount"],
            "person_level_net_before_bank_truncation": person_lines["net"]["system_by_written_rule"]["amount"],
            "inv12_person_level_net_status": "aggregate all contracts before evaluating net; a negative primary contract slip can coexist with a positive person total.",
        })

    all_rulings = owner_rulings(people, reference)
    sum_hours = sum((dec(day["actual_hours"]) for person in people for day in person["expected_classification_by_day"]), Decimal(0))
    contract_count = sum(person["contract_count"] for person in people)
    totals = {}
    for category in ("gross", "total_deductions", "net", "bank_net"):
        totals[category] = {
            side: text(sum((dec(person["payslip_lines"][category][side]["amount"]) for person in people), Decimal(0)))
            for side in ("workbook", "system_by_written_rule")
        }
    return {
        "schema_version": 2,
        "client": "cementra-other",
        "period": "2026-05",
        "timezone": "Asia/Amman",
        "currency": "JOD",
        "source_workbook": reference["source_workbook"],
        "contract_model": "One alias per person; one contract per SALARY row. O02 and O04 P/S rows are concurrent second contracts (lesson 21), not dated rate changes.",
        "basis": {
            "workbook_reference": "qa/coverage/2026-05/cementra-other/reference/employees.json",
            "workbook_self_check": "qa/coverage/2026-05/cementra-other/reference/self-check.json",
            "written_rules": POLICY_SOURCES + ["qa/coverage/GAPS.md G-28, G-49, G-50, G-58, G-59, G-62, G-64"],
            "expected_source_policy": "Cached workbook values and written requirements/corpus only; no API, database or running-system values.",
            "person_level_invariant": "Social security and net reconciliation are evaluated once per person across all contracts (PROMPT lesson 23 / INV-12).",
        },
        "rounding": {
            "attendance": "Exact source decimal hours; no intermediate rounding.",
            "money": "Decimal arithmetic; no intermediate rounding. Retain workbook formula precision and repeating fractions.",
            "system_contract_bank_net": "Truncate each contract net toward zero to 2 decimal places under BR-13.",
            "system_person_bank_net": "Sum exact contract nets per person, then truncate the person total toward zero to 2 decimal places under BR-13 / INV-12.",
            "workbook_bank_net": "Sum cached SALARY BU values, which truncate each source SALARY row independently.",
            "currency": "JOD",
        },
        "calendar": {
            "public_holidays": [item.isoformat() for item in sorted(PH_DATES)],
            "pattern_handling": "KK daily-wage rows have no PH marker; official holiday dates remain ordinary roster days under requirements §4.4. G-64 warns that a site-calendar overlay on daily-wage patterns can incorrectly classify PH and alter the pattern-day allowance denominator.",
            "sources": ["https://www.cbj.gov.jo/ebv4.0/root_storage/en/eb_list_page/banks_holidays_2026.pdf", "https://www.pm.gov.jo/AR//NewsDetails/am0751", "docs/requirements.md §4.4", "qa/coverage/GAPS.md G-64"],
        },
        "population_reconciliation": {
            "salary_rows": reference["reconciliation"]["SALARY"]["rows"],
            "people": reference["employee_count"],
            "contracts": contract_count,
            "hours": text(sum_hours),
            "daily_source_named_rows": reference["reconciliation"]["5_2026"]["named_rows"],
            "daily_source_ghosts": reference["reconciliation"]["5_2026"]["ghost_rows"],
            "formula_checks": checks["formula_check_count"],
            "formula_mismatches": checks["formula_mismatch_count"],
            "cross_sheet_checks": checks["cross_sheet_check_count"],
            "cross_sheet_mismatches": checks["cross_sheet_mismatch_count"],
            "source_inconsistencies": checks["source_inconsistencies"],
        },
        "payroll_totals": totals,
        "conventions": [
            {"id": "SS-MANUAL", "input": "O02/O04/O06 have 21.75 JOD in SALARY BK, backed by the hand-reviewed 290 × 7.5% once/person rule.", "owner_input": "Confirm enrolment and registered wage; O01/O05/O09/O10 meet 16 days but are not listed (G-50/G-59)."},
            {"id": "ADV-POSTED", "input": "Use SALARY BL/BM as current/old posted recovery; keep BQ as remaining-balance evidence. Do not infer a repayment from سلف without a period/voucher key.", "owner_input": "Confirm the ledger-only rows and E-9 hire dates before loading any advance plan (G-49/G-59)."},
            {"id": "OT-SAME-RATE", "input": "Authorize the workbook's roster excess and pay each excess hour at the contract hourly rate ×1.0.", "owner_input": "Attach FR-ATT-6 authorization for the excess hours."},
            {"id": "TAX-G28", "input": "Tax is 0 under the labelled Jordan-2026 coverage workaround.", "owner_input": "Confirm before production setup; bracket seed is not established."},
            {"id": "DATES", "input": "QA hire-date placeholders use 2026-01-01 for people with posted SALARY advances and 2026-05-01 otherwise.", "owner_input": "Confirm actual hire/end dates; observed first/last attendance is not an employment date."},
            {"id": "BILLING", "input": "Payroll-only; no person-day is declared billed.", "owner_input": "No billing comparison until sale-rate/invoice/PO evidence is provided."},
            {"id": "PH-KK", "input": "KK daily-wage pattern has no PH days or PH multiplier; May public-holiday dates are ordinary roster days for this expected oracle.", "owner_input": "Keep daily-wage patterns free of the site-calendar PH overlay (requirements §4.4; G-64)."},
        ],
        "owner_ruling_needed": all_rulings,
        "source_inconsistencies": checks["source_inconsistencies"],
        "employees": people,
    }


def main() -> None:
    payload = build()
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text(json.dumps(payload, ensure_ascii=False, indent=2, allow_nan=False) + "\n", encoding="utf-8")
    print(f"OK: {len(payload['employees'])} people; {sum(p['contract_count'] for p in payload['employees'])} contracts; "
          f"{sum(len(p['expected_classification_by_day']) for p in payload['employees'])} person-days; "
          f"{len(payload['owner_ruling_needed'])} owner rulings; {payload['population_reconciliation']['hours']} hours")


if __name__ == "__main__":
    main()
