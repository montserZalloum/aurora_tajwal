# -*- coding: utf-8 -*-
"""The corpus unit registry — every verification unit the harness knows about.

`extract.py --list` prints this table. Each entry names the FOUR file paths the
unit needs and the input-truth label spec §6.4's report must state (references.md
«Verification units», requirements §11 / verification-analysis §19):

  · workbook — `docs/files-sent-from-them/<name>`, READ-ONLY, never committed
    (CONVENTIONS §7);
  · script   — the verification unit's own `*.py` (the audited source of truth);
  · report   — `… — تقرير التحقق.txt`, whose exception table is bucket (a)'s
    source (spec §6.3);
  · module   — `units/<month>-<slug>.py`, the extractor T24/T25 writes. Absent
    today, which is why `--list` marks it «not implemented (P5-T24/T25)».

The twelve rows are exactly references.md's table: six May units and six July
units. `07/amco-housekeeping` and `07/transaction-fingerprint` are the two
NON-PAYROLL rows — AMCO is hours-only (its payroll lines are empty by
construction and its money witness belongs to phase 7), and the fingerprint unit
is evidence for the input-truth labels only.
"""

from __future__ import annotations

from typing import Any

VERIFICATION = "verification-scripts"
SENT = "docs/files-sent-from-them"


def _report(stem: str) -> str:
    return f"{stem} — تقرير التحقق.txt"


def _unit(
    *,
    slug: str,
    month: str,
    workbook: str,
    script_dir: str,
    script: str,
    input_truth_label: str,
    non_payroll: bool = False,
    period: str | None = None,
) -> dict[str, Any]:
    stem = workbook.rsplit(".", 1)[0]
    return {
        "slug": slug,
        "month": month,
        "non_payroll": non_payroll,
        "workbook": f"{SENT}/{workbook}",
        "script": f"{VERIFICATION}/{month}/{script_dir}/{script}",
        "report": f"{VERIFICATION}/{month}/{script_dir}/{_report(stem)}",
        "module": f"units/{month}-{slug.split('/', 1)[1]}.py",
        "input_truth_label": input_truth_label,
        "period": period,
    }


# The label spellings are spec §6.4 / gate.md §2.4 step 7.
_INTERNAL = "internal secondary sources"
_NO_EVIDENCE = "no source evidence — computation only"
_TEMPLATE = "template-generated grid — computation only"
_MACHINE = "machine-backed 99.6 %"
_SIGNED = "signed paper"


UNITS: dict[str, dict[str, Any]] = {
    # ---- May 2026 (six)
    "05/cementra-other": _unit(
        slug="05/cementra-other",
        month="05",
        workbook="Cementra Other Salary_5_2026.xlsx",
        script_dir="cementra-other",
        script="Cementra Other Salary_5_2026.py",
        input_truth_label=_NO_EVIDENCE,
    ),
    "05/cementra-main": _unit(
        slug="05/cementra-main",
        month="05",
        workbook="Cementra Salary_5_2026.xlsx",
        script_dir="cementra-main",
        script="Cementra Salary_5_2026.py",
        input_truth_label=_NO_EVIDENCE,
    ),
    "05/gas": _unit(
        slug="05/gas",
        month="05",
        workbook="GAS_Salary_5_2026.xlsx",
        script_dir="gas",
        script="GAS_Salary_5_2026.py",
        input_truth_label=_INTERNAL,
    ),
    "05/golden": _unit(
        slug="05/golden",
        month="05",
        workbook="Golden Salry_5_2026.xlsx",
        script_dir="golden",
        script="Golden Salry_5_2026.py",
        input_truth_label=_INTERNAL,
    ),
    "05/maint": _unit(
        slug="05/maint",
        month="05",
        workbook="Maint_Salary_5_2026.xlsx",
        script_dir="maint",
        script="Maint_Salary_5_2026.py",
        input_truth_label=_INTERNAL,
    ),
    "05/shutdown": _unit(
        slug="05/shutdown",
        month="05",
        workbook="Shutdown Salray 4_5 2026.xlsx",
        script_dir="shutdown",
        script="Shutdown Salray 4_5 2026.py",
        input_truth_label=_INTERNAL,
        # The free-date cycle, 13 April → 17 May (references.md).
        period="2026-04-13..2026-05-17",
    ),
    # ---- July 2026 (six)
    "07/cementra": _unit(
        slug="07/cementra",
        month="07",
        workbook="Cementra Other Salary_7_2026.xlsx",
        script_dir="cementra",
        script="Cementra Other Salary_7_2026.py",
        input_truth_label=_NO_EVIDENCE,
    ),
    "07/jpmc-shadeeh": _unit(
        slug="07/jpmc-shadeeh",
        month="07",
        workbook="JPMC & Shadeeh Salary_7_2026.xlsx",
        script_dir="jpmc-shadeeh",
        script="JPMC & Shadeeh Salary_7_2026.py",
        input_truth_label=_NO_EVIDENCE,
    ),
    "07/phosphate": _unit(
        slug="07/phosphate",
        month="07",
        workbook="Phosphate_Salary_7_2026.xlsx",
        script_dir="phosphate",
        script="Phosphate_Salary_7_2026.py",
        input_truth_label=_MACHINE,
    ),
    "07/tadamon": _unit(
        slug="07/tadamon",
        month="07",
        workbook="Tadamon_Salary 7 2026.xlsx",
        script_dir="tadamon",
        script="Tadamon_Salary 7 2026.py",
        input_truth_label=_TEMPLATE,
    ),
    # The two non-payroll rows (references.md's own note).
    "07/amco-housekeeping": _unit(
        slug="07/amco-housekeeping",
        month="07",
        workbook="AMCO Housekeeping 7-2026.xlsx",
        script_dir="amco-housekeeping",
        script="AMCO Housekeeping 7-2026.py",
        input_truth_label=_SIGNED,
        non_payroll=True,
    ),
    "07/transaction-fingerprint": _unit(
        slug="07/transaction-fingerprint",
        month="07",
        workbook="Transaction_July_2026.xlsx",
        script_dir="transaction-fingerprint",
        script="Transaction_July_2026.py",
        input_truth_label=_MACHINE,
        non_payroll=True,
    ),
}
