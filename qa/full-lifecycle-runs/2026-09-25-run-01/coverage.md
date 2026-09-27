# Coverage: full-lifecycle run 01 (QA-PHX, July 2026)

Status vocabulary: **PASS / FAIL / BLOCKED / NOT RUN / UNVERIFIED**. A verdict of PASS requires three things: the visible result, persistence after reload or navigation, and a business assertion confirmed read-only.

The stage tables were rebuilt by the orchestrator on 26 Sep. The Lane C executor deleted this file while rewriting it and then lost API access (Codex 401). The Lane B content was recovered from its transcript; Lane C and the corrections were added after review.

## Preparation (Lane A)
| Preparation | Status | Evidence |
|---|---|---|
| Isolation guard, negative proof against `tajwal_dev`, isolated DB and seed | COMPLETE | [guard-db.sh](scripts/guard-db.sh), [qa-run.sh](scripts/qa-run.sh), [scope-and-environment.md](scope-and-environment.md), [journey-log.md](journey-log.md) |
| QA API (3100) and app/proxy (4273) | COMPLETE | [scope-and-environment.md](scope-and-environment.md) |
| Cohort, pseudonymized import and independent oracle | COMPLETE | [source-manifest.md](data/source-manifest.md), [qa-dataset.json](data/qa-dataset.json), [expected-values.md](data/expected-values.md) |
| Oracle conditional variants (after the orchestrator's adversarial review) and repeatability | COMPLETE | [oracle.py](scripts/oracle.py); byte-identical re-runs recorded in the journey log |
| Secondary isolation check: `tajwal_dev` before/after | PASS | Person, contract, import-batch and payroll-run counts are unchanged. One new dev client (`CL-RQM`, 13:57 UTC) belongs to a concurrent training session, not this run: the QA client is `QA-PHX` and exists only in the QA DB. The private snapshots are in `tajwal-qa-work/private/`. |

## Journey stages
| Stage | Verdict | Evidence | Reason |
|---|---|---|---|
| B01 login (4 roles) | PASS | [B01 results](data/B01-login-results.json) | U-152, U-133, U-104 and U-140 logged in; landing and sidebar persisted after reload. |
| B02 organisation (U-152) | PASS | [client/contract](screenshots/B02-client-contract-persisted.png), [site/dept](screenshots/B02-site-department-persisted.png), [DB](data/B02-readonly-verification.json) | Client, commercial contract, site, department, title and grade were created and persisted, and appeared downstream. |
| B03 people (U-133, E-7) | PASS with alternative path | [E-7 alternative](screenshots/B03-E01-alternative-persisted-E7.png), [DB](data/B03final-readonly-verification.txt) | All four were approved. The QA-E01 original draft is stranded ([E2E-001](issues/E2E-001.md)). Harness retries created two extra QA-E03 persons, which were isolated with no downstream records. There was no duplicate-name cue ([E2E-005](issues/E2E-005.md)). |
| B04 contracts (U-133, E-3) | FAIL | [unit label](screenshots/B04-rate-unit-hourly.png), [DB](data/B04-final-readonly-verification.txt) | All four contracts persisted as entered, but the business assertion fails: the stored unit (hourly) contradicts how payroll uses the number ([E2E-006](issues/E2E-006.md)). |
| B05 roster (U-152, R-1/R-2/R-3/R-5/R-7) | PASS | [R-7 July المطلوب](screenshots/B05-r07-july-required-hours.png), [B05 results](data/B05-results.json) | المطلوب 168 / 204 / 168 / 168 equals the source Roster rows 5/11/4/4. Shift clock windows are a QA-derived assumption. |
| B06 device and badges (U-152 A-15; U-133 E-4) | PASS | [B06 results](data/B06-results.json) | The device and four badges persisted; the QA-E03 extras have none. |
| B07 import (U-152, T-5) | PASS | [preview](screenshots/B07-xlsx-preview.png), [B07 results](data/B07-results.json) | 142 punches imported, 140 resolved to people. The 2 unresolved are QA-E04 repeat punches, collapsed by design. Re-upload gave a duplicate warning, and the second confirmation was withheld. |
| B08 automatic classification | PASS | [B08 results](data/B08-results.json) | No manual trigger. The request completed about 140 ms after confirmation: 67 records, 0 halted. |
| B09 review (T-6/T-7/T-2) | PASS | [T-7 OT actions](screenshots/B09-T7-unauthorised-OT-actions.png), [T-2 E03](screenshots/B09-T2-E03-out-of-roster-after-reload.png) | QA-E03's four out-of-roster days were accepted on source evidence (الدوام row 16). OT was not authorised. |
| B10 targeted checks | FAIL | [B10 results](data/B10-results.json) | A duplicate client code gets a generic server error ([E2E-003](issues/E2E-003.md)). U-140 seeing all clients matches the authz matrix and is a requirements question, not a defect ([E2E-002](issues/E2E-002.md)). Refreshing clears an unsaved form, as expected. |
| B11 attendance checkpoint AC-1 | FAIL | [attendance-checkpoint.md](data/attendance-checkpoint.md), [DB](data/B11-readonly-verification.json) | Roster, المطلوب, worked days, actual hours, the absence (E02 29 Jul), accepted rest days (E03) and roster-assisted pairing (E04 22 Jul) all MATCH. Basic/OT/holiday buckets MISMATCH on 23 midnight crossings ([E2E-004](issues/E2E-004.md)). |
| C01 payroll run (U-104, P-2) | FAIL | [C01 results](data/C01-results.json) | July was reachable. audit, post_audit and payment all ended `halted`; 12/12 slips are `ss_pot_missing` ([E2E-007](issues/E2E-007.md)). |
| C02 payslip review (P-4, «لماذا هذا الرقم؟») | PASS | [C02 results](data/C02-results.json), [C02 DB](data/C02-db.json) | All four slips rendered. Trace amounts equal the line amounts, and lines are truncated to 4 dp (PD-20). These are halted previews, not paid slips. |
| C03 payroll comparison | FAIL (inherited) / payroll layer PASS | [payroll-comparison.md](data/payroll-comparison.md) | Product earnings equal the oracle priced on observed attendance for every line of every alias, so the payroll formulas reproduce. Differences from the rules baseline are INHERITED (E2E-004 holiday lines), CONFIG (rest ×1.5 with no site profile) or E2E-006 (unit). SS is 0 (E2E-007). Tax is UNVERIFIED (DD-5). |
| C04 approval and close (P-11) | BLOCKED | [approval refused](screenshots/C04R-U133-approve-result.png), [JSON](data/C04R-approval-evidence.json), [DB](data/C04-db-verification.json) | The U-104 proposal was accepted. 22 OT items were resolved as `accepted_unauthorised` (no authorisation). U-152 applied 4 blocker overrides with reasons. U-133's approval got 409 `no_payment_run`, and the period stays `proposed` ([E2E-007](issues/E2E-007.md), [E2E-008](issues/E2E-008.md)). U-152's approve button was disabled (the close policy's approver is hr). The U-104 self-approval probe is UNVERIFIED because its response was not captured. |
| C05 post-close restrictions | BLOCKED | none | The period never closed (E2E-007). |
| C06 documents | COMPLETE (orchestrator) | [REPORT.md](REPORT.md) | Finished by the orchestrator after the Codex lane lost API access. |

## Prior gaps (background only; none filed on documentation alone)
| Gap id | Prior claim | Run verdict | Evidence |
|---|---|---|---|
| G-01 | A price list cannot be linked at contract creation | NOT REACHED | No price list was needed for this payroll-only cohort. |
| G-03 | No manual pattern authoring | NOT REACHED | R-2 date-range generation reproduced the source roster exactly ([B05](data/B05-results.json)), so manual authoring was not needed. |
| G-05 | No single role can finish the journey | CONFIRMED as design, not filed | The run needed U-152, U-133 and U-104 (authz matrix segregation). |
| G-13 | OT authorisation cannot be created | NOT REACHED | T-7 offers «إرفاق تفويض» (A-17) and `accepted_unauthorised`. No authorisation was saved, because the source has no per-day authorisation evidence ([B09](screenshots/B09-A17-read-only-form.png)). |
| G-17 / G-18 | Approval-chain gaps | NOT REACHED | The only chain exercised was the close policy (legal-entity default: payroll_accountant → hr), which behaved as configured. |
| G-19 | P-2 reaches only 3 months back | REFUTED for this run | July was selectable on 25–26 Sep. The 3-month window exists in code (`payrollMonthsBack(3)`), so July drops off on 1 Oct. |
| QA-117 | An undecided midnight choice does not block the close | CONFIRMED (observation) | The 23 open `midnight_ph_choice` items are `blocks_close=false`. |
| QA-157 | `ss_enrolled_from` is seed-only | CONFIRMED and extended | Reproduced in this run, together with the registered wage, as [E2E-007](issues/E2E-007.md). |
