# Case catalogue

Every business situation seen in any client workbook, listed ONCE (K-id). A client-month's run maps its
workbook rows to these K-ids and adds a new K-id only for a situation nobody has seen before.
Each client-month column holds that run's verdict for the situation:
`COV` covered · `PART` partial · `GAP` gap · `N-E` not exercised · `—` not present in that workbook ·
blank = not yet run. Add a column when a client-month starts.

The run's own case IDs (e.g. Phosphate `C06`) stay in its run folder; this file maps them to K-ids.

## Seeded from Phosphate July 2026 (run-01, REAL punches)

Phosphate verdicts are the original run-01 verdicts
([REPORT](2026-07/phosphate/runs/2026-10-04-run-01/REPORT.md) "Per-case verdicts"); several gaps behind
them were fixed afterwards (see [GAPS.md](GAPS.md)) and await the Run-02 rerun.

| K-id | Situation | Phosphate 2026-07 (case) | 
|---|---|---|
| K-001 | Shift pay, fixed day crew | COV (C01) |
| K-002 | Shift pay, fixed night crew, shifts cross midnight | COV (C02) |
| K-003 | Rotating crew: day block then night block | COV (C03) |
| K-004 | Crews with different phase and required monthly hours | COV (C04) |
| K-005 | Handover half-shift days (6 h at block start/end) | COV (C05) |
| K-006 | Overtime on a rostered day | PART (C06) |
| K-007 | Second shift on the same day (double shift) | PART (C07) |
| K-008 | Work on a rest day | GAP (C08) |
| K-009 | Shortfall: rostered hours not worked, not covered by leave | COV (C09) |
| K-010 | Annual leave within balance | PART (C10) |
| K-011 | Annual leave beyond balance (taken > paid) | PART (C11) |
| K-012 | Sick leave | PART (C12) |
| K-013 | Personal allowance entered by hand | COV (C13) |
| K-014 | Advance granted this month + instalment recovery | COV (C14) |
| K-015 | Recovery of an older advance only (opening balance) | GAP (C15) |
| K-016 | One-off other deduction | N-E (C16) |
| K-017 | Social security 7.5 % at ≥ 8 attendance days | COV (C17) |
| K-018 | Paid in cash, not bank | PART (C18) |
| K-019 | Fingerprint and sheet disagree on a day | COV (C19) |
| K-020 | Monthly (شهري) pay with Friday ratio | PART (C20) |
| K-021 | Daily (يوميات) pay on fixed non-crew patterns | PART (C21) |
| K-022 | Flat 8 h × every day pattern, no fingerprint at all | GAP (C22) |
| K-023 | Zero hours all month, blank cells → net 0 | COV (C23) |
| K-024 | Zero hours with typed zeros → SS still deducted → negative net | COV (C24) |
| K-025 | One person's special pay formula (rest day ×1.5 instead of ×1) | GAP (C25) |
| K-026 | Conflicting source records for one day (sick and annual) | PART (C26) |
| K-027 | SS threshold counts typed zeros and stops at day 30 (workbook quirk) | N-E (C27, workbook-only) |
| K-028 | Remaining-advance balance includes future instalments (workbook quirk) | N-E (C28, workbook-only) |

## Device-behaviour situations (need REAL punches)

Only exercisable with a real device export. Phosphate July is the only one; SYNTHETIC runs mark these N-E.

| K-id | Situation | Phosphate 2026-07 |
|---|---|---|
| K-101 | Missing IN or OUT punch (orphan / unpaired) | COV (run-01 T-6/T-7) |
| K-102 | Reversed In/Out state on a pair | COV (run-01 E04/E39 corrections) |
| K-103 | Unknown badge, mapped after import | COV (run-01 E-4; PD-723 since) |
| K-104 | One badge read by two devices/readers | COV (fix-retest S3) |
| K-105 | Span over 20 hours | COV (run-01 delta-6) |
| K-106 | Clock times between quarter-hours (rounding) | COV (PD-697 exact seconds) |

## Known but not yet seen in any workbook

| K-id | Situation | Note |
|---|---|---|
| K-201 | Work on a public holiday | Phosphate July had none (column AO all 0). AMCO has `OT Holiday` rows — check whether that is the same thing. |
| K-202 | Site allowance from the allowances sheet (`البدلات`) | Phosphate's sheet is wired but all zero. Tadamon also has `البدلات` and `SITE`. |
