#!/usr/bin/env python3
"""Derive Tadamon July expectations from the workbook reference and written rules."""
from __future__ import annotations

import json
import re
from decimal import Decimal, ROUND_DOWN, localcontext
from pathlib import Path
from typing import Any


ROOT = Path(__file__).resolve().parents[7]
REF = ROOT / "qa/coverage/2026-07/tadamon/reference/employees.json"
CHECK = ROOT / "qa/coverage/2026-07/tadamon/reference/self-check.json"
OUTPUT = Path(__file__).resolve().parent / "expected.json"
PERIOD = "2026-07"
HOLIDAYS: set[str] = set()


def dec(value: Any) -> Decimal:
    if isinstance(value, dict):
        value = value.get("value")
    if value in (None, ""):
        return Decimal(0)
    return Decimal(str(value))


def decimal_string(value: Decimal) -> str:
    text = format(value, "f")
    if "." in text:
        text = text.rstrip("0").rstrip(".")
    return text or "0"


def val(employee: dict[str, Any], letter: str) -> Any:
    return employee["salary_columns"][letter]["value"]


def src(employee: dict[str, Any], *letters: str) -> list[dict[str, Any]]:
    return [employee["salary_columns"][letter]["source"] for letter in letters]


def formula(employee: dict[str, Any], letter: str) -> str | None:
    return employee["salary_columns"][letter].get("formula")


def truncate_two(value: Decimal) -> Decimal:
    return (value * Decimal(100)).to_integral_value(rounding=ROUND_DOWN) / Decimal(100)


def line(amount: Decimal | None, sources: list[dict[str, Any]], basis: str,
         *, status: str = "determined", **extra: Any) -> dict[str, Any]:
    result = {"amount": decimal_string(amount) if amount is not None else None,
              "sources": sources, "basis": basis, "status": status}
    result.update(extra)
    return result


def day_classification(employee: dict[str, Any], *, roster_source_conflict: bool = False) -> list[dict[str, Any]]:
    records = []
    for day in employee["days"]:
        actual = dec(day["salary_grid_hours"])
        roster = dec(day["roster_hours"])
        workbook_parts = {kind: dec(value) for kind, value in day.get("classified_hours", {}).items()}
        is_holiday = day["date"] in HOLIDAYS
        if is_holiday:
            label = "public_holiday"
            basic = Decimal(0)
            overtime = Decimal(0)
            rest = Decimal(0)
            holiday_hours = actual
            shortfall = Decimal(0)
        elif roster > 0:
            basic = min(actual, roster)
            overtime = max(Decimal(0), actual - roster)
            rest = Decimal(0)
            holiday_hours = Decimal(0)
            shortfall = max(Decimal(0), roster - actual)
            label = "rostered_shortfall" if shortfall else ("rostered_overtime" if overtime else "rostered_work")
        else:
            basic = Decimal(0)
            overtime = Decimal(0)
            rest = actual
            holiday_hours = Decimal(0)
            shortfall = Decimal(0)
            label = "rest_day_work" if actual else "scheduled_rest_no_work"
        if is_holiday:
            workbook_label = "public_holiday"
        elif workbook_parts.get("public_holiday", Decimal(0)) > 0:
            workbook_label = "public_holiday"
        elif workbook_parts.get("rest_day", Decimal(0)) > 0:
            workbook_label = "rest_day_work"
        elif workbook_parts.get("overtime", Decimal(0)) > 0:
            workbook_label = "rostered_overtime"
        elif roster > actual:
            workbook_label = "rostered_shortfall"
        elif workbook_parts.get("basic", Decimal(0)) > 0:
            workbook_label = "rostered_work"
        else:
            workbook_label = "scheduled_rest_no_work"
        system_record = {
            "classification": label,
            "roster_hours": decimal_string(roster),
            "actual_hours": decimal_string(actual),
            "basic_hours": decimal_string(basic),
            "overtime_hours": decimal_string(overtime),
            "rest_day_work_hours": decimal_string(rest),
            "public_holiday_hours": decimal_string(holiday_hours),
            "rostered_shortfall_hours": decimal_string(shortfall),
            "sources": [day["pattern_code"]["source"], day["roster_hours"]["source"],
                        day["hours"]["source"], day["salary_grid_hours"]["source"]],
            "rule_sources": ["docs/requirements.md BR-1/BR-2/BR-5", "docs/requirements.md FR-ATT-14"],
        }
        if roster_source_conflict:
            site_day = employee.get("site_snapshot", {}).get("daily_hours", [])[day["day"] - 1]
            system_record["status"] = "owner_ruling_needed_roster_source"
            system_record["alternative_SITE_roster_hours"] = decimal_string(dec(site_day))
            system_record["alternative_SITE_roster_source"] = site_day["source"]
        records.append({
            "date": day["date"],
            "pattern_code": employee["pattern_code"]["value"],
            "workbook": {
                "classification": workbook_label,
                "classification_basis": "الدوام daily classification cells; shortfall/no-work label is derived from those cells plus the roster",
                "recorded_hours": decimal_string(actual),
                "classified_hours": {kind: decimal_string(value) for kind, value in workbook_parts.items()},
                "sources": [day["hours"]["source"], day["roster_hours"]["source"], day["salary_grid_hours"]["source"]]
                           + [value["source"] for value in day.get("classified_hours", {}).values()],
            },
            "system_by_written_rule": system_record,
        })
    return records


def source_rule(employee: dict[str, Any], letters: tuple[str, ...], rule: str) -> dict[str, Any]:
    return {"sources": src(employee, *letters), "rule": rule,
            "formula": formula(employee, letters[-1]) if letters else None}


def system_money(employee: dict[str, Any], days: list[dict[str, Any]], *, roster_source_conflict: bool = False) -> dict[str, Any]:
    salary = dec(val(employee, "C"))
    required = dec(val(employee, "AL"))
    attendance_total = dec(val(employee, "AK"))
    basic_hours = dec(val(employee, "AM"))
    holiday_hours = dec(val(employee, "AQ"))
    base = salary if attendance_total >= required else (
        (basic_hours + holiday_hours) * salary / required if required else Decimal(0))
    classifications = [record["system_by_written_rule"] for record in days]
    overtime_hours = sum((dec(record["overtime_hours"]) for record in classifications), Decimal(0))
    rest_work_hours = sum((dec(record["rest_day_work_hours"]) for record in classifications), Decimal(0))
    holiday_work_hours = sum((dec(record["public_holiday_hours"]) for record in classifications), Decimal(0))
    pattern_day_count = sum(1 for day in employee["days"] if dec(day["roster_hours"]) > 0)
    basic_positive_days = sum(1 for record in classifications if dec(record["basic_hours"]) > 0)
    calendar_days = len(employee["days"])
    rest_gap = max(Decimal(0), Decimal(8 * calendar_days) - required)
    completion_ratio = Decimal(basic_positive_days) / Decimal(pattern_day_count) if pattern_day_count else Decimal(0)
    rest_entitlement_hours = rest_gap * completion_ratio
    with localcontext() as ctx:
        ctx.prec = 34
        # All-or-prorate uses the pattern denominator; BR-3 keeps premiums on
        # that same basis. BR-6a's candidate is shown conditionally at the
        # monthly denominator because eligibility/configuration is unresolved.
        hourly_rate = salary / required if required else Decimal(0)
        overtime_pay = overtime_hours * hourly_rate * Decimal("1.25")
        rest_work_pay = rest_work_hours * hourly_rate * Decimal("1.5")
        holiday_pay = holiday_work_hours * hourly_rate * Decimal("1.5")
        rest_candidate_pay = rest_entitlement_hours * salary / Decimal(8 * calendar_days) if calendar_days else Decimal(0)
    general_allowance = Decimal(0)  # no allowance amount exists in البدلات!AL
    personal_allowance = dec(val(employee, "BB"))
    sick_pay = dec(val(employee, "BF"))
    annual_pay = dec(val(employee, "BH"))
    salary_difference = dec(val(employee, "BD"))
    current_advance = dec(employee["advance_ledger"]["july_repayment"] if employee.get("advance_ledger") else val(employee, "BL"))
    old_advance = dec(val(employee, "BM"))
    other_deductions = dec(val(employee, "BN"))
    ss_base = val(employee, "BJ")
    ss_missing = ss_base in (None, "")
    attendance_type_missing = employee["attendance_type"]["value"] in (None, "")
    ss_amount = None if ss_missing else dec(ss_base) * Decimal("0.075")
    income_total = base + overtime_pay + rest_work_pay + rest_candidate_pay + holiday_pay + general_allowance + personal_allowance + sick_pay + annual_pay + salary_difference
    known_deductions = current_advance + old_advance + other_deductions + (ss_amount or Decimal(0))
    known_net = income_total - known_deductions
    unresolved = []
    if ss_missing:
        unresolved.append("registered_social_security_wage_missing")
    if attendance_type_missing:
        unresolved.append("attendance_type_blank_requires_confirmation_of_monthly_convention")
    if dec(val(employee, "AN")) != 0:
        unresolved.append("manual_overtime_amount_without_recorded_hours_or_authorization")
    if employee["pattern_code"]["value"] == "BB" and rest_entitlement_hours > 0:
        unresolved.append("monthly_staff_rest_entitlement_and_completion_policy")
    if roster_source_conflict:
        unresolved.append("authoritative_roster_source_SITE_vs_SALARY")
    net_amount = None if unresolved else truncate_two(known_net)
    if employee["pattern_code"]["value"] == "BB" and rest_entitlement_hours > 0:
        # Candidate without the rest line is also retained for comparison.
        known_net_without_rest = known_net - rest_candidate_pay
    else:
        known_net_without_rest = known_net
    adv_ledger = employee.get("advance_ledger") or {}
    return {
        "basic": {
            "workbook": line(dec(val(employee, "AV")), src(employee, "AV", "AK", "AL", "AM", "AQ"),
                              "Workbook basic formula AV." , formula=formula(employee, "AV")),
            "system_by_written_rule": line(base, src(employee, "C", "AK", "AL", "AM", "AQ"),
                                             "PD-432 / all_or_prorate: full salary at the pattern threshold; otherwise (AM+AQ)×salary/AL.",
                                             rule_sources=["docs/phases/DECISIONS.md PD-432", "docs/PRD.md §4.3 all_or_prorate"]),
        },
        "overtime": {
            "workbook": line(dec(val(employee, "AW")), src(employee, "AN", "AW"),
                              "Workbook AW mirrors manual AN; AN has no recorded hour unit.", formula=formula(employee, "AW")),
            "system_by_written_rule": line(overtime_pay, src(employee, "C", "AL", "AN", "AW"),
                                             "Classified roster excess × salary/required × 1.25; no roster excess or covering authorization is present.",
                                             status="owner_ruling_needed_manual_amount" if dec(val(employee, "AN")) != 0 else "determined_zero",
                                             overtime_hours=decimal_string(overtime_hours),
                                             manual_workbook_amount=decimal_string(dec(val(employee, "AN"))),
                                             rule_sources=["docs/requirements.md BR-3", "docs/requirements.md FR-ATT-6", "docs/PRD.md §4.3 ot_rule"]),
        },
        "rest_day_friday": {
            "workbook": line(dec(val(employee, "AP")) * Decimal(0), src(employee, "AP"),
                              "No separate Friday-pay amount column; AP is a Friday ratio, not money.",
                              ratio_input=decimal_string(dec(val(employee, "AP")))),
            "system_by_written_rule": {
                "amount": None if rest_entitlement_hours > 0 else decimal_string(rest_work_pay),
                "worked_rest_day_amount": decimal_string(rest_work_pay),
                "paid_rest_candidate_hours": decimal_string(rest_entitlement_hours),
                "paid_rest_candidate_amount_if_monthly_staff": decimal_string(rest_candidate_pay),
                "status": "owner_ruling_needed" if rest_entitlement_hours > 0 else "determined_zero",
                "sources": src(employee, "AP", "AL", "C"),
                "rule_sources": ["docs/requirements.md BR-6/BR-6a", "docs/PRD.md §4.3 rest_proration"],
            },
        },
        "holiday": {
            "workbook": line(dec(val(employee, "AX")) + dec(val(employee, "AY")), src(employee, "AO", "AQ", "AX", "AY"),
                              "Workbook official-holiday amount AX plus manual extra holiday amount AY."),
            "system_by_written_rule": line(holiday_pay, src(employee, "C", "AL", "AO", "AQ", "AX", "AY"),
                                             "No July 2026 Jordan public holiday is in the configured calendar; no PH hours.",
                                             rule_sources=["docs/requirements.md BR-2/BR-8", "Amman Stock Exchange 2026 holiday listing"]),
        },
        "allowances": {
            "workbook": line(dec(val(employee, "BC")), src(employee, "BA", "BB", "BC"),
                              "Workbook total BC is general allowance BA plus personal allowance BB."),
            "system_by_written_rule": line(general_allowance + personal_allowance, src(employee, "BA", "BB", "BC"),
                                             "البدلات!AL is blank for all people; personal amount is retained without proration.",
                                             rule_sources=["docs/requirements.md BR-11"]),
        },
        "advance_recovery": {
            "workbook": line(dec(val(employee, "BL")), src(employee, "BL"), "July recovery linked from السلف!Z."),
            "system_by_written_rule": line(current_advance, [adv_ledger.get("july_repayment", {}).get("source", employee["salary_columns"]["BL"]["source"])],
                                             "Current July installment is posted by the July payroll run.",
                                             rule_sources=["docs/requirements.md BR-12"]),
        },
        "social_security": {
            "workbook": line(dec(val(employee, "BK")), src(employee, "BJ", "BK"),
                              "Workbook threshold formula uses the manual registered base BJ and a row-specific count threshold.",
                              threshold_match=re.search(r">=\s*(\d+)", str(formula(employee, "BK") or "")).group(1)
                              if re.search(r">=\s*(\d+)", str(formula(employee, "BK") or "")) else None),
            "system_by_written_rule": line(ss_amount, src(employee, "BJ", "BK"),
                                             "Monthly salary coverage uses the 7.5% default on the registered insurance wage; the coverage counter is not a day threshold.",
                                             status="owner_ruling_needed_missing_base_and_type" if ss_missing and attendance_type_missing else "owner_ruling_needed_missing_registered_base" if ss_missing else "owner_ruling_needed_type_convention" if attendance_type_missing else "determined",
                                             amount_if_monthly_coverage=decimal_string(ss_amount) if ss_amount is not None else None,
                                             attendance_type_assumption="شهري from the prior hand-reviewed unit mapping; confirm because SALARY AU is blank" if attendance_type_missing else None,
                                             rule_sources=["docs/requirements.md BR-9/BR-9a/BR-9d", "docs/requirements.md FR-EMP-10", "tools/corpus/units/07-tadamon.py attendance_type_mapping (convention)"]),
        },
        "tax_treatment": {
            "workbook": line(None, [], "No income-tax column or tax amount is present in SALARY.", status="not_present_in_workbook"),
            "system_by_written_rule": line(Decimal(0), [], "Income tax is out of scope under G-28 owner ruling.",
                                             rule_sources=["qa/coverage/GAPS.md G-28"]),
        },
        "leave_pay": {
            "workbook": line(dec(val(employee, "BF")) + dec(val(employee, "BH")), src(employee, "BE", "BF", "BG", "BH", "BI"),
                              "Sick pay BF enters gross; annual pay BH is calculated but omitted from gross BI."),
            "system_by_written_rule": line(sick_pay + annual_pay, src(employee, "BE", "BF", "BG", "BH"),
                                             "Leave hours are zero this month; written BR-10a/b values leave by roster hours and tier.",
                                             rule_sources=["docs/requirements.md BR-10a/BR-10b"]),
        },
        "other_adjustments": {
            "workbook": line(dec(val(employee, "BD")), src(employee, "BD"), "Manual salary difference."),
            "system_by_written_rule": line(salary_difference, src(employee, "BD"), "No difference override is recorded; manual deviation requires a reasoned override.",
                                             rule_sources=["docs/requirements.md BR-16"]),
        },
        "old_advance_and_other_deductions": {
            "workbook": line(old_advance + other_deductions, src(employee, "BM", "BN"), "Old advance plus other deduction."),
            "system_by_written_rule": line(old_advance + other_deductions, src(employee, "BM", "BN"), "These input deductions are retained if approved and posted.",
                                             rule_sources=["docs/requirements.md FR-PAY-3", "docs/requirements.md BR-12"]),
        },
        "remaining_advance_balance": {
            "workbook": line(dec(val(employee, "BQ")), src(employee, "BQ"), "Workbook BQ is the negative of السلف!AG, which subtracts scheduled repayments through December."),
            "system_by_written_rule": {
                "amount_after_july_if_prior_installments_posted": adv_ledger.get("balance_after_july_if_prior_installments_posted"),
                "future_scheduled_repayments_excluded": adv_ledger.get("future_scheduled_repayments"),
                "sources": [item["source"] for item in adv_ledger.get("grants", []) + adv_ledger.get("repayments", [])],
                "status": "provisional_prior_installments_assumed_posted",
                "rule_sources": ["docs/requirements.md BR-12", "docs/phases/DECISIONS.md PD-402"],
            },
        },
        "gross": {
            "workbook": line(dec(val(employee, "BI")), src(employee, "AV", "AZ", "BC", "BD", "BF", "BH", "BI"),
                              "Formula BI adds AV+AZ+BC+BD+BF and omits BH."),
            "system_by_written_rule": line(income_total, src(employee, "AV", "AW", "AX", "AY", "BC", "BD", "BF", "BH"),
                                             "Sum of determined earnings before employee deductions; rest candidate included conditionally.",
                                             status="owner_ruling_needed_annual_inclusion_and_rest" if rest_entitlement_hours > 0 else "owner_ruling_needed_annual_inclusion",
                                             annual_leave_pay_included_by_written_rule=decimal_string(annual_pay),
                                             workbook_BI_omits_BH=True,
                                             rule_sources=["docs/requirements.md BR-10b"]),
        },
        "net": {
            "workbook": line(dec(val(employee, "BP")), src(employee, "BI", "BO", "BP"), "Workbook BP = BI − BO; no bank truncation formula is present."),
            "system_by_written_rule": line(
                net_amount,
                src(employee, "BI", "BO", "BP", "BJ", "AL", "AP", "AN"),
                "BR-13 payable after full-precision earnings/deductions; unresolved source inputs keep the expected net open.",
                status="owner_ruling_needed" if unresolved else "determined",
                known_net_before_unresolved_lines=decimal_string(known_net),
                net_if_unresolved_lines_are_zero=decimal_string(truncate_two(known_net_without_rest)),
                unresolved_lines=unresolved,
                rounding="TRUNC toward zero to 2 decimals at bank payable, after full-precision line calculations (BR-13).",
                rule_sources=["docs/requirements.md BR-13", "docs/requirements.md BR-9e"],
            ),
        },
    }


def owner_rulings(employees: list[dict[str, Any]], self_check: dict[str, Any]) -> list[dict[str, Any]]:
    manual_ot = [e for e in employees if dec(val(e, "AN")) != 0]
    missing_ss = [e for e in employees if val(e, "BJ") in (None, "")]
    bb_people = [e for e in employees if e["pattern_code"]["value"] == "BB"]
    advance_people = [e for e in employees if dec(e.get("advance_ledger", {}).get("future_scheduled_repayments")) > 0]
    rulings = []
    if manual_ot:
        rulings.append({
            "id": "OR-01",
            "question": "What do the manual AN/AW amounts represent, and what approved overtime hours authorize them?",
            "aliases": [e["alias"] for e in manual_ot],
            "workbook": [{"alias": e["alias"], "amount_jod": decimal_string(dec(val(e, "AN"))), "sources": src(e, "AN", "AW")} for e in manual_ot],
            "written_rule": {"source": ["docs/requirements.md FR-ATT-6", "docs/requirements.md BR-3", "docs/PRD.md §4.3 ot_rule"], "effect": "no premium without authorization; default multiplier 1.25 and premium denominator equals basic denominator"},
        })
    if bb_people:
        e = bb_people[0]
        pattern_hours = dec(val(e, "AL"))
        rest_gap = max(Decimal(0), Decimal(8 * len(e["days"])) - pattern_hours)
        candidate = rest_gap * dec(val(e, "C")) / Decimal(8 * len(e["days"]))
        rulings.append({
            "id": "OR-02",
            "question": "Does the monthly-staff BR-6a paid-rest entitlement apply to Tadamon's all_or_prorate model, and which completion policy is selected?",
            "aliases": [e["alias"]],
            "workbook": {"pattern": "BB", "required_hours": decimal_string(pattern_hours), "Friday_ratio": decimal_string(dec(val(e, "AP"))), "recorded_rest_pay": "0", "sources": src(e, "E", "AL", "AP", "AV")},
            "written_rule": {"candidate_paid_rest_hours": decimal_string(rest_gap), "candidate_pay_if_monthly_staff_jod": decimal_string(candidate), "source": ["docs/requirements.md BR-6/BR-6a", "docs/PRD.md §4.3 rest_proration"]},
        })
    missing_type = [e for e in employees if e["attendance_type"]["value"] in (None, "")]
    if missing_ss or missing_type:
        rulings.append({
            "id": "OR-03",
            "question": "Supply/confirm the registered insurance wage for employees whose BJ base is blank, and confirm whether the prior monthly-type convention applies to the blank AU field.",
            "aliases": sorted({e["alias"] for e in missing_ss + missing_type}),
            "workbook": {
                "registered_wage_missing_count": len(missing_ss),
                "registered_wage_missing_aliases": [e["alias"] for e in missing_ss],
                "qualifying_missing_base_aliases": [item["alias"] for item in self_check["source_inconsistencies"] if item["kind"] == "social_security_base_missing_for_qualifying_row"],
                "registered_wage_sources": [e["salary_columns"]["BJ"]["source"] for e in missing_ss],
                "attendance_type_blank_for_all": True,
                "attendance_type_sources": [e["attendance_type"]["source"] for e in missing_type],
            },
            "written_rule": {"source": ["docs/requirements.md BR-9/BR-9a/BR-9d", "docs/requirements.md FR-EMP-10", "tools/corpus/units/07-tadamon.py attendance_type_mapping (convention)"], "effect": "7.5% applies to the registered wage; monthly coverage is not gated by the workbook's 8/14 day thresholds; prior unit maps T/TT/A/BB to شهري by hand but AU itself is blank."},
        })
    if advance_people:
        rulings.append({
            "id": "OR-04",
            "question": "Confirm that January–June installment values are posted repayments before treating the provisional remaining balances as final.",
            "aliases": [e["alias"] for e in advance_people],
            "workbook": [{"alias": e["alias"], "future_scheduled_repayments": e["advance_ledger"]["future_scheduled_repayments"], "workbook_balance_signed": decimal_string(dec(val(e, "BQ"))), "sources": [e["advance_ledger"]["balance_in_workbook"]["source"]] + [r["source"] for r in e["advance_ledger"]["repayments"]]} for e in advance_people],
            "written_rule": {"source": ["docs/requirements.md BR-12", "docs/phases/DECISIONS.md PD-402"], "effect": "only posted repayments reduce remaining balance; future scheduled installments are excluded"},
        })
    rulings.append({
        "id": "OR-05",
        "question": "Should annual leave pay BH be included in gross BI? The workbook calculates BH but BI omits it.",
        "aliases": [e["alias"] for e in employees],
        "workbook": {"annual_pay_nonzero_aliases": [e["alias"] for e in employees if dec(val(e, "BH")) != 0],
                      "formula_sources": ["SALARY!BH27:BH62", "SALARY!BI27:BI62"],
                      "July_effect": "No amount this period; all Annual leave hours/pay are zero."},
        "written_rule": {"source": ["docs/requirements.md BR-10b"],
                          "effect": "approved annual leave is paid by the annual tier; the workbook BI formula does not include BH."},
    })
    bad_links = [item for item in self_check["source_inconsistencies"]
                 if item["kind"] == "payroll_link_targets_different_person"]
    if bad_links:
        rulings.append({
            "id": "OR-06",
            "question": "Confirm and correct the employee-to-row links for allowances, sick leave, and annual leave before entering nonzero values.",
            "aliases": sorted({item["alias"] for item in bad_links}),
            "workbook": {"mismatched_formula_count": len(bad_links),
                         "first_source_inconsistency_id": bad_links[0]["id"],
                         "last_source_inconsistency_id": bad_links[-1]["id"],
                         "examples": [{"id": item["id"], "alias": item["alias"],
                                       "salary_cell": item["salary_cell"], "target_cell": item["target_cell"],
                                       "target_employee": item["linked_name"], "row_employee": item["employee_name"]}
                                      for item in bad_links[:3]],
                         "July_effect": "Linked source values are blank/zero, so current cached amounts do not expose the wrong-person links."},
            "written_rule": {"source": ["docs/requirements.md BR-10a/BR-10b/BR-11", "name-keyed linked sheet rows in the reference map"],
                             "effect": "leave and allowance inputs must belong to the same person as the payroll row."},
        })
    site_mismatches = [item for item in self_check["source_inconsistencies"]
                       if item["kind"] == "SITE_roster_disagrees_with_SALARY"]
    site_missing = [item for item in self_check["source_inconsistencies"]
                    if item["kind"] == "salary_employee_not_found_in_SITE_roster"]
    if site_mismatches or site_missing:
        rulings.append({
            "id": "OR-07",
            "question": "Confirm whether SALARY or the externally linked SITE roster is authoritative for the 15 employees whose day cells differ, and supply the missing SITE rows.",
            "aliases": sorted({item["alias"] for item in site_mismatches + site_missing}),
            "workbook": {
                "salary_roster_source": "SALARY pattern block E4:AJ25 and employee pattern codes E27:E62",
                "site_source": "SITE!B27:AJ60; separate external roster snapshot",
                "mismatch_count": len(site_mismatches),
                "mismatches": [{"id": item["id"], "alias": item["alias"],
                                "salary_hours": item["salary_hours_total"], "SITE_hours": item["site_hours_total"],
                                "different_days": item["differing_days"],
                                "salary_cells": item["salary_cells"], "SITE_cells": item["site_cells"]}
                               for item in site_mismatches],
                "missing_SITE_aliases": [{"id": item["id"], "alias": item["alias"]} for item in site_missing],
            },
            "written_rule": {"source": ["docs/phases/DECISIONS.md PD-432", "docs/requirements.md BR-4"],
                             "effect": "the workbook payroll formula uses the SALARY pattern-hours denominator; written rules do not establish whether the linked SITE roster supersedes it."},
        })
    return rulings


def build() -> dict[str, Any]:
    reference = json.loads(REF.read_text(encoding="utf-8"))
    self_check = json.loads(CHECK.read_text(encoding="utf-8"))
    employees = reference["employees"]
    site_conflict_aliases = {item["alias"] for item in self_check["source_inconsistencies"]
                             if item["kind"] == "SITE_roster_disagrees_with_SALARY"}
    expected = []
    for employee in employees:
        roster_conflict = employee["alias"] in site_conflict_aliases
        daily = day_classification(employee, roster_source_conflict=roster_conflict)
        lines = system_money(employee, daily, roster_source_conflict=roster_conflict)
        employee_rulings = []
        if dec(val(employee, "AN")) != 0:
            employee_rulings.append("OR-01")
        if employee["pattern_code"]["value"] == "BB":
            employee_rulings.append("OR-02")
        if val(employee, "BJ") in (None, "") or employee["attendance_type"]["value"] in (None, ""):
            employee_rulings.append("OR-03")
        if dec(employee.get("advance_ledger", {}).get("future_scheduled_repayments")) > 0:
            employee_rulings.append("OR-04")
        employee_rulings.append("OR-05")
        if any(item["kind"] == "payroll_link_targets_different_person" and item["alias"] == employee["alias"]
               for item in self_check["source_inconsistencies"]):
            employee_rulings.append("OR-06")
        if roster_conflict or any(item["kind"] == "salary_employee_not_found_in_SITE_roster" and item["alias"] == employee["alias"]
                                  for item in self_check["source_inconsistencies"]):
            employee_rulings.append("OR-07")
        expected.append({
            "alias": employee["alias"],
            "employee_number": employee["employee_number"]["value"],
            "name": employee["name"]["value"],
            "pattern_code": employee["pattern_code"]["value"],
            "days": daily,
            "payslip_lines": lines,
            "owner_ruling_needed": employee_rulings,
        })
    return {
        "schema_version": 1,
        "client": "tadamon",
        "period": PERIOD,
        "timezone": "Asia/Amman",
        "source_workbook": reference["source_workbook"],
        "expected_basis": ["workbook cached values and inputs", "docs/requirements.md", "docs/PRD.md", "docs/phases/DECISIONS.md"],
        "day_classification_count": sum(len(employee["days"]) for employee in expected),
        "employee_count": len(expected),
        "public_holidays": [],
        "rounding": {
            "attendance": "Integer-second precision; no capture or daily rounding by default (FR-ATT-14).",
            "pay_lines": "Full-precision Decimal calculations; no intermediate rounding.",
            "net_payable": "TRUNC toward zero to 2 decimal places at bank payable (BR-13).",
            "money_encoding": "Decimal strings; workbook cached values are preserved at their stored precision.",
        },
        "owner_ruling_needed": owner_rulings(employees, self_check),
        "employees": expected,
    }


if __name__ == "__main__":
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text(json.dumps(build(), ensure_ascii=False, indent=2, allow_nan=False) + "\n", encoding="utf-8")
    print(f"Wrote {OUTPUT.relative_to(ROOT)}")
