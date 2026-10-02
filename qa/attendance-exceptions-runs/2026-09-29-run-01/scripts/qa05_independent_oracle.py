#!/usr/bin/env python3
"""Build the QP-1 expectation ledger from source facts and written rules only.

Inputs are the alias-only extraction produced by QA04. This module deliberately
imports nothing from the product tree. Configuration is copied from the A-9/A-10
UI observation, and citations point to customer requirements/specification docs.
"""
from __future__ import annotations

import json
from collections import defaultdict
from datetime import date, datetime, time, timedelta
from decimal import Decimal, ROUND_DOWN, ROUND_HALF_UP
from pathlib import Path

RUN = Path(__file__).resolve().parents[1]
DATA = RUN / "data"
SOURCE = json.loads((DATA / "qp1-source-events.json").read_text(encoding="utf-8"))
IMPORT_PREP = json.loads((DATA / "QA04-import-preparation.json").read_text(encoding="utf-8"))
D = Decimal
Q = D("0.0001")
HOLIDAYS = {"2026-06-17": "رأس السنة الهجرية"}

ALIASES = {
    "QP1-E01": {"transaction_rows": [774, 805], "salary_row": 57, "attendance_row": 32, "roster_row": 5, "cycle": "A2"},
    "QP1-E02": {"transaction_rows": [1002, 1042], "salary_row": 50, "attendance_row": 25, "roster_row": 11, "cycle": "B4"},
    "QP1-E03": {"transaction_rows": [1043, 1086], "salary_row": 41, "attendance_row": 16, "roster_row": 4, "cycle": "A1"},
    "QP1-E04": {"transaction_rows": [1670, 1708], "salary_row": 43, "attendance_row": 18, "roster_row": 4, "cycle": "A1"},
    "QP1-E05": {"transaction_rows": [1422, 1479], "salary_row": None, "attendance_row": None, "roster_row": None, "cycle": None},
    "QP1-E06": {"transaction_rows": [347, 412], "salary_row": 47, "attendance_row": 22, "roster_row": 11, "cycle": "B4"},
}

CONFIG = {
    "rounding": {"enabled": True, "applied_at": "per_day", "granularity": "nearest_quarter", "tie": "half_up"},
    "cleaning": {"same_state_duplicate_minutes": 3, "in_out_noise_minutes": 5},
    "pairing": {"window_hours": 20, "max_span_hours": 20, "oldest_plausible_first": True},
    "grace": {"enabled": True, "lateness_grace_minutes": 15, "adds_payable_hours": False},
    "discretion_ceiling_hours": D("1.0"),
    "overtime": {"authorization_mode": "required", "threshold_hours": D("0"), "multiplier": D("1.25")},
    "required_hours_by_month_ui": {
        "2026-06": {"QP1-E01": D("168"), "QP1-E02": D("174"), "QP1-E03": D("168"), "QP1-E04": D("168"), "QP1-E06": D("174")},
        "2026-07": {"QP1-E01": D("168"), "QP1-E02": D("204"), "QP1-E03": D("168"), "QP1-E04": D("168"), "QP1-E06": D("204")},
        "source": "R-7 visible UI readback after R-2 generation; see data/QA08-roster-setup.json"
    },
    "rest_day_multiplier": D("1.50"),
    "holiday_multiplier": D("1.50"),
    "midnight_ph": {"enabled": True, "split_at_midnight": True, "bucket_source": "overtime_first"},
    "ss_ui_state": {"enrolled": True, "registered_wage_equals_source_monthly_rate": True,
                     "employee_share_rate": D("0.0750"),
                     "registered_wage_by_alias_jod": {"QP1-E01": "763.00", "QP1-E02": "1010.00", "QP1-E03": "1391.10", "QP1-E04": "1194.20", "QP1-E06": "1324.60"},
                     "note": "E-2 UI and guarded readback show enrolled=true and registered wage equal to the source monthly rate for the five payroll-backed aliases. Employee share uses requirements BR-9a–BR-9d; shift-worker basis remains inferred by DD-7."},
    "allowances_jod": D("0"),
    "entered_other_deductions_jod": D("0"),
    "income_tax": "UNVERIFIED; DD-5 brackets/exemptions absent; net is before tax.",
}

RULES = {
    "pairing_and_cleaning": "docs/phases/phase-3-attendance/spec.md §§2.5–2.6; docs/PRD.md §5.3.3; qa/modules/M4-attendance/RULES.md §§C/D; DECISIONS PD-342.",
    "entry_day": "docs/requirements.md §4.4 BR-5; docs/phases/phase-3-attendance/spec.md §1.1; M4-attendance RULES §D.",
    "rounding": "docs/requirements.md FR-ATT-14; docs/phases/phase-3-attendance/spec.md §2.8; M4-attendance RULES §F, M4-R-F2.",
    "classification": "docs/requirements.md §4.4 BR-1; qa/modules/M5-classification/RULES.md §A, M5-R-A1.",
    "out_of_roster": "docs/PRD.md §5.3.8(1); docs/phases/phase-3-attendance/spec.md §2.10; M4-attendance RULES §G, M4-R-F8/G3.",
    "manual_entry": "docs/phases/phase-3-attendance/spec.md §§2.11–2.12; M4-attendance RULES §G, M4-R-G5/G7; PD-12/PD-208.",
    "discretion": "docs/requirements.md §4.4 BR-16; docs/phases/phase-3-attendance/spec.md §2.8; M4-attendance RULES §F, M4-R-F5/F7.",
    "midnight_ph": "docs/requirements.md §4.4 BR-5a; docs/PRD.md §5.4.3; docs/phases/phase-4-classification/spec.md §2.3; M5-classification RULES §C, M5-R-C3/C4/C7; DECISIONS DD-17/PD-349.",
    "overtime": "docs/requirements.md §4.4 BR-2/BR-3; docs/phases/phase-3-attendance/spec.md §2.14; docs/phases/phase-5-payroll/spec.md §2.3; M5-classification RULES §A.",
    "rest_holiday_pay": "docs/requirements.md §4.4 BR-2/BR-3/BR-6a/BR-8; docs/phases/phase-5-payroll/spec.md §§2.3–2.6; active A-10 rule values.",
    "ss": "docs/requirements.md §4.6 BR-9a–BR-9d; docs/PRD.md §5.5.6; docs/phases/DECISIONS.md DD-7 (shift-worker basis remains inferred).",
    "money": "docs/requirements.md BR-13; docs/phases/DECISIONS.md PD-20; docs/PRD.md PRD-INV-6.",
    "queue": "docs/phases/phase-3-attendance/spec.md §2.13; A-19 UI observation (queue kinds and close blockers).",
}


def show(v, places=4):
    if v is None:
        return None
    return f"{D(v):.{places}f}"


def stamp(event):
    return datetime.combine(date.fromisoformat(event["date"]), time.fromisoformat(event["time"]))


def round_seconds(seconds: int) -> int:
    """Nearest 900-second unit, half-up, per day (not per pair)."""
    return int((D(seconds) / D(900)).quantize(D("1"), rounding=ROUND_HALF_UP)) * 900


def clean_and_pair(alias, raw_events):
    events = sorted(raw_events, key=lambda e: (stamp(e), e["source_row"]))
    duplicate_ix, noise_ix = set(), set()
    noise_pairs = []
    for i in range(1, len(events)):
        prev, cur = events[i - 1], events[i]
        gap = stamp(cur) - stamp(prev)
        if prev["state"] == cur["state"] and gap <= timedelta(minutes=CONFIG["cleaning"]["same_state_duplicate_minutes"]):
            duplicate_ix.add(i)
        if prev["state"] == "IN" and cur["state"] == "OUT" and gap <= timedelta(minutes=CONFIG["cleaning"]["in_out_noise_minutes"]):
            noise_ix.update((i - 1, i))
            noise_pairs.append([prev["source_row"], cur["source_row"]])
    collapsed = duplicate_ix - noise_ix
    discarded = noise_ix
    kept = [e for i, e in enumerate(events) if i not in collapsed and i not in discarded]
    pending, intervals, queue = [], [], []
    multi_candidate_choices = []
    for e in kept:
        at = stamp(e)
        if e["state"] == "IN":
            pending.append(e)
            continue
        if not pending:
            queue.append({"kind": "orphan_out", "date": e["date"], "source_row": e["source_row"], "time": e["time"]})
            continue
        candidates = [x for x in pending if timedelta(0) <= at - stamp(x) <= timedelta(hours=20)]
        if len(candidates) > 1:
            multi_candidate_choices.append({"out_row": e["source_row"], "candidate_in_rows": [x["source_row"] for x in candidates], "selected_rule": "oldest plausible IN"})
        chosen = candidates[0] if candidates else pending[0]
        pending.remove(chosen)
        sec = int((at - stamp(chosen)).total_seconds())
        duration = D(sec) / D(3600)
        row = {"entry_date": chosen["date"], "in_at": stamp(chosen).isoformat(), "out_at": at.isoformat(),
               "hours_exact": duration, "duration_seconds": sec, "crosses_midnight": chosen["date"] != e["date"],
               "in_source_row": chosen["source_row"], "out_source_row": e["source_row"],
               "over_20h": duration > D(20)}
        intervals.append(row)
        if row["over_20h"]:
            queue.append({"kind": "over_20h_span", "date": chosen["date"], "source_rows": [chosen["source_row"], e["source_row"]], "hours_exact": duration})
    for e in pending:
        queue.append({"kind": "unpaired_punch", "date": e["date"], "source_row": e["source_row"], "time": e["time"]})
    cleaning = {
        "raw_event_count": len(events),
        "collapsed_duplicate_rows": [events[i]["source_row"] for i in sorted(collapsed)],
        "discarded_noise_rows": [events[i]["source_row"] for i in sorted(discarded)],
        "noise_pair_rows": noise_pairs,
        "overlap_charged_to_noise_rows": [events[i]["source_row"] for i in sorted(duplicate_ix & noise_ix)],
        "kept_event_count": len(kept),
        "paired_intervals": len(intervals),
        "multi_candidate_pairing_decisions": multi_candidate_choices,
        "roster_window_override": "not applied: source gives daily hours, not an unambiguous clock window",
    }
    return intervals, queue, cleaning


def roster_map(alias):
    return {r["date"]: D(str(r["hours"])) for r in SOURCE["roster"].get(alias, [])}


def month_dates(month):
    year, m = map(int, month.split("-"))
    d = date(year, m, 1)
    out = []
    while d.month == m:
        out.append(d.isoformat())
        d += timedelta(days=1)
    return out


def classification(hours, required, is_holiday=False, accepted=True):
    h = D(hours)
    if not accepted:
        return {"basic": D(0), "overtime": D(0), "rest_day": D(0), "holiday": D(0), "withheld": h}
    if is_holiday:
        return {"basic": D(0), "overtime": D(0), "rest_day": D(0), "holiday": h, "withheld": D(0)}
    if D(required) == 0:
        return {"basic": D(0), "overtime": D(0), "rest_day": h, "holiday": D(0), "withheld": D(0)}
    basic = min(h, D(required))
    return {"basic": basic, "overtime": max(D(0), h - D(required)), "rest_day": D(0), "holiday": D(0), "withheld": D(0)}


def build_days(alias, intervals, roster, month, accepted_rest_days=(), hours_delta=None):
    seconds_by_day = defaultdict(int)
    device_seconds_by_day = defaultdict(int)
    manual_seconds_by_day = defaultdict(int)
    interval_by_day = defaultdict(list)
    for item in intervals:
        if item["entry_date"].startswith(month):
            seconds_by_day[item["entry_date"]] += item["duration_seconds"]
            if item.get("source", "device") == "manual":
                manual_seconds_by_day[item["entry_date"]] += item["duration_seconds"]
            else:
                device_seconds_by_day[item["entry_date"]] += item["duration_seconds"]
            interval_by_day[item["entry_date"]].append(item)
    result = {}
    for day in month_dates(month):
        raw = seconds_by_day.get(day, 0)
        payable = round_seconds(raw) if raw else 0
        hrs = D(payable) / D(3600)
        if hours_delta and day in hours_delta:
            hrs += D(hours_delta[day])
        r = roster.get(day, D(0))
        holiday = day in HOLIDAYS
        accepted = r > 0 or holiday or day in accepted_rest_days
        buckets = classification(hrs, r, holiday, accepted)
        result[day] = {
            "roster_hours": show(r), "recognized_holiday": holiday,
            "source_punch_rows": [row for i in interval_by_day[day] for row in [i.get("in_source_row"), i.get("out_source_row")] if row is not None],
            "paired_intervals": [{"in_at": i["in_at"], "out_at": i["out_at"], "hours_exact": show(i["hours_exact"]),
                                  "source_rows": [row for row in [i.get("in_source_row"), i.get("out_source_row")] if row is not None],
                                  "source": i.get("source", "device"), "pairing_method": i.get("pairing_method", "state_machine"),
                                  "crosses_midnight": i["crosses_midnight"],
                                  "queue_kind": "over_20h_span" if i["over_20h"] else None} for i in interval_by_day[day]],
            "device_seconds": device_seconds_by_day.get(day, 0), "manual_seconds": manual_seconds_by_day.get(day, 0),
            "rounded_hours": show(D(round_seconds(raw)) / D(3600)) if raw else "0.0000",
            "manual_adjustment_hours": show((hours_delta or {}).get(day, D(0))),
            "payable_hours_after_action": show(hrs), "classification": {k: show(v) for k, v in buckets.items()},
            "status_before_acceptance": "out_of_roster_pending" if r == 0 and not holiday and raw else ("present" if raw else "no_record"),
            "status_after_planned_action": "accepted_out_of_roster" if r == 0 and not holiday and raw and accepted else ("present" if raw else "no_record"),
            "rule_refs": [RULES["rounding"], RULES["entry_day"], RULES["classification"], RULES["out_of_roster"]],
        }
    return result


def pay_lines(days, required, salary, authorized_overtime_days=None, *, include_monthly_ss=True):
    rate = D(salary)
    denominator = D(required)
    hourly = rate / denominator if denominator else D(0)
    totals = defaultdict(Decimal)
    authorized_overtime_days = authorized_overtime_days or {}
    for day, row in days.items():
        cls = row["classification"]
        for bucket in ("basic", "overtime", "rest_day", "holiday", "withheld"):
            totals[bucket] += D(cls.get(bucket, 0))
    authorized_ot = D(0)
    for day, h in authorized_overtime_days.items():
        authorized_ot += min(D(h), D(days.get(day, {}).get("classification", {}).get("overtime", 0)))
    lines = {
        "basic": totals["basic"] * hourly,
        "authorized_overtime_premium": authorized_ot * hourly * CONFIG["overtime"]["multiplier"],
        "unauthorized_overtime_premium": D(0),
        "rest_day_premium": totals["rest_day"] * hourly * CONFIG["rest_day_multiplier"],
        "holiday_work_premium": totals["holiday"] * hourly * CONFIG["holiday_multiplier"],
        "holiday_allowance": D(0),
        "allowances": D(CONFIG["allowances_jod"]),
    }
    shown = {k: D(v).quantize(Q, rounding=ROUND_DOWN) for k, v in lines.items()}
    gross = sum(shown.values(), D(0))
    registered_wage = rate if CONFIG["ss_ui_state"]["registered_wage_equals_source_monthly_rate"] else D(0)
    ss = registered_wage * CONFIG["ss_ui_state"]["employee_share_rate"] if include_monthly_ss else D(0)
    deductions = D(CONFIG["entered_other_deductions_jod"])
    net_exact = gross - ss - deductions
    net = net_exact.quantize(D("0.01"), rounding=ROUND_DOWN)
    return {
        "salary_rate_jod": show(rate, 2), "required_hours_denominator": show(denominator),
        "ss_registered_wage_jod": show(registered_wage, 2) if include_monthly_ss else None,
        "hourly_basic_rate_jod": show(hourly, 8),
        "attendance_hours": show(sum((D(row["payable_hours_after_action"]) for row in days.values()), D(0))),
        "basic_hours": show(totals["basic"]), "overtime_hours": show(totals["overtime"]),
        "authorized_overtime_hours": show(authorized_ot), "unauthorized_overtime_hours": show(totals["overtime"] - authorized_ot),
        "rest_hours_payable": show(totals["rest_day"]), "holiday_hours": show(totals["holiday"]), "withheld_out_of_roster_hours": show(totals["withheld"]),
        "lines_jod": {k: show(v) for k, v in shown.items()}, "gross_jod": show(gross),
        "ss_employee_jod": show(ss) if include_monthly_ss else None,
        "entered_deductions_jod": show(deductions),
        "net_before_unverified_tax_jod": show(net, 2) if include_monthly_ss else None,
        "monthly_net_assertable": include_monthly_ss,
        "tax_status": CONFIG["income_tax"], "rules": [RULES["classification"], RULES["overtime"], RULES["rest_holiday_pay"], RULES["ss"], RULES["money"]],
    }


def derive_midnight_cases():
    case_specs = [
        {"case_id": "QP1-D-MIDNIGHT-PH-WORKDAY-TO-PH", "alias": "QP1-E02", "rows": [1021, 1020],
         "in_at": "2026-06-16T17:22:00", "out_at": "2026-06-17T06:23:00", "entry_date": "2026-06-16", "holiday_date": "2026-06-17"},
        {"case_id": "QP1-D-MIDNIGHT-PH-PH-TO-WORKDAY", "alias": "QP1-E02", "rows": [1019, 1018],
         "in_at": "2026-06-17T17:37:00", "out_at": "2026-06-18T06:23:00", "entry_date": "2026-06-17", "holiday_date": "2026-06-17"},
        {"case_id": "QP1-D-MIDNIGHT-PH-REST", "alias": "QP1-E01", "rows": [799, 798],
         "in_at": "2026-06-17T17:21:00", "out_at": "2026-06-18T06:31:00", "entry_date": "2026-06-17", "holiday_date": "2026-06-17"},
        {"case_id": "QP1-D-OVER20H-DATE-ONLY", "alias": "QP1-E06", "rows": [356, 354],
         "in_at": "2026-06-15T05:44:00", "out_at": "2026-06-16T18:18:00", "entry_date": "2026-06-15", "holiday_date": None},
    ]
    out = []
    original_date_by_row = {e["source_row"]: e["date"] for e in SOURCE["events"]}
    for case in case_specs:
        start, end = datetime.fromisoformat(case["in_at"]), datetime.fromisoformat(case["out_at"])
        raw_sec = int((end - start).total_seconds())
        rounded_sec = round_seconds(raw_sec)
        rounded_h = D(rounded_sec) / D(3600)
        midnight = datetime.combine(start.date() + timedelta(days=1), time())
        if case["holiday_date"]:
            ph_start = max(start, datetime.combine(date.fromisoformat(case["holiday_date"]), time()))
            ph_end = min(end, datetime.combine(date.fromisoformat(case["holiday_date"]), time()) + timedelta(days=1))
            ph_sec = max(0, int((ph_end - ph_start).total_seconds()))
        else:
            ph_sec = 0
        ph_h = D(ph_sec) / D(3600)
        alias, entry = case["alias"], case["entry_date"]
        roster = roster_map(alias).get(entry, D(0))
        base = classification(rounded_h, roster, is_holiday=False, accepted=True)
        # PH portion is removed from the entry-day bucket, consuming OT first per DD-17.
        remaining_ph = ph_h
        take_ot = min(base["overtime"], remaining_ph)
        base["overtime"] -= take_ot
        remaining_ph -= take_ot
        take_basic = min(base["basic"], remaining_ph)
        base["basic"] -= take_basic
        remaining_ph -= take_basic
        take_rest = min(base["rest_day"], remaining_ph)
        base["rest_day"] -= take_rest
        remaining_ph -= take_rest
        base["holiday"] = ph_h
        # Keep rounding reconciliation explicit; if inputs ever violate it, stop.
        if remaining_ph != 0 or sum((base[k] for k in ("basic", "overtime", "rest_day", "holiday")), D(0)) != rounded_h:
            raise ValueError(f"midnight split does not conserve rounded time for {case['case_id']}")
        is_over20 = D(raw_sec) / D(3600) > D(20)
        source_dates = {str(row): original_date_by_row[row] for row in case["rows"]}
        reason = ("July has no recognized calendar holiday; the nearest confirmed, client-recognized adjacent-month holiday is 2026-06-17. "
                  "Move only the source date cells to put this unchanged clock pair across that holiday."
                  if case["holiday_date"] else
                  "No source pair naturally exceeds the configured 20-hour cap after cleaning/pairing; move only these source date cells to produce the review case.")
        out.append({**case, "clock_times_only": [start.strftime("%H:%M"), end.strftime("%H:%M")],
                    "source_dates_before_derivation": source_dates, "changed_fields": ["date"],
                    "reason_for_derivation": reason, "clock_state_badge_device_unchanged": True,
                    "raw_seconds": raw_sec, "raw_hours": show(D(raw_sec) / D(3600)), "rounded_hours": show(rounded_h),
                    "split_at_local_midnight": midnight.isoformat(), "holiday_segment_hours_exact": show(ph_h),
                    "nonholiday_hours_after_entry_day_rounding": show(rounded_h - ph_h), "roster_hours_on_entry_day": show(roster),
                    "classification": {k: show(base[k]) for k in ("basic", "overtime", "rest_day", "holiday")},
                    "over_20h_span": is_over20,
                    "payroll_assertion": "candidate buckets only; do not assert as payable while over_20h_span remains deferred/escalated" if is_over20 else "case-only June contribution after midnight choice; not a full-month payslip",
                    "owner_decision": "defer then escalate the over_20h_span queue item; preserve the flagged candidate without asserting its hours payable" if is_over20 else "resolve midnight_ph_choice by accepting the configured overtime_first default; audit the per-occurrence choice",
                    "queue_items": (["midnight_ph_choice"] if case["holiday_date"] else []) + (["over_20h_span"] if is_over20 else []),
                    "derivation": "real source rows; only date cells changed",
                    "rule_refs": [RULES["entry_day"], RULES["rounding"], RULES["midnight_ph"], RULES["queue"]]})
    return out


def main():
    all_events = defaultdict(list)
    batch1_rows = set(IMPORT_PREP["batch1"]["punch_source_rows"])
    for e in SOURCE["events"]:
        if e["source_row"] in batch1_rows:
            all_events[e["alias"]].append(e)
    profile = {}
    for alias in ALIASES:
        intervals, queues, clean = clean_and_pair(alias, all_events.get(alias, []))
        profile[alias] = {"intervals": intervals, "queue_items": queues, "cleaning": clean}

    # Select a real E01 workday that rounds down, so +1 h stays within the UI ceiling
    # measured from raw device seconds. The above-ceiling 1.25 h probe is rejected.
    e01_roster = roster_map("QP1-E01")
    e01_days_raw = defaultdict(int)
    for p in profile["QP1-E01"]["intervals"]:
        if p["entry_date"].startswith("2026-07"):
            e01_days_raw[p["entry_date"]] += p["duration_seconds"]
    t8_day = next((day for day in sorted(e01_days_raw) if e01_roster.get(day, D(0)) > 0 and
                   round_seconds(e01_days_raw[day]) < e01_days_raw[day] and
                   D(round_seconds(e01_days_raw[day]) + 3600 - e01_days_raw[day]) <= D(3600)), None)
    if not t8_day:
        raise ValueError("No source day is suitable for the requested one-hour discretion boundary case")
    t8_base = D(round_seconds(e01_days_raw[t8_day])) / D(3600)
    t8_delta = {t8_day: D(1)}

    july = {}
    for alias in ALIASES:
        roster = roster_map(alias)
        before_days = build_days(alias, profile[alias]["intervals"], roster, "2026-07")
        after_hours_delta = {}
        manual_additions = []
        accepted_rest = set()
        authorized_ot_days = {}
        if alias == "QP1-E01":
            after_hours_delta.update(t8_delta)
        if alias == "QP1-E02":
            start = datetime.fromisoformat("2026-07-29T06:00:00")
            end = datetime.fromisoformat("2026-07-29T18:00:00")
            manual_additions.append({"entry_date": "2026-07-29", "in_at": start.isoformat(), "out_at": end.isoformat(),
                                    "duration_seconds": int((end-start).total_seconds()), "hours_exact": D(12),
                                    "crosses_midnight": False, "in_source_row": None, "out_source_row": None,
                                    "over_20h": False, "source": "manual", "pairing_method": "manual"})
        if alias == "QP1-E03":
            accepted_rest = {"2026-07-13", "2026-07-14", "2026-07-27", "2026-07-28"}
            authorized_ot_days = {"2026-07-25": D("6.25")}
        if alias == "QP1-E04":
            # T-6 manually pairs the 06:10 IN to the 18:07 OUT (source rows 1684/1682).
            start = datetime.fromisoformat("2026-07-22T06:10:00")
            end = datetime.fromisoformat("2026-07-22T18:07:00")
            manual_additions.append({"entry_date": "2026-07-22", "in_at": start.isoformat(), "out_at": end.isoformat(),
                                    "duration_seconds": int((end-start).total_seconds()), "hours_exact": D("11.95"),
                                    "crosses_midnight": False, "in_source_row": 1684, "out_source_row": 1682,
                                    "over_20h": False, "source": "device punches repaired by T-6", "pairing_method": "manual_pair"})
        after_intervals = profile[alias]["intervals"] + manual_additions
        after_days = build_days(alias, after_intervals, roster, "2026-07", accepted_rest, after_hours_delta)
        required = D(CONFIG["required_hours_by_month_ui"]["2026-07"].get(alias, D(0)))
        salary_line = SOURCE["customer_salary_lines"].get(alias)
        if salary_line:
            rate = D(str(salary_line["source_salary_rate_jod"]))
            before_pay = pay_lines(before_days, required, rate)
            after_pay = pay_lines(after_days, required, rate, authorized_ot_days)
            source_actual = D(str(salary_line["customer_attendance_hours"]))
            actual_after = D(after_pay["attendance_hours"])
            customer_delta = actual_after - source_actual
            customer_lines = {k: v for k, v in salary_line.items() if k.startswith("customer_")}
            customer_lines["source_rate_jod"] = salary_line["source_salary_rate_jod"]
            comparison = {"rule_based_before_hours": before_pay["attendance_hours"],
                          "rule_based_after_planned_actions_hours": show(actual_after),
                          "customer_sheet_attendance_hours": show(source_actual),
                          "after_minus_customer_attendance_hours": show(customer_delta),
                          "customer_salary_lines": customer_lines,
                          "note": "Source workbook measures and amounts are evidence for comparison only; they are not silently substituted for the rules oracle."}
        else:
            before_pay = after_pay = None
            comparison = {"status": "no payroll twin row; no rate or payroll lines asserted"}
        july[alias] = {
            "source_refs": ALIASES[alias], "cleaning": profile[alias]["cleaning"],
            "queue_items_before_actions": profile[alias]["queue_items"],
            "days_before_lane_b_actions": before_days, "days_after_planned_lane_b_actions": after_days,
            "payroll_before_lane_b_actions": before_pay, "payroll_after_planned_lane_b_actions": after_pay,
            "customer_comparison": comparison,
        }

    # June case-only payroll oracle: no other June punches are in batch 2.
    derived = derive_midnight_cases()
    june_cases_by_alias = defaultdict(list)
    for item in derived:
        june_cases_by_alias[item["alias"]].append(item)
    derived_payroll = {}
    for alias, cases in june_cases_by_alias.items():
        # The synthetic >20 h case is intentionally deferred/escalated by Lane B.
        # Keep its calculated candidate buckets in the day oracle, but never fold it
        # into a payable subset while the review item remains unresolved.
        payable_cases = [c for c in cases if not c["over_20h_span"]]
        if not payable_cases:
            continue
        aggregate = defaultdict(Decimal)
        for item in payable_cases:
            for k, v in item["classification"].items():
                aggregate[k] += D(v)
        roster = roster_map(alias)
        required = D(CONFIG["required_hours_by_month_ui"]["2026-06"][alias])
        sal = SOURCE["customer_salary_lines"][alias]
        # This isolated derived-month batch contains only these case pairs.
        day_map = {}
        for item in payable_cases:
            cls = {k: D(item["classification"].get(k, "0")) for k in ("basic", "overtime", "rest_day", "holiday")}
            day_map[item["entry_date"]] = {"classification": {k: show(v) for k, v in cls.items()},
                                            "payable_hours_after_action": show(sum(cls.values(), D(0)))}
        lines = pay_lines(day_map, required, D(str(sal["source_salary_rate_jod"])), include_monthly_ss=False)
        derived_payroll[alias] = {"scope": "case-only June 2026 result for batch 2; not a complete June customer payroll",
                                  "required_hours_denominator": show(required), "cases": [c["case_id"] for c in payable_cases],
                                  "aggregated_classification_hours": {k: show(aggregate[k]) for k in ("basic", "overtime", "rest_day", "holiday")},
                                  "monthly_ss_employee_jod_if_full_payroll": show(D(str(sal["source_salary_rate_jod"])) * CONFIG["ss_ui_state"]["employee_share_rate"]),
                                  "monthly_net_assertable": False,
                                  "payroll_lines_after_midnight_choice": lines,
                                  "rule_refs": [RULES["classification"], RULES["midnight_ph"], RULES["rest_holiday_pay"], RULES["money"]]}

    data = {
        "title": "QP-1 Lane A independent attendance oracle",
        "independence": "Calculated from source-derived alias events, written PRD/spec/requirements, UI-read A-9/A-10 values, and the read-only confirmed holiday calendar. No product calculation modules imported.",
        "source": {"export": SOURCE["workbook"], "sheet": SOURCE["sheet"], "holiday_calendar": HOLIDAYS,
                   "neighboring_calendar_entries": [
                       {"date": "2026-05-01", "name_ar": "عيد العمال", "confirmed": False},
                       {"date": "2026-05-25", "name_ar": "عيد الاستقلال", "confirmed": False},
                       {"date": "2026-05-27..30", "name_ar": "عيد الأضحى", "confirmed": False},
                       {"date": "2026-06-17", "name_ar": "رأس السنة الهجرية", "confirmed": True, "client_recognised": True, "billing_treatment": "as_holiday"},
                       {"date": "2026-08-26", "name_ar": "المولد النبوي", "confirmed": False}
                   ],
                   "client_recognition": {"client_code": "CL-02", "holiday_date": "2026-06-17", "recognised": True, "billing_treatment": "as_holiday", "prior_row_existed": True, "changed_in_QA05": False, "customer_policy": "open; July source workbook has no holiday rule or June payroll evidence"},
                   "holiday_selection": "2026-06-17 is 14 days before July 1; 2026-08-26 is 26 days after July 31. June 17 is the nearest confirmed, client-recognised holiday in an adjacent month. July has no calendar holiday."},
        "configured_parameters": {k: ({kk: show(vv) if isinstance(vv, Decimal) else vv for kk, vv in v.items()} if isinstance(v, dict) else show(v) if isinstance(v, Decimal) else v) for k, v in CONFIG.items()},
        "rules": RULES,
        "method": {"cleaning": "Sort by local timestamp; collapse later same-state event within 3 min; discard adjacent IN→OUT within 5 min; where actions overlap, discarded-noise owns the row.",
                   "pairing": "At each OUT choose oldest pending IN in 0–20 h; otherwise pair oldest pending and flag >20 h. Residue yields unpaired IN/orphan OUT.",
                   "rounding": "Sum exact paired seconds by entry date, then nearest 900 seconds half-up. Entry day remains the IN date.",
                   "rest_days": "Before supervisor acceptance a whole out-of-roster day's payable amount is withheld; after acceptance it enters the rest bucket.",
                   "payroll": "Shifts salary numerator divided by monthly required hours. OT premium is paid only for authorized hours because the active mode is required. Allowances and entered deductions are zero in this fixture; net excludes unverified tax. E-2 UI/guarded readback shows enrollment and registered wage equal to source monthly rate; employee share is registered wage × 7.5% under BR-9a–BR-9d, with shift-worker basis still inferred under DD-7. The June Batch 2 subset does not claim a full-month net; its SS is reported as the full-month line only.",
                   "roster_assistance": "Not applied to noise rows: source contains daily totals, not clock windows; M4-R-D6/PD-342 requires an unambiguous roster window."},
        "t8_boundary_case": {"alias": "QP1-E01", "entry_date": t8_day, "device_hours_exact": show(D(e01_days_raw[t8_day]) / D(3600)),
                             "per_day_rounded_base_hours": show(t8_base), "planned_discretion_hours": "1.0000",
                             "target_hours": show(t8_base + D(1)), "expected": "within 1.0 h ceiling because the selected real day rounds down from raw device seconds",
                             "over_cap_attempt_hours": "1.2500", "expected_over_cap": "422 DiscretionCeilingExceeded; no changed attendance or payroll lines",
                             "rule_refs": [RULES["discretion"]]},
        "july_by_alias": july,
        "derived_cases_june": derived,
        "derived_june_payroll_by_alias": derived_payroll,
        "t1_manual_entry_case": {
            "alias": "QP1-E02", "entry_date": "2026-07-29", "source_ref": "Transaction_July_2026.xlsx / 20260804 / rows 1002–1042; no event on this rostered absence day",
            "from_to": ["06:00", "18:00"], "hours": "12.0000", "reason_code": "RC-11 (لم تُسجَّل بصمة)",
            "expected_before": july["QP1-E02"]["days_before_lane_b_actions"]["2026-07-29"],
            "expected_after": july["QP1-E02"]["days_after_planned_lane_b_actions"]["2026-07-29"],
            "validation": {"duplicate_same_contract_day": "409 AttendanceRecordExists; use PUT adjustment instead of a second POST", "pre_contract_date": "2025-12-31 is before synthetic effective_from 2026-01-01; expect 422 ContractNotEffective", "closed_month": "409 PeriodClosed; no closed period is created in Lane A, so this branch remains a Lane B check only if a safely closed fixture exists"},
            "rule_refs": [RULES["manual_entry"], "docs/handoffs/manual-attendance-design.md MA-1/MA-2"]
        },
        "t6_pair_repair_case": {
            "alias": "QP1-E04", "entry_date": "2026-07-22", "source_rows": [1684, 1682], "clock_times_only": ["06:10", "18:07"],
            "expected_before": july["QP1-E04"]["days_before_lane_b_actions"]["2026-07-22"],
            "expected_after": july["QP1-E04"]["days_after_planned_lane_b_actions"]["2026-07-22"],
            "planned_reason": "RC-04 (نسيان البصمة — إفادة المشرف), note required",
            "availability_caveat": "row 1682 is also part of the adjacent 1683/1682 in→out noise pair; Lane B must use the UI's offered event if selectable. If discarded noise is unavailable for pairing, report BLOCKED and do not invent a punch.",
            "rule_refs": [RULES["pairing_and_cleaning"], RULES["rounding"], "docs/handoffs/manual-attendance-design.md MA-2/MA-4"]
        },
        "punch_queue_cases": [
            {"case_id": "QP1-C-ORPHAN-OUT", "alias": "QP1-E02", "kind": "orphan_out", "date": "2026-07-15", "source_row": 1024, "time": "06:39", "action": "reject with a reason/note: the export has no matching IN", "owner": "U-140 project_manager (CL-02 scope)", "expected_hours": "0.0000", "payroll_effect": "none", "rule_refs": [RULES["pairing_and_cleaning"], RULES["queue"]]},
            {"case_id": "QP1-C-UNPAIRED-AMBIGUOUS-PAIR", "alias": "QP1-E06", "kind": "unpaired_punch", "date": "2026-07-27", "candidate_rows": [369, 368, 367], "times_only": ["05:41 IN", "05:45 IN", "18:15 OUT"], "automatic_choice": "oldest plausible IN row 369 pairs with OUT row 367; row 368 remains unpaired", "action": "defer then escalate the remaining unpaired item; do not assert a human choice the source does not support", "owner": "U-140 project_manager (CL-02 scope)", "rule_refs": [RULES["pairing_and_cleaning"], RULES["queue"]]},
            {"case_id": "QP1-C-UNKNOWN-BADGE", "alias": "QP1-E05", "kind": "unknown_badge", "source_rows": [1422, 1479], "action": "after Batch 1, map the unresolved synthetic badge in E-4 and run the UI auto-reprocess", "owner": "U-133 hr", "expected_payroll": "no payroll lines: no customer SALARY / roster match or source pay rate", "rule_refs": [RULES["queue"], "docs/phases/phase-3-attendance/spec.md §§2.3, 2.5"]},
            {"case_id": "QP1-C-OVER20H-DATE-ONLY", "alias": "QP1-E06", "kind": "over_20h_span", "date": "2026-06-15", "source_rows": [356, 354], "action": "defer, then escalate; retain candidate 12.0000 basic / 24.5000 OT buckets as non-payable pending disposition", "owner": "U-140 project_manager (CL-02 scope)", "rule_refs": [RULES["pairing_and_cleaning"], RULES["queue"]]},
            {"case_id": "QP1-C-UNAUTHORISED-OT", "alias": "QP1-E03", "kind": "unauthorised_overtime", "date": "2026-07-25", "source_rows": [1052, 1051], "times_only": ["06:10", "00:20 (+1d)"], "candidate_ot_hours": "6.2500", "action": "U-140 requests the person-day A-17 authorization with the synthetic fixture file and QP1_OT_01; U-152 (distinct super_admin actor) authorizes it to preserve requested_by ≠ authorised_by; U-140 then attaches the resulting authorization to T-7. No real approval is claimed", "owner": "U-140 project_manager requester; U-152 super_admin authorizer (segregation)", "expected_authorized_premium_jod": "64.6902", "expected_close_blocker_until_authorized": True, "rule_refs": [RULES["overtime"], RULES["queue"], "docs/PRD.md PRD-INV-21; docs/phases/phase-3-attendance/spec.md §2.14"]}
        ],
        "midnight_ph_cases": [c["case_id"] for c in derived if "midnight_ph_choice" in c["queue_items"]],
        "automatic_reclassification_after_ui_corrections": [
            {"case": "QP1-C-T1-MANUAL", "expected": "record write immediately updates the day classification and July payroll inputs", "refs": [RULES["manual_entry"], RULES["classification"]]},
            {"case": "QP1-C-T6-PAIR", "expected": "pair repair reattributes/recomputes the day and clears the involved open punch queue item in the same transaction", "refs": [RULES["pairing_and_cleaning"], RULES["classification"]]},
            {"case": "QP1-C-T8-DISCRETION", "expected": "adjustment recomputes the day buckets and updated payroll inputs; one audit adjustment with reason/effective day", "refs": [RULES["discretion"], RULES["classification"]]},
            {"case": "QP1-C-A17-OT-AUTH", "expected": "authorization changes OT coverage and its payable premium; classification hours remain the same", "refs": [RULES["overtime"], RULES["classification"]]}
        ],
        "permission_boundaries": [
            {"flow": "T-1 manual attendance entry", "denied_actor": "U-104 payroll_accountant", "missing_permission": "attendance.attendance_record.manage", "expected_refusal": "action hidden; direct write returns 403"},
            {"flow": "T-6 pairing repair", "denied_actor": "U-104 payroll_accountant", "missing_permission": "attendance.punch.manage", "expected_refusal": "pair controls hidden; direct write returns 403"},
            {"flow": "T-8 adjustment", "denied_actor": "U-104 payroll_accountant", "missing_permission": "attendance.adjustment.create", "expected_refusal": "adjustment control hidden; direct write returns 403"},
            {"flow": "T-7 generic queue decision", "denied_actor": "U-104 payroll_accountant", "missing_permission": "attendance.queue.manage", "expected_refusal": "generic queue controls hidden; direct reject/defer write returns 403; do not use midnight choice as the denial probe because this role separately has classification.midnight_ph.decide"}
        ],
        "close_readiness": {"active_A19_close_blockers_ar": ["عمل إضافي غير مفوَّض", "فجوة راحة سالبة", "صافي سالب", "شرائح الضريبة مفقودة", "الروستر يتجاوز اليوم الاسمي", "تصنيف الشهر غير مكتمل"],
                           "expected_after_lane_b_actions": "the E03 July unauthorised_overtime blocker clears only after A-17 authorization; no other selected case maps to an A-19 close blocker. A-19 says midnight_ph_choice does not block close, although phase-4 classification spec §2.3 says an undecided item is treated as blocks_close — resolve this documented configuration/spec conflict with the rule owner before asserting close-ready.",
                           "rule_refs": [RULES["queue"], RULES["overtime"], RULES["midnight_ph"]]},
        "not_exercisable": [{"case": "ambiguous employee attribution / ambiguous badge", "reason": "No selected source badge has multiple valid employee mappings, and no source event resolves to multiple contracts/people. Creating competing identity records would invent arbitrary data."},
                             {"case": "July midnight + PH", "reason": "The seeded calendar has no July calendar holiday; confirmed 2026-06-17 was used for minimal date-only derivations."}],
    }
    (DATA / "oracle-qp1.json").write_text(json.dumps(data, ensure_ascii=False, indent=2, default=str) + "\n", encoding="utf-8")
    (DATA / "oracle-qp1.json").chmod(0o600)

    md = ["# QP-1 independent oracle", "",
          "This is the Lane B comparison target. It is derived from the pseudonymized source-event JSON, written rules, actual A-9/A-10 UI values, and the guarded calendar read. It does not import or call product calculation code.", "",
          "## Configured rule values and calculation method", "",
          "- Rounding: enabled, per day, nearest quarter-hour, half-up. Grace: 15 minutes and adds no payable time. Duplicate/noise windows: 3/5 minutes. Pairing/max-span: 20 hours. Discretion ceiling: 1.0 hour.",
          "- OT authorization is required at a zero-hour threshold; authorized premium ×1.25. Rest and recognized public-holiday multipliers are ×1.50. Midnight split is at local midnight and `bucket_source=overtime_first`.",
          "- A-19's six active close blockers are unauthorized OT, negative rest gap, negative net, missing tax bands, roster beyond nominal day, and incomplete month classification. It shows punch anomalies and `midnight_ph_choice` as non-blocking. Phase-4 spec §2.3 says an undecided midnight choice blocks close; preserve this config/spec conflict for the owner.",
          "- R-7 visible required hours used for the shift-rate denominator: June A1/A2 168, B4 174; July A1/A2 168, B4 204. June B4's generated pattern initially shows 186 hours, while R-7's holiday-aware readback is 174; use the visible R-7 value. July B4 reads 204. See data/QA08-roster-setup.json.",
          "- The seeded calendar contains May 1, May 25, May 27–30, June 17, and August 26. Only June 17 is confirmed in the adjacent-month range; it is recognized for CL-02/JPMC with `as_holiday`, already present before QA05. August 26 is not confirmed. No July holiday exists. The customer's recognition policy remains an open question.",
          "- Source roster data gives daily hours but no clock windows, so noise-pair roster assistance is not inferred. Rest/out-of-roster device hours are withheld until the supervisor positively accepts that record.",
          "- E-2 shows SS enrollment true and registered wage equal to the source monthly rate for each payroll-backed alias. Expected employee share is 7.5% of registered wage (BR-9a–BR-9d); the shift-worker basis remains inferred under DD-7. No source advances or other deductions are copied. Tax brackets are absent (DD-5), so rule-based net is before unverified tax.",
          "- Rules used: requirements §4.4 BR-1/2/3/5/5a/16, FR-ATT-14; §4.6 BR-9a–9d, BR-13; PRD §§5.3.3, 5.3.8, 5.4.3, 5.5.6; phase-3 spec §§2.5–2.14; phase-4 classification spec §2.3; phase-5 payroll spec §§2.3–2.9; M4 attendance RULES §§C/D/F/G; M5 classification RULES §§A/C; DECISIONS PD-20/PD-342/PD-349/DD-7/DD-17.", "",
          "## T-8 boundary", "",
          f"QP1-E01 {t8_day}: raw {show(D(e01_days_raw[t8_day])/D(3600))} h rounds down to {show(t8_base)} h. Lane B may set discretion to {show(t8_base + D(1))} h with reason and effective date {t8_day}; this is +1.0 h from raw device and is within the 1.0 h ceiling. A +1.25 h attempt should return 422 and leave values unchanged. Rule: requirements §4.4 BR-16; phase-3 spec §2.8; M4-R-F5/F7.", "",
          "## T-1 and T-6 input cases", "",
          "- **T-1 manual entry:** QP1-E02 has no source event on rostered absence 2026-07-29. Enter 06:00–18:00 with RC-11. Expected after write: 12.0000 h, basic 12.0000, OT/rest/PH 0. A second same-contract/day create returns 409 `AttendanceRecordExists`; 2025-12-31 is before synthetic contract start 2026-01-01 and returns 422 `ContractNotEffective`. A closed period returns 409 `PeriodClosed`; Lane A leaves July open, so no closed-month fixture is created. Reclassification should appear immediately in the July input. Rule: phase-3 spec §§2.11–2.12; manual-attendance design MA-1/MA-2; phase-4 spec §§2.8–2.9.",
          "- **T-6 pair repair:** QP1-E04 row 1684 IN 06:10 to row 1682 OUT 18:07 is 11.9500 exact, rounds to 12.0000, all basic against the 12-hour A1 day. RC-04 requires a note. Row 1682 also belongs to the discarded row 1683/1682 noise pair; if T-6 does not offer it, Lane B must record BLOCKED instead of making a new punch. Rule: phase-3 spec §§2.5–2.6/2.11; FR-ATT-14; manual-attendance design MA-2/MA-4.", "",
          "## Permission boundaries", "",
          "U-140 project_manager is the working exception actor: it has the attendance write/queue/OT permissions and CL-02 scope. U-121 site_supervisor is scoped to CEM, so it is not the Phosphate actor. U-104 payroll_accountant is the denied actor. For manual T-1, T-6 repair, T-8 adjustment, and a generic T-7 reject/defer, expect hidden write controls and 403 on a direct write; U-104 separately has `classification.midnight_ph.decide`, so do not use the midnight-choice endpoint as the T-7 denial probe. Role/scope/permission evidence: `AR00-acl-role-permissions-readonly-verification.txt` and the guarded actor/scope readback.", "",
          "## A-17 and post-correction effects", "",
          "QP1-E03 2026-07-25 is 06:10–00:20 (+1 day): 18.1667 exact → 18.2500 payable, 12.0000 basic + 6.2500 OT. With required authorization, an A-17 person-day grant with the synthetic QP1_OT_01 reason and an explicitly QA-only supporting file makes the 6.25 h ×1.25 premium JOD 64.6902. The punches' classification hours stay unchanged; only OT coverage/premium and the A-19 blocker change. E03 rest-day work on Jul 13, 14, 27, and 28 is 48.5000 h; positive acceptance changes it from withheld to rest-day hours ×1.50 (JOD 602.3959). Rules: BR-2/3/6a/8, phase-3 §§2.10/2.14, phase-4 §§2.2/2.4/2.9, phase-5 §§2.3–2.6.", "",
          "## July per-day ledger", "",
          "The JSON has every roster day for QP1-E01…E04 and E06, and import-only unknown-badge events for E05. `days_before_lane_b_actions` is the cleaned, auto-paired baseline; `days_after_planned_lane_b_actions` applies the stated T-1/T-6/T-8/T-2/T-7 actions. Exact source times and source row references are retained in JSON; public labels contain aliases only.", "",
          "| Alias | Raw → kept | Collapsed dup rows | Noise rows | Orphan/unpaired/>20 h | July rule hours before | After planned actions | Customer source attendance |", "|---|---:|---:|---:|---:|---:|---:|---:|"]
    for alias, row in july.items():
        q = row["queue_items_before_actions"]
        counts = {k: sum(x["kind"] == k for x in q) for k in ("orphan_out", "unpaired_punch", "over_20h_span")}
        before = row["payroll_before_lane_b_actions"]
        after = row["payroll_after_planned_lane_b_actions"]
        customer = row["customer_comparison"].get("customer_sheet_attendance_hours", "—")
        md.append(f"| {alias} | {row['cleaning']['raw_event_count']} → {row['cleaning']['kept_event_count']} | {', '.join(map(str,row['cleaning']['collapsed_duplicate_rows'])) or 'none'} | {', '.join(map(str,row['cleaning']['discarded_noise_rows'])) or 'none'} | {counts['orphan_out']}/{counts['unpaired_punch']}/{counts['over_20h_span']} | {before['attendance_hours'] if before else 'no payroll'} | {after['attendance_hours'] if after else 'no payroll'} | {customer} |")
    md += ["", "### Rule-based July payroll lines", "",
           "Amounts below use the observed E-2 SS state and source registered wages, with 7.5% employee share. No source deductions or advances are recreated as UI entries. `net_before_unverified_tax_jod` excludes missing tax brackets. Compare source SALARY lines below; customer attendance is roster-capped and can include customer-specific OT/rest formulas.", "",
           "| Alias | Stage | Basic | Authorized OT premium | Rest premium | PH work premium | Holiday allowance | Allowances | SS | Gross | Net before tax | Basic/OT/rest/PH hours |", "|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|"]
    for alias, row in july.items():
        for stage, key in (("before Lane B actions", "payroll_before_lane_b_actions"), ("after planned actions", "payroll_after_planned_lane_b_actions")):
            p = row[key]
            if not p:
                md.append(f"| {alias} | {stage} | — | — | — | — | — | — | — | — | — | no payroll twin |")
                continue
            l = p["lines_jod"]
            md.append(f"| {alias} | {stage} | {l['basic']} | {l['authorized_overtime_premium']} | {l['rest_day_premium']} | {l['holiday_work_premium']} | {l['holiday_allowance']} | {l['allowances']} | {p['ss_employee_jod']} | {p['gross_jod']} | {p['net_before_unverified_tax_jod']} | {p['basic_hours']}/{p['overtime_hours']}/{p['rest_hours_payable']}/{p['holiday_hours']} |")
    md += ["", "### Customer SALARY comparison", "",
           "Run 01 documented the same source-vs-punch pattern: customer attendance is roster-capped, and the customer sheet may pay OT without authorization evidence; BR-3/BR-6a and the configured rule set determine this oracle. The source figures below are evidence, not replacement expectations. Rule-based July before/after amounts are in the preceding table and full detail in JSON.", "",
           "| Alias | Source attendance h | Rule before → after h | Source basic/OT/rest h | Source gross / SS / net JOD | Difference to rule after | Note |", "|---|---:|---:|---|---|---:|---|"]
    customer_notes = {
        "QP1-E01": "Source records 168 roster hours; 14 real overnight pairs produce 179.25 h before T-8 and 180.25 after +1.0 h.",
        "QP1-E02": "Source records 191.5 h and an absence Jul 29; punch rule yields 204.25 h before T-1. The planned manual entry adds 12 h.",
        "QP1-E03": "Source pays 6 OT h and 48 rest h; punch rule yields 19.75 OT / 48.5 rest. Authorization gates the 6.25 h premium; configured rest multiplier is ×1.50.",
        "QP1-E04": "Source records 181 h / 13 OT; kept-only is 170 h, planned repair makes 182 h / 14.75 OT. Rows 1682–1683 are noise in baseline.",
        "QP1-E05": "No matching SALARY, attendance or roster row; no source rate or payroll lines.",
        "QP1-E06": "Source records 184 h; punch rule yields 185.25 h. Source net includes a JOD 250 advance recovery, intentionally not recreated in QA setup."
    }
    for alias, row in july.items():
        comparison = row["customer_comparison"]
        source_lines = comparison.get("customer_salary_lines", {})
        before, after = row["payroll_before_lane_b_actions"], row["payroll_after_planned_lane_b_actions"]
        if not source_lines or not before or not after:
            md.append(f"| {alias} | — | no payroll → no payroll | — | — | — | {customer_notes[alias]} |")
            continue
        rule_source_total = D(after["gross_jod"])
        source_gross = D(str(source_lines.get("customer_gross_jod", 0)))
        delta = rule_source_total - source_gross
        source_mix = f"{source_lines.get('customer_basic_hours', '—')}/{source_lines.get('customer_ot_125_hours', '—')}/{source_lines.get('customer_rest_day_hours', '—')}"
        source_money = f"{source_lines.get('customer_gross_jod', '—')} / {source_lines.get('customer_ss_employee_jod', '—')} / {source_lines.get('customer_net_jod', '—')}"
        md.append(f"| {alias} | {source_lines.get('customer_attendance_hours', '—')} | {before['attendance_hours']} → {after['attendance_hours']} | {source_mix} | {source_money} | {show(delta)} | {customer_notes[alias]} |")
    md += ["", "## Derived June cases", "",
           "Every derived row changes only the date; clock, state, source row, synthetic badge, and device remain unchanged. Batch 2 contains the three calendar-holiday pairs plus the minimal >20-hour case. The holiday crossings each raise `midnight_ph_choice`; the >20-hour pair is deferred/escalated under T-7 and remains flagged. Expected classification is:", "",
           "| Case | Alias / source rows | IN → OUT (times) | Raw → rounded h | Holiday segment | Basic / OT / rest / PH h | Queue/action |", "|---|---|---|---:|---:|---:|---|"]
    for c in derived:
        cls = c["classification"]
        action = "`midnight_ph_choice`; accept `overtime_first` default" if "midnight_ph_choice" in c["queue_items"] else "`over_20h_span`; defer, then escalate"
        md.append(f"| {c['case_id']} | {c['alias']} / {c['rows']} | {c['clock_times_only'][0]} → {c['clock_times_only'][1]} | {c['raw_hours']} → {c['rounded_hours']} | {c['holiday_segment_hours_exact']} h | {cls['basic']} / {cls['overtime']} / {cls['rest_day']} / {cls['holiday']} | {action} |")
    md += ["", "### June case-only payroll contributions after midnight choice", "",
           "These represent only holiday-pair rows in Batch 2, not a complete June payroll; no other June punches or source June pay sheet were supplied. Monthly SS is shown as a full-June amount if the full payroll were computed; the partial batch has no asserted SS/net line.", "",
           "| Alias | Basic h | OT h | Rest h | PH h | Basic JOD | OT premium JOD | Rest JOD | PH JOD | Allowances | Case gross JOD | Full-month SS if computed | Partial-June net |", "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|"]
    for alias, p in derived_payroll.items():
        l = p["payroll_lines_after_midnight_choice"]["lines_jod"]
        h = p["aggregated_classification_hours"]
        ss_full = p["monthly_ss_employee_jod_if_full_payroll"]
        md.append(f"| {alias} | {h['basic']} | {h['overtime']} | {h['rest_day']} | {h['holiday']} | {l['basic']} | {l['authorized_overtime_premium']} | {l['rest_day_premium']} | {l['holiday_work_premium']} | {l['allowances']} | {p['payroll_lines_after_midnight_choice']['gross_jod']} | {ss_full} | not assertable |")
    md += ["", "## Unavailable cases and comparison notes", "",
           "- Ambiguous employee attribution / ambiguous badge is not sourceable: no selected raw badge has multiple effective person mappings and no multiple contracts cover an event. Creating an artificial collision would exceed the one-variable derived-case rule.",
           "- There is no July recognized calendar holiday. June 17 supplies three minimal date-only derived crossings: workday→holiday, holiday→workday, and holiday on a roster rest day.",
           "- Known customer-versus-punch gaps remain visible in `customer_comparison`: the customer sheet uses its own daily totals and premiums; Lane B must compare both instead of treating the source payroll amount as the attendance oracle.",
           "- The public files contain aliases and source workbook sheet/row references only. Names, badge crosswalk, and private profiling remain under `tajwal-qa-work/private-qp1/`.", ""]
    (DATA / "oracle-qp1.md").write_text("\n".join(md), encoding="utf-8")
    (DATA / "oracle-qp1.md").chmod(0o600)
    print(json.dumps({"aliases": list(ALIASES), "t8_case": {"date": t8_day, "raw_hours": show(D(e01_days_raw[t8_day])/D(3600)), "rounded": show(t8_base)},
                      "july_payroll": {a: {"before": p["payroll_before_lane_b_actions"]["attendance_hours"] if p["payroll_before_lane_b_actions"] else None,
                                           "after": p["payroll_after_planned_lane_b_actions"]["attendance_hours"] if p["payroll_after_planned_lane_b_actions"] else None,
                                           "queues": {k: sum(q["kind"] == k for q in p["queue_items_before_actions"]) for k in ("orphan_out", "unpaired_punch", "over_20h_span")}}
                                        for a,p in july.items()},
                      "derived_cases": [{"id": c["case_id"], "hours": c["rounded_hours"], "class": c["classification"]} for c in derived],
                      "outputs": ["data/oracle-qp1.json", "data/oracle-qp1.md"]}, indent=2))


if __name__ == "__main__":
    main()
