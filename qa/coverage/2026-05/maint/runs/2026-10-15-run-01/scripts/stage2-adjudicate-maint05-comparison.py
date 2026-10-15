#!/usr/bin/env python3
"""Classify every non-match from the Maint shared payslip comparator."""
from __future__ import annotations

import csv
import json
from decimal import Decimal
from pathlib import Path

RUN = Path(__file__).resolve().parent.parent
COMPARE = RUN / "compare" / "payslips" / "comparison.json"
OUT = RUN / "compare" / "payslip-adjudication.csv"
TOL = Decimal("0.005")
PRODUCT_ALIASES = {
    "G-48": {"N11", "N29", "N31"},
    "G-55": {"N12", "N18"},
    "G-79": {"N13", "N37"},
}
OWNER_RULING_ALIASES = {"N01", "N07", "N16", "N23", "N35", "N38"}


def amount(value: object) -> Decimal:
    return Decimal(str(value or "0"))


def adjudicate(row: dict) -> tuple[str, str]:
    alias, category = str(row["alias"]), str(row["category"])
    status = str(row["status"])
    if status == "not_comparable":
        return "environment", "No payment-file input exists for bank_transfer_net."

    if category == "social_security" and alias in PRODUCT_ALIASES["G-48"]:
        return "product", "P-2 uses earned pay as the SS pot instead of the registered wage (G-48); see tax/SS trace readback."
    if category in {"basic", "gross", "income_tax", "net"} and alias in PRODUCT_ALIASES["G-55"]:
        return "product", "Monthly BR-6a counts this alias's accepted rest-day work as another worked day; G-55."
    if category in {"income_tax", "net"} and alias in PRODUCT_ALIASES["G-79"]:
        return "product", "Approved positive P-7 settlement is omitted from taxable base; G-79."
    if category == "sick_leave_pay" or (category == "net" and alias in OWNER_RULING_ALIASES):
        return "owner_ruling_needed", "Maint Sick rate/units or the signed manual BN deduction remains under its REF owner ruling."
    if category == "income_tax":
        return "input", "Workbook has no tax line; comparison uses the labelled TAX-JO2026/G-28 workaround."
    if category in {"salary_difference", "other_deductions"}:
        return "input", "The source amount has more than four decimals; the approved P-7 action persists four-decimal money."

    workbook = amount(row.get("workbook_expected"))
    written = amount(row.get("written_rule_expected"))
    actual = amount(row.get("system_actual"))
    if abs(actual - written) > TOL:
        return "product", "System amount materially differs from the independent written-rule expectation; see the row evidence and findings."
    if abs(workbook - written) > TOL:
        return "source_inconsistency", "System follows the written-rule oracle; the workbook amount differs (see source cells/SI ledger)."
    return "harness", "Difference is below half a cent and comes from source/system decimal representation or persisted scale."


data = json.loads(COMPARE.read_text(encoding="utf-8"))
fields = [
    "alias", "category", "status", "classification", "reason",
    "workbook_expected", "written_rule_expected", "system_actual",
    "delta_vs_workbook", "delta_vs_written_rule", "system_line_ids",
]
rows: list[dict] = []
for row in data.get("rows", []):
    if row.get("status") == "match":
        continue
    classification, reason = adjudicate(row)
    rows.append({
        "alias": row.get("alias"),
        "category": row.get("category"),
        "status": row.get("status"),
        "classification": classification,
        "reason": reason,
        "workbook_expected": row.get("workbook_expected"),
        "written_rule_expected": row.get("written_rule_expected"),
        "system_actual": row.get("system_actual"),
        "delta_vs_workbook": row.get("delta_vs_workbook"),
        "delta_vs_written_rule": row.get("delta_vs_written_rule"),
        "system_line_ids": ";".join(row.get("system_line_ids", [])),
    })

OUT.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
with OUT.open("w", newline="", encoding="utf-8") as stream:
    writer = csv.DictWriter(stream, fieldnames=fields)
    writer.writeheader()
    writer.writerows(rows)

expected = data["counts"]["status"]
diff_count = expected.get("differs", 0) + expected.get("not_comparable", 0)
if len(rows) != diff_count:
    raise SystemExit(f"Adjudication covers {len(rows)} rows, expected {diff_count}.")
from collections import Counter
print(json.dumps({"classified_rows": len(rows), "classification_counts": dict(Counter(r["classification"] for r in rows)), "output": str(OUT)}, ensure_ascii=False))
