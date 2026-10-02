# QP1-095 — PH/rest split reduces June P-4 total by JOD 0.0001

**Severity:** — · **Class:** — · **Status:** WITHDRAWN (orchestrator review, 30 Sep) · **Build:** `aca13d96` · **Actor:** U-104 · **Case:** A1 (DERIVED)

## Expected and observed

The 17→18 Jun QP1-E01 day has 47,700 payable seconds. PD-621 correctly separates them into 23,760 rest and 23,940 PH seconds. Both use the same ×1.5 multiplier in this configuration, so the owner-provided oracle and QP-1's pre-split result expect the June earnings total to remain **JOD 90.2656**. P-4 displayed **JOD 90.2655**: rest JOD 44.9624 plus PH JOD 45.3031. The sum of the SQL `exact_amount` values is JOD 90.265625, which would display as JOD 90.2656 at four decimals. The split introduced a one-unit difference at the fourth decimal through line-level truncation/aggregation. No difference in the hour buckets was observed.

The P-2 audit run ended `محجوب` due to 18 seeded non-cohort blockers; the E01 calculated P-4 slip was still available. The issue is small but affects the requested money-parity check and can accumulate across split lines or days.

## Evidence

- `../fix-retest-2/data/A1-decision-pay.json` — decision, P-2 status, P-4 lines and exact/posted SQL amounts.
- `../fix-retest-2/sql/1790748386676-rt2-a1-pay-lines.txt` — independent pay-line read-back.
- `../fix-retest-2/screenshots/a1-p4-june-e01.png` — displayed line amounts and earnings total.

## Orchestrator ruling — withdrawn, not a defect

PRD-INV-6: «a `payslip_line` truncates to its `NUMERIC(18,4)` scale» — every line, at the line. PD-621 correctly turns one rest line (47,700 s → 90.2656) into two lines (rest 23,760 s → 44.9624, PH 23,940 s → 45.3031), and each truncates on its own, so the sum can be up to 0.0001 × (lines − 1) below the pre-split single line. The expectation "total stays 90.2656" came from the orchestrator's R2 brief and ignored INV-6's per-line point; the product is right. The bucket split and the choice item, not money parity, are the proof for QP1-091.
