# Findings — Cementra Other May 2026

Attempt 2 is the verdict basis. Attempt 1 is preserved in [`findings-attempt1.md`](findings-attempt1.md); its 402 unpaid OT hours and zero approvals arose from the department-head A-17 requester path and are not attempt 2 payroll evidence.

## G-75 — A-17 requester options exclude department-scoped department heads

**Class:** product · **Status:** accepted and filed by the lane owner at merge · **No new G-id proposed.**

In A-17, the requester picker (`GET /api/overtime-authorizations/requester-options`, `requester-options.ts`) and the POST `requested_by` validation (`assertCreateReferencesResolve`) both call `scopedStaffRequesterAccountQuery`, which calls `scopedByLegalEntity(..., 'ua.legal_entity_id')` in `authorisation-support.ts:47-83`. Requesters are therefore filtered by legal-entity scope only. A `department_head` has `attendance.ot_authorisation.manage`, but a department-scoped department head sees no requester and cannot submit even through the API. This blocks the department-head OT authorization path; the workaround is another role holding the permission with entity scope. G-29's account seed is correct: PD-739 keeps the department head department-only.

Attempt 1 showed the refusal before POST and saved no authorization rows: [`attempt 1 authorization`](data/stage2-cemo05-overtime-authorizations.json), [`requester scope read-back`](sql/1791971324537-stage2-cemo05-a17-requester-scope-blocker-readba.txt). Attempt 2 followed the requested workaround: U-140, the entity-scoped `project_manager`, authorized exactly 51 workbook-derived contract-day items /402 h requested by `QA-CEMO05-SUPERVISOR`. All 51 records have the reason code and attachment; the read-back shows 51/51 T-7 items resolved with `authorisation_attached`: [`attempt 2 authorizations`](data/stage3-cemo05-overtime-authorizations.json), [`OT read-back`](sql/1791973842208-stage3-cemo05-a17-final-ot-auth-readback.txt), [`T-7 closure`](sql/1791973917513-stage3-cemo05-t7-ot-closure-readback.txt). The idempotent retry created no duplicates.

## Existing findings and checks

| G-id / observation | Attempt 2 evidence and classification |
|---|---|
| G-28 — Jordan-2026 tax workaround | Environment. O04 P carries 8.40 JOD tax; the labelled brackets are unconfirmed. No statutory tax claim is made. [`tax seed`](data/workaround-tax-brackets.json), [`payslips`](system/payslips-r2.json) |
| G-48 — SS assessment pot | Not reproduced. O02/O04/O06 each read back pot = registered wage 290 JOD and employee share 21.75 JOD once on primary P; `pot_below_actual` warnings are present. [`payslip/SS read-back`](sql/1791974409841-stage3-cemo05-payslip-ss-advance-readback.txt) |
| G-49 — advance binding across recomputes | Not retested. Attempt 2 restored `_snap_imported` with no prior P-2, then ran exactly one audit compute; no recompute occurred. [`run`](data/stage3-cemo05-p2-run.json) |
| G-50 — missing SS wage bounds | Setup condition addressed: P-8 bounds were entered before the single P-2; readiness found one effective bound. [`preflight`](data/stage3-cemo05-p2-preflight.json) |
| G-58 — four-decimal allowance storage | Existing precision behavior read back as exact amount vs stored four-decimal line amount. Residuals from the exact rule are at most 0.00016774 JOD person-aggregated and below 0.0001 JOD per contract; no 2-decimal cash impact in this run. The BA29/BA31/BA38 workbook-vs-rule choices remain owner-ruling-needed. [`money classifications`](data/stage3-cemo05-money-line-classifications.csv), [`payslips`](system/payslips-r2.json) |
| G-62 — create-time device work code | Existing workaround retained from stage 1: `CEMO-P` / `CEMO-S` are sent through the E-3 API create path; no contract amend was used. [`world`](system/world.json) |
| G-63 — A-9 dry-run does not price daily-wage cohort | Existing limitation. May was selectable in the dry-run screen; there was no effective-date override. The dry-run reported `effective_from=2026-10-14`, `period_before_effective`, and skipped all 12 subjects. Activation preview accepted 1 May. [`site-rule read-back`](data/cemo05-site-rules-readback.json) |
| G-64 — daily-wage PH overlay | Not reproduced. The p0 national calendar and site application read-back do not classify May dates as PH; no client calendar/recognition/PH kind was created; attendance has 0 holiday hours. [`world`](system/world.json), [`attendance`](system/attendance-r2.json) |
| T-7 over-16-hour count | Uncertain. The one overview reports count 1 while the UI list and SQL detail read-back report 0; there is no item text, subject, contract, or date from which to infer a product cause. [`queue read`](data/stage3-cemo05-queue-read.json), [`queue SQL`](sql/1791973917489-stage3-cemo05-t7-open-queue-readback.txt) |
| T-7 aggregate open count | Uncertain. The overview aggregate says 0 open while the one UI and SQL item list each contain 22 open period-level roster mismatches. The rows themselves are classified as source/input variance; no second read was made and no product claim is filed. [`queue read`](data/stage3-cemo05-queue-read.json), [`queue dispositions`](data/stage3-cemo05-queue-dispositions.csv) |
| Audit P-2 before sheet approvals | Designed behavior. PRD §1940 / PD-656 permits calculations and audit/post-audit runs before chain completion; the full chain gates department close, payment-run start, and freeze. Attempt 1 had 31 open sheets and readiness had no blocker; that audit run was allowed by the written gate. |

## Other non-PASS classifications

- The four-decimal stored allowance amounts differ slightly from exact ÷31 values; the exact and stored values are present in the payslip read-back. This is tracked as existing precision behavior, with the BA override choice still open; it is not proposed as a new G-id.
- O02 P has a negative contract-level net (−15.8146 JOD), but O02's combined P+S net is +201.3708 JOD. The advance recovery is person-level under the owner ruling, and INV-12 uses person-level net; no person is halted and no negative person total was found.
- O02's contract-level advance source split (P 150 / S 50) differs from the ruled person-level posting (P 200 / S 0); the person total is correct. Classified as input/ruling, not product.
- SALARY AV includes all row hours × rate while AW is blank/zero. The written-rule split (basic vs OT) and the system amounts match; this is a source line-presentation inconsistency.
- The first attempt-2 authorization helper completed API writes and then hit a run-script `ReferenceError` in its final summary. The idempotent rerun verified the 51 existing rows without creating duplicates. This is harness-only; the failure did not change authorization state.

No new product gap is proposed from attempt 2. Apart from G-75, there is no product claim without a read-only database cause read-back.
