#!/usr/bin/env python3
"""Build the JPMC/Shadeeh July oracle from the workbook reference and written rules."""
from __future__ import annotations

import json
from datetime import date, timedelta
from decimal import Decimal, ROUND_DOWN
from pathlib import Path
from typing import Any


ROOT = Path(__file__).resolve().parents[7]
REFERENCE = ROOT / "qa/coverage/2026-07/jpmc-shadeeh/reference/employees.json"
OUTPUT = Path(__file__).resolve().parent / "expected.json"
CALENDAR_DAYS = 31
HOUR = Decimal("8")
MONTH_HOURS = HOUR * CALENDAR_DAYS
RATE_SS = Decimal("0.075")


def dec(value: Any) -> Decimal:
    if value is None or value == "":
        return Decimal(0)
    return Decimal(str(value))


def fmt(value: Decimal | None) -> str | None:
    if value is None:
        return None
    if value == 0:
        return "0"
    return format(value.normalize(), "f")


def source_of(cell: dict[str, Any] | None) -> list[dict[str, Any]]:
    source = (cell or {}).get("source")
    return [source] if source else []


def salary_cell(employee: dict[str, Any], column: str) -> dict[str, Any]:
    return employee["salary_columns"][column]


def value(employee: dict[str, Any], column: str) -> Any:
    return salary_cell(employee, column).get("value")


def nonzero(value_: Any) -> bool:
    return dec(value_) != 0


def amount_detail(amount: Decimal | None, status: str, sources: list[dict[str, Any]], basis: str,
                  **extra: Any) -> dict[str, Any]:
    return {"amount": fmt(amount), "status": status, "sources": sources, "basis": basis, **extra}


def source_columns(employee: dict[str, Any], *columns: str) -> list[dict[str, Any]]:
    return [salary_cell(employee, column)["source"] for column in columns]


def daily_classification(employee: dict[str, Any], day: dict[str, Any]) -> dict[str, Decimal]:
    actual = dec(day["salary_grid_hours"].get("value"))
    roster_raw = day["roster_hours"].get("value")
    roster = dec(roster_raw)
    if str(roster_raw).strip().upper() == "PH":
        return {"basic": Decimal(0), "overtime": Decimal(0), "rest_day": Decimal(0), "public_holiday": actual}
    if roster > 0:
        return {"basic": min(actual, roster), "overtime": max(actual - roster, Decimal(0)),
                "rest_day": Decimal(0), "public_holiday": Decimal(0)}
    return {"basic": Decimal(0), "overtime": Decimal(0), "rest_day": max(actual, Decimal(0)),
            "public_holiday": Decimal(0)}


def weekly_completion_ratio(employee: dict[str, Any], system_days: list[dict[str, Decimal]]) -> tuple[Decimal, int, int]:
    weeks: dict[date, list[int]] = {}
    for index, day in enumerate(employee["days"]):
        date_value = date.fromisoformat(day["date"])
        # Friday is the weekly rest day; the configured ratio uses Saturday–Thursday.
        if date_value.weekday() == 4 or dec(day["roster_hours"].get("value")) <= 0:
            continue
        week_start = date_value - timedelta(days=(date_value.weekday() - 5) % 7)
        weeks.setdefault(week_start, []).append(index)
    available = sum(len(indices) for indices in weeks.values())
    worked = sum(1 for indices in weeks.values() for index in indices if system_days[index]["basic"] > 0)
    return (Decimal(worked) / Decimal(available) if available else Decimal(0), worked, available)


def roster_schedule(employee: dict[str, Any], day_number: int) -> list[dict[str, Any]]:
    return [row["daily_codes"][day_number - 1] for row in employee["roster_rows"]
            if len(row.get("daily_codes", [])) >= day_number]


def owner_item(item_id: str, issue: str, aliases: list[str], sources: list[dict[str, Any]],
               workbook_value: Any, system_value: Any, impact: str) -> dict[str, Any]:
    prefix = item_id.split("-", 1)[0]
    rule_sources = {
        "ROSTER": ["docs/requirements.md BR-1", "docs/requirements.md FR-ROS-8"],
        "PAY": ["docs/requirements.md §4.6", "tools/corpus/units/07-jpmc-shadeeh.py"],
        "LEAVE": ["docs/requirements.md BR-10a/BR-10b"],
        "ADV": ["docs/requirements.md BR-12", "docs/phases/DECISIONS.md PD-402"],
        "REST": ["docs/requirements.md BR-6/BR-6a", "tools/corpus/units/07-jpmc-shadeeh.py"],
        "SS": ["docs/requirements.md BR-9a/BR-9d", "qa/coverage/GAPS.md G-50"],
        "OT": ["docs/requirements.md FR-ATT-6", "docs/requirements.md BR-21"],
        "SITE": ["docs/requirements.md FR-EMP-2", "docs/requirements.md BR-14"],
        "EMPLOYMENT": ["docs/requirements.md FR-MIG-2", "docs/requirements.md BR-9a"],
        "DIFF": ["docs/requirements.md BR-16"],
        "PENALTY": ["docs/requirements.md BR-16", "docs/requirements.md BR-12"],
    }.get(prefix, [])
    return {"id": item_id, "issue": issue, "aliases": aliases, "sources": sources,
            "written_rule_sources": rule_sources, "workbook": workbook_value,
            "system_by_written_rule": system_value, "impact": impact}


def build_employee(employee: dict[str, Any]) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    alias = employee["alias"]
    pay_type = employee["attendance_type"]["value"]
    monthly = pay_type == "شهري"
    pattern = employee["pattern_code"]["value"]
    salary = dec(value(employee, "C"))
    rate = salary / MONTH_HOURS if monthly else Decimal(14) / HOUR
    actual_days: list[dict[str, Decimal]] = [daily_classification(employee, day) for day in employee["days"]]
    completion, weekly_worked, weekly_available = weekly_completion_ratio(employee, actual_days)
    required_hours = sum((dec(day["roster_hours"].get("value")) for day in employee["days"]), Decimal(0))
    rest_gap = max(MONTH_HOURS - required_hours, Decimal(0)) if monthly else Decimal(0)
    paid_rest_hours = rest_gap * completion if monthly else Decimal(0)
    actual_basic_days = sum(1 for result in actual_days if result["basic"] > 0)
    pattern_days = sum(1 for day in employee["days"] if dec(day["roster_hours"].get("value")) > 0)
    general_allowance = dec(value(employee, "D")) * Decimal(actual_basic_days) / Decimal(pattern_days or 1)
    personal_allowance = dec(value(employee, "BB"))
    bonus = dec(value(employee, "BC"))
    system_allowances = general_allowance + personal_allowance + bonus

    daily_rows: list[dict[str, Any]] = []
    off_pattern_days: list[int] = []
    roster_conflicts: list[dict[str, Any]] = []
    for source_day, system in zip(employee["days"], actual_days):
        number = source_day["day"]
        workbook = {name: dec(source_day["classified_hours"][name].get("value"))
                    for name in ("basic", "overtime", "rest_day", "public_holiday")}
        if system["rest_day"] > 0:
            off_pattern_days.append(number)
        roster_cells = roster_schedule(employee, number)
        if roster_cells:
            sal_work = dec(source_day["roster_hours"].get("value")) > 0
            for roster_cell in roster_cells:
                roster_code = roster_cell.get("value")
                roster_code_normalized = str(roster_code or "").strip().upper()
                if roster_code_normalized not in {"D", "OFF"}:
                    continue
                roster_work = roster_code_normalized == "D"
                if roster_work != sal_work:
                    roster_conflicts.append({
                        "day": number, "roster_code": roster_code, "roster_source": roster_cell["source"],
                        "salary_pattern_hours": source_day["roster_hours"].get("value"),
                        "salary_pattern_source": source_day["roster_hours"]["source"],
                        "actual_hours": fmt(dec(source_day["salary_grid_hours"].get("value"))),
                    })
        daily_rows.append({
            "date": source_day["date"], "day": number,
            "roster_hours": source_day["roster_hours"].get("value"),
            "actual_hours": fmt(dec(source_day["salary_grid_hours"].get("value"))),
            "salary_grid_code": source_day["salary_grid_code"].get("value"),
            "classification": {
                "workbook": {
                    **{key: fmt(value_) for key, value_ in workbook.items()},
                    "sources": {key: source_day["classified_hours"][key]["source"] for key in workbook},
                },
                "system_by_written_rule": {
                    **{key: fmt(value_) for key, value_ in system.items()},
                    "sources": {"actual": source_day["salary_grid_hours"]["source"],
                                "roster": source_day["roster_hours"]["source"],
                                "rule": "docs/requirements.md BR-1"},
                },
            },
            "owner_ruling_needed": [
                {"issue": "Roster daily code conflicts with SALARY pattern; choose schedule authority",
                 "roster_code": conflict["roster_code"], "roster_source": conflict["roster_source"],
                 "salary_pattern_hours": conflict["salary_pattern_hours"],
                 "salary_pattern_source": conflict["salary_pattern_source"]}
                for conflict in roster_conflicts if conflict["day"] == number
            ],
        })

    basic_hours = sum((row["basic"] for row in actual_days), Decimal(0))
    overtime_hours = sum((row["overtime"] for row in actual_days), Decimal(0))
    rest_work_hours = sum((row["rest_day"] for row in actual_days), Decimal(0))
    holiday_hours = sum((row["public_holiday"] for row in actual_days), Decimal(0))
    basic_system = basic_hours * rate if monthly else basic_hours * Decimal(14) / HOUR
    ot_rate = rate * Decimal("1.25") if monthly else Decimal(1)
    overtime_system = overtime_hours * ot_rate
    rest_work_system = rest_work_hours * (rate * Decimal("1.5") if monthly else Decimal(1))
    holiday_system = holiday_hours * rate * Decimal("1.5") if monthly else Decimal(0)
    rest_entitlement_system = paid_rest_hours * rate if monthly else Decimal(0)

    workbook_paid_rest = dec(value(employee, "AP")) * rate if monthly else Decimal(0)
    workbook_rest_work = dec(value(employee, "AY"))
    workbook_rest_total = workbook_paid_rest + workbook_rest_work
    if monthly:
        workbook_basic = dec(value(employee, "AV")) - workbook_paid_rest
        workbook_rest_friday = workbook_rest_total
    else:
        workbook_basic = dec(value(employee, "AV"))
        workbook_rest_friday = workbook_rest_work

    workbook_allowance = dec(value(employee, "BD"))
    workbook_salary_difference = dec(value(employee, "BE"))
    workbook_sick = dec(value(employee, "BG"))
    workbook_annual = dec(value(employee, "BI"))
    workbook_advance = dec(value(employee, "BL")) + dec(value(employee, "BM"))
    workbook_ss = dec(value(employee, "BK"))
    workbook_penalty = dec(value(employee, "BN"))
    workbook_gross = dec(value(employee, "BJ"))
    workbook_deductions = dec(value(employee, "BO"))
    workbook_net = dec(value(employee, "BP"))
    workbook_bank = dec(value(employee, "BU"))

    annual_hours = dec(value(employee, "BH"))
    annual_rate = rate
    annual_candidate = annual_hours * annual_rate
    has_advance_evidence = nonzero(value(employee, "BL")) or nonzero(value(employee, "BM")) or bool(employee["advance_records"])
    current_recovery_unknown = has_advance_evidence
    attendance_days = sum(1 for day in employee["days"] if dec(day["salary_grid_hours"].get("value")) > 0)
    if monthly and attendance_days >= 16:
        ss_eligible = True
        ss_eligibility_status = "monthly_default_eligible_at_16_plus_attendance_days"
        ss_eligibility_unresolved = False
    elif monthly:
        ss_eligible = False
        ss_eligibility_status = "monthly_first_month_exception_requires_hire_date"
        ss_eligibility_unresolved = True
    else:
        ss_eligible = attendance_days >= 16
        ss_eligibility_status = "daily_threshold_met" if ss_eligible else "daily_threshold_not_met"
        ss_eligibility_unresolved = False
    ss_reference = employee.get("salary_reference_table", {}).get("values", {}).get("social_security_contribution", {})
    ss_reference_value = ss_reference.get("value")
    ss_candidate_from_C = salary * RATE_SS if (ss_eligible or ss_eligibility_unresolved) else Decimal(0)
    ss_unknown = ss_eligible or ss_eligibility_unresolved
    bn_formula = salary_cell(employee, "BN").get("formula", "")
    penalty_unknown = "#REF!" in str(bn_formula)

    friday_source_cells = [employee["friday_sheet"]["values"][column]["source"]
                           for column in ("AN", "AO", "AP", "AQ", "AR", "AS", "AT", "AU", "AV")]
    rest_rule_source_cells = [source for day in employee["days"]
                              for source in (day["salary_grid_hours"]["source"], day["roster_hours"]["source"])]
    line_sources: dict[str, list[dict[str, Any]]] = {
        "basic": source_columns(employee, "AV", "AM", "C", "AP"),
        "overtime": source_columns(employee, "AW", "AN", "C"),
        "rest_day_friday": source_columns(employee, "AP", "AY", "C") + friday_source_cells + rest_rule_source_cells,
        "holiday": source_columns(employee, "AX", "AO", "C"),
        "allowances": source_columns(employee, "BA", "BB", "BC", "BD", "D"),
        "salary_difference": source_columns(employee, "BE"),
        "sick_leave_pay": source_columns(employee, "BF", "BG"),
        "annual_leave_pay": source_columns(employee, "BH", "BI"),
        "advance_recovery": source_columns(employee, "BL", "BM"),
        "social_security": source_columns(employee, "BK", "C"),
        "other_deductions": source_columns(employee, "BN"),
        "income_tax": [], "gross": source_columns(employee, "BJ"),
        "total_deductions": source_columns(employee, "BO"), "net": source_columns(employee, "BP"),
        "bank_net": source_columns(employee, "BU"),
    }
    lines = {
        "basic": {
            "workbook": amount_detail(workbook_basic, "cached_salary_formula_decomposed" if monthly else "cached_salary_formula",
                                       line_sources["basic"], "Monthly SALARY!AV decomposed into AM and AP at C/(8×31); daily uses SALARY!AV."),
            "system_by_written_rule": amount_detail(basic_system, "derived", line_sources["basic"],
                "BR-1 basic hours × monthly C/248 or daily 14/8 JOD per hour."),
        },
        "overtime": {
            "workbook": amount_detail(dec(value(employee, "AW")), "cached_salary_formula", line_sources["overtime"],
                                       "SALARY!AW cached value; missing/overridden AN values are separately identified in self-check."),
            "system_by_written_rule": amount_detail(overtime_system, "conditional_on_overtime_authorization", line_sources["overtime"],
                "BR-1 workday excess × 1.25 × monthly base hourly rate, or daily flat 1 JOD/h; FR-ATT-6 authorization gate."),
        },
        "rest_day_friday": {
            "workbook": amount_detail(workbook_rest_friday, "cached_salary_formula_and_manual_friday_slots",
                                       line_sources["rest_day_friday"], "Monthly AP ratio value plus AY rest-work pay; daily AY only."),
            "system_by_written_rule": amount_detail(rest_entitlement_system + rest_work_system, "derived_weekly_rest_candidate",
                line_sources["rest_day_friday"], "Monthly BR-6a paid rest hours plus rest work at 1.5× monthly rate; daily rest work flat 1 JOD/h and no paid-rest entitlement.",
                components={"paid_rest_hours": fmt(paid_rest_hours), "rest_day_work_hours": fmt(rest_work_hours),
                               "paid_rest_amount": fmt(rest_entitlement_system), "rest_day_work_amount": fmt(rest_work_system),
                               "completion_ratio": fmt(completion) if monthly else "0",
                               "weekly_worked_roster_days": weekly_worked if monthly else 0,
                               "weekly_available_roster_days": weekly_available if monthly else 0}),
        },
        "holiday": {
            "workbook": amount_detail(dec(value(employee, "AX")), "cached_salary_formula", line_sources["holiday"], "SALARY!AX; no July PH hours are present."),
            "system_by_written_rule": amount_detail(holiday_system, "derived", line_sources["holiday"], "BR-2/BR-8; July 2026 has no PH marker or PH attendance."),
        },
        "allowances": {
            "workbook": amount_detail(workbook_allowance, "cached_salary_formula_and_manual_inputs", line_sources["allowances"],
                                       "SALARY!BD=BA+BB+BC."),
            "system_by_written_rule": amount_detail(system_allowances, "derived_from_reference_and_manual_inputs", line_sources["allowances"],
                "BR-11 general D × days with basic>0 / pattern days; personal allowance and recorded bonus carried without proration.",
                components={"general": fmt(general_allowance), "personal": fmt(personal_allowance), "bonus": fmt(bonus),
                               "basic_days": actual_basic_days, "pattern_days": pattern_days}),
        },
        "salary_difference": {
            "workbook": amount_detail(workbook_salary_difference, "manual_input_or_blank", line_sources["salary_difference"], "SALARY!BE typed salary difference."),
            "system_by_written_rule": amount_detail(None if workbook_salary_difference else Decimal(0),
                "owner_ruling_needed" if workbook_salary_difference else "zero_no_input", line_sources["salary_difference"],
                "BR-16 requires reasoned, approved manual overrides; no approval evidence is supplied."),
        },
        "sick_leave_pay": {
            "workbook": amount_detail(workbook_sick, "cached_formula", line_sources["sick_leave_pay"], "SALARY!BG; Sick source sheet is empty."),
            "system_by_written_rule": amount_detail(Decimal(0), "derived_no_sick_records", line_sources["sick_leave_pay"], "BR-10; Sick!B2:C10 has no populated records."),
        },
        "annual_leave_pay": {
            "workbook": amount_detail(workbook_annual, "cached_formula", line_sources["annual_leave_pay"], "SALARY!BI cached value; workbook uses ÷3 and row 32 uses 30 calendar days."),
            "system_by_written_rule": amount_detail(annual_candidate, "conditional_balance_approval_and_tier", line_sources["annual_leave_pay"],
                "BR-10a/10b: recorded leave hours × the employee's basic hourly rate × assumed full-pay annual tier; approval/balance/date are not in the workbook."),
        },
        "advance_recovery": {
            "workbook": amount_detail(workbook_advance, "cached_current_and_old_advance_fields", line_sources["advance_recovery"], "SALARY!BL+BM."),
            "system_by_written_rule": amount_detail(None if current_recovery_unknown else Decimal(0),
                "owner_ruling_needed" if current_recovery_unknown else "zero_no_advance_evidence", line_sources["advance_recovery"],
                "BR-12 permits only posted, voucher-keyed repayments; workbook ledger rows do not identify posted repayment events.",
                candidate_if_no_posted_repayment="0"),
        },
        "social_security": {
            "workbook": amount_detail(workbook_ss, "cached_formula_manual_or_blank", line_sources["social_security"], "SALARY!BK; reference-table F carries a contribution amount, not an explicit registered wage."),
            "system_by_written_rule": amount_detail(None if ss_unknown else Decimal(0),
                ("client_registered_wage_and_hire_date_required" if ss_eligibility_unresolved else "client_registered_wage_required")
                if ss_unknown else "not_eligible", line_sources["social_security"],
                "BR-9a default eligibility: monthly regardless of days (except first month at 16+); daily at 16+ days. Registered wage/enrollment must be client input.",
                eligible_by_default=ss_eligible, eligibility_status=ss_eligibility_status,
                attendance_days=attendance_days, candidate_if_C_is_registered_wage=fmt(ss_candidate_from_C),
                reference_table_contribution=ss_reference_value),
        },
        "other_deductions": {
            "workbook": amount_detail(workbook_penalty, "cached_or_iferror_zero", line_sources["other_deductions"], "SALARY!BN; formula refers to #REF! and IFERROR returns zero."),
            "system_by_written_rule": amount_detail(None if penalty_unknown else workbook_penalty,
                "dead_reference_client_input_required" if penalty_unknown else "manual_input_requires_approval", line_sources["other_deductions"],
                "BR-16/BR-12: penalty/deduction source must be a reasoned and approved input; the legacy formula source is #REF!."),
        },
        "income_tax": {
            "workbook": amount_detail(Decimal(0), "no_separate_income_tax_column", [], "No tax field is present in SALARY; G-28 is out of scope."),
            "system_by_written_rule": amount_detail(Decimal(0), "written_rule_zero", [], "G-28: income tax is out of scope under the current ruling."),
        },
    }

    system_gross_parts = [basic_system, overtime_system, rest_entitlement_system + rest_work_system, holiday_system,
                          system_allowances, annual_candidate]
    salary_difference_known = workbook_salary_difference == 0
    system_gross = sum(system_gross_parts, Decimal(0)) if salary_difference_known else None
    system_deduction_unknown = ss_unknown or current_recovery_unknown or penalty_unknown
    system_deductions = None if system_deduction_unknown else Decimal(0)
    candidate_deductions = ss_candidate_from_C + (Decimal(0) if current_recovery_unknown else Decimal(0))
    system_net = (system_gross - system_deductions) if system_gross is not None and system_deductions is not None else None
    system_bank_net = system_net.quantize(Decimal("0.01"), rounding=ROUND_DOWN) if system_net is not None else None
    lines["gross"] = {
        "workbook": amount_detail(workbook_gross, "cached_formula", line_sources["gross"], "SALARY!BJ = AV+AZ+BD+BE+BG+BI."),
        "system_by_written_rule": amount_detail(system_gross, "candidate_before_unapproved_manual_difference" if system_gross is None else "conditional_candidate",
            line_sources["gross"], "Sum of system-by-written-rule earning categories; OT authorization, leave approval and manual differences remain explicit conditions.",
            candidate_before_unknown_salary_difference=fmt(sum(system_gross_parts, Decimal(0)))),
    }
    lines["total_deductions"] = {
        "workbook": amount_detail(workbook_deductions, "cached_formula", line_sources["total_deductions"], "SALARY!BO = BM+BL+BK+BN."),
        "system_by_written_rule": amount_detail(system_deductions,
            "registered_wage_advance_and_penalty_inputs_required" if system_deduction_unknown else "derived",
            line_sources["total_deductions"], "SS, posted repayment and approved penalty amounts; unknown inputs are not replaced by workbook deductions.",
            candidate_from_C_only=fmt(candidate_deductions)),
    }
    lines["net"] = {
        "workbook": amount_detail(workbook_net, "cached_formula", line_sources["net"], "SALARY!BP = BJ−BO."),
        "system_by_written_rule": amount_detail(system_net, "unknown_until_deductions_and_adjustments_are_entered",
            line_sources["net"], "Gross less written-rule deductions; registered SS wage, posted repayments and dead-reference deductions are unresolved."),
    }
    lines["bank_net"] = {
        "workbook": amount_detail(workbook_bank, "cached_TRUNC", line_sources["bank_net"], "SALARY!BU=TRUNC(BP,2)."),
        "system_by_written_rule": amount_detail(system_bank_net, "unknown_until_net_is_resolved", line_sources["bank_net"],
            "BR-13 truncation toward zero to two decimals after all exact lines are resolved."),
    }
    for name in ("salary_difference", "social_security", "advance_recovery", "other_deductions", "annual_leave_pay",
                 "rest_day_friday", "overtime"):
        detail = lines[name]["system_by_written_rule"]
        if detail.get("status") in {"owner_ruling_needed", "client_registered_wage_required", "dead_reference_client_input_required",
                                     "conditional_balance_approval_and_tier", "derived_weekly_rest_candidate",
                                     "conditional_on_overtime_authorization"}:
            detail["owner_ruling_needed"] = True

    person_owner_items: list[dict[str, Any]] = []
    if roster_conflicts:
        person_owner_items.append(owner_item(
            "ROSTER-" + alias, "Choose whether SALARY pattern or Roster!E:AI is authoritative for daily scheduling.", [alias],
            [cell for row in roster_conflicts for cell in (row["roster_source"], row["salary_pattern_source"])],
            [{"day": row["day"], "roster": row["roster_code"], "salary_pattern_hours": row["salary_pattern_hours"]} for row in roster_conflicts],
            "salary pattern used in the written-rule classification and synthetic punch source",
            "Affects roster mismatches and monthly rest completion; N-E workbook-only conflict until client chooses schedule source."))
    if alias == "J04":
        person_owner_items.append(owner_item("PAY-J04", "Confirm the daily basic override on SALARY!AV31.", [alias],
            source_columns(employee, "AV", "AK", "C"), fmt(workbook_basic), fmt(basic_system),
            "Workbook formula uses AK×20/11 and yields 627.2727 JOD; corpus fixed-site rule gives 14 JOD per 8 basic hours (434 JOD)."))
    if annual_hours:
        person_owner_items.append(owner_item("LEAVE-" + alias,
            "Confirm leave approval, balance, leave dates and annual-pay tier before using the BR-10b candidate.", [alias],
            source_columns(employee, "BH", "BI", "E", "C"), fmt(workbook_annual), fmt(annual_candidate),
            "J05 workbook pays 29 JOD from ÷3/30-day formula; written-rule candidate is 126 JOD at 14/8 JOD per hour for 72 hours."))
    if has_advance_evidence:
        person_owner_items.append(owner_item("ADV-" + alias,
            "Reconcile workbook advance field to a posted, voucher-keyed repayment and current balance.", [alias],
            source_columns(employee, "BL", "BM") + [item["amount"]["source"] for item in employee["advance_records"]],
            {"current": fmt(dec(value(employee, "BL"))), "old": fmt(dec(value(employee, "BM"))),
             "ledger_rows": [item["row"] for item in employee["advance_records"]]},
            {"posted_repayment": None, "candidate_if_no_posted_repayment": "0"},
            "BR-12 deducts only posted repayments; the ledger's advance/remaining fields do not prove a repayment event."))
    if nonzero(workbook_salary_difference):
        person_owner_items.append(owner_item("DIFF-" + alias, "Approve and document the manual salary difference.", [alias],
            source_columns(employee, "BE"), fmt(workbook_salary_difference), None,
            "BR-16 requires a reasoned, logged override; no reason or approval is included."))
    if nonzero(workbook_penalty):
        person_owner_items.append(owner_item("PENALTY-" + alias, "Approve and document the manual penalty/deduction.", [alias],
            source_columns(employee, "BN"), fmt(workbook_penalty), None, "Penalty basis/approval is not present in the source."))

    employee_expected = {
        "alias": alias, "name": employee["name"]["value"], "employee_number": employee["employee_number"]["value"],
        "site": employee["site"]["value"], "site_raw_values": employee["site"]["raw_values"],
        "pay_type": pay_type, "pattern_code": pattern,
        "source": {"salary_row": employee["salary_row"], "employee_number": employee["employee_number"]["source"],
                   "name": employee["name"]["source"], "pay_type": employee["attendance_type"]["source"],
                   "pattern": employee["pattern_code"]["source"]},
        "days": daily_rows,
        "off_pattern_work_days": off_pattern_days,
        "system_rest_candidate": {"required_hours": fmt(required_hours), "monthly_rest_gap_hours": fmt(rest_gap),
                                  "completion_ratio": fmt(completion) if monthly else "0",
                                  "weekly_worked_roster_days": weekly_worked if monthly else 0,
                                  "weekly_available_roster_days": weekly_available if monthly else 0,
                                  "paid_rest_hours": fmt(paid_rest_hours), "paid_rest_amount": fmt(rest_entitlement_system),
                                  "assumption": "Full July availability; client hire/start/end date is not inferred from attendance bounds."},
        "payslip_lines": lines,
        "owner_ruling_needed": person_owner_items,
    }
    if monthly and abs(workbook_paid_rest - rest_entitlement_system) > Decimal("0.000000001"):
        person_owner_items.append(owner_item("REST-" + alias, "Reconcile manual Friday slots with BR-6a weekly paid-rest derivation.", [alias],
            source_columns(employee, "AP", "C", "E") + friday_source_cells + rest_rule_source_cells,
            {"hours": fmt(dec(value(employee, "AP"))), "amount": fmt(workbook_paid_rest)},
            {"hours": fmt(paid_rest_hours), "amount": fmt(rest_entitlement_system), "completion_ratio": fmt(completion)},
            "Workbook Friday!AN:AS slots and AP reflect legacy manual rest pay; system candidate applies BR-6a to the SALARY roster under full-month availability."))
    return employee_expected, person_owner_items


def main() -> None:
    reference = json.loads(REFERENCE.read_text(encoding="utf-8"))
    owners: list[dict[str, Any]] = []
    employees: list[dict[str, Any]] = []
    for employee in reference["employees"]:
        expected, person_items = build_employee(employee)
        employees.append(expected)
        owners.extend(person_items)

    ss_aliases = [employee["alias"] for employee in reference["employees"]]
    owners.append(owner_item("SS-REGISTRATION", "Enter each person's SS enrollment and registered wage; no registered wage is explicit in the workbook.",
        ss_aliases, [], "SALARY!BK plus matched reference-table F contribution values", {"amount": None, "candidate_from_C": "7.5% of C only"},
        "C is not an insured-wage field; reference F is a contribution amount. Exact employee SS deductions remain unknown."))
    owners.append(owner_item("OT-AUTH", "Confirm/configure per-contract overtime authorization and supporting-document gate.",
        [employee["alias"] for employee in reference["employees"] if nonzero(value(employee, "AN")) or employee["salary_columns"]["AN"].get("value") is None],
        [], "Workbook overtime pay exists where populated; some AN formula cells are missing or manually replaced.",
        "Conditional system amount assumes authorization enabled; FR-ATT-6 requires an attached supporting document.",
        "Amounts are candidate only until the contract authorization flag and support are configured."))
    owners.append(owner_item("SITE-INPUT", "Assign client site and department for people absent from Roster and confirm primary site for dual-site workers.",
        ["J06", "J11", "J12", "J16", "J19", "J15", "J21"], [],
        {"no_roster": ["J06", "J11", "J12", "J16", "J19"], "dual_site": ["J15", "J21"]},
        {"normalized_site": None}, "Roster is the only site source; normalized labels JPMC/Shadeeh are a setup convention."))
    owners.append(owner_item("EMPLOYMENT-DATES", "Enter effective hire/termination dates for first-month SS, rest proration and payroll population.",
        ["J01", "J05", "J10", "J11", "J14", "J20", "J21", "J27"], [],
        "First/last positive attendance day is inside July for these aliases.", {"employment_dates": None},
        "Attendance bounds do not establish hire or termination dates."))

    payload = {
        "schema_version": 1, "client": reference["client"], "period": reference["period"],
        "timezone": "Asia/Amman", "currency": "JOD", "source_workbook": reference["source_workbook"],
        "basis": {"written_rules": ["docs/requirements.md BR-1", "BR-2", "BR-3", "BR-4", "BR-6a", "BR-8", "BR-9a", "BR-10a", "BR-10b", "BR-11", "BR-12", "BR-13", "FR-ATT-6", "G-28"],
                  "workbook_reference": "qa/coverage/2026-07/jpmc-shadeeh/reference/employees.json",
                  "expected_source_policy": "Workbook cached values and written requirements only; no API, database, or running-system values."},
        "rounding": {"attendance": "exact workbook decimal hours; no capture or intermediate rounding", "payroll_lines": "Decimal precision retained; no intermediate rounding", "bank_net": "truncate toward zero to 2 decimal places after net is resolved (BR-13)", "money_encoding": "decimal strings; null means source/client input prevents a single value"},
        "owner_ruling_needed": owners,
        "employees": employees,
    }
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text(json.dumps(payload, ensure_ascii=False, indent=2, allow_nan=False) + "\n", encoding="utf-8")
    print(f"Wrote {OUTPUT.relative_to(ROOT)}: {len(employees)} employees, {sum(len(e['days']) for e in employees)} person-days, {len(owners)} owner rulings")


if __name__ == "__main__":
    main()
