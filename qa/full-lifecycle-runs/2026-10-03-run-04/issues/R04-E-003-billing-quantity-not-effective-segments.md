# R04-E-003 — delta-3 billing quantity claim was an oracle error

- Class: **oracle error (owner ruling, 4 Oct 2026); not a product defect.**
- Status: **closed/corrected**. The delta-3 acceptance compared lines with raw effective-segment seconds; PD-673 R3 requires payable seconds after rounding → grace → approved adjustments.
- Correct expected result: packaged billing line quantities sum to `attendance_record.payable_seconds`, partitioned by the persisted day classification and R-28 billing roster split.
- R04C result: all 104 expected record/hour-class lines matched actual quantity seconds, rate-null state, and amount-null state; no missing, extra, duplicate or mismatched lines. Billed quantity totals 2,663,100 seconds, equal to packaged payable seconds. This is a quantity PASS; monetary pricing remains blocked separately by R04-E-004 and the fixture mismatch R04-H-004.

The historical delta-3 brief called 7 lines missing and 56 quantities mismatched because its independent oracle normalized back to raw segment seconds. That comparison is superseded. The owner correction was already appended to the run report and this issue; the R04C run re-tested it against the corrected payable-seconds oracle.

R04C employee payable totals: QA-E01 645,300 s (179.25 h); QA-E02 689,400 s (191.50 h); QA-E03 673,200 s (187.00 h); QA-E04 655,200 s (182.00 h). The total is 2,663,100 s / 739.75 h.

Evidence: `data/r04c-billing-oracle.md:1-20`; `data/r04c-billing-actual-comparison.md:1-23`; complete per-record, rate and amount fields in `data/r04c-billing-actual-comparison.json`; billing read-back from the guarded comparison script `scripts/r04c-billing-actual-compare.ts`.

No product code was changed for this finding.

## Delta 5 confirmation

R04D rewrote the independent oracle before reading the new run using payable seconds and the r04d QA synthetic A-4 rates. All 104 per-record/hour-class quantities still match. Rates, amounts and `price_list_item_id` values fail separately because the successor's inherited predecessor-owned list produces zero resolver candidates (R04-E-005). See `data/r04d-billing-oracle.md:1-21`, `data/r04d-billing-actual-comparison.md:1-24` and `data/r04d-billing-pricing-context.json:1-22,52-150`.
