---
type: case-matrix
cohort: "[[COHORT]]"
source: "[[inventory-summary]] (generated from inventory.yaml)"
distinct_cases: 26
absent_in_source: [public holiday work, site allowance sheet «البدلات» (disconnected, all zero)]
updated: 2026-10-01
---

# Case matrix — Phosphate July 2026

Every case below is backed by real rows (`R<row>` = SALARY row; detail in `inventory.yaml`).
Status: `not_started` → `practiced` (learner did it in the UI) → `verified` (result matched the oracle or the delta was explained).
Batch membership is in `batches/batch-<n>/members.yaml`. Pick the next batch from the `not_started` cases.

| ID | Case | Rows that show it (★ = in a batch) | Batch | Status |
|---|---|---|---|---|
| C01 | شفتات, fixed day crew (06–18) | ★44, ★46, 28, 29, 36, 41, 43, 52, 54, 62, 64 | 1 | not_started |
| C02 | شفتات, fixed night crew, shifts cross midnight (18–06) | ★65, 27, 33, 55, 57, 58 | 1 | not_started |
| C03 | Rotating crew pattern — day block then night block (A3/A4/B3/B4) | ★51, 35, 37, 45, 47, 49, 50, 60 | 1 | not_started |
| C04 | Two crews with different phase and required hours (A = 168 h, B = 204 h in July) | ★44 ★51 ★65 (B), ★46 (A) | 1 | not_started |
| C05 | Handover half-shift days (6 h: block start 12–18, block end 06–12) | ★44, ★46, ★51 + every A1/A3/A4/B1/B3/B4 row | 1 | not_started |
| C06 | Overtime on a rostered day | ★44, 30, 32, 35, 36, 40, 41, 43, 52, 54, 56, 59, 61, 62 | 1 | not_started |
| C07 | Extra/second shift on the same day (double shift) | ★44 (16, 18, 26 Jul), 32, 56 (heavy), 33, 35, 40, 43, 52, 54, 59, 61, 62 | 1 | not_started |
| C08 | Work on a rest day | ★44 (6, 7, 20, 21 Jul), 30, 36, 38, 41, 54, 58 | 1 | not_started |
| C09 | Shortfall: rostered hours not worked and not covered by leave (absent / left early) | ★46 (12, 26 Jul: 3 of 6 h), ★65 (14 Jul absent, 15 Jul 9 of 12), ★51, 27, 47, 49, 50, 62 | 1 | not_started |
| C10 | Annual leave, paid within balance | ★46 (5–6 Jul, 18 h), ★65, 29, 36, 40, 52, 61, 64 | 1 | not_started |
| C11 | Annual leave beyond the balance (taken 48 h, paid 16 h) | ★51 (1–4 Jul), 50 (12 h taken, 0 paid) | 1 | not_started |
| C12 | Sick leave | ★65 (12–13 Jul, 24 h), 29 (10–12 Jul, 36 h) | 1 | not_started |
| C13 | Personal allowance entered by hand (BB) | ★51 (50), 34, 37, 39, 45, 49, 58, 64, 66 (485) | 1 | not_started |
| C14 | Advance granted this month + instalment recovery | ★51 (1000 granted, 333.33 recovered), 47, 52 | 1 | not_started |
| C15 | Advance recovery from an older advance only | 66 (400) | — | not_started |
| C16 | Other deduction (BM) | ★46 (102) | 1 | not_started |
| C17 | Social security 7.5 % of salary at ≥ 8 attendance days | ★all batch-1 rows; 39 of 40 rows | 1 | not_started |
| C18 | Paid in cash, not bank | ★51, 30, 42, 66 | 1 | not_started |
| C19 | Fingerprint vs sheet disagreement on a day | ★51 (15 Jul: sheet 12 h, no punch), 30, 47 (punch, sheet 0), 64 | 1 | not_started |
| C20 | شهري (monthly) pay with Friday ratio | 30 (only one) | — | not_started |
| C21 | يوميات rows on fixed non-crew patterns (T 324 h, F 228 h, KK 264 h night) | 31 (F), 38 (T), 63 (KK) | — | not_started |
| C22 | Flat 8 h × 31 pattern (MM), no fingerprint at all | 34, 39 (شفتات), 48, 66 (يوميات) | — | not_started |
| C23 | Employee with zero hours all month, blank cells → no deductions, net 0 | 42 (also cash) | — | not_started |
| C24 | Zero hours but typed zeros → SS still deducted → negative net (−59.62) | 53 | — | not_started |
| C25 | One person's special pay formula (rest-day ×1.5 instead of ×1 for يوميات) | 38 (42 has the same formula, no effect) | — | not_started |
| C26 | Conflicting source records for one day (13 Jul in both Sick and Annual) | ★65 | 1 | not_started |

## Not present in the July files (do not invent)

- **Public-holiday work**: column AO is 0 for all 40 rows; July 2026 had no holiday in this sheet (verified report rule 1).
- **Site allowance sheet «البدلات»**: wired but empty (BA = 0 for all rows, verified report problem 2) — only personal allowances BB exist.

## Suggested next batches (smallest sets for the remaining cases)

- **Batch 2 — other pay systems**: R30 (C20 + C06 + C08 + C18 + C19), R38 (C21 T + C08 + C25), R66 (C22 + C13 + C15 + C18), R53 (C24). Needs owner rulings first: see Q-01, Q-02 in [[QUESTIONS]].
- **Batch 3 — remaining variants**: R42 (C23), R63 (C21 KK night), R31 (C21 F), R32 (C07 heavy double shifts, 92 h OT), R47 (C19 punch without sheet hours + C14).
