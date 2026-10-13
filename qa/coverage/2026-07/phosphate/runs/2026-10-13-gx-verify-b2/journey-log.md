# GX-B2 business journey log

One row per requested case; mechanical action records remain private archived evidence.

| Case | Owning role / witness | Expected and actual outcome | Verdict / class | Evidence |
|---|---|---|---|---|
| G-57 | U140 project manager; DERIVED dated chains | Reasoned optionality/reorder saves audited once; existing instance pinned; new dates follow new versions; missing reason UI/API refused422 | PASS | data/gx-b2-chain-g57-g25-g30.json; data/a14-missing-reason-smoke.json |
| G-16 | HR without T6; HR/supervisor with T6; July7 DERIVED | Guidance-only versus person/day link; T6 selects expected worker/day; typed editor opens; read-only recapture preserves clocks/state | PASS | data/scopeux-g16-readonly-recapture.json |
| G-29 | Seeded QA personas; selected entity and two clients | QA-B2-CLIENT identity/role verified via auth/me; selected-client C-1 read shows one completed row; other-client read returns403; second-entity HR/payroll witness unavailable; requested department residual not reproduced/owner question | BLOCKED / environment-setup (partial witnesses PASS) | data/scopeux-g29-role-witnesses.json; data/scopeux-g29-client-boundary.json |
| G-30 | Linked client representative; DERIVED July2 | Approval200; same-document UI completion; fresh C1/C2 same hashed sheet key completed without decision controls | PASS | data/gx-b2-chain-g57-g25-g30.json |
| G-23 | U140 project manager; DERIVED D01 monthly roster item | Product acceptance changes same open item0→22560 in SQL/T7; original174 resolved evidence unchanged; no open overtime variant | PASS / available roster variant | data/gx-b2-g23-queue-refresh.json; data/scopeux-g23-final-recapture.json |
| G-25 | U121 preparer; five empty DERIVED department-days | All ready and signed200; five measured readiness/sign wall times retained; no workforce/SLA claim | PASS | REPORT.md timing table |
| G-24 / PD714 | Older representative offboard; zero-holder clone; fresh linked invite | Warnings and waiting route; PAYMENT409/unapproved_days; billing excludes pending row; B2 preview blocks; same July7 chain completed by fresh rep. Exact issue HTTP branch unavailable; optional role edit not applicable | BLOCKED / environment-setup | data/gx-b2-g24-no-holder.json; run/sql/g24-final-readback-after-smokes.txt |
| G-03 / PD684 | Returned HR holder with T2 manage; DERIVED typed D02/device D01 | T2 API unlocked but UI locked/no editor. Independent T16 edit/resubmit200; source device clocks intact; clean fresh repro | FAIL / product Medium GX-B2-N02 | data/gx-b2-n02-finding.md; data/scopeux-gx-b2-n02-full-trace.json |

| Decision / observation | Disposition | Evidence |
|---|---|---|
| Written rest-day matrix | CONVENTION before first P2: Phosphate site AND type monthly1.50/shifts1.25/daily1.00, July1 | data/gx-b2-oracle.json; data/scopeux-a10-whole-july.json |
| Original monetary observation | BLOCKED / environment-setup: ClassificationIncomplete409; client-final160 rows skip refresh; no main payroll run/slip; eleven nets unavailable, not0 | data/gx-b2-payroll-observation.json; data/gx-b2-classification-run-smoke.json |
| Completed client card label | Additional product Low GX-B2-N01: completed/no controls but text awaits another station | data/gx-b2-n01-finding.md |
