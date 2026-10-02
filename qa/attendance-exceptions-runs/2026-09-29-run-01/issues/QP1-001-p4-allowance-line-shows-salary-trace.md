# QP1-001 — P-4 personal allowance line shows the salary formula trace

**Related retest:** E2E-R02-021 (allowance calculation behavior passes; this is a separate P-4 explanation defect)  
**Severity:** P2 — the paid allowance values are correct, but the payroll explanation attached to them is materially misleading.  
**Status:** Open  
**Build / data:** `e4e84ab0`, August 2026, clone `tajwal_qa_amend_rt01`  
**Role:** U-104 (`payroll_accountant`)

## Reproduction

1. Open P-4 for the completed CEM-D02 August payment version.
2. Select C7's predecessor payslip and open the “لماذا هذا الرقم؟” trace attached to its personal allowance line.
3. Repeat on C1's primary payslip for either of its personal allowance lines.

## Expected

For a personal/flat allowance, the trace should explain the PD-594 calendar-day share and the four-decimal truncation. For example, C7's predecessor allowance is `30 × 15/31 = 14.5161`.

## Observed

The P-4 allowance line itself is correct (`14.5161`), but its attached trace contains the salary pay-model inputs and formula, such as `357.76 ÷ (8 × 31) × (87.5 + 13.538… + 0)`. C1's `14.5161` and `20.6451` allowance lines likewise show the salary/basic-hours formula instead of their `30 × 15/31` and `40 × 16/31` shares.

The amounts were independently calculated and match the expected prorations. This issue concerns the explanation displayed for the allowance line, not the P-2 amount or settlement.

## Impact

Payroll reviewers cannot use the allowance line's “why” trace to explain the allowance amount; the displayed salary calculation describes a different line. This reduces auditability but does not block the tested payment amounts.

## Evidence

- Sanitized structured P-4 data: `../data/AR164-P4-allowance-results-ui.json`.
- C7 predecessor screenshot and Playwright trace: `../screenshots/AR165-1790691133975-2-ar165-p-4-read-c7-s-predecessor-slip-allowance-line-s-and-trace--after.png`, `../traces/AR165-1790691133975-2-ar165-p-4-read-c7-s-predecessor-slip-allowance-line-s-and-trace-.zip`.
- C1 allowance lines screenshot and Playwright trace: `../screenshots/AR168-1790691137295-5-ar168-p-4-read-c1-s-successor-slip-allowance-line-s-and-trace-s-after.png`, `../traces/AR168-1790691137295-5-ar168-p-4-read-c1-s-successor-slip-allowance-line-s-and-trace-s.zip`.

**Blocks other tests:** No.  
**Product changes made:** None.

## Resolution — QP-1 fix programme, 30 Sep 2026

**FIXED — verified through the UI.** Root cause: allowance lines reused the salary line's trace. Fix `e03679a3` (BD-B10): an allowance line carries its own `allowance_share` trace. Retest RT-001 on `702aea5b` (U-104): a fresh August CEM-D02 run (stored traces predated the fix); C7 30×15/31 = 14.5161 and C1 14.5161 / 40×16/31 = 20.6451 traces explain the calendar-day share + INV-6 truncation, no salary formula; amounts unchanged.
