#!/usr/bin/env python3
"""Write the 22 case verdicts from the CEM05 delta 2 run."""
import csv
from pathlib import Path

RUN = Path(__file__).resolve().parents[1]
rows = [
    ("Monthly salary with M roster, Friday ratio and historical Eid lump", "K-020", "GAP", "product", "compare/comparison.md; compare/classifications.json; sql/1791913850173-stage2-cem05-payslip-lines-readback.txt"),
    ("Daily wage on fixed non-crew K pattern", "K-021", "PART", "input", "system/payslips.json; compare/hours/comparison.md; data/stage2-cem05-money-inputs.csv; data/stage2-cem05-queue-classifications.csv"),
    ("Rostered overtime / long day", "K-006", "PART", "input / uncertain (synthetic)", "data/stage2-import-2p-cem05.json; data/stage2-cem05-long-span-details.json; data/stage2-cem05-t6-timeout-diagnosis.json; data/stage2-cem05-ot-authorizations.json"),
    ("Concurrent second contract / true double shift", "K-007", "N-E", "expected (no evidence)", "reference/cases.md; system/world.json; data/stage2-import-2p-cem05.json"),
    ("Work on an M rest day / Friday work", "K-008 / K-030", "PART", "product", "data/stage2-cem05-postdecision-queues.json; system/attendance.json; system/payslips.json; compare/classifications.json"),
    ("May public-holiday work", "K-201", "PART", "input", "system/world.json; system/attendance.json; data/stage2-cem05-queue-classifications.csv; compare/hours/comparison.md"),
    ("Weekly rest qualification, minimum 3 qualifying days", "K-055 (proposed)", "GAP", "product (G-55)", "calc/expected.json; system/world.json; system/payslips.json; sql/1791913850173-stage2-cem05-payslip-lines-readback.txt"),
    ("Eid holiday-allowance eligibility, continuity, and work stacking", "K-056 (proposed)", "GAP", "product / owner_ruling_needed (OR-11)", "calc/expected.json; system/payslips.json; compare/classifications.json; data/stage2-cem05-postdecision-queues.json"),
    ("General allowance proration and manual exceptions", "K-048 / K-013", "GAP", "product / owner_ruling_needed (OR-10)", "system/world.json; system/payslips.json; data/stage2-cem05-money-inputs.csv; compare/classifications.json"),
    ("Social-security type/threshold and workbook formula omissions", "K-017 / K-049 / K-061 (proposed)", "COV", "input (SS-LIST-MAY applied)", "system/payslips.json; system/world.json; data/stage1-p8-cem05-ss-wage-bound.json; reference/self-check.md"),
    ("Sick leave and annual leave", "K-012 / K-010", "PART", "input (OR-06; no dates)", "system/world.json; data/stage2-cem05-adjustments.json; reference/employees.json"),
    ("Current-month and old advance recovery", "K-014 / K-015", "COV", "input (ADV convention applied)", "system/payslips.json; data/stage1-e9-cem05-advances.json; data/stage2-cem05-p2-preflight.json"),
    ("Signed salary differences / فروقات", "K-057 (proposed)", "PART", "input (deferred; P-7 requires computed slip)", "data/stage2-cem05-adjustments.json; compare/net-without-deferred-BE.csv; compare/classifications.json"),
    ("First/last appearance is mid-month; no employment dates", "K-032 / K-033", "COV", "input (EMPLOYMENT-DATES convention)", "data/stage2-cem05-money-inputs.csv; system/world.json; data/stage2-cem05-p2-preflight.json"),
    ("Repeated name, distinct row/employee number, outside totals", "K-058 (proposed)", "N-E", "owner_ruling_needed (OR-01)", "reference/cases.md; system/world.json; compare/classifications.json"),
    ("Payment-channel summary defects", "K-059 (proposed)", "N-E", "source_inconsistency (workbook-only)", "reference/cases.md; reference/self-check.md"),
    ("Sick-pay denominator hard-coded to 240", "K-060 (proposed)", "N-E", "source_inconsistency (workbook-only)", "reference/cases.md; reference/self-check.md"),
    ("Deleted social-security formula cells", "K-061 (proposed)", "N-E", "source_inconsistency (workbook-only)", "reference/cases.md; reference/self-check.md"),
    ("Abandoned Sheet1 payroll copy", "K-062 (proposed)", "N-E", "source_inconsistency (workbook-only)", "reference/cases.md; reference/self-check.md"),
    ("Row-90 audit and hour controls", "K-063 (proposed)", "N-E", "source_inconsistency (workbook-only)", "reference/cases.md; reference/self-check.md"),
    ("Site allowance", "K-202", "N-E", "expected (payroll-only; no billing evidence)", "reference/cases.md; scope-and-environment.md"),
    ("Synthetic device behaviours", "K-101–K-106", "N-E", "expected (synthetic source limits)", "punches/README.md; punches/manifest.json; data/stage2-import-2p-cem05.json"),
]
out = RUN / "coverage-matrix.csv"
with out.open("w", newline="") as handle:
    writer = csv.writer(handle)
    writer.writerow(["case", "K-id", "verdict", "class", "evidence"])
    writer.writerows(rows)
print(f"{len(rows)} cases -> {out}")
