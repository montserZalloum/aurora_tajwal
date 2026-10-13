# GX-B1 P-2 refusal: client-final classification remains stale

**Case:** P-2 first July audit run, 2026-10-13 14:18:08 UTC
**Role:** U-104, owning payroll accountant
**Class / severity:** Product / high

Expected: P-2 should price July using the latest approved client-final attendance and classification values. PD-702 says system recomputes preserve those values and payroll continues to read them. The active, effective Phosphate payroll matrix was configured for the written attendance-type rest-day rates before this first P-2.

Actual: the UI/API refused run creation with HTTP 409 `ClassificationIncomplete`; details were missing=0, stale=160, halted=0, unassessed_days=0, total_gaps=160. No payroll run, sequence, or payslips were created. The retry after the one-process guarded API restart reproduced the same refusal. This is a pre-run refusal, not a halted version.

The guarded alias-only SQL read-back found 160 July classification records, all classified and client-final. All 160 retain system rule-set version 1 while the effective rule-set version is 2; classifier version is 2 in both stored and current data. Eight attendance-bearing aliases account for all 160 records; E16, E27, and E40 have no July attendance rows. The completed rule-activation refresh has record_count=0, changed=0, unchanged=0, halted=0, locked_skipped=0, and client_final_skipped=160. The cohort has 31 distinct July daily sheets with a latest completed approval. The month currently has 0 payroll runs and 0 payslips. Aliases E16, E27, and E40 have no July attendance rows; the other eight aliases account for all 160 rows. Open owner-question values and actual payroll money remain unavailable because P-2 did not create a run.

Likely cause: coverage freshness marks an open-period day stale when its stored system rule-set version differs from the currently effective version (`api/db/migrations/1190_classification_run_subset_scope.sql:102-107`). The refresh path deliberately skips completed client-final days (`api/src/kernel/approval/client-final-attendance.ts:112-128`; skip count added in `api/db/migrations/1186_client_final_classification_skip.sql:1-12`), while the coverage gate has no matching final-day exemption. The preserved approved rows consequently remain stale after a successful refresh.

Impact: July P-2 cannot start, blocking the dependent payroll-sourced adjustment/recompute, advance recovery, freeze/settlement, and close checks. Billing start remains independently possible: the separate July probe completed an empty run, and its scope is under review, so the post-payroll billing proof remains blocked.

Rulings: `docs/phases/DECISIONS.md:967` (PD-701) says client-final attendance has no post-final correction or return path; `docs/phases/DECISIONS.md:968` (PD-702) says system recomputes preserve client-final classification and payroll reads approved values. No reopen or reapproval attempt was made.

Evidence: `gx-b1-first-p2-refusal-repro.json`; alias-only read-back `gx-b1-classification-alias-root-cause.json` and SQL output `sql/1791901598200-gx-b1-classification-alias-root-cause-readback.txt`; privacy-safe UI proof `screenshots/qb1-p2-july-classification-refusal-masked.png` with metadata `gx-b1-p2-masked-refusal-screenshot.json`. The new screenshot is a native Playwright viewport clip at x=0, y=65, width=1190, height=720; this forensic crop omits the global account header and sidebar identity card while preserving the red refusal, selected July period, and empty payroll-run list. Original screenshots and traces remain local and unaltered; the original full trace is 1.8 MB and must not be committed under the lane size rule.
