# SHUT-UI delta 3 — final report

## Result

The run finished the free-date cycle from the accepted stage-2 snapshot. The final audit sequence priced April and May; a frozen P-2 payment version was created; P-12 settled all 41 selected people. The 41-person subset represents 9.19% of the 446-person cohort, 10.2878% of expected hours, and 12.9485% of expected gross in REF. With the labelled G-86 workaround, settlement net is JOD 21,433.76, exactly REF; gross is JOD 25,032.4992 versus JOD 25,032.5000 from four-decimal slip lines; attendance matches all 5,740/5,740 class cells. Without the workaround, the six twin-rate persons lose every hour after their rate-change date from the cycle computation.

The final verdict basis is audit sequence 3, the frozen payment version, P-12 settlements, and the final attendance readback. Stage-2 evidence remains in place and is summarized below.

## Verdicts by case-map row

Verdicts are recounted against the 20 rows in reference/cases.md. K-101…K-106 remain one N-E row; K-105 also has its separately listed N-E hold row.

| Case | Verdict | Class | Result and evidence |
|---|---|---|---|
| K-070 proposed — one free-date cycle across months and one settlement | GAP | product | P-2 sequence 3 and P-12 correctly include both halves after a labelled API workaround, but the normal P-9 UI cannot select the six dated-rate successor contracts. Verified G-86. [Successor participation](data/stage3-p9-successor-participation.json), [final payslips](system/payslips.json), [settlements](system/settlements.json), [finding](findings.md) |
| K-071 proposed — flat_cycle, 12 h day, all hours at day rate ÷ 12 | COV | input | Resolved parameters show flat_cycle, nominal/standard day 12 h and premium multiplier 1.0. All 31 OT dates are classified authorized and paid on basic lines without premium lines. [Rules](system/org.json), [attendance](system/attendance.json), [comparison](compare/comparison.md) |
| K-072 proposed — hand-entered rate overrides DATA lookup | COV | input | The four case aliases use the contract-table rate; final basic amounts match the written-rule comparator within JOD 0.005. [Contracts](system/world.json), [payslip comparison](compare/payslips/comparison.md) |
| K-073 proposed — per-person AR and cycle recovery | COV | input | Thirty P-6 advances totaling JOD 3,540 were recovered in full through the frozen cycle and settlements after recompute; G-49 is re-verified. [Advance readback](system/payslips.json), [settlements](system/settlements.json) |
| N-E / K-047 twin-rate variant | N-E | source_inconsistency | The six dated rate changes were entered as instructed; workbook effective-day conflicts remain an owner/source decision. G-86 separately records the successor-participation UI gap. [Twin input](data/stage1b-twin-readback.json), [REF oracle](calc/expected.json) |
| N-E / BR-18 bridge rows S113, S273, S292 | N-E | owner_ruling_needed | No target monthly payroll exists in this world, so the P-13 transfer into a target slip was not exercised. P-12 nevertheless settled positive cash payables without transfer or hold; G-89 is a product issue to confirm with the owner under BR-18's “impossible by construction” rule. [Bridge readback](data/stage3-final-readback.json), [settlements](system/settlements.json), [finding](findings.md) |
| K-006 — overtime classification above nominal day | COV | input | Department-period authorization covered all 31 expected person-dates / 136.5 h; final classification has zero unauthorized OT and the flat-cycle pay has no premium line. Grant counters themselves read 0 consumed seconds; see the explicit observation below. [A-17 result](data/stage3-a17-disjoint-period-authorizations.json), [attendance](system/attendance.json) |
| K-009/K-033 — short stints and zero-day shortfalls | COV | input | The REF zero-hour days remain unpaid; four period roster_mismatch aggregates were read, classified as matching input, and acknowledged. No person-date shortfall item was exposed. All 35 attendance sheets are complete. [Queue decisions](data/stage3-t7-resolution-results.json), [sheets](data/stage3-sheet-approvals.json), [hours](compare/hours/comparison.md) |
| K-014 — cycle advance and one-time recovery | COV | input | All 30 May installments, JOD 3,540 total, are recovered once on the final cycle; G-49 recheck passed and no duplicate recovery remains. [Payslips](system/payslips.json), [settlements](system/settlements.json) |
| K-016 — manual AS through P-7 | COV | input | Six P-7 deductions totaling JOD 35 carried to sequence 3 and are present in the 41 final settlements. The actual business reason/evidence remains OR-SHUT-AS. [P-7 readback](data/stage2-shut0405-p7-lines.json), [final payslips](system/payslips.json), [settlements](system/settlements.json) |
| K-017/K-039 — SS position with blank enrollment input | COV | owner_ruling_needed | SS-NONE was applied: no subscription or SS deduction for the 41 people; P-8 bounds are configured. Statutory enrollment remains OR-SHUT-SS. [World](system/world.json), [organization](system/org.json) |
| K-018 — cash payout channel | COV | input | The five BA نقدي aliases have cash settlement routing. The 33 BA علاونة exchange-house channels were not entered on E-2 and remain N-E input; P-9 `direct` is cycle routing, not the E-2 payment channel. [REF setup](../../reference/setup-inputs.md), [route readback](data/stage3-routing-comparison.json), [settlements](system/settlements.json) |
| K-032/K-033 — contract start and boundary cases | COV | input | Contract/hire dates and assignment spans follow the REF table; all 1,435 subset person-days match the written-rule class comparison. [World](system/world.json), [attendance](system/attendance.json), [hours comparison](compare/hours/comparison.md) |
| K-035 — normalized job title | COV | input | All 41 contracts have the normalized REF job title, including the documented S292 placeholder. [World](system/world.json) |
| K-047 — personal daily rate at ×1 through a free-date cycle | GAP | product | Basic quantities and amounts match after the API workaround, but the UI-created cycle omitted dated-rate successor contracts. G-86 is a verified product gap for this cycle path. [Seq 3](system/payslips-seq3.json), [successor workaround](data/stage3-p9-successor-participation.json), [finding](findings.md) |
| K-101–K-106 — synthetic device/punch behavior | N-E | uncertain (synthetic) | Synthetic punch data only; there is no client-device export. [Punch manifest](../../punches/manifest.json), [import](data/stage2-shut0405-import-full.json) |
| K-105 — synthetic >24 h span / FR-ATT-9 hold | N-E | uncertain (synthetic) | S325’s 29.5 h hold was acknowledged through the offered queue action after matching the synthetic REF input; punches were not changed or forced. [Queue decisions](data/stage3-t7-resolution-results.json), [duration review](data/stage3-duration-alert-resolutions.json) |
| K-201 — public-holiday work | N-E | owner_ruling_needed | No holiday work was entered; 1 May was excluded under the supplied daily-wage convention. [Organization](system/org.json), [setup inputs](../../reference/setup-inputs.md) |
| K-202 — site allowance | N-E | input | No allowance values or allowance sheet were supplied; no allowance line was created. [REF oracle](calc/expected.json), [payslips](system/payslips.json) |
| N-E workbook-only quirks | N-E | source_inconsistency | DATA layers, hidden rows, formulas, dead mirrors, and ghosts remain source transformations, not product behavior. [Case map](../../reference/cases.md), [REF oracle](calc/expected.json) |

**Recount:** 20 source rows = 11 COV + 0 PART + 2 GAP + 7 N-E. The two GAP rows are K-070 and K-047 under verified G-86. BR-18 is N-E because no target monthly payroll exists; G-89 is a product issue to confirm, not a case verdict. The 33 BA علاونة routes are N-E input because their E-2 exchange-house channels were not set; there is no G-90 product gap. G-87 is an A-17 historic person-picker gap; the tested department-period path completed K-006. K-018 remains COV for its five cash-route aliases.

## OT authorization and queue handling

The entity-scoped PM first tried one department_period authorization for 2026-04-13 through 2026-05-17 with a 136.5 h cap. The API refused HTTP 409 because the span crossed client-final sheets: Arabic refusal: «اعتمد العميل هذا الكشف نهائياً، ولا يمكن تعديل بيانات الحضور بعد الاعتماد.» The request created no authorization. Four disjoint department_period grants were then created for only the 12 unsigned-sheet dates, under reason «ساعات شت داون فوق 12»:

| Date range | Items | Ceiling |
|---|---:|---:|
| 2026-04-27 | 1 | 4 h |
| 2026-04-29 | 1 | 6 h |
| 2026-05-01–02 | 5 | 25 h |
| 2026-05-06–13 | 24 | 101.5 h |

All 31 of 31 expected dates are classified with authorized overtime equal to the overtime quantity, totaling 136.5 h; unauthorized overtime is zero. However, the four persisted authorization rows each still have consumed_seconds = 0 (total 0), not 136.5 h. The classifications/readiness and cap totals are correct; the persisted grant-consumption field does not reflect this run. This is the existing open Q-59 in docs/operations-guide/OPEN_QUESTIONS.md, not a newly assigned G-id. It is recorded as an unresolved readback, not silently reported as consumed.

S237’s 24 h span and S325’s 29.5 h FR-ATT-9 hold were reviewed against REF and acknowledged using the queue’s offered action; no punch was edited or forced. The four period roster_mismatch items were each read and acknowledged as input differences because actual hours match REF. Fifteen REF zero-day shortfalls did not surface as person-date queue items; their dates have no attendance record and no pay impact. After the final settlement, the snapshot has zero open queue items; the earlier JOD 60 advance-reconciliation item cleared after recovery.

The A-17 person picker still filters to sites of contracts live today (`search.ts:192–195`), so it cannot select people with historical site contracts for a past window. This is verified product finding G-87. A-17’s `department_period` path worked for the four unsigned ranges; the full-period request was refused across client-final sheets with the text above. Full-window refusal and disjoint authorization evidence are in [A-17 reads](data/stage3-a17-department-period.json) and [segmented grants](data/stage3-a17-disjoint-period-authorizations.json).

## The 12 unsigned sheets

At the stage-2 readiness read, each date below was blocked because listed attendance decisions were pending. The blockers were unauthorized OT; May 2 also had S237’s >20 h span; May 10 had S325’s >20 h and >24 h alerts.

| Date | Pending blockers | Reason |
|---|---:|---|
| 2026-04-27 | 1 | S009 unauthorized OT |
| 2026-04-29 | 1 | S009 unauthorized OT |
| 2026-05-01 | 1 | S009 unauthorized OT |
| 2026-05-02 | 5 | 4 unauthorized OT items; S237 span alert |
| 2026-05-06 | 5 | 5 unauthorized OT items |
| 2026-05-07 | 2 | 2 unauthorized OT items |
| 2026-05-08 | 5 | 5 unauthorized OT items |
| 2026-05-09 | 2 | 2 unauthorized OT items |
| 2026-05-10 | 9 | 7 unauthorized OT items; S325 >20 h and >24 h alerts |
| 2026-05-11 | 1 | S446 unauthorized OT |
| 2026-05-12 | 1 | S446 unauthorized OT |
| 2026-05-13 | 1 | S446 unauthorized OT |

After the A-17 grants and the offered queue acknowledgements, all 12 dates read ready. The supervisor, department head, HR, and client each used their scoped account; 48 approval actions completed all 12 sheets. All 35 attendance sheets are completed, with no open sheet. [Initial blockers](data/stage2-shut0405-daily-sheet-readiness.json), [post-resolution readiness](data/stage3-shut0405-daily-sheet-readiness.json), [approvals](data/stage3-sheet-approvals.json).

## Successor participation and cycle computation

G-86’s labelled workaround POSTed participation for the six successor contract IDs through the same API operation used by P-9, with routing direct and the successor’s personal daily rate. All six requests were accepted; the response and exact request bodies are in [stage3-p9-successor-participation.json](data/stage3-p9-successor-participation.json). This proves the API accepts successor participation. It does not remove the UI gap: P-9’s contract picker lists contracts live on the cycle start date, so the successors could not be selected through the dialog.

P-2 audit sequence 3 (run 01M503SDMNTE23Y6J2G16P0CAF) completed the same free-date cycle with 85 slips, both halves, and no halted rows. All six successor halves are priced at their effective daily rate; quantities and line amounts are shown above and in [sequence 3](system/payslips-seq3.json). The final P-2 payment version is payment sequence 1 (run 01M5044ACEQZQ240TN8E8JTT1B), status frozen. P-7 deductions and all 30 advance installments are on the final sequence; none remains only on sequence 1.

## Settlement and comparison

The P-12 action initially showed «التسوية بانتظار تجميد نسخة الدفع» and disabled assembly. That readiness text explains the earlier disabled-control HarnessError. The normal P-2 payment run and freeze then succeeded; post-freeze P-12 readiness enabled assembly. Forty-one of 41 people were assembled and settled.

System settlement totals are gross JOD 25,032.4992, advances JOD 3,540, P-7 JOD 35, tax JOD 23.6665, and raw net JOD 21,433.8327. Per-person two-decimal truncation produces net payable JOD 21,433.76, exactly REF. Gross differs by JOD 0.0008 from four-decimal slip-line precision. All settlement rows route cash. The five BA نقدي aliases match; the 33 BA علاونة E-2 exchange-house channels were not entered, so that route remains N-E input under G-90. P-9 `direct` records cycle routing and does not set the E-2 payment profile. The three `على_راتبه` bridge rows also settled as cash, without transfer or hold; G-89 needs owner confirmation whether P-12 must hold/refuse until P-13 transfer. No target monthly payroll exists, so the destination transfer remains N-E under OR-SHUT-BRIDGE. Payment instructions remain incomplete; no downstream payment file was executed. [Route readback](data/stage3-routing-comparison.json).

The final payslip comparator reports 392 matches and 59 differences across 451 rows. Differences are explained by the labelled twin-rate and G-28 TAX-JO2026 conventions, bridge blank-rate input, and four-decimal line display. The largest workbook deltas are S164 +JOD 90, S014 +JOD 20, S085 +JOD 20; each matches the written-rule oracle within JOD 0.005. Tax is JOD 23.6665 versus the written-rule JOD 23.6667; the delta is JOD 0.0002. The 1,435-day class comparison matches in all four classes. Full classifications and top differences are in [comparison.md](compare/comparison.md).

## Actions, smokes, and run artifacts

- Added reusable action p12.readCycleReadiness in tools/e2e/actions/p12.ts, a catalogue row in tools/e2e/ACTIONS.md, and a case in the shared pay-cycle-actions smoke. Stage 3 smoke: PASS, “P-2 posts pay_cycle_id; P-12 assembles and settles by pay_cycle_id.” The first invocation lacked QA_EXPECTED_DB and stopped at configuration validation; rerunning inside the bash QA environment passed.
- pnpm -C tools/e2e typecheck reports only the known TS2339 Maint May harness debt at actions/smoke.ts(108,11): missing runA7CarryOverWorkaroundSmoke export. It reports no type error in the new P-12 readiness action or smoke.
- Delta-2 actions p2.runPayCycle and p12.settlePersonCycle remain in the library and were used for sequence 3, payment freeze, and P-12 settlements. No app/API/contracts files were edited in delta 3.
- New stage-3 evidence is prefixed stage3 in data/, screenshots/, and SQL evidence; stage-2 files remain intact. The final system readbacks are system/payslips.json, system/settlements.json, and system/attendance.json.
- Snapshot created: tajwal_qa_shut0405_202605_snap_settled_r3. Retained DBs are listed in sql/stage3-database-inventory-after-settled_r3.txt. Delta 3 created _snap_sheets_r3 and _snap_settled_r3; it dropped no database. Earlier smoke clones were exact-name drops and are absent from the final inventory.
- The snapshot readback has 41 people, 47 contract rows, 47 cycle participants, 1,280 device events, 640 active pairs, 35/35 completed sheets, zero open queues, four cycle runs, 316 cycle payslips across versions, and 41 settlements. The detached stack was stopped by the snapshot script; API 3650 and app 4823 are clear.
- The Finish step adds G-86…G-90 to GAPS.md, marks the Shutdown row DONE in COVERAGE.md, adds the Shutdown column and K-070…K-073 to CASE-CATALOGUE.md, and records the overrides. G-89 remains product-to-confirm; G-90 groups client inputs and owner rulings, not a product gap.

## Evidence index

- [Final readback](data/stage3-final-readback.json)
- [Frozen payment readback](data/stage3-p2-payment-version.json)
- [P-12 readiness before/after payment freeze](data/stage3-p12-cycle-readiness.json)
- [P-12 settlements](data/stage3-p12-settlements-ui.json)
- [Final comparison](compare/comparison.md)
- [Snapshot metadata](snapshots/tajwal_qa_shut0405_202605_snap_settled_r3.json)
- [Lane metrics](data/stage3-lane-metrics.json): 355 shell commands, 47 failed commands, 15 script reruns, 16 scripts created, 13 shared actions used, 27 screenshots, 24 data files, 20 business cases.
