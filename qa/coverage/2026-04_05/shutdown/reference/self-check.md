# Shutdown reference self-check

Source rows: 456; ghosts: 4; active rows: 452; distinct persons after six twin merges: 446.
The corpus phrase “452 workers” counts non-ghost salary row slots; person-level expected values merge the six documented one-person twin pairs.

## Formula recomputation

All (Salary): 18880/18880 checked core formula cells pass.
DATA: 1818/1818 AN/AO formula cells pass.
Advance aggregate: 310/310 SUMIF formula cells pass.
Formula mismatches recorded: 0.

## Cross-sheet checks

All (Salary) / DATA day mismatch cells: 0; manual rate cells: 17, with 11 different from lookup.
Salary rows matched to the start memo: 338; salary rows without memo: 118.
Grid boundary check: first worked day equals memo start for 265 people; follows it for 57; precedes it for 9; last worked day is before cycle end for 426 people.
The before-start set is SI-517; last-work-before-cycle-end is not treated as an absence because no source roster or contract-end date is supplied.
Vouchers: 517 / 19280 JOD; aggregate rows: 332 / 19280 JOD; manual AR: 25750 JOD.
Voucher rows assigned to a person via exact/audited-name matching: 271 people / 16820 JOD; unmatched: 77 rows / 2460 JOD; ambiguous: 0 rows / 0 JOD.
الدوام nonempty cells in its scanned grid: 1; no reusable roster is sourced.

## Corpus exception ledger

All 503 exception entries from tools/corpus/units/05-shutdown.py are preserved with SI-001…SI-503 in self-check.json.
Additional contradictions have IDs SI-504…SI-541; SI-519 onward records selected per-person AR/voucher/aggregate comparisons.
| SI-519 | person_AR_voucher_aggregate_disagreement | Person AR 60 JOD; voucher total 40 JOD; aggregate total 40 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-520 | person_AR_voucher_aggregate_disagreement | Person AR 100 JOD; voucher total 50 JOD; aggregate total 50 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-521 | person_AR_voucher_aggregate_disagreement | Person AR 40 JOD; voucher total 20 JOD; aggregate total 20 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-522 | person_AR_voucher_aggregate_disagreement | Person AR 400 JOD; voucher total 150 JOD; aggregate total 150 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-523 | person_AR_voucher_aggregate_disagreement | Person AR 100 JOD; voucher total 50 JOD; aggregate total 50 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-524 | person_AR_voucher_aggregate_disagreement | Person AR 100 JOD; voucher total 50 JOD; aggregate total 50 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-525 | person_AR_voucher_aggregate_disagreement | Person AR 100 JOD; voucher total 0 JOD; aggregate total 0 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-526 | person_AR_voucher_aggregate_disagreement | Person AR 100 JOD; voucher total 50 JOD; aggregate total 50 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-527 | person_AR_voucher_aggregate_disagreement | Person AR 200 JOD; voucher total 150 JOD; aggregate total 150 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-528 | person_AR_voucher_aggregate_disagreement | Person AR 210 JOD; voucher total 160 JOD; aggregate total 160 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-529 | person_AR_voucher_aggregate_disagreement | Person AR 200 JOD; voucher total 150 JOD; aggregate total 150 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-530 | person_AR_voucher_aggregate_disagreement | Person AR 100 JOD; voucher total 50 JOD; aggregate total 50 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-531 | person_AR_voucher_aggregate_disagreement | Person AR 150 JOD; voucher total 100 JOD; aggregate total 100 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-532 | person_AR_voucher_aggregate_disagreement | Person AR 200 JOD; voucher total 150 JOD; aggregate total 150 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-533 | person_AR_voucher_aggregate_disagreement | Person AR 50 JOD; voucher total 0 JOD; aggregate total 0 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-534 | person_AR_voucher_aggregate_disagreement | Person AR 90 JOD; voucher total 20 JOD; aggregate total 0 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-535 | person_AR_voucher_aggregate_disagreement | Person AR 120 JOD; voucher total 100 JOD; aggregate total 100 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-536 | person_AR_voucher_aggregate_disagreement | Person AR 210 JOD; voucher total 160 JOD; aggregate total 160 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-537 | person_AR_voucher_aggregate_disagreement | Person AR 40 JOD; voucher total 0 JOD; aggregate total 0 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-538 | person_AR_voucher_aggregate_disagreement | Person AR 100 JOD; voucher total 50 JOD; aggregate total 50 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-539 | person_AR_voucher_aggregate_disagreement | Person AR 60 JOD; voucher total 40 JOD; aggregate total 40 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-540 | undated_twin_rate_change | Twin rows have 17 and 35 JOD/day but no memo date; TWIN-ROW sets 2026-04-28 from the later row's first positive day. |
| SI-541 | twin_same_rate_split | Rows 272 and 456 both have 17 JOD/day and no memo rate date; they are one contract row split, not a numeric rate change. |
| SI-519 | person_AR_voucher_aggregate_disagreement | Person AR 60 JOD; voucher total 40 JOD; aggregate total 40 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-520 | person_AR_voucher_aggregate_disagreement | Person AR 100 JOD; voucher total 50 JOD; aggregate total 50 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-521 | person_AR_voucher_aggregate_disagreement | Person AR 40 JOD; voucher total 20 JOD; aggregate total 20 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-522 | person_AR_voucher_aggregate_disagreement | Person AR 400 JOD; voucher total 150 JOD; aggregate total 150 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-523 | person_AR_voucher_aggregate_disagreement | Person AR 100 JOD; voucher total 50 JOD; aggregate total 50 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-524 | person_AR_voucher_aggregate_disagreement | Person AR 100 JOD; voucher total 50 JOD; aggregate total 50 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-525 | person_AR_voucher_aggregate_disagreement | Person AR 100 JOD; voucher total 0 JOD; aggregate total 0 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-526 | person_AR_voucher_aggregate_disagreement | Person AR 100 JOD; voucher total 50 JOD; aggregate total 50 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-527 | person_AR_voucher_aggregate_disagreement | Person AR 200 JOD; voucher total 150 JOD; aggregate total 150 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-528 | person_AR_voucher_aggregate_disagreement | Person AR 210 JOD; voucher total 160 JOD; aggregate total 160 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-529 | person_AR_voucher_aggregate_disagreement | Person AR 200 JOD; voucher total 150 JOD; aggregate total 150 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-530 | person_AR_voucher_aggregate_disagreement | Person AR 100 JOD; voucher total 50 JOD; aggregate total 50 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-531 | person_AR_voucher_aggregate_disagreement | Person AR 150 JOD; voucher total 100 JOD; aggregate total 100 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-532 | person_AR_voucher_aggregate_disagreement | Person AR 200 JOD; voucher total 150 JOD; aggregate total 150 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-533 | person_AR_voucher_aggregate_disagreement | Person AR 50 JOD; voucher total 0 JOD; aggregate total 0 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-534 | person_AR_voucher_aggregate_disagreement | Person AR 90 JOD; voucher total 20 JOD; aggregate total 0 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-535 | person_AR_voucher_aggregate_disagreement | Person AR 120 JOD; voucher total 100 JOD; aggregate total 100 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-536 | person_AR_voucher_aggregate_disagreement | Person AR 210 JOD; voucher total 160 JOD; aggregate total 160 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-537 | person_AR_voucher_aggregate_disagreement | Person AR 40 JOD; voucher total 0 JOD; aggregate total 0 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-538 | person_AR_voucher_aggregate_disagreement | Person AR 100 JOD; voucher total 50 JOD; aggregate total 50 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-539 | person_AR_voucher_aggregate_disagreement | Person AR 60 JOD; voucher total 40 JOD; aggregate total 40 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-540 | undated_twin_rate_change | Twin rows have 17 and 35 JOD/day but no memo date; TWIN-ROW sets 2026-04-28 from the later row's first positive day. |
| SI-541 | twin_same_rate_split | Rows 272 and 456 both have 17 JOD/day and no memo rate date; they are one contract row split, not a numeric rate change. |
| SI-519 | person_AR_voucher_aggregate_disagreement | Person AR 60 JOD; voucher total 40 JOD; aggregate total 40 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-520 | person_AR_voucher_aggregate_disagreement | Person AR 100 JOD; voucher total 50 JOD; aggregate total 50 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-521 | person_AR_voucher_aggregate_disagreement | Person AR 40 JOD; voucher total 20 JOD; aggregate total 20 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-522 | person_AR_voucher_aggregate_disagreement | Person AR 400 JOD; voucher total 150 JOD; aggregate total 150 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-523 | person_AR_voucher_aggregate_disagreement | Person AR 100 JOD; voucher total 50 JOD; aggregate total 50 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-524 | person_AR_voucher_aggregate_disagreement | Person AR 100 JOD; voucher total 50 JOD; aggregate total 50 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-525 | person_AR_voucher_aggregate_disagreement | Person AR 100 JOD; voucher total 0 JOD; aggregate total 0 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-526 | person_AR_voucher_aggregate_disagreement | Person AR 100 JOD; voucher total 50 JOD; aggregate total 50 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-527 | person_AR_voucher_aggregate_disagreement | Person AR 200 JOD; voucher total 150 JOD; aggregate total 150 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-528 | person_AR_voucher_aggregate_disagreement | Person AR 210 JOD; voucher total 160 JOD; aggregate total 160 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-529 | person_AR_voucher_aggregate_disagreement | Person AR 200 JOD; voucher total 150 JOD; aggregate total 150 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-530 | person_AR_voucher_aggregate_disagreement | Person AR 100 JOD; voucher total 50 JOD; aggregate total 50 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-531 | person_AR_voucher_aggregate_disagreement | Person AR 150 JOD; voucher total 100 JOD; aggregate total 100 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-532 | person_AR_voucher_aggregate_disagreement | Person AR 200 JOD; voucher total 150 JOD; aggregate total 150 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-533 | person_AR_voucher_aggregate_disagreement | Person AR 50 JOD; voucher total 0 JOD; aggregate total 0 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-534 | person_AR_voucher_aggregate_disagreement | Person AR 90 JOD; voucher total 20 JOD; aggregate total 0 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-535 | person_AR_voucher_aggregate_disagreement | Person AR 120 JOD; voucher total 100 JOD; aggregate total 100 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-536 | person_AR_voucher_aggregate_disagreement | Person AR 210 JOD; voucher total 160 JOD; aggregate total 160 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-537 | person_AR_voucher_aggregate_disagreement | Person AR 40 JOD; voucher total 0 JOD; aggregate total 0 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-538 | person_AR_voucher_aggregate_disagreement | Person AR 100 JOD; voucher total 50 JOD; aggregate total 50 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-539 | person_AR_voucher_aggregate_disagreement | Person AR 60 JOD; voucher total 40 JOD; aggregate total 40 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-540 | undated_twin_rate_change | Twin rows have 17 and 35 JOD/day but no memo date; TWIN-ROW sets 2026-04-28 from the later row's first positive day. |
| SI-541 | twin_same_rate_split | Rows 272 and 456 both have 17 JOD/day and no memo rate date; they are one contract row split, not a numeric rate change. |
| SI-519 | person_AR_voucher_aggregate_disagreement | Person AR 60 JOD; voucher total 40 JOD; aggregate total 40 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-520 | person_AR_voucher_aggregate_disagreement | Person AR 100 JOD; voucher total 50 JOD; aggregate total 50 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-521 | person_AR_voucher_aggregate_disagreement | Person AR 40 JOD; voucher total 20 JOD; aggregate total 20 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-522 | person_AR_voucher_aggregate_disagreement | Person AR 400 JOD; voucher total 150 JOD; aggregate total 150 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-523 | person_AR_voucher_aggregate_disagreement | Person AR 100 JOD; voucher total 50 JOD; aggregate total 50 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-524 | person_AR_voucher_aggregate_disagreement | Person AR 100 JOD; voucher total 50 JOD; aggregate total 50 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-525 | person_AR_voucher_aggregate_disagreement | Person AR 100 JOD; voucher total 0 JOD; aggregate total 0 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-526 | person_AR_voucher_aggregate_disagreement | Person AR 100 JOD; voucher total 50 JOD; aggregate total 50 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-527 | person_AR_voucher_aggregate_disagreement | Person AR 200 JOD; voucher total 150 JOD; aggregate total 150 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-528 | person_AR_voucher_aggregate_disagreement | Person AR 210 JOD; voucher total 160 JOD; aggregate total 160 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-529 | person_AR_voucher_aggregate_disagreement | Person AR 200 JOD; voucher total 150 JOD; aggregate total 150 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-530 | person_AR_voucher_aggregate_disagreement | Person AR 100 JOD; voucher total 50 JOD; aggregate total 50 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-531 | person_AR_voucher_aggregate_disagreement | Person AR 150 JOD; voucher total 100 JOD; aggregate total 100 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-532 | person_AR_voucher_aggregate_disagreement | Person AR 200 JOD; voucher total 150 JOD; aggregate total 150 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-533 | person_AR_voucher_aggregate_disagreement | Person AR 50 JOD; voucher total 0 JOD; aggregate total 0 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-534 | person_AR_voucher_aggregate_disagreement | Person AR 90 JOD; voucher total 20 JOD; aggregate total 0 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-535 | person_AR_voucher_aggregate_disagreement | Person AR 120 JOD; voucher total 100 JOD; aggregate total 100 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-536 | person_AR_voucher_aggregate_disagreement | Person AR 210 JOD; voucher total 160 JOD; aggregate total 160 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-537 | person_AR_voucher_aggregate_disagreement | Person AR 40 JOD; voucher total 0 JOD; aggregate total 0 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-538 | person_AR_voucher_aggregate_disagreement | Person AR 100 JOD; voucher total 50 JOD; aggregate total 50 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-539 | person_AR_voucher_aggregate_disagreement | Person AR 60 JOD; voucher total 40 JOD; aggregate total 40 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-540 | undated_twin_rate_change | Twin rows have 17 and 35 JOD/day but no memo date; TWIN-ROW sets 2026-04-28 from the later row's first positive day. |
| SI-541 | twin_same_rate_split | Rows 272 and 456 both have 17 JOD/day and no memo rate date; they are one contract row split, not a numeric rate change. |
| SI-519 | person_AR_voucher_aggregate_disagreement | Person AR 60 JOD; voucher total 40 JOD; aggregate total 40 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-520 | person_AR_voucher_aggregate_disagreement | Person AR 100 JOD; voucher total 50 JOD; aggregate total 50 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-521 | person_AR_voucher_aggregate_disagreement | Person AR 40 JOD; voucher total 20 JOD; aggregate total 20 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-522 | person_AR_voucher_aggregate_disagreement | Person AR 400 JOD; voucher total 150 JOD; aggregate total 150 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-523 | person_AR_voucher_aggregate_disagreement | Person AR 100 JOD; voucher total 50 JOD; aggregate total 50 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-524 | person_AR_voucher_aggregate_disagreement | Person AR 100 JOD; voucher total 50 JOD; aggregate total 50 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-525 | person_AR_voucher_aggregate_disagreement | Person AR 100 JOD; voucher total 0 JOD; aggregate total 0 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-526 | person_AR_voucher_aggregate_disagreement | Person AR 100 JOD; voucher total 50 JOD; aggregate total 50 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-527 | person_AR_voucher_aggregate_disagreement | Person AR 200 JOD; voucher total 150 JOD; aggregate total 150 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-528 | person_AR_voucher_aggregate_disagreement | Person AR 210 JOD; voucher total 160 JOD; aggregate total 160 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-529 | person_AR_voucher_aggregate_disagreement | Person AR 200 JOD; voucher total 150 JOD; aggregate total 150 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-530 | person_AR_voucher_aggregate_disagreement | Person AR 100 JOD; voucher total 50 JOD; aggregate total 50 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-531 | person_AR_voucher_aggregate_disagreement | Person AR 150 JOD; voucher total 100 JOD; aggregate total 100 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-532 | person_AR_voucher_aggregate_disagreement | Person AR 200 JOD; voucher total 150 JOD; aggregate total 150 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-533 | person_AR_voucher_aggregate_disagreement | Person AR 50 JOD; voucher total 0 JOD; aggregate total 0 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-534 | person_AR_voucher_aggregate_disagreement | Person AR 90 JOD; voucher total 20 JOD; aggregate total 0 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-535 | person_AR_voucher_aggregate_disagreement | Person AR 120 JOD; voucher total 100 JOD; aggregate total 100 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-536 | person_AR_voucher_aggregate_disagreement | Person AR 210 JOD; voucher total 160 JOD; aggregate total 160 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-537 | person_AR_voucher_aggregate_disagreement | Person AR 40 JOD; voucher total 0 JOD; aggregate total 0 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-538 | person_AR_voucher_aggregate_disagreement | Person AR 100 JOD; voucher total 50 JOD; aggregate total 50 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-539 | person_AR_voucher_aggregate_disagreement | Person AR 60 JOD; voucher total 40 JOD; aggregate total 40 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-540 | undated_twin_rate_change | Twin rows have 17 and 35 JOD/day but no memo date; TWIN-ROW sets 2026-04-28 from the later row's first positive day. |
| SI-541 | twin_same_rate_split | Rows 272 and 456 both have 17 JOD/day and no memo rate date; they are one contract row split, not a numeric rate change. |
| SI-519 | person_AR_voucher_aggregate_disagreement | Person AR 60 JOD; voucher total 40 JOD; aggregate total 40 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-520 | person_AR_voucher_aggregate_disagreement | Person AR 100 JOD; voucher total 50 JOD; aggregate total 50 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-521 | person_AR_voucher_aggregate_disagreement | Person AR 40 JOD; voucher total 20 JOD; aggregate total 20 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-522 | person_AR_voucher_aggregate_disagreement | Person AR 400 JOD; voucher total 150 JOD; aggregate total 150 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-523 | person_AR_voucher_aggregate_disagreement | Person AR 100 JOD; voucher total 50 JOD; aggregate total 50 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-524 | person_AR_voucher_aggregate_disagreement | Person AR 100 JOD; voucher total 50 JOD; aggregate total 50 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-525 | person_AR_voucher_aggregate_disagreement | Person AR 100 JOD; voucher total 0 JOD; aggregate total 0 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-526 | person_AR_voucher_aggregate_disagreement | Person AR 100 JOD; voucher total 50 JOD; aggregate total 50 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-527 | person_AR_voucher_aggregate_disagreement | Person AR 200 JOD; voucher total 150 JOD; aggregate total 150 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-528 | person_AR_voucher_aggregate_disagreement | Person AR 210 JOD; voucher total 160 JOD; aggregate total 160 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-529 | person_AR_voucher_aggregate_disagreement | Person AR 200 JOD; voucher total 150 JOD; aggregate total 150 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-530 | person_AR_voucher_aggregate_disagreement | Person AR 100 JOD; voucher total 50 JOD; aggregate total 50 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-531 | person_AR_voucher_aggregate_disagreement | Person AR 150 JOD; voucher total 100 JOD; aggregate total 100 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-532 | person_AR_voucher_aggregate_disagreement | Person AR 200 JOD; voucher total 150 JOD; aggregate total 150 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-533 | person_AR_voucher_aggregate_disagreement | Person AR 50 JOD; voucher total 0 JOD; aggregate total 0 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-534 | person_AR_voucher_aggregate_disagreement | Person AR 90 JOD; voucher total 20 JOD; aggregate total 0 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-535 | person_AR_voucher_aggregate_disagreement | Person AR 120 JOD; voucher total 100 JOD; aggregate total 100 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-536 | person_AR_voucher_aggregate_disagreement | Person AR 210 JOD; voucher total 160 JOD; aggregate total 160 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-537 | person_AR_voucher_aggregate_disagreement | Person AR 40 JOD; voucher total 0 JOD; aggregate total 0 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-538 | person_AR_voucher_aggregate_disagreement | Person AR 100 JOD; voucher total 50 JOD; aggregate total 50 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-539 | person_AR_voucher_aggregate_disagreement | Person AR 60 JOD; voucher total 40 JOD; aggregate total 40 JOD. ADV-AR uses AR; retain the other sheets as evidence. |
| SI-540 | undated_twin_rate_change | Twin rows have 17 and 35 JOD/day but no memo date; TWIN-ROW sets 2026-04-28 from the later row's first positive day. |
| SI-541 | twin_same_rate_split | Rows 272 and 456 both have 17 JOD/day and no memo rate date; they are one contract row split, not a numeric rate change. |

## Cohort totals

Hours: 74850.5; recomputed gross: 191859.20833333333927 JOD; advances withheld: 25750 JOD; manual deductions: 505 JOD; net: 165604.20833333333913 JOD.
BR-9a/9b exact shutdown-grid count: cohort April=5, May=22; subset April=2, May=2. Cross-site aggregation inputs and enrollment are absent (OR-SHUT-SS).

## Additional source inconsistencies

| SI | Kind | Detail |
|---|---|---|
| SI-504 | row_count_vs_distinct_people | 456 source slots less 4 ghosts leaves 452 active rows; six one-person twin pairs yield 446 distinct people. |
| SI-505 | advances_ledger_vs_AR | Cohort vouchers/aggregate 19,280 JOD vs AR 25,750 JOD, gap 6,470; selected-person details follow. |
| SI-506 | price_layers | DATA AO and AZ price the same source hours differently; AO is the formula-priced payroll layer. |
| SI-507 | data_formula_tail | 23 rows / 1,319 h exist past DATA AN/AO formula range. |
| SI-508 | hidden_filter_subtotal | 185 DATA rows are hidden from subtotal; displayed subtotal is short by 42,368.42 JOD. |
| SI-509 | AP_subtotal_range | AP458 ends at row453, excluding rows454–457 gross 581.08; AU458 includes through row457. |
| SI-510 | multiple_data_rows_same_day | 26 person-day cells aggregate multiple DATA lines: 275.5 h above the largest individual line. |
| SI-511 | manual_grid_rows | Row14 is a unique DATA token-order match (184 h); row457 has no DATA row and its typed grid supplies 205 h. |
| SI-512 | missing_start_memos | 118 salary row slots have no matching start memo. |
| SI-513 | twin_rate_effective_day | Two memo-dated twin changes are paid at the old rate on the stated effective day (20 JOD each). |
| SI-514 | manual_penalties_without_reason | Manual AS deductions total 505 JOD with no reason/linked ledger. |
| SI-515 | department_package_mapping | 16 DATA section labels resemble package/project labels but payroll close is per department; no mapping is provided. |
| SI-516 | manual_paid_rate_vs_lookup | 11 hand-written All (Salary)!D values differ from the DATA lookup; the literal paid cell is retained as the input rate. |
| SI-517 | worked_before_memo_start | 9 people have a positive grid day before the matched memo contract-start date. |
| SI-518 | worked_without_paid_day_rate | Four positive-hour people have blank paid D; three selected fallbacks use memo/DATA, S362 has no price or blank-job median. |
