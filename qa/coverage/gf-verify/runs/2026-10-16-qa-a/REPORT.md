# GF QA Lane A — money/payroll retests

Date: 16 Oct 2026 · Branch: `qa/gf-verify-a` · Worktree: `wt-gf-qa-a`

## Outcome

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

## Proposed G-84 register text

`G-84 annual follow-up: after an annual request is capped to projected entitlement, a later decision can return HTTP 500 and leave the request pending when the remaining projected entitlement is a fractional-day residual (observed ~0.0033 day); handle the remainder without violating leave_request_days_check.`

This is a proposed retest finding only. `qa/coverage/GAPS.md` and `docs/phases/DECISIONS.md` were not edited.

## Evidence and run artifacts

The consolidated one-row-per-case ledger is [journey-log.md](journey-log.md); workspace and isolated database details are [scope-and-environment.md](scope-and-environment.md). Per-case SQL, screenshots, traces and machine-readable read-backs are linked there. All 19 retained Playwright traces were sanitized with the fixture job-number set; standalone screenshots remain separate.

The first JPMC all-in-one read-back failed in the guarded psql helper. Independent read-only run, line, approval and rule queries completed and established the environment block; this was a harness issue, not a payroll result. The CEMO split query’s initial grouping by nullable device work code was also corrected to aggregate by the contract chain before recording G-58 as verified.

## Shared actions and app hook

- Added `e3.readAllowances` and its catalogue row so E-3 allowance rows can be read through the shared UI action.
- Extended `p5.readSummary` to return structured balance rows and optionally filter by leave type; extended P-5 pending-request selection to filter by leave type and status.
- Added the missing P-05 balance-row `data-testid` and guarded E-3 allowance / annual-only P-5 smoke cases. Both new read smokes passed on this worktree.

No payroll or leave product logic was changed. No sick-leave behavior was tested. No push or merge was performed. The lane-owned API and app processes have been stopped; isolated databases are left for the orchestrator to drop.

## Lane metrics

Metrics are generated from the real lane relay and this run folder by `tools/e2e/bench/lane-metrics.mjs`; the recorded row is in [lane-metrics.json](data/lane-metrics.json). Model and wall time are unavailable. The relay recorded 1,063 shell commands, 139 non-zero exits, 59 script reruns and 28 distinct shared actions; the run folder contains 38 scripts, 46 screenshots, 19 sanitized traces and 35 data files. For eight business cases this is 133 commands per case. The seven static selector lines in the scripts are for evidence/readback; business actions use the shared library. Relay command failures are not business-case counts.


## Graph change review

The pre-commit GitNexus `detect_changes --scope all` result found 18 changed symbols and 13 affected execution flows, with `risk_level: high`. The graph groups the P-5 page into its whole `Screen` function; the app diff only adds a row test ID to the existing balance table, and the symbol context had no incoming callers. The dynamic route registration is visible in `app/src/nav/screens.ts`. The E-3/P-5 action changes are covered by the two passing guarded read smokes and the E2E typecheck. The high graph risk is recorded; no payroll or leave calculation logic changed.
