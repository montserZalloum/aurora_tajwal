# Tajwal coverage gaps register

This is the cross-client list of every gap, defect, missing feature, client input and owner ruling found by Tajwal coverage testing. Each gap appears **once**, whatever client or month found it. A client-month run cites these G-ids and does not create its own copies. A new gap gets the next free G-number. When a later run sees the gap again, add that run to **Affects** and **Source**.

Built 11 Oct 2026 from the Phosphate July 2026 runs: run-01, fix-retest, oc-s2, run-02 prep and the E20 July replay. Fix status comes from `docs/phases/DECISIONS.md` (PD-681…PD-723) and `git log main`.

**Status legend**

| Status | Meaning |
|---|---|
| OPEN | Not fixed, or not known to be fixed. "(unverified)" means nobody has confirmed the cause. |
| FIXED (PD-xxx, verified in &lt;run&gt;) | The fix is on main, and a later coverage run's report shows the behaviour passing. |
| FIXED-UNVERIFIED (PD-xxx) | The fix is on main and has a PD or commit, but no coverage run has shown it passing yet. Specs alone do not count. |
| OWNER-RULING | The owner decided the expected result. The system follows the ruling, so no code change is due. |
| CLIENT-INPUT | Waiting on facts from the client. A labelled workaround is in use. |
| WONTFIX | Will not be changed by decision. |

**Class legend:** `product` = a defect in the product · `missing-feature` = a capability or guard that did not exist · `owner_ruling_needed` = the expected behaviour needed a business decision · `client-input` = needs client facts · `seed-data` = a gap in the seed or reference data.

**Severity:** `blocks case` · `wrong money` · `audit/control` (an action that leaves no audit trail) · `UX` · `cosmetic`.

Run short names: **run-01** = `2026-07/phosphate/runs/2026-10-04-run-01/` · **fix-retest** = `2026-07/phosphate/runs/2026-10-06-fix-retest-01/REPORT.md` (rounds R1–R4) · **oc-s2** = `2026-07/phosphate/runs/2026-10-07-oc-s2/REPORT.md` · **prep** = `2026-07/phosphate/runs/2026-10-10-run-02-prep/PREP.md` · **e20** = `../phosphate-coverage-runs/2026-10-09-e20-july/REPORT.md` (another session's replay, untracked; its items are marked *unreviewed* unless prep re-filed them as B-items).

## Register

| G-id | Title | Class | Severity | Status | Affects | Source |
|---|---|---|---|---|---|---|
| G-01 | E-9 opening-balance post returned 500; system reason code MIG-OPENING-POST was missing | product | blocks case (C15) | FIXED (PD-695/696, verified in fix-retest R1 S5) | 2026-07/phosphate | run-01 F-01 (N-7) |
| G-02 | Sheets could be signed while attendance decisions were still unresolved; no pre-sign readiness gate | missing-feature | wrong money (C08, C20, C22, C25) | FIXED (PD-681–685, PD-701–705, verified in fix-retest R3/R4 S1 and oc-s2 S2) | 2026-07/phosphate | run-01 F-02 (N-1); fix-retest S1 |
| G-03 | T-2 kept a returned-internal out-of-roster cell locked | product | blocks case (C08 row) | FIXED-UNVERIFIED (PD-684) | 2026-07/phosphate | run-01 F-03 (N-2) |
| G-04 | Badge mapping was device-only, so one badge could not pair across two readers | product | wrong money (E18, C06/C07) | FIXED (PD-686–688, verified in fix-retest R1/R2 S3 and R2 S8) | 2026-07/phosphate | run-01 F-04 (N-3) |
| G-05 | A late badge mapping did not re-form the cross-reader pair: T-6 showed no candidates and T-7 offered only "discard" | product | blocks case | FIXED (PD-706, verified in fix-retest R2 S3/S8) | 2026-07/phosphate | fix-retest R1 S1 |
| G-06 | A-7 accepted an empty leave-tier schedule, so approved leave was snapshotted at 0% | missing-feature | wrong money (C10, C11, C12, C26) | FIXED (PD-698, verified in fix-retest R1 S7) | 2026-07/phosphate | run-01 F-05 (N-4) |
| G-07 | A-7 could not create a leave type together with its first tier, including an explicit 0% tier | product | blocks case (setup) | FIXED (PD-710, verified in prep B3) | 2026-07/phosphate | fix-retest R1 S7 setup defect; prep B3 |
| G-08 | No P-2 freeze step, so P-12 settlement and P-10 were unreachable before close | missing-feature | blocks case (C18) | FIXED (PD-689–691, verified in fix-retest R2 S6) | 2026-07/phosphate | run-01 F-07 (N-5) |
| G-09 | Approvals signed before migration 1157 read as `changed_after_approval` and blocked the freeze | product | blocks case | FIXED (PD-707, verified in fix-retest R2 S6) | 2026-07/phosphate | fix-retest R1 S6 |
| G-10 | No way to correct a wrong pay rate from the contract's first day | missing-feature | wrong money (C21) | FIXED (PD-692–694, verified in fix-retest R1 S4) | 2026-07/phosphate | run-01 F-10 (N-6) |
| G-11 | Attendance was rounded to the quarter-hour by default | owner_ruling_needed | wrong money | FIXED (PD-697, verified in fix-retest R2 S8) | 2026-07/phosphate | run-01 OD-6 |
| G-12 | After a T-6 replacement, T-6 still showed the superseded pair and the over-20 h blocker could not be cleared | product | blocks case | FIXED (PD-708, verified in fix-retest R3 S1) | 2026-07/phosphate | fix-retest R2 S1 |
| G-13 | An `over_20h_span` item was missing from T-7 because it had no work date or person | product | UX | FIXED-UNVERIFIED (PD-711) | 2026-07/phosphate | fix-retest R2 S1 |
| G-14 | With seven readiness blockers, the T-2 grid collapsed to zero height and clicks were intercepted | product | UX (High) | FIXED (commit 670c9d72, verified in oc-s2 after-fix measurement) | 2026-07/phosphate | oc-s2 "High — T-2 grid"; probably also fix-retest R4 S2 |
| G-15 | T-16 showed segment clocks in UTC (3 h early) as if they were Amman time | product | UX (wrong edits possible) | FIXED (PD-712, verified in prep B1) | 2026-07/phosphate | oc-s2 "Medium — T-16"; prep B1 |
| G-16 | The T-16 editor opens on device-only rows and only refuses at save; it does not say up front that device evidence is a T-6 job | product | UX (Low) | OPEN | 2026-07/phosphate | oc-s2 "Low — T-16 editor affordance" |
| G-17 | The T-7 `unpaired_punch` list omitted E20's open items because the person on the queue row was null | product | UX | FIXED (commit 896c8230, read-side; verified in prep B2) | 2026-07/phosphate | e20 "T-7 list omits" (unreviewed source); prep B2 |
| G-18 | Residual of G-17: the stored queue person stayed stale and the T-7 person filter missed those rows | product | UX | FIXED-UNVERIFIED (PD-723) | 2026-07/phosphate | prep B2 residual |
| G-19 | No supported UI route for C16's one-off 102 deduction | missing-feature | blocks case (C16) | FIXED (PD-721, agent-decided; verified in prep B5) | 2026-07/phosphate | run-01 OD-8; e20 "one-off deduction" (unreviewed source); prep B5 |
| G-20 | A P-2 recompute dropped P-7 lines, including across halted versions | product | wrong money | FIXED-UNVERIFIED (PD-721) | 2026-07/phosphate | prep B5(i), Delta 1 |
| G-21 | P-4 placed a signed P-7 line in the wrong group | product | UX | FIXED (commit 896c8230, verified in prep B5) | 2026-07/phosphate | prep B5(ii) |
| G-22 | P-7 did not offer July as a target period | product | blocks case (C16) | FIXED (commit 896c8230, verified in prep B5) | 2026-07/phosphate | prep B5(iii) |
| G-23 | An open unauthorised-overtime queue item kept stale seconds after re-classification (pay was not affected) | product | UX | FIXED-UNVERIFIED (PD-722, agent-decided) | 2026-07/phosphate | e20 "queue amounts" (unreviewed source); prep B6 |
| G-25 | Sign/readiness drain and settlement assembly were slow (assembly stalled for more than 600 s) | product | UX | FIXED-UNVERIFIED (PD-713) | 2026-07/phosphate | PD-713 row ("Run-01 open items", lane oc-perf); originating run file not found |
| G-26 | `pnpm -C api build` failed with TS6059 because api/src imported db/seed | product | blocks case (QA build) | FIXED (commit a455ba4c, verified in prep checklist item A) | 2026-07/phosphate | fix-retest R2/R3 build notes; prep A |
| G-27 | The first P-2 attempt returned 500 / SQLSTATE 40P01 (deadlock); the retry succeeded | product | blocks case (transient) | OPEN (unverified) | 2026-07/phosphate | run-01 F-06 (N-8) |
| G-28 | Income-tax brackets are missing from the seed | seed-data | cosmetic (no tax lines by ruling) | OWNER-RULING (R-INCOME-TAX: income tax is out of scope) | 2026-07/phosphate | run-01 F-08; prep dry P-2 |
| G-29 | The p0 seed has no `data_scope` rows, so staff scopes are granted by hand in A-13 | seed-data | blocks case (setup) | OPEN (labelled workaround; no ruling found) | 2026-07/phosphate | prep setup step 3 |
| G-30 | C-1 on E20's 14 July: approval returned 200, but a later C-1 read still showed approval pending | product (uncertain) | UX | OPEN (unreviewed) | 2026-07/phosphate | e20 "Attendance and sheet decisions" |
| G-31 | Typed-vs-punch day differences have no explanation (E04, E05, E12, E18; 262.28 JOD) | client-input | wrong money | CLIENT-INPUT | 2026-07/phosphate | run-01 F-11 |
| G-32 | Real hire dates for E18, E20, E25 and E39 (C17 SS) | client-input | wrong money (provisional) | CLIENT-INPUT | 2026-07/phosphate | run-01 C17; prep §4 |
| G-33 | Source attendance for E40 (C22, 8 h × 31, 1,131 JOD) | client-input | wrong money | CLIENT-INPUT | 2026-07/phosphate | run-01 F-02 / C22; prep §4 |
| G-34 | The client's actual payment amounts, and IBANs where a bank channel has none | client-input | blocks case (C18 comparison, P-10 bank file) | CLIENT-INPUT | 2026-07/phosphate | prep §4 |
| G-35 | Unpaired punches with no source evidence (E20 on 10, 12 and 23 Jul, plus the cohort) leave 9 July days unapproved | client-input | blocks case | CLIENT-INPUT (unreviewed) | 2026-07/phosphate | e20 "Daily-sheet readiness" |
| G-36 | C24: SS on zero attendance (workbook net −59.625) | owner_ruling_needed | wrong money | OWNER-RULING (PD-715: no SS, net 0) | 2026-07/phosphate | run-01 OD-7 |
| G-37 | E18 rest-day amount: workbook 181.1129 vs written rule 220.1764 | owner_ruling_needed | wrong money | OWNER-RULING (PD-717: 220.1764) | 2026-07/phosphate | run-01 "E18 rest day" |
| G-38 | Daily-wage rest-day work at ×1.0 (written rule) vs the workbook's ×1.5 (C25, E12, E16) | owner_ruling_needed | wrong money (E12 24.00) | OWNER-RULING (written rule; calc/owner-rulings-2026-10-05.md) | 2026-07/phosphate | run-01 "Rulings and input errors" |
| G-39 | OT rate = salary ÷ required hours × 1.25 vs the workbook (E18 +21.5877) | owner_ruling_needed | wrong money | OWNER-RULING (PD-383/429) | 2026-07/phosphate | run-01 "Reconciled money evidence" |
| G-57 | A-14 chain version changes (add, remove or reorder stations, change kind or required) write no audit event | product | audit/control | OPEN | all clients (approval chains) | G-24 review 13 Oct 2026 (code reading) |

## Notes per gap

Repro and evidence pointers only. The run file is the source of truth.

- **G-02.** Post-final correction is deliberately absent (PD-681). The fix is the pre-sign gate plus client-final immutability. For the verification, see fix-retest "R3" (gate) and "R4" (C-1 final), and oc-s2 "Part B" step 4 (409 `DailySheetImmutable` on the edited cell).
- **G-03.** oc-s2 passed the returned-edit journey through **T-16** (PD-654), which is the designed route for HR. No run has yet tested the PD-684 **T-2** unlock for a returned holder who also has T-2 access. The specs are green (prep B7).
- **G-04 / G-05.** These are related but separate. G-04 is the mapping scope (site default, device override). G-05 is the reprocessing after a late mapping. See fix-retest "Product defects" item 1 and "R2" S3/S8.
- **G-06.** Snapshots that were already approved with an empty schedule were not rewritten (PD-698). An explicit 0% is still valid unpaid leave.
- **G-09.** fix-retest R1 filed this as BLOCKED(env). PD-707 shows it was a product defect.
- **G-13.** In R2, no E04 Jul 2 over-20 row appeared in T-7 (fix-retest "R2 product defect"). R3 confirmed that readiness clears through PD-708, but it did not check the T-7 listing.
- **G-17 / G-18.** Prep B2 fixed the read projection: U-140's T-7 list showed E20 on 10, 12 and 23 Jul. PD-723 (commit 120d54be, migration 1192) replaced the mechanism with a punch-identity trigger, so the next run should check the T-7 list and the person filter again.
- **G-19 – G-22.** PD-721 was decided by the agent and conflicts with a sentence in PD-716 ("P-7 is reserved for end-of-service"). The owner may overturn it. Prep verified these on the prep branch (96e4ae6d). Main took them via 5e38a4ec, and a later commit a29ce730 changed the carry rule again, which is why G-20 stays unverified. First check in Run-02: C16's −102 must survive every later P-2 version.
- **G-23.** Pay reads the classifier, not the queue seconds. Resolved E20 rows stay at 900 s as closed history (oracle: 1,320 s / 540 s).
- **G-57.** *Path:* A-14 «حفظ كنسخة جديدة من تاريخ …» (fork mode, `TESTIDS.a14.save`, `ChainEditor.tsx:195`) → `PUT /api/approval-chains/:id` (`approval.controller.ts:276-286`) → `ChainService.fork()` (`chain.service.ts:1066-1140`). `fork()` sets `valid_to` on the old chain, inserts a new `approval_chain` and new `approval_station` rows, and takes the actor as `_by` without using it. It writes no `audit_event`, and the new chain's `created_by` stays NULL. `create()` has the same comment and gap (`chain.service.ts:1003`). The other chain writes are audited: `updateStation()` (`:1196`), `end()`, `remove()` (archive, PD-720).
  *Affected operations:* any edit that A-14 saves as a new version. That covers adding a station, removing one (a client-rep station included, as long as the chain keeps at least two stations and the preparer position), reordering stations, changing a station's kind, and changing an intermediate station's required flag.
  *Reproduction (dev or a QA clone):* open a chain in A-14 that has a client-rep station. Remove that station (or, if it is an intermediate station, untick required) and save with a new valid-from date. Then run `SELECT * FROM audit_event WHERE entity_type IN ('approval_chain','approval_station') AND at > now() - interval '5 minutes'`. *Expected:* one row naming the actor, with the old and new station list and the reason. *Actual:* no row. `approval_chain.created_by` on the new row is NULL. A station role change in the same session (`updateStation`) does produce a row, which shows the audit writer is working.
  *Risk:* sheets already in flight keep the old chain, so pending approvals are not completed or bypassed. Every sheet dated after the change routes without the client approval step, and the system cannot say who removed the step, when, or why. It also cannot say who made the step optional, which lets a human route choice skip it. That weakens the client-approval control behind the payroll and billing full-chain gates and the PD-714 reasoning. The control is only as strong as the unaudited chain edit. Found while reviewing G-24, not in a coverage run. No product fix has been made.
- **G-27.** The server trace was not kept. Keep server logs if it happens again.
- **G-30.** Evidence is in the e20 folder: `system/e20-july14-client-approval.json`, `e20-july14-client-read.json` and `e20-july14-inbox-read.json`. The lane classified it as uncertain. Nobody has reviewed it.
- **G-31 – G-34.** Workarounds are listed in prep §4. Never edit inputs to match the workbook.

## Overturned / not defects (do not re-file)

| Item | Source | Reclassified as | Why |
|---|---|---|---|
| C16 not exercised | run-01 F-09 | input/setup | The QA world had no A-6 category. The real product route gap is G-19. |
| 1 Jul daily-rate money (E12 +1,108.93, E37 +1,269.09) | run-01 F-10 | input | QA entered a monthly salary as a daily rate. The missing capability is G-10. |
| Cancel approved leave (former N-4) | run-01 F-05 | not a need | Approved leave is final (PD-698). The real gap is G-06. |
| Return or edit after client-final (former N-1) | run-01 F-02 | by design | Client-final is immutable (PD-681). The real gap is G-02. |
| Missing per-item T-7 decision receipts | run-01 F-12 | harness/evidence | The run kept the final queue state but not per-item labels. |
| Seven input/setup errors (salary entered as daily rate, OT acknowledged as unauthorised, E04 reversed spans accepted, empty tiers, signing before decisions, hire dates set to 1 Jul, no A-6 category) | run-01 findings "Historical input/setup errors" | input/setup | QA input mistakes. |
| P-12 attempted before a freeze | run-01 findings | old-UI workflow note | The old build had no freeze action (G-08). It was not a user error. |
| E40 SS −84.825 JOD | run-01 F-02 money | rule consequence | PD-673: zero qualifying days. |
| 111.27 JOD rounding divergence | run-01 Phase D | superseded | PD-697 (G-11). |
| S2 BLOCKED in R1/R2; S1/S2 FAIL in R3 (empty C-1) | fix-retest | setup | Seeded U-171 has no `external_user_link` by design (p0). Use U-171b via A-18. |
| R4 S2 FAIL: alias lookup missed the row, click intercepted, linked OT item not in the default T-7 read | fix-retest R4 | harness | The click interception was G-14. The T-7 read worked in oc-s2 step 1. |
| "HR return owner cannot access T-2" | oc-s2 | harness/expectation | Returned holders edit on T-16 (PD-654). |
| T-1 staging timed out on a signed cell; T-16 `dialog-cancel` selector collision | oc-s2 | harness | — |
| T-16 save on a device-only row refused with `DeviceSegmentExists` | oc-s2 | correct behaviour | R7/PD-256. The UX side is G-16. |
| P-5 has no hours field for a 6 h leave | e20; prep B4 | by design | PRD §5.5.4: leave is held in days, and one day = that day's roster hours (E20 5 Jul = 6 h). |
| P-2 409 `BlockingItems` / `unapproved_days` for E20 | e20 | correct gate | The cause is client input (G-35). |
| E20 all-month readiness helper timed out | e20 | harness | — |
| Dry P-2 hid July on the empty setup snapshot | prep | oracle error | R02-008 floor is current month − 2 when there is no data. |
| E-2 status filter, P-2 picker timeout, `leave_tier.id` query, reference-loader second pass | prep setup.md | harness | — |
| B5 repeat on a frozen run returned 409 | prep code-lane.md | correct behaviour | PD-374. |
| Former G-24: a sheet sat at a client-rep station that no linked user held (retired 13 Oct 2026; the ID is not reused) | run-01 needs-register item 3b; fix-retest R3 S1/S2 | configuration/operational | PD-714 (owner option D) warns and never blocks: A-14 marks the unstaffed station, T-2 warns on the page and in the send dialog, and T-16 warns about later stations. The fix is configuration. Link an eligible representative through A-18, which C-1 picks up on the next read without a chain change. Or change the live station's role in A-14, which updates the pending sheet's pinned station and is audited. No path skips or auto-approves an unheld station (`approval.service.ts` carry-through needs live eligibility). Payroll and billing gates treat `at_station` as not approved. The no-holder warning has not yet been seen in a run. |

## gx-adj investigation — 13 Oct 2026 (unmerged)

| ID | Symptom | Class | Impact | Lane status | Evidence |
|---|---|---|---|---|---|
| G-49 | Advance instalment pointers on superseded completed/halted payment slips can lose the recovery on the latest run | product | wrong money: reported 9 instalments / 995 JOD | FIXED on unmerged issues/gx-adj: basic completed/halted recomputes already passed PD-670, but a failed intervening version stranded the earlier posting. Red→green release scans all provisional owners of any version kind after the frozen payment boundary, also preserving audit→post-audit→payment recovery. | `api/test/gates/p5/general-adjustments.spec.ts`; `/Users/montaser/projects/corex-customers/tajwal-qa-work/lanes-gx/adj/REPORT.md` |

G-19/G-20 are under owner-confirmed general-adjustment requirements (13 Oct); this lane proposes the replacement PD text. G-21 signed P-4 grouping and G-22 historical target periods remain covered by the existing app regressions.
