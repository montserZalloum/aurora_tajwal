# gf QA lane C — owner decisions and integrated smoke

**Date:** 2026-10-16  
**Branch:** qa/gf-verify-c  
**Worktree:** /Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gf-qa-c  
**Build under test:** branch HEAD 33bca858 plus the lane’s uncommitted QA-only test ID change  
**Stack:** API 3743, app 4943, Asia/Amman  
**Model / wall telemetry:** unavailable; this was an interactive primary session without relay events.

## Verdicts

| Case / gap | Verdict | Class | Result |
|---|---|---|---|
| G-84 sick over entitlement | FAILED | product | Approval tiers and Arabic 0% reason are correct; the paid sick balance stays at 14.00 and payroll does not withhold the expected unpaid sick wages. |
| G-84 first-year proration | FAILED | product | The A-7 rule and 9.33 / 10.50 / 14.00 accrual values pass. S-1 still renders leave-type labels as dashes, so the employee cannot tell which balance is annual or sick. |
| G-84 overall | FAILED | product | Sick balance consumption, unpaid-sick payroll withholding, and the S-1 label issue remain. |
| G-88 advance × cycle | BLOCKED | environment/fixture | P-9 filtering, cycle recovery, replacement-version allocation, P-6 history, and P-12 deduction pass. The available S014 fixture is not a true nonparticipant for the monthly recovery control. |
| G-62 saved-contract code correction | VERIFIED | — | E-3 audit, attribution, duplicate refusal, role denial, and closed-month protection pass. The 248 JOD / 176 h witness was not reachable in this fixture. |
| Integrated regression smoke | PASS with existing G-28 variance | known owner ruling / seeded workaround | The import-to-close path completed. C07’s JOD 8.40 tax delta is already documented by G-28; no duplicate tax gap is proposed. |

Verdicts follow the shared gf QA rules. GAPS.md and DECISIONS.md were not edited.

## 1. G-84 sick over entitlement — FAILED (product)

**World and roles:** Maint May, database tajwal_qa_gfvc_sickpay; HR QA-MAINT05-HR for P-5 and payroll QA-MAINT05-PAYROLL for P-2/P-4. Oracle: docs/requirements.md BR-10b and §4.6. May has 31 calendar days; salary hourly rate is monthly salary ÷ (8 × 31).

| Person / request | Independent expected | Actual |
|---|---|---|
| N09, 20 days, no opening | Approve 14 paid + 6 at 0%; show the Arabic reason; available sick balance 0.00; paid leave JOD 154.8387; withhold JOD 77.4194 for 48 unpaid roster hours. | Approved 14 + 6 at 0% with Arabic reason; paid leave line JOD 154.8387; P-5 still shows 14.00 available; basic line remains JOD 400.00, so no unpaid-wage withholding occurred. |
| N10, 4-day priming request then 15 days | Second request 10 paid + 5 at 0%; total paid sick entitlement used 14; available sick balance 0.00; second paid leave line JOD 174.1935; withhold JOD 77.4194 for 32 unpaid roster hours. | Both approvals and 0% reason are correct; paid leave line JOD 174.1935; P-5 still shows 14.00 available; basic line is JOD 575.8064, only JOD 24.1936 below the JOD 600 base, leaving JOD 53.2258 of the unpaid-sick wage in pay. |
| Annual control | Oversized annual request caps at the visible 5.83-day balance. | Capped at 5.83 days; PASS. |

The approved request display and paid-leave tier pricing match the independent rule. The two product failures are balance consumption and the unpaid wage deduction downstream in P-2/P-4. Evidence: [SQL/P-4 readback](data/g84-sick-pay-readback.json), [final P-5/P-2/P-4 trace reads](data/g84-sick-final-trace-reads.json), [annual cap control](data/g84-annual-cap-control-clean.json), and the G-84 sick traces in traces/.

## 2. G-84 first-year proration — FAILED (product; accrual math verified)

The annual type was changed to annual_grant_prorated_first_year through A-7. The source Maint world’s real active joiner starts 1 May, giving 14 × 8 / 12 = **9.33** at 31 Dec 2026; P-5 and S-1 show 9.33. On 1 Jan 2027 the next leave year shows 14.00. A 20-day annual request caps at the pre-request 9.33 balance. The untouched sick type remains on its legacy rule: opening 14, used 3, available 11.

The requested April and full-year controls used isolated DERIVED clones because all 42 active source contracts start on 1 May:

| Control | Independent expected | Actual |
|---|---:|---:|
| DERIVED N07 contract start 1 Apr 2026; P-5 and S-1 on 31 Dec | 10.50 | P-5 10.50; S-1 10.50 |
| DERIVED N07 contract start 1 Jan 2026; P-5 on 31 Dec | 14.00 | 14.00 |
| Real May joiner; first-year oversized request | 9.33 cap | Capped to 9.33 |
| Untouched sick option | Legacy opening 14 − used 3 = 11 | 11.00 available |

Each derived database changes only N07’s employment_contract.effective_from; the A-7 policy was inherited from the UI-configured proration clone. The SQL readbacks confirm one active primary contract and no other contract fields changed. However, the S-1 balance cards and leave-type picker show “—” instead of the annual/sick names. The numeric values are visible, but they are not identifiable to the employee. Evidence: [first-year results](data/g84-first-year-proration.json), [S-1 readback](data/g84-s1-portal.json), [DERIVED April control](data/g84-proration-april-control.json), [DERIVED full-year control](data/g84-proration-full-year-control.json), and screenshot screenshots/g84-proration-april-s1-10-50.png.

## 3. G-88 advance × cycle — BLOCKED (environment/fixture)

On the Shutdown world, P-9 presents a select picker. The same-entity overlapping window appears; the nonoverlapping window does not. The main case passes: S002’s JOD 20 due instalment is recovered once in the cycle half, the overlapping monthly run skips it, and the replacement payment version has one active recovery. P-6 shows Arabic run/half/amount history, and P-12 cycle settlement includes the JOD 20 deduction. S014’s JOD 70 cycle allocation and monthly-skip control also pass.

The required true nonparticipant → monthly recovery subcase is **BLOCKED**, not failed: the candidate in tajwal_qa_gfvc_adv has one cycle-enrolled secondary contract even though its primary contract is not enrolled. Its instalment rolled to June and there was no eligible May monthly payslip. This fixture cannot establish the requested person-level nonparticipant behavior. Evidence: [cycle allocation results](data/g88-advance-cycle-allocation.json), [P-9 picker readback](data/g88-p9-window-picker.json), [P-6 recovery-history smoke](data/g88-p6-cycle-recovery-history.json), and [blocked candidate details](data/g88-secondary-only-cycle-allocation-defect.json).

## 4. G-62 saved-contract code correction — VERIFIED

On Cementra Other July, HR U-133 corrected 19 contracts through E-3 with a reason. History shows old/new code, actor, and reason. A crew code shared by another person is accepted; a same-person overlapping duplicate is refused with HTTP 422 and the Arabic conflict reason. U-104 has no correction control and the direct request returns 403. The requested 248 JOD / 176 h Friday double-shift witness is not present in this fixture; it is recorded as not reachable, not as a pass.

For C07, T-4 reads 496 device hours, 416 required/basic hours, and 80 rest-day hours; T-7’s ambiguous queue is empty. After the July period was closed, a further E-3 code correction did not change hashes for 325 attendance records, 31 daily sheets, 2 payroll runs, 38 payslips, or 146 payslip lines. Evidence: [E-3 correction](data/g62-e3-work-code-correction.json), [final T-4/T-7 reads](data/g62-final-attribution-trace-reads.json), [closed-month hash check](data/gf-integrated-g62-closed-month-hash.json), and [history-reader smoke](data/g62-e3-history-read-smoke.json).

## 5. Integrated regression smoke — PASS with existing G-28 variance

On the Cementra Other July world, the synthetic import accepted 650/650 rows with 0 invalid; T-4 attribution and the T-1/T-2 approval chain completed; P-2 audit/payment each produced 19 payslips with JOD 3,140.4074 net; P-4 read 14 people; P-12 settled; P-10 generated one payment file; P-11 closed the month with status مقفل, 31 sheets, and 14 settlements.

Thirteen of the 14 P-4 person totals match the recorded run-folder oracle after rounding. C07 is JOD 496.25 expected vs JOD 487.85 actual; SQL and UI show an extra JOD 8.40 income_tax line. This exact issue is already documented by [G-28 in GAPS.md](../../../GAPS.md): the Cementra Other July C07 person-level Jordan-2026 tax workaround produced JOD 8.3999, while the owner ruling says income tax is out of scope. The difference is explained by that existing owner-ruling/seeded-workaround gap, so no duplicate product gap is proposed. Evidence: [oracle comparison](data/gf-integrated-p4-oracle.json), [final P-2/P-4/P-12/P-10/P-11 reads](data/gf-integrated-final-trace-reads.json), and [closed-period readback](data/gf-integrated-p11-close-readback.json).

## Proposed register text

These are proposals only; the shared register was not changed.

| Proposed follow-up | Class / severity | Repro and impact |
|---|---|---|
| G-84: Approving statutory sick leave does not consume the paid entitlement from P-5’s available sick balance. N09 remains at 14.00 after 14 paid days; N10 remains at 14.00 after 4 + 10 paid days. | product / S2 | Leaves can repeatedly reuse the same sick entitlement; Maint May, HR, P-5. |
| G-84: P-2 does not withhold basic wages for the 0% unpaid sick portion priced by BR-10b. N09 misses JOD 77.42 withholding; N10 misses JOD 53.23 after partial withholding. | product / S2 | Overpayment on unpaid sick roster hours; Maint May, P-2/P-4. |
| S-1 leave-balance follow-up: annual and sick balance cards and request options render the type as “—”. | product / S3 | Employee sees 10.50 and 11.00 but cannot tell which balance is annual or sick; Maint proration. |

## Non-PASS classifications and retries

| Attempt | Classification | Resolution |
|---|---|---|
| P-9 picker TIMEOUT/AUTOMATION retries | harness | Subsequent P-9 probes and the dedicated P-9 action smoke passed. |
| A-13 invite/accept timeouts | harness | Retried invitation flow passed. |
| First G-88 cycle payment attempt returned API_NON_2XX before unsigned cycle-sheet prerequisites were approved | environment/setup | Signed prerequisites; later cycle payment and settlement passed. |
| Initial integrated T-2 feedback mismatch before the overtime reason code was set up | environment/setup | Configured the reason code; the sheet approval chain passed. |
| Initial T-7 read used U-133, who lacked the project-manager queue role | harness/actor mismatch | Repeated through U-140; T-7 read passed. |
| First E-3 history smoke used the wrong world.json person key | harness | Corrected alias mapping; targeted smoke passed. |
| April-proration first launch used a tools/e2e-relative path; first browser attempt overrode the HR password before HR login | harness | Corrected absolute script path and password timing; P-5/S-1 run passed. |
| First P-6 action smoke targeted the wrong fixture and assumed S014 was a monthly nonparticipant | harness/fixture | Rebased the smoke on advready and asserted the active frozen payment version; smoke passed for both cycle history rows. |
| P-11 first post-close readback used ambiguous SQL status and expected مغلق rather than مقفل | harness | Corrected the readback; closed-period UI/SQL evidence agrees. |
| Stack stop script’s TERM wait left the owned node processes alive | harness/stack lifecycle | Stopped only the recorded lane PIDs after verifying their commands; ports 3743/4943 are clear. |

## Actions and smoke coverage

Added or changed shared actions:

- A-13 inviteUser accepts an optional employee person for the ESS person picker.
- E-3 readDeviceWorkCodeHistory reads old/new code, actor visibility, and reason; added its catalogue row and smoke.
- P-2 runPayroll/runPayCycle fall back to the visible run row when the response omits its sequence.
- P-6 readInstallments supports keepOpen for visible history evidence; the recovery-history smoke now checks the active frozen payment version on the prepared cycle fixture.
- P-9 inspectAdvanceWindowOptions reads the visible picker options; added its smoke.
- S-1 readLeaveBalances and the s1-leave-balance test ID were added; added the S-1 action smoke.
- Wired the new smoke cases into actions/smoke.ts and updated tools/e2e/ACTIONS.md.

Targeted smoke results: E-3 history PASS; P-9 picker PASS; P-6 history PASS; S-1 balance PASS at 10.50 (the separate missing-label product issue remains). Product changes were limited to adding the required S-1 data-testid in app/src/pages/portal/S01EmployeePortal.tsx and app/src/testids.ts.

## Data and metrics

Source snapshots used:

- tajwal_qa_maint05_202605_snap_world2
- tajwal_qa_shut0405_202605_snap_world
- tajwal_qa_cemo_202607_snap_world_wc

Lane-owned databases (all use the required tajwal_qa_gfvc_ prefix): tajwal_qa_gfvc_adv, tajwal_qa_gfvc_advpay, tajwal_qa_gfvc_advready, tajwal_qa_gfvc_after_full_import, tajwal_qa_gfvc_after_g62_code, tajwal_qa_gfvc_code, tajwal_qa_gfvc_proration, tajwal_qa_gfvc_proration_after_legacy_control, tajwal_qa_gfvc_proration_after_policy, tajwal_qa_gfvc_proration_after_s1, tajwal_qa_gfvc_proration_april, tajwal_qa_gfvc_proration_full_year, tajwal_qa_gfvc_sick, tajwal_qa_gfvc_sickpay, tajwal_qa_gfvc_sickpay_after_leave, tajwal_qa_gfvc_smoke.

The derived April and full-year clones inherit the UI-set annual policy; each changed only the contract start date. All owned stacks are stopped. No listener remains on ports 3743 or 4943. QA databases were left in place for orchestration cleanup.

Metrics: [lane-metrics.json](data/lane-metrics.json), generated by tools/e2e/bench/lane-metrics.mjs. The run folder has 52 scripts, 59 named shared actions used, and 149 screenshots / 43 traces / 48 data files. Wall time, model, and relay command counts are unavailable, not zero.
