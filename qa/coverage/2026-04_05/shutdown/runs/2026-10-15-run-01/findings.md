# SHUT-UI delta 3 — findings

## Verified product gap: G-86 — dated-rate successors are omitted from the cycle

For S014, S027, S085, S164, S260, and S263, E-3 created one successor contract for the dated rate change. The database readback shows cycle participation remained on the predecessor IDs. P-9's contract picker calls useContracts(person, cycleStart), so it offers contracts live on the cycle start date and does not offer the successor. The payroll input loader prices only the participating contract IDs (api/src/money/payroll/run/inputs.ts:481; app/src/pages/payroll/P09FreeDateCycle.tsx:143).

In audit sequence 2, all hours on the six successor contracts were unpriced: S014 13 attendance days, S027 1, S085 17, S164 19, S260 9, and S263 12; five positive May halves were incomplete. This was independently verified from the sequence-2 contract/participation/slip readback.

For sequence 3, a labelled workaround POSTed the six successor contract IDs to the same cycle-participation API used by P-9, with routing direct and each successor's daily rate. All six requests returned success. Sequence 3 then priced their April/May hours at the successor rate. This proves the API accepts successor participation and isolates the remaining limitation to the P-9 UI picker. It does not clear the product gap or change the final UI-coverage verdict. [Request/response](data/stage3-p9-successor-participation.json), [sequence 2 evidence](data/stage2-shut0405-p2-seq2-run.json), [sequence 3 evidence](system/payslips-seq3.json), [world readback](system/world.json).

This is a verified product gap affecting K-047-in-cycle and K-070. It is the orchestrator-assigned G-86, added to the global register in the Finish step.

## Verified product gap: G-87 — historic person selection in A-17

A-17's person picker filters people using contracts live today: usePersons() → personsForSite in api/src/kernel/identity/search.ts:192–195. The shutdown contracts had ended by the run date, so the entity-scoped PM's person picker had no eligible people for the historical OT dates. This is separate from G-75, which concerns a department-head requester's scope.

The lane then used A-17's department_period scope as directed. One grant spanning 2026-04-13 through 2026-05-17 was refused HTTP 409 because it intersected client-final attendance; the refusal described an immutable final sheet. Four disjoint grants restricted to unsigned dates succeeded and covered the exact 31 REF person-dates / 136.5 h. Their ceilings total 136.5 h, and all 31 day classifications show authorized overtime totaling 136.5 h with zero unauthorized time. [Full-window and segmented requests](data/stage3-a17-disjoint-period-authorizations.json), [classification readback](system/attendance.json).

The persisted overtime_authorization.consumed_seconds fields remain zero on all four grants (total 0 seconds), even though the final day classifications total 136.5 authorized hours. This is the already-open Q-59 in docs/operations-guide/OPEN_QUESTIONS.md: the classifier consumes a finite cap within a run, but the stored counter does not advance. The exact readback is in the segmented-grant evidence. No new G-id was assigned and no counter was manually edited.

## Missing feature: G-88 — P-9 advance batch

P-9 has no advance-batch selection, although FR-PAY-16 describes a cycle advance batch. The cycle row remains advance_batch_id=null. The lane used the supported P-6 path: 30 May installments totaling JOD 3,540 were fully recovered through the frozen payment version and P-12 settlements. This does not leave an advance recovery outstanding. [Cycle readback](system/world.json), [final advance recovery](system/payslips.json), [settlements](system/settlements.json).

G-88 is the orchestrator-assigned missing-feature finding and is added to qa/coverage/GAPS.md in the Finish step.

## Product issue to confirm: G-89 — on-salary cycle participants settle as cash without transfer or hold

The final P-9 participation rows for S113, S273, and S292 retain routing على_راتبه and their daily rates 17, 17, and 20. The resolved daily-wage basic rule is rule ID 01M4ZPFXKG2X08V5FVK2FBNQQZ, rule-set ID 01M4ZPFW361WRKTFGDDVXP7HHX, version 2; the cycle parameters are flat_cycle, 12 h nominal day, daily rate ÷ 12, multiplier 1. The calculation correctly prices their hours. BR-18 requires double payment to be impossible by construction; the owner must confirm whether P-12 must hold/refuse an on-salary participant until P-13 transfers the amount into a target slip.

P-12 instead settled positive cash payments: S113 22 h / JOD 31.1666 gross / JOD 31.16 payable; S273 6 h / JOD 8.5000 / JOD 8.50; S292 12 h / JOD 20.0000 / JOD 20.00. Each settlement is marked settled, has a cash payment instruction, and has no transfer line or target monthly payroll. The run did not invent the absent monthly destination. The missing destination is owner_ruling_needed under OR-SHUT-BRIDGE; the positive cash cycle payout despite the persisted on-salary route is a separate candidate product gap. [Readback with rule IDs and settlement lines](data/stage3-final-readback.json), [world participation](system/world.json), [settlement rows](system/settlements.json), [REF bridge input](../../reference/setup-inputs.md).

No target monthly payroll or payee exists in this world, so the P-13 transfer itself is N-E under OR-SHUT-BRIDGE. The three BR-18 case rows are N-E. G-89 is a product issue to confirm with the owner; it is not counted as a case-map GAP until the hold/refusal requirement is confirmed.

## Grouped client inputs and owner rulings: G-90

The REF subset has 5 نقدي routes, 33 علاونة exchange-house routes, and 3 على_راتبه routes. The per-person payment channel is set on E-2 (`app/src/pages/employee/E02/logic.ts:14`); the 33 علاونة persons' `exchange_house` channel was never entered. P-9 `direct` is cycle routing and does not set the E-2 channel. Those 33 routes remain N-E input; this is not a product gap. The five cash aliases remain K-018 COV. P-12 settled cash for all 41, but the 33 exchange-house channels were not tested.

G-90 groups the run's unresolved client inputs and owner rulings: OR-SHUT-SS, OR-SHUT-TAX, OR-SHUT-RATE, OR-SHUT-RATE-TWIN, OR-SHUT-AS, OR-SHUT-BRIDGE, OR-SHUT-01, OR-SHUT-02, and the 118 missing memos. The routing input status is recorded in [needs-register](needs-register.md), [route comparison](data/stage3-routing-comparison.json), and [settlements](system/settlements.json); the source rulings are in [REF setup inputs](../../reference/setup-inputs.md).

## Queue, approvals, and settlement gates

- Twelve sheets were unsigned because their dates had pending unauthorized-overtime decisions, with S237's 24 h span on May 2 and S325's 29.5 h synthetic FR-ATT-9 alerts on May 10. Four disjoint OT grants and the offered queue acknowledgements made all twelve ready. The supervisor, department head, HR, and client completed each chain; 35/35 sheets are complete. This was lane workflow, not a product finding. [Initial readiness](data/stage2-shut0405-daily-sheet-readiness.json), [final readiness](data/stage3-shut0405-daily-sheet-readiness.json), [approvals](data/stage3-sheet-approvals.json).
- Four period roster_mismatch queue items were each read. Actual hours matched REF, so the scoped supervisor acknowledged the input discrepancy without altering punches or assignments. S237/S325 duration alerts were checked against REF and acknowledged using the offered action; neither was forced. The 15 REF zero-day shortfalls did not appear as individual queue items.
- The JOD 60 advance-reconciliation item was left open while sequence 2 had not yet withheld that installment. After the full JOD 3,540 recovery and settlement, the final snapshot reports zero open queue items.
- P-12 assembly was disabled until a frozen payment version existed. Before freeze, readiness showed «التسوية بانتظار تجميد نسخة الدفع». The normal P-2 payment run and freeze succeeded; post-freeze readiness enabled P-12. This explains the earlier disabled-control HarnessError; it is not a product failure.

## Comparison classifications

- **Product:** G-86 successor participation and G-87 historic person-picker scope are verified. G-89 is a product issue to confirm under BR-18. The A-17 consumption counter remains the existing open Q-59. The P-9 API workaround proves the successor calculation path, but the UI picker remains the coverage gap.
- **Input / owner_ruling_needed:** TAX-JO2026 remains the labelled G-28 workaround; SS-NONE and blank AQ remain OR-SHUT-SS; AS reason/evidence remains OR-SHUT-AS; twin effective-day conflicts remain OR-SHUT-RATE-TWIN; missing rate fallbacks remain OR-SHUT-RATE; bridge destination remains OR-SHUT-BRIDGE; the 33 E-2 exchange-house payment profiles remain unentered N-E input under grouped G-90.
- **Source inconsistency:** S014/S085 +JOD 20 and S164 +JOD 90 versus workbook values follow REF's dated-rate convention; S113/S273/S292 have workbook blanks but supplied rates. These do not indicate incorrect basic calculation.
- **Harness:** the first smoke invocation lacked QA_EXPECTED_DB and stopped at config validation; the rerun in the bash QA environment passed. The older A-10 weekday_as_holiday 422 is action serialization. Comparator exact-string differences below JOD 0.005 are four-decimal line precision. The disabled P-12 click failed before POST and is explained by the verified freeze gate.
- **Uncertain synthetic:** K-101…K-106 and the S325 >24 h hold remain synthetic; no client device export exists. No synthetic item was forced.
- **Environment:** no final environment failure. Live API identity was verified against tajwal_qa_shut0405_202605 before UI actions; the detached stack was stopped and both dedicated ports are clear.

## Other expressibility notes

- P-9 client/site/department scope is absent, but FR-PAY-16 does not scope a free-date cycle to one client; treat the single-client setup as the run convention, not a gap.
- A-14 has no payroll-only chain switch. Keep this as a feature note pending an owner requirement, not a G-id.
- P-9 source-document keys such as “المباشرات row N” were rejected because they name no stored object. FR-PAY-16 does not require a source object for each participant, so no gap is proposed.
- P-9's absence of an advance-batch selector is G-88; P-6 supplied the recovery path. G-49 was re-verified: all 30 advances / JOD 3,540 remained on the final sequence after P-7 and recompute ([final payslips](system/payslips.json), [settlements](system/settlements.json)). G-28's labelled TAX-JO2026 workaround was used and is evidenced in [organization](system/org.json) and [comparison](compare/comparison.md).

## Shared actions and smoke

Delta 3 added p12.readCycleReadiness to tools/e2e/actions/p12.ts, a catalogue row to tools/e2e/ACTIONS.md, and smoke coverage in tools/e2e/actions/smoke-pay-cycle-actions.ts. The stage-3 pay-cycle-actions smoke passed and verifies P-2's pay_cycle_id plus P-12 assemble/settle by pay_cycle_id. Delta-2 p2.runPayCycle and p12.settlePersonCycle were reused. No app/API/contracts source was changed in delta 3.
