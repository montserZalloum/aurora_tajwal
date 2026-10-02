# Screen / feature coverage reconciliation: after Full-Lifecycle Run 02

- **Prepared:** 29 Sep 2026. Analysis only: no product code changed, no QA run executed, no DB touched (not even read-only; every DB fact below comes from the runs' own guarded SQL outputs).
- **Baseline:** `qa/screen-coverage-before-run-02.md` (26 Sep, main `1e0d89a`). Its sources were Run 01 and the Run 01 verification only; the two rules-engine runs were **not** in it and are credited here for the first time.
- **Product described:** registry at HEAD `e4e84ab0`. Working-tree edits to `app/src/nav/screens.ts` only retitle R-4 and R-6 (uncommitted, not from this reconciliation).
- **Method:** four read-only reader lanes (Sonnet 5.5) each covered one source family. The orchestrator then re-checked every status change against the journey logs, scripts and data files. Checks included: the A-8 edit (`R02/JL:54`), A-17 create (`R02/JL:380`), the A-20 edit (`RE2/scripts/lane-e-a20-matrix.mjs:28-98`), the P-11 withdraw (`R02/scripts/stage-d411-p11-close-cycle.mjs:131-165`, six `D411-P11-*.png`), the D411 result correction (`R02/JL:716-718`), the D413 guard battery (`R02/JL:722-732`), R-5 splits (`RE1/JL:89-91`) and the oracle file (`R02/data/D2-payroll-vs-oracle.md`). Two lane claims were corrected:
  - "P-11 withdraw is in no script" is wrong: `stage-d411` drives `p11-withdraw`.
  - "A-17 → paid OT unproven" is wrong: R02-E02's 2 h A-17 authorisation is paid at ×1.25 (4.0322) in the May payroll (`D2-payroll-vs-oracle.md` lines 39, 89).

### Evidence roots

| Key | Source | Path |
|---|---|---|
| R01 | Full-lifecycle Run 01 (Phosphate, Jul 2026) | `qa/full-lifecycle-runs/2026-09-25-run-01/` |
| V | Run 01 verification (26 Sep) | `R01/verification-2026-09-26/` |
| RE1 | Rules-engine QA run 01 (26 Sep) | `qa/rules-engine-runs/2026-09-26-run-01/` |
| RE2 | Rules-engine QA run 02 (27 Sep) | `qa/rules-engine-runs/2026-09-27-run-02/` |
| R02 | Full-lifecycle Run 02 main stack (May 2026, CL-07 / ATR / ATR-D02, aliases R02-E01..E04). Stages B (setup), C (attendance), D1 = D00–D17 (E01 chain), D2/D3 = D200–D308 (browser clock pinned to 2 Jun, "A-CLOCK"), D4 = D400–D414 (build `13840b25`, May **closed**) | `qa/full-lifecycle-runs/2026-09-27-run-02/` |
| R02-RT1 | Run 02 retest 1, D500–D528, build `9938efd8`, Aug 2026 cohorts in CEM-D02/D03/D04 | same folder |
| R02-RT2 | Run 02 retest 2, D600–D614, build `450a4504` | same folder |
| GAP | Gap UI retest of E2E-R02-001/003/004/007 + PD-582 (28 Sep, build `cc909cb0`) | `qa/gap-retests/2026-09-28/` |

`JL` means `journey-log.md`, cited with its line number. Scripts are in each source's `scripts/`: R02 uses `stage-*.mjs` plus the `r5/` and `r6/` helpers, RE uses `lane-*.mjs`, GAP uses `stage-g*.mjs`.

### Levels
The levels are the baseline's, unchanged:
- **FULLY EXERCISED:** the primary workflow was driven through the UI, its result was read back, and a DB or downstream check confirmed it. "Tested", not "passed".
- **PARTIALLY EXERCISED:** real UI use, but only part of the function; or the only write was a refusal.
- **VISITED ONLY:** the screen was opened, or a control was seen, with no business action completed.
- **NOT COVERED:** nothing in the UI. Backend specs, SQL and code reading never count.
- **NOT APPLICABLE:** the screen cannot apply to the tested customer shape.

Applied consistently:
- **Post-close guards:** a guard counts as FULLY only when a write was actually submitted and refused, the refusal being the feature, as in the baseline's F-64. A **disabled control observed** is VISITED ONLY.
- **Direct `fetch()` calls:** forced calls inside the page (e.g. the 409 `RuleSetStale`, forced 403s, `/auth/me`) are API evidence and add no UI coverage.

---

## 1. Executive summary

### Screens: 89
That is the 86 registry screens (84 + A-21 `/admin/reason-codes` + R-12 `/roster/coverage-exceptions`, both added after the baseline) plus `/login`, invitation acceptance and `/`.

| Level | Before Run 02 (87) | After Run 02 (89) | Change |
|---|---:|---:|---:|
| FULLY EXERCISED | 15 | **31** | +16 |
| PARTIALLY EXERCISED | 8 | **11** | +3 |
| VISITED ONLY | 6 | **3** | −3 |
| NOT COVERED | 55 | **41** | −14 (incl. new R-12) |
| NOT APPLICABLE | 3 | **3** | 0 |

- **Screens opened at all:** 45 of 89 (**51%**; baseline 29 of 87, 33%). Excluding N/A: 45 of 86 (52%).
- **Meaningfully exercised (FULLY + PARTIALLY):** 42 of 89 (**47%**; baseline 23 of 87, 26%).
- **Never opened by any script or journey log:** 44 registry screens (41 NOT COVERED + 3 N/A). Every one of them is also (nearly) without `data-testid`s.

| Module | Screens | F | P | V | NC | NA | Opened |
|---|---:|---:|---:|---:|---:|---:|---:|
| Shell | 3 | 2 | 0 | 1 | 0 | 0 | 3 |
| A admin | 21 | 12 | 1 | 0 | 8 | 0 | 13 |
| E employee | 10 | 3 | 2 | 0 | 4 | 1 | 5 |
| R roster | 12 | 5 | 0 | 0 | 6 | 1 | 5 |
| T attendance | 15 | 3 | 3 | 0 | 9 | 0 | 6 |
| P payroll | 13 | 6 | 3 | 1 | 2 | 1 | 10 |
| B billing | 7 | 0 | 0 | 0 | 7 | 0 | 0 |
| Portals / notifications / reports | 8 | 0 | 2 | 1 | 5 | 0 | 3 |
| **Total** | **89** | **31** | **11** | **3** | **41** | **3** | **45** |

### Features: 127 rows
The baseline's F-01…F-72 plus 55 new rows (F-73…F-127). The new rows cover the new screens, the rules-engine subflows, the negative-net decision flow, disbursement, and security-relevant subflows the baseline did not split out.

| Level | Baseline rows F-01…F-72: before | Same rows now | New rows F-73…F-127 | All 127 now |
|---|---:|---:|---:|---:|
| FULLY EXERCISED | 26 | **38** | 31 | **69** |
| PARTIALLY EXERCISED | 8 | **12** | 7 | **19** |
| VISITED ONLY | 10 | **6** | 1 | **7** |
| NOT COVERED | 28 | **16** | 16 | **32** |
| NOT APPLICABLE | 0 | 0 | 0 | 0 |

**Biggest change:** the rules engine and the back half of the payroll cycle went from **zero UI coverage to fully exercised**:
- **Rules engine:** A-9, A-10, A-12, A-20, A-21, and A-8 holiday edits.
- **Back half of payroll:** P-4 overrides, the negative-net decision workflow, the P-11 withdraw cycle, P-12 settlement assembly, and P-10 disbursement end to end (void, transmit, recall, hold).

Onboarding reject → resubmit, manual attendance entry and correction (T-1), E-3 amend and allowances, and P-6 advances also moved to FULLY.

Several areas still have no coverage at all: billing, the client portal, approval chains, access-control administration (the A-13 matrix), T-8/T-6 attendance repair, and roster change (R-4/R-6/R-12).

---

## 2. Full coverage matrix

Column "Covered in" names the sources that contributed. "Previous status" is the baseline's (`—` = not in the baseline).

### 2.1 Screen level (89 rows)

#### Shell / authentication
| Screen / Feature | Route | Module | Previous Status | Current Status | Covered In | What Was Tested | Missing Coverage | Evidence | Recommended Next Action |
|---|---|---|---|---|---|---|---|---|---|
| Login | `/login` | shell | FULLY | **FULLY** | R01, V, RE1, RE2, R02, GAP | Form login for U-152/133/104/140 in every run, plus U-121 (R02) and an ESS account (GAP); reload persistence | Wrong password, lockout, logout, expiry mid-action | `R02/JL:1-8`; `GAP/JL:10-13`; `RE2/scripts/lane-b-login.mjs:38-45`; `GAP/screenshots/login-U-152-sidebar.png` | Access-control programme (QP-4) |
| Accept invitation | invite link (`?u=&t=`) | shell | NOT COVERED | **FULLY** ↑ | GAP | ESS invitation from A-13 opened, password set, «تم تفعيل الحساب», first login lands on S-1 | Expired / reused token, password-rule refusals, staff and external invitations | `GAP/JL:52`; `GAP/screenshots/G04b-accept-invitation.png`, `G04b-accept-success.png`; `GAP/scripts/stage-g04b-a13-ess-continue.mjs:121` | QP-4 negatives |
| Home / landing | `/` | shell | VISITED ONLY | VISITED ONLY | R01, R02, GAP | Landing and sidebar per role | Any landing content | `R02/JL:5-8` | Low |

#### A: Administration and configuration (21)
| Screen / Feature | Route | Module | Previous Status | Current Status | Covered In | What Was Tested | Missing Coverage | Evidence | Recommended Next Action |
|---|---|---|---|---|---|---|---|---|---|
| A-1 Clients and commercial contracts | `/admin/clients` | admin | FULLY | FULLY | R01, V | Unchanged: create client and contract, duplicate-code 409. Run 02 reused seeded CL-07 | Commercial terms, price list, invoice template, special-month face, archive | Baseline evidence | Billing programme (QP-6) |
| A-2 Sites and departments | `/admin/sites` | admin | FULLY | FULLY | R01, GAP | GAP: «تغيير البروفايل» on existing site CEM → CHECKOUT with a reason; SQL `site.profile_id` + audit | Profile chosen **at site creation** (planned for Run 02, never done); department dates; out-of-contract flag; geo | `GAP/JL:20,25`; `GAP/screenshots/G01-a2-change-profile-form.png`, `G01-a2-change-profile-after.png` | QP-5 (profile effect on pay) |
| A-3 Work packages and POs | `/admin/work-packages` | admin | NOT COVERED | NOT COVERED | none | none | All | Never opened | QP-6 |
| A-4 Price lists | `/admin/price-lists` | admin | NOT COVERED | NOT COVERED | none | none (A-12 flags 95 `missing_price_list_item` warnings in every run) | All | Never opened | QP-6 |
| A-5 Job titles and grades | `/admin/job-titles` | admin | FULLY | FULLY | R01 | Unchanged | Dated salaries, billable flag | Baseline | none |
| A-6 Lookups | `/admin/lookups` | admin | NOT COVERED | NOT COVERED | none | none. Since PD-571 the SS and advance **reason lists live here** and are empty until an admin adds them | Reason lists for SS / advances, banks, exchange houses, allowance types | Never opened | QP-9, but add one SS-reason entry to QP-2 |
| A-7 Leave types | `/admin/leave-types` | admin | NOT COVERED | NOT COVERED | none | none | All | Never opened | QP-2 |
| A-8 Holiday calendar | `/admin/holidays` | admin | NOT COVERED | **FULLY** ↑ | R02 | U-152: archived 1 May (impact dialog), added and confirmed 26 May, confirmed 25 May and the Eid block 27–30 May, set CL-07 recognition = as_holiday; reload + SQL. Downstream: R-3 pattern days matched source (0 differences); May payroll priced PH work = source | Un-confirm / un-archive, edit name or date, recognition for other clients, holiday blocks beyond confirm | `R02/JL:19,34,41,54`; `R02/screenshots/B01-A8-*.png`; `R02/data/B01-holidays-readonly-verification.txt`; `R02/scripts/stage-b01-holidays.mjs` | Regression candidate |
| A-9 Rule-set versions | `/admin/rule-sets` | admin | NOT COVERED | **FULLY** ↑ | RE1, RE2, R02, GAP | Fork (~12), diff tab, dry run trigger + report, completeness gate, activation with reason and author ≠ activator (~14 real activations with payroll effect proven to the cent), delete draft, stale banner and 0-change rebase, backdated activation (PD-582) with months-to-recompute preview | Rebase conflict shown in the UI; activation where a closed period is in scope (`closedPeriodsSkipped` always 0); re-activating an old version as rollback; refusal of a backdate through a closed month (no fixture) | `RE2/JL:94-336`; `RE2/data/C-cycles.md`, `C-stale.md`; `R02/JL:59,124,158`; `GAP/JL:92-126`; `GAP/screenshots/G09c-activation-*.png` | QP-5 closed-period cases |
| A-10 Rules editor | `/admin/rule-editor` | admin | NOT COVERED | **FULLY** ↑ | RE1, RE2, R02 | Create, edit in place, archive a rule; parameter validation (bad values blocked, no POST); unsaved-changes guard; 13 ATR rules authored in R02 | Only `department` targeting ever applied; 22 of 26 rule kinds never activated; `grace_policy` 241 blocked with no visible error | `RE2/data/B2-02-re001-re002-re003.json`, `D-R2005-*.json`; `R02/JL:83`; `R02/data/B04-rule-save-responses.json` | QP-5 |
| A-11 Site profiles | `/admin/site-profiles` | admin | VISITED ONLY | **FULLY** ↑ | R01, RE1, RE2, R02, GAP | R02: clone refused 404 (E2E-R02-001). GAP: clone MAINT (26 = 26 rules), apply MAINT to ATR with a reason, blank reason refused client-side, SQL `profile_id` + audit | Edit a profile; the applied profile **governing payroll** (apply creates a draft; activation not retested) | `R02/JL:57`; `GAP/JL:18-24`; `GAP/screenshots/G01-a11-*.png`; `GAP/data/G01-*-readonly-verification.txt` | QP-5 (F-86) |
| A-12 Configuration completeness | `/admin/completeness` | admin | NOT COVERED | **FULLY** ↑ | RE1, RE2, R02, GAP | Check run by author, report read, acknowledge by activator, activation gate unlocks; stored codes checked by SQL | 8 errors / 95 warnings never worked; error-resolution links; close-blocking behaviour | `RE1/data/B07-completeness.json`; `R02/JL:101,118,158`; `R02/screenshots/B05-A12-*.png`, `B08-A12-*.png` | QP-5 (F-85) |
| A-13 Users, roles and permissions | `/admin/users` | admin | NOT COVERED | **PARTIALLY** ↑ | R02, GAP | R02: invite form probed (no person link, E2E-R02-004). GAP: ESS invite blocked without a person, linked to R02-E02, duplicate refused (message hidden behind the dialog, GAP-001), relink E02→E03→E02 with a reason, row shows the linked person | **Role matrix, data scope, field visibility, deactivate / reactivate, custom roles, staff invites** | `R02/JL:334`; `GAP/JL:39-65`; `GAP/screenshots/G04-*.png`, `G04d-dup-invite-refused.png` | **QP-4** |
| A-14 Approval chains | `/admin/approval-chains` | admin | NOT COVERED | NOT COVERED | none | none | All | Never opened | QP-8 |
| A-15 Devices | `/admin/devices` | admin | FULLY | FULLY | R01 | Unchanged (Run 02 had hours-only attendance, no device) | Edit, move, retire | Baseline | QP-1 incidental |
| A-16 Tags | `/admin/tags` | admin | NOT COVERED | NOT COVERED | none | Tag **picker** inside A-10 listed 8 live tags; the screen was never opened | Tag catalogue, membership, tag-targeted rule | `RE2/JL:123` | QP-5 |
| A-17 OT authorisations | `/admin/ot-authorisations` | admin | VISITED ONLY | **FULLY** ↑ | RE2, R02 | RE2: 3 creates (person-period), pickers vs SQL, requester column, empty-state link to A-21, closed-July create / spanning / revoke → 409 `PeriodClosed`. R02: person-day authorisation (2 h, derived case, reason QA-OT-01, PDF) and reload + SQL; **the 2 h are paid ×1.25 = 4.0322 in May payroll**. R02 D413: post-close create → 409 | Attaching from a T-7 item («إرفاق تفويض»); successful revoke of an open authorisation; department / date-range scopes; non-derived case | `RE2/JL:433-457`; `RE2/data/E-A17-*.json`; `R02/JL:380`; `R02/data/C08-a17-derived-result.json`; `R02/data/D2-payroll-vs-oracle.md` (lines 39, 89); `R02/screenshots/D413-A17-after-submit.png` | QP-1 (T-7 attach) |
| A-18 External users and delegations | `/admin/external-users` | admin | NOT COVERED | NOT COVERED | none | none | All | Never opened | QP-4 / QP-8 |
| A-19 Queue SLAs and escalation | `/admin/queue-slas` | admin | NOT COVERED | NOT COVERED | none | `queue_sla` was drafted only as an A-10 rule kind; the screen was never opened (`R02/JL:501` "A-19" is a scenario label) | Timeouts, escalation target, **which kinds block close** | `RE2/data/B-retests.md` item 10 | QP-1 / QP-5 |
| A-20 Travel matrix | `/admin/travel-matrix` | admin | NOT COVERED | **FULLY** ↑ | RE2 | Live sites vs SQL; CEM×GLD 187→199 saved and restored via the UI; SQL `updated_by` | Geo-impossibility queue effect in T-7 | `RE2/JL:433`; `RE2/data/E-A20-matrix.json`; `RE2/scripts/lane-e-a20-matrix.mjs:28-98` | QP-9 (low) |
| A-21 Reason codes (new) | `/admin/reason-codes` | admin | — (new screen) | **FULLY** | RE2, R02 | Add `QA-OT-01` (domain `overtime_authorization`) in both; U-140 sees no create control; unblocked A-17 | Edit / retire (no such control exists); other domains | `RE2/data/E2-A21-add-code.json`; `R02/JL:310`; `R02/scripts/stage-b13-a21-reason.mjs` | none |

#### E: Employees and identity (10)
| Screen / Feature | Route | Module | Previous Status | Current Status | Covered In | What Was Tested | Missing Coverage | Evidence | Recommended Next Action |
|---|---|---|---|---|---|---|---|---|---|
| E-1 Employee register | `/employee/list` | employee | PARTIALLY | PARTIALLY | R01, V, R02 | Search per alias after reload; rejected person absent; row → E-2 / E-3 navigation | Filters, status display, job-number F3 search, export | `R02/JL:168`; `R02/data/B10-e1-readback-summary.json` | Low |
| E-2 Employee file | `/employee/file` | employee | PARTIALLY | PARTIALLY | R01, V, R02 | + SS enrolment and registered wage at onboarding time (B11, D03); + disbursement destination bank/cash per alias (B14, D05) | Basic data (hire-date reason edit), identifiers, documents and tags tab, fingerprint exemption, masked fields, wallet / exchange on E-2 | `R02/JL:191,323-330,459-463`; `R02/screenshots/B14-E2-*-after-reload.png`, `D05-E2-*-after-reload.png` | QP-2 / QP-4 (masked fields) |
| E-3 Contracts | `/employee/contracts` | employee | PARTIALLY | **FULLY** ↑ | R01, V, R02, R02-RT1, R02-RT2, GAP | Create (monthly, C-only, OT-eligible); **successful amend** at start of month (RT2 PASS) and mid-month (RT2: #020, predecessor's days unpaid); recurring allowance add / amend / end / overlap refusal (GAP) and personal allowance (RT1 / RT2, #021); closed-month amend → 409 `PeriodClosed` (D413) | **End contract**; concurrent contracts / dual pricing; **UI retest of the #020/#021 fix `e4e84ab0`** | `R02/JL:191,448-454,787-789,996-1015,732`; `R02/data/D609-amend.json`, `D612-amend-allowance.json`; `GAP/JL:27-36` | **Retest #020/#021 first** (QP-2) |
| E-4 Badge ID mapping | `/employee/id-mapping` | employee | FULLY | FULLY | R01 | Unchanged (no device data in Run 02) | Unresolved-badge resolution and auto-reprocess | Baseline | QP-1 |
| E-5 Duplicate merge | `/employee/duplicates` | employee | NOT COVERED | NOT COVERED | none | none | All | Never opened | QP-9 |
| E-6 Financial account | `/employee/financial-account` | employee | NOT COVERED | NOT COVERED | none | none | Advances / trust / leave balances view | Never opened | QP-2 |
| E-7 Field onboarding | `/employee/field-onboarding` | employee | FULLY | FULLY | R01, V, R02 | + 4 drafts with documents and OCR, submit, approve; **reject with reason** (B09); **correct + resubmit** (D01, U-121) then approve (U-133) after fix `f56b485f` | National-ID path, OCR-accepted fields, duplicate-name cue (E2E-005) | `R02/JL:160-161,426-437`; `R02/screenshots/B09-*`, `D01-E01-approved-after-reload.png` | Regression candidate |
| E-8 Mobilisation | `/employee/mobilization` | employee | NOT COVERED | NOT COVERED | none | none | All | Never opened | QP-9 |
| E-9 Opening balances | `/employee/opening-balances` | employee | NOT APPLICABLE | NOT APPLICABLE | none | none | Cut-over | none | Migration scenario only |
| E-10 End of service | `/employee/end-of-service` | employee | NOT COVERED | NOT COVERED | none | none | EOS computation and settlement | Never opened | QP-2 |

#### R: Roster (12)
| Screen / Feature | Route | Module | Previous Status | Current Status | Covered In | What Was Tested | Missing Coverage | Evidence | Recommended Next Action |
|---|---|---|---|---|---|---|---|---|---|
| R-1 Shift types | `/roster/shift-types` | roster | FULLY | FULLY | R01, R02 | + night shift crossing midnight (QA-R02-N) | Edit / retire | `R02/JL:199-200` | none |
| R-2 Cycles | `/roster/cycles` | roster | FULLY | FULLY | R01, RE1, RE2, R02 | + 4 source-exact 31-day cycles; re-anchored cycles (RE) | Cycle edit, regenerate over existing | `R02/JL:224-227` | none |
| R-3 Patterns | `/roster/patterns` | roster | VISITED ONLY | **FULLY** ↑ | R02, RE1, RE2 | Generated May patterns read back: 31 days per alias, source and calendar differences = 0, PH-on-OFF → rest | Authored (manual) pattern, duplicate detector, manual day edit | `R02/JL:246-249,308`; `R02/data/B12-pattern-day-summary.json` | QP-7 |
| R-4 Yearly plan | `/roster/yearly-plan` | roster | NOT COVERED | NOT COVERED | none | none | All | Never opened | QP-7 |
| R-5 Assignment timeline | `/roster/assignments` | roster | FULLY | FULLY | R01, V, RE1, RE2, R02 | + split an open assignment at 1 Sep onto a new pattern (RE1, SQL-confirmed); assign and close at month end (R02) | **Mid-month** split with المطلوب re-read; overlap refusal | `RE1/JL:89-91`; `R02/JL:250,265,306-307` | QP-7 |
| R-6 Roster flip | `/roster/flip` | roster | NOT COVERED | NOT COVERED | none | none | Preview and apply | Never opened | QP-7 |
| R-12 Temporary coverage exception (new) | `/roster/coverage-exceptions` | roster | — (new screen, PD-579) | NOT COVERED | none | none | All; a roster change under an exception invalidates it | Never opened | QP-7 |
| R-7 المطلوب view | `/roster/matloub` | roster | FULLY | FULLY | R01 | Unchanged (Run 02 read required hours on T-4, not R-7) | Re-read after a split | Baseline | QP-7 |
| R-8 Special months | `/roster/special-months` | roster | NOT COVERED | NOT COVERED | none | none | All | Never opened | QP-6 |
| R-9 Client roster declaration | `/roster/client-declaration` | roster | NOT COVERED | NOT COVERED | none | none | All | Never opened | QP-6 |
| R-10 Roster variance | `/roster/variance` | roster | NOT COVERED | NOT COVERED | none | none | All | Never opened | QP-6 |
| R-11 Transition days | `/roster/transition-days` | roster | NOT APPLICABLE | NOT APPLICABLE | none | Read-only, populated by R-6 | none | none | Inside QP-7 |

#### T: Attendance (15)
| Screen / Feature | Route | Module | Previous Status | Current Status | Covered In | What Was Tested | Missing Coverage | Evidence | Recommended Next Action |
|---|---|---|---|---|---|---|---|---|---|
| T-1 Monthly grid | `/attendance/monthly-grid` | attendance | PARTIALLY | **FULLY** ↑ | R01, V, RE2, R02 | U-121 entered 31 source days per alias in hours-only mode (incl. zeros) plus one clock-time derived entry; U-152 corrected E03 2 May 10.75→11 h with correction kind + reason, audited; reload + SQL; flowed to T-4 and payroll. Closed-month callout (RE2) and locked cell (D413) seen | Real punch-time edit; correction refused without a reason; U-121 refusal evidence not captured; bulk paste | `R02/JL:352-366,360-364`; `R02/data/C03-t1-*.json`, `C03d-t1-correction-evidence.json`; `R02/screenshots/C03d-T1-E03-*.png` | Regression candidate |
| T-2 Daily sheet | `/attendance/daily-sheet` | attendance | PARTIALLY | PARTIALLY | R01, RE1, RE2, R02 | Out-of-roster acceptance at scale (28 + 9 records, R02; QA-E03 in both RE runs). The control stores no reason | Exception edit, **supervisor sign-off**, reject out-of-roster | `R02/JL:389-398,466`; `R02/data/C12-t2-out-of-roster-result.json` | QP-1 |
| T-3 Weekly sheet | `/attendance/weekly-sheet` | attendance | NOT COVERED | NOT COVERED | none | none | All | Never opened | QP-9 |
| T-4 Employee month | `/attendance/employee-month` | attendance | FULLY | FULLY | R01, V, R02 | + May read-backs after each step (C05/C10/C14/C18, D10) and an oracle comparison (D15) | Multi-contract split; closed-month lock on T-4 (only T-1 checked) | `R02/data/C14-t4-readback.json`, `D15-t4-oracle-comparison.json` | QP-2 |
| T-5 Import console | `/attendance/import` | attendance | FULLY | FULLY | R01, RE1, RE2 | + batch re-run after a rounding activation with the exact predicted effect (RE1); closed-July re-run refused 409 with callout (RE2) | Cleaning-report download, CSV path, partial-overlap second file | `RE1/data/D4retest-sep.json`; `RE2/data/B2-10-closed-period.json` | QP-1 |
| T-15 Import templates | `/attendance/import-templates` | attendance | NOT COVERED | NOT COVERED | none | none | All | Never opened | QP-9 |
| T-6 Punch inspector | `/attendance/punch-inspector` | attendance | PARTIALLY | PARTIALLY | R01 | Unchanged | Pairing decision, manual repair | Baseline | **QP-1** |
| T-7 Review queues | `/attendance/queues` | attendance | PARTIALLY | PARTIALLY | R01, V, R02 | + 40 + 11 OT items → `accepted_unauthorised` (R02); 13 `negative_net` items acknowledged (D302, old build); `?item=` deep link; U-104 / U-133 cannot open T-7; post-close item read-only (D413) | «إرفاق تفويض», defer, escalate, **midnight/PH decision** (queue empty in May), punch kinds (unpaired, orphan, >20 h, ambiguous, unknown badge, geo); no reason field on any resolution | `R02/JL:372-416,471,613-637,728-732`; `R02/data/C15-t7-ot-result.json`, `D302-negative-net-decisions.json` | **QP-1** |
| T-8 Adjustments and overrides | `/attendance/adjustments` | attendance | NOT COVERED | NOT COVERED | none | none (the T-1 correction went through T-1, not T-8) | From → to adjustment, cap check, actor | Never opened | **QP-1** |
| T-9 Signed daily sheet | `/attendance/signed-sheet` | attendance | NOT COVERED | NOT COVERED | none | none | All | Never opened | QP-8 |
| T-10 Offline capture | `/attendance/offline-capture` | attendance | NOT COVERED | NOT COVERED | none | none | All | Never opened | QP-9 |
| T-11 Sync status | `/attendance/sync-status` | attendance | NOT COVERED | NOT COVERED | none | none | All | Never opened | QP-9 |
| T-12 Device health | `/attendance/device-health` | attendance | NOT COVERED | NOT COVERED | none | none | All | Never opened | QP-9 |
| T-13 Roster mismatch | `/attendance/roster-mismatch` | attendance | NOT COVERED | NOT COVERED | none | none (PD-546 detector) | All | Never opened | QP-7 |
| T-14 Roster vs actual | `/attendance/roster-vs-actual` | attendance | NOT COVERED | NOT COVERED | none | none | All | Never opened | QP-1 read-only |

#### P: Payroll (13)
| Screen / Feature | Route | Module | Previous Status | Current Status | Covered In | What Was Tested | Missing Coverage | Evidence | Recommended Next Action |
|---|---|---|---|---|---|---|---|---|---|
| P-1 Cycle dashboard | `/payroll/cycle-dashboard` | payroll | NOT COVERED | **PARTIALLY** ↑ | R02 | Period matrix read; «previous months» control reached May on the real date (#008 retest) | Drill-in, blocker counts vs P-11, per-department status as a control panel | `R02/JL:508,521,667-675`; `R02/screenshots/D401-P1-after-previous-months.png` | QP-3 |
| P-2 Payroll run | `/payroll/run` | payroll | FULLY | FULLY | R01, V, RE1, RE2, R02, RT1, RT2, GAP | + audit / post_audit / payment on May and Aug cohorts; halts and blocker list; historical month navigation (#008); negative-net decision proposals (carry forward); reruns after amend / allowance; closed-July run refused (RE). Post-close May: start control disabled (D413) | Employer-absorbs / suspension decisions; recompute after an attendance change via the UI; first run of a never-listed period | `R02/JL:523-532,650-700,681-683`; `R02/data/D403-*.json`, `D405-P2-audit.json` | Regression candidate |
| P-3 Version diff | `/payroll/version-diff` | payroll | NOT COVERED | **PARTIALLY** ↑ | R02 | One comparison (May audit vs payment), 0 diff rows | A comparison **with real differences** (override, amend, allowance rerun) | `R02/JL:534-542`; `R02/screenshots/D205-P3-audit-vs-payment.png` | QP-2 / QP-3 |
| P-4 Payslip | `/payroll/payslip` | payroll | PARTIALLY | **FULLY** ↑ | R01, V, R02 | Lines and «لماذا هذا الرقم؟» for 4 aliases × 3 versions; version selection survives reload; **line override propose (U-104) → approve (U-133) → apply (U-104)**, U-133 apply refused 403; negative-net approve / apply by a second user; post-close override disabled with tooltip (D413) | Override reject / withdraw; override on a non-basic line; UI read of the override after a rerun (#013 verdict is SQL); server refusal of a post-close override | `R02/JL:542,556-576,685-690`; `R02/screenshots/D207*-P4-*.png`, `D404-P4-*.png`, `D413-P4-override-disabled.png` | Regression candidate |
| P-5 Leave | `/payroll/leave` | payroll | NOT COVERED | NOT COVERED | none | none | All | Never opened | QP-2 |
| P-6 Advances | `/payroll/advances` | payroll | NOT COVERED | **FULLY** ↑ | R02, GAP | R02: form probe, no schedule fields (#007). GAP: request (U-133) → review (U-104) → approve (U-140) → voucher → disburse; count and fixed-amount schedule previews; reschedule Jun → May with a reason; U-104 without approve sees no reschedule; P-2 audit shows `advance_repayment` 100.0000 | Reject, cancel, fixed-amount **submission**, multiple advances, S-1 advance request | `R02/JL:410-423`; `GAP/JL:67-89`; `GAP/screenshots/G07-*.png` | QP-2 |
| P-7 Settlements (فروقات) | `/payroll/settlements` | payroll | VISITED ONLY | VISITED ONLY | V | Unchanged (dialog only) | **Create a correction for a closed month and see it land next month** | Baseline | **QP-3** |
| P-8 Social security | `/payroll/social-security` | payroll | NOT COVERED | **PARTIALLY** ↑ | R02 | May ATR read: days, base, 7.5% employee share = source (30/30/45/53.25), warnings; reload stable | Acknowledge / override / wage-bounds actions | `R02/JL:546-548`; `R02/data/D206-P8-ss-readback.json` | QP-2 |
| P-9 Free-date cycle | `/payroll/free-date-cycle` | payroll | NOT APPLICABLE | NOT APPLICABLE | none | none | none | none | Free-date customer only |
| P-10 Disbursement | `/payroll/disbursement` | payroll | NOT COVERED | **FULLY** ↑ | R02, RT1, RT2 | Scope picker (#005); channel data + required-field refusal; bank / cash / wallet / exchange files generated with **real browser downloads** parsed; edit locked after generation (#011); void with reason + regenerate (incl. stale file, #017); transmit; recall (#018 / #019); hold and held list; stale-file callout; empty-file and zero-net guards (#015 / #018); post-close lock seen | Release of a held instruction; file layout beyond amounts (IBAN, header, totals); server 409 for transmitting a stale file (UI disables it first); per-department scope | `R02/JL:590-604,706,785-869,976-1021`; `R02/data/D410-*.json`, `D516-results.json`, `D610-*.json`, `D611-held-readback.json` | Regression candidate |
| P-11 Close | `/payroll/close` | payroll | FULLY | FULLY | R01, V, R02 | + readiness with 13 blockers (propose 409); **propose → withdraw with reason → re-propose → self-approve 403 → U-133 approve → closed + payment frozen**; post-close snapshot | **Reopen with reason**; a SameActor refusal isolated from the role refusal; close-policy configuration (**no UI exists**); department-specific policy | `R02/JL:579-588,709-718`; `R02/screenshots/D411-P11-*.png`; `R02/scripts/stage-d411-p11-close-cycle.mjs` | **QP-3** |
| P-12 Settlement assembly | `/payroll/settlement-assembly` | payroll | NOT COVERED | **FULLY** ↑ | R02, RT1, RT2 | Assemble slips per person → approve payment instruction (May ×4, Aug cohorts); 409 for already-settled; INV-6 truncation (338.7675 → 338.76) | Multi-contract person, halves, advances in settlement, settle of a halted slip | `R02/JL:592-594,745-775,899-941`; `R02/data/D210-P12-settlement-instructions.json`, `D503-p12.json` | QP-2 |
| P-13 Transfers | `/payroll/transfers` | payroll | NOT COVERED | NOT COVERED | none | none | All | Never opened | QP-2 |

#### B: Billing (7)
| Screen / Feature | Route | Module | Previous Status | Current Status | Covered In | What Was Tested | Missing Coverage | Evidence | Recommended Next Action |
|---|---|---|---|---|---|---|---|---|---|
| B-1 Billing lines | `/billing/lines` | billing | NOT COVERED | NOT COVERED | none | none | All | Never opened | QP-6 |
| B-2 Invoice builder | `/billing/invoice-builder` | billing | NOT COVERED | NOT COVERED | none | none | All | Never opened | QP-6 |
| B-3 Non-labour catalogue | `/billing/non-labor` | billing | NOT COVERED | NOT COVERED | none | none | All | Never opened | QP-6 |
| B-4 Profitability | `/billing/profitability` | billing | NOT COVERED | NOT COVERED | none | none | All | Never opened | QP-6 |
| B-5 Billing sheet | `/billing/sheet` | billing | NOT COVERED | NOT COVERED | none | none (incl. PD-543 classification gate) | All | Never opened | QP-6 |
| B-6 Credit notes | `/billing/credit-notes` | billing | NOT COVERED | NOT COVERED | none | none | All | Never opened | QP-6 |
| B-7 Quotations | `/billing/quotations` | billing | NOT COVERED | NOT COVERED | none | none | All | Never opened | QP-6 |

#### Portals, notifications, reports (8)
| Screen / Feature | Route | Module | Previous Status | Current Status | Covered In | What Was Tested | Missing Coverage | Evidence | Recommended Next Action |
|---|---|---|---|---|---|---|---|---|---|
| C-1 Client portal, daily | `/portal/client-daily` | portal | NOT COVERED | NOT COVERED | none | none | All | Never opened | QP-8 |
| C-2 Client portal, monthly | `/portal/client-monthly` | portal | NOT COVERED | NOT COVERED | none | none | All | Never opened | QP-8 |
| S-1 Employee portal | `/portal/employee` | portal | NOT COVERED | **PARTIALLY** ↑ | GAP | ESS login shows only R02-E02 (one contract); sidebar = S-1 + N-1; `?person=` tamper still shows E02 (the direct API GET for E01 → 403 is API evidence) | **Payslip view** (none existed on that stack), advance / leave request, attendance tab | `GAP/JL:52-53`; `GAP/screenshots/G04c-s1-portal.png`, `G04c-s1-tamper-person-e01.png` | QP-3 (read payslip after close) / QP-4 |
| N-1 Notifications | `/portal/notifications` | portal | VISITED ONLY | VISITED ONLY | R01 | Unchanged; no run checked notifications after propose, approve, withdraw or override | Notifications arriving on state changes | Baseline | QP-3 |
| RP-1 Report designer | `/reports/designer` | portal | NOT COVERED | NOT COVERED | none | none | All | Never opened | QP-9 |
| RP-2 Report runner | `/reports/runner` | portal | NOT COVERED | NOT COVERED | none | none | All | Never opened | QP-9 |
| RP-3 Exceptions log | `/reports/exceptions` | portal | NOT COVERED | NOT COVERED | none | none (many overrides and decisions now exist to check) | All | Never opened | QP-3 |
| RP-4 Audit explorer | `/reports/audit` | portal | NOT COVERED | **PARTIALLY** ↑ | RE2 | Rule-set picker lists 23 live sets (R2-002 retest); fork / run / acknowledge / rebase / retire timelines in Arabic. **The script was not archived**: evidence is screenshots + JSON only | Entities other than rule sets (E-2 edit, P-4 override, T-1 correction, close); before / after values | `RE2/JL:144,364-366`; `RE2/data/D-R2002-rp4.json`; `RE2/screenshots/D2-R2002-*.png` | QP-3 |

### 2.2 Feature level (127 rows)

Screens named in "Route" are the screens the feature runs through.

#### Baseline features F-01…F-72
| Screen / Feature | Route | Module | Previous Status | Current Status | Covered In | What Was Tested | Missing Coverage | Evidence | Recommended Next Action |
|---|---|---|---|---|---|---|---|---|---|
| F-01 Create client and commercial contract | A-1 | admin | FULLY | FULLY | R01 | Unchanged | none | Baseline | none |
| F-02 Duplicate client-code validation | A-1 | admin | FULLY | FULLY | V | Unchanged | none | Baseline | none |
| F-03 Edit / date commercial terms | A-1 | admin | NOT COVERED | NOT COVERED | none | (per-client holiday recognition was done in A-8, F-16) | Price list, invoice template, special-month face | none | QP-6 |
| F-04 Create site and department | A-2 | admin | FULLY | FULLY | R01 | Unchanged | none | Baseline | none |
| F-05 Site profile at creation / change on existing site | A-2, A-11 | admin | VISITED ONLY | **PARTIALLY** ↑ | GAP | Change on existing site CEM via A-2, with reason + audit | Choice at site creation | `GAP/screenshots/G01-a2-change-profile-after.png` | QP-5 |
| F-06 Department dates, out-of-contract flag, price override | A-2 | admin | NOT COVERED | NOT COVERED | none | none | All | none | QP-6 |
| F-07 Rule-set diff, dry run, activation | A-9 | admin | NOT COVERED | **FULLY** ↑ | RE1, RE2, R02, GAP | ~14 activations with dry run = payroll to the cent; reason, SoD | Closed period in scope (F-79) | `RE2/data/C-cycles.md`; `R02/JL:124,158` | Regression |
| F-08 Rules editor create / edit | A-10 | admin | NOT COVERED | **FULLY** ↑ | RE1, RE2, R02 | Create, edit in place, archive | Kinds beyond 4 (F-83) | `RE2/data/B2-02-re001-re002-re003.json` | Regression |
| F-09 Clone / apply site profile | A-11 | admin | VISITED ONLY | **FULLY** ↑ | GAP | Clone + apply with reason, blank-reason refusal, SQL + audit | Edit a profile; payroll effect (F-86) | `GAP/data/G01-*` | QP-5 |
| F-10 Roles, data scope, field-visibility grants | A-13 | admin | NOT COVERED | NOT COVERED | none | Permissions only compared via `GET /auth/me` (API) | All | `RE2/scripts/lane-b2-09-permissions.mjs:33` | **QP-4** |
| F-11 Invite user → accept → first login | A-13, AcceptInvitation, S-1 | admin | NOT COVERED | **FULLY** ↑ (ESS only) | GAP | ESS invite linked to a person, duplicate refused, relink with reason, accept, login | Staff-user creation with role assignment; external invites (A-18) | `GAP/JL:39-65` | QP-4 |
| F-12 Close-policy configuration | none (no page consumer of `useUpdateClosePolicy`, re-verified) | payroll | NOT COVERED | NOT COVERED (no UI) | none | none | UI does not exist | `app/src/api/close.ts:129` | Raise as a product gap; QP-3 |
| F-13 Close-policy enforcement | P-11 | payroll | FULLY (default policy) | FULLY (default policy) | R01, V, R02 | + U-104 self-approve 403, U-133 approve 200 (D411) | A same-role proposer = approver refused by the SameActor rule (both 403s so far are role refusals) | `R02/JL:718` | QP-3 |
| F-14 OT-authorisation policy and gate | A-10 | admin | NOT COVERED | **PARTIALLY** ↑ | RE1, RE2 | `ot_authorization` mode required → not_required activated with date scoping (PD-562) | Gate date (no UI) | `RE2/JL:146,183` | none |
| F-15 Queue-kind SLA and `blocks_close` | A-19 | admin | NOT COVERED | NOT COVERED | none | `queue_sla` drafted in A-10 only, never activated | All | `RE2/data/B-retests.md` | QP-1 |
| F-16 Holiday calendar maintenance and per-client recognition | A-8 | admin | NOT COVERED | **FULLY** ↑ | R02 | Archive, add, confirm, block, CL-07 recognition | Un-archive, un-confirm, edit | `R02/JL:54` | Regression |
| F-17 E-7 draft → documents → OCR → submit → approve | E-7 | employee | FULLY | FULLY | R01, R02 | + 4 aliases in R02 | none | `R02/JL:161` | Regression |
| F-18 E-7 resume a draft after reload | E-7 | employee | FULLY | FULLY | V | Unchanged | none | Baseline | none |
| F-19 E-7 duplicate-name disambiguation | E-7 | employee | PARTIALLY | PARTIALLY | V | Unchanged (E2E-005) | Cue for duplicates | Baseline | QP-9 |
| F-20 E-7 HR reject / return for correction | E-7 | employee | NOT COVERED | **FULLY** ↑ | R02 | Reject with reason (B09); no resubmit path (E2E-R02-002) → fixed; resubmit by U-121, approve by U-133 (D01) | none | `R02/JL:160,426-437`; `R02/issues/E2E-R02-002-*.md` | Regression |
| F-21 E-2 SS enrolment | E-2 | employee | FULLY | FULLY | R01, R02 | + at onboarding time | none | `R02/data/B11-R02-E0*-ss-ui-readback.json` | none |
| F-22 E-2 SS wage and enrolled-from with reason | E-2 | employee | FULLY | FULLY | V, R02 | + D03 | none | `R02/JL:448-454` | none |
| F-23 E-2 basic data, disbursement, identifiers, documents, fingerprint | E-2 | employee | NOT COVERED | **PARTIALLY** ↑ | R02 | Disbursement tab only: bank / cash per alias | Hire-date edit, identifiers, documents / tags, fingerprint exemption, cash voucher fields (absent) | `R02/JL:323-330,459-463` | QP-2 |
| F-24 E-3 create contract | E-3 | employee | FULLY | FULLY | R01, R02 | + monthly contracts (B11, D03) | none | `R02/JL:191` | none |
| F-25 E-3 amend (dated successor) | E-3 | employee | PARTIALLY (refusals only) | **FULLY** ↑ | RT1, RT2 | Start-of-month amend → rerun: #016 in RT1 (zero pay), PASS in RT2 (basic 556.32 → 638.71) | Amend + end together; several amends in a month | `R02/JL:787-789,996-1002`; `R02/data/D609-amend.json` | Regression |
| F-26 E-3 end contract | E-3 | employee | NOT COVERED | NOT COVERED | none | none (an allowance was ended, not a contract) | All | none | **QP-2** |
| F-27 Concurrent contracts, dual pricing, overlap warnings | E-3, T-4, P-12 | employee | NOT COVERED | NOT COVERED | none | none | All | none | **QP-2** |
| F-28 E-4 create badge mapping | E-4 | employee | FULLY | FULLY | R01 | Unchanged | none | Baseline | none |
| F-29 E-4 resolve unresolved badge + auto-reprocess | E-4, T-5 | employee | NOT COVERED | NOT COVERED | none | none | All | none | QP-1 |
| F-30 R-2 cycle definition | R-2 | roster | FULLY | FULLY | R01, RE1, RE2, R02 | + source-exact 31-day cycles | none | `R02/JL:224-227` | none |
| F-31 R-2 generate date-range pattern | R-2, R-3 | roster | FULLY | FULLY | R01, RE1, RE2, R02 | + May generation with 0 source differences | none | `R02/JL:246-249` | none |
| F-32 R-3 authored pattern / duplicate detector | R-3 | roster | NOT COVERED | NOT COVERED | none | none | All | none | QP-7 |
| F-33 R-5 create assignment | R-5 | roster | FULLY | FULLY | R01, R02 | + R02 | none | `R02/JL:265` | none |
| F-34 R-5 split / close a segment | R-5 | roster | VISITED ONLY | **PARTIALLY** ↑ | RE1, R02 | Split at 1 Sep onto a new pattern ×3 (RE1, SQL); close at month end (R02) | A **mid-month** split and its effect on المطلوب (R-7) and pay | `RE1/JL:89-91`; `R02/JL:306-307` | QP-7 |
| F-35 R-6 flip preview and apply | R-6 | roster | NOT COVERED | NOT COVERED | none | none | All | none | QP-7 |
| F-36 T-5 upload, preview, confirm | T-5 | attendance | FULLY | FULLY | R01, RE1, RE2 | Unchanged + derived-month imports (RE) | none | Baseline | none |
| F-37 T-5 duplicate-file refusal | T-5 | attendance | FULLY | FULLY | R01 | Unchanged | none | Baseline | none |
| F-38 T-5 re-run batch / cleaning report | T-5 | attendance | NOT COVERED | **PARTIALLY** ↑ | RE1, RE2 | Re-run with the exact predicted effect; closed-period re-run refused 409 | Cleaning-report download | `RE1/data/D4retest-sep.json`; `RE2/data/B2-10-closed-period.json` | QP-1 |
| F-39 Automatic classification read in T-1 / T-4 | T-1, T-4 | attendance | FULLY | FULLY | R01, V, R02 | + May | none | `R02/data/D15-t4-oracle-comparison.json` | none |
| F-40 User-triggered re-classification | T-1 / T-4 | attendance | VISITED ONLY | VISITED ONLY | V | Unchanged. Activation now re-classifies automatically (PD-563), which is not a user control | Manual control (absent) | Baseline | none |
| F-41 T-1 manual entry / edit with reason | T-1 | attendance | NOT COVERED | **FULLY** ↑ | R02 | Hours-only entry ×4 aliases + a clock-time entry; one correction with kind + reason, audited | Correction refused without a reason; real punch-time edits | `R02/JL:352-366` | Regression |
| F-42 T-2 out-of-roster acceptance | T-2 | attendance | FULLY | FULLY | R01, RE1, RE2, R02 | + 37 records in R02 | A reason is not stored | `R02/JL:398` | none |
| F-43 T-2 exception edit and supervisor sign-off | T-2 | attendance | NOT COVERED | NOT COVERED | none | none | All | none | QP-1 |
| F-44 T-8 adjustment (reason, cap, actor) | T-8 | attendance | NOT COVERED | NOT COVERED | none | none | All | none | **QP-1** |
| F-45 T-6 raw punch inspection | T-6 | attendance | PARTIALLY | PARTIALLY | R01 | Unchanged | none | Baseline | QP-1 |
| F-46 T-6 manual pairing / repair | T-6 | attendance | NOT COVERED | NOT COVERED | none | none | All | none | **QP-1** |
| F-47 T-7 unauthorised OT → `accepted_unauthorised` | T-7 | attendance | FULLY | FULLY | R01, V, R02 | + 51 items in R02 | A reason is not stored | `R02/JL:416,471` | Regression |
| F-48 A-17 authorisation → OT paid | A-17, T-7, P-4 | attendance | NOT COVERED | **PARTIALLY** ↑ | R02 | A-17 2 h derived authorisation auto-attached; paid ×1.25 = 4.0322 in May | The T-7 «إرفاق تفويض» click; P-4 UI read of the OT line (the value is from the oracle / SQL read-back) | `R02/data/D2-payroll-vs-oracle.md:39,89` | QP-1 |
| F-49 T-7 defer / escalate | T-7 | attendance | NOT COVERED | NOT COVERED | none | Not offered on OT items in May | All | `R02/JL:376` | QP-1 |
| F-50 T-7 midnight / PH decision | T-7 | attendance | VISITED ONLY | VISITED ONLY | R01, V | May's queue was empty (v1 has no midnight item for hours-only entries) | A real decision | `R02/JL:372,469` | **QP-1** |
| F-51 T-7 other queue kinds (punch-based) | T-7 | attendance | NOT COVERED | NOT COVERED | none | Counts seen in the rail only (`R02/JL:628`) | All | none | **QP-1** |
| F-52 P-2 audit / post_audit / payment | P-2 | payroll | FULLY | FULLY | V, R02, RT1, RT2 | + many versions | none | `R02/data/D405-P2-audit.json` | Regression |
| F-53 P-2 halted-slip surfacing | P-2, P-11 | payroll | FULLY | FULLY | R01, V, R02 | + negative-net blocker list | none | `R02/screenshots/D204-P2-audit-block-list.png` | none |
| F-54 P-3 compare run versions | P-3 | payroll | NOT COVERED | **PARTIALLY** ↑ | R02 | One comparison, 0 diffs | A comparison with differences | `R02/data/D205-P3-P4-version-review.json` | QP-3 |
| F-55 P-4 lines and traces | P-4 | payroll | FULLY | FULLY | R01, V, R02 | + 12 slips | none | `R02/screenshots/D205-P4-*.png` | none |
| F-56 P-4 version selection / summed net | P-4 | payroll | PARTIALLY | **FULLY** ↑ | R02 | All three versions per alias survive reload (E2E-010 area) | none | `R02/data/D205-P3-P4-version-review.json` | Regression |
| F-57 P-4 override propose → approve → apply | P-4 | payroll | VISITED ONLY | **FULLY** ↑ | R02 | U-104 → U-133 → U-104, reload + SQL; U-133 apply 403 | Reject / withdraw | `R02/JL:556-576` | Regression |
| F-58 P-11 readiness | P-11 | payroll | FULLY | FULLY | R01, V, R02 | + blockers 13 → 0 | none | `R02/data/D411-P11-close-cycle.json` | none |
| F-59 P-11 blocker override with note | P-11 | payroll | FULLY | FULLY | R01 | Not re-run (blockers cleared by decisions) | none | Baseline | none |
| F-60 P-11 propose | P-11 | payroll | FULLY | FULLY | V, R02 | + 409 when blocked; 201 when ready | none | `R02/JL:587,716` | none |
| F-61 P-11 approve → snapshot frozen | P-11 | payroll | FULLY | FULLY | V, R02 | + D411 / D412 | none | `R02/JL:716-720` | Regression |
| F-62 P-11 reopen with reason | P-11 | payroll | NOT COVERED | NOT COVERED | none | none | All | none | **QP-3** |
| F-63 P-11 withdraw a proposal | P-11 | payroll | NOT COVERED | **FULLY** ↑ | R02 | Withdraw with reason 200 → re-propose 200 → approve | none | `R02/screenshots/D411-P11-after-withdrawal.png`, `D411-P11-after-reproposal.png` | Regression |
| F-64 Post-close new payroll run refused | P-2 | payroll | FULLY | FULLY | V, RE1, RE2, R02 | V: 409; RE: closed-July run 409; R02: start disabled | none | `R02/screenshots/D413-P2-start-run-refused.png` | Regression |
| F-65 Post-close contract amend refused | E-3 | employee | PARTIALLY | **FULLY** ↑ | R02 | Amend dated 15 May on closed May → 409 `PeriodClosed`, DB unchanged | none | `R02/screenshots/D413-E3-after-submit.png` | Regression |
| F-66 Post-close T-7 decisions locked | T-7 | attendance | VISITED ONLY | VISITED ONLY | V, R02 | Item rendered read-only; nothing submitted | Server refusal | `R02/screenshots/D413-T7-May-item-readonly.png` | QP-3 |
| F-67 Post-close T-1 / T-4 lock | T-1, T-4 | attendance | VISITED ONLY | VISITED ONLY | V, RE2, R02 | T-1 cell now renders locked (E2E-015 fixed in the UI); T-4 not checked | Server refusal of a T-1 write | `R02/screenshots/D413-T1-May-day-after.png` | QP-3 |
| F-68 Post-close P-4 override refused | P-4 | payroll | VISITED ONLY | VISITED ONLY | V, R02 | Control disabled with tooltip (E2E-016 fixed in the UI); nothing submitted | Server refusal | `R02/screenshots/D413-P4-override-disabled.png` | QP-3 |
| F-69 فروقات via P-7 landing in next month | P-7, P-2, P-4 | payroll | VISITED ONLY | VISITED ONLY | V | Unchanged; June never run | All | Baseline | **QP-3** |
| F-70 Role-based sidebar gating | shell | shell | PARTIALLY | PARTIALLY | R01, RE1, RE2 | + 4 roles × the rules screens deep-link / sidebar matched `matrix.ts` (16 / 16) | Full role × screen matrix | `RE1/data/B09-permissions.json` | QP-4 |
| F-71 Server-side refusals for the wrong role | many | shell | PARTIALLY | PARTIALLY | V, RE2, R02, GAP | + U-133 override apply 403, U-104 self-approve 403, P-6 reschedule hidden, fork / activate hidden. The forced 403s were `fetch()` (API) | A systematic negative matrix | `R02/JL:574,718`; `RE2/data/D-R2004-*.json` | QP-4 |
| F-72 Project-manager data scope (U-140) | A-1, A-2 | admin | PARTIALLY | PARTIALLY | R01 | Unchanged (E2E-002 still a requirements question) | Scope per screen | Baseline | QP-4 |

#### New feature rows F-73…F-127
| Screen / Feature | Route | Module | Previous Status | Current Status | Covered In | What Was Tested | Missing Coverage | Evidence | Recommended Next Action |
|---|---|---|---|---|---|---|---|---|---|
| F-73 Reason-code create | A-21 | admin | — | FULLY | RE2, R02 | Add code, filter, role gating | Edit / retire (no control) | `R02/JL:310` | none |
| F-74 Travel-matrix edit / restore | A-20 | admin | — | FULLY | RE2 | Cell edit, SQL `updated_by`, restore | T-7 geo effect | `RE2/data/E-A20-matrix.json` | QP-9 |
| F-75 Fork, delete draft, archive rule | A-9, A-10 | admin | — | FULLY | RE2 | «حذف المسودة» → retired; «أرشفة»; frozen sets show no controls | Retire someone else's draft | `RE2/data/B2-04-re005-delete-archive.json` | Regression |
| F-76 Stale-draft warning + rebase | A-9 | admin | — | FULLY | RE2 | Author banner, activate disabled for the activator, 0-change rebase | Rebase that replays real edits; the 409 was API-only | `RE2/data/C-stale.md`; `RE2/screenshots/C2-S-0*.png` | Regression |
| F-77 Rebase conflict shown in the UI | A-9 | admin | — | PARTIALLY | RE2 | Two forks edited the same rule; the conflict 409 came from a direct API call | The UI conflict message | `RE2/data/C-stale.md` | QP-5 |
| F-78 Backdated activation (PD-582) | A-9 | admin | — | FULLY | GAP | «يسري من» 1 May with a reason; preview lists months; predecessor cut; May resolves to the new set | Refusal through a proposed / closed month (no fixture) | `GAP/JL:92-126` | QP-3 / QP-5 |
| F-79 Activation with a closed period in scope | A-9 | admin | — | NOT COVERED | none | `closedPeriodsSkipped` = 0 in every activation | All | `RE2/data/C-protection.md` | **QP-3** |
| F-80 Rule parameter validation / bounds | A-10 | admin | — | FULLY | RE1, RE2 | −1, 0, 11, "abc", rate 150 blocked with an inline error and no POST; valid values saved | `grace_policy` 241 has no visible error | `RE2/data/D-R2005-*.json`, `E-A10-incometax.json` | Regression |
| F-81 Targeting beyond department (site, client, job title, tag, person, AND) | A-10 | admin | — | PARTIALLY | RE2 | Live pickers vs SQL; only `department eq` activated; `job_title` dry-run only | Applying any other condition | `RE2/data/B2-02-re001-re002-re003.json` | QP-5 |
| F-82 Unsaved-changes guard | A-10 | admin | — | FULLY | RE1, RE2 | Confirm dialog on nav, `beforeunload` on reload | none | `RE2/data/B2-07-ux002-dirty-nav.json` | none |
| F-83 Rule kinds activated end-to-end | A-9, A-10, P-2 | admin | — | PARTIALLY | RE1, RE2 | 4 of 26 kinds activated with a proven payroll effect: `rest_day_multiplier`, `ot_rule`, `ot_authorization`, `rounding` | Never activated: `holiday_allowance`, `midnight_ph`, `ph_multiplier`, `ss_policy`, `ss_allocation`, `income_tax`, `eos`, `leave_policy`, `rest_proration`, `allowance_proration`, `qualifying_day`, lateness / absence / grace, `pay_model` variants, the billing kinds | `RE1/rule-coverage.md`; `RE2/scenario-matrix.md` | **QP-5** |
| F-84 Completeness run + acknowledge + activation gate | A-12, A-9 | admin | — | FULLY | RE1, RE2, R02, GAP | Run, acknowledge, gate unlocks; SQL codes | none | `R02/JL:101,158` | Regression |
| F-85 Completeness error resolution / close blocking | A-12, P-11 | admin | — | NOT COVERED | none | 8 errors / 95 warnings never worked | All | `RE2/JL:125` | QP-5 |
| F-86 Applied site profile governs classification / payroll | A-11, A-9, P-2 | admin | — | NOT COVERED | none | Apply wrote `profile_id`; no activation or payroll effect was tested | All | `GAP/REPORT.md` (#001 limits) | **QP-5** |
| F-87 A-17 closed-period create / revoke refused | A-17 | admin | — | FULLY | RE2, R02 | July create / spanning / revoke → 409 (RE2); May create → 409 (D413) | none | `RE2/data/E-A17-july-*.json`; `R02/screenshots/D413-A17-after-submit.png` | Regression |
| F-88 SS / advance reason lists (PD-571) | A-6 | admin | — | NOT COVERED | none | Lists empty, never opened | All | none | QP-2 |
| F-89 Temporary coverage exception | R-12 | roster | — | NOT COVERED | none | none | All | none | QP-7 |
| F-90 E-3 recurring allowance add / amend / end / overlap | E-3, P-2 | employee | — | FULLY | GAP, RT1, RT2 | General 50 → 60 → end, overlap refused; personal +30; P-2 prorated line | Allowance on a closed month (no fixture) | `GAP/JL:27-36,88`; `R02/data/D512-allowance-B5.json` | Regression |
| F-91 Mid-month amend pays the predecessor's days (#020) | E-3, P-2 | employee | — | FULLY (defect found) | RT2 | Amend effective 16 Aug → predecessor's 12 days unpaid (E2E-R02-020, P1) | **UI retest of fix `e4e84ab0`** (backend spec only so far) | `R02/JL:996-1002`; `R02/issues/E2E-R02-020-*.md` | **Retest first** |
| F-92 Amend carries recurring allowances (#021) | E-3, P-2 | employee | — | FULLY (defect found) | RT2 | Allowance stayed on the ended predecessor; next slip lost it (E2E-R02-021, P2) | **UI retest of fix `e4e84ab0`** | `R02/JL:1011-1015`; `R02/data/D612-amend-allowance.json` | **Retest first** |
| F-93 Holiday-month payroll: PH work premium, PH on OFF | A-8, T-1, P-2, P-4 | payroll | — | FULLY | R02 | May with Eid: PH work ×1.5 = source for all 4 aliases; PH-on-OFF split rest / PH documented (E04) | none | `R02/data/D2-payroll-vs-oracle.md` | Regression |
| F-94 Holiday allowance per PH day (PD-573) | P-2, P-4 | payroll | — | PARTIALLY | R02 | After PD-573 the basic matches the customer for E02 / E04. **E03 is 5.0715 above**, and E01 is BR-8 denied. Post-fix values are SQL-only (D408); P-4 was read before the fix | P-4 read of post-fix lines; E03 residual explained | `R02/data/D2-payroll-vs-oracle.md:86-93`; `R02/data/H-holiday-allowance-analysis.md` | QP-5 |
| F-95 Midnight / PH split on a real holiday crossing | T-5, T-7, P-4 | attendance | — | NOT COVERED | none | Hours-only data; v1 has no midnight item; queue empty | All (the E2E-004 fix has never met a real holiday) | `R02/JL:372` | **QP-1** |
| F-96 P-1 / P-2 historical month navigation (#008) | P-1, P-2 | payroll | — | FULLY | R02 | May selected on the real date; P-1 previous months | Year boundary | `R02/data/D401-p1-p2-month-navigation.json` | Regression |
| F-97 Negative-net decision: carry forward (propose) | P-2 | payroll | — | FULLY | R02 | 13 / 13 proposals with note, RC-P08, June target; reload + SQL | none | `R02/data/D403-*.json` | Regression |
| F-98 Negative-net decision: employer absorbs / documented suspension | P-2, P-4 | payroll | — | NOT COVERED | none | Never selected; the option list was not even captured | All, including release of a suspension | `R02/scripts/stage-d403-p2-carry-forward-proposals.mjs` | **QP-3** |
| F-99 Negative-net decision approve / apply (second user) | P-4 | payroll | — | FULLY | R02 | U-152 approve + apply ×13; U-104 403; carry line, net 0 | Reject a proposal | `R02/JL:685-690` | Regression |
| F-100 Carried obligation lands in next month's payroll | P-2 (June) | payroll | — | NOT COVERED | none | Obligations exist in SQL (448.0582); June never run | All | `R02/data/D408-final-payroll-readback.json` | **QP-3** |
| F-101 Rerun keeps applied override (#013) | P-2, P-4 | payroll | — | PARTIALLY | R02 | Rerun completed; override kept, verified by SQL | P-4 UI read after rerun | `R02/data/D305-cohort-net-comparison.json` | QP-3 |
| F-102 P-8 SS read vs oracle | P-8 | payroll | — | PARTIALLY | R02 | Shares = source | none | `R02/data/D206-P8-ss-readback.json` | none |
| F-103 P-8 acknowledge / override / wage bounds | P-8 | payroll | — | NOT COVERED | none | none | All | none | QP-2 |
| F-104 P-12 assemble + settle + instruction | P-12 | payroll | — | FULLY | R02, RT1, RT2 | See P-12 | Multi-contract person | `R02/data/D503-p12.json` | Regression |
| F-105 P-10 scope picker | P-10 | payroll | — | FULLY | R02 | Data-driven scope incl. May (#005) | Per-department scope | `R02/data/D209-*.json`, `D211-*.json` | none |
| F-106 P-10 channel data + required-field validation | P-10 | payroll | — | FULLY | R02, RT1, RT2 | Blank field refused locally; cash / wallet / exchange fields | Format validation (IBAN, phone) | `R02/data/D212-P10-channel-data-validation.json` | Regression |
| F-107 P-10 generate + real download | P-10 | payroll | — | FULLY | R02, RT1, RT2 | Bank / cash / wallet / exchange CSVs downloaded and amounts parsed | Layout / header / totals | `R02/data/D410-*.json`, `D506-*.json`, `D610-download-cash-regenerated.json` | Regression |
| F-108 P-10 edit locked after file generated (#011) | P-10 | payroll | — | FULLY | R02 | Edit refused until void; void → edit → regenerate | none | `R02/screenshots/D410-P10-filed-edit-refused.png` | Regression |
| F-109 P-10 void with reason + regenerate (#017) | P-10 | payroll | — | FULLY | R02, RT1, RT2 | Consistent file 201; stale file 500 (RT1) → 201 (RT2) | none | `R02/data/D610-void-regenerate.json` | Regression |
| F-110 P-10 transmit | P-10 | payroll | — | FULLY | RT1, RT2 | Transmit 201 on all channels; sent files never rewritten | Stale-file transmit server 409 | `R02/data/D514-cycle.json` | none |
| F-111 P-10 recall (#018 / #019) | P-10 | payroll | — | FULLY | RT1, RT2 | Recall 201; zero-net 500 (RT1) → fixed (RT2) | none | `R02/data/D520-recalled-guard.json`, `D611-held-readback.json` | Regression |
| F-112 P-10 hold + held list | P-10 | payroll | — | FULLY | RT1, RT2 | Hold with reason; hold inside a filed instruction → 409; held list | none | `R02/data/D607-baseline.json` | none |
| F-113 P-10 release a held instruction | P-10 | payroll | — | NOT COVERED | none | none | All | none | QP-3 |
| F-114 P-10 stale-file callout, transmit disabled (#014) | P-10 | payroll | — | FULLY | RT1, RT2 | Callout survives reload in a fresh session | none | `R02/screenshots/D610-cash-after-reload-stale.png` | Regression |
| F-115 P-10 empty-file and zero-net guards (#015 / #018) | P-10 | payroll | — | FULLY | RT1, RT2 | Two-context race 409; disabled control; zero rows never filed | A legacy file with a 0.00 row (not constructible via the UI) | `R02/data/D516-results.json`, `D613-zero-net.json` | Regression |
| F-116 P-10 post-close lock | P-10 | payroll | — | VISITED ONLY | R02 | Channel field disabled; void modal opened, not submitted | Server refusal | `R02/screenshots/D413-P10-*.png` | QP-3 |
| F-117 Post-close OT authorisation refused | A-17 | admin | — | FULLY | R02 | 409 `PeriodClosed`, count 0 → 0 | none | `R02/JL:732` | Regression |
| F-118 Advance lifecycle to P-2 repayment | P-6, P-2 | payroll | — | FULLY | GAP | Request → review → approve → voucher → disburse → schedule → reschedule → repayment line | none | `GAP/JL:67-89` | Regression |
| F-119 Advance reject / cancel / multiple | P-6 | payroll | — | NOT COVERED | none | none | All | none | QP-2 |
| F-120 ESS own-data scope and tamper | S-1 | portal | — | FULLY | GAP | Only own person shown; `?person=` tamper ignored | Other tabs | `GAP/screenshots/G04c-s1-*.png` | Regression (security) |
| F-121 S-1 payslip / advance / leave views and requests | S-1 | portal | — | NOT COVERED | none | No payslip existed on that stack | All | none | QP-3 / QP-2 |
| F-122 T-7 `negative_net` item acknowledgement | T-7 | attendance | — | FULLY (superseded) | R02 | 13 «إقرار» on the old build; since PD-578, items auto-resolve against the P-4 decision | none | `R02/data/D302-negative-net-decisions.json` | none |
| F-123 RP-4 rule-set audit timeline | RP-4 | portal | — | PARTIALLY | RE2 | Picker + timelines; script not archived | Other entities | `RE2/data/D-R2002-rp4.json` | QP-3 |
| F-124 Audit / exception trail for E-2 edit, P-4 override, T-1 correction, close | RP-3, RP-4 | portal | — | NOT COVERED | none | Rows exist in the DB (SQL-checked); never viewed in the UI | All | none | **QP-3** |
| F-125 Notifications on propose / approve / withdraw / override | N-1 | portal | — | NOT COVERED | none | none | All | none | QP-3 |
| F-126 Login negatives (wrong password, lockout, logout, expiry) | Login | shell | — | NOT COVERED | none | none | All | none | QP-4 |
| F-127 E-7 national-ID path / OCR-accepted fields | E-7 | employee | — | NOT COVERED | none | All onboarding cleared OCR fields and used aliases | All | `R02/JL:161` | QP-9 |

---

## 3. Newly covered by Run 02 (and the runs around it)

Moved to **FULLY EXERCISED**:

| Item | From | By | What moved it |
|---|---|---|---|
| A-8 holidays + F-16 | NOT COVERED | R02 | Archive, add, confirm, block, client recognition; downstream patterns and PH pay match the source |
| A-9 / A-10 / A-12 + F-07, F-08, F-75, F-76, F-80, F-84 | NOT COVERED | RE1, RE2 (+ R02, GAP) | Full author → check → dry run → acknowledge → activate loop, proven against payroll to the cent |
| F-78 backdated activation | new | GAP | PD-582 |
| A-11 + F-09 | VISITED ONLY | GAP | Clone and apply (after E2E-R02-001) |
| A-17 | VISITED ONLY | RE2, R02 | Creates, closed-period refusals, and one authorisation paid |
| A-20, A-21 | NOT COVERED / new | RE2, R02 | Edit / create with SQL |
| AcceptInvitation + F-11 | NOT COVERED | GAP | ESS invite → accept → first login |
| E-3 + F-25, F-65, F-90 | PARTIALLY | RT1, RT2, GAP, R02 | Successful amend, allowances, closed-month refusal |
| F-20 onboarding reject → resubmit | NOT COVERED | R02 | After fix `f56b485f` |
| R-3 | VISITED ONLY | R02 | Generated days read back vs source |
| T-1 + F-41 | PARTIALLY / NOT COVERED | R02 | Manual entry and a correction with reason |
| P-4 + F-56, F-57, F-99 | PARTIALLY / VISITED | R02 | Version selection, override chain, negative-net approve / apply |
| P-6 + F-118 | NOT COVERED | GAP | Advance lifecycle to the repayment line |
| P-10 + F-105…F-115 | NOT COVERED | R02, RT1, RT2 | Disbursement end to end, including void, transmit, recall and hold |
| P-12 + F-104 | NOT COVERED | R02, RT1, RT2 | Assemble / settle |
| F-63 P-11 withdraw | NOT COVERED | R02 | Withdraw → re-propose → approve |
| F-93 holiday-month PH pay | new | R02 | First holiday month ever priced |
| F-96 / F-97 month navigation and carry-forward decision | new | R02 | #008, PD-578 |

Moved to **PARTIALLY EXERCISED**:
- **Screens:** A-13 (ESS invites only), P-1, P-3, P-8, S-1, RP-4.
- **Features:** F-05, F-14, F-23 (disbursement tab), F-34, F-38, F-48 (paid OT without T-7 attach), F-54.

---

## 4. Remaining high-risk gaps

The gaps are ranked by the brief's criteria, in order: payroll / attendance correctness, security, financial impact, global configuration, close governance, cross-module impact, operations.

| # | Gap | Criterion | Why it is high risk now |
|---|---|---|---|
| 1 | **#020 / #021 fixes never retested in the UI** (F-91, F-92) | Payroll correctness | A P1 silent underpayment (mid-month amend) and a silent allowance loss. The fix `e4e84ab0` has backend specs only. |
| 2 | **Punch-based attendance exceptions**: T-6 repair, T-8 adjustments, T-7 punch kinds, the midnight/PH decision, defer / escalate / attach (F-44, F-46, F-49…F-51, F-95) | Attendance → payroll | Run 02 was hours-only. Since Run 01's two queue kinds, no punch exception has been driven in the UI. The E2E-004 midnight split has **never met a real holiday**. |
| 3 | **Contract end, concurrent contracts, EOS, leave, transfers** (F-26, F-27, E-10, P-5, A-7, P-13, E-6, P-12 multi-contract) | Payroll / financial | Terminations and leave happen monthly, and none of it has been opened in the UI. |
| 4 | **22 of 26 rule kinds never activated** (F-83), including `holiday_allowance`, `midnight_ph`, `ss_policy`, `income_tax`, `eos`, `pay_model` variants; the **site profile governing pay** (F-86); tag targeting (A-16, F-81) | Global config / payroll | These kinds decide pay for every department. PD-573 holiday allowance still leaves an unexplained E03 +5.0715. |
| 5 | **Access control administration**: A-13 matrix, data scope and field visibility (F-10); A-18; a systematic role × screen negative matrix (F-70, F-71); U-140 scope (E2E-002); SameActor isolation (F-13); login negatives (F-126) | Security | Every SoD refusal seen so far is a *role* refusal. No same-role proposer = approver has been tested, and grants have never been edited through the UI. |
| 6 | **Close recovery and post-close corrections**: reopen (F-62); P-7 فروقات landing next month (F-69); carried negative-net landing in June (F-100); employer-absorbs / suspension decisions (F-98); activation with a closed period in scope (F-79); server-side refusal of post-close writes on T-1 / T-7 / P-4 / P-10 (F-66…F-68, F-116); close-policy UI absent (F-12) | Governance / financial | May is closed with 13 carry-forward obligations that no June run has consumed. The post-close protections were seen as disabled controls, not as refused requests. |
| 7 | **Billing** (all 7 B screens, A-3, A-4, R-8…R-10, F-03, F-06) | Financial | Zero coverage for a whole revenue module. The price-list gap already shows up as 95 A-12 warnings in every run. |
| 8 | **Queue-SLA / `blocks_close` config (A-19, F-15)**, A-6 reason lists (F-88), completeness errors (F-85) | Global config | These decide which items block every close. |
| 9 | **Roster change**: R-6 flip, R-4, R-12, R-11, mid-month R-5 split, T-13 (F-32, F-34, F-35, F-89) | Cross-module | These change المطلوب and pay mid-period. R-12 is new and invalidates on roster change. |
| 10 | **Approval chains + client portal** (A-14, C-1, C-2, T-9) | Operations / billing | Untouched; relevance depends on whether client approval is enabled for live customers. |
| 11 | **Audit / exception visibility** (RP-3, RP-4 beyond rules, N-1) (F-123…F-125) | Governance | Overrides and decisions now exist, but nobody has viewed their trail or notifications in the UI. |
| 12 | Field / offline, identity hygiene, reports (E-5, E-8, T-3, T-10…T-12, T-15, RP-1, RP-2) | Operations | Low lifecycle coupling. |

---

## 5. Recommended focused QA programmes

Programmes Run 02 already covered well enough are **not** proposed: the onboarding lifecycle, rules-engine authoring and activation of the four core kinds, disbursement, and the P-11 propose / withdraw / approve cycle.

| Order | Programme | Screens / features | Why it matters | Risk | Real source data? | Derived cases needed? |
|---|---|---|---|---|---|---|
| 0 (pre-step, small) | **#020 / #021 UI retest** | E-3 mid-month amend and allowance carry → P-2 / P-12 / P-10 (F-91, F-92) | A P1 silent underpayment is fixed but unverified in the UI | High | The RT2 cohorts on `tajwal_qa_e2e_r02_retest2` (Aug) | No: rerun `stage-d609` / `stage-d612` on a stack at `e4e84ab0` |
| **1** | **QP-1 Attendance exceptions and correction** | T-5 real punch import (two batches, cleaning report), E-4 resolve an unmapped badge + auto-reprocess, T-6 pairing repair, T-7 unpaired / orphan / >20 h / ambiguous / unknown badge / midnight/PH decision / defer / escalate / «إرفاق تفويض», A-19 SLA and `blocks_close` read, T-8 adjustment with cap, T-2 exception edit + sign-off, T-13 / T-14 read, P-4 OT line for an attached authorisation (F-29, F-38, F-43…F-51, F-95, F-15) | Daily supervisor work that feeds payroll. The only punch-driven run was Run 01, with 2 queue kinds | **High** | Yes for punches: Run 01 used real BioTime exports (Phosphate, Jul). For a holiday crossing, a device export for a month containing a recognised holiday is needed (to confirm) | Likely for the night shift across a holiday and for the rarer kinds (geo impossibility, ambiguous attribution) |
| **2** | **QP-3 Close governance and post-close corrections** | P-11 reopen with reason; SameActor with two HR approvers; June payroll consuming May carry-forward (F-100); employer-absorbs and suspension decisions + release (F-98); P-7 فروقات for closed May landing in June P-2 / P-4 (F-69); submitted post-close writes on T-1 / T-7 / P-4 / P-10 (F-66…F-68, F-116); activation / backdate with a closed month in scope (F-79); P-3 with real differences; RP-3 / RP-4 / N-1 trail of overrides and decisions; S-1 payslip read after close; P-10 release of a held instruction | Recovery paths after a wrong close, and the only legitimate post-close correction route | **High** | Partly: May is already closed on snapshot `tajwal_qa_e2e_r02_snap_post_close` (real Maint workbook month). June has no customer source | Yes: June attendance and a فروقات case would be derived. Close-policy config has **no UI**: raise it as a product gap first |
| **3** | **QP-2 Contract lifecycle, leave, advances and end of service** | E-3 end contract, concurrent contracts / dual pricing, T-4 split, P-12 multi-contract settlement, E-10 EOS, A-7 + P-5 leave (balance cap, pay effect), P-6 reject / cancel / multiple, P-13 transfers, E-6 financial account, P-8 acknowledge / override, E-2 remaining tabs, A-6 SS / advance reason lists | Monthly HR events with direct pay impact; none has been opened | **High** | Unknown: the Run 02 workbooks carried advances (E02 100, E04 150) and allowances but no terminations or leave. Ask the owner for a workbook month with a termination or leave | Likely for EOS and concurrent contracts |
| **4** | **QP-4 Access control and security** | A-13 role matrix, data scope, field visibility, deactivate; staff-user create; A-18 external users and delegations; role × screen matrix for all 86 screens (UI + direct API negatives); masked SS / bank fields; U-140 scope (E2E-002); login negatives, logout, expiry; AcceptInvitation expired / reused token; GAP-001 | A security boundary never administered through the UI | **High** (security) | Not needed | Yes: purpose-built users and roles |
| **5** | **QP-5 Rules engine II and site profiles** | Activate `holiday_allowance`, `midnight_ph`, `ph_multiplier` in the May holiday month; `ss_policy` / `income_tax` changes; `pay_model` variants; site profile apply → activation → multiplier effect (F-86); tag targeting via A-16 (F-81); `queue_sla` activation with A-19; A-12 error resolution (F-85); rebase conflict shown in the UI (F-77); E03 holiday-allowance residual | Global configuration that silently changes every department's pay | **High** | Yes: May 2026 (Maint workbook, Eid) is a real holiday month with an oracle (`R02/data/oracle-r02.json`) | For kinds with no event in May (EOS, leave, qualifying day) |
| 6 | **QP-6 Billing** | A-3, A-4, A-1 commercial terms, B-1…B-7, R-8, R-9, R-10, billing rule kinds, PD-543 gate | A revenue module with zero coverage | High (financial), **if billing is live for customers** | Unknown: needs customer invoices / price lists | Probably |
| 7 | **QP-7 Roster change** | R-6 flip + R-11, R-4 yearly plan, R-12 coverage exception, R-3 authored patterns, mid-month R-5 split + R-7 re-read, T-13 detector | Mid-period changes to المطلوب and pay | Medium–High | Phosphate yearly plan exists in customer material (R-4) | Yes for a flip mid-month |
| 8 | **QP-8 Approval chains and client portal** | A-14, C-1, C-2, T-9, A-18 delegations, N-1 escalations | Needed only if client approval is used | Medium | Unknown | Yes (external client user) |
| 9 | **QP-9 Field / offline, identity hygiene, reference admin** | E-8, T-3, T-10, T-11, T-12, E-5 (QA-E03 duplicates are ready), E2E-005, F-127, T-15, A-16 catalogue, RP-1, RP-2, A-20 geo effect | Operational; low lifecycle coupling | Low–Medium | Partly | Yes |

**Recommended next focused run: QP-1**, preceded by the #020/#021 retest. The reasons:
- It is the largest remaining payroll-correctness gap.
- It reuses the real-device-data path from Run 01.
- It is the only way to exercise the midnight/PH fix on a real holiday.

QP-3 should follow directly, because May is already closed and waiting for its June consequences.

---

## 6. Regression automation candidates

These flows are stable, passed through the UI at least once on a current build, and have an existing script to model. There is no Playwright suite yet:
- `tools/e2e` is a helper library only (`loginAs`, `gotoScreen`, `step`, `readonlyQuery`, `snapshotDb`), with no specs and no runner config.
- About 48% of screen files carry `data-testid`s. Every candidate below is on a screen that has them.

| Priority | Flow | Why | Model script(s) |
|---|---|---|---|
| 1 | **Core lifecycle happy path:** E-7 onboard → E-3 contract + E-2 SS / channel → R-1 / R-2 / R-3 / R-5 roster → T-1 entry → T-2 accept → T-4 read → P-2 audit / post_audit / payment → P-4 read → P-11 propose / approve → P-12 settle → P-10 generate + download | The spine every customer month runs through | `R02/scripts/stage-b09`, `b11`, `b14`, `b12`, `c03`, `c12`, `c14`, `d405`–`d407`, `d411`, `r6/lib.mjs` (`p2Run`, `p12SettleAll`, `fillChannelData`) |
| 2 | **Bug regressions**, one test each: E2E-R02-002 (resubmit), 008 (month navigation), 011 (edit lock), 013 (override survives rerun, with a P-4 read added), 014 / 017 (stale file void), 015 / 018 (empty / zero-net file), 016 / 020 / 021 (amend + allowances; add after the UI retest), E2E-007 (SS wage), E2E-009 (withdraw) | Each was a P1 / P2 found only by a lifecycle run | `R02/scripts/stage-d01`, `d401`, `d410`, `d516`, `d606`, `d609`, `d610`, `d612`; `V/scripts/v1-*` |
| 3 | **Payroll correctness oracle:** May R02 cohort nets / lines vs `oracle-r02.json` (PH work, SS, OT authorised 2 h), plus the holiday calendar edit feeding it | Catches silent pay drift | `R02/data/D2-payroll-vs-oracle.md`, `D408-final-payroll-readback.json`, `stage-b01-holidays.mjs` |
| 4 | **Close protections:** post-close guard battery (A-17 409, E-3 409, P-2 disabled, P-4 disabled, T-1 locked, P-10 locked); convert the disabled-control checks into submitted-request checks once QP-3 settles the expected refusals | Protects frozen payroll | `R02/scripts/stage-d413-post-close-guards.mjs` |
| 5 | **Rules-engine activation and effective dates:** fork → edit (department) → completeness → acknowledge → dry run → activate → P-2 delta equals dry run; stale-draft banner / disabled activate; backdated activation preview (PD-582); parameter-bounds refusal | Global config with proven to-the-cent predictions | `RE2/scripts/lane-c2-cycle-*.mjs`, `lane-c2-s-stale-probe.mjs`, `lane-d-r2005-probe.mjs`; `GAP/scripts/stage-g09b-pd582-activate.mjs` |
| 6 | **Permission checks** (high-value subset): author ≠ activator (fork / activate hidden per role); override apply by a non-applier 403; close self-approval 403; P-6 reschedule hidden without approve; ESS own-data scope + tamper | Cheap and security-relevant | `RE2/scripts/lane-b2-09-permissions.mjs`, `R02/scripts/stage-d207e`, `d411`; `GAP/scripts/stage-g07-p6-advance.mjs`, `stage-g04c-ess-login.mjs` |
| 7 | Negative-net decision propose → second-user approve / apply | New PD-578 workflow, P1 history | `R02/scripts/stage-d403`, `d404a` |
| 8 | A-8 holiday edit; A-11 clone / apply; A-17 create + closed-period refusal; A-21 add; E-3 allowance add / amend / end / overlap; P-6 advance lifecycle | Configuration screens that each hid a P1 / P2 | `R02/scripts/stage-b01`; `GAP/scripts/stage-g01-a11.mjs`, `stage-g03*.mjs`, `stage-g07-p6-advance.mjs`; `RE2/scripts/lane-e-a17-create.mjs`, `lane-e3-a17-revoke-closed.mjs` |

**Not yet a regression candidate:** anything in §4. For #020/#021, add the tests after the UI retest passes.

---

## 7. Remaining uncertainty

**Areas with no real source data:**
- Billing: no customer invoices or price lists have been used.
- Client-portal approvals.
- Offline / field capture.
- Leave, EOS, concurrent contracts, transfers.
- June consequences of the May close (carry-forward, فروقات).
- A holiday month with real device punches.

**Areas tested only with derived or synthetic cases:**
- The single A-17 authorisation (R02-E02, 24 May, "DERIVED").
- The +0.01 h P-4 override.
- The 13 negative-net decisions, on non-cohort seed slips with no oracle.
- All Aug cohorts in RT1 / RT2, including the #016 / #020 / #021 amends and allowances.
- The rules-engine D-cycles (derived September month).
- The GAP allowance and advance values.
- Onboarding used aliases with cleared OCR fields and no national IDs.

**Features covered in only one role, customer or month:**

| Area | Tested with |
|---|---|
| T-1 entry | U-121 only, hours-only mode |
| T-7 / T-2 decisions | U-152 only (U-104 and U-133 cannot open T-7) |
| Close approval | U-133 only |
| P-10 / P-12 | U-104 only |
| Holiday pricing | CL-07 / ATR, May 2026 only |
| Rules-engine activation | One department (QA-PHX-D1 / CEM targets), `department` targeting only |
| S-1 | One ESS account, with no payslip |
| A-8 recognition | CL-07 only |
| P-8 | Read for one site and month |

**Evidence limitations:**
- Traces were not unzipped.
- Several screenshots were deleted for privacy, so those steps rest on JSON and log text only: D302 T-7 lists; D506 / D514 / D515 / D525 / D526 bank tabs; D518 P-12; the B09 rejected-after-reload screenshot.
- The RT1 build `9938efd8` worktree no longer exists.
- The RP-4 retest script was not archived.
- The D2 / D3 stages ran with the browser clock pinned to 2 Jun 2026 (A-CLOCK).
- Several "PASS" verdicts in the rules runs rest on API JSON rather than a UI read: dry-run amounts, and the 409 `RuleSetStale` / `RuleSetRebaseConflict` refusals.

**Still dependent on business decisions:**
- **E2E-002:** U-140's data scope.
- **Holiday allowance PD-573:** the E03 +5.0715 basic residual and E01's BR-8 denial are unexplained against the customer.
- **OT-authorisation reason catalogue:** the owner question on which reasons exist.
- **SS / advance reason lists:** PD-571, empty until populated.
- **Close-policy configuration:** there is no UI; is it expected?
- **Post-close refusals:** whether they should be server-enforced or UI-only for T-1 / T-7 / P-4 / P-10 (needed before QP-3 can assert them).
- **Billing and client approval:** whether they are live for current customers, which decides whether QP-6 and QP-8 are needed now.
- **T-2 / T-7 accept actions store no reason:** is that acceptable?
- **E-2 cash channel has no voucher, cashier or signature fields:** is that acceptable?
