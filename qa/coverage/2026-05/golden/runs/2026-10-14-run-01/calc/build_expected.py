#!/usr/bin/env python3
"""Build Golden May's independent expected payroll and UI authorization lists."""
from __future__ import annotations

import json
from datetime import date
from decimal import Decimal, ROUND_DOWN
from pathlib import Path
from typing import Any


ROOT = Path(__file__).resolve().parents[7]
REFERENCE = ROOT / "qa/coverage/2026-05/golden/reference/employees.json"
OUTPUT = Path(__file__).resolve().parent / "expected.json"
PUNCHES_OUTPUT = ROOT / "qa/coverage/2026-05/golden/punches/ot-and-acceptances.json"
PERIOD = "2026-05"
ZERO = Decimal(0)
CENT = Decimal("0.01")
HOUR_TOLERANCE = Decimal("0.000001")
NATIONAL_PH_DATES = {f"2026-05-{day:02d}" for day in range(25, 31)}
G64_K_PH_DATES = {"2026-05-25", "2026-05-26", "2026-05-28", "2026-05-30"}
EID_DOUBLE_DIP_SI = {
    "D01": ["SI-029", "SI-030", "SI-031"],
    "D02": ["SI-029", "SI-032", "SI-033"],
    "D03": ["SI-029", "SI-035", "SI-036"],
    "D06": ["SI-029", "SI-038", "SI-039"],
    "D07": ["SI-029", "SI-040", "SI-041"],
    "D08": ["SI-029", "SI-042", "SI-043"],
    "D09": ["SI-029", "SI-044", "SI-045"],
    "D10": ["SI-029", "SI-046", "SI-047"],
}
SS_ENROLLED = {f"D{number:02d}" for number in range(1, 11)}
SS_THRESHOLDS = {"D03": 12, "D04": 8, "D05": 8, "D10": 8}
ANNUAL_TAX_EXEMPTION = Decimal("9000")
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


def text(value: Decimal | None) -> str | None:
    return None if value is None else format(value, "f")


def val(record: Any) -> Any:
    return record.get("value") if isinstance(record, dict) else record


def source_ref(record: Any) -> str | None:
    if not isinstance(record, dict):
        return None
    source = record.get("source")
    if not isinstance(source, dict):
        return None
    sheet, cell = source.get("sheet"), source.get("cell")
    return f"{sheet}!{cell}" if sheet and cell else None


def sal(employee: dict[str, Any], column: str) -> dict[str, Any] | None:
    record = employee.get("salary_columns", {}).get(column)
    return record if isinstance(record, dict) else None


def money(employee: dict[str, Any], column: str) -> Decimal:
    return dec(val(sal(employee, column)))


def col_sources(employee: dict[str, Any], *columns: str) -> list[str]:
    return [ref for col in columns if (ref := source_ref(sal(employee, col)))]


def day_hours(day: dict[str, Any], field: str) -> Decimal:
    return dec(val(day.get(field)))


def system_roster_hours(employee: dict[str, Any], day: dict[str, Any]) -> Decimal:
    """Apply the hand-ruled M calendar while preserving workbook roster cells."""
    if val(employee["attendance_type"]) == "شهري" and val(employee["pattern_code"]) == "M":
        # CONVENTION GOLDEN-M-PATTERN: six pattern workdays, then Friday rest.
        return ZERO if date.fromisoformat(day["date"]).weekday() == 4 else Decimal(8)
    return day_hours(day, "roster_hours")


def classes_record(day: dict[str, Any]) -> dict[str, Decimal]:
    fields = day["classified_hours"]
    return {
        "basic": dec(val(fields.get("basic"))),
        "overtime": dec(val(fields.get("overtime"))),
        "rest_day_work": dec(val(fields.get("rest_day"))),
        "public_holiday_work": dec(val(fields.get("public_holiday"))),
    }


def hours_map(values: dict[str, Decimal]) -> dict[str, str]:
    return {key: text(value) or "0" for key, value in values.items()}


def leave_dates(employee: dict[str, Any], section: str) -> list[dict[str, Any]]:
    value = employee.get(section) or {}
    return [row for row in value.get("leave_dates", []) if dec(row.get("hours")) > 0]


def leave_hours_by_date(employee: dict[str, Any]) -> dict[str, Decimal]:
    result: dict[str, Decimal] = {}
    for section in ("annual_leave", "sick_leave"):
        for row in leave_dates(employee, section):
            result[row["date"]] = result.get(row["date"], ZERO) + dec(row["hours"])
    return result


def source_day_list(day: dict[str, Any]) -> list[str]:
    references = [
        source_ref(day.get("salary_grid_hours")),
        source_ref(day.get("roster_code")),
    ]
    references.extend(source_ref(item) for item in day.get("classified_hours", {}).values())
    return [reference for reference in references if reference]


def classify_system(employee: dict[str, Any], day: dict[str, Any]) -> tuple[str, dict[str, Decimal], str | None]:
    actual = day_hours(day, "salary_grid_hours")
    scheduled = system_roster_hours(employee, day)
    base_code = str(val(day.get("roster_code")) or "").strip()
    if val(employee["attendance_type"]) == "شهري" and val(employee["pattern_code"]) == "M":
        base_code = "M-work" if scheduled > 0 else "M-rest"
    is_daily = val(employee["attendance_type"]) == "يوميات"
    is_ph_workday = bool(scheduled > 0 and day["date"] in NATIONAL_PH_DATES and not is_daily)
    classes = {"basic": ZERO, "overtime": ZERO, "rest_day_work": ZERO, "public_holiday_work": ZERO}
    if is_ph_workday:
        classes["public_holiday_work"] = actual
        state = "public_holiday_unworked" if actual == 0 else "public_holiday_work"
        code = "PH"
    elif scheduled > 0:
        classes["basic"] = min(actual, scheduled)
        classes["overtime"] = max(actual - scheduled, ZERO)
        state = "rostered_workday_no_attendance" if actual == 0 else (
            "basic_and_overtime" if classes["overtime"] > 0 else "basic_work"
        )
        code = base_code or None
    elif actual > 0:
        classes["rest_day_work"] = actual
        state = "off_pattern_work"
        code = base_code or None
    else:
        state = "rest_day"
        code = base_code or None
    return state, classes, code


def tax_from_monthly_base(monthly_base: Decimal) -> Decimal:
    taxable = max(monthly_base * Decimal(12) - ANNUAL_TAX_EXEMPTION, ZERO)
    total = ZERO
    for lower, upper, rate in TAX_BRACKETS:
        if taxable <= lower:
            break
        band = taxable - lower if upper is None else min(taxable, upper) - lower
        if band > 0:
            total += band * rate
        if upper is None or taxable <= upper:
            break
    return total / Decimal(12)


def amount_line(
    amount: Decimal,
    status: str,
    sources: list[str],
    basis: str,
    quantity_hours: Decimal | None = None,
    **extra: Any,
) -> dict[str, Any]:
    result: dict[str, Any] = {
        "amount": text(amount),
        "status": status,
        "sources": sources,
        "basis": basis,
    }
    if quantity_hours is not None:
        result["quantity_hours"] = text(quantity_hours)
    result.update(extra)
    return result


def pair(
    workbook_amount: Decimal,
    system_amount: Decimal,
    workbook_sources: list[str],
    system_sources: list[str],
    workbook_basis: str,
    system_basis: str,
    system_status: str = "derived",
    workbook_quantity: Decimal | None = None,
    system_quantity: Decimal | None = None,
    workbook_extra: dict[str, Any] | None = None,
    system_extra: dict[str, Any] | None = None,
) -> dict[str, Any]:
    wb = amount_line(workbook_amount, "reference", workbook_sources, workbook_basis, workbook_quantity)
    sys = amount_line(system_amount, system_status, system_sources, system_basis, system_quantity)
    if workbook_extra:
        wb.update(workbook_extra)
    if system_extra:
        sys.update(system_extra)
    return {"workbook": wb, "system_by_written_rule": sys}


def build_person(employee: dict[str, Any]) -> tuple[dict[str, Any], dict[str, Any]]:
    alias = employee["alias"]
    attendance = val(employee["attendance_type"])
    pattern = val(employee["pattern_code"])
    base = money(employee, "C")
    is_monthly = attendance == "شهري"
    is_shift = attendance == "شفتات"
    is_daily = attendance == "يوميات"
    nominal_per_day = {"M": Decimal(8), "S1": Decimal(16), "S2": Decimal(16), "K": Decimal(12)}[pattern]
    source_required = dec(val(sal(employee, "AL")))
    leave_by_date = leave_hours_by_date(employee)
    annual_rows = leave_dates(employee, "annual_leave")
    sick_rows = leave_dates(employee, "sick_leave")
    annual_hours = sum((dec(row["hours"]) for row in annual_rows), ZERO)
    sick_hours = sum((dec(row["hours"]) for row in sick_rows), ZERO)
    annual_summary = (employee.get("annual_leave") or {}).get("summary_columns") or {}
    sick_summary = (employee.get("sick_leave") or {}).get("summary_columns") or {}
    annual_opening_hours = dec(val(annual_summary.get("AI")))
    annual_closing_hours = dec(val(annual_summary.get("AJ")))
    sick_opening_hours = dec(val(sick_summary.get("AI")))
    sick_closing_hours = dec(val(sick_summary.get("AJ")))

    required_system = sum(
        (system_roster_hours(employee, day) for day in employee["days"]
         if system_roster_hours(employee, day) > 0 and not (
             attendance != "يوميات" and day["date"] in NATIONAL_PH_DATES
         )),
        ZERO,
    )
    source_roster_hours = sum((day_hours(day, "roster_hours") for day in employee["days"]), ZERO)
    system_roster_total = sum((system_roster_hours(employee, day) for day in employee["days"]), ZERO)
    pattern_work_dates = [
        day for day in employee["days"]
        if system_roster_hours(employee, day) > 0
        and not (attendance != "يوميات" and day["date"] in NATIONAL_PH_DATES)
    ]

    daily_rows: list[dict[str, Any]] = []
    totals = {key: ZERO for key in ("basic", "overtime", "rest_day_work", "public_holiday_work")}
    covered_pattern_dates: set[str] = set()
    off_pattern: list[dict[str, Any]] = []
    shortfalls: list[dict[str, Any]] = []
    for day in employee["days"]:
        actual = day_hours(day, "salary_grid_hours")
        source_roster = day_hours(day, "roster_hours")
        roster = system_roster_hours(employee, day)
        workbook_classes = classes_record(day)
        workbook_state = (
            "public_holiday_work" if workbook_classes["public_holiday_work"] > 0 else
            "public_holiday_unworked" if val(day["roster_code"]) == "PH" and actual == 0 else
            "rostered_workday_no_attendance" if actual == 0 and source_roster > 0 else
            "rest_day" if actual == 0 else
            "off_pattern_work" if workbook_classes["rest_day_work"] > 0 else
            "basic_and_overtime" if workbook_classes["overtime"] > 0 else
            "basic_work"
        )
        system_state, system_classes, system_code = classify_system(employee, day)
        for key in totals:
            totals[key] += system_classes[key]
        leave_here = leave_by_date.get(day["date"], ZERO)
        system_roster_shortfall = max(roster - actual, ZERO) if roster > 0 and system_code != "PH" else ZERO
        covered = bool(
            (roster > 0 and system_code == "PH" and actual > 0)
            or (roster > 0 and system_code != "PH" and (system_classes["basic"] > 0 or leave_here > 0))
        )
        if covered:
            covered_pattern_dates.add(day["date"])
        if roster == 0 and actual > 0:
            off_pattern.append({
                "date": day["date"],
                "hours": text(actual),
                "expected_classification": "rest_day_work",
                "source_cell": source_ref(day.get("salary_grid_hours")),
            })
        if system_roster_shortfall > 0:
            shortfalls.append({
                "date": day["date"],
                "rostered_hours": text(roster),
                "actual_hours": text(actual),
                "raw_shortfall_hours": text(system_roster_shortfall),
                "leave_hours": text(leave_here),
                "uncovered_absence_hours": text(max(system_roster_shortfall - leave_here, ZERO)),
                "leave_covered": leave_here >= system_roster_shortfall,
                "source_cell": source_ref(day.get("salary_grid_hours")),
            })
        workbook_total = sum(workbook_classes.values(), ZERO)
        system_total = sum(system_classes.values(), ZERO)
        daily_rows.append({
            "date": day["date"],
            "actual_hours": text(actual),
            "actual_source": source_ref(day.get("salary_grid_hours")),
            "workbook": {
                "state": workbook_state,
                "roster_code": val(day.get("roster_code")),
                "roster_hours": text(source_roster),
                "classes": hours_map(workbook_classes),
                "continuity_hours": text(workbook_total),
                "continuity_delta_hours": text(workbook_total - actual),
                "continuity_within_0_000001h": abs(workbook_total - actual) <= HOUR_TOLERANCE,
                "sources": source_day_list(day),
            },
            "system_by_written_rule": {
                "state": system_state,
                "roster_code": system_code,
                "roster_hours": text(roster),
                "workbook_source_roster_hours": text(source_roster),
                "roster_source_code": val(day.get("roster_code")),
                "public_holiday": day["date"] in NATIONAL_PH_DATES,
                "classes": hours_map(system_classes),
                "continuity_hours": text(system_total),
                "continuity_delta_hours": text(system_total - actual),
                "continuity_within_0_000001h": abs(system_total - actual) <= HOUR_TOLERANCE,
                "rostered_shortfall_hours": text(system_roster_shortfall),
                "leave_hours": text(leave_here),
                "counts_toward_monthly_rest_completion": covered,
                "basis": "BR-1 classification; national PH converts a rostered work day to PH, while a pattern rest day stays rest (PD-66). Daily-wage K is not marked PH.",
                "sources": [source_ref(day.get("salary_grid_hours")), source_ref(day.get("roster_code"))],
            },
        })

    basic_hours = totals["basic"]
    overtime_hours = totals["overtime"]
    rest_work_hours = totals["rest_day_work"]
    ph_work_hours = totals["public_holiday_work"]
    if is_monthly:
        pattern_days = len(pattern_work_dates)
        worked = len(covered_pattern_dates)
        completion_ratio = min(Decimal(worked) / Decimal(pattern_days or 1), Decimal(1))
        gap_hours = max(Decimal(8 * 31) - system_roster_total, ZERO)
        rest_entitlement = gap_hours * completion_ratio
        before_pattern_days = [day for day in employee["days"]
                               if day["date"] < min(NATIONAL_PH_DATES) and system_roster_hours(employee, day) > 0]
        after_pattern_days = [day for day in employee["days"]
                              if day["date"] > max(NATIONAL_PH_DATES) and system_roster_hours(employee, day) > 0]
        attended_before = not before_pattern_days or any(day_hours(day, "salary_grid_hours") > 0 for day in before_pattern_days)
        attended_after = not after_pattern_days or any(day_hours(day, "salary_grid_hours") > 0 for day in after_pattern_days)
        paid_leave_before = not before_pattern_days or any(leave_by_date.get(day["date"], ZERO) > 0 for day in before_pattern_days)
        paid_leave_after = not after_pattern_days or any(leave_by_date.get(day["date"], ZERO) > 0 for day in after_pattern_days)
        continuity_before = attended_before or paid_leave_before
        continuity_after = attended_after or paid_leave_after
        attended_in_holiday = sum(1 for day in employee["days"]
                                  if day["date"] in NATIONAL_PH_DATES and day_hours(day, "salary_grid_hours") > 0)
        holiday_conditions = continuity_before and continuity_after and attended_in_holiday >= 0
        holiday_denial_reason = None if holiday_conditions else (
            "no_attendance_or_paid_leave_before_block" if not continuity_before else
            "no_attendance_or_paid_leave_after_block" if not continuity_after else
            "below_denial_cutoff"
        )
        holiday_allowance_hours = sum(
            (system_roster_hours(employee, day) for day in employee["days"]
             if day["date"] in NATIONAL_PH_DATES and system_roster_hours(employee, day) > 0),
            ZERO,
        ) if holiday_conditions else ZERO
        basic_hourly = base / Decimal(248)
        system_basic = (basic_hours + rest_entitlement + holiday_allowance_hours) * basic_hourly
        system_ot = overtime_hours * basic_hourly * Decimal("1.25")
        system_rest = rest_work_hours * basic_hourly * Decimal("1.5")
        system_ph = ph_work_hours * basic_hourly * Decimal("1.5")
        rest_basis = f"BR-6a monthly: max(0, 248 − PH-inclusive roster {text(system_roster_total)}) × covered available pattern days {worked}/{pattern_days}; worked PH dates count in numerator but not denominator (PD-386), approved annual/sick leave count (FR-FRI-12)."
        basic_basis = f"One folded monthly Basic line (PD-364): ({text(basic_hours)} basic + {text(rest_entitlement)} paid-rest + {text(holiday_allowance_hours)} recognized PH roster hours) × C {text(base)} ÷ 248."
        holiday_basis = "PD-573/PRD §5.5.3: sum each recognized PH work day's own pattern hours if FR-FRI-7 continuity and denial_cutoff=0 pass; M has five 8 h PH pattern days."
        premium_rate = basic_hourly
        ot_basis = "Overtime hours × C÷248 × 1.25 (BR-3)."
        rest_basis = "Rest-day work hours × C÷248 × 1.5 (BR-2)."
        ph_basis = "Recognized PH work hours × C÷248 × 1.5 (BR-2/PD-573)."
        pay_model = "monthly"
    elif is_shift:
        rest_entitlement = ZERO
        holiday_allowance_hours = ZERO
        completion_ratio = ZERO
        pattern_days = len(pattern_work_dates)
        worked = len(covered_pattern_dates)
        basic_hourly = base / required_system if required_system else ZERO
        system_basic = basic_hours * basic_hourly
        system_ot = overtime_hours * basic_hourly * Decimal("1.25")
        system_rest = rest_work_hours * basic_hourly * Decimal("1.25")
        system_ph = ph_work_hours * basic_hourly * Decimal("1.5")
        basic_basis = f"{text(basic_hours)} basic hours × salary {text(base)} ÷ PH-exclusive required hours {text(required_system)} (BR-3)."
        rest_basis = "Shifts receive no weekly paid-rest entitlement (BR-6); zero quantity."
        holiday_basis = "Shifts are not entitled to unworked-PH allowance (PRD §5.4.2); PH work is separately priced."
        premium_rate = basic_hourly
        ot_basis = f"{text(overtime_hours)} OT hours × salary ÷ PH-exclusive required hours {text(required_system)} × 1.25 (BR-3)."
        rest_basis = f"{text(rest_work_hours)} off-pattern hours × salary ÷ required hours {text(required_system)} × 1.25 (PD-428)."
        ph_basis = f"{text(ph_work_hours)} PH hours × salary ÷ required hours {text(required_system)} × 1.5 (BR-2)."
        pay_model = "shifts"
    else:
        rest_entitlement = ZERO
        holiday_allowance_hours = ZERO
        completion_ratio = ZERO
        pattern_days = len(pattern_work_dates)
        worked = len(covered_pattern_dates)
        basic_hourly = base / Decimal(27 * 12)
        system_basic = basic_hours / Decimal(12) * (base / Decimal(27))
        system_ot = overtime_hours * (Decimal(290) / Decimal(248)) * Decimal("1.25")
        system_rest = rest_work_hours * basic_hourly
        system_ph = ZERO
        basic_basis = f"{text(basic_hours)} basic hours ÷ 12 × salary {text(base)} ÷ 27 (Golden K daily_wage)."
        rest_basis = f"{text(rest_work_hours)} rest hours × personal basic rate C÷27÷12 = {text(basic_hourly)} JOD/h (PD-438)."
        holiday_basis = "K is a daily-wage pattern and remains outside PH marking and unworked-PH allowance (BR-2)."
        premium_rate = basic_hourly
        ot_basis = f"{text(overtime_hours)} OT hours × 290 ÷ 248 × 1.25 (Golden site rule, PRD §4.6)."
        ph_basis = "Zero: daily-wage patterns are not marked PH under BR-2."
        pay_model = "daily_wage"

    annual_pay = annual_hours * basic_hourly
    sick_pay = sick_hours * basic_hourly
    positive_basic_days = sum(1 for day in daily_rows if dec(day["system_by_written_rule"]["classes"]["basic"]) > 0)
    allowance_input = money(employee, "D")
    pattern_days_for_allowance = sum(1 for day in employee["days"] if day_hours(day, "roster_hours") > 0)
    general_allowance = allowance_input * Decimal(positive_basic_days) / Decimal(pattern_days_for_allowance or 1)
    personal_allowance = money(employee, "BB")
    total_allowances = general_allowance + personal_allowance
    signed_difference = money(employee, "BD")
    manual_earning_override = money(employee, "BI") if not sal(employee, "BI").get("formula") else ZERO
    manual_deduction = money(employee, "BM") if not sal(employee, "BM").get("formula") else ZERO

    system_gross = system_basic + system_ot + system_rest + system_ph + annual_pay + sick_pay + total_allowances + signed_difference + manual_earning_override
    # The repo table lists taxable earning kinds. Negative signed differences are excluded;
    # the workbook contains no negative difference in this unit.
    taxable_base = system_basic + system_ot + system_rest + system_ph + annual_pay + sick_pay + total_allowances + max(signed_difference, ZERO) + manual_earning_override
    tax = tax_from_monthly_base(taxable_base)
    enrolled = alias in SS_ENROLLED
    ss = base * Decimal("0.075") if enrolled else ZERO
    ss_client_confirmation = alias in {"D11", "D12"}  # 28 daily-wage days, but SALARY BJ is a deleted formula.
    has_opening_leave_balance = annual_opening_hours > 0 or sick_opening_hours > 0
    hire_placeholder = "2026-01-01" if enrolled or has_opening_leave_balance or money(employee, "BK") > 0 or money(employee, "BL") > 0 else "2026-05-01"
    current_advance = money(employee, "BK")
    old_advance = money(employee, "BL")
    other_deductions = manual_deduction + money(employee, "BM") if sal(employee, "BM").get("formula") else manual_deduction
    system_net = system_gross - ss - current_advance - old_advance - other_deductions - tax

    workbook_basic = money(employee, "AV")
    workbook_ot = money(employee, "AW")
    workbook_ph = money(employee, "AX")
    workbook_rest = money(employee, "AY")
    workbook_allowances = money(employee, "BC")
    workbook_salary_difference = money(employee, "BD")
    workbook_sick_pay = money(employee, "BF")
    workbook_annual_pay = money(employee, "BH")
    workbook_gross = money(employee, "BI")
    workbook_ss = money(employee, "BJ")
    workbook_advance = money(employee, "BK") + money(employee, "BL")
    workbook_deductions = money(employee, "BM")
    workbook_net = money(employee, "BO")
    friday = employee.get("friday_sheet") or {}
    friday_slots = dec(val(friday.get("slots_total")))
    workbook_eid_hours = dec(val(friday.get("eid_allowance_hours")))
    friday_f5_record = (friday.get("weekly_slots") or {}).get("F5")
    friday_f5_source = source_ref(friday_f5_record)
    workbook_eid_embedded_amount = workbook_eid_hours * (base / Decimal(248)) if is_monthly else ZERO
    eid_source_inconsistencies = EID_DOUBLE_DIP_SI.get(alias, []) if workbook_eid_hours == Decimal(48) else []

    line_sources = {
        "basic": col_sources(employee, "AV", "AM", "AP"),
        "rest_entitlement": [source_ref(friday.get("slots_total"))] if source_ref(friday.get("slots_total")) else [],
        "overtime": col_sources(employee, "AW", "AN"),
        "rest_day_work": col_sources(employee, "AY", "AQ"),
        "public_holiday_work": col_sources(employee, "AX", "AO"),
        "holiday_allowance": [ref for ref in (source_ref(friday.get("eid_allowance_hours")), friday_f5_source) if ref],
        "allowances": col_sources(employee, "BA", "BB", "BC", "D"),
        "sick_leave_pay": col_sources(employee, "BE", "BF"),
        "annual_leave_pay": col_sources(employee, "BG", "BH"),
        "salary_difference": col_sources(employee, "BD"),
        "manual_earning_override": col_sources(employee, "BI"),
        "advance_recovery": col_sources(employee, "BK", "BL"),
        "other_deductions": col_sources(employee, "BM"),
        "social_security": col_sources(employee, "BJ"),
        "income_tax": ["CONVENTION TAX-JO2026 / G-28"],
        "gross": col_sources(employee, "BI"),
        "net": col_sources(employee, "BO"),
    }
    system_sources = {
        "basic": ["docs/requirements.md BR-1, BR-3, BR-4, BR-6a", "docs/PRD.md §§5.5.1–5.5.3", "docs/phases/DECISIONS.md PD-364"],
        "rest_entitlement": ["docs/requirements.md BR-6a", "docs/phases/DECISIONS.md PD-364"],
        "overtime": ["docs/requirements.md BR-2, BR-3, BR-21", "tools/corpus/units/05-golden.py"],
        "rest_day_work": ["docs/requirements.md BR-2, BR-3", "docs/phases/DECISIONS.md PD-428, PD-438"],
        "public_holiday_work": ["docs/requirements.md BR-2", "docs/phases/DECISIONS.md PD-573"],
        "holiday_allowance": ["docs/requirements.md BR-8, BR-22, FR-FRI-7, FR-FRI-12", "docs/PRD.md §5.5.3", "docs/phases/DECISIONS.md PD-66, PD-386, PD-387, PD-573"],
        "allowances": ["docs/requirements.md BR-11", "docs/PRD.md §5.5.5"],
        "sick_leave_pay": ["docs/requirements.md BR-10, BR-10a, BR-10b", "SICK daily grid"],
        "annual_leave_pay": ["docs/requirements.md BR-10, BR-10a, BR-10b", "Annual daily grid"],
        "salary_difference": ["docs/requirements.md FR-PAY-8", "docs/phases/DECISIONS.md PD-430"],
        "manual_earning_override": ["docs/phases/DECISIONS.md PD-430", "SALARY!BI40"],
        "advance_recovery": ["docs/requirements.md BR-12", "سلف ledger; SALARY!BK:BL"],
        "other_deductions": ["docs/requirements.md BR-16", "docs/phases/DECISIONS.md PD-430", "SALARY!BM30"],
        "social_security": ["docs/requirements.md BR-9a, BR-9c, BR-9d", "CONVENTION SS-BK"],
        "income_tax": ["qa/coverage/GAPS.md G-28", "CONVENTION TAX-JO2026", "api/db/seed/p5/tax-brackets.ts:29-65 static table data"],
        "gross": ["docs/requirements.md BR-1, BR-2, BR-10, BR-11", "docs/phases/DECISIONS.md PD-430"],
        "net": ["docs/requirements.md BR-9a, BR-12, BR-13", "INV-12 person-level"],
    }

    lines = {
        "basic": pair(workbook_basic, system_basic, line_sources["basic"], system_sources["basic"],
                       "SALARY!AV is the workbook's single Basic amount; M includes Friday!AU (weekly slots plus the Eid block).",
                       basic_basis, "derived" if system_basic != 0 else "not_applicable", basic_hours, basic_hours,
                       system_extra={"folded_components": ["rest_entitlement", "holiday_allowance"],
                                     "rest_entitlement_hours": text(rest_entitlement),
                                     "holiday_allowance_hours": text(holiday_allowance_hours),
                                     "hourly_rate": text(basic_hourly)}),
        "rest_entitlement": pair(ZERO, ZERO, line_sources["rest_entitlement"], system_sources["rest_entitlement"],
                                  "The Friday weekly-slot hours are embedded in SALARY!AV via SALARY!AP; PD-364 keeps a zero-amount component line.",
                                  rest_basis if is_monthly else "Zero by BR-6; shifts and daily-wage have no paid-rest entitlement.",
                                  "not_applicable",
                                  friday_slots, rest_entitlement,
                                  workbook_extra={"embedded_in_basic": True},
                                  system_extra={"embedded_in_basic": True, "gap_hours": text(max(Decimal(8 * 31) - system_roster_total, ZERO)) if is_monthly else "0",
                                                "completion_ratio": text(completion_ratio), "worked_days": worked,
                                                "pattern_days": pattern_days}),
        "overtime": pair(workbook_ot, system_ot, line_sources["overtime"], system_sources["overtime"],
                          "SALARY!AW; monthly/shift premiums use C÷248; K uses 290÷248×1.25.", ot_basis,
                          "derived" if system_ot > 0 else "not_applicable", dec(val(sal(employee, "AN"))), overtime_hours,
                          workbook_extra={"deleted_formula_or_manual_value": sal(employee, "AW").get("formula") is None and sal(employee, "AW").get("value") is None}),
        "rest_day_work": pair(workbook_rest, system_rest, line_sources["rest_day_work"], system_sources["rest_day_work"],
                               "SALARY!AY; monthly ×1.5, shifts ×1.25; K workbook pays a flat 1 JOD/hour.", rest_basis,
                               "derived" if system_rest > 0 else "not_applicable", dec(val(sal(employee, "AQ"))), rest_work_hours,
                               workbook_extra={"accepted_difference": "PD-438"} if is_daily and workbook_rest != system_rest else None),
        "public_holiday_work": pair(workbook_ph, system_ph, line_sources["public_holiday_work"], system_sources["public_holiday_work"],
                                     "SALARY!AX is zero because the workbook has no PH pattern markers.", ph_basis,
                                     "derived" if system_ph > 0 else "not_applicable", dec(val(sal(employee, "AO"))), ph_work_hours,
                                     workbook_extra={"workbook_has_no_ph_markers": True}),
        "holiday_allowance": pair(ZERO, ZERO, line_sources["holiday_allowance"], system_sources["holiday_allowance"],
                                   "Zero-amount component is folded into Basic; Friday!AV records the manual Eid hours and Friday!AT the weekly slots.",
                                   holiday_basis, "not_applicable", workbook_eid_hours, holiday_allowance_hours,
                                   workbook_extra={"embedded_in_basic": True, "embedded_eid_amount": text(workbook_eid_embedded_amount),
                                                  "friday_29_f5_hours": text(dec(val(friday_f5_record))),
                                                  **({"source_inconsistency_ids": eid_source_inconsistencies,
                                                      "source_difference_classification": "source_inconsistency",
                                                      "source_difference_basis": "Workbook Eid block is 48 h including Friday 29; system M allowance is 40 h on five PH workdays. FR-FRI-8 removes Friday 29 from the PH allowance/rest double dip."} if eid_source_inconsistencies else {})},
                                   system_extra={"embedded_in_basic": True, "entitled": bool(is_monthly and holiday_allowance_hours > 0),
                                                 "denial_cutoff": 0 if is_monthly else None,
                                                 **({"source_inconsistency_ids": eid_source_inconsistencies,
                                                     "source_difference_classification": "source_inconsistency"} if eid_source_inconsistencies else {}),
                                                 "continuity": ({"attended_before": attended_before,
                                                                 "attended_after": attended_after,
                                                                 "paid_leave_before": paid_leave_before,
                                                                 "paid_leave_after": paid_leave_after,
                                                                 "continuity_before_satisfied": continuity_before,
                                                                 "continuity_after_satisfied": continuity_after,
                                                                 "attended_in_ph_block_days": attended_in_holiday,
                                                                 "approved_annual_or_sick_leave_on_boundary_counts_as_continuity": True,
                                                                 "boundary_leave_note": "Approved annual/sick leave on an employed pattern-work boundary date satisfies continuity with 0 worked hours; FR-FRI-12 counts paid leave toward BR-6a completion as well.",
                                                                 "decision": "granted" if holiday_conditions else "denied",
                                                                 "denial_reason": holiday_denial_reason} if is_monthly else None),
                                                 "national_ph_dates": sorted(NATIONAL_PH_DATES)}),
        "allowances": pair(workbook_allowances, total_allowances, line_sources["allowances"], system_sources["allowances"],
                           "SALARY!BA:BC; general D, prorated BA, and personal BB are blank/zero for all 14 people.",
                           f"General D allowance × positive-basic days ÷ pattern workdays ({positive_basic_days}/{pattern_days_for_allowance}) + personal BB.",
                           "derived" if total_allowances > 0 else "not_applicable",
                           system_extra={"general": text(general_allowance), "personal": text(personal_allowance),
                                         "source_general_input": text(allowance_input)}),
        "sick_leave_pay": pair(workbook_sick_pay, sick_pay, line_sources["sick_leave_pay"], system_sources["sick_leave_pay"],
                               "SALARY!BF = C÷248×SICK hours; the dated May entries are taken from SICK!C:AG.",
                               f"{text(sick_hours)} dated sick hours × employee basic hourly rate {text(basic_hourly)}; full first sick tier.",
                               "derived" if sick_hours > 0 else "not_applicable", sick_hours, sick_hours,
                               system_extra={"dates": sick_rows, "tier_pct": "1" if sick_hours > 0 else "0"}),
        "annual_leave_pay": pair(workbook_annual_pay, annual_pay, line_sources["annual_leave_pay"], system_sources["annual_leave_pay"],
                                 "SALARY!BH = C÷248×Annual hours; dated May entries are taken from Annual!C:AG.",
                                 f"{text(annual_hours)} dated annual leave hours × employee basic hourly rate {text(basic_hourly)}.",
                                 "derived" if annual_hours > 0 else "not_applicable", annual_hours, annual_hours,
                                 system_extra={"dates": annual_rows}),
        "salary_difference": pair(workbook_salary_difference, signed_difference, line_sources["salary_difference"], system_sources["salary_difference"],
                                  "Signed source amount in SALARY!BD; PD-430 makes a manual amount an explicit override when reasoned.",
                                  "Preserve the signed workbook amount as a reasoned manual difference override under PD-430.",
                                  "convention" if signed_difference != 0 else "not_applicable",
                                  system_extra={"client_input_required": signed_difference != 0, "override_reason_missing": signed_difference != 0}),
        "manual_earning_override": pair(manual_earning_override, manual_earning_override, line_sources["manual_earning_override"], system_sources["manual_earning_override"],
                                        "SALARY!BI40=274.78 is a manual gross value with no surviving formula; it is not in the named فروقات column.",
                                        "CONVENTION MANUAL-OVERRIDE: preserve BI40 as a distinct positive earning override, subject to reason confirmation (PD-430).",
                                        "client_input" if manual_earning_override != 0 else "not_applicable",
                                        system_extra={"source_inconsistency": "SI-023", "client_input_required": manual_earning_override != 0}),
        "advance_recovery": pair(workbook_advance, current_advance + old_advance, line_sources["advance_recovery"], system_sources["advance_recovery"],
                                  "SALARY!BK current plus BL old; سلف contains headers only and all salary advance values are zero/blank.",
                                  "CONVENTION ADV-BL: posted amount is the current May installment; no ledger row or posted balance exists, so recovery is zero.",
                                  "not_applicable", system_extra={"current": text(current_advance), "old": text(old_advance), "ledger_rows": 0}),
        "other_deductions": pair(workbook_deductions, other_deductions, line_sources["other_deductions"], system_sources["other_deductions"],
                                 "SALARY!BM; BM30=96.98 is manual while الخصمات row D04 is empty (SI-024).",
                                 "CONVENTION MANUAL-OVERRIDE: preserve BM30=96.98 as a named other deduction, pending voucher/reason confirmation (PD-430).",
                                 "client_input" if manual_deduction != 0 else "not_applicable",
                                 system_extra={"source_inconsistency": "SI-024" if manual_deduction else None,
                                               "client_input_required": manual_deduction != 0,
                                               "manual_amount": text(manual_deduction)}),
        "social_security": pair(workbook_ss, ss, line_sources["social_security"], system_sources["social_security"],
                                 "SALARY!BJ; the four person-specific count cutoffs are workbook formula exceptions.",
                                 f"CONVENTION SS-BK: {'enrolled' if enrolled else 'not enrolled'}; registered wage C={text(base)} × 7.5%. Established monthly-salaried status under BR-9a does not use the workbook day threshold.",
                                 "convention" if enrolled else "not_applicable",
                                 system_extra={"enrolled": enrolled, "registered_wage": text(base) if enrolled else "0",
                                               "employee_rate": "0.075" if enrolled else "0",
                                               "hire_date": hire_placeholder,
                                               "workbook_threshold_days": SS_THRESHOLDS.get(alias, 16) if enrolled else None,
                                               "written_rule_uses_threshold": False if enrolled else None,
                                               "client_input_required": ss_client_confirmation,
                                               "enrollment_convention": "SS-BK"}),
        "income_tax": pair(ZERO, tax, [], system_sources["income_tax"],
                           "No separate income-tax amount exists on the workbook payslip.",
                           "CONVENTION TAX-JO2026 / G-28: annual taxable earnings ×12, less 9,000 exemption, apply the six static bands, divide by 12; accountant confirmation remains open.",
                           "convention" if tax > 0 else "not_applicable", workbook_extra={"status_note": "not_applicable_no_workbook_tax_line"},
                           system_extra={"taxable_monthly_base": text(taxable_base), "annualised_base": text(taxable_base * Decimal(12)),
                                         "annual_exemption": text(ANNUAL_TAX_EXEMPTION),
                                         "bracket_source": "api/db/seed/p5/tax-brackets.ts:29-65 (static data only)",
                                         "confirmed": False}),
        "gross": pair(workbook_gross, system_gross, line_sources["gross"], system_sources["gross"],
                      "SALARY!BI; all computed earning columns plus signed BD, including the manual BI40 override.",
                      "Sum folded Basic, OT, rest/PH premiums, allowances, dated leave, signed differences, and the distinct BI40 manual override.",
                      "derived"),
        "net": pair(workbook_net, system_net, line_sources["net"], system_sources["net"],
                    "SALARY!BO = BI−BN.",
                    "Person-level gross less SS, advances, deductions, and TAX-JO2026 tax; INV-12 is person-level.",
                    "convention" if enrolled or tax > 0 or manual_deduction or manual_earning_override else "derived"),
    }

    for category, sides in lines.items():
        amount = sides["system_by_written_rule"].get("amount")
        if amount is None:
            raise AssertionError(f"Null system amount: {alias}/{category}")

    att_days = sum(1 for day in employee["days"] if day_hours(day, "salary_grid_hours") > 0)
    positive_dates = [day["date"] for day in employee["days"] if day_hours(day, "salary_grid_hours") > 0]
    person = {
        "alias": alias,
        "name": val(employee["name"]),
        "employee_number": val(employee["employee_number"]),
        "salary_row": employee["salary_row"],
        "attendance_type": attendance,
        "pay_model": pay_model,
        "pattern": pattern,
        "workbook_required_hours": text(source_required),
        "system_required_hours": text(required_system),
        "source_roster_hours": text(source_roster_hours),
        "system_roster_hours_ph_inclusive": text(system_roster_total),
        "salary_or_rate_jod": text(base),
        "nominal_shift_hours": text(nominal_per_day),
        "basic_hourly_rate": text(basic_hourly),
        "attendance_days": att_days,
        "first_positive_workbook_date": positive_dates[0] if positive_dates else None,
        "last_positive_workbook_date": positive_dates[-1] if positive_dates else None,
        "pattern_workdays": len(pattern_work_dates),
        "rest_completion": {"worked_days": worked, "pattern_days": pattern_days, "ratio": text(completion_ratio),
                            "entitled_hours": text(rest_entitlement)},
        "classification_totals_hours": hours_map(totals),
        "off_pattern_work_dates": off_pattern,
        "rostered_shortfalls": shortfalls,
        "days": daily_rows,
        "payslip_lines": lines,
        "payroll_controls": {
            "annual_leave_hours": text(annual_hours),
            "annual_leave_dates": annual_rows,
            "annual_opening_balance_hours": text(annual_opening_hours),
            "annual_closing_balance_hours": text(annual_closing_hours),
            "annual_opening_balance_days_equivalent": text(annual_opening_hours / nominal_per_day),
            "sick_leave_hours": text(sick_hours),
            "sick_leave_dates": sick_rows,
            "sick_opening_balance_hours": text(sick_opening_hours),
            "sick_closing_balance_hours": text(sick_closing_hours),
            "sick_opening_balance_days_equivalent": text(sick_opening_hours / nominal_per_day),
            "hire_date_placeholder": hire_placeholder,
            "system_taxable_monthly_base": text(taxable_base),
            "system_ss_enrolled": enrolled,
            "system_ss_registered_wage": text(base) if enrolled else "0",
            "workbook_ss_threshold_days": SS_THRESHOLDS.get(alias, 16) if enrolled else None,
            "manual_gross_override": text(manual_earning_override),
            "manual_other_deduction": text(manual_deduction),
        },
        "payslip_scope": "One D alias maps to one SALARY row/person. INV-12 compares this person's aggregated net.",
    }
    queue_data = {
        "alias": alias,
        "attendance_type": attendance,
        "overtime_nominal_hours": text(nominal_per_day),
        "days": daily_rows,
    }
    return person, queue_data


def build_authorizations(people: list[dict[str, Any]]) -> dict[str, Any]:
    overtime: list[dict[str, Any]] = []
    rest: list[dict[str, Any]] = []
    ph_acceptance: list[dict[str, Any]] = []
    g64_k_ph_overlay: list[dict[str, Any]] = []
    shortfalls: list[dict[str, Any]] = []
    leave_entries: list[dict[str, Any]] = []
    ot_totals = {person["alias"]: ZERO for person in people}
    rest_totals = {person["alias"]: ZERO for person in people}
    ph_totals = {person["alias"]: ZERO for person in people}
    g64_hours_by_alias = {person["alias"]: ZERO for person in people}
    g64_ot_hours_by_alias = {person["alias"]: ZERO for person in people}
    g64_cash_delta_by_alias = {person["alias"]: ZERO for person in people}
    shortfall_counts = {person["alias"]: {"raw_days": 0, "uncovered_days": 0, "raw_hours": ZERO, "uncovered_hours": ZERO} for person in people}
    for person in people:
        for day in person["days"]:
            actual = dec(day["actual_hours"])
            system = day["system_by_written_rule"]
            roster = dec(system["roster_hours"])
            code = system["roster_code"]
            nominal = dec(person["payroll_controls"].get("shift_nominal_hours") or person.get("nominal_shift_hours") or "0")
            # For an on-pattern day, nominal is the configured shift length for that pattern.
            if roster > 0 and actual > nominal:
                excess = actual - nominal
                overtime.append({"alias": person["alias"], "date": day["date"], "actual_hours": text(actual),
                                 "shift_nominal_hours": text(nominal), "authorisation_hours": text(excess),
                                 "expected_classification": "public_holiday_work" if code == "PH" else "overtime",
                                 "authorisation_reason": "hours_above_nominal_on_rostered_day",
                                 "note": "PH-day excess is authorized but the day's actual hours remain classified as PH work; it is not paid again as separate OT." if code == "PH" else None})
                ot_totals[person["alias"]] += excess
            if roster == 0 and actual > 0:
                rest.append({"alias": person["alias"], "date": day["date"], "hours": text(actual),
                             "expected_classification": "rest_day_work"})
                rest_totals[person["alias"]] += actual
            if code == "PH" and actual > 0:
                ph_acceptance.append({"alias": person["alias"], "date": day["date"], "hours": text(actual),
                                      "expected_classification": "public_holiday_work"})
                ph_totals[person["alias"]] += actual
            if (person["attendance_type"] == "يوميات" and person["pattern"] == "K"
                    and day["date"] in G64_K_PH_DATES and actual > 0):
                classes = system["classes"]
                basic_hours = dec(classes["basic"])
                overtime_hours = dec(classes["overtime"])
                rest_hours = dec(classes["rest_day_work"])
                basic_hourly = dec(person["salary_or_rate_jod"]) / Decimal(324)
                ot_hourly = Decimal(290) / Decimal(248) * Decimal("1.25")
                cash_delta = overtime_hours * (basic_hourly - ot_hourly)
                oracle_classification = (
                    "overtime" if overtime_hours > 0 else
                    "rest_day_work" if rest_hours > 0 else
                    "basic" if basic_hours > 0 else "unclassified"
                )
                g64_k_ph_overlay.append({
                    "alias": person["alias"], "date": day["date"], "hours": text(actual),
                    "hours_moved_to_ph": text(actual), "oracle_classification": oracle_classification,
                    "g64_overlay_classification": "public_holiday_work_seconds; GAS May product behavior prices daily-wage PH hours in Basic",
                    "hours_moved_from_basic": text(basic_hours),
                    "hours_moved_from_overtime": text(overtime_hours),
                    "hours_moved_from_rest_day_work": text(rest_hours),
                    "basic_rate_jod_per_hour": text(basic_hourly),
                    "overtime_rate_jod_per_hour": text(ot_hourly),
                    "cash_delta_if_g64_overlay_applied_jod": text(cash_delta),
                    "cash_basis": "G-64: PH-classified K hours price in Basic at C÷324; only hours otherwise paid at Golden OT rate 290÷248×1.25 change cash. K remains holiday-blind in the oracle (BR-2).",
                })
                g64_hours_by_alias[person["alias"]] += actual
                g64_ot_hours_by_alias[person["alias"]] += overtime_hours
                g64_cash_delta_by_alias[person["alias"]] += cash_delta
            short = dec(system["rostered_shortfall_hours"])
            if short > 0:
                leave = dec(system["leave_hours"])
                uncovered = max(short - leave, ZERO)
                shortfall_counts[person["alias"]]["raw_days"] += 1
                shortfall_counts[person["alias"]]["raw_hours"] += short
                if uncovered > 0:
                    shortfall_counts[person["alias"]]["uncovered_days"] += 1
                    shortfall_counts[person["alias"]]["uncovered_hours"] += uncovered
                shortfalls.append({"alias": person["alias"], "date": day["date"],
                                   "rostered_hours": text(roster), "actual_hours": text(actual),
                                   "raw_shortfall_hours": text(short), "leave_hours": text(leave),
                                   "uncovered_absence_hours": text(uncovered), "leave_covered": uncovered == 0,
                                   "public_holiday": code == "PH"})
        for leave_type, field in (("annual", "annual_leave_dates"), ("sick", "sick_leave_dates")):
            for row in person["payroll_controls"][field]:
                leave_entries.append({"alias": person["alias"], "leave_type": leave_type, **row,
                                      "screen": "P-5 leave request/approval; opening balance E-9"})
    return {
        "schema_version": 1,
        "client": "golden",
        "period": PERIOD,
        "timezone": "Asia/Amman",
        "national_public_holiday_dates": sorted(NATIONAL_PH_DATES),
        "holiday_handling": "CONVENTION CLIENT-PH-CALENDAR recognizes May 25–30 only; May 1 is ordinary. M uses 6-on/1-off with Friday rest, so its PH work days are 25–28 and 30 and May 29 remains rest. D05/S1 has six PH work dates / 96 h. K stays holiday-blind in the oracle (BR-2).",
        "overtime_authorisations": overtime,
        "overtime_totals_hours_by_alias": {alias: text(hours) for alias, hours in ot_totals.items()},
        "overtime_total_hours": text(sum(ot_totals.values(), ZERO)),
        "rest_day_work_acceptances": rest,
        "rest_day_work_totals_hours_by_alias": {alias: text(hours) for alias, hours in rest_totals.items()},
        "rest_day_work_total_hours": text(sum(rest_totals.values(), ZERO)),
        "public_holiday_work_acceptances": ph_acceptance,
        "public_holiday_work_totals_hours_by_alias": {alias: text(hours) for alias, hours in ph_totals.items()},
        "public_holiday_work_total_hours": text(sum(ph_totals.values(), ZERO)),
        "g64_k_ph_calendar_overlay_dates": g64_k_ph_overlay,
        "g64_k_ph_overlay_hours_by_alias": {alias: text(hours) for alias, hours in g64_hours_by_alias.items()},
        "g64_k_ph_overlay_hours_total": text(sum(g64_hours_by_alias.values(), ZERO)),
        "g64_k_hours_moved_from_overtime_by_alias": {alias: text(hours) for alias, hours in g64_ot_hours_by_alias.items()},
        "g64_k_hours_moved_from_overtime_total": text(sum(g64_ot_hours_by_alias.values(), ZERO)),
        "g64_k_cash_delta_by_alias_jod": {alias: text(amount) for alias, amount in g64_cash_delta_by_alias.items()},
        "g64_k_cash_delta_total_jod": text(sum(g64_cash_delta_by_alias.values(), ZERO)),
        "rostered_shortfalls_by_alias": {
            alias: {key: text(value) if isinstance(value, Decimal) else value for key, value in counts.items()}
            for alias, counts in shortfall_counts.items()
        },
        "rostered_shortfall_dates": shortfalls,
        "leave_sick_person_dates_to_enter": leave_entries,
        "conventions": [
            "CONVENTION CLIENT-PH-CALENDAR: 2026-05-25 through 2026-05-30 only; May 1 is ordinary pending client Labour Day recognition input.",
            "CONVENTION GOLDEN-M-PATTERN: 6-on/1-off with Fridays at rest; workbook Eid blanks do not redefine the M pattern.",
            "OT authorization hours are actual hours above each pattern shift's nominal duration on a rostered work day; none is inferred on a rest-day work acceptance.",
            "PH acceptance includes D05/S1 May 25–30 and M D06–D09 on May 25/26/28/30; May 29 remains M Friday rest (PD-66/PD-573).",
            "G-64 K calendar-overlay dates are listed separately; the written-rule K oracle remains holiday-blind (BR-2).",
            "Leave entries use source dates and hours; no dates are synthesized because both sheets provide dated entries.",
        ],
    }


def build() -> tuple[dict[str, Any], dict[str, Any]]:
    reference = json.loads(REFERENCE.read_text(encoding="utf-8"))
    people: list[dict[str, Any]] = []
    for employee in reference["employees"]:
        person, _queue_input = build_person(employee)
        people.append(person)

    client_inputs = [
        {"id": "CI-GOLDEN-ENTITY-SITE-BILLING", "aliases": [p["alias"] for p in people],
         "input": "Confirm legal registration/client relationship, physical site(s), whether the SALARY AS company value is not a department, canonical department/job titles, May 25–30 PH-calendar recognition and separate May 1 Labour Day recognition, and any sale-rate/PO/invoice billing scope. No sale-rate or invoice evidence is present; billability is unknown."},
        {"id": "CI-GOLDEN-HIRE-DATES", "aliases": [p["alias"] for p in people],
         "input": "Confirm actual hire/start dates. HIRE-PLACEHOLDER uses 2026-01-01 for D01–D10 with SS and for anyone with annual/sick balance or usage; all remaining people use 2026-05-01."},
        {"id": "CI-GOLDEN-SS-REGISTRATION", "aliases": sorted(SS_ENROLLED),
         "input": "Confirm SS enrollment, registered wage and the four source formula thresholds (D03 12 days; D04 8; D05 8; D10 8). SS-BK uses each person's SALARY C wage and enrols only the ten persons with a nonzero employee SS amount."},
        {"id": "CI-GOLDEN-SS-DELETED-FORMULAS", "aliases": ["D11", "D12", "D13", "D14"],
         "input": "Confirm SS enrollment for D11–D14: SALARY BJ formulas are deleted. D11/D12 are daily-wage and have 28 attended dates each, so the BR-9a ≥16-day rule would cover them; SS-BK default leaves them unenrolled because no employee SS amount remains in the workbook. D13 has 12 days; D14 has no attendance."},
        {"id": "CI-GOLDEN-LEAVE-BALANCES", "aliases": [p["alias"] for p in people],
         "input": "Confirm Annual/SICK opening balances and contract-year anchor. The workbook stores balances as hours; the setup convention converts them to days using each pattern's nominal day (M 8 h, S1/S2 16 h, K 12 h), per BR-10a."},
        {"id": "CI-GOLDEN-MANUAL-OVERRIDES", "aliases": ["D04", "D05", "D08", "D09", "D14"],
         "input": "Confirm reason/approval evidence for salary differences SALARY BD (D05 64.17; D08 5.19; D09 4.92), manual D04 deduction BM30=96.98 with an empty deductions row, and D14 manual gross BI40=274.78 with no attendance. The numerical coverage convention preserves the explicit workbook values under PD-430."},
        {"id": "CI-GOLDEN-TAX", "aliases": [p["alias"] for p in people],
         "input": "Accountant to confirm TAX-JO2026 static bands and annual 9,000 JOD exemption; the repository records confirmed=false (G-28/DD-5)."},
        {"id": "CI-GOLDEN-PUNCH-SHIFTS", "aliases": [p["alias"] for p in people],
         "input": "Confirm synthetic shift starts, zero unpaid break, and the PH calendar scope. The workbook supplies hours and codes, not clock times or breaks."},
    ]
    eid_source_people = [
        person for person in people
        if person["pattern"] == "M"
        and dec(person["payslip_lines"]["holiday_allowance"]["workbook"]["quantity_hours"]) == Decimal(48)
        and dec(person["payslip_lines"]["holiday_allowance"]["system_by_written_rule"]["quantity_hours"]) == Decimal(40)
    ]
    eid_source_inconsistency = {
        "ids": sorted({si for person in eid_source_people
                        for si in person["payslip_lines"]["holiday_allowance"]["workbook"].get("source_inconsistency_ids", [])}),
        "classification": "source_inconsistency",
        "aliases": [person["alias"] for person in eid_source_people],
        "workbook_eid_block_hours": text(sum((dec(person["payslip_lines"]["holiday_allowance"]["workbook"]["quantity_hours"])
                                                for person in eid_source_people), ZERO)),
        "written_rule_m_allowance_hours": text(sum((dec(person["payslip_lines"]["holiday_allowance"]["system_by_written_rule"]["quantity_hours"])
                                                     for person in eid_source_people), ZERO)),
        "f5_friday_29_hours": text(sum((dec(person["payslip_lines"]["holiday_allowance"]["workbook"].get("friday_29_f5_hours", "0"))
                                         for person in eid_source_people), ZERO)),
        "sources": ["Friday!AV Eid block", "Friday!AR/F5 Friday 29 slot", "docs/requirements.md FR-FRI-8", "docs/phases/DECISIONS.md PD-66, PD-573"],
        "note": "Each workbook Eid block is 48 h; the written M allowance is 40 h on five M PH work dates. FR-FRI-8 leaves May 29 out of the PH allowance and rest-week double dip. Component amounts are folded into Basic, so this SI is represented by the paired quantity_hours and the workbook's F5 source.",
    }
    expected = {
        "schema_version": 1,
        "client": "golden",
        "period": PERIOD,
        "timezone": "Asia/Amman",
        "currency": "JOD",
        "source_workbook": reference["source_workbook"],
        "basis": {
            "written_rules": [
                "docs/requirements.md BR-1, BR-2, BR-3, BR-4, BR-6a, BR-8, BR-9a, BR-10a, BR-10b, BR-11, BR-12, BR-13, BR-21, BR-22",
                "docs/PRD.md §§5.4.2, 5.5.1–5.5.5",
                "docs/phases/DECISIONS.md PD-66, PD-364, PD-383, PD-428, PD-430, PD-438, PD-573",
                "qa/coverage/PROMPT.md lessons 12, 18, 19, 21, 23, 26, 28",
                "qa/coverage/GAPS.md G-28, G-54, G-55, G-63, G-64",
            ],
            "workbook_reference": "qa/coverage/2026-05/golden/reference/employees.json",
            "expected_source_policy": "Workbook cached cells and the written rules/corpus unit only. The TAX-JO2026 calculation uses static bracket/exemption table values in api/db/seed/p5/tax-brackets.ts; it does not use API execution or system output.",
        },
        "conventions": [
            {"id": "SS-BK", "rule": "Enroll exactly D01–D10, whose SALARY BJ has nonzero employee SS; registered wage is SALARY C; employee rate 7.5%; hire placeholder 2026-01-01. Preserve threshold cells as setup metadata only: D03=12, D04=8, D05=8, D10=8; established monthly-salaried SS follows BR-9a without those thresholds."},
            {"id": "ADV-BL", "rule": "A posted SALARY BK/BL amount would be the May instalment/current recovery at that amount. Golden has no سلف rows and all BK/BL amounts are zero/blank."},
            {"id": "TAX-JO2026", "rule": "Static Jordan-2026 bracket data and 9,000 annual exemption, G-28; accountant confirmation remains open."},
            {"id": "HIRE-PLACEHOLDER", "rule": "Use 2026-01-01 for anybody with SS, an advance balance, or an opening annual/sick leave balance; otherwise 2026-05-01. No hire dates are in SALARY."},
            {"id": "LEAVE-DATE-SOURCE", "rule": "Use the exact Annual/SICK source dates; do not invent dates because all positive source rows are dated. The leave grids agree with salary leave-hour columns."},
            {"id": "MANUAL-OVERRIDES", "rule": "Preserve explicit BD/BM/BI manual values as separate reasoned override lines under PD-430; mark reason evidence as client-input-needed."},
            {"id": "CLOCKS", "rule": "Clock starts and zero breaks are synthetic because the workbook contains daily hour totals only."},
            {"id": "CLIENT-PH-CALENDAR", "type": "CONVENTION", "rule": "Recognize May 25–30 only (Independence Day + Eid al-Adha); May 1 is ordinary pending client Labour Day recognition. Only scheduled pattern-work days convert to PH; rests stay rest; daily-wage K remains holiday-blind."},
            {"id": "GOLDEN-M-PATTERN", "type": "RULING", "rule": "M is 6-on/1-off with Fridays as rest: work May 2–7, 9–14, 16–21, 23–28, 30–31. Its PH work days are May 25–28 and 30; the source Eid blanks are not pattern rest."},
            {"id": "HOLIDAY-CONTINUITY-LEAVE", "type": "DERIVED", "rule": "Approved paid annual/sick leave on a scheduled boundary workday satisfies continuity while contributing zero worked hours; this carries FR-FRI-12's paid-leave count into BR-8/FR-FRI-7 continuity. D02's Annual leave on May 31 qualifies; D14 has no attendance or leave and is denied."},
        ],
        "rounding": {
            "attendance": "Exact workbook decimal hours; synthetic punch exports use integer seconds; no per-day rounding.",
            "payroll_lines": "Full Decimal precision and no intermediate line rounding.",
            "net": "Compute the person-level exact net before any payment-file truncation; the workbook has no separate bank-net column.",
            "money_encoding": "Every system_by_written_rule amount is a decimal string. Zero by rule is 0 with status not_applicable; convention/client-input amounts remain numeric and labelled.",
        },
        "national_public_holiday_dates": sorted(NATIONAL_PH_DATES),
        "client_public_holiday_dates": sorted(NATIONAL_PH_DATES),
        "client_labour_day_recognition_input": "Confirm May 1 recognition; it is not assumed by this oracle.",
        "source_inconsistencies": [eid_source_inconsistency],
        "owner_ruling_needed": [],
        "client_inputs_needed": client_inputs,
        "person_level_invariant": "INV-12 net is evaluated once after summing each person's lines.",
        "null_system_amount_count": 0,
        "employees": people,
    }
    authorizations = build_authorizations(people)
    return expected, authorizations


def main() -> None:
    expected, authorizations = build()
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text(json.dumps(expected, ensure_ascii=False, indent=2, allow_nan=False) + "\n", encoding="utf-8")
    PUNCHES_OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    PUNCHES_OUTPUT.write_text(json.dumps(authorizations, ensure_ascii=False, indent=2, allow_nan=False) + "\n", encoding="utf-8")
    amount_count = sum(len(person["payslip_lines"]) for person in expected["employees"])
    print(f"OK: {len(expected['employees'])} people; {sum(len(person['days']) for person in expected['employees'])} day rows; {amount_count} payslip categories; 0 null system amounts")


if __name__ == "__main__":
    main()
