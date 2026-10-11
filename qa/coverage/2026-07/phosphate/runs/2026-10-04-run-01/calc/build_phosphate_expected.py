#!/usr/bin/env python3
"""Build independent workbook-vs-written-rule expectations for Phosphate July 2026.

Inputs are the verified Phase A reference and written product/business documents only.
This module intentionally never imports or reads application implementation code or
system-generated payroll output.
"""

from __future__ import annotations

import json
from collections import defaultdict
from datetime import date, timedelta
from decimal import Decimal, ROUND_DOWN, ROUND_HALF_UP
from pathlib import Path
from typing import Any


ROOT = Path(__file__).resolve().parents[4]
CALC_DIR = Path(__file__).resolve().parent
REF_PATH = ROOT / "docs/self-learning/cohorts/phosphate-2026-07/reference/employees.json"
CASE_PATH = ROOT / "docs/self-learning/cohorts/phosphate-2026-07/CASES.md"
EXPECTED_OUT = CALC_DIR / "expected.json"
TABLE_OUT = CALC_DIR / "expected-table.md"
CASE_MAP_OUT = CALC_DIR / "case-row-map.md"
Q4 = Decimal("0.0001")
Q2 = Decimal("0.01")
ZERO = Decimal("0")


RULES: list[dict[str, Any]] = [
    {
        "id": "R-CLASSIFICATION",
        "name": "Daily hour classification and continuity",
        "status": "documented_rule",
        "workbook_rule": "Basic = min(actual, roster); OT = workday excess; rest work = actual on roster rest; PH = holiday work.",
        "system_by_written_rule": "The same BR-1 classification identity applies and the four buckets must sum to actual payable hours.",
        "sources": [
            {"file": "verification-scripts/07/phosphate/Phosphate_Salary_7_2026.py", "section": "rule 1; hour classification and continuity"},
            {"file": "docs/requirements.md", "section": "§4.4 and §5 BR-1"},
            {"file": "docs/phases/phase-4-classification/spec.md", "section": "§2.1 classification inputs and invariants"},
        ],
        "affected_lines": ["basic_hours", "overtime_hours", "rest_day_hours", "public_holiday_hours"],
    },
    {
        "id": "R-SHIFTS-SALARY-UNIT",
        "name": "Shifts pay rate unit is monthly",
        "status": "documented_ruling",
        "workbook_rule": "Shifts salary is a month amount prorated by required hours.",
        "system_by_written_rule": "E2E-006 records the 2026-09-26 ruling: شهري ⇒ month, يوميات ⇒ day, شفتات ⇒ month. Shifts basic uses salary ÷ required_hours.",
        "sources": [
            {"file": "verification-scripts/07/phosphate/Phosphate_Salary_7_2026.py", "section": "SALARY!AV basic formula"},
            {"file": "docs/operations-guide/GLOSSARY.md", "section": "Attendance type"},
            {"file": "docs/operations-guide/OPEN_QUESTIONS.md", "section": "Q-22; E2E-006 correction dated 2026-09-26"},
            {"file": "docs/requirements.md", "section": "§4.6 Shifts base formula"},
        ],
        "affected_lines": ["basic_pay", "overtime_pay", "rest_day_work_pay", "sick_leave_pay", "annual_leave_pay"],
    },
    {
        "id": "R-OT-AUTHORIZATION",
        "name": "Overtime must be authorized before premium pricing",
        "status": "documented_rule",
        "workbook_rule": "The payroll workbook prices its classified overtime cells; it contains no separate authorization record.",
        "system_by_written_rule": "Only authorized overtime is priced at a premium; unauthorized overtime is informational and blocks close. An explicit authorization input is required.",
        "sources": [
            {"file": "verification-scripts/07/phosphate/Phosphate_Salary_7_2026.py", "section": "SALARY!AW overtime formula"},
            {"file": "docs/requirements.md", "section": "§4.3 FR-ATT-6"},
            {"file": "docs/phases/DECISIONS.md", "section": "PD-13"},
            {"file": "docs/phases/phase-5-payroll/spec.md", "section": "§2.4 Premium lines"},
        ],
        "affected_lines": ["overtime_pay"],
    },
    {
        "id": "R-ADVANCE-REPAYMENT",
        "name": "Advance repayments are posted ledger installments",
        "status": "documented_rule",
        "workbook_rule": "The July recovery line links to the advance ledger's July column.",
        "system_by_written_rule": "One central ledger, voucher keyed; a repayment is deducted when its installment is due and posted, and future scheduled installments remain outstanding.",
        "sources": [
            {"file": "verification-scripts/07/phosphate/Phosphate_Salary_7_2026.py", "section": "SALARY!BK/BP advance links"},
            {"file": "docs/requirements.md", "section": "§4.6 FR-PAY-10 and §5 BR-12"},
            {"file": "docs/phases/phase-5-payroll/spec.md", "section": "§2.12 Advances"},
            {"file": "docs/phases/DECISIONS.md", "section": "PD-394 (repayment cap after SS/tax)"},
        ],
        "input_dependencies": ["advance_installments_due", "pre_advance_net_after_SS_and_tax", "posted_repayment_ledger"],
        "affected_lines": ["advance_repayment_current", "advance_repayment_old", "advance_repayment_total", "advance_balance_remaining"],
    },
    {
        "id": "R-LINE-TRUNCATION",
        "name": "Payroll line amounts truncate to four decimals",
        "status": "documented_rule",
        "workbook_rule": "Workbook formula results are retained at their source precision and compared with the cached values.",
        "system_by_written_rule": "payslip_line.amount truncates exact_amount toward zero to four decimal places per PD-20.",
        "sources": [
            {"file": "docs/phases/DECISIONS.md", "section": "PD-20"},
            {"file": "docs/phases/phase-5-payroll/spec.md", "section": "§1.2 Payslips and lines"},
        ],
        "affected_lines": ["all payroll money lines"],
    },
    {
        "id": "R-BANK-TRUNCATION",
        "name": "Bank net truncates to two decimals",
        "status": "documented_rule",
        "workbook_rule": "SALARY!BQ uses TRUNC(net, 2).",
        "system_by_written_rule": "The settlement net payable is TRUNC(net, 2), never rounded.",
        "sources": [
            {"file": "verification-scripts/07/phosphate/Phosphate_Salary_7_2026.py", "section": "SALARY!BQ = TRUNC(BO, 2)"},
            {"file": "docs/requirements.md", "section": "§4.6 FR-PAY-6 and §5 BR-13"},
            {"file": "docs/phases/phase-5-payroll/spec.md", "section": "§1.2 settlement net_payable"},
        ],
        "affected_lines": ["bank_net"],
    },
    {
        "id": "R-PREMIUM-DENOMINATOR",
        "name": "Shifts premium denominator",
        "status": "documented_ruling",
        "workbook_rule": "Workbook Shifts OT/rest/PH premium formulas use salary ÷ 248; verified SALARY formula cells AW/AY/AX.",
        "system_by_written_rule": "For Shifts, PD-383 makes premium_denominator a ratio over the basic denominator and ships 1:1; PD-429 confirms Phosphate's workbook ÷248 premium base is the BR-3 Excel accident. System OT therefore uses salary ÷ required_hours; rest/PH work use the basic hourly rate.",
        "sources": [
            {"file": "verification-scripts/07/phosphate/Phosphate_Salary_7_2026.py", "section": "salary formulas: AW/AX/AY"},
            {"file": "docs/requirements.md", "section": "§5 BR-3"},
            {"file": "docs/phases/phase-5-payroll/spec.md", "section": "§2.3–2.4; §2.4 basic_hourly_on"},
            {"file": "docs/phases/DECISIONS.md", "section": "PD-383; PD-429"},
        ],
        "disposition": "ruled divergence — system intentionally differs",
        "input_dependencies": [],
        "affected_lines": ["overtime_pay", "rest_day_work_pay", "public_holiday_work_pay"],
    },
    {
        "id": "R-DAILY-WAGE-MODEL",
        "name": "Phosphate يوميات pay model and rate unit",
        "status": "documented_ruling",
        "workbook_rule": "The July sheet prices يوميات basic like Shifts: salary ÷ required_hours × basic hours; premiums are row-formula-specific.",
        "system_by_written_rule": "PD-384 resolves the attendance type to the daily_wage template and E2E-006 (2026-09-26) resolves its unit to day. The daily rate source, day divisor, and rate value are contract/profile inputs; the workbook's salary field is not a substitute for that daily rate.",
        "sources": [
            {"file": "verification-scripts/07/phosphate/Phosphate_Salary_7_2026.py", "section": "verified formulas; problem 3"},
            {"file": "docs/requirements.md", "section": "§4.6 daily-wage models; Phosphate row"},
            {"file": "docs/self-learning/QUESTIONS.md", "section": "Q-01"},
            {"file": "docs/operations-guide/GLOSSARY.md", "section": "Attendance type"},
            {"file": "docs/operations-guide/OPEN_QUESTIONS.md", "section": "Q-22; E2E-006 correction dated 2026-09-26"},
            {"file": "docs/phases/DECISIONS.md", "section": "PD-384"},
            {"file": "docs/phases/phase-5-payroll/spec.md", "section": "§2.3 daily_wage template and rate_source"},
        ],
        "disposition": "ruled formula; numeric value depends on contract/profile inputs",
        "input_dependencies": ["contract.pay_rate_kind", "contract.daily_rate", "daily_wage.rate_source", "daily_wage.day_divisor"],
        "affected_lines": ["basic_pay", "overtime_pay", "rest_day_work_pay", "sick_leave_pay", "annual_leave_pay", "gross", "net"],
    },
    {
        "id": "R-REST-MULTIPLIER",
        "name": "Rest-day multiplier for the selected Phosphate rule set",
        "status": "documented_ruling",
        "workbook_rule": "Monthly rest work ×1.5; Shifts ×1.25. The separate يوميات row overrides E12/E16 are tracked under R-DAILY-REST-OVERRIDE.",
        "system_by_written_rule": "PD-428 confirms rest-day work at ×1.25 for Phosphate Shifts, ×1.5 for monthly, and ×1.0 for daily-wage. This live ruling governs the older Q-06/J-06 default-profile wording.",
        "sources": [
            {"file": "verification-scripts/07/phosphate/Phosphate_Salary_7_2026.py", "section": "AY rest-day formula variants"},
            {"file": "docs/requirements.md", "section": "§4.4 multiplier matrix; §5 BR-2"},
            {"file": "docs/self-learning/JOURNEY.md", "section": "J-05 and J-06"},
            {"file": "docs/self-learning/QUESTIONS.md", "section": "Q-06"},
            {"file": "docs/phases/DECISIONS.md", "section": "PD-428"},
        ],
        "disposition": "ruled multiplier; Phase C should record the applied site multiplier/profile",
        "input_dependencies": ["site.applied_profile", "rest_day_multiplier"],
        "affected_lines": ["rest_day_work_pay"],
    },
    {
        "id": "R-DAILY-REST-OVERRIDE",
        "name": "Phosphate يوميات rest-work ×1.5 row overrides",
        "status": "owner_ruling_needed",
        "workbook_rule": "SALARY AY38 and AY42 (E12 and E16) use ×1.5 for يوميات rest hours.",
        "system_by_written_rule": "BR-2/requirements §4.4 price daily-wage rest work at the plain basic hourly rate (×1.0); the day rate and day divisor are configured inputs. PD-438 accepted the analogous one-dinar formula only for Golden, not Phosphate.",
        "sources": [
            {"file": "verification-scripts/07/phosphate/Phosphate_Salary_7_2026.py", "section": "SALARY!AY38 and AY42"},
            {"file": "docs/requirements.md", "section": "§4.4 multiplier matrix; §5 BR-2"},
            {"file": "docs/phases/DECISIONS.md", "section": "PD-438 (Golden-only acceptance; not Phosphate)"},
        ],
        "decision_needed": "No Phosphate ruling accepts AY38/AY42's ×1.5 daily-wage override. Confirm whether these are a Phosphate-specific accepted file rule or a workbook-only difference from the written ×1.0 daily-wage rate.",
        "input_dependencies": ["contract.daily_rate", "daily_wage.day_divisor"],
        "affected_lines": ["rest_day_work_pay"],
    },
    {
        "id": "R-PH-ALLOWANCE",
        "name": "Monthly holiday allowance on every recognized public holiday",
        "status": "documented_ruling",
        "workbook_rule": "The July workbook has no holiday allowance amount/row; SALARY AO cells represent worked PH hours and are zero.",
        "system_by_written_rule": "PD-573 pays holiday allowance on every recognized PH day, worked or not; worked PH hours separately stack at ×1.5. For monthly contracts the allowance hours enter the basic-pay identity. The PH-inclusive roster gap is computed once.",
        "sources": [
            {"file": "verification-scripts/07/phosphate/Phosphate_Salary_7_2026.py", "section": "SALARY!AO27:AO66; no holiday-allowance column"},
            {"file": "docs/PRD.md", "section": "§5.5.3 holiday allowance"},
            {"file": "docs/phases/phase-5-payroll/spec.md", "section": "§2.6 Holiday allowance"},
            {"file": "docs/phases/DECISIONS.md", "section": "PD-573"},
        ],
        "input_dependencies": ["recognized_public_holiday_dates", "client_holiday_recognition", "holiday_allowance_continuity_inputs", "employment_contract.live_dates"],
        "disposition": "ruled divergence when recognized PH dates qualify; July amount depends on UI holiday inputs",
        "affected_lines": ["holiday_allowance_hours", "basic_pay"],
    },
    {
        "id": "R-REST-PRORATION",
        "name": "Monthly paid-rest proration",
        "status": "documented_ruling",
        "workbook_rule": "Phosphate row 30 has a Friday/ratio input included in the workbook's basic amount; Q-02 describes its 40h sheet ratio.",
        "system_by_written_rule": "BR-6a/PD-366 use MAX(0, 8 × contract-live days − PH-inclusive roster hours) × the configured completion ratio; the weekly ratio is weighted Σworked ÷ Σavailable. PD-573 confirms the PH-inclusive gap. PD-417 accepts the workbook Friday ladder as a file-rule divergence.",
        "sources": [
            {"file": "verification-scripts/07/phosphate/Phosphate_Salary_7_2026.py", "section": "SALARY!AP30 and AV30 Friday-ratio formula"},
            {"file": "docs/requirements.md", "section": "§5 BR-6 and BR-6a"},
            {"file": "docs/phases/phase-5-payroll/spec.md", "section": "§2.5 Rest entitlement"},
            {"file": "docs/self-learning/QUESTIONS.md", "section": "Q-02"},
            {"file": "docs/self-learning/JOURNEY.md", "section": "J-05/J-06"},
            {"file": "docs/phases/DECISIONS.md", "section": "PD-366; PD-367; PD-417; PD-573"},
        ],
        "disposition": "ruled divergence — system intentionally differs",
        "input_dependencies": ["employment_contract.live_dates", "rest_proration.parameters", "approved_leave_days_for_rest_completion"],
        "affected_lines": ["rest_entitlement_hours", "basic_pay"],
    },
    {
        "id": "R-ROUNDING",
        "name": "Payable-hour rounding",
        "status": "owner_ruling_needed",
        "workbook_rule": "The source payroll cells retain decimal daily values as entered and the verified formulas price those values without a separate quarter-hour transformation.",
        "system_by_written_rule": "FR-ATT-14 and the phase-5 default specify symmetric nearest-quarter-hour rounding per day at classification time; DD-16/Q-11 still mark the customer choice open.",
        "sources": [
            {"file": "verification-scripts/07/phosphate/Phosphate_Salary_7_2026.py", "section": "daily-hours inputs and salary calculation formulas"},
            {"file": "docs/requirements.md", "section": "§4.3 FR-ATT-12/FR-ATT-14"},
            {"file": "docs/phases/DECISIONS.md", "section": "PD-249 (half-up tie direction); DD-16 (granularity remains unconfirmed)"},
            {"file": "docs/phases/phase-5-payroll/spec.md", "section": "§2.4 configuration defaults, rounding"},
            {"file": "docs/self-learning/QUESTIONS.md", "section": "Q-11"},
        ],
        "decision_needed": "Q-11/DD-16 leave the Phosphate choice of per-day nearest-quarter rounding open. PD-249 settles half-up ties only; it does not settle this cohort's granularity or application point.",
        "input_dependencies": ["rounding.granularity", "rounding.applied_at"],
        "affected_lines": ["basic_hours", "overtime_hours", "rest_day_hours", "overtime_pay", "basic_pay"],
    },
    {
        "id": "R-LEAVE-PAY",
        "name": "Leave units, tiers, and pay basis",
        "status": "documented_ruling",
        "workbook_rule": "Annual and sick pay use paid hours ÷ 240 × salary; annual pay is capped to the sheet's counted balance. R65 has Sick and Annual entries on 13 July.",
        "system_by_written_rule": "PD-393 resolves a monthly leave day to the pay model's basic denominator (8 × salary ÷ 248 for an 8-hour day), never the pattern's المطلوب. BR-10a/b price each approved day's roster hours × basic hourly rate × configured tier and cap at the available day balance.",
        "sources": [
            {"file": "verification-scripts/07/phosphate/Phosphate_Salary_7_2026.py", "section": "BF/BH formulas; leave input columns"},
            {"file": "docs/requirements.md", "section": "§5 BR-10a/BR-10b; FR-PAY-15"},
            {"file": "docs/phases/phase-5-payroll/spec.md", "section": "§2.7 Leave"},
            {"file": "docs/self-learning/QUESTIONS.md", "section": "Q-07, Q-09, Q-10"},
            {"file": "docs/phases/DECISIONS.md", "section": "PD-393"},
        ],
        "input_dependencies": ["approved_leave_dates_and_types", "leave_tier_by_type", "opening_leave_balance_days", "employment_contract.hire_date"],
        "open_items": ["Q-07: E39 has both Sick and Annual source rows on 2026-07-13; use the UI-approved leave type/date as Phase D input.", "Q-09/Q-10: read the configured balance conversion, accrual anchor, and leave tiers from the UI before final numeric comparison."],
        "disposition": "pricing basis ruled; July value depends on configured leave inputs",
        "affected_lines": ["sick_leave_pay", "annual_leave_pay", "rest_entitlement_hours", "gross", "net"],
    },
    {
        "id": "R-SOCIAL-SECURITY",
        "name": "Social-security coverage and insured wage",
        "status": "documented_ruling",
        "workbook_rule": "7.5% of full salary when COUNT(SALARY!F:AI) ≥ 8; COUNT includes typed zeros and excludes day 31.",
        "system_by_written_rule": "BR-9a/PD-395 use enrollment, registered pot, statutory coverage by employment type and first-month days; shares are 7.5% employee and 14.25% employer, bounded by the effective SS wage table. PD-372 locates enrollment date on the person; PD-396 governs approved overrides.",
        "sources": [
            {"file": "verification-scripts/07/phosphate/Phosphate_Salary_7_2026.py", "section": "BJ formula / COUNT(F:AI)"},
            {"file": "docs/requirements.md", "section": "§5 BR-9a–BR-9e"},
            {"file": "docs/PRD.md", "section": "§5.5.6; registered wage and 2026 ceiling"},
            {"file": "docs/phases/phase-5-payroll/spec.md", "section": "§2.9 Social security"},
            {"file": "docs/phases/DECISIONS.md", "section": "PD-372; PD-395; PD-396; PD-673 (qualifying-day definition)"},
        ],
        "input_dependencies": ["person.ss_enrolled_from", "person.ss_registered_wage", "employment_contract.hire_date", "ss_wage_bound_for_2026", "qualifying_ss_days_from_attendance_inputs"],
        "disposition": "written rule settled; numeric amount depends on person and period inputs",
        "affected_lines": ["ss_employee", "ss_employer_display", "total_deductions", "net"],
    },
    {
        "id": "R-INCOME-TAX",
        "name": "Income-tax brackets and exemptions",
        "status": "owner_ruling_needed",
        "workbook_rule": "No income-tax column or tax amount exists in the July payroll workbook.",
        "system_by_written_rule": "DD-5 requires an effective-dated bracket/exemption table; without a bracket set the written rule halts the tax line rather than assuming zero tax.",
        "sources": [
            {"file": "docs/self-learning/cohorts/phosphate-2026-07/reference/rules.json", "section": "workbook_has_income_tax_column = false"},
            {"file": "docs/requirements.md", "section": "§4.6 FR-PAY-4"},
            {"file": "docs/phases/DECISIONS.md", "section": "DD-5"},
            {"file": "docs/phases/phase-5-payroll/spec.md", "section": "§1.4 income_tax_bracket"},
            {"file": "docs/self-learning/QUESTIONS.md", "section": "Q-04 (2026-10-04 observation; owner choice remains open)"},
        ],
        "decision_needed": "Q-04/DD-5 leave Phosphate tax applicability and the effective bracket/exemption set open. If the set is empty, the documented result is a held tax line, not zero tax.",
        "input_dependencies": ["income_tax.applies", "effective_income_tax_brackets", "tax_exemption_inputs", "taxable_base_rule"],
        "affected_lines": ["income_tax", "total_deductions", "net", "bank_net"],
    },
    {
        "id": "R-ALLOWANCE-PRORATION",
        "name": "General/site allowance proration",
        "status": "documented_ruling",
        "workbook_rule": "The linked site-allowance sheet is empty/zero for July; personal BB amounts are fixed inputs, not prorated.",
        "system_by_written_rule": "BR-11 prorates general allowances by days_with_basic > 0 ÷ pattern_days; PD-415 confirms the numerator and excludes premium-only rest work. Personal allowances are never prorated. DD-14 tags the configured pair unconfirmed, so Phase C must read its active value.",
        "sources": [
            {"file": "docs/requirements.md", "section": "§4.6 FR-PAY-1; §5 BR-11"},
            {"file": "docs/phases/DECISIONS.md", "section": "PD-415; DD-14 (active parameter pair tagged unconfirmed)"},
            {"file": "docs/phases/phase-5-payroll/spec.md", "section": "§2.8 Allowances"},
            {"file": "verification-scripts/07/phosphate/Phosphate_Salary_7_2026.py", "section": "BA/BB/BC formulas"},
        ],
        "input_dependencies": ["allowance_proration.parameters", "general_allowance_amount", "pattern_days", "days_with_basic"],
        "open_items": ["DD-14 still tags the active allowance-proration parameter pair unconfirmed; use the Phase C UI read-back rather than assuming the workbook's empty site allowance is the system setting."],
        "disposition": "numerator ruled; active allowance and parameter values depend on UI read-back",
        "affected_lines": ["site_allowance", "allowance_total"],
    },
    {
        "id": "R-UNWORKED-PH-BILLING",
        "name": "Billing of unworked public-holiday allowance",
        "status": "documented_ruling",
        "workbook_rule": "No July PH hours or holiday allowance exist in this workbook; it cannot establish a billing outcome.",
        "system_by_written_rule": "PD-674 item (4) bills each recognized unworked PH for every attendance-based worker whose client recognizes that holiday, including daily/hourly workers, regardless of payroll holiday allowance. The amount still depends on the holiday and contract billing inputs.",
        "sources": [
            {"file": "verification-scripts/07/phosphate/Phosphate_Salary_7_2026.py", "section": "rule 1; SALARY!AO27:AO66 is zero"},
            {"file": "docs/requirements.md", "section": "§4.8 FR-BIL-3 and FR-FRI-11"},
            {"file": "docs/phases/phase-7-billing/spec.md", "section": "§2.3 and §2.8"},
            {"file": "docs/phases/DECISIONS.md", "section": "PD-674 item (4)"},
        ],
        "input_dependencies": ["recognized_public_holiday_dates", "client_holiday_recognition", "contract.bills_unworked", "contract.billing_rate"],
        "disposition": "billing rule settled; July amount depends on UI holiday and contract inputs",
        "affected_lines": ["unworked_public_holiday_billing"],
    },
    {
        "id": "R-ADVANCE-BALANCE",
        "name": "Remaining advance balance excludes future installments",
        "status": "documented_ruling",
        "workbook_rule": "The workbook's displayed remaining-balance source includes the full scheduled plan; affected rows can show zero despite future July-after installments.",
        "system_by_written_rule": "PD-394/BR-12 define balance as approved advances minus posted repayments; PD-605 says an installment is posted when it has a posted payslip line or migration_posted=true. Future scheduled installments are not posted repayments.",
        "sources": [
            {"file": "docs/requirements.md", "section": "§4.6 FR-PAY-10; §5 BR-12"},
            {"file": "docs/phases/phase-5-payroll/spec.md", "section": "§2.12 Advances"},
            {"file": "verification-scripts/07/phosphate/Phosphate_Salary_7_2026.py", "section": "BP = advances!AG"},
            {"file": "docs/phases/DECISIONS.md", "section": "PD-394; PD-605"},
        ],
        "input_dependencies": ["approved_advance_grants", "posted_repayment_ledger_as_of_2026-07-31"],
        "disposition": "ruled divergence — system intentionally differs",
        "affected_lines": ["advance_balance_remaining"],
    },
]
RULE_BY_ID = {rule["id"]: rule for rule in RULES}
PREVIOUS_OWNER_RULING_IDS = {
    "R-PREMIUM-DENOMINATOR",
    "R-DAILY-WAGE-MODEL",
    "R-REST-MULTIPLIER",
    "R-REST-PRORATION",
    "R-ROUNDING",
    "R-LEAVE-PAY",
    "R-SOCIAL-SECURITY",
    "R-INCOME-TAX",
    "R-ALLOWANCE-PRORATION",
    "R-UNWORKED-PH-BILLING",
    "R-ADVANCE-BALANCE",
}


def dec(value: Any) -> Decimal:
    if value is None or value == "":
        return ZERO
    if isinstance(value, Decimal):
        return value
    return Decimal(str(value))


def rec_value(record: dict[str, Any] | None) -> Decimal:
    if not record:
        return ZERO
    return dec(record.get("value"))


def money(value: Decimal | None) -> str | None:
    if value is None:
        return None
    return format(value.quantize(Q4, rounding=ROUND_DOWN), ".4f")


def hours(value: Decimal | None) -> str | None:
    if value is None:
        return None
    return format(value.quantize(Q4, rounding=ROUND_DOWN), ".4f")


def truncate2(value: Decimal) -> Decimal:
    return value.quantize(Q2, rounding=ROUND_DOWN)


def source_citation(rule_ids: list[str]) -> list[dict[str, str]]:
    out: list[dict[str, str]] = []
    seen: set[tuple[str, str]] = set()
    for rule_id in rule_ids:
        for source in RULE_BY_ID[rule_id]["sources"]:
            key = (source["file"], source["section"])
            if key not in seen:
                seen.add(key)
                out.append({"file": source["file"], "section": source["section"]})
    return out


def ref_money(record: dict[str, Any] | None, line_id: str) -> dict[str, Any]:
    record = record or {}
    original = record.get("value")
    source = record.get("source") or {"sheet": "SALARY", "column": "no tax column", "row": None}
    result: dict[str, Any] = {
        "value": money(dec(original)),
        "source": source,
        "flag": record.get("flag", "convention" if original is None else "reference"),
        "blank_in_source": original is None,
    }
    if record.get("formula"):
        result["formula"] = record["formula"]
    return result


def sys_money(
    value: Decimal | None,
    *,
    status: str,
    rule_ids: list[str],
    assumptions: list[str] | None = None,
    alternatives: list[dict[str, Any]] | None = None,
    details: dict[str, Any] | None = None,
) -> dict[str, Any]:
    result: dict[str, Any] = {
        "value": money(value),
        "status": status,
        "rule_ids": rule_ids,
        "sources": source_citation(rule_ids),
    }
    if assumptions:
        result["assumptions"] = assumptions
    if alternatives:
        result["alternatives"] = alternatives
    if details:
        result.update(details)
    return result


def round_quarter(value: Decimal) -> Decimal:
    return (value * Decimal(4)).quantize(Decimal("1"), rounding=ROUND_HALF_UP) / Decimal(4)


def pattern_day_hours(pattern: dict[str, Any], day_index: int) -> Decimal:
    rows = pattern.get("daily_required_hours", [])
    if day_index >= len(rows):
        return ZERO
    return rec_value(rows[day_index])


def classify_system_days(employee: dict[str, Any], patterns: dict[str, Any]) -> list[dict[str, Any]]:
    code = employee["pattern_code"].get("value")
    pattern = patterns.get(code, {})
    output = []
    for ix, item in enumerate(employee["daily_actual_hours"]):
        raw = rec_value(item.get("hours"))
        payable = round_quarter(raw)
        roster = pattern_day_hours(pattern, ix)
        if roster > ZERO:
            basic = min(payable, roster)
            ot = max(payable - roster, ZERO)
            rest = ZERO
        else:
            basic = ZERO
            ot = ZERO
            rest = payable
        output.append({
            "date": item["date"],
            "source_actual_hours": hours(raw),
            "system_payable_hours": hours(payable),
            "roster_hours": hours(roster),
            "basic_hours": hours(basic),
            "overtime_hours": hours(ot),
            "rest_day_hours": hours(rest),
            "public_holiday_hours": "0.0000",
            "source_punch_rows": [int(dec(x["value"])) for x in item.get("transaction_punch_rows", [])],
        })
    return output


def system_quantities(employee: dict[str, Any], daily: list[dict[str, Any]], patterns: dict[str, Any]) -> dict[str, Any]:
    pattern = patterns.get(employee["pattern_code"].get("value"), {})
    roster_hours = sum((dec(x["roster_hours"]) for x in daily), ZERO)
    basic = sum((dec(x["basic_hours"]) for x in daily), ZERO)
    overtime = sum((dec(x["overtime_hours"]) for x in daily), ZERO)
    rest = sum((dec(x["rest_day_hours"]) for x in daily), ZERO)
    ph = ZERO
    raw_total = sum((dec(x["source_actual_hours"]) for x in daily), ZERO)
    rounded_total = sum((dec(x["system_payable_hours"]) for x in daily), ZERO)
    raw_days = sum((Decimal(1) for x in daily if dec(x["source_actual_hours"]) > ZERO), ZERO)
    system_worked_days = sum((Decimal(1) for x in daily if dec(x["basic_hours"]) > ZERO), ZERO)
    scheduled_days = sum((Decimal(1) for x in daily if dec(x["roster_hours"]) > ZERO), ZERO)

    # FR-FRI-12/BR-6a: approved paid leave days count toward completion. The source
    # has no approval event; this records the candidate from leave dates only.
    leave_days: set[str] = set()
    for leave_key in ("annual_leave", "sick_leave"):
        for ix, item in enumerate(employee.get(leave_key, {}).get("daily_hours", [])):
            if rec_value(item) > ZERO and ix < len(daily):
                leave_days.add(daily[ix]["date"])
    worked_or_leave = {
        x["date"] for x in daily
        if dec(x["basic_hours"]) > ZERO
    } | leave_days

    # The cohort represents a full calendar-month row. This convention is explicit
    # because no employee hire/contract-live date exists in either source workbook.
    employed_days = len(daily)
    nominal_hours = Decimal(8) * Decimal(employed_days)
    gap = max(nominal_hours - roster_hours, ZERO)

    weeks: dict[date, dict[str, int]] = defaultdict(lambda: {"available": 0, "worked": 0})
    for x in daily:
        dt = date.fromisoformat(x["date"])
        start = dt - timedelta(days=(dt.weekday() - 5) % 7)  # Saturday–Thursday window
        if dec(x["roster_hours"]) > ZERO:
            weeks[start]["available"] += 1
        if x["date"] in worked_or_leave:
            weeks[start]["worked"] += 1
    available = sum(w["available"] for w in weeks.values())
    qualifying_worked = sum(w["worked"] for w in weeks.values())
    ratio = Decimal(qualifying_worked) / Decimal(available) if available else ZERO
    rest_entitlement = gap * ratio

    return {
        "source_actual_hours": hours(raw_total),
        "system_payable_hours": hours(rounded_total),
        "basic_hours": hours(basic),
        "overtime_hours": hours(overtime),
        "rest_day_hours": hours(rest),
        "public_holiday_hours": hours(ph),
        "roster_hours": hours(roster_hours),
        "required_hours": employee["required_hours"]["value"],
        "source_worked_days_positive_hours": hours(raw_days),
        "system_basic_days": hours(system_worked_days),
        "scheduled_days": hours(scheduled_days),
        "rest_entitlement_candidate": {
            "employed_days_convention": employed_days,
            "nominal_hours": hours(nominal_hours),
            "roster_hours": hours(roster_hours),
            "gap_hours": hours(gap),
            "weekly_available_days": available,
            "weekly_worked_days_including_leave_candidate": qualifying_worked,
            "completion_ratio": str(ratio.quantize(Decimal("0.000000000001"), rounding=ROUND_DOWN)),
            "entitled_hours": hours(rest_entitlement),
            "rule_id": "R-REST-PRORATION",
            "status": "depends_on_ui_input",
            "required_inputs": ["employment_contract.live_dates", "rest_proration.parameters", "approved_leave_days_for_rest_completion"],
            "candidate_assumption": "This numeric candidate assumes the contract was live for all 31 July dates and uses the weekly weighted ratio; the UI inputs replace those assumptions.",
        },
        "holiday_allowance_hours": {
            "value": None,
            "status": "depends_on_ui_input" if employee["contract_type"]["value"] == "شهري" else "not_applicable_non_monthly",
            "rule_id": "R-PH-ALLOWANCE",
            "required_inputs": ["recognized_public_holiday_dates", "client_holiday_recognition", "holiday_allowance_continuity_inputs", "employment_contract.live_dates"] if employee["contract_type"]["value"] == "شهري" else [],
        },
        "daily_classification": daily,
    }


def parse_month(period: Any) -> int | None:
    if not isinstance(period, str):
        return None
    normalized = period.strip().casefold()
    months = {
        "january": 1, "february": 2, "march": 3, "april": 4, "may": 5, "june": 6,
        "july": 7, "august": 8, "september": 9, "october": 10, "november": 11, "december": 12,
    }
    return months.get(normalized)


def advance_expectations(employee: dict[str, Any]) -> tuple[Decimal, Decimal, list[dict[str, Any]]]:
    grants = employee.get("advances", {}).get("grants", [])
    recoveries = employee.get("advances", {}).get("recoveries", [])
    grant_total = ZERO
    repaid_through_july = ZERO
    evidence: list[dict[str, Any]] = []
    for entry in grants:
        period = entry.get("period", {}).get("value")
        if isinstance(period, str) and period.strip().casefold() == "total":
            continue
        month = parse_month(period)
        if month is not None and month > 7:
            continue
        amount = rec_value(entry.get("amount"))
        grant_total += amount
        evidence.append({"kind": "grant", "period": period, "amount": money(amount), "source": entry["amount"].get("source")})
    july_repayment = ZERO
    for entry in recoveries:
        period = entry.get("period", {}).get("value")
        if isinstance(period, str) and period.strip().casefold() == "total":
            continue
        month = parse_month(period)
        if month is not None and month > 7:
            continue
        amount = rec_value(entry.get("amount"))
        repaid_through_july += amount
        if month == 7:
            july_repayment += amount
        evidence.append({"kind": "repayment", "period": period, "amount": money(amount), "source": entry["amount"].get("source")})
    return july_repayment, grant_total - repaid_through_july, evidence


def basic_rate(employee: dict[str, Any]) -> Decimal | None:
    contract_type = employee["contract_type"].get("value")
    salary = rec_value(employee.get("monthly_salary"))
    required = rec_value(employee.get("required_hours"))
    if contract_type == "شهري":
        return salary / Decimal(248)
    if contract_type == "شفتات":
        return salary / required if required else None
    # E2E-006 settles يوميات to a day unit, but the workbook does not provide
    # the system contract's daily rate/source parameters. Never infer it from C.
    return None


def leave_candidate(employee: dict[str, Any], leave_key: str, patterns: dict[str, Any]) -> Decimal | None:
    leave = employee.get(leave_key, {})
    pattern = patterns.get(employee["pattern_code"].get("value"), {})
    rate = basic_rate(employee)
    if rate is None:
        return None
    total = ZERO
    for ix, entry in enumerate(leave.get("daily_hours", [])):
        if rec_value(entry) <= ZERO:
            continue
        roster = pattern_day_hours(pattern, ix)
        total += roster * rate  # candidate assumes the applicable tier is 100%
    return total


def rule_ids_for_contract(contract_type: str, field: str) -> list[str]:
    mapping = {
        "basic_pay": ["R-DAILY-WAGE-MODEL", "R-REST-PRORATION", "R-ROUNDING"],
        "overtime_pay": ["R-PREMIUM-DENOMINATOR", "R-DAILY-WAGE-MODEL", "R-ROUNDING"],
        "rest_day_work_pay": ["R-PREMIUM-DENOMINATOR", "R-REST-MULTIPLIER", "R-DAILY-WAGE-MODEL", "R-ROUNDING"],
        "sick_leave_pay": ["R-LEAVE-PAY", "R-DAILY-WAGE-MODEL"],
        "annual_leave_pay": ["R-LEAVE-PAY", "R-DAILY-WAGE-MODEL"],
        "ss_employee": ["R-SOCIAL-SECURITY"],
        "income_tax": ["R-INCOME-TAX"],
        "site_allowance": ["R-ALLOWANCE-PRORATION"],
        "allowance_total": ["R-ALLOWANCE-PRORATION"],
        "advance_balance_remaining": ["R-ADVANCE-BALANCE"],
        "rest_entitlement_hours": ["R-REST-PRORATION"],
    }
    result = mapping.get(field, [])
    if contract_type == "يوميات" and "R-DAILY-WAGE-MODEL" not in result:
        result = result + ["R-DAILY-WAGE-MODEL"]
    return list(dict.fromkeys(result))


def build_employee_expected(employee: dict[str, Any], patterns: dict[str, Any], inconsistency_by_alias: dict[str, list[str]]) -> dict[str, Any]:
    alias = employee["alias"]["value"]
    row = int(dec(employee["salary_row"]["value"]))
    contract_type = employee["contract_type"]["value"]
    daily = classify_system_days(employee, patterns)
    qty = system_quantities(employee, daily, patterns)
    sys_hours = {k: dec(v) for k, v in qty.items() if isinstance(v, str) and k.endswith("hours")}
    base_rate = basic_rate(employee)
    required = rec_value(employee.get("required_hours"))
    salary = rec_value(employee.get("monthly_salary"))
    monthly_rest_hours = dec(qty["rest_entitlement_candidate"]["entitled_hours"]) if contract_type == "شهري" else ZERO

    # Workbook monetary lines, all sourced from verified SALARY cells/formulas.
    wb_pay = employee["pay"]
    pay_fields = {
        "basic_pay": "basic_pay",
        "overtime_pay": "overtime_pay",
        "public_holiday_work_pay": "public_holiday_pay",
        "rest_day_work_pay": "rest_day_pay",
        "site_allowance": "site_allowance",
        "personal_allowance": "personal_allowance",
        "allowance_total": "allowance_total",
        "salary_difference": "salary_difference",
        "sick_leave_pay": "sick_leave_pay",
        "annual_leave_pay": "annual_leave_pay",
        "ss_employee": "social_security",
        "advance_repayment_current": "current_advance_recovery",
        "advance_repayment_old": "old_advance_recovery",
        "other_deduction": "other_deduction",
        "total_deductions": "total_deductions",
        "gross": "gross",
        "net": "net",
        "bank_net": "bank_net",
        "advance_balance_remaining": "advance_remaining",
    }
    lines: dict[str, dict[str, Any]] = {}

    def add(line_id: str, workbook_value: dict[str, Any], system_value: dict[str, Any], unit: str = "JOD") -> None:
        lines[line_id] = {"unit": unit, "workbook": workbook_value, "system_by_written_rule": system_value}

    # Basic earning. Monthly includes the new rest entitlement; Shifts use required hours.
    if contract_type == "شهري" and base_rate is not None:
        monthly_candidate = (salary / Decimal(248)) * (dec(qty["basic_hours"]) + monthly_rest_hours)
        sys_basic_pay = None
        basic_status = "depends_on_ui_input"
        basic_rules = ["R-CLASSIFICATION", "R-REST-PRORATION", "R-PH-ALLOWANCE", "R-ROUNDING"]
        basic_assumptions = ["Candidate assumes the contract was live all July, the weekly weighted rest-proration default, no qualifying holiday allowance, and nearest-quarter classification."]
        basic_details = {
            "candidate_value_assuming_full_month_and_no_holiday_allowance": money(monthly_candidate),
            "rest_entitlement_hours_candidate": hours(monthly_rest_hours),
            "required_inputs": ["employment_contract.live_dates", "rest_proration.parameters", "approved_leave_days_for_rest_completion", "recognized_public_holiday_dates", "client_holiday_recognition", "holiday_allowance_continuity_inputs", "rounding.granularity", "rounding.applied_at"],
        }
    elif contract_type == "شفتات" and base_rate is not None:
        sys_basic_pay = dec(qty["basic_hours"]) * base_rate
        basic_status = "owner_ruling_needed_rounding_candidate" if dec(qty["source_actual_hours"]) != dec(qty["system_payable_hours"]) else "computed_by_written_rule"
        basic_rules = ["R-SHIFTS-SALARY-UNIT", "R-CLASSIFICATION"]
        if basic_status.startswith("owner_ruling_needed"):
            basic_rules.append("R-ROUNDING")
        basic_assumptions = ["Uses salary ÷ required_hours for Shifts basic, then the written per-day rounded classified basic hours."]
        basic_details = {"candidate_value_under_written_nearest_quarter_default": money(sys_basic_pay)} if basic_status.startswith("owner_ruling_needed") else {}
    else:
        if dec(qty["basic_hours"]) == ZERO:
            sys_basic_pay = ZERO
            basic_status = "zero_basic_hours_no_daily_rate_required"
            basic_rules = ["R-CLASSIFICATION"]
            basic_assumptions = None
            basic_details = {}
        else:
            sys_basic_pay = None
            basic_status = "depends_on_ui_input"
            basic_rules = ["R-DAILY-WAGE-MODEL", "R-ROUNDING"]
            basic_assumptions = ["PD-384/E2E-006 select a daily-wage model and day unit; no daily rate is imputed from the workbook's salary field."]
            basic_details = {"required_inputs": ["contract.pay_rate_kind", "contract.daily_rate", "daily_wage.rate_source", "daily_wage.day_divisor"]}
    add("basic_pay", ref_money(wb_pay["basic_pay"], "basic_pay"), sys_money(
        sys_basic_pay, status=basic_status, rule_ids=basic_rules, assumptions=basic_assumptions, details=basic_details))

    # Overtime: keep an authorized amount candidate and an explicit no-authorization alternative.
    sys_ot_hours = dec(qty["overtime_hours"])
    workbook_ot_hours = rec_value(employee["hours"].get("overtime_hours"))
    if sys_ot_hours == ZERO:
        sys_ot = ZERO
        ot_status = "zero_hours"
        ot_alts = None
        ot_rules = []
    elif base_rate is None:
        sys_ot = None
        ot_status = "depends_on_ui_input"
        ot_alts = [{"label": "no premium if not authorized", "value": "0.0000"}]
        ot_rules = ["R-DAILY-WAGE-MODEL", "R-ROUNDING", "R-OT-AUTHORIZATION"]
    else:
        ot_candidate = sys_ot_hours * base_rate * Decimal("1.25")
        sys_ot = None
        ot_status = "depends_on_ui_input"
        ot_alts = [
            {"label": "if payroll_setting makes July historical/gate-off and authorizes all OT", "value": money(ot_candidate)},
            {"label": "if no OT is authorized", "value": "0.0000"},
        ]
        if contract_type == "شفتات":
            ot_alts.append({"label": "workbook premium formula at ÷248, if authorized; ruled divergence under PD-429", "value": money(sys_ot_hours * (salary / Decimal(248)) * Decimal("1.25"))})
        ot_rules = ["R-CLASSIFICATION", "R-OT-AUTHORIZATION", "R-ROUNDING"] + (["R-PREMIUM-DENOMINATOR"] if contract_type == "شفتات" else [])
    add("overtime_pay", ref_money(wb_pay["overtime_pay"], "overtime_pay"), sys_money(
        sys_ot, status=ot_status, rule_ids=ot_rules, assumptions=["FR-ATT-6 prices only authorized hours; PD-13/phase-5 §1.8 makes July authorization depend on the gate date or approved records."], alternatives=ot_alts,
        details={"system_overtime_hours": hours(sys_ot_hours), "workbook_overtime_hours": hours(workbook_ot_hours), "candidate_value_if_authorized": money(sys_ot_hours * base_rate * Decimal("1.25")) if base_rate is not None else None, "required_inputs": ["payroll_setting.ot_authorization_gate_from", "authorized_overtime_hours"] if sys_ot_hours > ZERO else []}))

    # Recognition calendar and the system's day classifications are not in either workbook.
    add("public_holiday_work_pay", ref_money(wb_pay["public_holiday_pay"], "public_holiday_work_pay"),
        sys_money(None, status="depends_on_ui_input", rule_ids=["R-PH-ALLOWANCE"],
                  details={"candidate_value_if_no_recognized_PH_work": "0.0000", "required_inputs": ["recognized_public_holiday_dates", "client_holiday_recognition", "PH-day attendance classifications"]}))

    # Shifts use PD-428's 1.25 multiplier and PD-429/BR-3's basic denominator.
    # Daily-wage's Phosphate row overrides stay explicit in R-DAILY-REST-OVERRIDE.
    sys_rest_hours = dec(qty["rest_day_hours"])
    if sys_rest_hours == ZERO:
        rest_value = ZERO
        rest_status = "zero_hours"
        rest_alternatives = None
        rest_rules: list[str] = []
        rest_details = {}
    elif contract_type == "يوميات":
        rest_value = None
        rest_status = "owner_ruling_needed" if row in (38, 42) else "depends_on_ui_input"
        rest_alternatives = [{"label": "written daily-wage rate at ×1.0; needs contract daily rate and divisor", "value": None}]
        rest_rules = ["R-CLASSIFICATION", "R-DAILY-WAGE-MODEL", "R-REST-MULTIPLIER"]
        if row in (38, 42):
            rest_rules.append("R-DAILY-REST-OVERRIDE")
    else:
        rate_denominator = Decimal(248) if contract_type == "شهري" else required
        hourly = salary / rate_denominator if rate_denominator else ZERO
        default_mult = Decimal("1.5") if contract_type == "شهري" else Decimal("1.25")
        rest_value = sys_rest_hours * hourly * default_mult
        if contract_type == "شفتات":
            rounding_differs = dec(qty["source_actual_hours"]) != dec(qty["system_payable_hours"])
            rest_status = "owner_ruling_needed_rounding_candidate" if rounding_differs else "ruled_divergence"
            rest_alternatives = [
                {"label": "workbook AY formula at ÷248; PD-429 rules this denominator out for system pricing", "value": money(sys_rest_hours * (salary / Decimal(248)) * Decimal("1.25"))},
            ]
            rest_rules = ["R-CLASSIFICATION", "R-REST-MULTIPLIER", "R-PREMIUM-DENOMINATOR", "R-ROUNDING"]
            rest_details = {"comparison_disposition": "ruled divergence — system intentionally differs", "ruling": "PD-428; PD-429"}
        else:
            rest_status = "owner_ruling_needed_rounding_candidate" if dec(qty["source_actual_hours"]) != dec(qty["system_payable_hours"]) else "computed_by_written_rule"
            rest_alternatives = None
            rest_rules = ["R-CLASSIFICATION", "R-ROUNDING"]
            rest_details = {}
    if contract_type == "يوميات" and sys_rest_hours > ZERO:
        rest_details = {"required_inputs": ["contract.daily_rate", "daily_wage.rate_source", "daily_wage.day_divisor"], "candidate_value": None}
    add("rest_day_work_pay", ref_money(wb_pay["rest_day_pay"], "rest_day_work_pay"), sys_money(
        rest_value, status=rest_status, rule_ids=rest_rules,
        assumptions=["The written Phosphate Shifts multiplier is ×1.25 (PD-428); the workbook's ÷248 premium base is separately ruled out by PD-429."] if contract_type == "شفتات" and sys_rest_hours > ZERO else None,
        alternatives=rest_alternatives, details={"system_rest_day_hours": hours(sys_rest_hours), **rest_details}))

    # The leave price basis is ruled. Approved dates/types, tiers and day balances are UI inputs.
    for leave_key, line_id in (("sick_leave", "sick_leave_pay"), ("annual_leave", "annual_leave_pay")):
        wb_key = "sick_leave_pay" if leave_key == "sick_leave" else "annual_leave_pay"
        wb_record = wb_pay[wb_key]
        leave_record = employee.get(leave_key, {})
        source_hours = rec_value(employee["hours"].get("sick_leave_hours" if leave_key == "sick_leave" else "annual_leave_hours_paid"))
        candidate = leave_candidate(employee, leave_key, patterns) if source_hours > ZERO else ZERO
        overlap = "SI-033" in inconsistency_by_alias.get(alias, [])
        if source_hours == ZERO:
            leave_value = ZERO
            leave_status = "zero_leave_hours"
            leave_alts = None
            leave_rules: list[str] = []
        else:
            leave_value = None
            leave_status = "owner_ruling_needed" if overlap else "depends_on_ui_input"
            candidate_label = "candidate if each recorded leave day has a 100% tier and is approved"
            leave_alts = [{"label": candidate_label, "value": money(candidate) if candidate is not None else None}]
            leave_rules = ["R-LEAVE-PAY", "R-DAILY-WAGE-MODEL"] if contract_type == "يوميات" else ["R-LEAVE-PAY"]
            if overlap:
                leave_alts.append({"label": "Q-07: UI-approved leave type/date resolves the 2026-07-13 overlap", "value": None})
        add(line_id, ref_money(wb_record, line_id), sys_money(
            leave_value, status=leave_status, rule_ids=leave_rules, alternatives=leave_alts,
            assumptions=["The numeric candidate uses the source leave dates at 100% tier; final amount is based on approved leave, balance-in-days and the configured tier."] if source_hours > ZERO else None,
            details={"workbook_paid_leave_hours": hours(source_hours), "source_inconsistency_ids": ["SI-033"] if overlap else [], "required_inputs": ["approved_leave_dates_and_types", "leave_tier_by_type", "opening_leave_balance_days", "employment_contract.hire_date"], "decision_needed": "Q-07 overlap choice" if overlap else None}))

    # Personal allowance is a fixed source input; general/site allowance needs the active UI rule.
    personal = rec_value(wb_pay["personal_allowance"])
    add("site_allowance", ref_money(wb_pay["site_allowance"], "site_allowance"),
        sys_money(None, status="depends_on_ui_input", rule_ids=["R-ALLOWANCE-PRORATION"],
                  assumptions=["The workbook's linked site allowance is zero, but that does not establish the active system amount or proration parameter."],
                  details={"candidate_value_if_no_general_allowance_is_configured": "0.0000", "required_inputs": ["general_allowance_amount", "allowance_proration.parameters", "pattern_days", "days_with_basic"]}))
    add("personal_allowance", ref_money(wb_pay["personal_allowance"], "personal_allowance"),
        sys_money(personal, status="input_passthrough_not_prorated", rule_ids=["R-ALLOWANCE-PRORATION"], assumptions=["BR-11 says personal allowances are never prorated; the reference amount is the expected entered input."]))
    add("allowance_total", ref_money(wb_pay["allowance_total"], "allowance_total"),
        sys_money(None, status="depends_on_ui_input", rule_ids=["R-ALLOWANCE-PRORATION"],
                  details={"candidate_value_if_no_general_allowance_is_configured": money(personal), "required_inputs": ["general_allowance_amount", "allowance_proration.parameters", "pattern_days", "days_with_basic"]}))

    # Manual/ledger inputs.
    difference = rec_value(wb_pay["salary_difference"])
    add("salary_difference", ref_money(wb_pay["salary_difference"], "salary_difference"),
        sys_money(difference, status="input_passthrough", rule_ids=[]))
    other = rec_value(wb_pay["other_deduction"])
    add("other_deduction", ref_money(wb_pay["other_deduction"], "other_deduction"),
        sys_money(other, status="input_passthrough", rule_ids=[]))

    # The schedule is known from the workbook; posted status and the net cap are UI/run inputs.
    july_repayment, remaining_balance, advance_evidence = advance_expectations(employee)
    has_advance_activity = any(dec(entry.get("amount")) > ZERO for entry in advance_evidence)
    add("advance_repayment_current", ref_money(wb_pay["current_advance_recovery"], "advance_repayment_current"),
        sys_money(july_repayment if july_repayment == ZERO else None,
                  status="no_july_installment" if july_repayment == ZERO else "depends_on_ui_input",
                  rule_ids=["R-ADVANCE-REPAYMENT"],
                  assumptions=["Combines due July installments from the central ledger; the actual deduction is capped by post-SS/tax net and posted ledger state."],
                  details={"candidate_due_july_amount": money(july_repayment), "required_inputs": ["advance_installments_due", "pre_advance_net_after_SS_and_tax", "posted_repayment_ledger"] if july_repayment > ZERO else []}))
    add("advance_repayment_old", ref_money(wb_pay["old_advance_recovery"], "advance_repayment_old"),
        sys_money(ZERO, status="combined_in_ledger_line", rule_ids=[]))
    add("advance_repayment_total", {
        "value": money(rec_value(wb_pay["current_advance_recovery"]) + rec_value(wb_pay["old_advance_recovery"])),
        "sources": [wb_pay["current_advance_recovery"].get("source"), wb_pay["old_advance_recovery"].get("source")],
        "flag": "derived",
    }, sys_money(july_repayment if july_repayment == ZERO else None,
                 status="no_july_installment" if july_repayment == ZERO else "depends_on_ui_input",
                 rule_ids=["R-ADVANCE-REPAYMENT"],
                 assumptions=["Scheduled July repayments are taken from the advance ledger; future months are excluded; PD-394 caps the recovery by net after SS and tax."],
                 details={"candidate_due_july_amount": money(july_repayment), "required_inputs": ["advance_installments_due", "pre_advance_net_after_SS_and_tax", "posted_repayment_ledger"] if july_repayment > ZERO else []}),)
    bp_record = wb_pay["advance_remaining"]
    remaining_status = "depends_on_ui_input" if has_advance_activity else "zero_no_advance_activity"
    remaining_value = None if has_advance_activity else ZERO
    add("advance_balance_remaining", ref_money(bp_record, "advance_balance_remaining"), sys_money(
        remaining_value, status=remaining_status, rule_ids=["R-ADVANCE-BALANCE", "R-ADVANCE-REPAYMENT"] if has_advance_activity else ["R-ADVANCE-BALANCE"],
        assumptions=["Approved grants minus posted repayments through 2026-07-31; future installments are excluded. The displayed candidate assumes every scheduled repayment through July has posted."],
        details={"candidate_if_all_scheduled_repayments_through_july_are_posted": money(remaining_balance), "required_inputs": ["approved_advance_grants", "posted_repayment_ledger_as_of_2026-07-31" ] if has_advance_activity else [], "ledger_evidence": advance_evidence}))

    # PD-372/395/396 require enrolled status, registered wage and period dates as person inputs.
    source_positive_days = sum(1 for x in employee["daily_actual_hours"] if rec_value(x.get("hours")) > ZERO)
    ss_required_inputs = ["person.ss_enrolled_from", "person.ss_registered_wage", "employment_contract.hire_date", "ss_wage_bound_for_2026", "qualifying_ss_days_from_attendance_inputs"]
    add("ss_employee", ref_money(wb_pay["social_security"], "ss_employee"), sys_money(
        None, status="depends_on_ui_input", rule_ids=["R-SOCIAL-SECURITY"],
        details={"source_days_with_positive_hours_for_reference_only": source_positive_days, "registered_wage": None, "hire_date": None, "required_inputs": ss_required_inputs, "formula": "covered ? bounded_registered_wage × 0.075 : 0"}))
    add("ss_employer_display", {"value": "0.0000", "source": {"sheet": "SALARY", "column": "no employer-share column", "row": None}, "flag": "convention"},
        sys_money(None, status="depends_on_ui_input", rule_ids=["R-SOCIAL-SECURITY"],
                  assumptions=["Employer share is display-only and uses the same bounded registered pot."],
                  details={"required_inputs": ss_required_inputs, "formula": "covered ? bounded_registered_wage × 0.1425 : 0"}))

    # Tax is deliberately unknown rather than a fabricated zero: DD-5 requires brackets and defines a halt when empty.
    no_tax_workbook = {"value": "0.0000", "source": {"sheet": "SALARY", "column": "no income-tax column", "row": None}, "flag": "convention", "blank_in_source": True}
    add("income_tax", no_tax_workbook, sys_money(None, status="owner_ruling_needed_missing_brackets", rule_ids=["R-INCOME-TAX"],
                                                   assumptions=["No tax amount is imputed. Q-04/DD-5 leave the cohort's applicability/bracket set open; an empty effective table holds the tax line."],
                                                   details={"required_inputs": ["income_tax.applies", "effective_income_tax_brackets", "tax_exemption_inputs", "taxable_base_rule"], "empty_bracket_outcome": "held_tax_line_not_zero"}))

    add("unworked_public_holiday_billing", {"value": "0.0000", "source": {"sheet": "SALARY", "column": "no billing amount column", "row": None}, "flag": "convention", "blank_in_source": True},
        sys_money(None, status="depends_on_ui_input", rule_ids=["R-UNWORKED-PH-BILLING"],
                  details={"candidate_if_no_recognized_billable_PH": "0.0000", "required_inputs": ["recognized_public_holiday_dates", "client_holiday_recognition", "contract.bills_unworked", "contract.billing_rate"]}))

    # Totals are composed only where all required component expectations are known.
    gross_parts = [lines[k]["system_by_written_rule"]["value"] for k in (
        "basic_pay", "overtime_pay", "public_holiday_work_pay", "rest_day_work_pay", "sick_leave_pay",
        "annual_leave_pay", "allowance_total", "salary_difference")]
    gross_known = all(x is not None for x in gross_parts)
    gross_value = sum((dec(x) for x in gross_parts), ZERO) if gross_known else None
    gross_partial = sum((dec(x) for x in gross_parts if x is not None), ZERO)
    gross_rule_ids: list[str] = []
    for key in ("basic_pay", "overtime_pay", "public_holiday_work_pay", "rest_day_work_pay", "sick_leave_pay",
                "annual_leave_pay", "allowance_total", "salary_difference"):
        gross_rule_ids.extend(lines[key]["system_by_written_rule"]["rule_ids"])
    add("gross", ref_money(wb_pay["gross"], "gross"), sys_money(
        gross_value, status="computed" if gross_known else "unresolved_component_rules",
        rule_ids=list(dict.fromkeys(gross_rule_ids)),
        details={"known_component_sum_before_unresolved_lines": money(gross_partial)}))

    workbook_advance_total = rec_value(wb_pay["current_advance_recovery"]) + rec_value(wb_pay["old_advance_recovery"])
    ss_raw = lines["ss_employee"]["system_by_written_rule"]["value"]
    tax_raw = lines["income_tax"]["system_by_written_rule"]["value"]
    deduction_parts = [ss_raw, tax_raw, money(workbook_advance_total), money(other)]
    deductions_known = all(x is not None for x in deduction_parts)
    sys_ded = sum((dec(x) for x in deduction_parts), ZERO) if deductions_known else None
    add("total_deductions", ref_money(wb_pay["total_deductions"], "total_deductions"), sys_money(
        sys_ded, status="unresolved_ss_or_tax" if not deductions_known else "computed",
        rule_ids=["R-SOCIAL-SECURITY", "R-INCOME-TAX"],
        details={"advance_repayment_july_candidate": money(july_repayment), "other_deduction_input": money(other)}))

    net_candidate = gross_value - sys_ded if gross_value is not None and sys_ded is not None else None
    net_status = "computed" if net_candidate is not None else "halted_or_unresolved_tax_ss_or_earnings"
    if net_candidate is not None and net_candidate < ZERO:
        net_status = "halted_negative_net"
        net_candidate = None
    add("net", ref_money(wb_pay["net"], "net"), sys_money(
        net_candidate, status=net_status, rule_ids=["R-SOCIAL-SECURITY", "R-INCOME-TAX"],
        details={"pre_halt_candidate": money(gross_value - sys_ded) if gross_value is not None and sys_ded is not None else None}))
    bank_value = truncate2(net_candidate) if net_candidate is not None else None
    add("bank_net", ref_money(wb_pay["bank_net"], "bank_net"), sys_money(
        bank_value, status="truncated_to_2dp" if bank_value is not None else "depends_on_unresolved_net",
        rule_ids=["R-BANK-TRUNCATION"] if bank_value is not None else ["R-BANK-TRUNCATION", "R-SOCIAL-SECURITY", "R-INCOME-TAX"],
        assumptions=["TRUNC toward zero to 2 decimals per FR-PAY-6 / BR-13."]))

    # Include useful classification quantities with the same dual-column contract.
    workbook_qty_map = {
        "actual_hours": employee["hours"].get("total_hours"),
        "required_hours": employee.get("required_hours"),
        "basic_hours": employee["hours"].get("basic_hours"),
        "overtime_hours": employee["hours"].get("overtime_hours"),
        "public_holiday_hours": employee["hours"].get("public_holiday_hours"),
        "friday_ratio_hours": employee["hours"].get("friday_ratio_hours"),
        "rest_day_hours": employee["hours"].get("rest_day_hours"),
        "sick_leave_hours": employee["hours"].get("sick_leave_hours"),
        "annual_leave_hours_paid": employee["hours"].get("annual_leave_hours_paid"),
    }
    quantity_out = {}
    system_qty_map = {
        "actual_hours": qty["system_payable_hours"],
        "required_hours": qty["required_hours"],
        "basic_hours": qty["basic_hours"],
        "overtime_hours": qty["overtime_hours"],
        "public_holiday_hours": None,
        "friday_ratio_hours": None,
        "rest_day_hours": qty["rest_day_hours"],
        "sick_leave_hours": None,
        "annual_leave_hours_paid": None,
    }
    for key, source_record in workbook_qty_map.items():
        value = system_qty_map[key]
        if key == "public_holiday_hours":
            sys_status = "depends_on_ui_input"
            required_inputs = ["recognized_public_holiday_dates", "client_holiday_recognition", "PH-day attendance classifications"]
        else:
            sys_status = "owner_ruling_needed_rounding_candidate" if key in ("actual_hours", "basic_hours", "overtime_hours", "rest_day_hours") and dec(qty["source_actual_hours"]) != dec(qty["system_payable_hours"]) else ("not_a_system_line" if value is None else "computed")
            required_inputs = []
        quantity_out[key] = {
            "unit": "hours",
            "workbook": {"value": hours(rec_value(source_record)), "source": source_record.get("source"), "flag": source_record.get("flag")},
            "system_by_written_rule": {
                "value": hours(dec(value)) if value is not None else None,
                "status": sys_status,
                "rule_ids": ["R-PH-ALLOWANCE"] if key == "public_holiday_hours" else (["R-ROUNDING"] if key in ("actual_hours", "basic_hours", "overtime_hours", "rest_day_hours") else []),
                **({"required_inputs": required_inputs, "candidate_value_if_no_recognized_PH_work": "0.0000"} if required_inputs else {}),
            },
        }

    holiday_hours_input = qty["holiday_allowance_hours"]
    holiday_wb = {"value": "0.0000", "source": {"sheet": "SALARY", "column": "no separate holiday-allowance column", "row": row}, "flag": "convention"}
    if contract_type == "شهري":
        holiday_system = {"value": None, "status": "depends_on_ui_input", "rule_ids": ["R-PH-ALLOWANCE"], "sources": source_citation(["R-PH-ALLOWANCE"]), "required_inputs": holiday_hours_input["required_inputs"], "candidate_value_if_no_recognized_PH_days": "0.0000"}
    else:
        holiday_system = {"value": "0.0000", "status": "not_applicable_non_monthly", "rule_ids": ["R-PH-ALLOWANCE"], "sources": source_citation(["R-PH-ALLOWANCE"])}
    quantity_out["holiday_allowance_hours"] = {"unit": "hours", "workbook": holiday_wb, "system_by_written_rule": holiday_system}

    return {
        "alias": alias,
        "salary_row": row,
        "contract_type": contract_type,
        "salary": employee["monthly_salary"]["value"],
        "pattern": employee["pattern_code"]["value"],
        "required_hours": employee["required_hours"]["value"],
        "source_inconsistency_ids": inconsistency_by_alias.get(alias, []),
        "system_calculation": qty,
        "quantities": quantity_out,
        "lines": [{"line_id": line_id, **entry} for line_id, entry in lines.items()],
    }


def case_rows(employees: list[dict[str, Any]]) -> tuple[dict[str, list[int]], dict[str, str]]:
    # Row numbers below are copied from the source case matrix. Pattern families are
    # expanded from the verified reference rather than inferred from row names.
    explicit: dict[str, list[int]] = {
        "C01": [44, 46, 28, 29, 36, 41, 43, 52, 54, 62, 64],
        "C02": [65, 27, 33, 55, 57, 58],
        "C03": [51, 35, 37, 45, 47, 49, 50, 60],
        "C04": [44, 51, 65, 46],
        "C06": [44, 30, 32, 35, 36, 40, 41, 43, 52, 54, 56, 59, 61, 62],
        "C07": [44, 32, 56, 33, 35, 40, 43, 52, 54, 59, 61, 62],
        "C08": [44, 30, 36, 38, 41, 54, 58],
        "C09": [46, 65, 51, 27, 47, 49, 50, 62],
        "C10": [46, 65, 29, 36, 40, 52, 61, 64],
        "C11": [51, 50],
        "C12": [65, 29],
        "C13": [51, 34, 37, 39, 45, 49, 58, 64, 66],
        "C14": [51, 47, 52],
        "C15": [66],
        "C16": [46],
        "C18": [51, 30, 42, 66],
        "C19": [51, 30, 47, 64],
        "C20": [30],
        "C21": [31, 38, 63],
        "C22": [34, 39, 48, 66],
        "C23": [42],
        "C24": [53],
        "C25": [38, 42],
        "C26": [65],
    }
    for case_id in ("C01", "C02", "C03", "C04", "C05", "C06", "C07", "C08", "C09", "C10", "C11", "C12", "C13", "C14", "C15", "C16", "C17", "C18", "C19", "C20", "C21", "C22", "C23", "C24", "C25", "C26"):
        explicit.setdefault(case_id, [])
    by_row = {int(dec(e["salary_row"]["value"])): e for e in employees}
    # C05 includes all handover half-shift examples on these cycle rows.
    c05_codes = {"A1", "A3", "A4", "B1", "B3", "B4"}
    explicit["C05"] = [44, 46, 51] + [
        row for row, employee in by_row.items() if employee["pattern_code"]["value"] in c05_codes
    ]
    # C17's stated population is every row whose source formula deducts SS (39/40).
    explicit["C17"] = [int(dec(e["salary_row"]["value"])) for e in employees if rec_value(e["pay"].get("social_security")) > ZERO]
    # Keep stable unique order, including all rows once per case.
    for case_id in explicit:
        explicit[case_id] = list(dict.fromkeys(explicit[case_id]))
    titles = {
        "C01": "شفتات, fixed day crew (06–18)",
        "C02": "شفتات, fixed night crew, shifts cross midnight (18–06)",
        "C03": "Rotating crew pattern — day block then night block (A3/A4/B3/B4)",
        "C04": "Two crews with different phase and required hours (A=168h, B=204h)",
        "C05": "Handover half-shift days (6h)",
        "C06": "Overtime on a rostered day",
        "C07": "Extra/second shift on the same day (double shift)",
        "C08": "Work on a rest day",
        "C09": "Shortfall not covered by leave",
        "C10": "Annual leave paid within balance",
        "C11": "Annual leave beyond balance",
        "C12": "Sick leave",
        "C13": "Personal allowance entered by hand (BB)",
        "C14": "Advance granted this month + instalment recovery",
        "C15": "Advance recovery from an older advance only",
        "C16": "Other deduction (BM)",
        "C17": "Social security source formula at ≥8 COUNTed cells",
        "C18": "Paid in cash, not bank",
        "C19": "Fingerprint vs sheet disagreement on a day",
        "C20": "شهري (monthly) pay with Friday ratio",
        "C21": "يوميات on fixed non-crew patterns (T/F/KK)",
        "C22": "Flat 8h ×31 pattern (MM), no fingerprint at all",
        "C23": "Zero hours all month, blank cells, net 0",
        "C24": "Zero hours but typed zeros, SS deducted, negative source net",
        "C25": "Special pay formula for يوميات rest work ×1.5",
        "C26": "Conflicting source records: 13 July in Sick and Annual",
    }
    return explicit, titles


def make_case_row_map(reference: dict[str, Any], expected: list[dict[str, Any]]) -> str:
    employees = reference["employees"]
    rows, titles = case_rows(employees)
    alias_by_row = {int(dec(e["salary_row"]["value"])): e["alias"]["value"] for e in employees}
    lines = [
        "# Phosphate July 2026 case-to-row map",
        "",
        "Case membership is taken from `docs/self-learning/cohorts/phosphate-2026-07/CASES.md`; SALARY row numbers are converted to run-safe aliases. `C05` expands the documented pattern families against the verified July reference; `C17` expands to the 39 rows with a positive source SS amount.",
        "",
        "| Case | Behaviour | Workbook rows that show it (alias / SALARY row) |",
        "|---|---|---|",
    ]
    for case_id in [f"C{i:02d}" for i in range(1, 27)]:
        entries = ", ".join(f"{alias_by_row[r]} / R{r}" for r in rows[case_id] if r in alias_by_row)
        lines.append(f"| {case_id} | {titles[case_id]} | {entries or '—'} |")

    used = {row for row_list in rows.values() for row in row_list}
    unused = sorted(set(alias_by_row) - used)
    lines.extend([
        "",
        "## Rows not exercised by C01–C26",
        "",
        (", ".join(f"{alias_by_row[r]} / SALARY!{r}" for r in unused) if unused else "None. Every SALARY employee row 27–66 appears in at least one case row list."),
        "",
        "## Additional source behaviours (C27+; not added to CASES.md)",
        "",
        "| Proposed case | Behaviour and source evidence | Available row coverage / limitation |",
        "|---|---|---|",
        "| C27 | The workbook social-security threshold is `COUNT(F:AI)`: it counts typed zero cells but stops at day 30 and omits SALARY column AJ (31 July). | C24 covers typed-zero inclusion. Every July employee remains either above the 8-cell threshold without AJ or below it without AJ; no source row demonstrates an AJ-only threshold crossing. The boundary consequence is therefore not exercised in July. |",
    ])

    # A source-level remaining-balance check: July-era rows with repayment rows after July.
    advance_cases = []
    for e in employees:
        future = []
        for entry in e.get("advances", {}).get("recoveries", []):
            period = entry.get("period", {}).get("value")
            month = parse_month(period)
            if month is not None and month > 7 and rec_value(entry.get("amount")) > ZERO:
                future.append(entry)
        if future and rec_value(e["pay"].get("advance_remaining")) != advance_expectations(e)[1]:
            advance_cases.append(e)
    if advance_cases:
        aliases = ", ".join(f"{e['alias']['value']} / SALARY!{int(dec(e['salary_row']['value']))}" for e in advance_cases)
        lines.append(f"| C28 | Remaining-advance cells include repayment installments scheduled after July; written FR-PAY-10/BR-12 excludes future installments from the as-of balance. | {aliases}; use the reference's `advance_remaining` and `advances.recoveries` evidence. |")
    else:
        lines.append("| C28 | Remaining-advance calculation from posted-to-date ledger balance. | No row has a displayed balance different from the posted-through-July candidate; not added. |")

    all_aliases = sorted((e["alias"]["value"] for e in employees), key=lambda x: int(x[1:]))
    lines.extend([
        "",
        "## Minimal UI cohort proposal",
        "",
        "See `ui-cohort.json` for salary row, contract type, rate, pattern, required hours, covered cases and July transaction row evidence. The 11 aliases are: " + ", ".join(["E04", "E05", "E12", "E16", "E18", "E20", "E25", "E27", "E37", "E39", "E40"]) + ".",
        "",
        "This is a minimum under the explicit case constraints: both C04 crews; C21 T/F/KK; one C22 no-fingerprint MM; one C19 mismatch; and the remaining case categories. The reverse C19 direction (E21 / E04 / E38) is only partially represented: E04 is already in the cohort, while E21 and E38 are not. The MM Shifts C22 variants are also outside the minimum. All other rows are represented by the reference and case matrix, but do not need a separate full UI pipeline to cover the 26 business cases.",
        "",
        f"Alias population: {len(all_aliases)} employees; unexercised source rows: {len(unused)}.",
    ])
    return "\n".join(lines) + "\n"


def markdown_table(expected: dict[str, Any]) -> str:
    emps = expected["employees"]
    by_line = lambda emp, line, side: next(x for x in emp["lines"] if x["line_id"] == line)[side]
    out = [
        "# Phosphate July 2026 expected values",
        "",
        "Money is JOD at four decimal places. `workbook` values are the Phase A formula-verified reference. `system_by_written_rule` is computed only from docs; null means a documented rule/input conflict prevents one result. Candidate values remain visible beside their assumptions. No implementation code or system-generated payroll output was read.",
        "",
        f"- Employees: **{len(emps)}**; payroll lines per employee: **{expected['summary']['payroll_lines_per_employee']}**; billing lines per employee: **{expected['summary']['billing_lines_per_employee']}**.",
        f"- Owner-ruling-needed rules: **{expected['summary']['owner_ruling_needed_rule_count']}**.",
        "- Daily payable-hour candidate: symmetric nearest quarter per day (DD-16/Q-11 remains open); source-exact values remain in the workbook column.",
        "- System bank net is unresolved while net is unresolved; the documented bank operation is TRUNC(net, 2).",
        "",
        "## Workbook reference",
        "",
        "| Alias | Row | Basic | OT | Rest work | Sick leave | Annual leave | Allowance | SS | Advance recovery | Other deduction | Gross | Net | Bank net | Unworked PH bill |",
        "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|",
    ]
    wb_fields = ["basic_pay", "overtime_pay", "rest_day_work_pay", "sick_leave_pay", "annual_leave_pay", "allowance_total", "ss_employee", "advance_repayment_total", "other_deduction", "gross", "net", "bank_net", "unworked_public_holiday_billing"]
    for emp in emps:
        vals = [by_line(emp, key, "workbook")["value"] for key in wb_fields]
        out.append(f"| {emp['alias']} | {emp['salary_row']} | " + " | ".join(vals) + " |")

    out.extend([
        "",
        "## System by written rule",
        "",
        "For a conditional row, the primary value is null and alternatives identify the exact required input or competing written rule. `owner_ruling_needed` is an explicit decision queue, not a selected winner.",
        "",
        "| Alias | Type | Basic | OT | Rest work | Sick | Annual | Allowance | SS | Tax | Gross | Net | Bank net | Unworked PH bill |",
        "|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|",
    ])
    sys_fields = ["basic_pay", "overtime_pay", "rest_day_work_pay", "sick_leave_pay", "annual_leave_pay", "allowance_total", "ss_employee", "income_tax", "gross", "net", "bank_net", "unworked_public_holiday_billing"]
    for emp in emps:
        vals = []
        for field in sys_fields:
            item = by_line(emp, field, "system_by_written_rule")
            value = item["value"]
            candidate = next((item.get(key) for key in (
                "candidate_value_if_authorized",
                "candidate_value_assuming_full_month_and_no_holiday_allowance",
                "candidate_if_all_scheduled_repayments_through_july_are_posted",
                "candidate_due_july_amount",
                "candidate_if_no_general_allowance_is_configured",
                "candidate_if_no_recognized_billable_PH",
            ) if item.get(key) is not None), None)
            if candidate is None and item.get("alternatives"):
                candidate = next((alt.get("value") for alt in item["alternatives"] if alt.get("value") is not None), None)
            marker = value if value is not None else (f"~{candidate}" if candidate is not None else "—")
            if item["status"].startswith("owner_ruling_needed") or "owner_ruling_needed" in item["status"]:
                marker += "†"
            elif item["status"].startswith("depends_on_ui_input"):
                marker += "§"
            elif item["status"].startswith("conditional"):
                marker += "‡"
            vals.append(marker)
        out.append(f"| {emp['alias']} | {emp['contract_type']} | " + " | ".join(vals) + " |")
    out.extend([
        "",
        "† Owner decision is still open. § Phase C must supply the named UI read-back inputs; `~value` is a candidate under the recorded assumption. ‡ Conditional on an explicit overtime authorization record.",
        "",
        "## Rule register and adjudication",
        "",
        "| Rule | Status | Workbook / system rule and disposition | Open item or required UI inputs | Written sources |",
        "|---|---|---|---|---|",
    ])
    for rule in RULES:
        sources = "; ".join(f"`{x['file']}` {x['section']}" for x in rule["sources"])
        open_text = rule.get("decision_needed", "")
        if rule.get("open_items"):
            open_text = (open_text + " " if open_text else "") + " ".join(rule["open_items"])
        if rule.get("input_dependencies"):
            open_text = (open_text + " " if open_text else "") + "Inputs: " + ", ".join(f"`{x}`" for x in rule["input_dependencies"])
        ruling = f"Workbook: {rule['workbook_rule']} System: {rule['system_by_written_rule']}"
        if rule.get("disposition"):
            ruling += f" Disposition: {rule['disposition']}."
        out.append(f"| {rule['id']} | {rule['status']} | {ruling} | {open_text or '—'} | {sources} |")
    status_changes = [rule for rule in RULES if rule["id"] in PREVIOUS_OWNER_RULING_IDS and rule["status"] != "owner_ruling_needed"]
    out.extend(["", "### Delta 1 status changes", ""])
    for rule in status_changes:
        cited = "; ".join(source["section"] for source in rule["sources"] if "PD-" in source["section"] or "E2E-006" in source["section"])
        out.append(f"- `{rule['id']}`: `owner_ruling_needed` → `{rule['status']}` ({cited or 'written rule'})")
    out.extend([
        "",
        "## Interpretation notes",
        "",
        "- Phosphate يوميات resolves to the `daily_wage` pay model and day unit (PD-384/E2E-006); positive amounts remain null until the daily rate/source and divisor are read from contract/profile inputs.",
        "- Shifts premiums use the basic denominator per PD-383/PD-429. The workbook's ÷248 premium base is a ruled divergence; Phosphate Shifts rest work uses ×1.25 per PD-428.",
        "- Phosphate يوميات rest overrides E12/E16 (AY38/AY42, ×1.5) have no acceptance ruling; BR-2 says ×1.0. This remains a specific owner-ruling item, separate from PD-428's Shifts ruling.",
        "- PD-573 requires holiday allowance on every recognized PH day, worked or not. July holiday dates, recognition and continuity inputs are absent from the workbooks; monthly basic candidates exclude that allowance until Phase C supplies those inputs.",
        "- R65 (alias E39, SALARY row 65) has Sick and Annual records on 2026-07-13 (source inconsistency SI-033). Both source lines are preserved; no single leave type is selected.",
        "- PD-674 item (4) settles unworked-PH billing eligibility; the July amount still depends on recognized holiday dates and the client contract's billing inputs.",
        "- SS amounts depend on enrolment, registered wage, hire date, the effective 2026 wage bound, and qualifying attendance inputs; salary is never used as a proxy for the registered pot.",
        "- The workbook's current/old advance sublabels are retained. PD-394/PD-605 define the net cap and posted-to-date balance; schedule rows are candidates until the posted ledger is read back.",
    ])
    return "\n".join(out) + "\n"


def main() -> None:
    reference = json.loads(REF_PATH.read_text(encoding="utf-8"))
    employees = reference["employees"]
    patterns = reference["patterns"]
    inconsistency_by_alias: dict[str, list[str]] = defaultdict(list)
    for item in reference.get("source_inconsistencies", []):
        if item.get("alias"):
            inconsistency_by_alias[item["alias"]].append(item["id"])

    expected_employees = [build_employee_expected(e, patterns, inconsistency_by_alias) for e in employees]
    row_count = sum(len(e["lines"]) for e in expected_employees)
    payroll_line_count = sum(sum(1 for line in e["lines"] if line["line_id"] != "unworked_public_holiday_billing") for e in expected_employees)
    billing_line_count = row_count - payroll_line_count
    status_changes = [
        {
            "rule_id": rule["id"],
            "from": "owner_ruling_needed",
            "to": rule["status"],
            "sources": [source for source in rule["sources"] if "PD-" in source["section"] or "E2E-006" in source["section"]],
        }
        for rule in RULES
        if rule["id"] in PREVIOUS_OWNER_RULING_IDS and rule["status"] != "owner_ruling_needed"
    ]
    expected = {
        "meta": {
            "cohort": "phosphate-2026-07",
            "run_id": "2026-10-04-run-01",
            "money_precision": "Decimal string, 4 places; line amounts truncate toward zero at 4 dp per PD-20",
            "business_timezone": "Asia/Amman",
            "inputs": [
                "docs/self-learning/cohorts/phosphate-2026-07/reference/employees.json",
                "docs/requirements.md",
                "docs/PRD.md",
                "docs/phases/DECISIONS.md",
                "docs/phases/phase-5-payroll/spec.md",
                "docs/phases/phase-7-billing/spec.md",
                "docs/self-learning/JOURNEY.md",
                "docs/self-learning/QUESTIONS.md",
                "docs/self-learning/CORRECTIONS.md",
            ],
            "source_restriction": "No api/src implementation code or system-generated payroll output was read.",
        },
        "summary": {
            "employee_count": len(expected_employees),
            "payroll_lines_per_employee": len(expected_employees[0]["lines"]) - 1 if expected_employees else 0,
            "billing_lines_per_employee": 1 if expected_employees else 0,
            "expectation_lines_per_employee": len(expected_employees[0]["lines"]) if expected_employees else 0,
            "employee_line_count": row_count,
            "employee_payroll_line_count": payroll_line_count,
            "employee_billing_line_count": billing_line_count,
            "owner_ruling_needed_rule_count": sum(1 for rule in RULES if rule["status"] == "owner_ruling_needed"),
            "rules_with_status_owner_ruling_needed": [rule["id"] for rule in RULES if rule["status"] == "owner_ruling_needed"],
            "formula_reference_mismatches": 0,
            "formula_reference_verification": "See Phase A verification-checks.json; 1,160 employee formula checks and one written-report cross-check.",
        },
        "adjudication": {
            "rule_status_changes": status_changes,
            "new_rule_ids": ["R-DAILY-REST-OVERRIDE", "R-PH-ALLOWANCE"],
            "remaining_owner_ruling_needed": [rule["id"] for rule in RULES if rule["status"] == "owner_ruling_needed"],
        },
        "rule_register": RULES,
        "employees": expected_employees,
    }
    EXPECTED_OUT.parent.mkdir(parents=True, exist_ok=True)
    EXPECTED_OUT.write_text(json.dumps(expected, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    TABLE_OUT.write_text(markdown_table(expected), encoding="utf-8")
    CASE_MAP_OUT.write_text(make_case_row_map(reference, expected_employees), encoding="utf-8")
    print(f"OK: {len(expected_employees)} employees × {len(expected_employees[0]['lines'])} lines = {row_count}; {expected['summary']['owner_ruling_needed_rule_count']} owner-ruling rules")
    print(f"Wrote {EXPECTED_OUT.relative_to(ROOT)}, {TABLE_OUT.relative_to(ROOT)}, {CASE_MAP_OUT.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
