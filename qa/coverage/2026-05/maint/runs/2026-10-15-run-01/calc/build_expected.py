#!/usr/bin/env python3
"""Build Maint May expected payroll, case map, setup inputs and punch plan.

All monetary values come from the hand-reviewed reference JSON and the written
rules named below. Punch times and undated Sick dates are explicit conventions.
"""
from __future__ import annotations

import json
from collections import defaultdict
from datetime import date, timedelta
from decimal import Decimal, ROUND_DOWN, ROUND_HALF_UP
from pathlib import Path
from typing import Any


ROOT = Path(__file__).resolve().parents[7]
REFERENCE = ROOT / "qa/coverage/2026-05/maint/reference/employees.json"
SELF_CHECK = ROOT / "qa/coverage/2026-05/maint/reference/self-check.json"
OUTPUT = Path(__file__).resolve().parent / "expected.json"
PUNCHES_DIR = ROOT / "qa/coverage/2026-05/maint/punches"
MAINT_DIR = ROOT / "qa/coverage/2026-05/maint"
CONFIG_PATH = ROOT / "qa/coverage/tools/punch-configs/maint-2026-05.json"
PERIOD = "2026-05"
ZERO = Decimal(0)
NOMINAL = Decimal(8)
MONTHLY_DENOMINATOR = Decimal(248)
PH_DATES = {f"2026-05-{day:02d}" for day in range(25, 31)}
NATIONAL_PH_DATES = {"2026-05-01", *PH_DATES}
SS_RATE = Decimal("0.075")
TAX_EXEMPTION = Decimal("9000")
TAX_BRACKETS = [
    (Decimal("0"), Decimal("5000"), Decimal("0.05")),
    (Decimal("5000"), Decimal("10000"), Decimal("0.10")),
    (Decimal("10000"), Decimal("15000"), Decimal("0.15")),
    (Decimal("15000"), Decimal("20000"), Decimal("0.20")),
    (Decimal("20000"), Decimal("1000000"), Decimal("0.25")),
    (Decimal("1000000"), None, Decimal("0.30")),
]


def dec(value: Any) -> Decimal:
    if value in (None, "") or isinstance(value, bool):
        return ZERO
    return Decimal(str(value))


def text(value: Decimal) -> str:
    result = format(value, "f")
    if "." in result:
        result = result.rstrip("0").rstrip(".")
    return result or "0"


def display_six(value: Decimal) -> str:
    """Six-decimal presentation only; the oracle keeps the exact Decimal value."""
    return text(value.quantize(Decimal("0.000001"), rounding=ROUND_HALF_UP))


def value(record: Any) -> Any:
    return record.get("value") if isinstance(record, dict) else record


def ref(record: Any) -> str | None:
    if not isinstance(record, dict):
        return None
    source = record.get("source")
    if not isinstance(source, dict):
        return None
    sheet, cell = source.get("sheet"), source.get("cell")
    return f"{sheet}!{cell}" if sheet and cell else None


def salary_record(employee: dict[str, Any], column: str) -> dict[str, Any]:
    return employee["salary_columns"][column]


def money(employee: dict[str, Any], column: str) -> Decimal:
    return dec(value(salary_record(employee, column)))


def salary_sources(employee: dict[str, Any], *columns: str) -> list[str]:
    return [source for column in columns if (source := ref(salary_record(employee, column)))]


def hour_texts(classes: dict[str, Decimal]) -> dict[str, str]:
    return {key: text(amount) for key, amount in classes.items()}


def day_source_list(day: dict[str, Any]) -> list[str]:
    records = [day.get("salary_grid_hours"), day.get("roster_code"),
               day.get("client_roster_code")]
    records.extend((day.get("classified_hours") or {}).values())
    return [source for item in records if (source := ref(item))]


def source_hours(record: Any) -> Decimal:
    return dec(value(record))


def workbook_classes(day: dict[str, Any]) -> dict[str, Decimal]:
    raw = day.get("classified_hours", {})
    return {
        "basic": source_hours(raw.get("basic")),
        "overtime": source_hours(raw.get("overtime")),
        "rest_day_work": source_hours(raw.get("rest_day")),
        "public_holiday_work": source_hours(raw.get("public_holiday")),
    }


def system_classes(employee: dict[str, Any], day: dict[str, Any]) -> tuple[str, dict[str, Decimal], Decimal, bool]:
    actual = source_hours(day["salary_grid_hours"])
    scheduled = NOMINAL if day.get("pattern_workday") else ZERO
    ph_workday = day["date"] in PH_DATES and scheduled > 0
    classes = {"basic": ZERO, "overtime": ZERO,
               "rest_day_work": ZERO, "public_holiday_work": ZERO}
    if ph_workday:
        classes["public_holiday_work"] = actual
        state = "public_holiday_work" if actual > 0 else "public_holiday_unworked"
    elif scheduled > 0:
        classes["basic"] = min(actual, scheduled)
        classes["overtime"] = max(actual - scheduled, ZERO)
        state = "rostered_workday_no_attendance" if actual == 0 else (
            "basic_and_overtime" if classes["overtime"] > 0 else "basic_work")
    elif actual > 0:
        classes["rest_day_work"] = actual
        state = "off_pattern_work"
    else:
        state = "rest_day"
    return state, classes, scheduled, ph_workday


def workbook_state(day: dict[str, Any], classes: dict[str, Decimal]) -> str:
    actual = source_hours(day["salary_grid_hours"])
    roster_code = str(value(day.get("roster_code")) or "").strip()
    if classes["public_holiday_work"] > 0:
        return "public_holiday_work"
    if roster_code == "PH" and actual == 0:
        return "public_holiday_unworked"
    if actual == 0 and source_hours(day.get("roster_hours")) > 0:
        return "rostered_workday_no_attendance"
    if classes["rest_day_work"] > 0:
        return "off_pattern_work"
    if classes["overtime"] > 0:
        return "basic_and_overtime"
    if classes["basic"] > 0:
        return "basic_work"
    return "rest_day"


def leave_hours_by_date(employee: dict[str, Any], sick_dates: dict[str, list[dict[str, Any]]]) -> dict[str, Decimal]:
    result: dict[str, Decimal] = defaultdict(lambda: ZERO)
    for row in (employee.get("annual_leave") or {}).get("leave_dates", []):
        if dec(row.get("hours")) > 0:
            result[row["date"]] += dec(row["hours"])
    for row in sick_dates.get(employee["alias"], []):
        result[row["date"]] += dec(row["hours"])
    return dict(result)


def synthesize_sick_dates(employees: list[dict[str, Any]]) -> dict[str, list[dict[str, Any]]]:
    """Place undated Sick totals on the fewest full-capacity dates that fit."""
    output: dict[str, list[dict[str, Any]]] = {}
    for employee in employees:
        total = sum((dec(row["hours"]["value"]) for row in employee.get("sick_leave", {}).get("rows", [])), ZERO)
        if total <= 0:
            continue
        ordinary = [day for day in employee["days"] if day.get("pattern_workday")
                    and day["date"] not in PH_DATES
                    and source_hours(day["salary_grid_hours"]) < NOMINAL]
        sources = [ref(row["hours"]) for row in employee.get("sick_leave", {}).get("rows", []) if ref(row["hours"])]

        def capacity(day: dict[str, Any]) -> Decimal:
            return max(NOMINAL - source_hours(day["salary_grid_hours"]), ZERO)

        # Whole-day capacities are chosen first. The dynamic program finds the
        # largest sum at or below Sick hours, then the fewest dates for that sum.
        scale = max([max(0, -total.as_tuple().exponent)] +
                    [max(0, -capacity(day).as_tuple().exponent) for day in ordinary])
        factor = 10 ** scale
        target = int(total * factor)
        states: dict[int, tuple[int, ...]] = {0: ()}
        for index, day in enumerate(ordinary):
            units = int(capacity(day) * factor)
            if units <= 0:
                continue
            updated = dict(states)
            for subtotal, selected in states.items():
                candidate_total = subtotal + units
                if candidate_total > target:
                    continue
                candidate = selected + (index,)
                prior = updated.get(candidate_total)
                if prior is None or (len(candidate), tuple(ordinary[i]["date"] for i in candidate)) < (
                        len(prior), tuple(ordinary[i]["date"] for i in prior)):
                    updated[candidate_total] = candidate
            states = updated
        selected_sum = max(states)
        selected = states[selected_sum]
        allocations = {index: capacity(ordinary[index]) for index in selected}
        remaining = total - sum(allocations.values(), ZERO)

        # If no whole-capacity subset lands exactly on the aggregate, use one
        # partial date to finish when possible. Keep the missing-hours cap intact.
        if remaining > 0:
            finishers = [(capacity(day), day["date"], index) for index, day in enumerate(ordinary)
                         if index not in allocations and capacity(day) >= remaining]
            if finishers:
                _, _, index = min(finishers, key=lambda item: (item[0] - remaining, item[1]))
                allocations[index] = remaining
                remaining = ZERO

        entries = []
        for index, amount in sorted(allocations.items(), key=lambda item: ordinary[item[0]]["date"]):
            day = ordinary[index]
            entries.append({"date": day["date"], "hours": text(amount), "source": sources,
                            "status": "synthetic_date_convention",
                            "basis": "Sick sheet supplies aggregate hours only; selected scheduled date uses no more than the day's uncovered 8-hour capacity; whole-shift missing capacity is preferred."})
        if remaining > 0:
            ph_absences = [day for day in employee["days"] if day.get("pattern_workday")
                           and day["date"] in PH_DATES
                           and source_hours(day["salary_grid_hours"]) == ZERO]
            for day in ph_absences:
                if remaining <= 0:
                    break
                day_capacity = capacity(day)
                amount = min(day_capacity, remaining)
                if amount <= 0:
                    continue
                entries.append({"date": day["date"], "hours": text(amount),
                                "source": sources,
                                "status": "synthetic_date_convention_with_source_inconsistency",
                                "basis": "CONVENTION: ordinary non-PH shortfall capacity is exhausted; remaining undated Sick hours use a scheduled PH date without exceeding its uncovered hours. This date placement is not source evidence.",
                                "source_inconsistency": "aggregate Sick hours exceed ordinary scheduled shortfall capacity"})
                remaining -= amount
        if remaining > 0:
            raise ValueError(f"{employee['alias']} has {text(remaining)} Sick hours without an eligible scheduled absence date")
        output[employee["alias"]] = entries
    return output


def tax_from_monthly_base(monthly_base: Decimal) -> Decimal:
    taxable = max(monthly_base * Decimal(12) - TAX_EXEMPTION, ZERO)
    annual_tax = ZERO
    for lower, upper, rate in TAX_BRACKETS:
        if taxable <= lower:
            break
        band = taxable - lower if upper is None else min(taxable, upper) - lower
        if band > 0:
            annual_tax += band * rate
        if upper is None or taxable <= upper:
            break
    return annual_tax / Decimal(12)


def amount_line(amount: Decimal, status: str, sources: list[str], basis: str,
                quantity_hours: Decimal | None = None, **extra: Any) -> dict[str, Any]:
    result: dict[str, Any] = {"amount": text(amount), "status": status,
                              "sources": sources, "basis": basis}
    if quantity_hours is not None:
        result["quantity_hours"] = text(quantity_hours)
    result.update(extra)
    return result


def pair(wb_amount: Decimal, sys_amount: Decimal, wb_sources: list[str],
         sys_sources: list[str], wb_basis: str, sys_basis: str,
         status: str | None = None, wb_quantity: Decimal | None = None,
         sys_quantity: Decimal | None = None, wb_extra: dict[str, Any] | None = None,
         sys_extra: dict[str, Any] | None = None) -> dict[str, Any]:
    system_status = status or ("derived" if sys_amount != 0 else "not_applicable")
    wb = amount_line(wb_amount, "reference", wb_sources, wb_basis, wb_quantity)
    sys = amount_line(sys_amount, system_status, sys_sources, sys_basis, sys_quantity)
    if wb_extra:
        wb.update(wb_extra)
    if sys_extra:
        sys.update(sys_extra)
    return {"workbook": wb, "system_by_written_rule": sys}


def salary_column_total(employee: dict[str, Any], column: str) -> Decimal:
    return money(employee, column)


def build_employee(employee: dict[str, Any], sick_dates: dict[str, list[dict[str, Any]]],
                   owner_rulings: list[dict[str, Any]]) -> dict[str, Any]:
    alias = employee["alias"]
    base = money(employee, "C")
    per_person_sick = sick_dates.get(alias, [])
    annual_rows = [row for row in employee.get("annual_leave", {}).get("leave_dates", [])
                   if dec(row.get("hours")) > 0]
    sick_hours = sum((dec(row["hours"]["value"]) for row in employee.get("sick_leave", {}).get("rows", [])), ZERO)
    annual_hours = sum((dec(row.get("hours")) for row in annual_rows), ZERO)
    leave_by_date = leave_hours_by_date(employee, sick_dates)

    daily = []
    totals = {"basic": ZERO, "overtime": ZERO, "rest_day_work": ZERO, "public_holiday_work": ZERO}
    covered_dates: set[str] = set()
    off_pattern = []
    shortfalls = []
    source_required = money(employee, "AL")
    scheduled_nonph = []
    scheduled_ph = []
    roster_hours_inclusive = ZERO

    for day in employee["days"]:
        actual = source_hours(day["salary_grid_hours"])
        sys_state, sys_classes, scheduled_hours, ph_workday = system_classes(employee, day)
        wb_classes = workbook_classes(day)
        for kind in totals:
            totals[kind] += sys_classes[kind]
        if scheduled_hours > 0:
            roster_hours_inclusive += scheduled_hours
            if ph_workday:
                scheduled_ph.append(day)
            else:
                scheduled_nonph.append(day)

        leave_here = leave_by_date.get(day["date"], ZERO)
        if scheduled_hours > 0 and ((ph_workday and actual > 0) or
                                    (not ph_workday and sys_classes["basic"] > 0) or leave_here > 0):
            covered_dates.add(day["date"])
        shortfall = max(scheduled_hours - actual, ZERO) if scheduled_hours > 0 and not ph_workday else ZERO
        if shortfall > 0:
            shortfalls.append({"date": day["date"], "rostered_hours": text(scheduled_hours),
                               "actual_hours": text(actual), "raw_shortfall_hours": text(shortfall),
                               "leave_hours": text(leave_here),
                               "uncovered_absence_hours": text(max(shortfall - leave_here, ZERO)),
                               "leave_covered": leave_here >= shortfall,
                               "source_cell": ref(day["salary_grid_hours"])})
        if scheduled_hours == 0 and actual > 0:
            off_pattern.append({"date": day["date"], "hours": text(actual),
                                "expected_classification": "rest_day_work",
                                "source_cell": ref(day["salary_grid_hours"])})

        wb_total = sum(wb_classes.values(), ZERO)
        sys_total = sum(sys_classes.values(), ZERO)
        daily.append({
            "date": day["date"],
            "actual_hours": text(actual),
            "actual_source": ref(day["salary_grid_hours"]),
            "workbook": {"state": workbook_state(day, wb_classes),
                         "roster_code": value(day.get("roster_code")),
                         "roster_hours": text(source_hours(day.get("roster_hours"))),
                         "classes": hour_texts(wb_classes),
                         "continuity_hours": text(wb_total),
                         "continuity_delta_hours": text(wb_total - actual),
                         "continuity_within_0_000001h": wb_total == actual,
                         "sources": day_source_list(day)},
            "system_by_written_rule": {"state": sys_state,
                         "roster_code": "PH" if ph_workday else ("scheduled_workday" if scheduled_hours > 0 else "rest_day"),
                         "roster_hours": text(scheduled_hours),
                         "workbook_source_roster_code": value(day.get("roster_code")),
                         "workbook_source_roster_hours": text(source_hours(day.get("roster_hours"))),
                         "source_only_mp_code": value(day.get("client_roster_code")),
                         "public_holiday": day["date"] in PH_DATES,
                         "public_holiday_applied": ph_workday,
                         "classes": hour_texts(sys_classes),
                         "continuity_hours": text(sys_total),
                         "continuity_delta_hours": text(sys_total - actual),
                         "continuity_within_0_000001h": sys_total == actual,
                         "rostered_shortfall_hours": text(shortfall),
                         "leave_hours": text(leave_here),
                         "counts_toward_monthly_rest_completion": day["date"] in covered_dates,
                         "basis": "BR-1 daily classification; the SALARY pattern cycle determines whether a client-calendar PH date is scheduled, and a pattern-rest date remains rest (PD-66). MP D/N/OFF is source-only comparison data. Synthetic Sick dates use scheduled missing-hour capacity; N07's 2.5 h PH-date remainder is a separately flagged source inconsistency.",
                         "sources": [source for source in (ref(day.get("salary_grid_hours")), ref(day.get("roster_code")),
                                                              ref(day.get("client_roster_code"))) if source]},
        })

    required_system = Decimal(len(scheduled_nonph)) * NOMINAL
    if required_system != source_required:
        raise ValueError(f"{alias}: written monthly required hours {text(required_system)} != SALARY AL {text(source_required)}")
    pattern_days = len(scheduled_nonph)
    worked_days = len(covered_dates)
    completion_ratio = min(Decimal(worked_days) / Decimal(pattern_days or 1), Decimal(1))
    rest_gap = max(MONTHLY_DENOMINATOR - roster_hours_inclusive, ZERO)
    rest_entitlement = rest_gap * completion_ratio

    before = [day for day in scheduled_nonph if day["date"] < min(PH_DATES)]
    after = [day for day in scheduled_nonph if day["date"] > max(PH_DATES)]
    before_attended = not before or any(source_hours(day["salary_grid_hours"]) > 0 for day in before)
    after_attended = not after or any(source_hours(day["salary_grid_hours"]) > 0 for day in after)
    before_leave = not before or any(leave_by_date.get(day["date"], ZERO) > 0 for day in before)
    after_leave = not after or any(leave_by_date.get(day["date"], ZERO) > 0 for day in after)
    continuity_before = before_attended or before_leave
    continuity_after = after_attended or after_leave
    holiday_eligible = continuity_before and continuity_after  # denial_cutoff=0
    holiday_hours = sum((NOMINAL for _day in scheduled_ph), ZERO) if holiday_eligible else ZERO

    basic_hours = totals["basic"]
    overtime_hours = totals["overtime"]
    rest_hours = totals["rest_day_work"]
    ph_hours = totals["public_holiday_work"]
    hourly = base / MONTHLY_DENOMINATOR
    system_basic = (basic_hours + rest_entitlement + holiday_hours) * hourly
    system_ot = overtime_hours * hourly * Decimal("1.25")
    system_rest = rest_hours * hourly * Decimal("1.5")
    system_ph = ph_hours * hourly * Decimal("1.5")

    positive_basic_days = sum(1 for item in daily if dec(item["system_by_written_rule"]["classes"]["basic"]) > 0)
    general_input = money(employee, "D")
    general_allowance = general_input * Decimal(positive_basic_days) / Decimal(pattern_days or 1)
    workbook_personal_allowance = money(employee, "BB")
    personal_allowance = workbook_personal_allowance
    bonus = money(employee, "BC")
    system_allowances = general_allowance + personal_allowance + bonus
    salary_difference = money(employee, "BE")
    sick_pay = sick_hours * hourly  # synthetic dates are under the first full-pay tier
    annual_pay = annual_hours * hourly

    enrolled = money(employee, "BK") > 0
    workbook_ss = money(employee, "BK")
    registered_wage = workbook_ss / SS_RATE if enrolled else ZERO
    social_security = registered_wage * SS_RATE if enrolled else ZERO
    current_advance = money(employee, "BL")
    old_advance = money(employee, "BM")
    deduction_record = employee.get("deduction_records", [])
    deduction_ledger = sum((dec(item["amount"]["value"]) for item in deduction_record), ZERO)
    bn_record = salary_record(employee, "BN")
    if bn_record.get("formula") is None:
        # PD-430: preserve manually keyed P-7 amounts pending client evidence.
        other_deductions = money(employee, "BN")
        deduction_status = "client_input" if other_deductions else "not_applicable"
    else:
        other_deductions = deduction_ledger
        deduction_status = "derived" if other_deductions else "not_applicable"

    gross = (system_basic + system_ot + system_rest + system_ph + system_allowances
             + sick_pay + annual_pay + salary_difference)
    taxable_base = (system_basic + system_ot + system_rest + system_ph + system_allowances
                    + sick_pay + annual_pay + max(salary_difference, ZERO))
    tax = tax_from_monthly_base(taxable_base)
    net = gross - social_security - current_advance - old_advance - other_deductions - tax
    bank_net = net.quantize(Decimal("0.01"), rounding=ROUND_DOWN)

    friday = employee["friday_sheet"]
    friday_slots = dec(value(friday["slots_total"]))
    friday_eid_hours = dec(value(friday["eid_allowance_hours"]))
    workbook_lines = {
        "basic": ("AV", basic_hours),
        "rest_entitlement": (None, friday_slots),
        "holiday_allowance": (None, friday_eid_hours),
        "overtime": ("AW", dec(value(salary_record(employee, "AN")))),
        "rest_day_work": ("AY", dec(value(salary_record(employee, "AQ")))),
        "public_holiday_work": ("AX", dec(value(salary_record(employee, "AO")))),
        "allowances": ("BD", None),
        "sick_leave_pay": ("BG", sick_hours),
        "annual_leave_pay": ("BI", annual_hours),
        "salary_difference": ("BE", None),
        "advance_recovery": ("BL", None),
        "old_advance_recovery": ("BM", None),
        "other_deductions": ("BN", None),
        "social_security": ("BK", None),
        "income_tax": (None, None),
        "gross": ("BJ", None),
        "net": ("BP", None),
        "bank_transfer_net": ("BU", None),
    }
    sys_basis = {
        "basic": f"Folded monthly Basic (PD-364): ({text(basic_hours)} basic + {text(rest_entitlement)} paid-rest + {text(holiday_hours)} PH-allowance hours) × C {text(base)} ÷ 248.",
        "overtime": "Rostered-day overtime hours × C÷248 × 1.25 (BR-3). OT authorization is separate; PH hours remain PH work.",
        "rest_day_work": "Off-pattern rest-day hours × C÷248 × 1.5 (BR-2 / PD-428 monthly multiplier).",
        "public_holiday_work": "Scheduled work on a recognized PH date × C÷248 × 1.5; PD-573 stacks with the PH allowance.",
        "holiday_allowance": "Each recognized scheduled PH work date contributes that date's 8 h when continuity passes; denial_cutoff=0. Component is folded into Basic (PD-573/PD-364).",
        "rest_entitlement": f"max(0, 248 − PH-inclusive roster {text(roster_hours_inclusive)}) × covered days {worked_days}/{pattern_days}; PH work counts in numerator, not denominator (BR-6a/PD-386); paid leave counts (FR-FRI-12).",
        "allowances": f"D {text(general_input)} × positive-basic dates {positive_basic_days}/{pattern_days} + personal BB {text(personal_allowance)} + BC bonus {text(bonus)} (BR-11 / PD-371); SALARY!BB43=100 is N15 and SALARY!BB44 is blank for N16.",
        "sick_leave_pay": f"{text(sick_hours)} Sick hours × C÷248 at 100% under the first sick tier (first 14 days, FR-PAY-15 / BR-10a); paid Sick hours also count in BR-6a completion (FR-FRI-12). Workbook BG applies ÷3; OR-MAINT-04 asks which Maint rate controls.",
        "annual_leave_pay": f"{text(annual_hours)} Annual hours × C÷248 (BR-10a/b).",
        "salary_difference": "Preserve signed SALARY!BE amount as a P-7 settlement component pending reason evidence (PD-430).",
        "advance_recovery": "CONVENTION ADV-BL: SALARY!BL's first employee-number VLOOKUP value is the posted May installment; ledger remainder is blank.",
        "old_advance_recovery": "CONVENTION ADV-OLD: SALARY!BM `سلف قديمة` is the May installment of a second older advance; enter as an advance, separate from current BL.",
        "other_deductions": "Use the named خصومات lookup; where SALARY BN is manually keyed, preserve that P-7 amount under PD-430 pending voucher/reason approval.",
        "social_security": f"CONVENTION SS-BK: {'enroll' if enrolled else 'do not enroll'} because cached SALARY!BK is {'nonzero' if enrolled else 'zero/blank'}; registered wage is SALARY!BK {text(workbook_ss)} ÷ 7.5% = {text(registered_wage)}; employee share is {text(social_security)} (BR-9a/c; effective wage bounds under BR-9d/G-50 must be set on P-8).",
        "income_tax": "CONVENTION TAX-JO2026 / G-28: annualize taxable earnings, subtract 9,000 JOD exemption, apply the six static 2026 bands, then divide by 12.",
        "gross": "Sum Basic, OT, rest-day, PH-work, allowances, Sick/Annual pay and signed P-7 salary difference.",
        "net": "Person-level gross less SS, current and old advances, other deductions and tax (INV-12).",
        "bank_transfer_net": "Exact person-level net truncated down to two decimals for payment output (BR-13); no intermediate line rounding.",
    }
    workbook_basis = {
        "basic": "SALARY!AV; amount includes SALARY!AM plus Friday!AU rest/Eid hours.",
        "overtime": "SALARY!AW, using workbook AN class hours.",
        "rest_day_work": "SALARY!AY, using workbook AQ class hours.",
        "public_holiday_work": "SALARY!AX, using workbook AO class hours.",
        "holiday_allowance": "Zero separate amount: Friday!AV and weekly slots AN:AS flow through SALARY!AP into the workbook Basic line.",
        "rest_entitlement": "Zero separate amount: Friday!AT:AV hours flow through SALARY!AP into Basic.",
        "allowances": "SALARY!BD = BA general + BB personal + BC bonus.",
        "sick_leave_pay": "SALARY!BG cached formula value = BF ÷ (8×A3) × C ÷ 3; source workbook pays one third of the hourly monthly rate.",
        "annual_leave_pay": "SALARY!BI cached formula value = BH ÷ (8×A3) × C ÷ 3; Annual has no positive leave hours this month.",
        "salary_difference": "Signed SALARY!BE amount.",
        "advance_recovery": "SALARY!BL current advance.",
        "old_advance_recovery": "SALARY!BM old advance recovery.",
        "other_deductions": "SALARY!BN named deduction lookup or a manually keyed override.",
        "social_security": "SALARY!BK employee SS amount.",
        "income_tax": "No separate tax amount/column on the workbook.",
        "gross": "SALARY!BJ gross earnings.",
        "net": "SALARY!BP net before payment-file truncation.",
        "bank_transfer_net": "SALARY!BU = TRUNC(BP,2).",
    }
    system_amounts = {
        "basic": (system_basic, basic_hours, "derived"),
        "overtime": (system_ot, overtime_hours, None),
        "rest_day_work": (system_rest, rest_hours, None),
        "public_holiday_work": (system_ph, ph_hours, None),
        "holiday_allowance": (ZERO, holiday_hours, "not_applicable"),
        "rest_entitlement": (ZERO, rest_entitlement, "not_applicable"),
        "allowances": (system_allowances, None, None),
        "sick_leave_pay": (sick_pay, sick_hours, None),
        "annual_leave_pay": (annual_pay, annual_hours, None),
        "salary_difference": (salary_difference, None, "client_input" if salary_difference else "not_applicable"),
        "advance_recovery": (current_advance, None, "convention" if current_advance else "not_applicable"),
        "old_advance_recovery": (old_advance, None, "convention" if old_advance else "not_applicable"),
        "other_deductions": (other_deductions, None, deduction_status),
        "social_security": (social_security, None, "convention" if social_security else "not_applicable"),
        "income_tax": (tax, None, "convention" if tax else "not_applicable"),
        "gross": (gross, None, "derived"),
        "net": (net, None, "derived"),
        "bank_transfer_net": (bank_net, None, "derived"),
    }
    system_sources = {
        "basic": ["docs/requirements.md BR-1, BR-3, BR-4, BR-6a, BR-8", "docs/PRD.md §§5.5.1–5.5.3", "docs/phases/DECISIONS.md PD-66, PD-364, PD-386, PD-573"],
        "overtime": ["docs/requirements.md BR-2, BR-3, BR-21"],
        "rest_day_work": ["docs/requirements.md BR-2, BR-3", "docs/phases/DECISIONS.md PD-428"],
        "public_holiday_work": ["docs/requirements.md BR-2", "docs/phases/DECISIONS.md PD-573"],
        "holiday_allowance": ["docs/requirements.md BR-8, BR-22, FR-FRI-7, FR-FRI-12", "docs/phases/DECISIONS.md PD-66, PD-386, PD-387, PD-573"],
        "rest_entitlement": ["docs/requirements.md BR-6a", "docs/PRD.md §5.5.2", "docs/phases/DECISIONS.md PD-386, PD-364"],
        "allowances": ["docs/requirements.md BR-11", "docs/PRD.md §5.5.5", "docs/phases/DECISIONS.md PD-371", "SALARY!BB43 maps 100 JOD to N15; SALARY!BB44 is blank"],
        "sick_leave_pay": ["docs/requirements.md FR-PAY-15, BR-10a, BR-10b, BR-6a, FR-FRI-12", "docs/PRD.md §§5.5.2, 5.5.4", "docs/phases/DECISIONS.md PD-386", "CONVENTION LEAVE-DATES", "OR-MAINT-04"],
        "annual_leave_pay": ["docs/requirements.md BR-10, BR-10a, BR-10b", "Annual sheet"],
        "salary_difference": ["docs/requirements.md FR-PAY-8", "docs/phases/DECISIONS.md PD-430"],
        "advance_recovery": ["docs/requirements.md BR-12", "CONVENTION ADV-BL", "qa/coverage/GAPS.md G-49"],
        "old_advance_recovery": ["docs/requirements.md BR-12", "CONVENTION ADV-BL"],
        "other_deductions": ["docs/requirements.md BR-16", "docs/phases/DECISIONS.md PD-430"],
        "social_security": ["docs/requirements.md BR-9a, BR-9c, BR-9d", "qa/coverage/GAPS.md G-50", "CONVENTION SS-BK"],
        "income_tax": ["qa/coverage/GAPS.md G-28", "CONVENTION TAX-JO2026"],
        "gross": ["docs/requirements.md BR-1, BR-2, BR-10, BR-11", "docs/phases/DECISIONS.md PD-430"],
        "net": ["docs/requirements.md BR-9a, BR-12, BR-13", "INV-12 person-level"],
        "bank_transfer_net": ["docs/requirements.md BR-13"],
    }

    payslip_lines: dict[str, Any] = {}
    for line_id, (column, wb_quantity) in workbook_lines.items():
        wb_amount = money(employee, column) if column else ZERO
        sys_amount, sys_quantity, status = system_amounts[line_id]
        line_sources_wb = salary_sources(employee, column) if column else []
        if line_id == "basic":
            line_sources_wb = salary_sources(employee, "AV", "AM", "AP")
        elif line_id == "allowances":
            line_sources_wb = salary_sources(employee, "BD", "D", "BA", "BB", "BC")
        elif line_id == "sick_leave_pay":
            line_sources_wb = salary_sources(employee, "BG", "BF", "C")
        elif line_id == "annual_leave_pay":
            line_sources_wb = salary_sources(employee, "BI", "BH", "C")
        elif line_id == "advance_recovery":
            line_sources_wb = salary_sources(employee, "BL")
        elif line_id == "old_advance_recovery":
            line_sources_wb = salary_sources(employee, "BM")
        elif line_id == "other_deductions":
            line_sources_wb = salary_sources(employee, "BN") + [ref(x["amount"]) for x in deduction_record if ref(x.get("amount"))]
        elif line_id == "income_tax":
            wb_amount, line_sources_wb = ZERO, []
        elif line_id == "bank_transfer_net":
            wb_amount = money(employee, "BU")
        extra_wb: dict[str, Any] = {}
        extra_sys: dict[str, Any] = {}
        if line_id == "basic":
            extra_wb.update({"folded_components": ["rest_entitlement", "holiday_allowance"],
                             "rest_entitlement_hours": text(friday_slots),
                             "holiday_allowance_hours": text(friday_eid_hours)})
            extra_sys.update({"folded_components": ["rest_entitlement", "holiday_allowance"],
                              "rest_entitlement_hours": text(rest_entitlement),
                              "holiday_allowance_hours": text(holiday_hours),
                              "hourly_rate": text(hourly)})
        elif line_id == "holiday_allowance":
            extra_wb.update({"embedded_in_basic": True,
                             "friday_eid_hours": text(friday_eid_hours),
                             "friday_slot_hours": text(friday_slots)})
            extra_sys.update({"embedded_in_basic": True,
                              "denial_cutoff": 0,
                              "entitled": holiday_eligible and holiday_hours > 0,
                              "continuity": {"attended_before": before_attended,
                                             "attended_after": after_attended,
                                             "paid_leave_before": before_leave,
                                             "paid_leave_after": after_leave,
                                             "decision": "granted" if holiday_eligible else "denied"}})
        elif line_id == "rest_entitlement":
            extra_wb["embedded_in_basic"] = True
            extra_sys.update({"embedded_in_basic": True, "gap_hours": text(rest_gap),
                              "completion_ratio": text(completion_ratio),
                              "worked_days": worked_days, "pattern_days": pattern_days})
        elif line_id == "allowances":
            extra_sys.update({"general": text(general_allowance),
                              "personal": text(personal_allowance),
                              "personal_source_cell": ref(salary_record(employee, "BB")),
                              "personal_allowance_mechanism": "E-3 contract allowance scope personal",
                              "bonus": text(bonus), "source_general_input": text(general_input),
                              "positive_basic_days": positive_basic_days,
                              "pattern_workdays": pattern_days})
        elif line_id == "sick_leave_pay":
            extra_sys.update({"dates": per_person_sick,
                              "tier_pct": "1" if sick_hours else "0",
                              "hours_count_toward_rest_completion": True,
                              "workbook_rate_fraction": "1/3",
                              "system_rate_fraction": "1",
                              "owner_ruling_id": "OR-MAINT-04" if sick_hours else None,
                              "date_source": "synthetic; Sick sheet has aggregate hours only"})
        elif line_id == "annual_leave_pay":
            extra_sys["dates"] = annual_rows
        elif line_id == "other_deductions":
            extra_wb.update({"ledger_amount": text(deduction_ledger),
                             "manual_amount": text(money(employee, "BN")) if bn_record.get("formula") is None else None})
            extra_sys.update({"ledger_amount": text(deduction_ledger),
                              "manual_override": bn_record.get("formula") is None,
                              "client_input_required": bn_record.get("formula") is None and other_deductions > 0,
                              "p7_signed_amount": text(-other_deductions) if bn_record.get("formula") is None and other_deductions > 0 else "0",
                              "oracle_line_convention": "Deduction total is positive here; the P-7 adjustment amount is signed negative."})
        elif line_id == "social_security":
            extra_sys.update({"enrolled": enrolled, "registered_wage": text(registered_wage),
                              "employee_rate": text(SS_RATE) if enrolled else "0",
                              "hire_date": "2026-01-01" if enrolled else "2026-05-01",
                              "enrollment_convention": "SS-BK",
                              "source_BK_contribution": text(workbook_ss),
                              "registered_wage_basis": "SALARY!BK ÷ 0.075; all other enrolled employees equal C"})
            if alias == "N31":
                extra_sys["fallback_if_registered_wage_refused"] = {
                    "registered_wage": "2000", "employee_ss": "150", "source_C": "2000",
                    "reason": "N31 source-derived wage 4000 exceeds C=2000; only if the UI refuses that input."}
        elif line_id == "income_tax":
            extra_sys.update({"taxable_monthly_base": text(taxable_base),
                              "annualized_base": text(taxable_base * Decimal(12)),
                              "annual_exemption": text(TAX_EXEMPTION), "confirmed": False,
                              "bracket_convention": "TAX-JO2026"})
        elif line_id == "net":
            extra_sys["person_level_invariant"] = "INV-12"
        elif line_id == "bank_transfer_net":
            extra_sys["rounding"] = "TRUNC toward zero to 2 dp after the exact person-level net; no intermediate amount rounding."

        wb_basis = workbook_basis.get(line_id, f"SALARY!{column}.")
        if line_id == "holiday_allowance":
            wb_basis = workbook_basis["holiday_allowance"]
            line_sources_wb = [ref(friday["eid_allowance_hours"]),
                               *[ref(slot) for slot in friday["weekly_slots"].values()]]
            line_sources_wb = [source for source in line_sources_wb if source]
        elif line_id == "rest_entitlement":
            wb_basis = workbook_basis["rest_entitlement"]
            line_sources_wb = [ref(friday["slots_total"]), ref(friday["paid_rest_hours"])]
            line_sources_wb = [source for source in line_sources_wb if source]
        payslip_lines[line_id] = pair(
            wb_amount, sys_amount, line_sources_wb, system_sources.get(line_id, []),
            wb_basis, sys_basis[line_id], status,
            wb_quantity, sys_quantity, extra_wb, extra_sys)

    alias_rulings = [item["id"] for item in owner_rulings if alias in item.get("aliases", [])]
    attendance_days = sum(1 for day in employee["days"] if source_hours(day["salary_grid_hours"]) > 0)
    positive_days = [day["date"] for day in employee["days"] if source_hours(day["salary_grid_hours"]) > 0]
    hire = "2026-01-01" if (enrolled or current_advance > 0 or old_advance > 0 or sick_hours > 0 or annual_hours > 0) else "2026-05-01"
    return {
        "alias": alias,
        "name": value(employee["name"]),
        "employee_number": value(employee["employee_number"]),
        "salary_row": employee["salary_row"],
        "attendance_type": value(employee["attendance_type"]),
        "pay_model": "monthly",
        "pattern": value(employee["pattern_code"]),
        "workbook_required_hours": text(source_required),
        "system_required_hours": text(required_system),
        "source_roster_hours": text(source_required),
        "system_roster_hours_ph_inclusive": text(roster_hours_inclusive),
        "salary_or_rate_jod": text(base),
        "nominal_shift_hours": "8",
        "basic_hourly_rate": text(hourly),
        "attendance_days": attendance_days,
        "first_positive_workbook_date": min(positive_days) if positive_days else None,
        "last_positive_workbook_date": max(positive_days) if positive_days else None,
        "hire_date_placeholder": hire,
        "pattern_workdays": pattern_days,
        "rest_completion": {"worked_days": worked_days, "pattern_days": pattern_days,
                            "ratio": text(completion_ratio), "gap_hours": text(rest_gap),
                            "entitled_hours": text(rest_entitlement)},
        "holiday_allowance": {"hours": text(holiday_hours), "eligible": holiday_eligible,
                               "denial_cutoff": 0, "recognized_dates": sorted(PH_DATES)},
        "classification_totals_hours": hour_texts(totals),
        "off_pattern_work_dates": off_pattern,
        "rostered_shortfalls": shortfalls,
        "days": daily,
        "payslip_lines": payslip_lines,
        "payroll_controls": {"gross": text(gross), "social_security": text(social_security),
                             "registered_social_security_wage": text(registered_wage),
                             "current_advance": text(current_advance), "old_advance": text(old_advance),
                             "other_deductions": text(other_deductions), "tax": text(tax),
                             "net": text(net), "bank_transfer_net": text(bank_net),
                             "system_amounts_are_decimal_strings": True,
                             "source_inconsistency_ids_for_manual_items": alias_rulings},
        "payslip_scope": "one person-level monthly payslip; INV-12 controls net",
    }


def si_for_owner_rulings(self_check: dict[str, Any]) -> list[dict[str, Any]]:
    source = self_check["source_inconsistencies"]
    by_cell: dict[str, str] = {}
    for item in source:
        for cell in item.get("cells", []):
            if cell.get("cell"):
                by_cell[cell["cell"]] = item["id"]
    return [{"id": item, "cell": cell} for cell, item in by_cell.items()]


def source_si_id(self_check: dict[str, Any], kind: str) -> str:
    match = next((item["id"] for item in self_check["source_inconsistencies"]
                  if item.get("kind") == kind), None)
    if match is None:
        raise ValueError(f"Required source inconsistency is missing: {kind}")
    return match


def prepare_owner_rulings(employees: list[dict[str, Any]], self_check: dict[str, Any]) -> list[dict[str, Any]]:
    by_alias = {employee["alias"]: employee for employee in employees}
    rulings = []
    for alias, column, ledger_source, question in [
        ("N35", "BN", "خصومات!B2:C5 (no matching person row)",
         "Confirm whether the manual SALARY!BN amount 200.00 JOD is an approved one-off P-7 deduction; no named ledger voucher supports it."),
        ("N38", "BN", "خصومات!B2:C5 (matching voucher 24.00 JOD)",
         "Confirm whether the manual SALARY!BN amount 12.90 JOD overrides the named 24.00 JOD deduction voucher, or whether the ledger amount applies."),
    ]:
        employee = by_alias[alias]
        cell = salary_record(employee, column)["source"]["cell"]
        si = next((item["id"] for item in self_check["source_inconsistencies"]
                   if item.get("alias") == alias and any(source.get("cell") == cell for source in item.get("cells", []))), None)
        rulings.append({"id": f"OR-MAINT-{len(rulings)+1:02d}", "aliases": [alias],
                        "question": question,
                        "sources": [f"SALARY!{cell}={value(salary_record(employee, column))} JOD", ledger_source,
                                    "docs/requirements.md BR-16", "docs/phases/DECISIONS.md PD-430"],
                        "current_oracle_treatment": "Preserve the explicitly keyed SALARY amount as a P-7 client-input override; no approval is inferred.",
                        "source_inconsistency_id": si})
    sick_cases = []
    for employee in employees:
        sick_hours = sum((dec(row["hours"]["value"]) for row in employee.get("sick_leave", {}).get("rows", [])), ZERO)
        if sick_hours <= 0:
            continue
        wb = money(employee, "BG")
        system = sick_hours * money(employee, "C") / MONTHLY_DENOMINATOR
        sick_cases.append({"alias": employee["alias"], "recorded_sick_hours": text(sick_hours),
                           "workbook_formula_value_jod": text(wb),
                           "system_first_tier_100pct_jod": text(system),
                           "system_minus_workbook_jod": text(system - wb),
                           "source_cell": ref(salary_record(employee, "BG"))})
    rulings.append({"id": "OR-MAINT-04", "aliases": [item["alias"] for item in sick_cases],
                    "question": "Confirm whether Maint Sick pay should preserve the workbook's one-third hourly formula or use the written first-tier 100% sick schedule. Is the workbook Sick aggregate in 8-hour hours (BR-10a/b) or a legacy 24-hour day unit?",
                    "sources": ["SALARY!BG28:BG70 = BF ÷ (8×A3) × C ÷ 3 (one-third per recorded hour)",
                                "docs/requirements.md FR-PAY-15 / BR-10a / BR-10b (first 14 days 100%; one leave day = roster hours)",
                                "docs/PRD.md §5.5.4", "docs/phases/DECISIONS.md PD-393 (monthly denominator; does not state a Maint hour-unit override)",
                                "docs/requirements.md F1 (Maint legacy ÷3 / 24-hour-unit encoding)"],
                    "current_oracle_treatment": "Keep workbook BG formula values in workbook; calculate the system_by_written_rule side at 100% on C÷248 under the first sick tier and count approved paid Sick dates in BR-6a completion. No Maint-specific hour-unit override was found in DECISIONS; confirm the site rate and unit interpretation before accepting a parallel-run delta.",
                    "per_person_amounts_jod": sick_cases})
    return rulings


def build_ot_sidecar(employees: list[dict[str, Any]], sick_dates: dict[str, list[dict[str, Any]]]) -> dict[str, Any]:
    ot, rest_accept, ph_accept, shortfall_summary, advance_rows, advance_entries = [], [], [], [], [], []
    for employee in employees:
        alias = employee["alias"]
        absences = 0
        raw_shortfall = ZERO
        uncovered = ZERO
        for day in employee["days"]:
            actual = source_hours(day["salary_grid_hours"])
            scheduled = bool(day.get("pattern_workday"))
            is_ph = day["date"] in PH_DATES and scheduled
            if scheduled and actual < NOMINAL and not is_ph:
                absences += 1
                raw_shortfall += NOMINAL - actual
                leave = sum((dec(row["hours"]) for row in sick_dates.get(alias, []) if row["date"] == day["date"]), ZERO)
                uncovered += max(NOMINAL - actual - leave, ZERO)
            if scheduled and actual > NOMINAL:
                ot.append({"alias": alias, "date": day["date"], "hours": text(actual - NOMINAL),
                           "shift_nominal_hours": "8", "actual_hours": text(actual),
                           "source": ref(day["salary_grid_hours"]),
                           "reason": "No OT reason is in the workbook; A-17 reason is a client input.",
                           "overlaps_ph_work_acceptance": bool(is_ph),
                           "pay_classification": "public_holiday_work" if is_ph else "overtime"})
            elif not scheduled and actual > 0:
                rest_accept.append({"alias": alias, "date": day["date"], "hours": text(actual),
                                    "source": ref(day["salary_grid_hours"]),
                                    "expected_classification": "rest_day_work"})
            if is_ph and actual > 0:
                ph_accept.append({"alias": alias, "date": day["date"], "hours": text(actual),
                                  "source": ref(day["salary_grid_hours"]),
                                  "expected_classification": "public_holiday_work"})
        shortfall_summary.append({"alias": alias, "scheduled_non_ph_days": sum(1 for d in employee["days"] if d.get("pattern_workday") and d["date"] not in PH_DATES),
                                  "shortfall_days": absences, "raw_shortfall_hours": text(raw_shortfall),
                                  "uncovered_absence_hours_after_synthetic_leave": text(uncovered)})
        ledgers = employee.get("advance_records", [])
        ledger_total = sum((dec(row["amount"]["value"]) for row in ledgers), ZERO)
        current = money(employee, "BL")
        old = money(employee, "BM")
        if ledger_total > 0 or current > 0 or old > 0:
            advance_rows.append({"alias": alias, "employee_number": value(employee["employee_number"]),
                                 "total_ledger_advance_jod": text(ledger_total),
                                 "current_may_installment_jod": text(current),
                                 "current_source": ref(salary_record(employee, "BL")),
                                 "older_advance_may_installment_jod": text(old),
                                 "ledger_vouchers": [{"row": row["row"], "amount_jod": text(dec(row["amount"]["value"])),
                                                      "source": ref(row["amount"]), "matched_by": row["matched_by"]}
                                                     for row in ledgers],
                                 "outstanding_balance": "unknown; source remainder column is blank"})
        if current > 0:
            advance_entries.append({"alias": alias, "employee_number": value(employee["employee_number"]),
                                    "ledger_label": "ADV-BL — current May installment",
                                    "advance_kind": "current advance", "amount_jod": text(current),
                                    "installment_jod": text(current), "source": ref(salary_record(employee, "BL")),
                                    "voucher_sources": [ref(row["amount"]) for row in ledgers if ref(row.get("amount"))],
                                    "entry_type": "advance", "post_before": "P-2 sequence 1",
                                    "carry_recheck": "must be recovered exactly once on P-2 sequence 2 (G-49 fixed; PD-735/PD-742)"})
        if old > 0:
            advance_entries.append({"alias": alias, "employee_number": value(employee["employee_number"]),
                                    "ledger_label": "سلف قديمة — ADV-OLD",
                                    "advance_kind": "older advance", "amount_jod": text(old),
                                    "installment_jod": text(old), "source": ref(salary_record(employee, "BM")),
                                    "entry_type": "advance (not P-7)", "convention": "ADV-OLD",
                                    "post_before": "P-2 sequence 1",
                                    "carry_recheck": "must be recovered exactly once on P-2 sequence 2 (G-49 fixed; PD-735/PD-742)"})
    leave_entries = []
    for employee in employees:
        alias = employee["alias"]
        for row in sick_dates.get(alias, []):
            amount = dec(row["hours"])
            leave_entries.append({"alias": alias, "type": "sick", **row,
                                  "whole_day_p5_expressible": amount == NOMINAL,
                                  "p5_note": ("whole 8-hour day" if amount == NOMINAL else
                                              "partial-hour entry; a whole-day P-5 request cannot express this amount")})
        for row in employee.get("annual_leave", {}).get("leave_dates", []):
            if dec(row.get("hours")) > 0:
                leave_entries.append({"alias": alias, "type": "annual", "date": row["date"],
                                      "hours": text(dec(row["hours"])), "source": ref(row)})
    n07 = next(employee for employee in employees if employee["alias"] == "N07")
    n07_full_absence_dates = [day for day in n07["days"] if day.get("pattern_workday")
                              and source_hours(day["salary_grid_hours"]) == ZERO]
    n07_full_absence_dates.sort(key=lambda day: (day["date"] in PH_DATES, day["date"]))
    n07_fallback = [{"date": day["date"], "hours": "8",
                     "client_calendar_ph": day["date"] in PH_DATES,
                     "national_labour_day_confirmation_pending": day["date"] == "2026-05-01",
                     "source_attendance_hours": "0", "source": ref(day["salary_grid_hours"])}
                    for day in n07_full_absence_dates[:3]]
    if len(n07_fallback) != 3:
        raise ValueError("N07 requires three zero-attendance scheduled dates for the whole-day Sick fallback")

    allowance_entries = []
    for employee in employees:
        alias = employee["alias"]
        general = money(employee, "D")
        bonus_amount = money(employee, "BC")
        personal = money(employee, "BB")
        if general > 0:
            allowance_entries.append({"alias": alias, "scope": "general", "amount_jod": text(general),
                                      "source": ref(salary_record(employee, "D")),
                                      "system_mechanism": "E-3 contract allowance; BR-11 proration"})
        if personal > 0:
            entry = {"alias": alias, "scope": "personal", "amount_jod": text(personal),
                     "source": ref(salary_record(employee, "BB")),
                     "system_mechanism": "E-3 contract allowance; fixed personal scope under BR-11"}
            allowance_entries.append(entry)
        if bonus_amount > 0:
            allowance_entries.append({"alias": alias, "scope": "bonus", "amount_jod": text(bonus_amount),
                                      "source": ref(salary_record(employee, "BC")),
                                      "system_mechanism": "E-3 contract allowance; bonus scope per grant"})

    p7_entries = []
    for employee in employees:
        alias = employee["alias"]
        difference = money(employee, "BE")
        if difference:
            source = ref(salary_record(employee, "BE"))
            p7_entries.append({"alias": alias, "source": source, "adjustment_kind": "salary difference",
                               "amount_jod": text(difference), "display_amount_jod": display_six(difference),
                               "display_rounding": "nearest 0.000001 JOD, half up; calculation retains the exact source decimal",
                               "reason": f"Source-backed SALARY difference {source}; workbook has no narrative reason, so confirm the business reason before approval.",
                               "reason_required": True, "approval_required": True,
                               "enter_after": "P-2 sequence 1", "before": "P-2 sequence 2"})
        bn_record = salary_record(employee, "BN")
        deduction = money(employee, "BN")
        if bn_record.get("formula") is None and deduction > 0:
            reason_code = "OR-MAINT-01" if alias == "N35" else "OR-MAINT-02" if alias == "N38" else None
            if reason_code is None:
                raise ValueError(f"Unexpected manual BN P-7 entry for {alias}")
            signed = -deduction
            source = ref(bn_record)
            p7_entries.append({"alias": alias, "source": source, "adjustment_kind": "other deduction",
                               "amount_jod": text(signed), "display_amount_jod": display_six(signed),
                               "display_rounding": "nearest 0.000001 JOD, half up; calculation retains the exact source decimal",
                               "reason_code": reason_code, "reason": "Workbook-linked manual deduction; retain the stated source value pending the listed owner decision.",
                               "reason_required": True, "approval_required": True,
                               "enter_after": "P-2 sequence 1", "before": "P-2 sequence 2"})
    whole_day_fallbacks = [{"alias": "N07", "type": "sick", "total_hours": "24",
                            "use_only_if": "Only if P-5 refuses partial-hour sick requests: replace the complete original 24 h Sick set, including its two existing full-day entries; do not add these 24 h on top.",
                            "dates": n07_fallback,
                            "preferred_non_ph_dates": [row["date"] for row in n07_fallback if not row["client_calendar_ph"]],
                            "ph_fallback_dates": [row["date"] for row in n07_fallback if row["client_calendar_ph"]],
                            "source": ["Sick!C9"],
                            "note": "The three dates are zero-attendance scheduled days; the chosen dates minimize PH use while preserving 24 hours as three full days."}]
    return {
        "schema_version": 1,
        "client": "maint", "period": PERIOD, "timezone": "Asia/Amman",
        "source_workbook": "docs/files-sent-from-them/Maint_Salary_5_2026.xlsx",
        "policy": "Workbook hours are evidence; entries marked synthetic are conventions. OT authorisation is not inferred from recorded overtime.",
        "overtime_authorizations": ot,
        "overtime_authorization_totals": {"items": len(ot),
                                           "hours": text(sum((dec(row["hours"]) for row in ot), ZERO))},
        "rest_day_work_acceptances": rest_accept,
        "rest_day_work_acceptance_totals": {"items": len(rest_accept),
                                            "hours": text(sum((dec(row["hours"]) for row in rest_accept), ZERO))},
        "public_holiday_work_acceptances": ph_accept,
        "public_holiday_work_acceptance_totals": {"items": len(ph_accept),
                                                   "hours": text(sum((dec(row["hours"]) for row in ph_accept), ZERO))},
        "roster_shortfalls_by_person": shortfall_summary,
        "leave_sick_person_dates_to_enter": leave_entries,
        "whole_day_p5_fallbacks": whole_day_fallbacks,
        "advances_to_enter": advance_rows,
        "advance_entries_to_enter": advance_entries,
        "contract_allowance_entries_to_enter": allowance_entries,
        "contract_allowance_totals_jod": {
            scope: text(sum((dec(row["amount_jod"]) for row in allowance_entries if row["scope"] == scope), ZERO))
            for scope in ("general", "personal", "bonus")},
        "p7_entries_to_enter": p7_entries,
        "payroll_sequence": ["P-2 sequence 1", "P-7 entries and approvals", "P-2 sequence 2"],
        "g49_recheck": "G-49 is fixed by PD-735/PD-742; verify every advance entry is recovered exactly once on sequence 2.",
    }


def schedule_groups(employees: list[dict[str, Any]]) -> list[dict[str, Any]]:
    groups: dict[tuple[bool, ...], list[dict[str, Any]]] = defaultdict(list)
    for employee in employees:
        groups[tuple(bool(day.get("pattern_workday")) for day in employee["days"])].append(employee)
    output = []
    for signature, people in sorted(groups.items(), key=lambda item: (item[0], item[1][0]["alias"])):
        representative = people[0]
        workdays = [i + 1 for i, status in enumerate(signature) if status]
        restdays = [i + 1 for i, status in enumerate(signature) if not status]
        codes = sorted({str(value(person["pattern_code"])) for person in people})
        cycles = sorted({person.get("pattern_cycle", {}).get("cycle_days") for person in people})
        output.append({"pattern_alias": "R-" + str(len(output) + 1),
                       "source_pattern_codes": codes,
                       "aliases": [person["alias"] for person in people],
                       "cycle_days": cycles,
                       "anchor_date": "2026-05-01 (phase read from SALARY F:AJ; no earlier phase evidence)",
                       "work_days": workdays, "rest_days": restdays,
                       "ph_work_days": [day for day in workdays if f"2026-05-{day:02d}" in PH_DATES],
                       "hours_per_workday": "8",
                       "required_hours_by_alias": {person["alias"]: text(money(person, "AL")) for person in people}})
    return output


def build_config(employees: list[dict[str, Any]]) -> dict[str, Any]:
    return {
        "client": "maint", "workbook_timestamp": "2026-10-15T00:00:00Z",
        "filename_prefix": "MAINT", "business_timezone": "Asia/Amman",
        "badge_prefix": "MNT-", "alias_regex": "N\\d{2}",
        "reference_hours_field": "salary_grid_hours", "hours_key": "hours",
        "seconds_precision": True,
        "source_sheet": "SALARY!F28:AJ70; MP (2) D/N/OFF retained as source roster information only",
        "default_shift_code": "maint-day-8h",
        "pattern_shift_codes": {code: "maint-day-8h" for code in sorted({str(value(e["pattern_code"])) for e in employees})},
        "shift_definitions": {
            "maint-day-8h": {"start": "08:00", "end": "16:00", "break": "00:00", "paid_hours": "8",
                             "basis": "CONVENTION CLOCKS-DAY: every person-day starts 08:00; end is IN plus source hours; zero break."},
        },
        "two_person_aliases": ["N01", "N25"],
        "department": "Maintenance", "department_id": "1",
        "department_id_note": "Synthetic import fixture ID only; canonical setup department is Maintenance; raw SALARY value 'Maintenence ' is an SI.",
        "worksheet_title": "Maint May Synthetic",
        "device_name": "Maint MHD May 2026 Synthetic",
        "device_serial": "MAINT-2026-05-SYNTH-01", "data_source": "Synthetic",
    }


def setup_inputs_md(employees: list[dict[str, Any]], sick_dates: dict[str, list[dict[str, Any]]],
                    groups: list[dict[str, Any]]) -> str:
    raw_departments = sorted({str(value(e["department"])) for e in employees})
    lines = ["# Maint May 2026 setup inputs", "",
             "Reference: [employees.json](employees.json), [rules.json](rules.json), [self-check](self-check.md), [cases](cases.md), and [expected values](../runs/2026-10-15-run-01/calc/expected.json).", "",
             "## Client and scope", "",
             "| Input | Value | Evidence / status |", "|---|---|---|",
             "| Legal entity | Tajwal | Use p0's default legal entity (lesson 33). |",
             "| Client | شركة العطارات للتشغيل والصيانة (OMCO) | Same OMCO/Attarat company and client as GAS May (hand-reviewed August analysis, decision س30); use the A-1 OMCO client record under p0's default Tajwal legal entity. |",
             "| Site | MHD صيانة — العطارات | CONVENTION SITE-INPUT; use this named Maint site for the UI setup. |",
             "| Period / currency / timezone | May 2026 / JOD / Asia/Amman | Workbook period and run convention. |",
             "| Department | `Maintenance` | Canonical normalized department. Raw SALARY AS value `Maintenence ` (trailing space and misspelling) is recorded as SI-021–SI-062 (all 42 SALARY AS rows). |",
             "| Job titles | SALARY AT is blank on all 42 rows; MP (2) has 39 job titles | MP (2) supplies titles for 39 matched people; N12, N31 and N41 have no MP row/title. |",
             "| Payroll population | 43 SALARY slots → 42 people; one blank row (32); 42 unique names/numbers | 42 matched الدوام rows and Annual rows. MP (2) has 39 people; Sheet1 has 43 rows including one non-cohort ghost; Sick has 23 non-cohort names. |",
             "| Billing | Unknown / not evidenced | No sale rate, billable flag, PO, invoice or client-rate table appears in this workbook. Do not infer billability. |", "",
             "## Identity, pattern and workbook boundaries", "",
             "All 42 active SALARY rows are `شهري` and SALARY!C is a JOD monthly salary. `BY` is the employee number used by the advance lookup; column A is a serial. The first/last positive workbook date describes attendance only, not hire or termination.", "",
                  "The MP (2) sheet is a client manpower roster, not a second payroll calculation: 39 named rows have English/Arabic names, job title, daily D/N/OFF, duty label and pattern code. Outside PH marker days it agrees with SALARY daily work/rest patterns. N06 carries MHD1 in SALARY and MHD12 in MP (2), whose May signatures match. N12, N31 and N41 are absent. During May 25–30, the SALARY pattern cycle alone determines scheduled work/rest dates; MP D/N/OFF is source-only comparison data, never a payroll input. N03's MP codes disagree with the SALARY cycle on May 25 and May 27; both source rows are listed as SIs. Duty values are `12*2` for 24 rows and `6*1` for 15; they conflict with SALARY's monthly pay type and 8 h pattern cells and do not change the payroll model.", "",
             "Sheet1 is a parallel flat-rate payroll scratch calculation, not a second roster. It has 43 named rows against 42 SALARY people, six daily-grid differences, three reported-hour totals that do not equal their own grid, and an extra Ehab row. Its net total is not the primary payroll oracle.", "",
             "| Alias | Name | BY employee no. | Raw department | SALARY job | MP job | Type / pattern | Required h | First–last positive day | C monthly JOD | D general | BB personal | BC bonus | BE difference | BK SS amount | SS enrollment / wage | BL current | BM old | BN deduction | Sick h / synthetic dates | Annual h / dates |", "|---|---|---:|---|---|---|---|---:|---|---:|---:|---:|---:|---:|---:|---|---:|---:|---:|---|---|"]
    for employee in employees:
        alias = employee["alias"]
        positive = [day["date"] for day in employee["days"] if source_hours(day["salary_grid_hours"]) > 0]
        first_last = f"{min(positive)}–{max(positive)}" if positive else "none"
        mp_job = value((employee.get("client_roster") or {}).get("job_title")) or "—"
        sick_total = sum((dec(row["hours"]["value"]) for row in employee.get("sick_leave", {}).get("rows", [])), ZERO)
        sick_sources = ", ".join(ref(row["hours"]) or "" for row in employee.get("sick_leave", {}).get("rows", [])) or "no Sick row"
        sick_text = f"{text(sick_total)} [{sick_sources}] / " + (", ".join(f"{row['date']} {row['hours']}h*" for row in sick_dates.get(alias, [])) if sick_dates.get(alias) else "—")
        annual_total = sum((dec(row.get("hours")) for row in employee.get("annual_leave", {}).get("leave_dates", [])), ZERO)
        annual_dates = ", ".join(f"{row['date']} {row['hours']}h [{ref(row) or 'Annual'}]" for row in employee.get("annual_leave", {}).get("leave_dates", [])) or f"— [{ref(employee['annual_leave']['summary_columns']['AH'])}]"
        job = value(employee["job_title"]) or "—"
        def money_input(column: str) -> str:
            raw = value(salary_record(employee, column))
            shown = text(dec(raw)) if raw is not None else "blank"
            return f"{shown} [{ref(salary_record(employee, column))}]"
        enrolled = money(employee, "BK") > 0
        registered_wage = money(employee, "BK") / SS_RATE if enrolled else ZERO
        ss_setup = f"{'yes' if enrolled else 'no'} / {text(registered_wage)} JOD registered wage; {text(money(employee, 'BK')) if enrolled else '0'} JOD employee SS {'(SS-BK)' if enrolled else ''} [BK {ref(salary_record(employee, 'BK'))}; wage BK÷7.5%]"
        vals = [alias, str(value(employee["name"])), str(value(employee["employee_number"])),
                str(value(employee["department"])), str(job), str(mp_job),
                f"{value(employee['attendance_type'])} / {value(employee['pattern_code'])}",
                text(money(employee, "AL")), first_last,
                *[money_input(col) for col in ("C", "D", "BB", "BC", "BE", "BK")], ss_setup,
                *[money_input(col) for col in ("BL", "BM", "BN")],
                sick_text, f"{text(annual_total)} / {annual_dates}"]
        lines.append("| " + " | ".join(val.replace("|", "\\|").replace("\n", " ") for val in vals) + " |")

    attendance_boundaries = []
    for employee in employees:
        positive_dates = [day["date"] for day in employee["days"] if source_hours(day["salary_grid_hours"]) > 0]
        if positive_dates and (min(positive_dates) != "2026-05-01" or max(positive_dates) != "2026-05-31"):
            attendance_boundaries.append(f"{employee['alias']} {min(positive_dates)}–{max(positive_dates)}")
    lines.extend(["", "**Attendance boundaries (not hire/termination dates):** " + ", ".join(attendance_boundaries) + ".", ""])

    advances = []
    for employee in employees:
        records = employee.get("advance_records", [])
        if not records and money(employee, "BL") == 0 and money(employee, "BM") == 0:
            continue
        total = sum((dec(row["amount"]["value"]) for row in records), ZERO)
        vouchers = ", ".join(f"row {row['row']} {text(dec(row['amount']['value']))} JOD [{ref(row['amount'])}]" for row in records) or "none"
        advances.append(f"| {employee['alias']} | {text(total)} | {text(money(employee, 'BL'))} | {text(money(employee, 'BM'))} | {vouchers} |")
    lines.extend(["", "## Advances, P-7 inputs and hire placeholders", "",
                  "CONVENTION ADV-BL treats the first exact employee-number voucher amount returned by SALARY BL as the current May installment. CONVENTION ADV-OLD treats each nonzero SALARY BM (`سلف قديمة`) as a second, older advance whose May installment equals BM; enter it as an advance, not P-7. Ledger remainder cells are blank, so total outstanding balances and schedules are unknown. There are 35 cohort voucher holders / 4,050.00 JOD in matched current ledger amounts; six BM old installments total 900.00 JOD. Enter advance rows before P-2 sequence 1, then run P-2 sequence 1 → P-7 entries/approvals → P-2 sequence 2. G-49 is FIXED by PD-735/PD-742; re-check that each current and old advance is recovered exactly once on sequence 2.", "",
                  "| Alias | Total matched voucher JOD | May current BL JOD | Old/manual BM JOD | Matched ledger vouchers |", "|---|---:|---:|---:|---|"])
    lines.extend(advances)
    pre_may_hire = [e["alias"] for e in employees if money(e, "BK") > 0 or e.get("advance_records")
                    or money(e, "BM") > 0 or e.get("sick_leave", {}).get("rows")
                    or e.get("annual_leave", {}).get("leave_dates")]
    may_hire = [e["alias"] for e in employees if e["alias"] not in set(pre_may_hire)]
    lines.extend(["", "**Advance entry detail:** [`ot-and-acceptances.json`](../punches/ot-and-acceptances.json) field `advance_entries_to_enter` gives every alias, ledger label, amount, May installment and source. Every entry is an advance before P-2 sequence 1; verify carry to sequence 2 after the P-7 step (G-49 re-check).", "",
                  "**P-7 list (enter after P-2 sequence 1 and approve before sequence 2):**", "",
                  "| Alias | Source | P-7 signed amount (JOD) | Reason / disposition |", "|---|---|---:|---|"])
    for employee in employees:
        alias = employee["alias"]
        difference = money(employee, "BE")
        if difference:
            lines.append(f"| {alias} | {ref(salary_record(employee, 'BE'))} | +{text(difference)} (display {display_six(difference)}) | Workbook difference; no narrative reason in source, client reason required under PD-734. |")
        bn = money(employee, "BN")
        if bn_record := salary_record(employee, "BN"):
            if bn_record.get("formula") is None and bn > 0:
                signed = -bn
                reason_code = "OR-MAINT-01" if alias == "N35" else "OR-MAINT-02" if alias == "N38" else "reason required"
                lines.append(f"| {alias} | {ref(bn_record)} | {text(signed)} (display {display_six(signed)}) | {reason_code}; N38 retains the workbook amount against the 24 JOD named voucher. |")
    lines.extend(["", "Amounts are preserved at their exact source precision in `expected.json`. Six-decimal amounts in setup displays use nearest 0.000001 JOD, half up; only display values are rounded.", "",
                  "**Allowance mechanism:** enter recurring/general `D`, personal `BB`, and grant-scoped bonus `BC` as E-3 contract allowance kinds under PD-371 / BR-11 (bonus is per grant and not prorated). They are not P-7 inputs. JPMC July used E-3 for general/personal allowances; its workbook had no nonzero BC bonus, so Maint's BC entries use the written `bonus` allowance kind. SALARY!BB43=100 belongs to N15; SALARY!BB44 is blank for N16. Enter BB=100 on N15 and none on N16. The sidecar's `contract_allowance_entries_to_enter` lists every nonzero D/BB/BC system input, including 13 BC bonuses totaling 800 JOD. P-7 here is for signed BE differences and the two manual BN deductions.", "",
                  f"CONVENTION HIRE-PLACEHOLDER: use 2026-01-01 for SS enrollment, matched advance, old recovery, or leave holders ({', '.join(pre_may_hire)}); use 2026-05-01 for the remaining aliases ({', '.join(may_hire)}). No hire/contract dates are in SALARY. Sick rows are aggregate hours without dates; the selected synthetic dates are listed per alias above and need client confirmation. If P-5 refuses N07's partial-hour sick requests, replace the full original 24 h Sick set (including its two 8 h entries) with the sidecar's three 8 h requests on May 1, 10 and 28; do not add the fallback. Only May 1 and 10 are zero-attendance scheduled non-client-PH dates; May 1 Labour Day recognition remains pending.", "",
                  "People with a non-1/non-31 first or last positive workbook day are listed in the employee table above; those are attendance boundaries only.", "",
                  "## Complete pay rules and A-9/A-10 expression", "",
                  "| Rule | Applied to Maint | A-9 / A-10 expression and gap | Written source |", "|---|---|---|---|"])
    rule_rows = [
        ("Pay model / unit", "All are monthly: C JOD/month. Displayed Basic is folded per PD-364.", "A-10 `pay_model=monthly`; A-9 supports monthly dry-run. This cohort has no daily-wage A-9 dry-run limitation (G-63 is not applicable).", "SALARY AU/C; BR-3; PD-364"),
        ("Required hours", "Sum numeric SALARY pattern hours; May 25–30 text PH cells excluded. System monthly required hours are 8 h × scheduled non-PH workdays.", "A-10 reads the contract pattern/required-hours basis. Confirm pattern assignment and dates before P-2.", "SALARY AL; BR-1/BR-3; PD-66"),
        ("Nominal day / shifts", "8 h nominal/day. CONVENTION CLOCKS-DAY uses 08:00 for every person-day, no break, OUT=IN+source hours. MP D/N/OFF is source roster information only, not a payroll input.", "A-10 can store shift/pattern definitions and shift start; clock values are CONVENTION CLOCKS-DAY.", "SALARY pattern rows; MP (2) D/N/OFF source note; FR-ATT-14"),
        ("Weekly rest / BR-6a", "Monthly gap: max(0, 248 − PH-inclusive roster hours) × covered scheduled pattern days ÷ non-PH pattern days. Worked scheduled PH days count in the numerator, not denominator; approved paid leave qualifies. Off-pattern rest-day work stays a separate premium and does not increase this monthly completion numerator.", "A-10 `rest_proration=monthly` expresses this workbook's selected monthly basis. Re-check actual P-2 rest entitlement against G-55: prior monthly cases counted accepted off-pattern work in `worked` without adding it to `available`, then clamped the ratio. G-55's open Friday-availability ruling concerns the weekly variant; it does not change this monthly oracle. Global multiplier defaults must be re-conventioned (G-72).", "BR-6a/BR-7; PD-364/PD-386; FR-FRI-12; G-55"),
        ("Holiday allowance / continuity", "May 25–30; only each person's scheduled work dates. 8 h per recognized PH work date if attendance/paid leave exists before and after; `denial_cutoff=0`. May 1 is ordinary pending client confirmation.", "A-8 client calendar + A-10 `holiday_allowance` and `denial_cutoff`; calendar may be legal-entity scoped, confirm it does not affect other work types.", "BR-8/BR-22; FR-FRI-7/8/12; PD-66/PD-573"),
        ("PH work multiplier", "×1.5 on C÷248 for actual hours on a scheduled May 25–30 PH work date; stacks with allowance. Rest remains rest under PD-66.", "A-10 `ph_multiplier` can express it. Calendar recognition remains client input for May 1.", "BR-2/BR-3; PD-66/PD-573"),
        ("Rest-day work multiplier", "×1.5 at C÷248 for all monthly workers.", "A-10 `rest_day_multiplier` can express monthly ×1.5. Check inherited global default under G-72.", "BR-2/BR-3; PD-428; G-72"),
        ("Overtime", "On scheduled ordinary workdays, hours above 8 × C÷248 ×1.25. Source hours do not authorize overtime; reason/approval is separate.", "A-10 `ot_rule` supports multiplier; A-17 authorizes by person/date/reason. A department-scoped authorizer may hit G-75; use an eligible entity-scoped requester.", "BR-2/BR-3/BR-21; G-75"),
        ("Annual / Sick leave", "System-by-written-rule Sick pay uses the first 14-day tier at 100% × C÷248; paid Sick hours also count toward BR-6a completion. Workbook BG and BI use one-third hourly pay (BG=BF/(8×A3)×C/3; BI=BH/(8×A3)×C/3). Annual has no positive hours; Sick dates are synthetic. OR-MAINT-04 asks which Maint rate controls.", "A-7 leave type, balance and tier schedule; P-5 dated Sick requests/entries; E-9 opening balances. P-5 may not accept N07's partial-hour entries; dated full-day fallback is in the punch sidecar.", "FR-PAY-15; BR-10a; BR-6a; FR-FRI-12; OR-MAINT-04; lessons 16/36"),
        ("Allowance proration", "General D × positive-basic days ÷ numeric non-PH pattern days; personal BB is unprorated; BC bonus is per grant. Enter all three using E-3 contract allowance kinds/scopes (general/personal/bonus), not P-7.", "A-10 `allowance_proration` expresses the ratio; E-3 contract allowance kinds express general, personal and per-grant bonus. JPMC July used E-3 for general/personal; no BC bonus was present there.", "BR-11; PRD §5.5.5; PD-371; JPMC July run 2026-10-12"),
        ("Social security", "CONVENTION SS-BK: enroll exactly workers with nonzero cached SALARY BK; registered wage = BK ÷ 7.5%. This equals C for everyone except N11=600 (C=1000), N29=300 (C=1280), N31=4000 (C=2000).", "A-10 `ss_policy=by_employment_type` can express BR-9a's monthly/first-month coverage rule, registered wage and rate; A-9 versions it. The corpus's legacy `attendance_days_threshold` (>15, `full_salary`) is retained as source evidence but is not applied uniformly to monthly workers. G-50 requires effective wage bounds on P-8 before P-2. If N31's 4000 wage is refused above C, fallback C=2000 gives SS=150 rather than 300.", "05-maint.py `_ss_pots` / `ss_policy`; BR-9a/9d; G-50; SALARY BK/C; CONVENTION SS-BK"),
        ("SS coverage threshold", "Corpus/workbook records `attendance_days_threshold`, strict `>15` (16 or more), `pot_source=full_salary`, and four stale overrides. Written BR-9a covers monthly workers regardless of attendance days, except a first month below 16 days; all Maint workers are monthly. This convention follows SS-BK from nonzero BK and does not apply the corpus's day gate uniformly.", "A-10 `ss_policy=by_employment_type` can express BR-9a's monthly/first-month rule; the legacy day-threshold mode is configurable but would misapply the monthly rule. A-9 versions the policy. G-50 requires SS wage bounds on P-8 before the first P-2.", "tools/corpus/units/05-maint.py `_ss_pots` / `ss_policy`; docs/requirements.md BR-9a/9d; G-50"),
        ("Tax", "CONVENTION TAX-JO2026: annualized taxable monthly earnings, 9,000 JOD exemption, static six-band progressive table, divide annual tax by 12. Workbook has no tax line.", "A-10 `income_tax` rule requires seeded brackets; G-28 says missing brackets can block P-2. Accountant confirmation needed.", "G-28; DD-5; CONVENTION TAX-JO2026"),
        ("Advances / deductions", "ADV-BL is the current BL May installment; ADV-OLD treats each BM `سلف قديمة` amount as a second older advance and May installment. Enter advances before P-2 seq1; run P-2 seq1 → P-7 → P-2 seq2 and re-check carry under fixed G-49.", "A-9/E-9 advance records and P-2 recovery; manual signed adjustments use P-7 after a computed seq1 per lesson 35. G-49 carry must be verified on seq2.", "BR-12/BR-16; PD-734/PD-735/PD-742; G-49"),
        ("Rounding / net", "Full Decimal precision through line totals and person-level INV-12 net. No line rounding. Bank transfer line truncates final net to 2 decimals, toward zero.", "A-10 rounding policy can express exact seconds; payment export truncation is the final output boundary.", "BR-13; INV-12; FR-ATT-14"),
        ("Billing", "No billable flag, sale rate, PO or invoice source; billability is unknown.", "A-10 billing-recognition rule cannot create missing commercial authorization; ask client.", "FR-FRI-11; workbook has no commercial sheet"),
    ]
    for row in rule_rows:
        lines.append("| " + " | ".join(item.replace("|", "\\|") for item in row) + " |")
    lines.extend(["", "## May public holidays", "",
                  "CONVENTION CLIENT-PH-CALENDAR recognizes May 25–30 (Independence Day + Eid). May 1 Labour Day is ordinary unless the client confirms it. For every alias, the SALARY pattern cycle determines scheduled work/rest status; only a scheduled work date converts to PH and a pattern rest remains rest. MP (2) D/N/OFF is source-only comparison data. N12, N31 and N41 have no MP row and use the same SALARY-cycle method.", "",
                  "## Setup notes", "",
                  "- SS-BK, ADV-BL, TAX-JO2026, HIRE-PLACEHOLDER, LEAVE-DATES, CLIENT-PH-CALENDAR and CLOCKS are `CONVENTION` entries in `rules.json` and the calculation README.",
                  "- The reference self-check has 1,251 formula recomputations with zero cached mismatches; all 42 named salary people reconcile to the same 42 `الدوام`/Annual rows.",
                  "- Pattern schedule groups (May-identical schedules collapsed for setup): " + ", ".join(f"{g['pattern_alias']}={len(g['aliases'])} people" for g in groups) + ".", ""])
    return "\n".join(lines)


def cases_md(employees: list[dict[str, Any]], ot_sidecar: dict[str, Any],
             self_check: dict[str, Any]) -> str:
    n03_mp_sis = [item["id"] for item in self_check["source_inconsistencies"]
                  if item.get("kind") == "mp_ph_status_disagrees_with_salary_pattern_cycle" and item.get("alias") == "N03"]
    all_aliases = [employee["alias"] for employee in employees]
    sick_aliases = [employee["alias"] for employee in employees
                    if sum((dec(row["hours"]["value"]) for row in employee.get("sick_leave", {}).get("rows", [])), ZERO) > 0]
    advance_aliases = [row["alias"] for row in ot_sidecar["advances_to_enter"]]
    exception_aliases = sorted({item["alias"] for item in self_check["source_inconsistencies"] if item.get("alias")})
    cases = [
        ("K-020", "Monthly salary, 19 used MHD patterns, BR-6a rest gap and folded Basic", all_aliases, "COV; exact source daily schedule, monthly pay and rest-completion quantities retained."),
        ("K-006", "Overtime on a rostered day; 24-hour daily totals", ["N13", "N37"], "COV for classification; OT still needs A-17 authorization. The 24 h single spans keep K-105 N-E synthetic; N13 is entered on 2026-05-02 under BR-5."),
        ("K-008", "Off-pattern work / work on rest days", sorted({row["alias"] for row in ot_sidecar["rest_day_work_acceptances"]}), "COV; listed person-date acceptances are separate from overtime authorization."),
        ("K-009", "Rostered shortfall and absence not covered by leave", all_aliases, "COV; per-person counts and hours in `punches/ot-and-acceptances.json`; synthetic Sick coverage is explicit."),
        ("K-010", "Annual leave within balance", [], "NOT EXERCISED: Annual has no positive dated May leave."),
        ("K-012", "Sick leave", sick_aliases, "COV with aggregate source hours; source carries no dates, so synthetic dates are labelled and require client approval. Workbook BG formula pays one-third; system-by-written-rule first-tier pay is 100% and paid Sick hours count toward BR-6a completion. OR-MAINT-04 asks the owner to confirm the Maint rate."),
        ("K-013", "Personal allowance and per-grant bonuses", sorted({e["alias"] for e in employees if money(e, "BB") or money(e, "BC")}), "COV; enter BB personal and BC bonus as E-3 contract allowance kinds/scopes under PD-371, not P-7. SALARY!BB43=100 belongs to N15; BB44 is blank for N16."),
        ("K-014", "Advance granted/current installment recovery", advance_aliases, "COV with 35 cohort voucher holders; ADV-BL uses first exact employee-number voucher as the current May installment, entered before P-2 seq1 and rechecked on seq2."),
        ("K-015", "Older advance recovery only", [e["alias"] for e in employees if money(e, "BM")], "COV; six SALARY BM values are second older advances under CONVENTION ADV-OLD, totaling 900 JOD; enter as advances, not P-7."),
        ("K-016", "One-off other deductions", ["N35", "N38"], "COV; signed P-7 entries are −200 (OR-MAINT-01) and −12.903225… (OR-MAINT-02); N38 preserves SALARY BN66 against a named 24 JOD voucher."),
        ("K-017", "Employee social security 7.5%", [e["alias"] for e in employees if money(e, "BK")], "COV under SS-BK convention; workbook formula exceptions/deletions remain source inconsistencies."),
        ("K-035", "Department trailing whitespace / company-field naming", all_aliases, "N-E workbook-only quirk: SALARY AS is `Maintenence `, including trailing whitespace."),
        ("K-037", "SALARY payroll pattern vs client MP (2) manpower plan", ["N03", "N06", "N12", "N31", "N41"], f"N-E workbook-only: N06 uses equivalent MHD1/MHD12 labels; three SALARY people are absent from the 39-person MP sheet; N03's MP codes disagree with the SALARY cycle on May 25/27 ({', '.join(n03_mp_sis)}). MP D/N/OFF stays source-only; the SALARY cycle drives the PH payroll calendar."),
        ("K-051", "Unnumbered vouchers outside the salary cohort", [], "N-E workbook-only: 16 no-employee-number vouchers total 780 JOD and are not assigned to this payroll cohort."),
        ("K-057", "Signed salary differences / فروقات", [e["alias"] for e in employees if money(e, "BE")], "COV; preserve the signed SALARY BE amounts as reasoned P-7 inputs pending client evidence."),
        ("K-058", "Duplicate/1-suffixed identity rows", all_aliases, "NOT EXERCISED: 42 unique normalized names and employee numbers; no names ending in ASCII `1`; row 32 is blank."),
        ("K-061", "Deleted/manual SS formula cells", sorted({item.get("alias") for item in self_check["source_inconsistencies"]
             if item.get("kind") == "corpus_report_exception" and item.get("cells")
             and item["cells"][0].get("cell", "").startswith("BK") and item.get("alias")}),
         "N-E workbook-only SS formula exceptions recorded with SI IDs and the corpus exception ledger."),
        ("K-062", "Abandoned Sheet1 flat-rate payroll scratch copy", ["N05", "N13", "N25", "N37", "N42"], "N-E workbook-only; 43 rows versus 42 salary persons, six grid disagreements, three internal total errors, and one extra ghost row."),
        ("K-068 (proposed)", "Maint 25–30 client-calendar PH overlay on monthly patterns, including rest dates", [e["alias"] for e in employees if any(day["date"] in PH_DATES and day.get("pattern_workday") for day in e["days"])], "Proposed distinct cohort case; K-201 is the existing general PH-work case. COV for PH work/allowance stacking under PD-66/PD-573."),
        ("K-069 (proposed)", "Friday duplicate daily grid disagrees with SALARY", ["N05", "N37"], "N-E workbook-only: three exact source dates (N05 31 May; N37 7 and 9 May), not a product defect."),
        ("K-101–K-106", "Device behavior (missing/reversed/unknown/duplicate/>20h/sub-quarter clocks)", all_aliases, "N-E for this synthetic punch file; no real BioTime device export exists. 24 h source totals are preserved as one pair but do not turn this synthetic run into device evidence."),
        ("K-201", "Work on a public holiday", sorted({row["alias"] for row in ot_sidecar["public_holiday_work_acceptances"]}), "COV for 25–30 May PH work accepted on scheduled dates; PH work is priced ×1.5 and allowance stacks per PD-573."),
        ("K-202", "Site allowance from allowances sheet", all_aliases, "N-E: no `البدلات` sheet; SALARY D is the general allowance input, not a site-allowance ledger."),
    ]
    lines = ["# Maint May 2026 case map", "",
             "Each row maps an observed situation to the existing coverage catalogue, or marks a proposed next-free K-id. New K-ids below are proposals for the catalogue owner; this file does not edit the shared catalogue.", "",
             "| K-id | Situation | Aliases | Coverage / disposition |", "|---|---|---|---|"]
    for case_id, title, aliases, outcome in cases:
        lines.append(f"| {case_id} | {title} | {', '.join(aliases) if aliases else '—'} | {outcome} |")
    lines.extend(["", "## Source inconsistency ledger", "",
                  f"The reader assigned {len(self_check['source_inconsistencies'])} SI IDs. These cover the corpus exception ledger, whitespace, manpower roster absence/label, Friday source grid, Sheet1 scratch differences, unnumbered source context and salary-vs-ledger contradictions. See [self-check.json](self-check.json) for every cell and the exact evidence.", ""])
    return "\n".join(lines)


def punches_readme(employees: list[dict[str, Any]], groups: list[dict[str, Any]],
                   config: dict[str, Any], sidecar: dict[str, Any],
                   self_check: dict[str, Any]) -> str:
    n03_mp_sis = [item["id"] for item in self_check["source_inconsistencies"]
                  if item.get("kind") == "mp_ph_status_disagrees_with_salary_pattern_cycle" and item.get("alias") == "N03"]
    lines = ["# Maint May 2026 synthetic punches", "",
             "The client supplied daily totals, not a BioTime export or clock times. Each positive salary-grid person-day gets one continuous IN/OUT pair with exact second precision and a zero break. The output is a coverage artifact, not device evidence. N01+N25 form the two-person sample and represent different May patterns. Alias badges use `MNT-<alias>` and are recorded in `manifest.json`.", "",
             "## Shift definitions for the UI lane", "",
             "| Code | Start | End | Break | Paid nominal | Crosses midnight? | Selection |",
             "|---|---:|---:|---:|---:|---|---|"]
    for code, info, selection in [
        ("maint-day-8h", config["shift_definitions"]["maint-day-8h"], "CONVENTION CLOCKS-DAY for every alias and date; IN 08:00, OUT = IN + source hours."),
    ]:
        crosses_midnight = info["end"] <= info["start"]
        lines.append(f"| {code} | {info['start']} | {info['end']} | {info['break']} | 8 h | {'Yes' if crosses_midnight else 'No'} | {selection} |")
    n13_24 = next((day for employee in employees if employee["alias"] == "N13" for day in employee["days"]
                   if day["date"] == "2026-05-02" and source_hours(day["salary_grid_hours"]) == Decimal(24)), None)
    if n13_24 is None:
        raise ValueError("Expected N13 24-hour source day SALARY!G41 was not found")
    lines.extend(["", "CONVENTION CLOCKS-DAY replaces MP D/N-based clock selection: MP D/N labels are source information only and do not select clocks or a payroll premium. Every positive day uses one pair from 08:00 to 08:00 plus the source duration; zero hours produce no punches. N13's 24 h on 2026-05-02 (SALARY!G41) stays one pair 2026-05-02 08:00 → 2026-05-03 08:00. Under BR-5, its entry date is 2026-05-02 (date of the first IN); that 24 h single-span case is K-105 N-E. No fake split or break is added.", "",
                  "## Pattern schedule the UI lane must create", "",
                  f"Create the May schedule templates below and assign each alias as shown. Identical May work/rest signatures are collapsed into R-# to reduce setup objects; the original MHD code list is retained. The cycle length is the shortest cycle consistent with SALARY days outside the PH text markers, anchored at May 1 because no earlier phase evidence is present. The client PH calendar applies May 25–30 only to scheduled work dates; the table lists each group's PH work dates from the SALARY cycle. MP D/N/OFF is source-only comparison data, not a payroll input. N03's May 25/27 roster differences are listed in {', '.join(n03_mp_sis)}.", "",
                  "| Pattern | SALARY codes | Aliases | Cycle / anchor | May work dates | May rest dates | Hours/day | Required h by pattern | PH work dates (25–30) |",
                  "|---|---|---|---|---|---|---:|---|---|"])
    for group in groups:
        work = ",".join(f"{day:02d}" for day in group["work_days"])
        rest = ",".join(f"{day:02d}" for day in group["rest_days"])
        ph = ",".join(f"{day:02d}" for day in group["ph_work_days"]) or "none"
        cycle = "/".join("static-May" if item is None else f"{item}d" for item in group["cycle_days"])
        req = ", ".join(f"{alias}:{amount}h" for alias, amount in group["required_hours_by_alias"].items())
        lines.append(f"| {group['pattern_alias']} | {', '.join(group['source_pattern_codes'])} | {', '.join(group['aliases'])} | {cycle}, anchor 2026-05-01 | {work} | {rest} | 8 | {req} | {ph} |")
    sick_capacity_si = next((item["id"] for item in self_check["source_inconsistencies"]
                             if item.get("alias") == "N07" and item.get("kind") == "cross_sheet_reconciliation_failed"
                             and item.get("evidence", {}).get("check_id") == "SICK-DATE-CAPACITY-N07"), "unassigned")
    n07_ph_leave = next((item for item in sidecar["leave_sick_person_dates_to_enter"]
                         if item.get("alias") == "N07" and item.get("status") == "synthetic_date_convention_with_source_inconsistency"), None)
    if n07_ph_leave is None:
        raise ValueError("N07 Sick overflow must have a dated PH source-inconsistency entry")
    lines.extend(["", "CONVENTION CLIENT-PH-CALENDAR recognizes May 25–30; May 1 is ordinary pending client confirmation. SALARY pattern cycles determine scheduled work/rest status throughout the PH block; MP D/N/OFF remains source-only and does not enter payroll. The PH overlay applies to scheduled days only (PD-66); a pattern-rest PH stays rest. Monthly holiday allowance pays every recognized scheduled PH date whether worked or not, if continuity and denial_cutoff=0 pass, and PH work stacks ×1.5 (PD-573).", "",
                  "## Workbook off-pattern work", "",
                  "Every positive attendance on a written-rule rest date should be accepted as rest-day work. This list is generated from each person's May calendar.", "",
                  "| Alias | Date | Hours | Expected classification |", "|---|---|---:|---|"])
    off_pattern = [(employee["alias"], day["date"], source_hours(day["salary_grid_hours"]))
                   for employee in employees for day in employee["days"]
                   if source_hours(day["salary_grid_hours"]) > 0 and not day.get("pattern_workday")]
    for alias, day, hours in off_pattern:
        lines.append(f"| {alias} | {day} | {text(hours)} | rest-day work |")
    lines.extend(["", "## Authorization, acceptance, leave and advance queues", "",
                  f"See [`ot-and-acceptances.json`](ot-and-acceptances.json): {sidecar['overtime_authorization_totals']['items']} OT authorization rows / {sidecar['overtime_authorization_totals']['hours']} h; {sidecar['rest_day_work_acceptance_totals']['items']} rest-day-work acceptances / {sidecar['rest_day_work_acceptance_totals']['hours']} h; {sidecar['public_holiday_work_acceptance_totals']['items']} PH-work acceptances / {sidecar['public_holiday_work_acceptance_totals']['hours']} h.",
                  "OT authorization hours are actual hours above the 8 h nominal on scheduled workdays. OT reason is absent from the workbook and must be entered/confirmed via A-17; no reason is invented. For a PH scheduled date, the authorization row overlaps the PH acceptance but payroll classification remains PH work, not a second OT pay line.",
                  "",
                  f"Shortfall counts exclude recognized PH dates, whose scheduled hours are handled by the holiday rule. The sidecar lists raw and uncovered shortfalls per person and dated Sick entries. Sick totals have no workbook dates: the synthetic date allocator prefers whole-shift uncovered capacity and never exceeds a date's missing hours. N07's {n07_ph_leave['hours']} h remainder is on {n07_ph_leave['date']}, a scheduled PH date with zero attendance, because all ordinary non-PH shortfall capacity is exhausted; that placement is flagged {sick_capacity_si} and needs client approval. N07 partial-hour requests (0.5–2.5 h) are not expressible as whole-day P-5 requests; if P-5 refuses them, replace the complete original 24 h Sick set (including the two original 8 h entries) with the sidecar's three 8 h dates. Only two zero-attendance scheduled non-client-PH dates are available; the fallback minimizes PH use and May 1 Labour Day recognition remains pending. Annual has no positive date.",
                  "",
                  "`advance_entries_to_enter` lists each ADV-BL current May installment and each ADV-OLD `سلف قديمة` installment separately; enter them before sequence 1 as advances, not P-7. Run P-2 sequence 1 → P-7 entries/approvals → P-2 sequence 2. G-49 is fixed by PD-735/PD-742; verify every current and old recovery carries exactly once to sequence 2. `p7_entries_to_enter` holds BE and signed BN adjustments with reasons/source references.", ""])
    return "\n".join(lines)


def build_net_reconciliation(employees: list[dict[str, Any]],
                             source_inconsistencies: list[dict[str, Any]]) -> dict[str, Any]:
    epsilon = Decimal("0.000000001")
    deductible = {"advance_recovery", "old_advance_recovery", "other_deductions", "social_security", "income_tax"}
    reasons = {
        "basic": {"kind": "written_rule", "ids": ["BR-6a", "FR-FRI-12", "PD-364", "PD-386", "PD-573"],
                  "reason": "Recompute monthly Basic as ordinary basic plus paid rest and recognized PH allowance, all folded into the one Basic line."},
        "overtime": {"kind": "written_rule", "ids": ["BR-2", "BR-3", "BR-21"],
                     "reason": "Classify rostered-day hours above 8 as separately authorized OT and price at C÷248×1.25."},
        "rest_day_work": {"kind": "written_rule", "ids": ["BR-2", "BR-3", "PD-66", "PD-428"],
                          "reason": "Classify work on SALARY-cycle rest dates as rest-day work and price at C÷248×1.5."},
        "public_holiday_work": {"kind": "written_rule", "ids": ["BR-2", "BR-3", "PD-66", "PD-573"],
                                "reason": "Recognized calendar PH converts a SALARY-cycle scheduled work date only; price actual PH hours at C÷248×1.5 and stack with folded holiday allowance."},
        "allowances": {"kind": "written_rule_and_convention", "ids": ["BR-11", "PD-371", "CONV-ALLOWANCE-MECHANISM"],
                       "reason": "General D follows positive-basic-day proration; personal BB and grant-scoped BC use E-3 contract allowance kinds."},
        "sick_leave_pay": {"kind": "owner_ruling_needed", "id": "OR-MAINT-04",
                           "reason": "Workbook BG is BF÷(8×A3)×C÷3; system side uses the first 14-day sick tier at 100% of C÷248 per approved hour."},
        "annual_leave_pay": {"kind": "written_rule", "ids": ["BR-10a", "BR-10b", "PD-393"],
                             "reason": "Price approved Annual hours at the person's monthly basic hourly rate; this workbook has zero Annual hours."},
        "salary_difference": {"kind": "P-7_convention", "ids": ["PD-430", "CONV-P7-MANUAL"],
                              "reason": "Preserve signed SALARY BE as a positive P-7 settlement component."},
        "advance_recovery": {"kind": "convention", "ids": ["BR-12", "CONV-ADV-BL", "G-49", "PD-735", "PD-742"],
                             "reason": "Current BL is entered as an advance; verify recovery carries to P-2 sequence 2."},
        "old_advance_recovery": {"kind": "convention", "ids": ["BR-12", "CONV-ADV-OLD", "G-49", "PD-735", "PD-742"],
                                 "reason": "BM is a separate older advance installment; verify recovery carries to P-2 sequence 2."},
        "other_deductions": {"kind": "owner_ruling_or_P7", "ids": ["BR-16", "PD-430", "PD-734", "OR-MAINT-01", "OR-MAINT-02"],
                             "reason": "Manual BN amounts remain source-preserving signed-negative P-7 adjustments with approval pending."},
        "social_security": {"kind": "convention", "ids": ["BR-9a", "BR-9c", "CONV-SS-BK"],
                            "reason": "Use cached BK as the contribution amount and derive registered wage as BK÷7.5%."},
        "income_tax": {"kind": "convention", "ids": ["TAX-JO2026", "G-28"],
                       "reason": "No workbook tax line exists; the system side applies the labelled Jordan-2026 workaround as a separate net deduction."},
    }
    line_ids = list(reasons)
    totals: dict[str, list[Decimal]] = {line_id: [ZERO, ZERO] for line_id in line_ids}
    person_rows = []
    for employee in employees:
        line_deltas = []
        for line_id in line_ids:
            sides = employee["payslip_lines"][line_id]
            wb_amount = dec(sides["workbook"]["amount"])
            sys_amount = dec(sides["system_by_written_rule"]["amount"])
            sign = Decimal(-1) if line_id in deductible else Decimal(1)
            wb_effect = sign * wb_amount
            sys_effect = sign * sys_amount
            delta = sys_effect - wb_effect
            totals[line_id][0] += wb_effect
            totals[line_id][1] += sys_effect
            if abs(delta) < epsilon:
                continue
            class_days = []
            if line_id in {"basic", "overtime", "rest_day_work", "public_holiday_work"}:
                for day in employee["days"]:
                    wb_hours = dec(day["workbook"]["classes"][line_id])
                    sys_hours = dec(day["system_by_written_rule"]["classes"][line_id])
                    if wb_hours != sys_hours:
                        class_days.append({"date": day["date"], "workbook_hours": text(wb_hours),
                                           "system_hours": text(sys_hours),
                                           "source_cells": day["system_by_written_rule"]["sources"]})
            line_deltas.append({"line_kind": line_id,
                                "workbook_line_amount_jod": text(wb_amount),
                                "system_line_amount_jod": text(sys_amount),
                                "workbook_net_effect_jod": text(wb_effect),
                                "system_net_effect_jod": text(sys_effect),
                                "delta_on_net_system_minus_workbook_jod": text(delta),
                                "classification": reasons[line_id],
                                "folded_basic_components_hours": ({
                                    "workbook_rest_entitlement": sides["workbook"].get("rest_entitlement_hours", "0"),
                                    "system_rest_entitlement": sides["system_by_written_rule"].get("rest_entitlement_hours", "0"),
                                    "workbook_holiday_allowance": sides["workbook"].get("holiday_allowance_hours", "0"),
                                    "system_holiday_allowance": sides["system_by_written_rule"].get("holiday_allowance_hours", "0"),
                                } if line_id == "basic" else None),
                                "classification_days": class_days})
        wb_net = dec(employee["payslip_lines"]["net"]["workbook"]["amount"])
        sys_net = dec(employee["payslip_lines"]["net"]["system_by_written_rule"]["amount"])
        net_delta = sys_net - wb_net
        sum_line_delta = sum((dec(row["delta_on_net_system_minus_workbook_jod"]) for row in line_deltas), ZERO)
        precision_residual = net_delta - sum_line_delta
        if abs(precision_residual) > Decimal("0.00000001"):
            raise ValueError(f"{employee['alias']}: net reconciliation {text(sum_line_delta)} != line net delta {text(net_delta)}")
        employee["net_reconciliation"] = {
            "workbook_net_jod": text(wb_net), "system_net_jod": text(sys_net),
            "delta_system_minus_workbook_jod": text(net_delta),
            "decimal_precision_residual_jod": text(precision_residual),
            "line_deltas": line_deltas,
        }
        person_rows.append({"alias": employee["alias"], "workbook_net_jod": text(wb_net),
                            "system_net_jod": text(sys_net), "delta_system_minus_workbook_jod": text(net_delta),
                            "decimal_precision_residual_jod": text(precision_residual),
                            "line_deltas": line_deltas})
    line_rows = [{"line_kind": line_id, "workbook_net_effect_jod": text(totals[line_id][0]),
                  "system_net_effect_jod": text(totals[line_id][1]),
                  "delta_on_net_system_minus_workbook_jod": text(ZERO if abs(totals[line_id][1] - totals[line_id][0]) < epsilon
                                                                   else totals[line_id][1] - totals[line_id][0]),
                  "classification": reasons[line_id]}
                 for line_id in line_ids]
    wb_total = sum((dec(row["workbook_net_jod"]) for row in person_rows), ZERO)
    sys_total = sum((dec(row["system_net_jod"]) for row in person_rows), ZERO)
    line_total = sum((dec(row["delta_on_net_system_minus_workbook_jod"]) for row in line_rows), ZERO)
    aggregate_residual = (sys_total - wb_total) - line_total
    if abs(aggregate_residual) > Decimal("0.00000001"):
        raise ValueError("Aggregate net reconciliation does not equal the line bridge")
    nonzero_people = sorted((row for row in person_rows if dec(row["delta_system_minus_workbook_jod"]) != 0),
                            key=lambda row: abs(dec(row["delta_system_minus_workbook_jod"])), reverse=True)
    return {"definition": "system_by_written_rule minus workbook; positive means the system net is higher.",
            "workbook_net_total_jod": text(wb_total), "system_net_total_jod": text(sys_total),
            "delta_system_minus_workbook_total_jod": text(sys_total - wb_total),
            "decimal_precision_residual_total_jod": text(aggregate_residual),
            "line_totals": line_rows, "people": person_rows,
            "top_people_by_absolute_net_delta": nonzero_people[:10],
            "person_count": len(person_rows), "nonzero_person_count": len(nonzero_people),
            "source_inconsistency_ids": [item["id"] for item in source_inconsistencies]}


def calc_readme(payload: dict[str, Any], sidecar: dict[str, Any],
                owner_rulings: list[dict[str, Any]]) -> str:
    totals: dict[str, list[Decimal]] = defaultdict(lambda: [ZERO, ZERO])
    for employee in payload["employees"]:
        for line_id, sides in employee["payslip_lines"].items():
            totals[line_id][0] += dec(sides["workbook"]["amount"])
            totals[line_id][1] += dec(sides["system_by_written_rule"]["amount"])
    n07_ph_leave = next((item for item in sidecar["leave_sick_person_dates_to_enter"]
                         if item.get("alias") == "N07" and item.get("status") == "synthetic_date_convention_with_source_inconsistency"), None)
    sick_capacity_si = next((item["id"] for item in payload["source_inconsistencies"]
                             if item.get("alias") == "N07" and item.get("kind") == "cross_sheet_reconciliation_failed"
                             and item.get("evidence", {}).get("check_id") == "SICK-DATE-CAPACITY-N07"), "unassigned")
    sick_rate_ruling = next(item for item in owner_rulings if item["id"] == "OR-MAINT-04")
    sick_rate_deltas = "; ".join(f"{item['alias']}: +{item['system_minus_workbook_jod']} JOD"
                                  for item in sick_rate_ruling["per_person_amounts_jod"])
    if n07_ph_leave is None:
        raise ValueError("N07 Sick overflow must have a dated PH source-inconsistency entry")
    lines = ["# Maint May 2026 expected payroll", "",
             "[`expected.json`](expected.json) is generated by [`build_expected.py`](build_expected.py) from the hand-reviewed [`employees.json`](../../../../reference/employees.json), the corpus unit, written requirements and DECISIONS. It contains 42 people × 31 calendar dates, workbook and written-rule classification, and paired per-person payslip lines. The script also generates the run-sequence and input sidecar, setup inputs, case map and Maint synthetic-punch configuration.", "",
             "## Binding rules and conventions", "",
             "- **CONVENTION CLIENT-PH-CALENDAR:** recognize May 25–30; May 1 stays ordinary unless the client confirms Labour Day recognition. The SALARY pattern cycle determines each PH date's work/rest status; a scheduled rest date remains rest (PD-66). MP D/N/OFF is source-only comparison data, not a payroll input.",
             "- **Monthly required hours:** numeric SALARY pattern hours exclude the PH text cells. System required hours are 8 × non-PH scheduled days; the PH-inclusive roster used for BR-6a retains scheduled May 25–30 work dates.",
             "- **Rest entitlement:** max(0, 248 − PH-inclusive roster hours) × covered scheduled pattern days ÷ non-PH pattern days. Worked scheduled PH days count in the numerator, not denominator (PD-386); approved paid leave counts (FR-FRI-12). Off-pattern rest-day work remains a separate premium and does not increase this monthly completion numerator under the written rule.",
             "- **G-55 re-check:** this cohort has off-pattern work on 24 dates. Prior monthly cases found product behavior that counted accepted off-pattern work in `worked` without adding it to `available`, then clamped the ratio. Compare the observed P-2 rest entitlement with this oracle; G-55's open Friday-availability ruling applies to its weekly variant and does not change this monthly rule.",
             "- **Holiday allowance:** each recognized PH scheduled work date contributes that date's 8 h if continuity before and after passes; `denial_cutoff=0`. Actual PH work stacks at ×1.5 under PD-573. Both amounts are folded into monthly Basic under PD-364.",
             "- **Premiums:** OT ×1.25, monthly rest work ×1.5 and PH work ×1.5, all on C÷248 under BR-3/PD-428. Overtime is a separate A-17 authorization; source OT is not authorization.",
             "- **CONVENTION SS-BK:** enroll exactly the people whose cached SALARY BK is nonzero; registered wage = BK ÷ 7.5%, equal to C for everyone except N11=600, N29=300, N31=4000. Employee share is 7.5%. The corpus/workbook's strict >15-day `full_salary` threshold is retained as source evidence; written BR-9a covers monthly workers regardless of attendance days except a first month below 16, so do not apply that threshold uniformly. N31's 4000 exceeds C=2000; if the UI refuses it, fallback C gives SS=150 instead of 300. Configure P-8 bounds before P-2 under G-50. Formula deletions and manual cells are SI items.",
             "- **CONVENTION ADV-BL / ADV-OLD:** first exact `سلف` voucher returned to BL is the current May installment; BM `سلف قديمة` is a second older advance whose May installment equals BM. Ledger remainder is blank; outstanding balance is unknown. Enter both advance types before P-2 sequence 1; then P-2 seq1 → P-7 → P-2 seq2. G-49 is fixed by PD-735/PD-742; verify carry to sequence 2.",
             "- **CONVENTION TAX-JO2026 (G-28):** annualize the monthly taxable earning lines, subtract 9,000 JOD, apply the six static progressive rates, and divide by 12. Workbook has no tax line. Accountant confirmation remains open; missing seed brackets can block P-2.",
             "- **CONVENTION HIRE-PLACEHOLDER:** 2026-01-01 for SS/advance/old recovery/leave holders; otherwise 2026-05-01. No actual hire or contract dates are present.",
             f"- **CONVENTION LEAVE-DATES:** Sick sheets have aggregate hours only. Synthetic dates stay within each scheduled day's missing-hour capacity. N07's 24 h exceed ordinary non-PH capacity by 2.5 h; the remainder is placed on {n07_ph_leave['date']} (zero-attendance scheduled PH) and flagged {sick_capacity_si}. Partial 0.5–2.5 h entries cannot be represented by whole-day P-5; if refused, replace the complete original 24 h Sick set, including its two full-day entries, with the sidecar's 3×8 h fallback. Only two zero-attendance scheduled non-client-PH dates are available; the fallback minimizes PH use, and May 1 Labour Day recognition remains pending. Client approval/balances remain unknown. Annual has no positive days.",
             f"- **Sick pay rate check:** system_by_written_rule uses the first 14-day sick tier at 100% of C÷248 per approved hour (FR-PAY-15 / BR-10a/b); paid Sick hours count in the BR-6a monthly completion under FR-FRI-12. Workbook BG is BF÷(8×A3)×C÷3, one third per recorded hour. No Maint-specific hour-unit override was found in DECISIONS; OR-MAINT-04 preserves both sources. Exact system-minus-workbook Sick differences: {sick_rate_deltas}.",
             "- **CONVENTION CLOCKS-DAY:** every person-day uses `maint-day-8h`, IN 08:00, zero break, OUT = IN + exact source duration. MP D/N is source roster information only, not a payroll input or clock selector. N13's 24 h on 2026-05-02 is one 08:00→08:00 next-day pair; BR-5 entry date is 2026-05-02, K-105 N-E.",
             "- **P-7 / allowances:** BE differences and signed BN overrides are the P-7 inputs. BB personal and BC per-grant bonus amounts use E-3 contract allowance kinds under PD-371; SALARY!BB43=100 belongs to N15 and N16/BB44 is blank. JPMC July used E-3 for general/personal and had no BC bonus. P-7 occurs after a computed P-2 sequence 1 and before P-2 sequence 2 (lesson 35).",
             "- **Rounding:** retain full Decimal precision through earning/deduction lines and net; no intermediate rounding. P-7 display amounts show six decimals, half up, while the oracle retains exact source precision. `net` is person-level under INV-12; separate bank transfer amount truncates the exact net down to 2 dp. All `system_by_written_rule.amount` values are decimal strings; zero amounts use `status: not_applicable` where no amount is due.", "",
             "## Aggregate payslip amounts (JOD)", "",
             "| Line | Workbook | System by written rule |", "|---|---:|---:|"]
    for line_id, (wb, sys) in totals.items():
        lines.append(f"| {line_id} | {text(wb)} | {text(sys)} |")
    reconciliation = payload["net_reconciliation"]
    lines.extend(["", "## Net difference bridge (system minus workbook, JOD)", "",
                  f"Workbook net **{reconciliation['workbook_net_total_jod']}**; system-by-written-rule net **{reconciliation['system_net_total_jod']}**; delta **{reconciliation['delta_system_minus_workbook_total_jod']}**. The component-line bridge ties to person-level INV-12 net within the recorded Decimal precision residual ({reconciliation['decimal_precision_residual_total_jod']} JOD). Amount strings keep full precision; line deltas below 0.000000001 JOD are treated as arithmetic noise and included in that residual. Basic includes folded rest entitlement and holiday allowance; those appear as zero separate payslip lines to avoid double counting. Tax is shown as its own deduction line.", "",
                  "| Line kind | Workbook net effect | System net effect | Delta on net | Classified reason |",
                  "|---|---:|---:|---:|---|"])
    for row in reconciliation["line_totals"]:
        delta = dec(row["delta_on_net_system_minus_workbook_jod"])
        if delta == 0:
            continue
        classification = row["classification"]
        reason_ids = classification.get("ids", [classification.get("id", "")])
        lines.append(f"| {row['line_kind']} | {row['workbook_net_effect_jod']} | {row['system_net_effect_jod']} | {row['delta_on_net_system_minus_workbook_jod']} | {classification['kind']}: {', '.join(x for x in reason_ids if x)} |")
    lines.extend(["", "Top people by absolute net delta:", "",
                  "| Alias | Workbook net | System net | Delta | Nonzero line kinds |", "|---|---:|---:|---:|---|"])
    for person in reconciliation["top_people_by_absolute_net_delta"]:
        kinds = ", ".join(f"{item['line_kind']} {item['delta_on_net_system_minus_workbook_jod']}" for item in person["line_deltas"])
        lines.append(f"| {person['alias']} | {person['workbook_net_jod']} | {person['system_net_jod']} | {person['delta_system_minus_workbook_jod']} | {kinds} |")
    lines.extend(["", "Complete per-person, per-line bridge with source dates is embedded at `expected.json.net_reconciliation.people` and copied to each `employees[].net_reconciliation`:", "",
                  "| Alias | Line kind | Delta on net | Classified reason | Dates with classification-hour differences |", "|---|---|---:|---|---|"])
    for person in reconciliation["people"]:
        for item in person["line_deltas"]:
            classification = item["classification"]
            reason_ids = classification.get("ids", [classification.get("id", "")])
            dates = ", ".join(row["date"] for row in item["classification_days"]) or "—"
            lines.append(f"| {person['alias']} | {item['line_kind']} | {item['delta_on_net_system_minus_workbook_jod']} | {classification['kind']}: {', '.join(x for x in reason_ids if x)} | {dates} |")
    lines.extend(["", "System amount null count: **0**. Person-level net is computed after all earnings/deductions for each person before bank truncation.", "",
                  "## Source differences and decisions", "",
                  f"Owner-ruling list: {len(owner_rulings)} items are in `expected.json`: OR-MAINT-01/02 for the two manual BN deductions and OR-MAINT-04 for the workbook one-third Sick formula versus the written full-pay first tier. No BB alias conflict remains: SALARY!BB43=100 is N15, and N16/BB44 is blank. The numeric oracle preserves workbook BN values with `status: client_input`; P-7 adjustments use signed-negative amounts. The three BE salary differences are positive P-7 entries with exact workbook amounts; their business reason is absent and needs client confirmation. BB personal and BC per-grant bonus values use E-3 contract allowance kinds under PD-371. JPMC July used that E-3 path for general/personal and had no BC bonus. The self-check records {len(payload['source_inconsistencies'])} SI IDs, including all 9 corpus REPORT_EXCEPTIONS and the formula, roster, Friday and Sheet1 contradictions.",
                  "No other owner ruling is needed: PD-66, PD-364, PD-386, PD-428, PD-430, PD-573, PD-734, PD-735 and PD-742 settle the reused policy decisions. May 1 PH recognition, site/client setup, hire dates, SS registration, advance balances, BE reason text, the two BN decisions, tax/accountant, synthetic Sick dates and billability are client inputs.",
                  "",
                  f"OT authorizations: {sidecar['overtime_authorization_totals']['items']} / {sidecar['overtime_authorization_totals']['hours']} h. Rest-day acceptances: {sidecar['rest_day_work_acceptance_totals']['items']} / {sidecar['rest_day_work_acceptance_totals']['hours']} h. PH acceptances: {sidecar['public_holiday_work_acceptance_totals']['items']} / {sidecar['public_holiday_work_acceptance_totals']['hours']} h.", ""])
    return "\n".join(lines)


def main() -> None:
    employees_payload = json.loads(REFERENCE.read_text(encoding="utf-8"))
    self_check = json.loads(SELF_CHECK.read_text(encoding="utf-8"))
    employees = employees_payload["employees"]
    sick_dates = synthesize_sick_dates(employees)
    sick_aliases = sorted(sick_dates)
    owner_rulings = prepare_owner_rulings(employees, self_check)
    calc_employees = [build_employee(employee, sick_dates, owner_rulings) for employee in employees]
    sidecar = build_ot_sidecar(employees, sick_dates)
    groups = schedule_groups(employees)
    config = build_config(employees)

    payload: dict[str, Any] = {
        "schema_version": 1, "client": "maint", "period": PERIOD,
        "timezone": "Asia/Amman", "currency": "JOD",
        "source_workbook": "docs/files-sent-from-them/Maint_Salary_5_2026.xlsx",
        "basis": {
            "written_rules": ["docs/requirements.md BR-1, BR-2, BR-3, BR-6a, BR-8, BR-9a, BR-9d, BR-10a, BR-10b, BR-11, BR-12, BR-13, BR-16, BR-21, BR-22",
                              "docs/PRD.md §§5.5.1–5.5.5", "docs/phases/DECISIONS.md PD-66, PD-364, PD-383, PD-386, PD-428, PD-430, PD-573, PD-734, PD-735, PD-742",
                              "qa/coverage/PROMPT.md lessons 12, 18, 19, 21, 23, 26, 28, 35, 36"],
            "workbook_reference": "qa/coverage/2026-05/maint/reference/employees.json",
            "expected_source_policy": "Cached workbook values and SALARY formulas for the workbook side; written requirements, DECISIONS and corpus unit 05-maint.py for system_by_written_rule. No API execution or payroll output is used.",
        },
        "conventions": [
            {"id": "SS-BK", "type": "CONVENTION", "rule": "Enroll exactly employees with nonzero cached SALARY BK; registered wage = BK ÷ 0.075; employee rate 7.5%; hire placeholder 2026-01-01. This equals C for all except N11=600, N29=300, N31=4000. The corpus/workbook's strict >15-day full_salary gate remains source evidence, but BR-9a covers monthly workers regardless of attendance days except a first month below 16 days; do not apply that gate uniformly."},
            {"id": "ADV-BL", "type": "CONVENTION", "rule": "Treat first exact-number voucher returned by SALARY BL as current May installment; enter before P-2 sequence 1; blank ledger remainder does not prove outstanding balance."},
            {"id": "ADV-OLD", "type": "CONVENTION", "rule": "Treat each nonzero SALARY BM `سلف قديمة` value as the May installment of a second older advance; enter as an advance, not P-7; verify sequence-2 carry under fixed G-49."},
            {"id": "TAX-JO2026", "type": "CONVENTION", "rule": "Use annual 9,000 JOD exemption and static progressive 2026 bands under G-28; accountant confirmation remains open."},
            {"id": "HIRE-PLACEHOLDER", "type": "CONVENTION", "rule": "Use 2026-01-01 for SS/advance/leave holders, otherwise 2026-05-01; dates are not workbook facts."},
            {"id": "LEAVE-DATES", "type": "CONVENTION", "rule": "Sick aggregate hours receive synthetic dates within scheduled missing-hour capacity; N07's final 2.5 h are placed on an unworked scheduled PH date due to insufficient ordinary shortfall capacity. Annual has no positive dates."},
            {"id": "CLIENT-PH-CALENDAR", "type": "CONVENTION", "rule": "Recognize May 25–30 only; May 1 is ordinary pending client confirmation. SALARY pattern cycles determine scheduled work/rest status; MP D/N/OFF is source-only, with discrepancies recorded as SIs."},
            {"id": "CLOCKS-DAY", "type": "CONVENTION", "rule": "Use maint-day-8h for every person-day: IN 08:00, zero break, OUT=IN+source hours. MP D/N is source information only, not a payroll input or clock selector."},
            {"id": "SITE-INPUT", "type": "CONVENTION", "rule": "Use p0 legal entity Tajwal, A-1 client شركة العطارات للتشغيل والصيانة (OMCO), site MHD صيانة — العطارات, and normalized department Maintenance; raw SALARY department Maintenence with trailing space remains SI evidence."},
            {"id": "P7-MANUAL", "type": "CONVENTION", "rule": "BE differences and manual BN deductions are signed P-7 adjustments with reasons and separate approval; enter after P-2 sequence 1 and before sequence 2. BB/BC are E-3 contract allowance kinds under PD-371."},
        ],
        "rounding": {"attendance": "Exact workbook decimal hours; generated punch durations use integer seconds; no per-day rounding.",
                     "payroll_lines": "Full Decimal precision with no intermediate line rounding.",
                     "net": "Person-level exact net before payment-file truncation (INV-12).",
                     "bank_transfer": "Truncate final net down to two decimal places only.",
                     "p7_display": "Display at six decimal places, nearest half up; oracle and calculations retain the exact source decimal.",
                     "money_encoding": "All amounts are decimal strings; zero system amount uses status not_applicable when the rule has no payable amount."},
        "national_public_holiday_dates": sorted(NATIONAL_PH_DATES),
        "client_public_holiday_dates": sorted(PH_DATES),
        "client_labour_day_recognition_input": "Confirm May 1 recognition; it is ordinary in the written-rule oracle unless confirmed.",
        "source_inconsistencies": self_check["source_inconsistencies"],
        "owner_ruling_needed": owner_rulings,
        "payroll_sequence": sidecar["payroll_sequence"],
        "advance_entries_to_enter": sidecar["advance_entries_to_enter"],
        "contract_allowance_entries_to_enter": sidecar["contract_allowance_entries_to_enter"],
        "contract_allowance_totals_jod": sidecar["contract_allowance_totals_jod"],
        "p7_entries_to_enter": sidecar["p7_entries_to_enter"],
        "whole_day_p5_fallbacks": sidecar["whole_day_p5_fallbacks"],
        "client_inputs_needed": [
            {"id": "CI-MAINT-ENTITY-SITE-DEPT-BILLING", "aliases": [e["alias"] for e in employees], "input": "Use p0 default legal entity Tajwal; client شركة العطارات للتشغيل والصيانة (OMCO) from A-1; site MHD صيانة — العطارات under SITE-INPUT; department Maintenance. Confirm job titles, May 1 recognition and billing scope/rates/PO. No billability evidence exists."},
            {"id": "CI-MAINT-HIRE-DATES", "aliases": [e["alias"] for e in employees], "input": "Confirm actual hire/contract dates. Placeholders follow HIRE-PLACEHOLDER and are not source facts."},
            {"id": "CI-MAINT-SS", "aliases": [e["alias"] for e in employees if money(e, "BK") > 0], "input": "Confirm SS enrollment and actual registered wage. SS-BK derives wage as BK÷7.5%; N31=4000 gives SS=300, while UI refusal above C=2000 falls back to SS=150. The corpus/workbook's strict >15-day full_salary gate is source evidence; BR-9a covers this monthly cohort regardless of attendance days except a first month below 16. Configure effective wage bounds on P-8 before the first P-2 under G-50; manual/deleted formula exceptions remain SIs."},
            {"id": "CI-MAINT-ADVANCES", "aliases": [row["alias"] for row in sidecar["advances_to_enter"]], "input": "Confirm voucher balance, employee keys, due date, current vs older advance, installments and blank remainder cells. ADV-BL and ADV-OLD are workbook-based May conventions. Enter advances before P-2 seq1; execute P-2 seq1 → P-7 → P-2 seq2, then verify each advance carries exactly once under fixed G-49 / PD-735 / PD-742."},
            {"id": "CI-MAINT-MANUAL-AMOUNTS", "aliases": sorted({entry["alias"] for entry in sidecar["p7_entries_to_enter"]} | {e["alias"] for e in employees if money(e, "BB") or money(e, "BC")}), "input": "Enter BE and BN P-7 lines after P-2 seq1; confirm business reason for BE and use OR-MAINT-01/02 for BN. Enter SALARY!BB43=100 for N15 as E-3 personal allowance; N16/SALARY!BB44 is blank. Enter BC per-grant bonuses as E-3 contract allowance kinds, not P-7."},
            {"id": "CI-MAINT-SICK-RATE-AND-UNITS", "aliases": [item["alias"] for item in owner_rulings[-1]["per_person_amounts_jod"]], "input": "Resolve OR-MAINT-04: confirm whether Maint uses the workbook's one-third formula or the written first-tier 100% sick rate, and whether the source totals are 8-hour quantities or legacy 24-hour day units. The expected JSON carries both JOD amounts per person."},
            {"id": "CI-MAINT-SICK-DATES", "aliases": sick_aliases, "input": "Approve or replace synthetic Sick dates; source has aggregate Sick hours only and no dates/opening balance."},
            {"id": "CI-MAINT-TAX", "aliases": [e["alias"] for e in employees], "input": "Accountant to confirm TAX-JO2026 bands and 9,000 JOD exemption (G-28). P-2 may block if tax rule is active without bracket seed data."},
        ],
        "person_level_invariant": {"id": "INV-12", "scope": "person", "rule": "Compute one person-level net from all earning and deduction lines before payment-file rounding."},
        "null_system_amount_count": 0,
        "employees": calc_employees,
    }
    null_amounts = [f"{employee['alias']}:{line}" for employee in calc_employees
                    for line, sides in employee["payslip_lines"].items()
                    if sides["system_by_written_rule"].get("amount") is None]
    payload["null_system_amount_count"] = len(null_amounts)
    if null_amounts:
        raise ValueError(f"Null system amounts found: {null_amounts[:10]}")
    payload["net_reconciliation"] = build_net_reconciliation(
        calc_employees, payload["source_inconsistencies"])
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text(json.dumps(payload, ensure_ascii=False, indent=2, allow_nan=False) + "\n", encoding="utf-8")

    sidecar_path = PUNCHES_DIR / "ot-and-acceptances.json"
    sidecar_path.parent.mkdir(parents=True, exist_ok=True)
    sidecar_path.write_text(json.dumps(sidecar, ensure_ascii=False, indent=2, allow_nan=False) + "\n", encoding="utf-8")
    CONFIG_PATH.write_text(json.dumps(config, ensure_ascii=False, indent=2, allow_nan=False) + "\n", encoding="utf-8")
    (ROOT / "qa/coverage/2026-05/maint/reference/setup-inputs.md").write_text(
        setup_inputs_md(employees, sick_dates, groups), encoding="utf-8")
    (ROOT / "qa/coverage/2026-05/maint/reference/cases.md").write_text(
        cases_md(employees, sidecar, self_check), encoding="utf-8")
    (PUNCHES_DIR / "README.md").write_text(
        punches_readme(employees, groups, config, sidecar, self_check), encoding="utf-8")
    OUTPUT.with_name("README.md").write_text(calc_readme(payload, sidecar, owner_rulings), encoding="utf-8")
    print(f"OK: {len(calc_employees)} people; {sum(len(e['days']) for e in calc_employees)} person-days; {payload['null_system_amount_count']} null system amounts; {len(owner_rulings)} owner-ruling/client-input items; {len(sidecar['overtime_authorizations'])} OT authorizations")


if __name__ == "__main__":
    main()
