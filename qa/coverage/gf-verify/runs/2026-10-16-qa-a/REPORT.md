# GF QA Lane A — money/payroll retests

Date: 16 Oct 2026 · Branch: `qa/gf-verify-a` · Worktree: `wt-gf-qa-a`

## Delta 1 — integrated-build retests

Merged `issues/gf-integration` at merge commit `951c632a`; the frozen install, contracts build, workspace TypeScript build and E2E typecheck passed. Rebuilt the API distribution after the first annual-leave retry exposed a stale `api/dist`. Every Delta 1 QA clone used for a business run was migrated to schema head 1292. No product logic was edited in this lane.

| Gap | Delta 1 result | Evidence and notes |
|---|---|---|
| G-79 / PD-748 | **VERIFIED** · accepted in orchestrator review | Carry forward the Golden May D05/D08/D09 bracket checks and approval evidence from the original run. |
| G-80 / PD-749 | **VERIFIED** · accepted in orchestrator review | Carry forward the Golden May D11–D13 rest-rate checks and approval evidence from the original run. |
| G-58 | **VERIFIED** · accepted in orchestrator review | The original Cementra Other July split allowance result remains accepted. |
| G-60 / PD-747 | **FAILED · product** on the exact monthly-base amount; the amended-vs-control journey remains **BLOCKED · environment** | Golden May’s 500 JOD unamended control produced 499.9999 stored basic-plus-leave-pay (exact sum 499.99999999999999999999), short of the 500.0000 target. A DERIVED same-rate 990.2000 JOD E-3 amendment succeeded on the Phosphate July imported clone, but P-2 was blocked by six unassessed workdays; Golden May E-3 was refused because the selected sheets were client-final. The observed 0.0001 shortfall is real, but this run does not attribute it to the dated-segment carry. See [control read-back](data/delta1-g60-golden-control.json), [SQL](sql/1792144223092-delta1-g60-golden-control-payslip-readback.txt), [masked control contract screen](screenshots/delta1-g60-phosphate-control-contracts.png), [masked amended contract screen](screenshots/delta1-g60-phosphate-amended-contracts.png), and sanitized [Phosphate E-3/P-2 trace](traces/delta1-g60-phosphate-e3-amendment.zip). |
| G-54 / PD-745 | **BLOCKED · environment** | A-10 saved `flat_per_hour=1.0000` on the JPMC K rest rule and P-2 recomputed both July departments. The migrated JPMC July imported clone has 18 daily-wage contracts and 558 roster days, all `work`; the GAS May K clone has 5 daily-wage people with 125 `work` and 30 `public_holiday` days. Neither has a daily-wage `rest` roster day, so there is no valid date for the authorized one-row DERIVED T-1/T-2 attendance case without also changing the roster. The daily-wage `rest_day_work` price remains unverified. See the original [A-10/P-2 read-back](data/g54-jpmc-flat-rest-retest.json), [JPMC roster feasibility](data/delta1-g54-jpmc-rest-day-feasibility.json), [GAS roster feasibility](data/delta1-g54-gas05-rest-day-feasibility.json), [JPMC feasibility SQL](sql/1792146572753-delta1-g54-jpmc-rest-day-feasibility.txt), and [GAS feasibility SQL](sql/1792146573167-delta1-g54-gas05-rest-day-feasibility.txt). |
| G-64 / PD-750 | **VERIFIED** | Retested the pre-approval GAS May imported snapshot. T-2 accepted 39/39 out-of-roster records; 13/13 OT authorizations and all three 29 May midnight choices resolved; all 31 daily sheets completed the four-stage route. P-2 audit sequence 3 completed. For K aliases, 25–30 May had zero holiday seconds; the shift control retained PH seconds and its 84.5833 JOD holiday-work line. Gross fell by exactly 15.00 (G02), 11.61 (G06) and 3.00 (G13), matching the requested 29.61 JOD removal and the written-rule oracle. No other difference appeared in these four controls. Audit runs have zero `payroll_run_approval_basis` rows; the completed sheet and approval route was read back separately. See [final payroll read-back](data/delta1-g64-final-payroll.json), [approval route](data/delta1-g64-approval-route.json), [classification SQL](sql/1792144795384-delta1-g64-imported-t4-classification-readback.txt), [payroll SQL](sql/1792145450344-delta1-g64-final-payroll-readback.txt), [P-2 screenshot](screenshots/delta1-g64-final-p2-recompute.png), and [shift-control P-4 screenshot](screenshots/delta1-g64-final-p4-g04.png). |
| G-82 / PD-753 | **VERIFIED** | The previously accepted Maint May void subcase remains valid. On the migrated closed Phosphate July clone, E-3 refused voiding an active allowance from 1 July with HTTP 409 and Arabic closed-month text; before/after reads show the allowance unchanged. See [refusal result](data/delta1-g82-closed-refusal.json), [Arabic screenshot](screenshots/delta1-g82-closed-refusal-arabic.png), and [state SQL](sql/1792144360326-delta1-g82-closed-allowance-state.txt). |
| G-84 annual / PD-757 | **VERIFIED** | On a fresh Maint source clone, N21’s first oversized request was capped to the displayed 5.83 days. The next 3-day request returned HTTP 409 `LeaveBalanceExhausted` with «رصيد هذا النوع مستنفد», stayed `requested`, and left the balance list unchanged; no 500 occurred. N22’s two-request remainder control passed. Sick leave was not tested. See [annual result](data/delta1-g84-annual.json), [N21 SQL](sql/1792143624230-delta1-g84-n21-final-annual-only-readback.txt), [N21 refusal screenshot](screenshots/delta1-g84-n21-after-refusal.png), and [N22 control screenshot](screenshots/delta1-g84-n22-control.png). |
| G-86 / PD-756 | **VERIFIED** · accepted in orchestrator review | Carry forward the Shutdown free-date predecessor/successor pricing and unsigned-successor-day blocker from the original run. |

### Approval routing

The final G-64 recompute followed the same approval route: 31/31 sheets, 31/31 completed instances, and 31/31 completions at each of the site-supervisor, department-head, HR and external-client stages. G-60’s Golden control also had 31 completed sheets and its audit run completed; the Phosphate pair could not reach P-2 because of six unassessed workdays. G-54 retained 62/62 completed sheet instances and all four 62/62 route stages. G-84 leave requests were approved or refused by the owning HR role as expected; N21’s second request remained requested. The G-82 closed-month refusal made no data change. Earlier accepted routing evidence for G-79/G-80/G-58/G-86 remains in the original case table below.

### Proposed register text

These are proposals only. `qa/coverage/GAPS.md` and `docs/phases/DECISIONS.md` were not edited.

- **G-60 follow-up:** `Golden May's unamended 500 JOD monthly control stored basic plus leave pay as 499.9999 JOD (exact sum 499.99999999999999999999), short of 500.0000 JOD. The requested same-rate amended/control pair remains unverified: Golden May E-3 was refused on client-final sheets; the Phosphate July E-3 amendment succeeded, but P-2 was blocked by six unassessed workdays. Retest the pair on payroll-ready open sheets before attributing the observed residual to segment carry.`
- **G-54 status note:** `A-10 saved the flat 1.0000 JOD/hour rest rule and P-2 recomputed. The migrated JPMC July fixture has 18 daily-wage contracts and zero roster rest days; the GAS May K fixture has 5 daily-wage people and zero roster rest days. A DERIVED T-1/T-2 attendance row could not be placed on a rest date without changing the roster calendar. Exact line pricing remains unverified pending a daily-wage roster with a rest day.`
- **G-64 status note:** `Verified on the migrated GAS May imported snapshot after T-2 acceptance and the full four-stage approval route: daily-wage K has no PH seconds on 25–30 May, shift control retains PH, and the three daily-wage totals fall by 15.00, 11.61 and 3.00 JOD (29.61 total).`

### Delta 1 metrics and actions

The requested `delta1-` lane metrics used five business journeys (G-60, G-54, G-64, G-82, G-84): 433 shell commands, 56 non-zero commands, 31 script reruns, 14 run scripts, 19 shared actions, 35 screenshots, 8 sanitized traces and 13 data files; 87 commands per case. Two selector call sites in run scripts were evidence-only G-82 refusal checks. No shared action file changed in Delta 1. Full output: [delta1 lane metrics](data/delta1-lane-metrics.json). The non-zero shell count includes probes, expected blockers and corrected harness attempts; it is not a business-failure count. The stale-build retry was corrected by rebuilding API dist. Business verdicts and their classes are in the table above.

## Original outcome before Delta 1

Eight consolidated business journeys cover the assigned retests. Three are **VERIFIED**, four are **BLOCKED** by fixture/readiness limits, and one is a **FAILED product behavior**. The combined allowance/pay-model journey has a verified G-58 subcheck and a blocked G-60 subcheck.

| Case | Expected | Observed | Verdict / class |
|---|---|---|---|
| G-79 / PD-748 · Golden May D05/D08/D09 tax | Include approved P-7 settlement components in taxable base and match the independent bracket formula. | Taxable bases were 919.1700, 919.51711694 and 843.22645161. Actual taxes were 8.45850000, 8.47584500 and 4.66130500; independent differences were 0, 0.00001085 and 0.00001758 JOD, within 0.0001. | **VERIFIED** |
| G-80 / PD-749 · Golden May D11–D13, 29 May | Price 8 hours at 450 ÷ 27 ÷ 12 = 1.388888… JOD/hour, yielding 11.1111 JOD each. | All three `rest_day_work` lines had 28,800 seconds, exact rate 1.38888888888888888888 and exact amount 11.11111111111111111111 (display 11.1111). | **VERIFIED** |
| G-60 / PD-747 + G-58 · Cementra Other July | Same-rate 500 JOD monthly amendment dated 2 July yields 500.0000 basic / 500.00 paid; split 25 JOD allowance still totals 25.0000. | G-58 passed independently: C01 P and S each displayed 25.0000, and P-4’s 24.0385 + 0.9615 predecessor/successor split totaled 25.0000. The derived G-60 E-3 create was refused HTTP 409 `DatedRowStarted` because C02 already had overlapping daily contracts; a read-only inventory found no person without a July contract. No monthly contract, 2 July amendment, or G-60 P-2 run was created. | **BLOCKED · environment** for G-60; G-58 **VERIFIED** |
| G-54 / PD-745 · JPMC July K rest rule | Set flat 1.00 JOD/hour in A-10 and price a daily-wage rest-work line at exactly 1.00/hour. | A-10 saved `flat_per_hour` / `1.0000` on the site-profile draft. Both July departments recomputed; the approved fixture contained zero daily-wage `rest_day_work` lines, so no priced line could be checked. | **BLOCKED · environment** |
| G-64 / PD-750 · GAS May K holiday classification | Daily-wage K days never receive PH seconds; shift crews retain PH classification; remove the +29.61 JOD K PH amount. | T-4 completed with 138 client-final rows skipped and zero changed rows. P-2 retained the frozen snapshot’s +29.61 JOD (G02 15.00, G06 11.61, G13 3.00); the shift control remained PH. The locked rows prevented a valid retest. | **BLOCKED · environment** |
| G-82 / PD-753 · Maint May N16 allowance void and locked refusal | Void the 100 JOD personal row from its start date, remove it from P-2, and show an Arabic E-3 refusal for a closed/settled run. | E-3 voided the row with a saved reason; P-2 sequence 4 had no personal allowance line and retained the general allowance. The refusal subcase could not be reached: the period stayed open, two sheets were open, there was no payment run and settlement count was zero. A P-2 close attempt returned HTTP 409 `BlockItems` with Arabic blocker text, which is not the requested E-3 closed/settled refusal. | **BLOCKED · environment** overall; void subcase **VERIFIED** |
| G-84 annual part / PD-757 · Maint P-5 | Project entitlement without an opening row; cap the first oversized request, then handle the next request using the remaining balance. | N21’s first oversized request was capped and approved at 5.83 days. The next 3-day decision returned HTTP 500 with `حدث خطأ غير متوقع في الخادم` and remained requested; the projected 0.0033-day residual reaches `leave_request_days_check`. A separate N22 control sequence (2.00 days, then a 3.83-day cap) succeeded, but does not cure N21’s failure. No sick-leave behavior was opened. | **FAILED · product** |
| G-86 / PD-756 · Shutdown free-date cycle | P-2 prices participating predecessor and successor segments at each dated rate without manually adding successors; payment flags the unsigned successor day. | Six predecessor-only participants stayed unchanged; P-2 produced both segments at their respective daily-rate ÷ 12 values. Payment returned HTTP 409 for 12 unsigned days, including successor date 29 April. | **VERIFIED** |

## Approval routing and downstream checks

- **G-79/G-80:** each recompute used the Golden May approved-sheet fixture; 31 sheets and 31 approval instances remained complete. The submit stage and three approval roles were present, with all 31 instances complete. P-4 displayed the reviewed tax and rest-work lines. This historical snapshot has zero `payroll_run_approval_basis` rows; these audit recomputes did not attempt payment or freeze.
- **G-58:** 31 of 31 July sheets and approval instances remained complete; preparer submit plus department-head, HR and client-representative stages each covered all 31. P-4 confirmed the C01 P/S allowance split.
- **G-54:** two JPMC departments had 31 sheets and 31 complete instances each; all four route stages covered 62/62. Both P-2 audit recomputes completed without halts.
- **G-64:** 31 GAS May instances remained complete and all four route stages were 31/31. T-4’s frozen-row skip means this confirms route health, not corrected classification.
- **G-82:** 29/31 sheets had complete instances and three approval decisions; two open sheets prevented closing or settlement. The void P-2 audit completed.
- **G-86:** 35 sheets total; 23 completed instances and 12 open sheets without approval instances. All four stages covered the 23 routed sheets. The payment refusal correctly named unsigned successor-day work.
- **G-60:** no P-2 run followed the E-3 overlap refusal. The separate G-58 recompute and approval route passed.

## Original proposed G-84 register text — superseded by Delta 1

The following proposal was written before the integrated fix retest and is now withdrawn because N21 and N22 passed on the integrated build:

`G-84 annual follow-up: after an annual request is capped to projected entitlement, a later decision can return HTTP 500 and leave the request pending when the remaining projected entitlement is a fractional-day residual (observed ~0.0033 day); handle the remainder without violating leave_request_days_check.`

This is a proposed retest finding only. `qa/coverage/GAPS.md` and `docs/phases/DECISIONS.md` were not edited.

## Evidence and run artifacts

The [journey log](journey-log.md) contains the one-row-per-case Delta 1 verdict ledger, the original case ledger and the detailed action chronology; workspace and isolated database details are in [scope-and-environment.md](scope-and-environment.md). Per-case SQL, screenshots, traces and machine-readable read-backs are linked there. All 27 retained Playwright traces were sanitized with the fixture job-number set; standalone screenshots remain separate.

The first JPMC all-in-one read-back failed in the guarded psql helper. Independent read-only run, line, approval and rule queries completed and established the environment block; this was a harness issue, not a payroll result. The CEMO split query’s initial grouping by nullable device work code was also corrected to aggregate by the contract chain before recording G-58 as verified.

## Original run shared actions and app hook

- Added `e3.readAllowances` and its catalogue row so E-3 allowance rows can be read through the shared UI action.
- Extended `p5.readSummary` to return structured balance rows and optionally filter by leave type; extended P-5 pending-request selection to filter by leave type and status.
- Added the missing P-05 balance-row `data-testid` and guarded E-3 allowance / annual-only P-5 smoke cases. Both new read smokes passed on this worktree.

No payroll or leave product logic was changed by this lane. No sick-leave behavior was tested. The integration merge is described in Delta 1; this lane did not push. Lane-owned API/app processes are stopped and isolated databases are retained for orchestrator cleanup.

## Lane metrics

Metrics are generated from the real lane relay and this run folder by `tools/e2e/bench/lane-metrics.mjs`; the recorded row is in [lane-metrics.json](data/lane-metrics.json). Model and wall time are unavailable. The relay recorded 1,063 shell commands, 139 non-zero exits, 59 script reruns and 28 distinct shared actions; the run folder contains 38 scripts, 46 screenshots, 19 sanitized traces and 35 data files. For eight business cases this is 133 commands per case. The seven static selector lines in the scripts are for evidence/readback; business actions use the shared library. Relay command failures are not business-case counts.


## Graph change review

The pre-commit GitNexus `detect_changes --scope all` result found 18 changed symbols and 13 affected execution flows, with `risk_level: high`. The graph groups the P-5 page into its whole `Screen` function; the app diff only adds a row test ID to the existing balance table, and the symbol context had no incoming callers. The dynamic route registration is visible in `app/src/nav/screens.ts`. The E-3/P-5 action changes are covered by the two passing guarded read smokes and the E2E typecheck. The high graph risk is recorded; no payroll or leave calculation logic changed.

### Delta 1 graph review

Delta 1 changed no product source. The first staged GitNexus `detect-changes --scope all` check saw 106 changed files and no indexed-symbol overlap; the G-54 feasibility supplement check also found no overlap across its 8 staged files. Neither result is a clean-tree signal because run-folder evidence/scripts and QA documentation are outside indexed product symbols. Manual review of the changed paths confirms that they are QA documentation, evidence and run scripts. The recorded upstream impact checks for `runPayroll` (LOW; 3 impacted references/processes) and `readPayslip` (MEDIUM; 7 impacted references, including P-7 flows) were context checks; neither function was edited. No Delta 1 payroll or leave product code changed.
