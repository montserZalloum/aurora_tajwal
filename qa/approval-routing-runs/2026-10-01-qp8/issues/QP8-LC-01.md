# QP8-LC-01 — CLOSED / harness: initial post-completion save was 0 → 0

**Status:** Closed as a product issue; retained as a harness correction record.  
**Class:** harness  
**Severity:** n/a  
**Roles:** project manager (T-8 correction), preparer (T-2 verification), payroll readiness (P-11)

## Reproduction

1. Sign and route the C-01/D-003 daily sheet for 2026-08-05 through T-2, T-16, and external C-1 until the approval chain completes.
2. As the project-manager role, use T-8 to lower one worker's hours below device time, with a valid correction reason. The T-8 request succeeds (HTTP 200) and saves a `correction` adjustment.
3. Read the day in T-2 and the August 2026 period in P-11; try to resubmit from T-2.

## Expected

Per the Lane C U6 rule in `oracle.md`, changing a completed day returns its sheet to the preparer with a diff against the approved snapshot. P-11 and invoice preview must block that day until a new approval cycle completes.

## Initial Lane C result

The script selected the first worker alphabetically on 2026-08-05. Read-only SQL in `tajwal_qa_e2e_qp8_after_lane_c_u6_invalidated` showed `device_seconds = 0` and the saved correction was `from_seconds 0 → to_seconds 0`. T-2 remained «مقفل» and the approval stayed completed because no fingerprinted content changed. That behavior is the expected X6 no-op, not a product defect. The generic invoice blocker could not be attributed to that no-op.

## C3 retest

The guarded read-only selector chose a worker on the completed day with positive device seconds and a target below both device time and current payable seconds. T-8 saved the correction and SQL read-back confirmed payable seconds changed from 28,800 to 27,900 against 28,971 device seconds before workflow checks.

T-2 showed «تغيّر بعد اكتمال الاعتماد» and the approved-to-corrected worker diff (8.0 → 7.7 hours, rendered to one decimal). P-11 listed 2026-08-05 as `returned`; B-2 preview carried one `returned` approval reason while the day was invalidated. The preparer resubmitted through T-2, then T-16 and C-1 approved the chain. The active cycle completed; the P-11 day row and invoice `returned` reason count both cleared. One unrelated month-wide invoice approval blocker from other source reasons remained.

X6 used the UI to save identical 0 → 0 content on a completed day. The T-8 request returned HTTP 200, payable seconds remained 0, T-2 stayed «مقفل», and approval stayed completed.

## Orchestrator reclassification (1 Oct 2026)

The first U6 scenario result remains a harness failure: the data selector chose the zero-device worker and produced a no-op. The corrected scenario selects positive device/payable seconds and asserts the payable read-back changes before judging the workflow. The full transition evidence is in `screenshots/u6-*`, `traces/u6-*.zip`, and sanitized `data/lane-c3-outcomes.json`, with snapshots `tajwal_qa_e2e_qp8_after_lane_c_u6_invalidated` and `..._u6_reapproved`. X6 evidence is in `screenshots/x6-identical-save.png` and `screenshots/x6-still-approved.png`. No product defect remains filed under LC-01.
