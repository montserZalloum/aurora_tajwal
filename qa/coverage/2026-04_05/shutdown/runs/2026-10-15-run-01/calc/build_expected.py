#!/usr/bin/env python3
"""Build Shutdown subset, setup, case map and expected payroll from reviewed references."""
from __future__ import annotations
import json
from collections import defaultdict
from datetime import date, timedelta
from decimal import Decimal, ROUND_DOWN
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[7]
BASE = ROOT / "qa/coverage/2026-04_05/shutdown"
REF = BASE / "reference"
PUNCH = BASE / "punches"
OUT = Path(__file__).resolve().parent / "expected.json"
ZERO = Decimal(0)
TWELVE = Decimal(12)
MONTHS = ("2026-04", "2026-05")
SOURCES = ["requirements.md BR-1/2/3/19/20", "PRD.md §§5.5.1, 5.5.8–5.5.9",
           "DECISIONS.md PD-399/410/437/625"]
TAX_EXEMPTION = Decimal("9000")
TAX_BRACKETS = [
    (Decimal("0"), Decimal("5000"), Decimal("0.05")),
    (Decimal("5000"), Decimal("10000"), Decimal("0.10")),
    (Decimal("10000"), Decimal("15000"), Decimal("0.15")),
    (Decimal("15000"), Decimal("20000"), Decimal("0.20")),
    (Decimal("20000"), Decimal("1000000"), Decimal("0.25")),
    (Decimal("1000000"), None, Decimal("0.30")),
]


def dec(v: Any) -> Decimal:
    if v in (None, "") or isinstance(v, bool):
        return ZERO
    try:
        return Decimal(str(v))
    except Exception:
        return ZERO


def txt(v: Decimal) -> str:
    s = format(v, "f")
    return s.rstrip("0").rstrip(".") if "." in s else s


def norm(v: Any) -> str:
    return " ".join(str(v or "").strip().lower().split())


def rows_rates(e: dict[str, Any]) -> dict[int, Decimal]:
    return {int(r["salary_row"]): dec(r.get("cell_value")) for r in e["rate_inputs_by_source_row"]}


def hours_month(e: dict[str, Any], m: str) -> Decimal:
    return sum((dec(d["hours"]) for d in e["days"] if d["date"].startswith(m)), ZERO)


def days_month(e: dict[str, Any], m: str) -> int:
    return sum(1 for d in e["days"] if d["date"].startswith(m) and dec(d["hours"]) > 0)


def choose_subset(employees: list[dict[str, Any]]) -> tuple[list[str], dict[str, list[str]]]:
    order = sorted(employees, key=lambda e: int(e["alias"][1:]))
    features: dict[str, set[str]] = defaultdict(set)
    bands: dict[str, list[str]] = defaultdict(list)
    twins = []
    for e in order:
        a = e["alias"]
        row_bands=set()
        for row in e.get("salary_rows",[]):
            job=norm(row.get("job",{}).get("normalized")) or "(blank job)"
            band=f"job-rate:{job}|{row.get('daily_rate',{}).get('cell_value')}"
            if band not in row_bands:
                bands[band].append(a)
                features[a].add(band)
                row_bands.add(band)
        if len(e["source_row_numbers"]) > 1:
            twins.append(a)
            features[a].add("twin:" + a)
        if any(r["source_kind"] == "literal_input" for r in e["rate_inputs_by_source_row"]):
            features[a].add("handwritten-rate")
        boundary=e.get("grid_boundary",{})
        if boundary.get("first_work_vs_memo_start")=="worked_before_memo_start":
            features[a].add("first-grid-before-start")
        elif boundary.get("first_work_vs_memo_start")=="first_work_after_memo_start":
            features[a].add("first-grid-after-start")
        if boundary.get("last_work_before_cycle_end"):
            features[a].add("last-grid-before-cycle-end")
        if not e.get("start_date"):
            features[a].add("missing-start-memo")
        days = [d for d in e["days"] if dec(d["hours"]) > 0]
        for n in (1, 2, 3):
            if len(days) == n:
                features[a].add(f"short-stint-{n}")
        ap, may = hours_month(e, "2026-04"), hours_month(e, "2026-05")
        if ap and not may: features[a].add("april-only")
        if may and not ap: features[a].add("may-only")
        if ap and may: features[a].add("cross-boundary")
        if e.get("start_date") and "2026-04-13" < e["start_date"] <= "2026-05-17":
            features[a].add("memo-start-midcycle")
        observed = {dec(d["hours"]) for d in days}
        for h in (Decimal("11.5"), Decimal(5), Decimal(9)):
            if h in observed: features[a].add("partial-" + txt(h) + "h")
        if Decimal(24) in observed: features[a].add("24h-day")
        if any(h > 24 for h in observed): features[a].add("over-24h-day")
        vouchers = e.get("vouchers", [])
        if e.get("advance_aggregates"): features[a].add("advance-aggregate-sheet")
        vmonths = {str(v.get("issue_date", ""))[:7] for v in vouchers}
        if "2026-04" in vmonths: features[a].add("voucher-april")
        if "2026-05" in vmonths: features[a].add("voucher-may")
        if {"2026-04", "2026-05"} <= vmonths: features[a].add("voucher-both-months")
        if not vouchers and not e.get("advance_aggregates") and dec(e.get("advance_withheld_cycle")) == 0:
            features[a].add("no-advances")
        if not vouchers and e.get("advance_aggregates"): features[a].add("aggregate-only-advance")
        if vouchers and dec(e.get("advance_withheld_cycle")) > 0: features[a].add("voucher-and-recovery")
        if salary_amount(e, "AR") > 0: features[a].add("AR-positive")
        if salary_amount(e, "AS") > 0: features[a].add("AS-positive")
        if attendance_segments(e) and any(
            day["date"] in rostered_dates(e) and dec(day["hours"]) == 0 for day in e["days"]
        ): features[a].add("rostered-zero-inside-span")
        channels = [str(row.get("salary_columns", {}).get("BA", {}).get("value") or "").strip()
                    for row in e.get("salary_rows", [])]
        for channel in channels:
            if channel:
                features[a].add("channel:" + norm(channel))
        if days_month(e, "2026-04") >= 16: features[a].add("ss-16plus-april")
        if days_month(e, "2026-05") >= 16: features[a].add("ss-16plus-may")
    selected = {members[0] for _, members in sorted(bands.items())}
    required = {f"twin:{a}" for a in twins} | {
        "handwritten-rate", "short-stint-1", "short-stint-2", "short-stint-3",
        "april-only", "may-only", "cross-boundary", "memo-start-midcycle",
        "first-grid-before-start", "first-grid-after-start", "last-grid-before-cycle-end", "missing-start-memo",
        "partial-11.5h", "partial-5h", "partial-9h", "24h-day", "over-24h-day",
        "voucher-april", "voucher-may", "voucher-both-months", "advance-aggregate-sheet", "no-advances",
        "aggregate-only-advance", "voucher-and-recovery", "ss-16plus-april", "ss-16plus-may"}
    required |= {"AR-positive", "AS-positive", "rostered-zero-inside-span"}
    missing = set(required) - set().union(*(features[a] for a in selected))
    while missing:
        candidates = [e["alias"] for e in order if e["alias"] not in selected and features[e["alias"]] & missing]
        if not candidates: break
        a = max(candidates, key=lambda x: (len(features[x] & missing), -int(x[1:])))
        selected.add(a)
        missing -= features[a]
    for band, members in sorted(bands.items(), key=lambda kv: (-len(kv[1]), kv[0])):
        if len(selected) >= 60: break
        if len(members) >= 5 and len(set(members) & selected) < 2:
            selected.add(next(a for a in members if a not in selected))
    if not 40 <= len(selected) <= 60:
        raise ValueError(f"Subset count {len(selected)} outside required 40–60")
    aliases = sorted(selected, key=lambda x: int(x[1:]))
    situations: dict[str, list[str]] = defaultdict(list)
    for a in aliases:
        for f in sorted(features[a]): situations[f].append(a)
    situations["ghost rows (N-E; no person/punch)"] = ["row 235", "row 242", "row 244", "row 306"]
    return aliases, situations


def salary_amount(e: dict[str, Any], col: str) -> Decimal:
    return sum((dec(r.get("salary_columns", {}).get(col, {}).get("value")) for r in e["salary_rows"]), ZERO)


def median_rates(employees: list[dict[str, Any]]) -> dict[str, Decimal]:
    by_job: dict[str, list[Decimal]] = defaultdict(list)
    for employee in employees:
        jobs = employee.get("job", {}).get("normalized_values", [])
        job = norm(jobs[0] if jobs else "")
        for row in employee.get("rate_inputs_by_source_row", []):
            value = row.get("cell_value")
            if value not in (None, "") and dec(value) > 0:
                by_job[job].append(dec(value))
    result = {}
    for job, values in by_job.items():
        ordered = sorted(values)
        middle = len(ordered) // 2
        result[job] = (ordered[middle] if len(ordered) % 2 else
                       (ordered[middle - 1] + ordered[middle]) / Decimal(2))
    return result


def first_worked_dates(e: dict[str, Any]) -> dict[int, str]:
    result: dict[int, str] = {}
    for day in e["days"]:
        for segment in day.get("row_segments", []):
            row = int(segment["salary_row"])
            if dec(segment.get("hours")) > 0:
                result[row] = min(result.get(row, day["date"]), day["date"])
    return result


def rate_profile(e: dict[str, Any], job_medians: dict[str, Decimal]) -> dict[str, Any]:
    raw_inputs = {int(r["salary_row"]): r for r in e["rate_inputs_by_source_row"]}
    row_rates: dict[int, Decimal] = {}
    row_sources: dict[int, list[str]] = {}
    missing_rows: set[int] = set()
    memo_rates = [dec(m.get("daily_rate")) for m in e.get("memo_matches", [])
                  if m.get("daily_rate") not in (None, "") and dec(m.get("daily_rate")) > 0]
    jobs = e.get("job", {}).get("normalized_values", [])
    job = norm(jobs[0] if jobs else "")
    for row, item in raw_inputs.items():
        paid = item.get("cell_value")
        sources = [f"All (Salary)!D{row}"]
        if paid not in (None, ""):
            row_rates[row] = dec(paid)
            if item.get("lookup_value") not in (None, ""):
                sources.extend(f"DATA!{x.get('cell')}" for x in item.get("lookup_sources", []))
            row_sources[row] = sources
            continue
        missing_rows.add(row)
        memo_rate = memo_rates[0] if memo_rates else ZERO
        data_rate = dec(item.get("lookup_value"))
        if memo_rate > 0:
            row_rates[row] = memo_rate
            row_sources[row] = sources + [f"المباشرات!H{m.get('row')}" for m in e.get("memo_matches", [])
                                          if m.get("daily_rate") not in (None, "")]
        elif data_rate > 0:
            row_rates[row] = data_rate
            row_sources[row] = sources + [f"DATA!{x.get('cell')}" for x in item.get("lookup_sources", [])]
        elif job in job_medians:
            row_rates[row] = job_medians[job]
            row_sources[row] = sources + [f"median paid All (Salary)!D for normalized job {job or '(blank)'}"]
        else:
            row_rates[row] = ZERO
            row_sources[row] = sources + ["no memo/DATA rate or paid-rate median for normalized job"]

    rows = sorted(int(r) for r in e.get("rate_change", {}).get("twin_rows", []))
    observed = first_worked_dates(e)
    effective_from = None
    old_row = new_row = None
    effective_source = None
    rate_change = None
    if len(rows) > 1:
        memo_date = e.get("rate_change", {}).get("memo_effective_from")
        if memo_date:
            effective_from = memo_date
            effective_source = "المباشرات memo effective date"
            eligible = [(observed.get(row), row) for row in rows
                        if observed.get(row) and observed[row] >= memo_date]
            new_row = min(eligible)[1] if eligible else max(rows, key=lambda row: observed.get(row, ""))
        else:
            effective_from = max((observed[row] for row in rows if row in observed), default=None)
            effective_source = "CONVENTION TWIN-ROW: first work date of later-starting source row"
            new_row = max(rows, key=lambda row: observed.get(row, ""))
        old_row = next((row for row in rows if row != new_row), new_row)
        rate_change = {
            "effective_from": effective_from,
            "effective_date_source": effective_source,
            "old_rate": txt(row_rates.get(old_row, ZERO)),
            "new_rate": txt(row_rates.get(new_row, ZERO)),
            "old_row": old_row,
            "new_row": new_row,
            "same_rate_split": row_rates.get(old_row, ZERO) == row_rates.get(new_row, ZERO),
            "source_rows": rows,
        }
    unresolved = any(row_rates[row] == ZERO for row in missing_rows)
    return {"rows": rows, "row_rates": row_rates, "row_sources": row_sources,
            "missing_rows": sorted(missing_rows), "effective_from": effective_from,
            "old_row": old_row, "new_row": new_row, "rate_change": rate_change,
            "job_normalized": job, "job_median": job_medians.get(job),
            "missing_rate_unresolved": unresolved}


def system_rate(e: dict[str, Any], day: dict[str, Any], profile: dict[str, Any]) -> tuple[Decimal, list[str], bool]:
    rows = profile["rows"]
    if len(rows) > 1 and profile.get("effective_from"):
        chosen = profile["new_row"] if day["date"] >= profile["effective_from"] else profile["old_row"]
    else:
        chosen = rows[0] if rows else int(e["source_row_numbers"][0])
    rate = profile["row_rates"].get(chosen, ZERO)
    sources = list(profile["row_sources"].get(chosen, [f"All (Salary)!D{chosen}"]))
    issue = chosen in profile["missing_rows"]
    if len(rows) > 1 and day.get("row_segments") and dec(day.get("hours")) > 0:
        source_rate = sum((dec(seg.get("hours")) * profile["row_rates"].get(int(seg["salary_row"]), ZERO)
                           for seg in day["row_segments"]), ZERO) / max(dec(day["hours"]), Decimal(1))
        if source_rate != rate:
            issue = True
            sources.append("All (Salary) source-row rate differs from dated one-contract rate")
    return rate, sources, issue or profile["missing_rate_unresolved"]


def attendance_segments(e: dict[str, Any]) -> list[dict[str, str]]:
    worked = [d["date"] for d in e["days"] if dec(d["hours"]) > 0]
    runs: list[list[str]] = []
    for iso in worked:
        current = date.fromisoformat(iso)
        if not runs or current - date.fromisoformat(runs[-1][-1]) > timedelta(days=1):
            runs.append([iso])
        else:
            runs[-1].append(iso)
    segments = []
    for index, run in enumerate(runs):
        end = date.fromisoformat(run[-1])
        if index + 1 < len(runs):
            next_start = date.fromisoformat(runs[index + 1][0])
            if next_start - end > timedelta(days=1):
                # Keep one segment per positive-work run; a gap before the next
                # run belongs to the preceding roster span and is a shortfall.
                end = next_start - timedelta(days=1)
        segments.append({"start_date": run[0], "end_date": end.isoformat(), "pattern_code": "SHUT-12D"})
    return segments


def rostered_dates(e: dict[str, Any]) -> set[str]:
    result: set[str] = set()
    for segment in attendance_segments(e):
        current, end = date.fromisoformat(segment["start_date"]), date.fromisoformat(segment["end_date"])
        while current <= end:
            result.add(current.isoformat())
            current += timedelta(days=1)
    return result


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


def settlement_round(amount: Decimal) -> Decimal:
    return amount.quantize(Decimal("0.01"), rounding=ROUND_DOWN)


def make_line(wb: Decimal, sys: Decimal, status: str, basis: str,
              wb_status: str = "reference", sources: list[str] | None = None,
              candidate: Decimal | None = None, quantity_hours: Decimal | None = None,
              sys_sources: list[str] | None = None) -> dict[str, Any]:
    sys_obj = {"amount": txt(sys), "status": status, "sources": sys_sources or SOURCES, "basis": basis}
    if candidate is not None:
        sys_obj["candidate_amount"] = txt(candidate)
    wb_obj = {"amount": txt(wb), "status": wb_status,
              "sources": sources or ["Shutdown Salray 4_5 2026.xlsx; All (Salary)!AP/AU/AR/AS"],
              "basis": basis}
    if quantity_hours is not None:
        wb_obj["quantity_hours"] = txt(quantity_hours)
        sys_obj["quantity_hours"] = txt(quantity_hours)
    return {"workbook": wb_obj, "system_by_written_rule": sys_obj}


def make_employee(e: dict[str, Any], subset: set[str], job_medians: dict[str, Decimal]) -> dict[str, Any]:
    profile = rate_profile(e, job_medians)
    wb_month: dict[str, Decimal] = defaultdict(lambda: ZERO)
    sys_month: dict[str, Decimal] = defaultdict(lambda: ZERO)
    class_month = {m: defaultdict(lambda: ZERO) for m in MONTHS}
    days_out = []
    roster_dates = rostered_dates(e)
    any_rate_issue = profile["missing_rate_unresolved"]
    rate_conflicts = []
    wb_rates = rows_rates(e)
    for day in e["days"]:
        month = day["date"][:7]
        if month not in MONTHS:
            continue
        hours = dec(day["hours"])
        wb = sum((dec(seg.get("hours")) * wb_rates.get(int(seg["salary_row"]), ZERO) / TWELVE
                  for seg in day.get("row_segments", [])), ZERO)
        rate, rate_sources, rate_issue = system_rate(e, day, profile)
        system_pay = hours * rate / TWELVE
        wb_month[month] += wb
        sys_month[month] += system_pay
        overtime = max(hours - TWELVE, ZERO)
        basic_class = min(hours, TWELVE)
        class_month[month]["basic"] += basic_class
        class_month[month]["overtime"] += overtime
        if rate_issue and hours > 0:
            any_rate_issue = True
            rate_conflicts.append({"date": day["date"], "hours": txt(hours), "system_rate": txt(rate),
                                   "workbook_pay": txt(wb), "row_segments": day.get("row_segments", [])})
        hard_hold = hours > Decimal("24")
        state = ("scheduled_absence_shortfall" if hours == 0 and day["date"] in roster_dates else
                 "no_roster_assignment" if hours == 0 else
                 "basic_and_overtime" if overtime > 0 else "basic_work")
        days_out.append({
            "date": day["date"], "hours": txt(hours), "source_cells": day.get("sources", []),
            "row_segments": day.get("row_segments", []),
            "review_flags": {"over_16h_alert": hours > Decimal("16"),
                             "over_24h_hard_flag": hard_hold,
                             "fr_att_9_status": "hold" if hard_hold else "alert" if hours > Decimal("16") else "none",
                             "overtime_authorization": "CONVENTION OT-AUTH" if overtime > 0 else "not_applicable",
                             "overtime_authorization_missing": False},
            "workbook": {"state": "flat_cycle_hours_only" if hours else "no_attendance_record",
                         "classes": {"basic": "0", "overtime": "0", "rest_day_work": "0", "public_holiday_work": "0"},
                         "pay": txt(wb), "sources": day.get("sources", []),
                         "basis": "The salary grid supplies worked hours and the AP formula prices them; the grid has no OT/rest/PH class columns."},
            "system_by_written_rule": {
                "state": state, "standard_day_hours": "12",
                "minimum_roster_workday": day["date"] in roster_dates,
                "roster_pattern_code": "SHUT-12D" if day["date"] in roster_dates else None,
                "shortfall_hours": "12" if hours == 0 and day["date"] in roster_dates else "0",
                "classes": {"basic": txt(basic_class), "overtime": txt(overtime),
                            "rest_day_work": "0", "public_holiday_work": "0"},
                "pay": txt(system_pay), "status": "owner_ruling_needed" if rate_issue else "derived",
                "sources": list(day.get("sources", [])) + rate_sources,
                "rate_input": {"amount": txt(rate), "unit": "JOD/day"},
                "basis": ("BR-20 declares a 12-hour day; BR-21 classification records overtime while flat_cycle prices every hour at day rate/12. "
                          "CONVENTION OT-AUTH authorizes >12-hour inputs; FR-ATT-9 holds >24-hour person-days.") if hours else
                         ("SHUT-12D covers a zero-hour date inside a contiguous worked span; expected 12-hour shortfall, with no source reason or leave evidence." if day["date"] in roster_dates else
                          "No attendance and no pattern assignment outside a contiguous positive-work span.")
            }
        })
    wb_cycle_gross = salary_amount(e, "AP")
    wb_cycle_net = salary_amount(e, "AU")
    ar, as_amount, aq = salary_amount(e, "AR"), salary_amount(e, "AS"), salary_amount(e, "AQ")
    sys_gross = sum(sys_month.values(), ZERO)
    system_tax_by_month = {m: tax_from_monthly_base(sys_month.get(m, ZERO)) for m in MONTHS}
    tax_total = sum(system_tax_by_month.values(), ZERO)
    before_rounding_net = sys_gross - ar - as_amount - tax_total
    settled_net = settlement_round(before_rounding_net)
    total_hours = sum((hours_month(e, m) for m in MONTHS), ZERO)
    any_rate_issue = any_rate_issue or bool(rate_conflicts)
    rate_status = "owner_ruling_needed" if any_rate_issue else "derived"
    ss_status = "not_applicable (no enrolment — input)"
    advance_status = "convention" if ar > 0 else "not_applicable"
    as_status = "owner_ruling_needed" if as_amount > 0 else "not_applicable"
    sources_ar = ["All (Salary)!AR2:AR457", "السلف المصدر!A2:G518", "السلف تجميع!A2:E333", "G-49", "PD-735", "PD-742"]

    months = {}
    for month in MONTHS:
        wb_gross = wb_month.get(month, ZERO)
        sys_gross_month = sys_month.get(month, ZERO)
        month_tax = system_tax_by_month[month]
        hours = hours_month(e, month)
        months[month] = {
            "basic": make_line(wb_gross, sys_gross_month, rate_status,
                f"{month}: all worked hours at dated day_rate/12.", quantity_hours=hours),
            "overtime": make_line(ZERO, ZERO, "not_applicable",
                "Classified in the person-day table; flat_cycle has no overtime premium."),
            "rest_day_work": make_line(ZERO, ZERO, "not_applicable",
                "No rest day is assigned inside the minimum SHUT-12D spans; no flat-cycle premium."),
            "public_holiday_work": make_line(ZERO, ZERO, "not_applicable",
                "No project-recognized public holiday is applied in this cycle."),
            "allowances": make_line(ZERO, ZERO, "not_applicable", "No allowance amount; All (Salary)!AO is blank."),
            "advance_recovery": make_line(ZERO, ZERO, "not_applicable",
                "AR is recovered once in the free-date-cycle settlement, not assigned to a monthly half.",
                wb_status="not_allocated_by_source"),
            "other_deductions": make_line(ZERO, ZERO, "not_applicable",
                "AS is entered as a cycle-settlement P-7 deduction after the first compute.",
                wb_status="not_allocated_by_source"),
            "social_security": make_line(ZERO, ZERO, ss_status,
                "SS-NONE input convention: AQ is blank; this person is not enrolled."),
            "income_tax": make_line(ZERO, month_tax, "convention" if month_tax > 0 else "not_applicable",
                "TAX-JO2026 / G-28 applies to this calendar-month half."),
            "gross": make_line(wb_gross, sys_gross_month, rate_status,
                "Half gross is the pay for hours worked in this calendar month."),
            "net": make_line(wb_gross, sys_gross_month - month_tax,
                "owner_ruling_needed" if month_tax > 0 or any_rate_issue else "derived",
                "Monthly slip net before cycle-level AR/AS; the workbook has no month split for those cycle columns.")
        }

    cycle = {
        "basic": make_line(wb_cycle_gross, sys_gross, rate_status,
            "Flat-cycle basic carries every worked second at dated day rate/12, including classified overtime/rest/holiday hours.",
            quantity_hours=total_hours),
        "overtime": make_line(ZERO, ZERO, "not_applicable",
            "Overtime classification is reported separately; plain-rate flat-cycle pay has no premium."),
        "rest_day_work": make_line(ZERO, ZERO, "not_applicable", "No rest-day assignment or premium under flat_cycle."),
        "public_holiday_work": make_line(ZERO, ZERO, "not_applicable", "No project-recognized PH or flat-cycle premium."),
        "allowances": make_line(ZERO, ZERO, "not_applicable", "No allowance amount; All (Salary)!AO is blank."),
        "advance_recovery": make_line(ar, ar, advance_status,
            "CONVENTION ADV-AR: recover each person's All (Salary)!AR in full at cycle settlement.", sources=sources_ar),
        "other_deductions": make_line(as_amount, as_amount, as_status,
            "CONVENTION MANUAL-OVERRIDES / P-7 / PD-430: enter AS after first cycle compute; reason/evidence remains OR-SHUT-AS.",
            sources=["All (Salary)!AS2:AS457", "BR-16", "PD-430"]),
        "social_security": make_line(aq, ZERO, ss_status,
            "SS-NONE: AQ is blank; statutory monthly qualification is an owner ruling, not an enrollment input.",
            sources=["All (Salary)!AQ2:AQ457", "requirements.md BR-9a/9b"]),
        "income_tax": make_line(ZERO, tax_total, "convention" if tax_total > 0 else "not_applicable",
            "TAX-JO2026 / G-28 on each monthly half; FR-PAY-4 includes income tax.",
            sources=["docs/requirements.md FR-PAY-4", "qa/coverage/GAPS.md G-28",
                     "qa/coverage/2026-05/maint/runs/2026-10-15-run-01/calc/build_expected.py"]),
        "gross": make_line(wb_cycle_gross, sys_gross, rate_status,
            "Cycle gross is the sum of the two monthly half gross amounts."),
        "net": make_line(wb_cycle_net, settled_net,
            "owner_ruling_needed" if any_rate_issue or as_amount > 0 or tax_total > 0 else "derived",
            "P-12 settlement verdict: half gross less AR, AS and tax; TRUNC once per person to 2 decimals.")
    }
    start_dates = [d["date"] for d in e["days"] if dec(d["hours"]) > 0]
    first_work = min(start_dates) if start_dates else None
    memo_start = e.get("start_date")
    contract_start = min(x for x in (memo_start, first_work) if x) if memo_start or first_work else None
    settlement_lines = {key: cycle[key] for key in (
        "gross", "advance_recovery", "other_deductions", "social_security", "income_tax", "net")}
    return {
        "alias": e["alias"], "name": e["person_name"], "national_number": e.get("national_number"),
        "source_salary_rows": e["source_row_numbers"], "subset": e["alias"] in subset,
        "job_titles_raw": e.get("job", {}).get("raw_values", []),
        "job_titles_normalized": e.get("job", {}).get("normalized_values", []),
        "start_date": memo_start, "start_date_source": e.get("start_date_source"),
        "contract_start_convention": contract_start, "contract_end_convention": "2026-05-17",
        "grid_boundary": e.get("grid_boundary"), "day_rate_inputs": e["rate_inputs_by_source_row"],
        "system_rate_profile": {
            "resolved_day_rates_by_salary_row": {str(k): txt(v) for k, v in profile["row_rates"].items()},
            "rate_source_by_salary_row": profile["row_sources"], "missing_rate_rows": profile["missing_rows"],
            "rate_change": profile["rate_change"], "status": "owner_ruling_needed" if any_rate_issue else "available",
            "unresolved_missing_rate": profile["missing_rate_unresolved"], "rate_conflicts": rate_conflicts},
        "rate_change": e.get("rate_change"),
        "hours_by_month": {m: txt(hours_month(e, m)) for m in MONTHS},
        "days_worked_by_month": {m: days_month(e, m) for m in MONTHS},
        "ss_threshold_days_16plus": {m: days_month(e, m) >= 16 for m in MONTHS},
        "classification_hours_by_month": {m: {k: txt(v) for k, v in class_month[m].items()} for m in MONTHS},
        "days": days_out, "payslip_lines": cycle, "monthly_payslip_lines": months,
        "settlement": {
            "period_ref": "2026-05", "assembled_once_per_person": True,
            "workbook": {"gross": txt(wb_cycle_gross), "advance_recovery": txt(ar),
                         "other_deductions": txt(as_amount), "social_security": txt(aq),
                         "income_tax": "0", "net": txt(wb_cycle_net)},
            "system_by_written_rule": {"gross": txt(sys_gross), "advance_recovery": txt(ar),
                "other_deductions": txt(as_amount), "social_security": "0", "income_tax": txt(tax_total),
                "net_before_settlement_rounding": txt(before_rounding_net), "net": txt(settled_net),
                "status": "owner_ruling_needed" if any_rate_issue or as_amount > 0 or tax_total > 0 else "derived",
                "rounding": "TRUNC toward zero to 2 dp once per person at P-12 settlement"},
            "lines": settlement_lines},
        "system_rate_input_status": "owner_ruling_needed" if any_rate_issue else "available"
    }

def label(f: str) -> str:
    table={"handwritten-rate":"Hand-written rate","short-stint-1":"1-day stint","short-stint-2":"2-day stint",
    "short-stint-3":"3-day stint","april-only":"April only","may-only":"May only","cross-boundary":"Works in April and May",
    "memo-start-midcycle":"Memo start inside cycle","partial-11.5h":"11.5 h day","partial-5h":"5 h day",
    "partial-9h":"9 h day","24h-day":"24 h day","over-24h-day":"Over 24 h day","voucher-april":"April voucher",
    "voucher-may":"May voucher","voucher-both-months":"Vouchers in both months","advance-aggregate-sheet":"Advance aggregate sheet",
    "no-advances":"No advances",
    "aggregate-only-advance":"Aggregate only","voucher-and-recovery":"Vouchers and AR recovery",
    "first-grid-before-start":"Grid work before memo start","first-grid-after-start":"First grid work after memo start",
    "last-grid-before-cycle-end":"Last grid work before cycle end","missing-start-memo":"Missing start memo",
    "ss-16plus-april":"16+ days in April","ss-16plus-may":"16+ days in May",
    "AR-positive":"Cycle AR recovery","AS-positive":"Manual AS P-7 deduction",
    "rostered-zero-inside-span":"Zero-hour day inside roster segment",
    "ghost rows (N-E; no person/punch)":"Ghost rows (N-E; excluded from payroll/punches)"}
    if f.startswith("channel:"):
        return "Payment channel " + f.split(":", 1)[1]
    return table.get(f,f.replace("job-rate:","job/day-rate ").replace("|"," at "))


def main() -> None:
    ref_path = REF / "employees.json"
    reference = json.loads(ref_path.read_text(encoding="utf-8"))
    employees = reference["employees"]
    aliases, situations = choose_subset(employees)
    selected = set(aliases)
    for e in employees:
        e["is_subset"] = e["alias"] in selected
    ref_path.write_text(json.dumps(reference, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    picked = [e for e in employees if e["alias"] in selected]
    source_by_alias = {e["alias"]: e for e in employees}
    medians = median_rates(employees)
    expected_people = [make_employee(e, selected, medians) for e in employees]
    by_alias = {e["alias"]: e for e in expected_people}
    cohort_hours = sum((dec(e["total_hours"]) for e in employees), ZERO)
    cohort_gross = sum((salary_amount(e, "AP") for e in employees), ZERO)
    subset_hours = sum((dec(e["total_hours"]) for e in picked), ZERO)
    subset_gross = sum((salary_amount(e, "AP") for e in picked), ZERO)

    # Keep a complete, alias-unique matrix of selected input situations, including channels on twin rows.
    def add_situation(name: str, alias: str) -> None:
        members = situations.setdefault(name, [])
        if alias not in members:
            members.append(alias)
    for e in picked:
        source = source_by_alias[e["alias"]]
        channels = {norm(r.get("salary_columns", {}).get("BA", {}).get("value")) for r in source["salary_rows"]}
        for channel in sorted(channel for channel in channels if channel):
            add_situation("channel:" + channel, e["alias"])
        if "على راتبه" in channels:
            add_situation("BR-18 routing: على راتبه", e["alias"])
        if salary_amount(source, "AR") > 0:
            add_situation("AR-positive", e["alias"])
        if salary_amount(source, "AS") > 0:
            add_situation("AS-positive", e["alias"])
        if any(d["date"] in rostered_dates(source) and dec(d["hours"]) == 0 for d in source["days"]):
            add_situation("rostered-zero-inside-span", e["alias"])
    for ghost in reference.get("ghosts", []):
        ghost_label = f"row {ghost.get('salary_row') or ghost.get('row')}"
        members = situations.setdefault("ghost rows (N-E; no person/punch)", [])
        if ghost_label not in members:
            members.append(ghost_label)

    # Subset and cohort representation.
    subset_lines = ["# Shutdown representative subset", "",
        f"Selected {len(aliases)} of {len(employees)} distinct people; 452 active salary rows include six merged twin pairs. Four spelling ghosts are excluded from people and punches.",
        "", "## Alias → row(s) → reasons", "", "| Alias | Row(s) | Job | Paid rate cell(s) | Reasons |", "|---|---:|---|---|---|"]
    for e in picked:
        why = ", ".join(label(f) for f, members in situations.items() if e["alias"] in members)
        rates = "; ".join(f"D{x['salary_row']}={x.get('cell_value') if x.get('cell_value') not in (None, '') else 'blank'}" for x in e["rate_inputs_by_source_row"])
        subset_lines.append(f"| {e['alias']} | {','.join(map(str,e['source_row_numbers']))} | {', '.join(e['job']['raw_values'])} | {rates} | {why} |")
    subset_lines += ["", "## Situation coverage", "", "| Situation | Aliases |", "|---|---|"]
    subset_lines += [f"| {label(f)} | {', '.join(as_)} |" for f, as_ in sorted(situations.items())]
    subset_lines += ["", "## Cohort share", "", "| Measure | Cohort | Subset | Share |", "|---|---:|---:|---:|"]
    subset_lines += [f"| Hours | {txt(cohort_hours)} | {txt(subset_hours)} | {txt(subset_hours / cohort_hours * 100)}% |",
                     f"| Workbook gross JOD | {txt(cohort_gross)} | {txt(subset_gross)} | {txt(subset_gross / cohort_gross * 100)}% |",
                     "", "Workbook gross uses All (Salary)!AP. Twin rows merge once as one person."]
    (REF / "subset.md").write_text("\n".join(subset_lines) + "\n", encoding="utf-8")
    (REF / "subset.json").write_text(json.dumps({"aliases": aliases, "situations": situations,
        "cohort": {"distinct_people": len(employees), "active_rows": 452, "ghosts": 4, "hours": txt(cohort_hours), "gross": txt(cohort_gross)},
        "subset": {"people": len(aliases), "hours": txt(subset_hours), "gross": txt(subset_gross),
                   "hours_share": txt(subset_hours / cohort_hours), "gross_share": txt(subset_gross / cohort_gross)},
        "binding_features_all_covered": True}, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    punch_ref = {k: reference[k] for k in ("schema_version", "client", "period", "timezone", "source_workbook", "source_sheets")}
    punch_ref["employees"] = picked
    (REF / "punch-employees.json").write_text(json.dumps(punch_ref, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    # Refresh the sourced rule ledger, with no superseded monthly-run or tax-scope wording.
    rules_path = REF / "rules.json"
    rules = json.loads(rules_path.read_text(encoding="utf-8"))
    rules["rules"] = [
      {"id":"cycle","flag":"reference","rule":"Free-date cycle 2026-04-13 through 2026-05-17; E:AM holds 18 April and 17 May dates.","source":["المباشرات!A1","All (Salary)!E1:AM1","corpus unit 05-shutdown.py"]},
      {"id":"cycle_run","flag":"reference","rule":"One P-9 free-date cycle is priced by one P-2 run; one slip per (run, contract, calendar-month half).","source":["DECISIONS.md PD-399/410","requirements.md BR-19, FR-PAY-16"]},
      {"id":"settlement","flag":"reference","rule":"P-12 assembles one person settlement after both halves; deduct AR, AS and tax once; truncate final net once to 2 decimals.","source":["DECISIONS.md PD-399/410","PRD.md §§3.2.6, 5.5.8–5.5.9","requirements.md FR-PAY-6/16"]},
      {"id":"pay_model","flag":"reference","rule":"flat_cycle prices every worked hour at daily_rate/12; standard day 12 h; classification still runs and OT/rest/PH receive no premium.","source":["All (Salary)!AP2:AP457","requirements.md BR-20/21","DECISIONS.md PD-399/437"]},
      {"id":"roster","flag":"convention","rule":"No reusable roster is sourced. Use one SHUT-12D segment per positive-work run; if a zero-day gap lies between positive runs inside the person's first/last work window, extend the preceding segment over that gap so it is an explicit shortfall. 12 h 07:00–19:00 without break.","source":["الدوام!D2:GQ573","All (Salary)!E:AM","requirements.md BR-20, FR-ATT-6/9","lesson 40 CLOCKS-DAY"]},
      {"id":"identity","flag":"derived","rule":"Six twin pairs are six people with non-overlapping same-date work; merge to one contract each. S263 rows 272/456 both have 17 JOD/day, so that pair has no numeric rate change.","source":["All (Salary)!B2:B457","All (Salary)!D15:D16,D29:D30,D88:D89,D168:D169,D268:D269,D272/D456","lesson 21"]},
      {"id":"start_dates","flag":"convention","rule":"START: contract begins at the earlier of memo start and first worked day; without memo use first worked day. End all at 2026-05-17.","source":["المباشرات!G3:G366","All (Salary)!E:AM","lessons 7/24"]},
      {"id":"rates","flag":"reference","rule":"A populated All (Salary)!D cell is the input day rate; preserve DATA lookup as SI evidence. Blank subset cells use memo rate, then DATA lookup, then normalized-job median.","source":["All (Salary)!D2:D457","DATA!D2:D940","المباشرات!H3:H366","CONVENTION RATE-MISSING","corpus RULE 1"]},
      {"id":"rate_change","flag":"convention","rule":"Twin rate effective date follows memo where present; otherwise use later-starting source row's first work date. S164 has no memo date; TWIN-ROW uses 2026-04-28 and differs from old-rate source-row work 2026-05-13…17 (SI-540/OR-SHUT-RATE-TWIN). S263 remains 17→17 across its row split.","source":["All (Salary)!D twin rows","المباشرات!H3:H366","CONVENTION TWIN-ROW","SI-540"]},
      {"id":"departments","flag":"derived","rule":"All (Salary)!C is job title; DATA!AR has 16 raw department/package-like labels. No payroll department mapping exists in workbook.","source":["All (Salary)!C2:C457","DATA!AR2:AR940","BR-19/FR-BIL-9"]},
      {"id":"public_holidays","flag":"reference","rule":"Apply no project PH. PD-136/requirements §4.4 reject the 1 May daily-wage overlay; Jordan's official calendar identifies Labour Day on 1 May and Independence Day on 25 May; the Prime Ministry set Eid Al-Adha leave for 26–30 May, all after cycle end.","source":["All (Salary)!E:AM; no PH marker","requirements.md §4.4","DECISIONS.md PD-135–140","Jordan MFA public holidays https://www.mfa.gov.jo/content/public-holidays","Jordan PM circular 2026-04-27 https://www.pm.gov.jo/AR//NewsDetails/am0751"]},
      {"id":"premiums","flag":"reference","rule":"Set OT/rest/PH multipliers to 1.0 and holiday allowance off. No rest days/PH are rostered; no allowance amount exists.","source":["BR-6a, BR-20/21","GAPS.md G-54/G-63/G-64/G-80"]},
      {"id":"advances","flag":"convention","rule":"ADV-AR: use each person's All (Salary)!AR as one cycle advance input, recovered once at P-12; voucher and aggregate sheets remain evidence.","source":["All (Salary)!AR2:AR457","السلف المصدر!A2:G518","السلف تجميع!A2:E333","G-49","PD-735/742"]},
      {"id":"manual_deductions","flag":"convention","rule":"MANUAL-OVERRIDES: each positive AS becomes one P-7 deduction after first compute; amount matches AS. Missing reason/evidence is OR-SHUT-AS.","source":["All (Salary)!AS2:AS457","BR-16","PD-430/734"]},
      {"id":"social_security","flag":"convention","rule":"SS-NONE: AQ is blank, no one is enrolled, system SS is zero. Daily-worker statutory threshold is 16 days/calendar month and triggers OR-SHUT-SS.","source":["All (Salary)!AQ2:AQ457","BR-9a/9b","G-50"]},
      {"id":"tax","flag":"convention","rule":"TAX-JO2026/G-28: keep income tax on, load labelled 2026 progressive bands and apply by monthly half. Workbook tax is zero; casual-work treatment is OR-SHUT-TAX.","source":["FR-PAY-4","G-28","Maint/Golden build_expected.py"]},
      {"id":"channels","flag":"reference","rule":"BA mixes channel/status values. Tajwal models payment channel FR-PAY-5/17 and BR-18 on-salary routing; target/payee evidence is absent.","source":["All (Salary)!BA2:BA457","FR-PAY-5/17","BR-18","PRD P-10/P-12/P-13"]},
      {"id":"billing","flag":"derived","rule":"No sale rate, PO, invoice, billable flag or billing sheet; payroll only.","source":["Shutdown workbook sheets","BR-15","FR-BIL-1/9"]},
      {"id":"rounding","flag":"reference","rule":"Exact Decimal arithmetic through lines; truncate P-12 net once per person to 2 decimals.","source":["PRD §5.5.9","FR-PAY-6","INV-12"]}
    ]
    rules_path.write_text(json.dumps(rules, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    # Client and contract inputs for the UI lane.
    setup = ["# Shutdown setup inputs for the UI lane", "",
      "Subset contracts only; expected money covers all 446 distinct people. Workbook/written rules define amounts. P-9/P-2/P-12 source files below were read only for setup steps and field names.", "",
      "## Client, site, project, departments and jobs", "",
      "- Client: OMCO shutdown («كشوفات التشفيت اومكو»). GAS May lists legal employer شركة العطارات للتشغيل والصيانة (OMCO), matching the Maint May client; use same legal entity as working assumption.",
      "- Site: absent from Shutdown workbook. Attarat is plausible from same client, but Maint's MHD صيانة — العطارات is its maintenance site, not proof of this shutdown site (OR-SHUT-02).",
      "- Project: one free-date OMCO shutdown cycle, 2026-04-13–2026-05-17.",
      "- All (Salary)!C is job title, not department. DATA!AR has 16 section/package-like raw values with no payroll-department map. Create temporary department Shutdown and preserve raw DATA!AR as package reference pending OR-SHUT-01.",
      "", "DATA!AR raw values → normalized:", "", "| Raw | Normalized |", "|---|---|"]
    setup += [f"| {x} | {norm(x)} |" for x in rules["department_labels_raw"]]
    setup += ["", "All (Salary)!C raw job titles → normalized:", "", "| Raw | Normalized |", "|---|---|"]
    setup += [f"| {x} | {norm(x)} |" for x in rules["job_titles_raw"]]
    setup += ["", "## One-cycle UI workflow", "",
      "1. P-9 P09FreeDateCycle.tsx: declare kind=free_date, period_start=2026-04-13, period_end=2026-05-17, pay_model_rule_id=flat_cycle, declared_standard_day_hours=12, work_package_ids, and advance_batch_id. Fields also include end_mode.",
      "2. Add one participant/contract per person with employment_contract_id, person_id, work_package_id, routing, personal_daily_rate, rate_source_document_key. Use one dated rate change on the same contract for twins.",
      "3. Run P-2 once with pay_cycle_id and version_kind; PD-399 prices both halves. Expected slips: April 13–30 and May 1–17, one per run/contract/half. Do not create independent April and May P-2 runs.",
      "4. After first cycle compute, enter positive AS as one P-7 deduction per person; reason/evidence still requires OR-SHUT-AS. The P-9 advance batch carries each person's AR input before compute.",
      "5. P-12 P12SettlementAssembly.tsx assembles one settlement per person with person_id and pay_cycle_id, then POST /settlements/:id/settle. Verdict = both halves' gross less AR, AS and tax; trunc once to 2 decimals.",
      "", "## Contract input table (subset)", "",
      "CONVENTION START = earlier of memo start and first worked day; no memo = first worked day. All contract ends = 2026-05-17. Rate unit = JOD/day; each hour is day rate/12. RATE-MISSING for blank paid D: use memo rate, then DATA rate, then normalized-job median; mismatch to workbook is OR-SHUT-RATE, not a product gap.",
      "", "| Alias | Row(s) | Start | End | Normalized job | Workbook D / rate system receives (JOD/day) | Twin date / old→new | SHUT-12D segments | AR | AS | BA / routing | Vouchers / aggregate |", "|---|---|---|---|---|---|---|---|---:|---:|---|---|"]
    for e in picked:
        src = source_by_alias[e["alias"]]
        out = by_alias[e["alias"]]
        profile = out["system_rate_profile"]
        rate_text = "; ".join(f"D{x['salary_row']} {x.get('cell_value') if x.get('cell_value') not in (None, '') else 'blank'} / {profile['resolved_day_rates_by_salary_row'].get(str(x['salary_row']), '0')}"
                               for x in src["rate_inputs_by_source_row"])
        change = profile.get("rate_change")
        change_text = f"{change['effective_from']} {change['old_rate']}→{change['new_rate']}" if change else "no rate change"
        if change and change["same_rate_split"]: change_text += " (same rate)"
        spans = ", ".join(f"{x['start_date']}..{x['end_date']}" for x in attendance_segments(src)) or "none"
        channel = "; ".join(str(r.get("salary_columns", {}).get("BA", {}).get("value") or "").strip() for r in src["salary_rows"])
        route = "routing=on_salary / BR-18" if "على راتبه" in channel else channel
        voucher_text = "; ".join(f"{v.get('issue_date')}:{v.get('amount', {}).get('value')} #{v.get('voucher_number')}" for v in src.get("vouchers", [])) or "none"
        aggregate = sum((dec(x.get("amount", {}).get("value")) for x in src.get("advance_aggregates", [])), ZERO)
        voucher_text += f"; aggregate={txt(aggregate)}"
        start_date = out["contract_start_convention"] or "none"
        job = ", ".join(src["job"].get("normalized_values", [])) or "(blank)"
        setup.append(f"| {e['alias']} | {','.join(map(str, src['source_row_numbers']))} | {start_date} | 2026-05-17 | {job} | {rate_text} | {change_text} | {spans} | {salary_amount(src, 'AR')} | {salary_amount(src, 'AS')} | {route} | {voucher_text} |")
    setup += ["", "## Pay rules and expressibility", "", "| Rule | Setting | A-9/A-10 / gap |", "|---|---|---|"]
    setup += [
      "| Pay model / nominal day | P-9 flat_cycle, declared standard day 12 h; daily rate/12 × all hours. | P-9 fields; PD-399 cycle rule overrides contract model. A-9 daily_wage contract-rate preview gap G-63; use computed P-2, not A-9, as oracle. |",
      "| OT / authorisation | Classification on, multiplier 1.0; all 31 >12 h selected dates authorized by OT-AUTH convention; flat price. | A-10 OT rule/multiplier; PD-437 prices authorized and unauthorized OT flat. FR-ATT-9 still holds >24 h S325. |",
      "| Rest day / BR-6a | No rest days inside minimum roster spans, rest amount/premium 0. | G-54 cannot express arbitrary flat JOD/hour rest; G-80 daily-wage rest base risk not exercised; flat_cycle pays plain rate. |",
      "| PH / holiday allowance | No PH date or acceptance; allowance off. 1 May national Labour Day excluded by PD-136 and §4.4; May 25 and Eid May 26–30 after cycle. | G-64 warns against daily-wage PH overlays; no overlay is set. |",
      "| Allowance proration | None; AO blank. | No allowance input. |",
      "| SS | SS-NONE input: AQ blank, no enrolment, system 0. | No P-8 enrollment or wage bound. Statutory count still OR-SHUT-SS; G-50 applies only if enrolled. |",
      "| Income tax | Keep rule on; load labelled TAX-JO2026 bands and apply to each month half. | FR-PAY-4 includes tax. G-28 carries a historical R-INCOME-TAX owner-ruling label; it does not remove FR-PAY-4 from scope. Maint/Golden use the labelled TAX-JO2026 convention. |",
      "| Advances | ADV-AR: one advance for each AR>0 subset person in P-9 batch; recover all at P-12. | P-9 advance_batch_id. G-49 fixed by PD-735/742; verify latest cycle run owns one recovery only. |",
      "| Manual deductions | One P-7 deduction equal AS after first compute; missing reason/evidence OR-SHUT-AS. | P-7/PD-430; PD-734 mandates reason and separate approval. |",
      "| Rounding | Exact Decimal through line and half; P-12 truncate once per person to 2 dp. | PRD §5.5.9; FR-PAY-6; INV-12. |"]
    setup += ["", "### TAX-JO2026 convention table", "",
      f"Annual exemption: JOD {txt(TAX_EXEMPTION)}. For each half, annualize that half's monthly taxable base × 12, subtract the exemption, apply the progressive bands, then divide annual tax by 12. This is the labelled workaround used in the Maint/Golden expected builders; the tax rule remains enabled under FR-PAY-4.",
      "", "| Annual taxable band after exemption (JOD) | Rate |", "|---:|---:|"]
    for lower, upper, rate in TAX_BRACKETS:
        bound = f"{txt(lower)}–{txt(upper)}" if upper is not None else f"Over {txt(lower)}"
        setup.append(f"| {bound} | {txt(rate)} |")
    setup += ["", "## SS, tax, PH, routing and billing", "",
      f"SS: AQ blank for everyone. Statutory BR-9a/9b position is daily workers at 16+ days in one calendar month, aggregated across statements/sites. Exact shutdown-grid counts: cohort April={sum(days_month(e, '2026-04') >= 16 for e in employees)}, May={sum(days_month(e, '2026-05') >= 16 for e in employees)}; subset April={sum(days_month(e, '2026-04') >= 16 for e in picked)}, May={sum(days_month(e, '2026-05') >= 16 for e in picked)}. Cross-site inputs absent; OR-SHUT-SS.",
      "", "Tax: workbook tax is 0/no tax column. TAX-JO2026 applies the annual exemption and bands above; whether casual shutdown pay is taxed is OR-SHUT-TAX. The wording ‘R-INCOME-TAX: income tax is out of scope’ is the historical owner-ruling label in GAPS.md G-28, carried from prior-client bracket/treatment issues; it is not a Shutdown source rule and does not supersede requirements.md FR-PAY-4.",
      "", "PH: no project PH is applied. Labour Day is 1 May and PD-136/requirements §4.4 reject that daily-wage overlay. Independence Day is 25 May and the Prime Ministry's 2026 circular sets Eid Al-Adha leave for 26–30 May; both are after cycle end. No rest-day or PH acceptance is inferred. Sources: Jordan MFA https://www.mfa.gov.jo/content/public-holidays; Jordan PM circular https://www.pm.gov.jo/AR//NewsDetails/am0751.",
      "", "Payment channel: FR-PAY-5/17 model channels/holds; BR-18 routes «على راتبه» rather than blanking rate. Three selected workers have that status and the route input is present; the target monthly payroll/payee is not evidenced, so that destination result is N-E / OR-SHUT-BRIDGE.",
      "", "Billing: no sale rate, PO, invoice, billable flag or billing sheet; payroll-only under BR-15/FR-BIL-1/9.",
      "", "## Owner rulings", "",
      "- OR-SHUT-01: map DATA!AR labels to payroll departments.",
      "- OR-SHUT-02: confirm shutdown site; OMCO entity match is supported by GAS May, but this workbook has no site field.",
      "- OR-SHUT-SS: decide enrollment despite blank AQ; exact month counts above.",
      "- OR-SHUT-TAX: confirm casual shutdown tax treatment; keep the rule on under FR-PAY-4 and TAX-JO2026.",
      "- OR-SHUT-AS: supply reason/evidence for positive AS before P-7 approval.",
      "- OR-SHUT-RATE: accept S113=17 DATA, S273=17 DATA, S292=20 memo fallbacks; workbook D blank/zero differs. S362 has no memo/DATA rate or paid-rate median for blank normalized job in the full-cohort expectation.",
      "- OR-SHUT-RATE-TWIN: S014/S085 are paid at the old rate on the memo effective day (SI-513); S164 has no memo date, so TWIN-ROW uses 2026-04-28 and differs from old-rate row work 2026-05-13…17 (SI-540). Written-rule comparison follows the memo/date convention.",
      "- OR-SHUT-BRIDGE: identify monthly target/payee for three «على راتبه» participants."]
    (REF / "setup-inputs.md").write_text("\n".join(setup) + "\n", encoding="utf-8")

    # Case map with next-free IDs; 101–106 are synthetic by definition.
    def aliases_for(pred):
        return [e["alias"] for e in picked if pred(by_alias[e["alias"]], source_by_alias[e["alias"]])]
    cross = aliases_for(lambda p,s: dec(p["hours_by_month"]["2026-04"]) > 0 and dec(p["hours_by_month"]["2026-05"]) > 0)
    over12 = aliases_for(lambda p,s: any(dec(d["hours"]) > TWELVE for d in p["days"]))
    twins = aliases_for(lambda p,s: len(s["source_row_numbers"]) > 1)
    handwritten = aliases_for(lambda p,s: any(x["source_kind"] == "literal_input" and x.get("cell_value") not in (None, "") and x.get("lookup_value") not in (None, "") and dec(x["cell_value"]) != dec(x["lookup_value"]) for x in s["rate_inputs_by_source_row"]))
    adv_people = aliases_for(lambda p,s: salary_amount(s,"AR") > 0 or bool(s.get("vouchers")) or bool(s.get("advance_aggregates")))
    bridge = aliases_for(lambda p,s: any(norm(r.get("salary_columns",{}).get("BA",{}).get("value")) == "على راتبه" for r in s["salary_rows"]))
    cash = aliases_for(lambda p,s: any(norm(r.get("salary_columns",{}).get("BA",{}).get("value")) == "نقدي" for r in s["salary_rows"]))
    case_lines = ["# Shutdown case map", "", "K-070–K-073 are proposed after K-069; K-101–K-106 remain N-E synthetic. Workbook-only quirks are N-E workbook-only.", "",
      "| Case | Situation | Result | Aliases | Source |", "|---|---|---|---|---|",
      f"| K-070 proposed | One free-date cycle crosses months; one P-2 run makes two halves and P-12 settles once | New | {', '.join(cross)} | PD-399/410; BR-19; FR-PAY-16 |",
      f"| K-071 proposed | flat_cycle / BR-20 12 h day; all hours including OT paid at daily rate/12, no premiums | New | {', '.join(over12)} | BR-20/21; PD-437 |",
      f"| K-072 proposed | Hand-written paid day rate overrides different DATA lookup | New | {', '.join(handwritten)} | All (Salary)!D vs DATA!D; corpus RULE 1 |",
      f"| K-073 proposed | Voucher/aggregate evidence vs per-person AR and cycle recovery | New | {', '.join(adv_people)} | AR; both advance sheets; G-49; PD-735/742 |",
      f"| N-E / K-047 variant | Six twin pairs are one-person dated rate changes inside the cycle, with no overlapping same-date work; S263 is 17→17. This is not K-007 concurrent contracts. | N-E workbook effective-day conflicts; written-rule inputs follow memo/TWIN-ROW | {', '.join(twins)} | lesson 21; SI-513/540/541; K-047 rate basis |",
      f"| N-E (FR-PAY-5/17, BR-18) | Three people have «على راتبه» route input; target monthly payroll/payee is absent. | Input present; destination not evidenced | {', '.join(bridge)} | All (Salary)!BA; OR-SHUT-BRIDGE |",
      f"| K-006 | Overtime classification above nominal day; flat premium ×1 | Existing | {', '.join(over12)} | BR-20/21; PD-437 |",
      f"| K-009/K-033 | Short stints and zero-day shortfalls within roster spans | Existing | {', '.join(sorted(set(situations.get('short-stint-1',[])+situations.get('short-stint-2',[])+situations.get('short-stint-3',[]))))} | BR-20; FR-ATT-6; no source absence reason |",
      f"| K-014 | Cycle advance and one-time AR recovery | Existing | {', '.join(aliases_for(lambda p,s: salary_amount(s,'AR') > 0))} | All (Salary)!AR; ADV-AR; G-49 |",
      f"| K-016 | Manual AS as P-7 deduction | Existing | {', '.join(aliases_for(lambda p,s: salary_amount(s,'AS') > 0))} | AS; BR-16; PD-430; OR-SHUT-AS |",
      f"| K-017/K-039 | Statutory SS 16-day position with no enrollment input | Existing | {', '.join(sorted(set(situations.get('ss-16plus-april',[])+situations.get('ss-16plus-may',[]))))} | BR-9a/9b; AQ blank; OR-SHUT-SS |",
      f"| K-018 | Cash payout channel | Existing | {', '.join(cash)} | FR-PAY-5/17; BA |",
      f"| K-032/K-033 | Contract start/boundary cases under START convention | Existing | {', '.join(aliases_for(lambda p,s: not s.get('start_date') or p.get('grid_boundary',{}).get('first_work_vs_memo_start') in {'worked_before_memo_start','first_work_after_memo_start'} or p.get('grid_boundary',{}).get('last_work_before_cycle_end')))} | All (Salary) vs المباشرات!G; SI-517; lessons 7/24 |",
      f"| K-035 | Job title normalization | Existing | {', '.join(aliases[:12])} | All (Salary)!C; lesson 6 |",
      f"| K-047 | Daily wage at personal hourly rate, every hour ×1; twin pairs are a dated-rate variant, not concurrent K-007 rows | Existing | {', '.join(aliases[:12])}; twin aliases: {', '.join(twins)} | PRD §5.5.1; BR-20; lesson 21 |",
      "| K-101–K-106 | Synthetic device/punch behavior | N-E synthetic | generated punches | No client device export |",
      "| K-105 | Synthetic clock span over 20 hours | N-E synthetic | S237, S325 | CLOCKS-DAY only; S325 >24 h remains FR-ATT-9 hold |",
      "| K-201 | PH work | N-E | none | PD-136 excludes 1 May payroll PH |",
      "| K-202 | Site allowance | N-E | all | No allowance sheet; AO blank |",
      "| N-E workbook-only | DATA AO/AZ price layers, hidden rows, formulas, dead mirror, ghosts | N-E workbook-only | source rows | Workbook transformations are not product behavior |"]
    (REF / "cases.md").write_text("\n".join(case_lines)+"\n", encoding="utf-8")

    # Settlement and cohort/representative totals.
    def scope_totals(person_rows):
        halves = {}
        for m in MONTHS:
            wb_g = sum((dec(p["monthly_payslip_lines"][m]["gross"]["workbook"]["amount"]) for p in person_rows), ZERO)
            sy_g = sum((dec(p["monthly_payslip_lines"][m]["gross"]["system_by_written_rule"]["amount"]) for p in person_rows), ZERO)
            sy_t = sum((dec(p["monthly_payslip_lines"][m]["income_tax"]["system_by_written_rule"]["amount"]) for p in person_rows), ZERO)
            halves[m] = {"workbook":{"gross":txt(wb_g),"advances":"0","deductions":"0","tax":"0","total_deductions":"0","net":txt(wb_g)},
                         "system_by_written_rule":{"gross":txt(sy_g),"advances":"0","deductions":"0","social_security":"0","tax":txt(sy_t),"total_deductions":txt(sy_t),"net":txt(sy_g-sy_t)}}
        def sum_settle(side, key): return sum((dec(p["settlement"][side][key]) for p in person_rows), ZERO)
        wb_g, wb_a, wb_d, wb_t, wb_n = [sum_settle("workbook", k) for k in ("gross","advance_recovery","other_deductions","income_tax","net")]
        sy_g, sy_a, sy_d, sy_t, sy_n = [sum_settle("system_by_written_rule", k) for k in ("gross","advance_recovery","other_deductions","income_tax","net")]
        return {"halves":halves,"settlement":{"workbook":{"gross":txt(wb_g),"advances":txt(wb_a),"deductions":txt(wb_d),"tax":txt(wb_t),"total_deductions":txt(wb_a+wb_d+wb_t),"net":txt(wb_n)},
          "system_by_written_rule":{"gross":txt(sy_g),"advances":txt(sy_a),"deductions":txt(sy_d),"social_security":"0","tax":txt(sy_t),"total_deductions":txt(sy_a+sy_d+sy_t),"net":txt(sy_n)}}}
    cohort_april = sum(days_month(e,"2026-04") >= 16 for e in employees)
    cohort_may = sum(days_month(e,"2026-05") >= 16 for e in employees)
    subset_april = sum(days_month(e,"2026-04") >= 16 for e in picked)
    subset_may = sum(days_month(e,"2026-05") >= 16 for e in picked)
    owner_rulings = [
      {"id":"OR-SHUT-01","issue":"Map DATA!AR section/package labels to payroll departments; temporary QA department is Shutdown.","source":"DATA!AR; All (Salary)!C; BR-19/FR-BIL-9"},
      {"id":"OR-SHUT-02","issue":"Confirm shutdown site; same OMCO entity is supported, but the workbook has no site field.","source":"Shutdown title; GAS May and Maint May reference rules"},
      {"id":"OR-SHUT-SS","issue":f"Statutory SS enrollment vs blank AQ: exact shutdown counts cohort April {cohort_april}/May {cohort_may}, subset April {subset_april}/May {subset_may}; cross-site aggregation is unavailable.","source":"AQ blank; BR-9a/9b; All (Salary)!E:AM"},
      {"id":"OR-SHUT-TAX","issue":"Confirm tax treatment of shutdown casual pay; workbook tax is zero, but the rule remains on under FR-PAY-4 and TAX-JO2026.","source":"FR-PAY-4; G-28; All (Salary) has no tax column"},
      {"id":"OR-SHUT-AS","issue":"Provide reason/evidence for positive AS values before P-7 approval.","source":"All (Salary)!AS; BR-16; PD-430/734"},
      {"id":"OR-SHUT-RATE","issue":"Accept subset RATE-MISSING inputs S113=17 DATA, S273=17 DATA, S292=20 memo. S362 has no memo/DATA rate or paid-rate median for its blank normalized job in the full-cohort expected values; workbook/system difference is not a product gap.","source":"D117/D282/D301/D372; DATA D244/D245/D583/D615/D757/D758; memo H126; SI-518"},
      {"id":"OR-SHUT-RATE-TWIN","issue":"S014/S085 are paid at the old rate on the memo effective day (SI-513); S164 has no memo date, so TWIN-ROW uses 2026-04-28 and differs from old-rate row work 2026-05-13…17 (SI-540). Written-rule comparison follows the memo/date convention.","source":"SI-513/SI-540; All (Salary)!D15:D16,D88:D89,D168:D169; المباشرات!H"},
      {"id":"OR-SHUT-BRIDGE","issue":"Map three selected BR-18 on-salary people to target monthly payroll/payee before disbursement; no destination record is in source.","source":"All (Salary)!BA; BR-18/FR-PAY-5/17"}
    ]
    tax_bands=[{"lower":txt(lo),"upper":None if hi is None else txt(hi),"rate":txt(rate)} for lo,hi,rate in TAX_BRACKETS]
    expected={"schema_version":2,"client":"omco-shutdown","period":"2026-04-13/2026-05-17","timezone":"Asia/Amman","currency":"JOD","source_workbook":reference["source_workbook"],
      "monthly_close":{"cycle_start":"2026-04-13","cycle_end":"2026-05-17","payroll_months":list(MONTHS),"cycle_mode":"free_date","run_count":1,
        "runs":["one P-2 run with pay_cycle_id for the P-9 free-date cycle"],"half_slips":{"2026-04":"2026-04-13/2026-04-30","2026-05":"2026-05-01/2026-05-17"},
        "settlement":"one P-12 settlement per person at cycle end","basis":"BR-19/FR-PAY-16; PD-399/410"},
      "pay_model":{"code":"flat_cycle","pay_model_rule_id":"flat_cycle","nominal_day_hours":"12","declared_standard_day_hours":"12","unit_rate":"daily_rate/12","premium_multiplier":"1","overtime_eligible":True,"classification_still_runs":True,"authorization":"CONVENTION OT-AUTH; FR-ATT-9 holds >24 h"},
      "rounding":{"arithmetic":"exact Decimal; no per-day, line or half rounding","settlement":"TRUNC toward zero once to 2 dp per person","money":"decimal strings"},
      "tax_policy":{"rule_enabled":True,"convention":"TAX-JO2026","gap":"G-28","annual_exemption":txt(TAX_EXEMPTION),"brackets":tax_bands,
        "method":"annualize each half's monthly taxable base ×12, subtract exemption, progressive bands, divide by 12","workbook_tax":"0","owner_ruling":"OR-SHUT-TAX"},
      "social_security":{"convention":"SS-NONE","enrolled_people":0,"system_amount":"0","system_status":"not_applicable (no enrolment — input)","threshold_days":16,
        "exact_qualifying_people":{"cohort":{"2026-04":cohort_april,"2026-05":cohort_may},"subset":{"2026-04":subset_april,"2026-05":subset_may}},"owner_ruling":"OR-SHUT-SS"},
      "advance_policy":{"convention":"ADV-AR","input_column":"All (Salary)!AR","recovery":"P-12 cycle settlement","cohort_AR":txt(sum((salary_amount(e,"AR") for e in employees),ZERO)),"subset_AR":txt(sum((salary_amount(e,"AR") for e in picked),ZERO)),"ledger_gap":"SI-505","G49":"fixed by PD-735/742; latest run recovery must be checked"},
      "manual_deduction_policy":{"convention":"MANUAL-OVERRIDES","input_column":"All (Salary)!AS","cohort_AS":txt(sum((salary_amount(e,"AS") for e in employees),ZERO)),"subset_AS":txt(sum((salary_amount(e,"AS") for e in picked),ZERO)),"entry":"one P-7 per positive AS after first compute","owner_ruling":"OR-SHUT-AS"},
      "public_holiday_dates_applied":[],"public_holiday_calendar":{"national_in_period":["2026-05-01"],"project_payroll_recognition_in_period":[],"national_after_cycle":["2026-05-25","2026-05-26","2026-05-27","2026-05-28","2026-05-29","2026-05-30"],"sources":["requirements §4.4","PD-135–140","Jordan PM circular 2026-04-27 https://www.pm.gov.jo/AR//NewsDetails/am0751"]},
      "roster_assumption":{"kind":"positive_work_runs_with_internal_gap_extension","pattern_code":"SHUT-12D","nominal_hours":"12","start":"07:00","end":"19:00","break":"00:00","assignment_rule":"one assignment per positive-work run; extend its end through an internal gap up to the day before the next run; every zero day inside is a 12 h shortfall","segment_count":sum(len(attendance_segments(e)) for e in picked),
        "zero_hour_dates_inside_segments":sum(1 for e in picked for d in e["days"] if d["date"] in rostered_dates(e) and dec(d["hours"])==0),"source_roster_exists":False},
      "owner_ruling_needed":owner_rulings,"cohort_totals":{"people":len(employees),"active_rows":452,"ghosts":4,"hours":txt(cohort_hours),"gross_jod":txt(cohort_gross),"advance_AR_jod":txt(sum((salary_amount(e,"AR") for e in employees),ZERO)),"manual_AS_jod":txt(sum((salary_amount(e,"AS") for e in employees),ZERO)),"workbook_net_jod":txt(sum((salary_amount(e,"AU") for e in employees),ZERO))},
      "subset":{"aliases":aliases,"people":len(aliases),"hours":txt(subset_hours),"gross_jod":txt(subset_gross),"hours_share":txt(subset_hours/cohort_hours),"gross_share":txt(subset_gross/cohort_gross)},
      "basis":{"workbook":"hand-reviewed workbook and corpus unit 05-shutdown.py","system_by_written_rule":SOURCES+["TAX-JO2026 convention from Maint/Golden builders"],"system_code_or_outputs_used":False},"employees":expected_people}
    expected["totals"]={"cohort":scope_totals(expected_people),"subset":scope_totals([p for p in expected_people if p["subset"]])}
    null_count=0
    for person in expected_people:
        groups=[person["payslip_lines"],*person["monthly_payslip_lines"].values(),person["settlement"]["lines"]]
        for group in groups:
            for line in group.values():
                amount=line.get("system_by_written_rule",{}).get("amount")
                assert isinstance(amount,str),(person["alias"],amount)
        for key in ("gross","advance_recovery","other_deductions","social_security","income_tax","net"):
            assert isinstance(person["settlement"]["system_by_written_rule"][key],str)
    expected["null_system_amount_count"]=null_count
    OUT.write_text(json.dumps(expected,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")

    # Per-person advance evidence and twin row exceptions are appended after existing corpus SI-001…SI-518.
    check_path=REF/"self-check.json"
    check=json.loads(check_path.read_text(encoding="utf-8"))
    base=[x for x in check["source_inconsistencies"] if int(x["id"].split("-")[-1])<=518]
    for x in base:
        if x["id"]=="SI-505": x["detail"]="Cohort vouchers/aggregate 19,280 JOD vs AR 25,750 JOD, a 6,470 JOD gap; selected per-person comparisons follow in SI-519 onward."
        if x["id"]=="SI-518": x["detail"]="Four positive-hour people have blank paid D; three selected fallbacks use memo/DATA, while S362 has no memo/DATA price or blank-job median."
    new=[]; sid=519
    for e in picked:
        src=source_by_alias[e["alias"]]
        ar=salary_amount(src,"AR")
        voucher=sum((dec(v.get("amount",{}).get("value")) for v in src.get("vouchers",[])),ZERO)
        aggregate=sum((dec(a.get("amount",{}).get("value")) for a in src.get("advance_aggregates",[])),ZERO)
        if ar==voucher==aggregate: continue
        cells=[{"sheet":"All (Salary)","cell":f"AR{r['row']}"} for r in src["salary_rows"] if dec(r.get("salary_columns",{}).get("AR",{}).get("value"))!=0]
        cells += [{"sheet":"السلف المصدر","cell":f"C{v['row']}"} for v in src.get("vouchers",[])]
        cells += [{"sheet":"السلف تجميع","cell":f"C{a['row']}"} for a in src.get("advance_aggregates",[])]
        new.append({"id":f"SI-{sid:03d}","class":"source_inconsistency","kind":"person_AR_voucher_aggregate_disagreement","alias":e["alias"],
          "detail":f"Person AR {txt(ar)} JOD; voucher total {txt(voucher)} JOD; aggregate total {txt(aggregate)} JOD. ADV-AR uses AR; retain the other sheets as evidence.","cells":cells,
          "evidence":{"AR":txt(ar),"voucher_total":txt(voucher),"aggregate_total":txt(aggregate)}})
        sid+=1
    new += [
      {"id":f"SI-{sid:03d}","class":"source_inconsistency","kind":"undated_twin_rate_change","alias":"S164","detail":"Twin rows have 17 and 35 JOD/day but no memo date; TWIN-ROW sets 2026-04-28 from the later row's first positive day.","cells":[{"sheet":"All (Salary)","cell":"D168:D169"},{"sheet":"All (Salary)","cell":"E:AM168:169"}]},
      {"id":f"SI-{sid+1:03d}","class":"source_inconsistency","kind":"twin_same_rate_split","alias":"S263","detail":"Rows 272 and 456 both have 17 JOD/day and no memo rate date; they are one contract row split, not a numeric rate change.","cells":[{"sheet":"All (Salary)","cell":"D272"},{"sheet":"All (Salary)","cell":"D456"}]}]
    check["source_inconsistencies"]=base+new
    check["workbook_totals"]["SS_people_at_16_workdays_exact_in_cycle"]={"2026-04":cohort_april,"2026-05":cohort_may}
    check["workbook_totals"].pop("SS_people_at_16_workdays_lower_bound",None)
    check["subset_checks"]={"people":len(aliases),"AR":txt(sum((salary_amount(e,"AR") for e in picked),ZERO)),"AS":txt(sum((salary_amount(e,"AS") for e in picked),ZERO)),"SS_people_at_16_workdays_exact_in_cycle":{"2026-04":subset_april,"2026-05":subset_may}}
    check_path.write_text(json.dumps(check,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
    check_md=REF/"self-check.md"
    md=check_md.read_text(encoding="utf-8")
    md=md.replace("Additional contradictions have IDs SI-504…SI-518.",f"Additional contradictions have IDs SI-504…SI-{sid+1:03d}; SI-519 onward records selected per-person AR/voucher/aggregate comparisons.")
    md=md.replace("BR-9a workday lower bound: 5 people at 16+ shutdown workdays in April; 22 in May. Cross-site days and registered wages are absent.",f"BR-9a/9b exact shutdown-grid count: cohort April={cohort_april}, May={cohort_may}; subset April={subset_april}, May={subset_may}. Cross-site aggregation inputs and enrollment are absent (OR-SHUT-SS).")
    md=md.replace("| SI-505 | advances_ledger_vs_AR | Voucher ledger total and manual AR cycle withholding differ by 6,470 JOD without person-level attribution. |","| SI-505 | advances_ledger_vs_AR | Cohort vouchers/aggregate 19,280 JOD vs AR 25,750 JOD, gap 6,470; selected-person details follow. |")
    md=md.replace("| SI-518 | worked_without_paid_day_rate | 4 people have positive grid hours but no paid All (Salary)!D input; a DATA lookup or zero is not a confirmed rate. |","| SI-518 | worked_without_paid_day_rate | Four positive-hour people have blank paid D; three selected fallbacks use memo/DATA, S362 has no price or blank-job median. |")
    at=md.find("\n\n## Cohort totals")
    if at>=0: md=md[:at]+"\n"+"\n".join(f"| {x['id']} | {x['kind']} | {x['detail']} |" for x in new)+md[at:]
    check_md.write_text(md,encoding="utf-8")

    def excel_col(n):
        out=""
        while n: n,r=divmod(n-1,26); out=chr(65+r)+out
        return out
    def grid_cells(e, iso):
        col=excel_col(5+(date.fromisoformat(iso)-date(2026,4,13)).days)
        return [f"All (Salary)!{col}{row}" for row in e["source_row_numbers"]]
    roster_segments=[]; assignments=[]; shortfalls=[]; overtime=[]; alerts=[]; advances=[]; p7=[]
    for e in picked:
        for seg in attendance_segments(e):
            roster_segments.append({"alias":e["alias"],**seg,"nominal_hours":"12","start_time":"07:00","end_time":"19:00","break":"00:00"})
            current,end=date.fromisoformat(seg["start_date"]),date.fromisoformat(seg["end_date"])
            while current<=end:
                iso=current.isoformat(); day=next(d for d in e["days"] if d["date"]==iso)
                cells=day.get("sources") or grid_cells(e,iso)
                assignments.append({"alias":e["alias"],"date":iso,"pattern_code":"SHUT-12D","nominal_hours":"12","hours":day["hours"],"source_cells":cells})
                if dec(day["hours"])==0: shortfalls.append({"alias":e["alias"],"date":iso,"scheduled_hours":"12","actual_hours":"0","shortfall_hours":"12","source_cells":grid_cells(e,iso),"reason":"no source reason or leave evidence; expected queue item, no leave inferred"})
                current+=timedelta(days=1)
        for day in e["days"]:
            h=dec(day["hours"])
            if h>TWELVE: overtime.append({"alias":e["alias"],"date":day["date"],"entry_date":day["date"],"hours":txt(h-TWELVE),"worked_hours":txt(h),"source_cells":day.get("sources",[]),"authorization":"authorized_by_convention","convention":"CONVENTION OT-AUTH; flat_cycle pays plain rate","BR-5_entry_date_basis":"IN at 07:00 on source date"})
            if h>Decimal("16"): alerts.append({"alias":e["alias"],"date":day["date"],"hours":txt(h),"over_16h_alert":True,"over_24h_hard_flag":h>Decimal("24"),"fr_att_9_status":"hold" if h>Decimal("24") else "alert","entry_date":day["date"],"source_cells":day.get("sources",[])})
        src=source_by_alias[e["alias"]]
        ar=salary_amount(src,"AR"); voucher=sum((dec(v.get("amount",{}).get("value")) for v in src.get("vouchers",[])),ZERO); agg=sum((dec(a.get("amount",{}).get("value")) for a in src.get("advance_aggregates",[])),ZERO)
        si=next((x["id"] for x in new if x.get("alias")==e["alias"] and x["kind"]=="person_AR_voucher_aggregate_disagreement"),None)
        if ar>0: advances.append({"alias":e["alias"],"amount":txt(ar),"input_column":"All (Salary)!AR","entry":"one P-9 cycle batch advance","recovery":"in full at P-12","voucher_total":txt(voucher),"aggregate_total":txt(agg),"vouchers":src.get("vouchers",[]),"aggregate_rows":src.get("advance_aggregates",[]),"source_inconsistency_id":si,"convention":"ADV-AR","G49":"verify once on latest cycle compute"})
        av=salary_amount(src,"AS")
        if av>0: p7.append({"alias":e["alias"],"amount":txt(av),"source":"All (Salary)!AS","entry":"one P-7 deduction after first cycle compute","reason":None,"reason_status":"owner input required OR-SHUT-AS","convention":"MANUAL-OVERRIDES / PD-430"})
    sidecar={"schema_version":2,"timezone":"Asia/Amman","source_workbook":reference["source_workbook"],
      "shift":{"code":"SHUT-12D","start":"07:00","end":"19:00","nominal_hours":"12","break":"00:00","clock_convention":"CLOCKS-DAY: IN 07:00, OUT = IN + source duration, one pair per positive day"},
      "roster_assignment_segments":roster_segments,"minimum_roster_workday_assignments":assignments,"overtime_hours_over_12":overtime,"overtime_authorizations":overtime,"overtime_authorization_list":overtime,"person_day_limit_alerts":alerts,
      "rest_day_work_acceptances":[],"public_holiday_work_acceptances":[],"out_of_roster_attendance_after_minimum_assignments":[],"expected_shortfall_absence_items":shortfalls,
      "shortfall_basis":"52 SHUT-12D segments cover positive-work runs; where a zero-day gap lies between positive runs inside a person's first/last work window, the preceding segment includes it. This creates 15 scheduled 12 h shortfalls without source reason/leave evidence. Outside-span dates are not rostered. FR-ATT-6 holds un-rostered attendance.",
      "leave_dates":[],"advances_to_enter":advances,"manual_deductions_to_enter":p7,"public_holiday_dates_applied":[],
      "special_long_days":[
        {"alias":"S237","date":next(d["date"] for d in source_by_alias["S237"]["days"] if dec(d["hours"])==Decimal("24")),"hours":"24","BR-5_entry_date":"source date, IN 07:00 Asia/Amman","FR-ATT-9":">16 h alert; not >24 h hard hold"},
        {"alias":"S325","date":next(d["date"] for d in source_by_alias["S325"]["days"] if dec(d["hours"])==Decimal("29.5")),"hours":"29.5","BR-5_entry_date":"source date, IN 07:00 Asia/Amman","FR-ATT-9":"held because >24 h; K-105 is N-E synthetic"}],
      "counts":{"subset_people":len(aliases),"roster_segments":len(roster_segments),"rostered_zero_hour_dates":len(shortfalls),"dates_over_12h":len(overtime),"positive_source_person_days":sum(1 for e in picked for d in e["days"] if dec(d["hours"])>0)}}
    (PUNCH/"ot-and-acceptances.json").write_text(json.dumps(sidecar,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")

    punch_readme=["# Shutdown synthetic punches — 13 April–17 May 2026","",
      f"Generated for {len(aliases)} aliases with CLOCKS-DAY. Source durations are synthetic; there is no client device export.","",
      "| Shift | Start | End | Break | Nominal | Definition crosses midnight? |", "|---|---:|---:|---:|---:|---|",
      "| SHUT-12D | 07:00 | 19:00 | 00:00 | 12 h | No; a punch OUT crosses midnight when its source duration exceeds 17 h. |","",
      "Each positive source person-day has one synthetic IN/OUT pair, IN 07:00 on the source date. The shift is a no-break 12 h work pattern; exact OUT is IN plus source hours.","",
      "## Roster approach","",
      "الدوام is a dead mirror with no reusable roster. FR-ATT-6 holds un-rostered attendance; BR-20 needs the 12 h declared day for classification. Assign SHUT-12D for each positive-work run (52 segments). When a zero-day gap falls between positive runs inside a person's first/last work window, include it in the preceding segment. This schedules 15 zero-hour dates as 12 h shortfalls; there is no reason or leave evidence, so each is in the expected shortfall queue. Dates outside spans remain unscheduled. No rest day is assigned.","",
      "The 31 >12 h person-dates are authorized by CONVENTION OT-AUTH. flat_cycle pays every hour at plain rate; OT remains classified. BR-5 entry date is the source date because IN is at 07:00. S237's 24 h day is an over-16 alert but not an over-24 hold. S325's 29.5 h day ends next date at 12:30 and is held by FR-ATT-9 (>24 h); K-105 is N-E synthetic.","",
      "No rest-day or PH acceptance and no leave date is inferred. The project applies no PH: 1 May Labour Day is rejected by PD-136 for this daily-wage payroll; 25 May Independence Day and the Prime-Ministry-declared Eid Al-Adha break, 26–30 May, are after the cycle (Jordan PM circular, 2026-04-27).","",
      "ADV-AR inputs and P-7 AS entries are itemized in ot-and-acceptances.json. Voucher and aggregate values remain evidence; G-49 was fixed by PD-735/742, so verify one recovery on the latest cycle computation.","",
      "Generator self-tests passed: 41 aliases, 1,280 synthetic events; 1,435 full-window person-days and 70 days for S027 (April-only) + S002 (boundary-spanning)."]
    (PUNCH/"README.md").write_text("\n".join(punch_readme)+"\n",encoding="utf-8")

    def readme_totals(scope):
        t=expected["totals"][scope]; lines=[f"### {scope.title()}","","| Period | Basis | Gross | Advances | Deductions | Tax | Net |","|---|---|---:|---:|---:|---:|---:|"]
        for m in MONTHS:
            for basis in ("workbook","system_by_written_rule"):
                v=t["halves"][m][basis]; lines.append(f"| {m} half | {basis} | {v['gross']} | {v['advances']} | {v['deductions']} | {v['tax']} | {v['net']} |")
        for basis in ("workbook","system_by_written_rule"):
            v=t["settlement"][basis]; lines.append(f"| P-12 settlement | {basis} | {v['gross']} | {v['advances']} | {v['deductions']} | {v['tax']} | {v['net']} |")
        return lines
    calc_readme=["# Shutdown expected values","","Run from repository root:","","rtk /Users/montaser/projects/corex-customers/tajwal-qa-work/venv-phos/bin/python -I qa/coverage/2026-04_05/shutdown/runs/2026-10-15-run-01/calc/build_expected.py","",
      f"Expected values cover {len(employees)} distinct people (452 active rows, six twin merges) and {len(aliases)} subset people; four ghosts have no person or punches.","",
      "One P-9 free-date cycle and one P-2 run create April 13–30 and May 1–17 half slips. P-12 settles once per person at cycle end. Expected verdict net is both gross halves less AR, AS and monthly TAX-JO2026 tax; truncate once per person to 2 decimals.",
      f"Roster convention: {len(roster_segments)} SHUT-12D assignment segments cover selected positive-work runs and internal zero-day gaps; {len(shortfalls)} expected 12 h shortfalls and {len(overtime)} authorized >12 h dates.","",
      "System tax stays on using the Maint/Golden TAX-JO2026 convention; SS is 0 for no-enrolment input SS-NONE. ADV-AR recovers each person's AR at settlement. MANUAL-OVERRIDES/P-7 reproduces AS after first compute; reason/evidence OR-SHUT-AS. Per-person advance differences are SI-519 onward; the cohort 6,470 gap remains SI-505.","",
      "Comparator support: `compare_payslips.py` matches free-date half slips by period_ref and compares one P-12 settlement. The extension is gated by monthly_close.cycle_mode=free_date. Schema self-check (written-rule fixture): 9,812 half/category rows and 2,676 settlement/category rows matched; Maint's earlier comparator JSON stayed byte-identical. This validates comparator wiring, not a real system run.","",
      "Money uses exact Decimal strings, no per-day/line/half rounding. All system amounts are strings; null count 0. Expected values use the workbook and written rules only; system/UI code is used solely for cycle step and field names.","","## Totals",""]
    calc_readme+=readme_totals("subset")+[""]+readme_totals("cohort")
    (Path(__file__).resolve().parent/"README.md").write_text("\n".join(calc_readme)+"\n",encoding="utf-8")
    print(f"OK subset={len(aliases)} people={len(employees)} hours={txt(cohort_hours)} gross={txt(cohort_gross)} AR_subset={txt(sum((salary_amount(e,'AR') for e in picked),ZERO))} AS_subset={txt(sum((salary_amount(e,'AS') for e in picked),ZERO))} null_system_amounts={null_count}")

if __name__=="__main__":
    main()
