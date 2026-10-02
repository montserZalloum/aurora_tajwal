# QP-1 R2 real-UI retest — 30 Sep 2026

**Build:** `issues/qp1-fixes` at `aca13d96` (contains PD-621 `1a41d658` and T-6 `da41c4ee`). **Overall:** QP1-091's classification fix passes both orientations; T-6 cross-date repair passes. Three narrower product findings remain: paired-OUT candidate leak QP1-093, blocked T-1 correction QP1-094, and JOD 0.0001 split-line pay drift QP1-095. No product code was changed or committed.

## Environment and method

| Item | Observed |
|---|---|
| Database | `tajwal_qa_qp1rt2_att`, cloned from `tajwal_qa_att_r01`; migrated with an explicit clone `DATABASE_URL` through migration 0930. Snapshot: `tajwal_qa_qp1rt2_att_after_migrate`. No access-control reseed was needed. |
| Stack | API `3832` PID `31338`; app `5006` PID `31340`; launched detached from this build. Both processes remained live and both health checks returned 200 at the final check. `QA_EXPECTED_DB` and `TAJWAL_E2E_WORKTREE` were guarded to this clone/worktree. |
| Operators | U-152 A-8/T-2; U-140 T-1/T-5/T-6/T-7/T-4; U-104 P-2/P-4. All mutations used the UI through reusable actions. SQL was read-only. |
| Smoke | `actions:smoke:attendance` **9/9 PASS** after two harness repairs; final focused T-6 smoke **1/1 PASS**. [Final full-suite output](data/smoke-attendance-final.txt). |
| Evidence | Outcome screenshots, SQL read-backs, JSON, and traces for B1 repair plus QP1-093/094 repros. Screenshots were cropped and trace frames/text redacted to exclude real names from the run folder. |

The original snapshot's unresolved punch items were the E06 double-punch extras described by the QP-1 search; they were never paired. No real safe unmatched overnight IN/next-day OUT was found. The fresh B1 DERIVED import was necessary. The original automatic E04 22 Jul example was same-day; B2 used the real 25→26 Jul overnight pair.

## Expected versus observed

| Case | Independent expected result | Real-UI and SQL observation | Verdict / class | Principal evidence |
|---|---|---|---|---|
| **A1: QP1-091, PH → non-PH rest crossing** | E01 17 Jun 17:21→18 Jun 06:31: physical PH 23,940 s, outside PH 23,460 s; 300 s rounding remainder to rest makes payable PH **23,940** + rest **23,760** = 47,700 s. Split flag true; one open T-7 choice, then resolved with a reason. E02's two June crossings stay at 22,980 PH s; no cohort PH hours on dates that do not touch 17 Jun. P-4 rest/PH lines price those exact quantities and total **JOD 90.2656** at matching ×1.5 rates. | Baseline E01 was all rest 47,700 s, no split. U-152 un-recognised then re-recognised **17 Jun for CL-02** in A-8. The off state returned to all rest; re-recognition reclassified to PH 23,940/rest 23,760, split true, one open choice. U-140 chose `basic_first` with RC-13 in T-7; item resolved, buckets unchanged. E02 stayed at 22,980 PH s for 16→17 and 17→18 Jun. Re-run of the QP-1 phantom scan method found **zero** off-boundary PH rows across 89 classified cohort days. June P-2 audit was `محجوب` by 18 seeded blockers; E01's calculated P-4 lines were rest 23,760/JOD 44.9624 and PH 23,940/JOD 45.3031, total **JOD 90.2655**. | **Classification and T-7 PASS; pay total FAIL, product QP1-095.** P-2 halt is environment. | [A-8 recognition](screenshots/a1-a8-recognised.png), [T-7 decision](screenshots/a1-t7-choice-decided-after.png), [P-4](screenshots/a1-p4-june-e01.png), [A1 JSON](data/A1-decision-pay.json), [pay SQL](sql/1790748386676-rt2-a1-pay-lines.txt), [final phantom scan](data/final-scan.json) |
| **A2: crossing INTO PH on rest date** | E01 16 Jun 17:57→17 Jun 06:31: 45,240 physical s; payable 45,000 after nearest-quarter rounding. Pre-midnight rest 21,780 physical less 240 rounding = **21,540**; post-midnight PH **23,460**. Split true, one open choice. | No suitable existing crossing was found. One DERIVED real pair was re-dated and imported through T-5: 2 valid, 2 inserted, 1 automatic pair. Its entry rest date was out of roster, so U-152 accepted it in T-2. SQL then showed rest **21,540**, PH **23,460**, payable 45,000, split true and exactly one new open `midnight_ph_choice`. T-1/T-4 displayed 12.5 h. | **PASS, product.** Out-of-roster acceptance was an expected setup gate. | [T-5](screenshots/A2-T5-import-confirmed.png), [T-4](screenshots/A2-T4-June.png), [A2 JSON](data/A2-import.json), [SQL](sql/1790749077759-rt2-a2-outcome.txt) |
| **B1: unmatched IN with following-day OUT** | If separate files do not pair automatically, T-6 should join them with entry date at IN, exact 46,680 s device duration, close both T-7 items, show one day in T-1/T-4, and use each punch once. An already-paired OUT must not be offered. | One DERIVED IN-only file for 20 Jun 17:32 and later OUT-only file for 21 Jun 06:30 each imported 1 valid row. They **did not auto-pair**; T-7 opened `unpaired_punch` and `orphan_out`. U-140 used T-6 `repairPair` with business date/time keys and RC-13. One `manual_pair` was created on 20 Jun for **46,680 s**; both items resolved. After U-152 accepted the rest out-of-roster day, T-1/T-4 showed **46,800 s / 13 h** payable. SQL counted each punch in exactly one effective pair. On 21 Jun, however, T-6 offered and allowed selection of the paired 06:30 OUT; the reusable action stopped before submitting a duplicate. | **Repair PASS; guard FAIL, product QP1-093.** No duplicate pair/payment was created. | [repair](screenshots/b1-t6-manual-overnight-repair-after.png), [T-4](screenshots/B1-T4-repaired-day.png), [guard](screenshots/b1-t6-following-day-offers-defect-after.png), [B1 JSON](data/B1-complete.json), [guard JSON](data/B1-guard.json), [SQL](sql/1790749622770-rt2-b1-after-repair.txt), [repair trace](traces/b1-t6-manual-overnight-repair.zip) |
| **B2: correct wrong automatic overnight pair** | On real E04 25→26 Jul pair, reasoned T-1 correction to **06:30→00:30** next date should make a 64,800 s manual replacement; original device pair superseded, two punches preserved, one effective day, corrected basic 43,200 and OT 21,600 s in T-4 and the July P-2/P-4 re-read. | T-1 sent the overnight from-to correction, then returned **409 `AttendanceOverlap`** twice, with a visible overlap error. Original state-machine pair remained effective and unsuperseded; punches remained in T-6. Record was still version 1 with `punch_pair_id = NULL`, payable 65,700 s, basic 43,200/OT 22,500. T-4 and July P-4 were unchanged; one slip/day. July P-2 audit rerun was `محجوب` by 15 seeded blockers. The overlap query excludes a pair only through a `punch_pair_id` link; all 82 cohort automatic records lacked that link. | **FAIL, product QP1-094.** The P-2 halt is environment. The UI can express an overnight interval; backend self-overlap blocks this one. | [T-1 refusal](screenshots/b2-t1-overnight-correction-after.png), [T-6](screenshots/B2-T6-after-refusal.png), [P-4](screenshots/b2-p4-after-refusal.png), [B2 JSON](data/B2-refusal-readback.json), [SQL](sql/1790750537930-rt2-b2-refusal.txt), [trace](traces/b2-t1-overnight-correction.zip) |

The bucket split is the proof for A1; matching ×1.5 rates make a total-only assertion insufficient. The automated regression in `wt-qp1int/api/test/gates/p4/ph-rest-midnight.spec.ts` uses rest ×1.25 and PH ×2.00 to demonstrate distinct pricing. I did not fork/activate a rule set: the optional A-9/A-10 exercise was beyond the 20-minute limit and the unequal-rate gate already covers it.

## DERIVED-data ledger

The source is the pseudonymised prepared BioTime workbook derived from `Transaction_July_2026.xlsx/20260804`. Only **dates** were changed; clock times, badge, state, and device were preserved. Hashes and prepared-batch row mapping are in [derived-fixtures-ledger.json](data/derived-fixtures-ledger.json). All three files were imported only into this QA clone.

| Case / alias | Real source row(s) | Change | Import |
|---|---|---|---|
| A1 / E01 | Rows 799 IN, 798 OUT; existing QP-1 DERIVED fixture | Previously re-dated to 17→18 Jun 2026; no new import in R2 | Existing clone row; A-8 reclassification only |
| A2 / E01 | Rows 797 IN, 796 OUT (8 Jul 17:57→9 Jul 06:31) | Re-dated to 16 Jun 17:57→17 Jun 06:31 | `A2-into-PH-rest.xlsx`, 2 rows |
| B1 / E01 | Rows 795 IN, 794 OUT (9 Jul 17:32→10 Jul 06:30) | Re-dated to 20 Jun 17:32→21 Jun 06:30, split into two files | `B1-shape1-IN-only.xlsx` and `B1-shape1-OUT-only.xlsx`, 1 row each |

B2 used an unchanged **real** E04 automatic pair from source rows 231/230. No E06 double-punch was paired. The no-phantom check reused the QP-1 E2E-004 scan method: cohort classifications with `holiday_seconds > 0`, then check each entry date touches 17 Jun; the final list contained only E01/E02 16–17 Jun and `phantom: []`.

## Shared action and harness ledger

GitNexus impact was invoked before each shared-action edit. The graph reader returned `risk: UNKNOWN` because its LadybugDB reader version 41 could not read the index's version 42; callers were checked by text search, so graph risk remains **unresolved**. No commit was made. These are the only build-worktree changes:

| File:line | Before → after | Why / verification |
|---|---|---|
| `tools/e2e/actions/smoke-attendance.ts:18`, `:104`, `:122` | One fixed DB/port stack → allowlisted R2 clone; added paired-candidate assertion; dropped obsolete T-8 PD-145 limitation text assertion in favor of structured rows | Smoke initially refused this clone and then failed on the changed T-8 response. Full smoke 9/9 PASS; final T-6 focus 1/1 PASS. |
| `tools/e2e/actions/a8.ts:49` | Holiday date row matched two tables → scope to client-recognition matrix and its row/cells | First A-8 attempt had a harness selector ambiguity; clean retry completed off/on and triggered reclassification. |
| `tools/e2e/actions/t7.ts:36` | Clicked before kind rail appeared → wait for requested queue kind | Removed cross-screen navigation race; A1 decision passed. |
| `tools/e2e/actions/t6.ts:37`, `:91` | No read-only candidate inspector; reason searched by code absent from visible options → `readPairOffers` and optional visible `reasonName`, retaining `reasonCode` as business key | Clean B1 repair passed; candidate inspector exposed QP1-093. Initial code-only attempt was a harness retry, not a product defect. |
| `tools/e2e/actions/t1.ts:108` | 409 surfaced only HTTP status → include structured API error code/message | Clean B2 repro identified `AttendanceOverlap`; no product behavior changed. |
| `tools/e2e/ACTIONS.md:34` | Catalogue omitted the above action behavior → records verified changes | Reusable action contract remains discoverable. |

Run scripts call shared actions and `readonlyQuery`; fixture preparation and evidence redaction are setup/QA utilities. The prescribed lane-metrics tool could not compute metrics because this focused run has no `events.jsonl`; no benchmark row was fabricated. The benchmark file is outside the authorized build-worktree action edits.

## New issues and open limits

| Issue | Severity | Finding |
|---|---|---|
| [QP1-093](../issues/QP1-093-t6-paired-out-offered-next-day.md) | P2 | T-6 offers an already-paired OUT on its own calendar date after cross-date repair. |
| [QP1-094](../issues/QP1-094-t1-automatic-overnight-self-overlap.md) | P2 | T-1 automatic overnight correction fails 409 against its own original pair. |
| [QP1-095](../issues/QP1-095-ph-rest-split-pay-total-drift.md) | P3 | PH/rest split changes equal-rate P-4 earnings from JOD 90.2656 to 90.2655. |

The P-2 June/July audit runs were halted by seeded non-cohort blockers. Their P-4 calculated slips were available for the specified cohort checks. B2's corrected downstream pay could not be checked because the correction was refused; the original unchanged slip was verified instead. Stack remains running on the named clone and ports.
