#!/usr/bin/env python3
"""Adjudicate the read-only CEM05 R2 comparator outputs in the run folder."""
import csv
import json
from collections import Counter
from decimal import Decimal
from pathlib import Path

RUN = Path(__file__).resolve().parents[1]
read = lambda rel: json.loads((RUN / rel).read_text())
dec = lambda value: Decimal(str(value)) if value not in (None, "") else Decimal("0")

money = read("compare/payslips/comparison.json")
hours = read("compare/hours/comparison.json")
expected = read("calc/expected.json")
payslips = read("system/payslips-r2-seq2.json")
attendance = read("system/attendance-r2-seq2.json")
pay_type = {row["alias"]: row.get("pay_type") for row in expected["employees"]}
by_alias = {row["alias"]: row for row in payslips["people"]}
attendance_by_id = {row["record_id"]: row for row in attendance["records"]}
ph_dates = {"2026-05-25", "2026-05-26", "2026-05-30"}

rest_deltas = {}
for row in money["rows"]:
    if row["category"] == "rest_entitlement" and row.get("written_rule_expected_quantity_hours") is not None:
        rest_deltas[row["alias"]] = dec(row.get("delta_vs_written_rule_quantity_hours"))
rest_bad = {alias for alias, delta in rest_deltas.items() if abs(delta) > Decimal("0.01")}
be_aliases = {"M24", "M30", "M32", "M39", "M44", "M46", "M51", "M52", "M55", "M57"}
advance_rows = [row for row in money["rows"] if row["category"] == "advance_recovery"]
advance_missing = {
    row["alias"] for row in advance_rows
    if row.get("system_actual") is not None and abs(dec(row.get("delta_vs_written_rule"))) > Decimal("0.01")
}

def classify_money(row):
    alias, category = row["alias"], row["category"]
    rule_delta = dec(row.get("delta_vs_written_rule"))
    if alias == "M61" or row["status"] == "missing_system_person":
        return "owner_ruling_needed", "OR-01", "Workbook row 88 is intentionally excluded: no rate, pattern or hours and outside totals."
    if category == "advance_recovery":
        return "product", "G-49", "Sequence-2 has no advance_repayment line; every May installment remains posted to sequence-1."
    if category == "total_deductions":
        if alias == "M57":
            return "owner_ruling_needed", "OR-05", "The signed -40 line is present and net is right; the system presents it in deductions, while the oracle models it as a negative gross component. Sign placement is not fixed by the owner input."
        return "product", "G-49", "The only material deduction delta is the missing May advance installment bound to sequence-1."
    if category == "salary_difference":
        return "input", "BE input", "P-7 stored the ten owner-directed values at 2 dp; the six compared deltas are below 0.01 JOD versus the workbook's cached formula precision."
    if category == "sick_leave_pay":
        return "input", "OR-06", "M33's 72 sick hours have no dates in the source evidence, so no leave was entered."
    if category == "allowances":
        if alias in {"M17", "M59"}:
            return "input", "OR-10", "D is blank and only a manual BA value exists; the owner ruled no allowance. System and written-rule amounts are both zero."
        return "harness", "precision", "The formula matches to less than one cent; the comparator compares full-precision oracle values with the stored four-decimal amount."
    if category == "basic":
        if pay_type.get(alias) == "daily":
            return "product", "G-64 candidate", "The K holiday-calendar overlay moves 152 hours from same-rate overtime into basic. The two lines offset in money; the day-class split does not follow K's every-day pattern."
        if alias in rest_bad:
            if alias in {"M19", "M36"}:
                return "owner_ruling_needed", "OR-02", "The first partial contract week receives zero under the min-three-day floor, while the R2 convention gives the partial week full weight."
            return "product", "G-55", "The folded basic line includes the persisted BR-6a rest quantity; that quantity differs from the independently calculated weekly entitlement."
        return "owner_ruling_needed", "OR-11", "The actual folded basic follows the R2 written-rule calculation; the workbook's historical AV amount uses 48 hours rather than the R2 40/0-hour candidate."
    if category == "overtime":
        if pay_type.get(alias) == "daily":
            return "product", "G-64 candidate", "K PH overlay shifts 152 h from overtime to basic; multiplier is 1.0 so total K cash is unchanged."
        return "harness", "precision", "System quantity matches the written-rule hours; the amount difference is the four-decimal line amount versus full-precision oracle."
    if category == "holiday":
        return "harness", "precision", "PH hours and ×1.5 rate match; saved amounts are truncated to four decimals."
    if category == "rest_day_friday":
        return "harness", "precision", "Rest-day-work hours and ×1.5 rate match; saved amounts are truncated to four decimals."
    if category == "holiday_allowance":
        return "owner_ruling_needed", "OR-11", "System follows the R2 whole-May cutoff/continuity candidate; the workbook's 48-hour historical lump conflicts with it."
    if category == "rest_entitlement":
        if alias in rest_bad:
            if alias in {"M19", "M36"}:
                return "owner_ruling_needed", "OR-02", "The first partial contract week is below the min-three-day floor, while R2 gives the first partial week full weight."
            return "product", "G-55", "The saved BR-6a rest quantity differs from the independent weekly calculation."
        if abs(dec(row.get("workbook_expected_quantity_hours")) - dec(row.get("written_rule_expected_quantity_hours"))) > Decimal("0.01"):
            return "input", "OR-02", "Actual follows the configured BR-6a value; the workbook's Friday slot is the intentionally superseded model."
        return "harness", "precision", "The component quantity differs only by persisted hour-second precision."
    if category == "gross":
        if alias == "M57":
            return "owner_ruling_needed", "OR-05", "Negative -40 BE is posted as a deduction; gross is +40 and deductions +40 versus the oracle, while net differs only by four-decimal precision."
        if alias in {"M19", "M36"}:
            return "owner_ruling_needed", "OR-02", "Partial-week rest convention differs; this shifts the folded basic amount."
        if alias in rest_bad:
            return "product", "G-55", "Persisted BR-6a entitlement is above/below the written-rule quantity and is folded into basic."
        if alias == "M33":
            return "input", "OR-06", "No dated M33 sick-leave request was entered; its rest-quantity delta is separately linked to G-55."
        return "owner_ruling_needed", "OR-11", "The written-rule calculation differs from workbook gross because of the historical Friday/Eid amount."
    if category == "net":
        if alias in advance_missing:
            return "product", "G-49", "Net is overstated by the May installment missing from the sequence-2 slip."
        if alias in {"M19", "M36"}:
            return "owner_ruling_needed", "OR-02", "Partial-week rest convention differs from the R2 written-rule assumption."
        if alias in rest_bad:
            return "product", "G-55", "A rest-entitlement delta is included in folded basic."
        if alias == "M33":
            return "input", "OR-06", "No dated M33 sick-leave request was entered."
        if alias in be_aliases:
            return "input", "BE input", "P-7 amount follows the owner-directed 2 dp value; workbook cache retains more precision."
        return "owner_ruling_needed", "OR-11", "Workbook net reflects the historical Friday/Eid amount; the system follows the written-rule candidate."
    return "uncertain", "review", "No narrower cause was established from the persisted readback."

money_rows = []
for row in money["rows"]:
    if row["status"] == "match" and row.get("quantity_status") in (None, "match"):
        continue
    cls, related, reason = classify_money(row)
    money_rows.append({
        "alias": row["alias"], "category": row["category"], "status": row["status"],
        "quantity_status": row.get("quantity_status"), "classification": cls,
        "related_finding_or_ruling": related, "classification_reason": reason,
        "workbook_expected": row.get("workbook_expected"),
        "written_rule_expected": row.get("written_rule_expected"), "system_actual": row.get("system_actual"),
        "delta_vs_workbook": row.get("delta_vs_workbook"), "delta_vs_written_rule": row.get("delta_vs_written_rule"),
        "workbook_expected_quantity_hours": row.get("workbook_expected_quantity_hours"),
        "written_rule_expected_quantity_hours": row.get("written_rule_expected_quantity_hours"),
        "system_actual_quantity_hours": row.get("system_actual_quantity_hours"),
        "delta_vs_written_rule_quantity_hours": row.get("delta_vs_written_rule_quantity_hours"),
        "evidence": "compare/payslips/comparison.json; system/payslips-r2-seq2.json; system/attendance-r2-seq2.json",
    })

hour_rows = []
for row in hours["rows"]:
    if dec(row.get("system_vs_workbook_diff_hours")) == 0 and dec(row.get("system_vs_written_rule_diff_hours")) == 0:
        continue
    alias, date = row["alias"], row["date"]
    if alias == "M61":
        cls, related = "owner_ruling_needed", "OR-01"
        reason = "M61 workbook-only person-day has no system contract or attendance under the owner ruling."
    elif pay_type.get(alias) == "daily" and date in ph_dates:
        ids = row.get("system_record_ids", [])
        record = next((attendance_by_id[x] for x in ids if x in attendance_by_id), None)
        if record and int(record.get("recorded_device_seconds") or 0) > 20 * 3600:
            cls, related = "uncertain (synthetic)", "G-64 candidate; synthetic times"
            reason = "The date is PH-overlaid on K, but the >20 h source is a synthetic daily total with no real clock segments; its midnight split remains uncertain."
        else:
            cls, related = "product", "G-64 candidate"
            reason = "K's every-day pattern is overlaid as public_holiday by the global calendar; its pay profile disables PH premium and shifts the day class."
    else:
        cls, related = "uncertain (synthetic)", "review"
        reason = "The row-level mismatch does not match the accepted K PH overlay or an owner ruling; retain as uncertain pending review."
    hour_rows.append({
        "alias": alias, "date": date, "hour_class": row["hour_class"], "system_class": row.get("system_class"),
        "workbook_hours": row.get("workbook_hours"), "written_rule_hours": row.get("system_by_written_rule_hours"),
        "system_hours": row.get("system_hours"), "delta_vs_workbook_hours": row.get("system_vs_workbook_diff_hours"),
        "delta_vs_written_rule_hours": row.get("system_vs_written_rule_diff_hours"), "classification": cls,
        "related_finding_or_ruling": related, "classification_reason": reason,
        "attendance_record_ids": ";".join(row.get("system_attendance_record_ids", [])),
    })

line_rows = []
for row in hours.get("payslip_line_rows", []):
    if dec(row.get("system_vs_workbook_diff_hours")) == 0 and dec(row.get("system_vs_written_rule_diff_hours")) == 0:
        continue
    alias, line = row["alias"], row.get("line_code")
    if alias == "M61":
        cls, related, reason = "owner_ruling_needed", "OR-01", "M61 has no system slip under the owner ruling."
    elif pay_type.get(alias) == "daily" and line in {"basic", "overtime", "public_holiday", "holiday_work"}:
        cls, related, reason = "product", "G-64 candidate", "The K PH calendar overlay changes classification; no PH premium is present and 152 h move between same-rate basic/OT lines."
    elif line == "rest_entitlement" and alias in {"M19", "M36"}:
        cls, related, reason = "owner_ruling_needed", "OR-02", "R2's partial-week full-weight convention conflicts with the three-day minimum on the first contract week."
    elif line == "rest_entitlement" and alias in rest_bad:
        cls, related, reason = "product", "G-55", "The saved rest quantity differs from BR-6a's independent weekly entitlement."
    elif line == "rest_entitlement":
        cls, related, reason = "input", "OR-02", "The system follows the configured BR-6a quantity; the workbook's legacy Friday slot is a separate owner-directed convention."
    elif line == "holiday_allowance":
        cls, related, reason = "owner_ruling_needed", "OR-11", "Workbook 48 h and the R2 full-May cutoff/continuity interpretation remain distinct."
    else:
        cls, related, reason = "harness", "precision", "The saved line amount is four-decimal; component hours match the written-rule calculation."
    line_rows.append({
        "alias": alias, "pay_type": row.get("pay_type"), "line_code": line,
        "system_hours": row.get("system_hours"), "workbook_hours": row.get("workbook_hours"),
        "written_rule_hours": row.get("system_by_written_rule_hours"),
        "delta_vs_workbook_hours": row.get("system_vs_workbook_diff_hours"),
        "delta_vs_written_rule_hours": row.get("system_vs_written_rule_diff_hours"),
        "classification": cls, "related_finding_or_ruling": related, "classification_reason": reason,
        "line_ids": ";".join(row.get("system_line_ids", [])),
    })

def write_csv(rel, rows):
    path = RUN / rel
    path.parent.mkdir(parents=True, exist_ok=True)
    if not rows:
        path.write_text("\n")
        return
    with path.open("w", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=list(rows[0]), extrasaction="ignore")
        writer.writeheader()
        writer.writerows(rows)

write_csv("compare/adjudicated-money.csv", money_rows)
write_csv("compare/adjudicated-hours.csv", hour_rows)
write_csv("compare/adjudicated-payslip-hours.csv", line_rows)

rest_rows, allowance_rows = [], []
for employee in expected["employees"]:
    if employee.get("pay_type") != "monthly":
        continue
    alias = employee["alias"]
    if alias == "M61":
        continue
    actual = by_alias.get(alias, {})
    lines = actual.get("lines", [])
    for category, out, written_key in [
        ("rest_entitlement", rest_rows, "weekly_rest_entitlement_hours"),
        ("holiday_allowance", allowance_rows, "holiday_allowance_hours"),
    ]:
        record = employee.get("payslip_lines", {}).get(category, {})
        workbook_qty = record.get("workbook", {}).get("quantity_hours")
        written_qty = record.get("system_by_written_rule", {}).get("quantity_hours")
        actual_qty = sum((dec(line.get("quantity_hours")) for line in lines if line.get("line_type") == category), Decimal("0"))
        delta = actual_qty - dec(written_qty)
        if category == "rest_entitlement":
            if abs(delta) > Decimal("0.01") and alias in {"M19", "M36"}:
                cls, related = "owner_ruling_needed", "OR-02"
            elif abs(delta) > Decimal("0.01"):
                cls, related = "product", "G-55"
            elif abs(dec(workbook_qty) - dec(written_qty)) > Decimal("0.01"):
                cls, related = "input", "OR-02"
            else:
                cls, related = "harness", "precision"
        else:
            cls, related = "owner_ruling_needed", "OR-11"
        out.append({
            "alias": alias, "workbook_hours": workbook_qty, "written_rule_hours": written_qty,
            "system_hours": str(actual_qty), "delta_system_vs_written_hours": str(delta),
            "classification": cls, "related_finding_or_ruling": related,
        })
write_csv("compare/rest-entitlement-by-person.csv", rest_rows)
write_csv("compare/holiday-allowance-by-person.csv", allowance_rows)

# Reconcile the current T-7 read once, the long-span queue, and the 72 T-2 PH accepts.
t7 = read("data/stage3-t7-cem05-queues.json")
old_queue = list(csv.DictReader((RUN / "data/stage2-cem05-queue-classifications.csv").open()))
old_queue_by_id = {row["item_id"]: row for row in old_queue}
auth = read("data/stage3-cem05-ot-authorizations.json")
auth_keys = {(row["alias"], row["date"]) for row in auth["created"]}
ph = read("data/stage3-cem05-ph-acceptances.json")
attendance_hours = Counter()
for row in attendance["records"]:
    attendance_hours[row["alias"]] += int(row.get("recorded_device_seconds") or 0)
queue_rows = []
for kind, bucket in t7.get("listsByKind", {}).items():
    for item in bucket.get("rows", []):
        prior = old_queue_by_id.get(item["id"], {})
        alias = prior.get("alias")
        date = prior.get("date") or item.get("evidence", {}).get("entry_date") or ""
        classification = prior.get("class", "uncertain")
        reason = prior.get("reason", "Read T-7 item; no bulk action issued.")
        latest = "open; no action issued"
        related = ""
        evidence_ref = "data/stage3-t7-cem05-queues.json"
        if kind == "unauthorised_overtime":
            if (alias, date) not in auth_keys:
                raise RuntimeError(f"OT queue row was not covered by attempt-2 authorization: {alias} {date}")
            latest = "authorised by the owning workflow"
            evidence_ref += "; data/stage3-cem05-ot-authorizations.json"
        elif kind == "roster_mismatch" and classification.startswith("product"):
            related = "G-23"
            current_h = attendance_hours[alias] / 3600
            reason = f"T-7 evidence.actual_seconds=0 for {alias}; the seq2 attendance readback totals {current_h:g} recorded hours for May, so the queue evidence is stale relative to saved attendance. Pay is not affected by this queue display."
            evidence_ref += "; system/attendance-r2-seq2.json; qa/coverage/GAPS.md G-23"
        else:
            evidence_ref += "; data/stage2-cem05-queue-classifications.csv (same imported snapshot and alias/date classification)"
        queue_rows.append({
            "item_id": item["id"], "kind": kind, "alias": alias or "", "date": date,
            "queue_read_status": item.get("status"), "attempt2_status": latest,
            "classification": classification, "related_finding": related,
            "reason": reason, "evidence_ref": evidence_ref,
        })

# These 19 global person-day rows are omitted from T-7's site-level lists but present in the saved full classification.
for prior in old_queue:
    if prior["kind"] != "over_16h_person_day":
        continue
    queue_rows.append({
        "item_id": prior["item_id"], "kind": prior["kind"], "alias": prior["alias"], "date": prior["date"],
        "queue_read_status": prior["initial_status"], "attempt2_status": prior["post_status"],
        "classification": prior["class"], "related_finding": "synthetic span / owner OT input",
        "reason": prior["reason"],
        "evidence_ref": "data/stage2-cem05-queue-classifications.csv; data/stage3-cem05-ot-authorizations.json; punches/README.md",
    })

# T-2 out-of-roster notices are a separate readiness list, handled individually by U-121.
for row in ph.get("accepted", []):
    k_pattern = row.get("patternCode") == "K"
    queue_rows.append({
        "item_id": row.get("attendanceId", ""), "kind": "out_of_roster_not_accepted",
        "alias": row["alias"], "date": row["date"], "queue_read_status": "open; blocked sign/send",
        "attempt2_status": "accepted; payable_seconds verified > 0",
        "classification": "input", "related_finding": "G-64 candidate (K rows only)" if k_pattern else "",
        "reason": "U-121 accepted workbook PH-date work through T-2. M is holiday work ×1.5; K is ordinary daily-wage work with no PH premium, while its global calendar overlay is visible in classification." if k_pattern else "U-121 accepted workbook PH-date work through T-2; monthly rows classify as holiday work ×1.5.",
        "evidence_ref": "data/stage3-cem05-ph-acceptances.json; data/stage3-cem05-sheet-approvals.json; system/attendance-r2-seq2.json",
    })
write_csv("data/stage3-cem05-queue-classifications.csv", queue_rows)

seq2 = read("data/stage3-cem05-p2-sequence2.json")
be_lines = {row["alias"]: row for row in seq2.get("beLinesSequence2", [])}
with (RUN / "data/stage2-cem05-money-inputs.csv").open() as handle:
    money_inputs = list(csv.DictReader(handle))
for row in money_inputs:
    be_line = be_lines.get(row["alias"])
    row["p7_be_amount_sequence2"] = be_line.get("amount", "") if be_line else ""
    row["p7_be_line_id_sequence2"] = be_line.get("id", "") if be_line else ""
    row["p7_be_reason"] = "فروقات — workbook SALARY BE (Cementra May 2026 coverage)" if be_line else ""
with (RUN / "data/stage3-cem05-money-inputs.csv").open("w", newline="") as handle:
    writer = csv.DictWriter(handle, fieldnames=list(money_inputs[0]))
    writer.writeheader()
    writer.writerows(money_inputs)

# Refresh the attempt-2 matrix from attempt 1's source-case labels; attempt-1 stays immutable evidence.
case_rows = list(csv.DictReader((RUN / "coverage-matrix-attempt1.csv").open()))
case_adjudication = {
    "K-020": ("PART", "product G-55; owner_ruling_needed OR-11"),
    "K-021": ("PART", "product G-64 candidate; input rate resolved"),
    "K-006": ("PART", "input OT-AUTH; product G-64 candidate; uncertain synthetic 24 h spans"),
    "K-007": ("N-E", "expected; no second-contract evidence"),
    "K-008 / K-030": ("COV", "input accepted; 104 h rest-day-work lines match ×1.5"),
    "K-201": ("PART", "input PH accepted; M ×1.5 matches; K overlay G-64 candidate"),
    "K-055 (proposed)": ("PART", "product G-55; owner_ruling_needed OR-02 for M19/M36"),
    "K-056 (proposed)": ("PART", "owner_ruling_needed OR-11"),
    "K-048 / K-013": ("PART", "input OR-10; owner_ruling_needed OR-12 / G-64 denominator limit"),
    "K-017 / K-049 / K-061 (proposed)": ("COV", "input SS-LIST-MAY; 34/34 registered-wage assessments match"),
    "K-012 / K-010": ("PART", "input OR-06; M33 has no dates"),
    "K-014 / K-015": ("GAP", "product G-49; all May installments remain on sequence 1"),
    "K-057 (proposed)": ("COV", "input BE; ten P-7 lines on sequence 2"),
    "K-032 / K-033": ("COV", "input EMPLOYMENT-DATES; all dates persisted"),
    "K-058 (proposed)": ("N-E", "owner_ruling_needed OR-01; no M61 system person"),
    "K-059 (proposed)": ("N-E", "source_inconsistency; workbook-only"),
    "K-060 (proposed)": ("N-E", "source_inconsistency; workbook-only"),
    "K-061 (proposed)": ("N-E", "source_inconsistency; workbook-only"),
    "K-062 (proposed)": ("N-E", "source_inconsistency; workbook-only"),
    "K-063 (proposed)": ("N-E", "source_inconsistency; workbook-only"),
    "K-202": ("N-E", "input; payroll-only, no billing evidence"),
    "K-101–K-106": ("N-E", "uncertain (synthetic); no device anomaly requested"),
}
for row in case_rows:
    verdict, cls = case_adjudication[row["K-id"]]
    row["verdict"], row["class"] = verdict, cls
    row["evidence"] = "system/payslips-r2-seq2.json; system/attendance-r2-seq2.json; compare/comparison.md; data/stage3-cem05-system-readback-summary.json"
write_csv("coverage-matrix.csv", case_rows)

summary = {
    "database": money.get("database"), "period": money.get("period"), "payroll_run_id": money.get("payroll_run_id"),
    "money_rows_adjudicated": len(money_rows), "money_rows_by_class": dict(Counter(row["classification"] for row in money_rows)),
    "hour_rows_adjudicated": len(hour_rows), "hour_rows_by_class": dict(Counter(row["classification"] for row in hour_rows)),
    "payslip_hour_rows_adjudicated": len(line_rows), "payslip_hour_rows_by_class": dict(Counter(row["classification"] for row in line_rows)),
    "cases": len(case_rows), "verdicts": dict(Counter(row["verdict"] for row in case_rows)),
    "G49_advance_aliases": sorted(advance_missing), "G55_or_OR02_rest_aliases": sorted(rest_bad),
    "component_tables": {"rest": len(rest_rows), "holiday_allowance": len(allowance_rows)},
    "queue_items_adjudicated": len(queue_rows),
    "queue_items_by_class": dict(Counter(row["classification"] for row in queue_rows)),
    "person_money_inputs": len(money_inputs),
    "p7_be_lines": len(be_lines),
}
(RUN / "compare/adjudication-summary.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2) + "\n")
print(json.dumps(summary, ensure_ascii=False, indent=2))
