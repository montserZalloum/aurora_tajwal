# Tajwal coverage gaps register

This is the cross-client list of every gap, defect, missing feature, client input and owner ruling found by Tajwal coverage testing. Each gap appears **once**, whatever client or month found it. A client-month run cites these G-ids and does not create its own copies. A new gap gets the next free G-number. When a later run sees the gap again, add that run to **Affects** and **Source**.

Built 11 Oct 2026 from the Phosphate July 2026 runs: run-01, fix-retest, oc-s2, run-02 prep and the E20 July replay. AMCO July 2026 run-01 (11 Oct) added G-40…G-47. Tadamon July 2026 run-01 (12 Oct) added G-48…G-53. JPMC & Shadeeh July 2026 run-01 (12 Oct) added G-54…G-56. Fix status comes from `docs/phases/DECISIONS.md` (PD-681…PD-723) and `git log main`.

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

**Severity:** `blocks case` · `wrong money` · `UX` · `cosmetic`.

Run short names: **run-01** = `2026-07/phosphate/runs/2026-10-04-run-01/` · **fix-retest** = `2026-07/phosphate/runs/2026-10-06-fix-retest-01/REPORT.md` (rounds R1–R4) · **oc-s2** = `2026-07/phosphate/runs/2026-10-07-oc-s2/REPORT.md` · **prep** = `2026-07/phosphate/runs/2026-10-10-run-02-prep/PREP.md` · **e20** = `../phosphate-coverage-runs/2026-10-09-e20-july/REPORT.md` (another session's replay, untracked; its items are marked *unreviewed* unless prep re-filed them as B-items).

## Register

| G-id | Title | Class | Severity | Status | Affects | Source |
|---|---|---|---|---|---|---|
| G-01 | E-9 opening-balance post returned 500; system reason code MIG-OPENING-POST was missing | product | blocks case (C15) | FIXED (PD-695/696, verified in fix-retest R1 S5; path re-used in Tadamon run-01) | 2026-07/phosphate, 2026-07/tadamon, 2026-07/jpmc-shadeeh | run-01 F-01 (N-7); tadamon run-01 delta 3; jpmc run-01 (E-9 path re-used, 10 opening balances) |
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
| G-23 | An open unauthorised-overtime queue item kept stale seconds after re-classification (pay was not affected) — **seen again on `roster_mismatch` items (JPMC run-01), so the PD-722 fix does not cover every queue kind** | product | UX | FIXED-UNVERIFIED (PD-722, agent-decided) | 2026-07/phosphate, 2026-07/jpmc-shadeeh | e20 "queue amounts" (unreviewed source); prep B6; jpmc run-01 F-04: 23 of 24 open July `roster_mismatch` items keep stale `actual_seconds` after re-classification — same stale-evidence behaviour on a queue kind PD-722 did not cover |
| G-24 | A sheet sat silently at a client-rep station that no linked user held | missing-feature | blocks case | FIXED-UNVERIFIED (PD-714) | 2026-07/phosphate | fix-retest R3 S1/S2; run-01 needs-register item 3b |
| G-25 | Sign/readiness drain and settlement assembly were slow (assembly stalled for more than 600 s) | product | UX | FIXED-UNVERIFIED (PD-713) | 2026-07/phosphate | PD-713 row ("Run-01 open items", lane oc-perf); originating run file not found |
| G-26 | `pnpm -C api build` failed with TS6059 because api/src imported db/seed | product | blocks case (QA build) | FIXED (commit a455ba4c, verified in prep checklist item A) | 2026-07/phosphate | fix-retest R2/R3 build notes; prep A |
| G-27 | The first P-2 attempt returned 500 / SQLSTATE 40P01 (deadlock); the retry succeeded | product | blocks case (transient) | OPEN (unverified) | 2026-07/phosphate | run-01 F-06 (N-8) |
| G-28 | Income-tax brackets are missing from the seed | seed-data | cosmetic (no tax lines by ruling) in Phosphate; **blocks P-2** in AMCO (active income-tax rule + no brackets halts every slip `tax_brackets_empty`) | OWNER-RULING (R-INCOME-TAX: income tax is out of scope) | 2026-07/phosphate, 2026-07/amco, 2026-07/tadamon, 2026-07/jpmc-shadeeh | run-01 F-08; prep dry P-2; amco run-01 delta 3; tadamon run-01 (labelled Jordan-2026 workaround again); jpmc run-01 (labelled Jordan-2026 workaround; 4 tax lines the workbook does not deduct, e.g. J08 51.4487) |
| G-29 | The p0 seed has no `data_scope` rows, so staff scopes are granted by hand in A-13 | seed-data | blocks case (setup) | OPEN (labelled workaround; no ruling found) | 2026-07/phosphate, 2026-07/amco | prep setup step 3; amco run-01 stage 1 |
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
| G-40 | A-10 cannot save a scalar-array parameter (`weekday_as_holiday`): the form keeps a text box and sends `"[5]"`, the API answers 422 | product | blocks case (AMCO Friday billing class) | OPEN | 2026-07/amco | amco run-01 (A-10 refusal; `app/src/pages/admin/rule-editor/ParamsForm.tsx`) |
| G-41 | Rule-set activation after client-final approval: the preview promises «سيُعاد احتساب», client-final days are skipped and stay stale, P-2 refuses (409) with no UI recovery; T-1 retry reports success with 0 rows | product (owner to confirm design) | blocks case | OPEN | 2026-07/amco | amco run-01 attempt 1 |
| G-42 | A contract-scope `classification_source = checkout_threshold` also drives the PAYROLL face: Friday rest-day work is paid as `holiday_work` ×1.5 | owner_ruling_needed (product suspected) | wrong money (AMCO 1,759 Friday h/month) | OPEN | 2026-07/amco | amco run-01 delta 2/3 |
| G-43 | The E-3 first-day correction carries the pay rate only; a work package (or grade) cannot be set from the contract's first day, so earlier records stay outside billing scope | missing-feature | wrong money (billing; AMCO 1 Jul −336 / −81 h) | OPEN | 2026-07/amco | amco run-01 delta 3 |
| G-44 | No bulk path for month-scale decisions: rest-day acceptance (177), roster-mismatch acknowledgement (138), sheet actions (348) one by one | missing-feature | UX | OPEN | 2026-07/amco | amco run-01 delta 1/2 |
| G-45 | AMCO pay model and rates, SS data, hire/leave dates, sale rates per title/class, A27 SV days, legal name, client-rep contact | client-input | blocks money | CLIENT-INPUT (CONVENTION 300 JOD monthly / 1.0000 JOD/h in use) | 2026-07/amco | amco run-01 needs-register C-1…C-6 |
| G-46 | OT on a day ending before 19:00 (A25 4 Jul, 9 h): checkout bands give 9 + 0, the 8-hour roster threshold and the system give 8 + 1 (= workbook) | owner_ruling_needed | wrong hours (edge) | OPEN | 2026-07/amco | amco run-01 calc OR-AMCO-OT-THRESHOLD |
| G-47 | Invoice basis: signed daily sheets 12,484.9 h vs the workbook 12,485.5 h (س61) | owner_ruling_needed | invoice total | OPEN | 2026-07/amco | amco run-01 reference AMCO-PAPER-04 |
| G-48 | P-2 assesses social security on earned pay, not the person's registered SS wage: `ss_assessment.pot` = salary (T09 650 vs `person.ss_registered_wage` 300), and no divergence warning is raised (PRD §1820 `pot := person.ss_registered_wage`; §1842 warning with reason) | product | wrong money (Tadamon 8 of 9 SS lines; e.g. T09 +26.25, T24 +22.50) | OPEN | 2026-07/tadamon | tadamon run-01 delta 4; orchestrator read-back on `tajwal_qa_tadamon_202607_r2_snap_final`; jpmc run-01: **not reproduced** — all 14 covered slips have `pot = person.ss_registered_wage` and a `pot_warning` (read-back on `_snap_final`); why Tadamon differed (pay model? data?) is unverified |
| G-49 | An advance instalment is bound to the payslip line of a HALTED run (even a halted slip); the completed recompute then skips it as already posted, so the recovery is lost. **Wider than halted runs (JPMC run-01):** recomputing a COMPLETED run (P-2 sequence 2) also leaves every already-posted instalment on the superseded sequence, so the latest slips carry no recovery | product | wrong money (Tadamon July recoveries 500 JOD: T03 50, T07 100, T09 100, T36 250) | OPEN | 2026-07/tadamon, 2026-07/jpmc-shadeeh | tadamon run-01 delta 4; `advance_installment.posted_payslip_line_id` → run 01M4QRMN… (halted) vs completed 01M4QVA3…; jpmc run-01 delta 4: 9 instalments (995 JOD) stay bound to sequence-1 lines of COMPLETED runs; sequence 2 posts only J14 200 (orchestrator read-back on `tajwal_qa_jpmc_202607_snap_final`) |
| G-50 | A fresh (p0) world has SS enrolment but no effective SS wage bound: P-2 halts every enrolled slip (BR-9d) until P-8 gets a bound row | seed-data | blocks P-2 (Tadamon 9 slips) | OPEN (QA setup: enter bounds on P-8 before the first P-2, labelled) | 2026-07/tadamon, 2026-07/jpmc-shadeeh | tadamon run-01 delta 3/4; jpmc run-01 (bounds entered on P-8 before the first P-2) |
| G-51 | Tadamon client inputs: client/legal entity and per-person site, hire/leave dates, registered SS wages for 26 blank-BJ people, unique employee numbers (T06/T27 share 9), attendance type (AU blank), official 2026 SS bounds, whether the client is billed | client-input | blocks money | CLIENT-INPUT (CONVENTIONS in run needs-register) | 2026-07/tadamon | tadamon run-01 needs-register N-01…N-16 |
| G-52 | Manual OT money without hours (T02 25, T20 25, T26 87, T28 25 JOD): an OT line, a one-off earning, or an error? | owner_ruling_needed | wrong money (162 JOD) | OPEN | 2026-07/tadamon | tadamon run-01 OR-01 / K-038 |
| G-53 | Paid rest for a personal 5-on/2-off pattern (T18 BB 210 h) under all-or-prorate; the system showed 248 h basic quantity vs 210 h (amount equal) | owner_ruling_needed | quantity display / possible money | OPEN | 2026-07/tadamon | tadamon run-01 OR-02 / K-044 |
| G-54 | A-10's daily-wage rest-day rule offers only a multiplier on the basic hourly rate, not a flat JOD/hour amount; JPMC pays daily-wage rest work at a flat 1.00 JOD/h, approximated as 0.5714 × 1.75 = 0.99995 JOD/h | product | missing feature (money off by 0.00005 JOD/h; exact flat rates not expressible) | OPEN | 2026-07/jpmc-shadeeh | jpmc run-01 F-01; `data/stage1-site-rules.json` |
| G-55 | BR-6a weekly completion ratio: accepted off-pattern rest-day work is counted in `worked` but not in `available` (J21 weeks 3–4 read 6/5, ratio clamped to 1), and rostered Fridays are counted as available although BR-6a says Sat–Thu; paid weekly rest differs from the written rule for J07 (28.44 h vs 24.00), J10, J21 (72.00 vs 65.45), J27 | product | wrong money (monthly paid rest, 4 of 9 monthly people) | OPEN (owner to confirm whether a rostered Friday counts as available) | 2026-07/jpmc-shadeeh | jpmc run-01 delta 3; `data/stage2-br6a-readback-adjudication.json`; requirements BR-6a |
| G-56 | JPMC & Shadeeh client inputs and rulings: home site for 5 people with no Roster row and the 2 dual-site people; hire dates (8 people with partial months; 10 advance-bearers set to a 2026-01-01 placeholder); advance vouchers and balances (only J11/J14 match `سلف`); SS enrolment and registered wages (no explicit field; BK ÷ 0.075 used); J04 daily pay override 627.27 vs 434 (PAY-J04); J05 72 h annual leave at 29 JOD (workbook ÷3) vs BR-10b 126 (LEAVE-J05); Roster vs SALARY schedule for J02/J07; monthly OT the workbook does not pay (SALARY AN blank vs `الدوام` CW) | client-input / owner_ruling_needed | blocks money | OPEN (CONVENTIONS in run needs-register) | 2026-07/jpmc-shadeeh | jpmc run-01 needs-register |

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
- **G-24.** Owner option D: warn on T-2, T-16 and A-14, never block. The prep setup links U-171b, so the warning path was not exercised.
- **G-27.** The server trace was not kept. Keep server logs if it happens again.
- **G-30.** Evidence is in the e20 folder: `system/e20-july14-client-approval.json`, `e20-july14-client-read.json` and `e20-july14-inbox-read.json`. The lane classified it as uncertain. Nobody has reviewed it.
- **G-31 – G-34.** Workarounds are listed in prep §4. Never edit inputs to match the workbook.
- **G-41.** Attempt 1 activated the AMCO billing rules after all 87 sheets were client-final (our order). The redo (activation first) stayed fresh 1,265/1,265. The product question is the preview and the missing recovery, not the order.
- **G-42.** Read-back: r2 `day_classification.classification_source = checkout_threshold` on all 1,265 rows, Friday hours in `holiday_seconds`; attempt 1 (`roster_comparison`) had them in `rest_day_seconds`. r2b payslips: `holiday_work` 1,759 h at ×1.5, `rest_day_work` 0. Sources: phase-7 spec §1.1 comment (PRD v1.1) vs §2.4.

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
