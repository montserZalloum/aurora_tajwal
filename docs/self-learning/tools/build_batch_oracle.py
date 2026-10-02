#!/usr/bin/env python3
"""Expected-value (oracle) checkpoints for one learning batch.

    python docs/self-learning/tools/build_batch_oracle.py 1

Reads cohorts/phosphate-2026-07/inventory.yaml (generated from the real files and
checked against the verified scripts) and batches/batch-<n>/members.yaml, and writes
batches/batch-<n>/oracle.yaml.

Three layers per value, never mixed:
  reference  — the client's own workbook figure (verified cell-by-cell)
  system     — what Tajwal should show, ONLY where it follows deterministically from
               code + the seeded rule parameters (formula and pointer stored with it)
  unknown    — anything the sources cannot establish; resolved by observation and
               recorded in the session log, never guessed here
"""
import os
import sys

import yaml

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
COHORT = os.path.join(ROOT, "docs", "self-learning", "cohorts", "phosphate-2026-07")
INV = os.path.join(COHORT, "inventory.yaml")

# Rule parameters read (SELECT only) from tajwal_fresh on 2026-10-01: draft site profile
# PHOSPHATE vs the active system rule set v1. Re-read before payroll — the learner may
# activate/alter the profile. Code: api/src/money/payroll/templates/premiums.ts:9-11,58-69.
PROFILE = {
    "PHOSPHATE (draft site profile)": {"rest_day_multiplier": 1.25, "ot_multiplier": 1.25,
                                       "ss_pot": "full_salary", "ss_day_threshold": 8, "ss_rate": 0.075},
    "system rule set v1 (fallback)": {"rest_day_multiplier": 1.5, "ot_multiplier": 1.25,
                                      "ss_pot": "registered_wage", "ss_day_threshold": 16, "ss_rate": 0.075},
}


def r4(x):
    return round(x, 4)


def main(n):
    inv = yaml.safe_load(open(INV, encoding="utf-8"))
    bdir = os.path.join(COHORT, "batches", f"batch-{n}")
    members = yaml.safe_load(open(os.path.join(bdir, "members.yaml"), encoding="utf-8"))
    emp = {e["row"]: e for e in inv["employees"]}
    pats = inv["patterns"]
    out = {"meta": {
        "batch": n, "generated_by": "docs/self-learning/tools/build_batch_oracle.py",
        "inventory": "docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml",
        "layers": "reference = client workbook (verified); system = deterministic from code + rule params; unknown = observe, never guess",
        "rule_params_source": "tajwal_fresh rule/rule_set SELECT 2026-10-01; api/src/money/payroll/templates/premiums.ts",
        "calibration": ("Opus-reviewed code derivation for SALARY row 54 (same B1 pattern, 25 Sep, dev rules): "
                        "system basic 200.75 h vs sheet 198.5; OT 32.5 h vs 28.5 (unauthorised → paid 0); rest 67.25 h vs 65.5 "
                        "(paid ×1.5 only after per-day acceptance) — docs/end-user-training/محمد-ابراهيم-محمد-علاونه/lessons/25-payroll-run.html, 26-payslip.html. "
                        "Lesson: system HOURS come from punches + rules and differ from the sheet by small amounts; never assert sheet hours as the system value."),
    }, "employees": []}

    for m in members["members"]:
        e = emp[m["row"]]
        h, p, fp = e["hours"], e["pay"], e["fingerprint"]
        pat = pats[e["pattern_code_E"]]
        sal, req = e["salary_C"], h["required_AL"]
        roster_days = {d + 1: v for d, v in enumerate(pat["july_daily_hours"]) if v}
        ck = {}
        ck["roster"] = {
            "what": "R-7 «عرض المطلوب» after the assignment",
            "system": {"required_hours_july": req, "roster_work_days_july": pat["work_days"],
                       "roster_hours_by_day": roster_days},
            "basis": f"pattern {e['pattern_code_E']} = {pat['source']}; deterministic once cycle + anchor match (see BATCH.md)",
        }
        ck["import"] = {
            "what": "T-5 import of Transaction_July_2026.xlsx, then T-6 punch inspector for this person",
            "system": {"punches_in_export": fp.get("punch_count"), "july_shifts_paired_by_verified_rule": fp.get("shift_count_july"),
                       "days_with_shift_start": fp.get("days_with_shift_start"), "devices": fp.get("devices"),
                       "export_employee_id_badge": fp.get("export_employee_id")},
            "note": ("the export's punch count is certain; the system's own pairing may differ from the verified script's "
                     "on anomalous days — those days are listed under attention_days"),
            "attention_days": {
                "two_shift_starts_same_day": fp.get("days_with_two_shift_starts"),
                "over_16h_shifts": fp.get("long_shifts_over_16h"),
                "presence_diffs_vs_sheet": fp.get("presence_diffs_vs_sheet"),
                "orphan_check_in": fp.get("orphan_check_in"), "orphan_check_out": fp.get("orphan_check_out"),
            },
        }
        actual = {d + 1: v for d, v in enumerate(e["daily_hours_F_AJ"]) if v}
        ck["attendance"] = {
            "what": "T-4 «شهر الموظف الواحد» / T-1 grid after classification",
            "reference": {"sheet_daily_actual_hours": actual, "basic": h["basic_AM"], "overtime": h["overtime_AN"],
                          "rest_day_work": h["rest_day_AQ"], "sick": h["sick_BE"], "annual": h["annual_BG"],
                          "days_attended_BZ": e["attendance_days_BZ"]},
            "system": {"days_with_punches": len(fp.get("days_with_shift_start") or [])},
            "unknown": ["system basic/OT/rest hour totals (punch-derived, quarter-hour rounding, pairing) — record what T-4 shows, then explain the delta from the reference"],
        }
        if e.get("annual_leave") or e.get("sick_leave"):
            ck["leave"] = {
                "what": "leave entry (needs leave types — none exist in the fresh DB)",
                "reference": {"annual": e.get("annual_leave"), "sick": e.get("sick_leave")},
                "unknown": ["how the system pays these hours: no leave_type rows in tajwal_fresh; leave_policy pays by type, sheet pays hours ÷ 240 × salary"],
            }
        # payroll: deterministic formulas evaluated on the REFERENCE hours (labelled as such)
        b_h, ot_h, r_h = h["basic_AM"], h["overtime_AN"], h["rest_day_AQ"]
        hourly = sal / req
        sys_pay = {}
        for label, prm in PROFILE.items():
            ss = r4(sal * prm["ss_rate"]) if prm["ss_pot"] == "full_salary" else "needs ss_registered_wage on the contract"
            sys_pay[label] = {
                "basic_pay": r4(b_h * hourly),
                "overtime_pay_if_all_authorised": r4(ot_h * hourly * prm["ot_multiplier"]),
                "rest_day_pay": r4(r_h * hourly * prm["rest_day_multiplier"]),
                "social_security_if_enrolled": ss,
            }
        ck["payroll"] = {
            "what": "P-2 run → P-4 payslip",
            "reference": {k: p[k] for k in ("basic_pay_AV", "overtime_pay_AW", "rest_day_pay_AY", "personal_allowances_BB",
                                            "sick_pay_BF", "annual_pay_BH", "gross_BI", "social_security_BJ",
                                            "advance_recovery_BK", "other_deductions_BM", "total_deductions_BN",
                                            "net_BO", "bank_net_BQ")},
            "reference_formulas": {
                "basic": f"{b_h} × {sal}/{req}", "overtime": f"{ot_h} × {sal}/248 × 1.25",
                "rest_day": f"{r_h} × {sal}/248 × 1.25", "leave": "hours/240 × salary",
                "social_security": f"7.5% × {sal} when ≥ 8 attendance days", "bank_net": "TRUNC(net, 2)",
            },
            "system_given_reference_hours": sys_pay,
            "system_formulas": {
                "basic": "basic_h × salary ÷ required_h (shifts pay model)",
                "overtime": "AUTHORISED ot_h × salary ÷ required_h × ot multiplier; unauthorised OT pays 0 (ot_authorization mode=required)",
                "rest_day": "rest_h × salary ÷ required_h × rest_day_multiplier (1.25 PHOSPHATE profile / 1.5 system default)",
                "social_security": "7.5% of pot; pot/threshold come from ss_policy of the resolved rule set",
            },
            "known_differences_from_reference": [
                "OT and rest-day hourly base: system salary÷required, sheet salary÷248",
                "OT pays only when authorised (A-17)",
                "income tax: rule applies=true but income_tax_bracket table is EMPTY in tajwal_fresh — run outcome unknown",
                "leave pay depends on leave types the learner creates (none in fresh DB)",
            ],
            "unknown": ["final gross/net — depends on observed hours, authorisations, leave types and tax outcome"],
        }
        if p["advance_recovery_BK"] or p["personal_allowances_BB"] or p["other_deductions_BM"]:
            ck["money_items"] = {
                "reference": {"personal_allowance_BB": p["personal_allowances_BB"], "advance_recovery_BK": p["advance_recovery_BK"],
                              "advance_remaining_BP": p["advance_remaining_BP"], "other_deductions_BM": p["other_deductions_BM"],
                              "advance_ledger": e.get("advances")},
                "unknown": ["which screen/record type carries each item in Tajwal — establish at that step from app/src + api/src"],
            }
        out["employees"].append({"row": e["row"], "name": e["name"], "pattern": e["pattern_code_E"],
                                 "salary": sal, "cases": m["cases"], "checkpoints": ck})

    with open(os.path.join(bdir, "oracle.yaml"), "w", encoding="utf-8") as fh:
        fh.write("# GENERATED by docs/self-learning/tools/build_batch_oracle.py — do not hand-edit.\n")
        yaml.safe_dump(out, fh, allow_unicode=True, sort_keys=False, width=140)
    print(f"OK → {os.path.relpath(os.path.join(bdir, 'oracle.yaml'), ROOT)}")


if __name__ == "__main__":
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 1)
