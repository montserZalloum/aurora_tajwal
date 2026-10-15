#!/usr/bin/env python3
"""Build compact, run-local proof tables from the immutable sequence-2 reads."""
from __future__ import annotations

import csv
import json
from decimal import Decimal
from pathlib import Path

RUN = Path(__file__).resolve().parent.parent
DATA, SYSTEM = RUN / "data", RUN / "system"
expected = json.loads((RUN / "calc" / "expected.json").read_text(encoding="utf-8"))
attendance = json.loads((SYSTEM / "attendance.json").read_text(encoding="utf-8"))
payslips = json.loads((SYSTEM / "payslips.json").read_text(encoding="utf-8"))
seq2 = json.loads((DATA / "stage2-maint05-p2-seq2-run.json").read_text(encoding="utf-8"))

actual_slips = {row["alias"]: row for row in payslips["slips"]}
expected_people = {row["alias"]: row for row in expected["employees"]}
record_by_alias = {}
for row in attendance["records"]:
    record_by_alias.setdefault(row["alias"], []).append(row)

rest_rows = []
for alias in ("N12", "N18"):
    slip = actual_slips[alias]
    rest_line = next(row for row in slip["lines"] if row["lineType"] == "rest_entitlement")
    basic_line = next(row for row in slip["lines"] if row["lineType"] == "basic")
    expected_lines = expected_people[alias]["payslip_lines"]
    expected_rest = expected_lines["rest_entitlement"]["system_by_written_rule"]
    expected_basic = expected_lines["basic"]["system_by_written_rule"]
    accepted_rest_work = []
    for row in record_by_alias.get(alias, []):
        c = row.get("classification", {})
        if c.get("rosterDayKind") == "rest" and c.get("actualSeconds", 0) > 0:
            accepted_rest_work.append({
                "date": row["date"],
                "actual_seconds": c["actualSeconds"],
                "rest_day_seconds": c["restDaySeconds"],
                "classification_trace_id": c.get("traceId"),
            })
    worked_days = int(expected_rest["worked_days"])
    pattern_days = int(expected_rest["pattern_days"])
    actual_worked_days = worked_days + len(accepted_rest_work)
    rest_rows.append({
        "alias": alias,
        "database": payslips["database"],
        "payroll_run_id": payslips["run"]["id"],
        "accepted_rest_day_work": accepted_rest_work,
        "expected_worked_days": worked_days,
        "observed_worked_days_if_rest_work_counts": actual_worked_days,
        "pattern_days": pattern_days,
        "gap_hours": expected_rest["gap_hours"],
        "expected_completion_ratio": f"{worked_days}/{pattern_days}",
        "observed_completion_ratio_from_day_input": f"{actual_worked_days}/{pattern_days}",
        "expected_rest_hours": expected_rest["quantity_hours"],
        "persisted_rest_seconds": rest_line["quantitySeconds"],
        "persisted_rest_hours": str(Decimal(str(rest_line["quantitySeconds"])) / Decimal(3600)),
        "expected_basic_jod": expected_basic["amount"],
        "actual_basic_jod": basic_line["exactAmount"],
        "basic_delta_jod": str(Decimal(str(basic_line["exactAmount"])) - Decimal(str(expected_basic["amount"]))),
        "basic_rule_id": basic_line["ruleId"],
        "basic_trace_id": basic_line["traceId"],
        "rest_rule_id": rest_line["ruleId"],
        "rest_trace_id": rest_line["traceId"],
        "evidence": "system/payslips.json + system/attendance.json + calc/expected.json",
    })

inv12 = []
for slip in payslips["slips"]:
    residual = Decimal(str(slip["gross"])) - Decimal(str(slip["deductions"])) - Decimal(str(slip["net"]))
    inv12.append({"alias": slip["alias"], "gross": slip["gross"], "deductions": slip["deductions"], "net": slip["net"], "residual": str(residual)})
if any(Decimal(row["residual"]) != 0 for row in inv12):
    raise SystemExit("INV-12 failed on at least one sequence-2 payslip.")

advances = seq2["sequence2AdvanceRecoveryByPerson"]
installments = [item for person in advances for item in person.get("installments", [])]
if len(installments) != 41 or sum(Decimal(str(item["amount"])) for item in installments) != Decimal("4950.00"):
    raise SystemExit("Sequence-2 advance read-back does not reconcile to 41 installments / 4,950 JOD.")
if any(item.get("runSequence") != 2 or item.get("runId") != payslips["run"]["id"] for item in installments):
    raise SystemExit("At least one advance instalment is not bound to sequence 2.")

DATA.mkdir(mode=0o700, parents=True, exist_ok=True)
(DATA / "stage2-maint05-rest-completion-readback.json").write_text(json.dumps({
    "database": payslips["database"], "payroll_run_id": payslips["run"]["id"],
    "existing_gap": "G-55", "people": rest_rows,
}, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
(DATA / "stage2-maint05-inv12-person-readback.json").write_text(json.dumps({
    "database": payslips["database"], "payroll_run_id": payslips["run"]["id"],
    "person_count": len(inv12), "verified": True, "people": inv12,
}, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
with (DATA / "stage2-maint05-g49-seq2-by-person.csv").open("w", newline="", encoding="utf-8") as stream:
    writer = csv.DictWriter(stream, fieldnames=["alias", "jobNumber", "installmentCount", "totalMayAmount", "sequence2_advance_ids", "sequence2_line_ids"])
    writer.writeheader()
    for person in advances:
        writer.writerow({
            "alias": person["alias"],
            "jobNumber": person["jobNumber"],
            "installmentCount": person["installmentCount"],
            "totalMayAmount": person["totalMayAmount"],
            "sequence2_advance_ids": ";".join(item["advanceId"] for item in person.get("installments", [])),
            "sequence2_line_ids": ";".join(item["postedPayslipLineId"] for item in person.get("installments", [])),
        })
print(json.dumps({"rest_case_rows": len(rest_rows), "inv12_people": len(inv12), "advance_person_rows": len(advances), "advance_installments": len(installments), "advance_total": "4950.00"}, ensure_ascii=False))
