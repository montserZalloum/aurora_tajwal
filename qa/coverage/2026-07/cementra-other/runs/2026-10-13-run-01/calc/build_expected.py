#!/usr/bin/env python3
"""Build Cementra Other's contract and person-level July payroll oracle."""
from __future__ import annotations

import json
from decimal import Decimal, ROUND_DOWN
from pathlib import Path
from typing import Any


ROOT = Path(__file__).resolve().parents[7]
RUN = Path(__file__).resolve().parent
REFERENCE = ROOT / "qa/coverage/2026-07/cementra-other/reference/employees.json"
CHECKS = ROOT / "qa/coverage/2026-07/cementra-other/reference/self-check.json"
CENT = Decimal("0.01")
FLOAT_CACHE_TOLERANCE = Decimal("0.000000001")
PATTERN_DAYS = Decimal(26)
DAILY_NORMAL_HOURS = Decimal(8)
ENROLLED = {"C01", "C04", "C06", "C07", "C11"}
SS_CONFLICT = {"C02", "C03", "C05"}
ADVANCE_BEARERS = {"C01", "C06", "C07"}


def d(value: Any) -> Decimal:
    return Decimal(str(value or "0"))


def text(value: Decimal) -> str:
    return format(value.normalize(), "f") if value else "0"


def same_amount(left: Decimal, right: Decimal) -> bool:
    return abs(left - right) <= FLOAT_CACHE_TOLERANCE


def source(segment: dict[str, Any], column: str) -> dict[str, Any] | None:
    cell = segment["salary_columns"].get(column)
    return cell.get("source") if isinstance(cell, dict) else None


def value(segment: dict[str, Any], column: str) -> Decimal:
    return d(segment["salary_columns"].get(column, {}).get("value"))


def row_day(employee: dict[str, Any], salary_row: int, day: dict[str, Any]) -> dict[str, Any]:
    return next(part for part in day["row_segments"] if part["salary_row"] == salary_row)


def contract_days(employee: dict[str, Any], segment: dict[str, Any]) -> list[dict[str, Any]]:
    result = []
    for day in employee["days"]:
        part = row_day(employee, segment["salary_row"], day)
        actual = d(part["salary_grid_hours"]["value"])
        roster = d(part["roster_hours"]["value"])
        if roster > 0:
            basic = min(actual, roster)
            overtime = max(Decimal(0), actual - roster)
            rest = Decimal(0)
        else:
            basic, overtime, rest = Decimal(0), Decimal(0), actual
        result.append({
            "date": day["date"],
            "actual_hours": text(actual),
            "roster_hours": text(roster),
            "basic_hours": text(basic),
            "overtime_hours": text(overtime),
            "rest_day_hours": text(rest),
            "public_holiday_hours": "0",
            "workbook_sources": [part["salary_grid_hours"]["source"], part["roster_hours"]["source"]],
            "classification_source": "BR-1; contract's own KK roster",
        })
    return result


def person_day_classification(employee: dict[str, Any]) -> list[dict[str, Any]]:
    result = []
    for day in employee["days"]:
        workbook = {key: d(day["classified_hours"][key]["value"])
                    for key in ("basic", "overtime", "rest_day", "public_holiday")}
        actual = sum((d(part["salary_grid_hours"]["value"]) for part in day["row_segments"]), Decimal(0))
        rostered = sum((d(part["roster_hours"]["value"]) for part in day["row_segments"]), Decimal(0))
        if rostered == 0:
            written = {"basic": Decimal(0), "overtime": Decimal(0), "rest_day": actual, "public_holiday": Decimal(0)}
        else:
            # FR-EMP-16 retains a worker/day view in parallel with the per-contract view.
            written = {"basic": min(actual, DAILY_NORMAL_HOURS),
                       "overtime": max(Decimal(0), actual - DAILY_NORMAL_HOURS),
                       "rest_day": Decimal(0), "public_holiday": Decimal(0)}
        result.append({
            "date": day["date"],
            "actual_hours": text(actual),
            "workbook": {**{key: text(amount) for key, amount in workbook.items()},
                         "sources": [src for row in day["classified_hours"].values() for src in row["sources"]]},
            "system_by_written_rule": {**{key: text(amount) for key, amount in written.items()},
                                       "sources": [part["salary_grid_hours"]["source"] for part in day["row_segments"]],
                                       "basis": "FR-EMP-16 person/day exposure layer: first 8 weekday hours basic; the remainder overtime; Friday work is rest-day work. Per-contract pay classification is retained separately."},
            "contracts": [{"contract": part["contract_code"], "salary_row": part["salary_row"],
                           "actual_hours": part["salary_grid_hours"]["value"],
                           "roster_hours": part["roster_hours"]["value"],
                           "sources": [part["salary_grid_hours"]["source"], part["roster_hours"]["source"]]}
                          for part in day["row_segments"]],
        })
    return result


def category_detail(amount: Decimal, status: str, sources: list[Any], basis: str,
                    candidate: Decimal | None = None) -> dict[str, Any]:
    detail: dict[str, Any] = {"amount": text(amount), "status": status, "sources": sources, "basis": basis}
    if candidate is not None:
        detail["candidate_amount"] = text(candidate)
    return detail


def contract_payslip(employee: dict[str, Any], segment: dict[str, Any]) -> tuple[dict[str, Any], dict[str, Any]]:
    alias = employee["alias"]
    contract_code = segment["contract_code"]
    salary_row = segment["salary_row"]
    rate = d(segment["rate_segment"]["amount"])
    days = contract_days(employee, segment)
    class_hours = {
        kind: sum((d(day[f"{kind}_hours"]) for day in days), Decimal(0))
        for kind in ("basic", "overtime", "rest_day", "public_holiday")
    }
    system_money = {kind: class_hours[key] * rate for kind, key in {
        "basic": "basic", "overtime": "overtime", "rest_day_friday": "rest_day",
        "holiday": "public_holiday",
    }.items()}
    positive_basic_days = sum(1 for day in days if d(day["basic_hours"]) > 0)
    general = d(segment["allowance_inputs"]["D"]["value"]) * Decimal(positive_basic_days) / PATTERN_DAYS
    personal_bonus = value(segment, "BB") + value(segment, "BC")
    system_money["allowances"] = general + personal_bonus
    system_money["salary_difference"] = value(segment, "BE")
    system_money["sick_leave_pay"] = Decimal(0)
    system_money["annual_leave_pay"] = Decimal(0)
    system_money["advance_recovery"] = value(segment, "BL") + value(segment, "BM")
    system_money["other_adjustments"] = value(segment, "BN")
    system_money["social_security"] = Decimal("21.75") if alias in ENROLLED and contract_code == "P" else Decimal(0)
    system_money["income_tax"] = Decimal(0)
    system_money["gross"] = sum((system_money[key] for key in (
        "basic", "overtime", "rest_day_friday", "holiday", "allowances",
        "salary_difference", "sick_leave_pay", "annual_leave_pay")), Decimal(0))
    system_money["total_deductions"] = sum((system_money[key] for key in (
        "social_security", "advance_recovery", "other_adjustments", "income_tax")), Decimal(0))
    system_money["net"] = system_money["gross"] - system_money["total_deductions"]
    system_money["bank_net"] = system_money["net"].quantize(CENT, rounding=ROUND_DOWN)

    workbook_money = {
        "basic": value(segment, "AV"),
        "overtime": value(segment, "AZ"),
        "rest_day_friday": Decimal(0),
        "holiday": value(segment, "AO") + value(segment, "AX"),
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
    workbook_columns = {
        "basic": ["AV"], "overtime": ["AZ"], "rest_day_friday": ["AP"],
        "holiday": ["AO", "AX"], "allowances": ["BD"], "salary_difference": ["BE"],
        "sick_leave_pay": ["BF", "BG"], "annual_leave_pay": ["BH", "BI"],
        "advance_recovery": ["BL", "BM"], "other_adjustments": ["BN"],
        "social_security": ["BK"], "income_tax": [], "gross": ["BJ"],
        "total_deductions": ["BO"], "net": ["BP"], "bank_net": ["BU"],
    }
    policy_sources = ["tools/corpus/units/07-cementra.py", "docs/requirements.md BR-1, FR-EMP-16, BR-21", "orchestrator ruling CEMO-REF delta 1"]
    lines: dict[str, Any] = {}
    for category, system_amount in system_money.items():
        wb_amount = workbook_money[category]
        workbook_sources = [source(segment, col) for col in workbook_columns[category] if source(segment, col)]
        if category == "income_tax":
            workbook_sources = ["qa/coverage/GAPS.md G-28"]
        if category == "rest_day_friday":
            workbook_sources += [item["values"]["AU"]["source"] for item in employee["friday_sheet"]
                                 if item["salary_row"] == salary_row and item["values"].get("AU")]
        if category == "social_security":
            wb_status = "owner_ruling_needed" if alias in SS_CONFLICT else "reference"
            sys_status = "owner_ruling_needed" if alias in SS_CONFLICT else "convention"
            ss_candidate = Decimal("21.75") if alias in SS_CONFLICT and contract_code == "P" else Decimal(0)
            lines[category] = {
                "workbook": category_detail(wb_amount, wb_status, workbook_sources,
                                             "Cached SALARY BK row value; SS is one contribution per person."),
                "system_by_written_rule": category_detail(system_amount, sys_status,
                    workbook_sources + ["docs/requirements.md BR-9a, BR-9c, BR-9d", "orchestrator ruling SS-LIST"],
                    "CONVENTION SS-LIST: listed enrolment at 290 × 7.5% once/person; C02/C03/C05 use 0 as not enrolled, with the 16-day default conflict still open (K-049).",
                    ss_candidate if ss_candidate is not None else None),
            }
            continue
        mismatch = not same_amount(system_amount, wb_amount)
        status = "owner_ruling_needed" if mismatch else ("convention" if category in {"income_tax", "advance_recovery", "rest_day_friday", "overtime"} else "computed_by_written_rule")
        if category in {"basic", "overtime", "rest_day_friday"}:
            basis = ("Workbook AV records all actual hours × row rate in one basic amount; system uses contract-level BR-1 classes and the flat ×1.0 rate, so money is re-presented across basic/OT/rest-day lines. Gross is unchanged. "
                     "The line placement follows the contract pattern; owner confirms display semantics if matching workbook columns is required.")
            if mismatch:
                status = "owner_ruling_needed"
        elif category == "allowances":
            basis = f"BR-11: D × {positive_basic_days} contract dates with positive basic ÷ 26, plus unprorated BB/BC; exact division is kept."
        elif category == "advance_recovery":
            basis = "CONVENTION ADV: only cached SALARY BL/BM recovery is entered; ledger-only rows recover 0. Principal conventions are recorded separately in setup-inputs.md."
        elif category == "income_tax":
            basis = "CONVENTION TAX: 0 under the labelled Jordan-2026 workaround in G-28; confirm because the bracket seed is missing."
        elif category in {"sick_leave_pay", "annual_leave_pay"}:
            basis = "No approved leave input or eligible hours appear in the workbook; system input is 0 for this period."
        elif category == "rest_day_friday":
            basis = "Friday/rest hours are shown at the contract hourly rate ×1.0, with no rest premium under the corpus."
        elif category == "salary_difference":
            basis = "SALARY BE is blank/zero; no written-rule difference is added."
        elif category == "other_adjustments":
            basis = "No named خصومات row; SALARY BN is 0."
        elif category in {"gross", "total_deductions", "net", "bank_net"}:
            basis = "Arithmetic from the contract's written-rule lines; bank net truncates toward zero to 2 decimals at contract-slip level."
        else:
            basis = "Computed from the contract's row-specific rate and source inputs."
        system_sources = policy_sources + [source(segment, col) for col in workbook_columns[category]
                                           if source(segment, col)]
        if category == "allowances":
            system_sources += [segment["allowance_inputs"]["D"]["source"], source(segment, "BA")]
        lines[category] = {
            "workbook": category_detail(wb_amount, "reference", workbook_sources,
                                         f"Cached SALARY {', '.join(workbook_columns[category]) or 'zero by convention'} value for this contract row."),
            "system_by_written_rule": category_detail(system_amount, status, system_sources, basis),
        }
    contract = {
        "contract": contract_code,
        "contract_key": f"{alias}:{contract_code}",
        "salary_row": salary_row,
        "employee_number": segment["employee_number"]["value"],
        "job_title": segment["job_title"]["value"],
        "department": segment["department"]["value"],
        "pattern_code": segment["pattern_code"]["value"],
        "pay_model": "daily_wage/personal_hourly",
        "rate": {"amount": text(rate), "unit": "JOD/hour", "source": segment["rate_segment"]["source"],
                 "effective_from": None, "effective_from_status": "not_applicable_concurrent_contract"},
        "daily_hours": [{"date": day["date"], "hours": day["actual_hours"],
                         "source": row_day(employee, salary_row, next(row for row in employee["days"] if row["date"] == day["date"]))["salary_grid_hours"]["source"]}
                        for day in days],
        "hours_summary": {f"{key}_hours": text(amount) for key, amount in class_hours.items()},
        "classification_by_day": days,
        "payslip_lines": lines,
        "system_money": {key: text(amount) for key, amount in system_money.items()},
    }
    return contract, system_money


def sum_side(contracts: list[dict[str, Any]], category: str, side: str) -> Decimal:
    return sum((d(contract["payslip_lines"][category][side]["amount"]) for contract in contracts), Decimal(0))


def person_lines(contracts: list[dict[str, Any]], alias: str, source_rows: list[dict[str, Any]]) -> dict[str, Any]:
    categories = contracts[0]["payslip_lines"].keys()
    result: dict[str, Any] = {}
    for category in categories:
        workbook = sum_side(contracts, category, "workbook")
        system = sum_side(contracts, category, "system_by_written_rule")
        all_sources = [src for contract in contracts for side in ("workbook", "system_by_written_rule")
                       for src in contract["payslip_lines"][category][side]["sources"]]
        statuses = [contract["payslip_lines"][category]["system_by_written_rule"]["status"] for contract in contracts]
        status = "owner_ruling_needed" if "owner_ruling_needed" in statuses else (
            "convention" if "convention" in statuses else "computed_by_written_rule")
        basis = f"Sum of {category} line across the person's SALARY contracts; SS is assigned once to P."
        if category == "bank_net":
            exact_person_net = sum((d(contract["system_money"]["net"]) for contract in contracts), Decimal(0))
            system = exact_person_net.quantize(CENT, rounding=ROUND_DOWN)
            basis = "Person-level net rounded once: truncate exact aggregate net toward zero to 2 decimals under BR-13. Per-contract bank-net values are separately available on the contract rows."
        result[category] = {
            "workbook": category_detail(workbook, "reference", all_sources, f"Sum of cached SALARY row values for {alias} across contracts."),
            "system_by_written_rule": category_detail(system, status, all_sources, basis),
        }
    return result


def rulings(people: list[dict[str, Any]], reference: dict[str, Any], checks: dict[str, Any]) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    ss_people = [row for row in people if row["alias"] in SS_CONFLICT]
    if ss_people:
        source_people = [row for row in reference["employees"] if row["alias"] in SS_CONFLICT]
        rows.append({
            "id": "K-049-SS-ENROLMENT",
            "kind": "owner_ruling_needed",
            "issue": "Confirm C02/C03/C05 are not enrolled. Oracle convention uses 0; the BR-9a 16-day default would be 21.75 JOD/person if enrolled at 290 JOD.",
            "aliases": sorted(SS_CONFLICT),
            "workbook_amount_by_alias": {row["alias"]: row["payslip_lines"]["social_security"]["workbook"]["amount"] for row in ss_people},
            "system_by_written_rule_amount_by_alias": {row["alias"]: row["payslip_lines"]["social_security"]["system_by_written_rule"]["amount"] for row in ss_people},
            "conditional_candidate_amount_by_alias": {row["alias"]: "21.75" for row in ss_people},
            "sources": [segment["salary_columns"]["BK"]["source"] for employee in source_people for segment in employee["source_rows"]] +
                       ["tools/corpus/units/07-cementra.py manual list", "docs/requirements.md BR-9a, BR-9c, BR-9d", "orchestrator convention SS-LIST"],
        })
    ledger_aliases = ["C04", "C08", "C09", "C12", "C13", "C14"]
    rows.append({"id": "ADV-LEDGER", "kind": "owner_ruling_needed", "issue": "Confirm ledger-only advances have no July recovery. The oracle follows the convention and enters 0; only SALARY BL/BM amounts are recovered.",
                 "aliases": ledger_aliases, "amount_used": "0", "client_input": "Confirm repayment posting/voucher and person key for any future recovery.",
                 "sources": ["سلف!A2:D50", "SALARY!BL28:BM47", "SALARY!BQ28:BQ47", "docs/requirements.md BR-12", "orchestrator convention ADV-LEDGER"]})
    rows.append({"id": "OT-AUTH", "kind": "owner_ruling_needed", "issue": "Attach the supporting approval required by FR-ATT-6 for each recorded workday excess; this oracle's convention authorizes exactly the workbook hours and prices every hour at ×1.0.",
                 "amounts_are_concrete": True, "aliases": [p["alias"] for p in people],
                 "sources": ["SALARY!F28:AJ47", "docs/requirements.md FR-ATT-6, BR-21", "tools/corpus/units/07-cementra.py", "orchestrator convention OT-AUTH"]})
    rows.append({"id": "G-28-TAX", "kind": "owner_ruling_needed", "issue": "Confirm the labelled Jordan-2026 tax workaround before configuration. The repository marks bracket/exemption data unconfirmed; monthly workbook wages alone do not establish annual taxable income or that every person is below a first threshold. Oracle amount remains 0 by explicit convention.",
                 "amount_used": "0", "threshold_claim_confirmed": False,
                 "sources": ["qa/coverage/GAPS.md G-28", "docs/phases/DECISIONS.md DD-5", "orchestrator convention TAX"]})
    rows.append({"id": "HIRE-DATES", "kind": "owner_ruling_needed", "issue": "Confirm actual hire dates; placeholders are 2026-01-01 for C01/C06/C07 and 2026-07-01 for others. Attendance appearance is not an employment date.",
                 "aliases": [p["alias"] for p in people], "sources": ["SALARY!F28:AJ47", "docs/requirements.md FR-EMP-1, FR-EMP-13", "orchestrator convention HIRE"]})
    rows.append({"id": "K-053-SOURCE-MIRROR", "kind": "owner_ruling_needed", "issue": "Correct the 7_2026 rate/allowance/name mirror for future migration; SALARY remains payroll truth for this oracle, and SI-003/SI-005 remain source inconsistencies.",
                 "amounts_are_concrete": True, "aliases": ["C03", "C07", "C08", "C09", "C10"],
                 "sources": ["7_2026!AJ3:AK26", "SALARY!B28:D47", "reference/self-check.json SI-003, SI-005"]})
    line_differences = []
    for person in people:
        for contract in person["contracts"]:
            for category in ("basic", "overtime", "rest_day_friday"):
                sides = contract["payslip_lines"][category]
                workbook_amount = d(sides["workbook"]["amount"])
                written_amount = d(sides["system_by_written_rule"]["amount"])
                if not same_amount(workbook_amount, written_amount):
                    line_differences.append({"alias": person["alias"], "contract": contract["contract"],
                                             "salary_row": contract["salary_row"], "category": category,
                                             "workbook_amount": text(workbook_amount),
                                             "system_by_written_rule_amount": text(written_amount),
                                             "workbook_sources": sides["workbook"]["sources"],
                                             "written_rule_sources": sides["system_by_written_rule"]["sources"]})
    if line_differences:
        rows.append({"id": "PAYSLIP-LINE-SPLIT", "kind": "owner_ruling_needed",
                     "issue": "Workbook AV stores all row hours × rate in basic; the system re-presents the same flat-rate money across contract basic/OT/rest-day lines. Confirm line display mapping; contract gross/net are unaffected.",
                     "differences": line_differences,
                     "sources": ["SALARY!AV28:AZ47", "docs/requirements.md BR-1, FR-EMP-16, BR-21", "tools/corpus/units/07-cementra.py", "orchestrator convention OT-AUTH"]})
    return rows


def main() -> None:
    reference = json.loads(REFERENCE.read_text(encoding="utf-8"))
    checks = json.loads(CHECKS.read_text(encoding="utf-8"))
    output_people = []
    for employee in reference["employees"]:
        contract_rows = []
        for segment in employee["source_rows"]:
            contract, _ = contract_payslip(employee, segment)
            contract_rows.append(contract)
        person = {
            "alias": employee["alias"],
            "name": employee["name"]["value"],
            "employee_numbers": [segment["employee_number"]["value"] for segment in employee["source_rows"]],
            "salary_rows": employee["salary_rows"],
            "contract_count": len(contract_rows),
            "attendance_days": sum(1 for day in employee["days"] if d(day["salary_grid_hours"]["value"]) > 0),
            "hire_date": "2026-01-01" if employee["alias"] in ADVANCE_BEARERS else "2026-07-01",
            "expected_classification_by_day": person_day_classification(employee),
            "contracts": contract_rows,
        }
        person["payslip_lines"] = person_lines(contract_rows, employee["alias"], employee["source_rows"])
        system_lines = person["payslip_lines"]
        person["system_totals"] = {category: sides["system_by_written_rule"]["amount"]
                                    for category, sides in system_lines.items()}
        output_people.append(person)

    all_rulings = rulings(output_people, reference, checks)
    payload = {
        "schema_version": 2,
        "client": "cementra-other",
        "period": "2026-07",
        "timezone": "Asia/Amman",
        "currency": "JOD",
        "source_workbook": reference["source_workbook"],
        "contract_model": "one person per alias; one contract per SALARY row (P=non-suffix primary, S=suffix-1 concurrent second contract)",
        "basis": {
            "workbook_reference": "qa/coverage/2026-07/cementra-other/reference/employees.json",
            "workbook_self_check": "qa/coverage/2026-07/cementra-other/reference/self-check.json",
            "written_rules": ["docs/requirements.md BR-1, BR-9a, BR-9c, BR-9d, BR-10a, BR-10b, BR-11, BR-12, BR-13, BR-21, FR-ATT-6, FR-EMP-2, FR-EMP-3, FR-EMP-10, FR-EMP-13, FR-EMP-15, FR-EMP-16, G-28",
                               "tools/corpus/units/07-cementra.py", "docs/phases/DECISIONS.md PD-673"],
            "expected_source_policy": "Workbook cached values and written requirements/corpus plus explicit CEMO-REF delta-1 conventions only; no API, database or running-system values.",
        },
        "rounding": {
            "attendance": "exact source decimal hours; no intermediate rounding",
            "money": "exact Decimal arithmetic; no intermediate rounding; retain workbook formula precision",
            "system_contract_bank_net": "truncate each contract net toward zero to 2 decimals under BR-13",
            "system_person_bank_net": "aggregate exact contract net, then truncate the person total toward zero to 2 decimals under BR-13",
            "workbook_bank_net": "sum cached SALARY BU per contract row, where each row has already been truncated",
            "currency": "JOD",
        },
        "conventions": [
            {"id": "SS-LIST", "input": "C01/C04/C06/C07/C11 enrolled at 290 JOD × 7.5%; C02/C03/C05 not enrolled", "amount": "21.75 once/person or 0", "owner_input": "Confirm enrollment and registered wage; K-049 remains open for C02/C03/C05."},
            {"id": "ADV", "input": "Only SALARY-recovered BL/BM amounts are entered; principal = installment + BQ if present, otherwise installment", "owner_input": "Confirm ledger-only ADV-LEDGER recovery remains 0."},
            {"id": "OT-AUTH", "input": "Authorize exactly workbook roster excess; accept workbook Friday work; price every paid hour at row rate ×1.0", "owner_input": "Attach FR-ATT-6 supporting approval for excess hours."},
            {"id": "TAX", "input": "0 under labelled Jordan-2026 workaround in G-28", "owner_input": "Confirm before configuration; first-bracket treatment is not seeded."},
            {"id": "HIRE", "input": "2026-01-01 for C01/C06/C07; 2026-07-01 for remaining aliases", "owner_input": "Confirm actual employment dates."},
            {"id": "BILLING", "input": "Payroll only; not billed", "owner_input": "None for this payroll oracle; no invoice/sale-rate evidence exists."},
            {"id": "SALARY-TRUTH", "input": "SALARY drives payroll; 7_2026 is an input/mirror", "owner_input": "Repair mirror SI-003/SI-005 for migration."},
        ],
        "owner_ruling_needed": all_rulings,
        "source_inconsistencies": checks["source_inconsistencies"],
        "employees": output_people,
    }
    out = RUN / "expected.json"
    out.write_text(json.dumps(payload, ensure_ascii=False, indent=2, allow_nan=False) + "\n", encoding="utf-8")
    print(f"OK: {len(output_people)} people; {sum(p['contract_count'] for p in output_people)} contracts; {sum(len(p['expected_classification_by_day']) for p in output_people)} person-days; {len(all_rulings)} owner inputs")


if __name__ == "__main__":
    main()
